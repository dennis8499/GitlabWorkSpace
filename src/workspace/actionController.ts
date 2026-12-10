import { describeAction, effectiveOperationScope, writeResourceLock, type ActionContext } from './actionPolicy';
import { assertWorkspaceAction } from './workspaceCapabilities';
import { isActiveOperation, type OperationOutcome, type OperationSnapshot, type WorkspaceOperationState } from './operationProtocol';

export interface DispatchResult { status: 'started' | 'joined' | 'blocked'; operationId?: string; correlationId?: string; reason?: string; }
export type RestorableOperation = Pick<WorkspaceOperationState, 'requestId' | 'resourceKey' | 'action' | 'label'> & Partial<Pick<WorkspaceOperationState, 'correlationId' | 'scopeRevision' | 'lockKey'>>;
export interface OperationReplica {
  readonly sessionId?: string;
  setScope(scope: string | undefined, localScope: string | undefined, now: number): void;
  findCorrelation(id: string): string | undefined;
  restore(state: WorkspaceOperationState): string;
  dispatch(state: WorkspaceOperationState, normalizedIntent: string): DispatchResult;
  pendingIds(): string[];
  dismiss(id: string): void;
  finish(id: string, outcome: OperationOutcome, now: number): void;
  receive(operation: WorkspaceOperationState): void;
  reconcile(sessionId: string, revision: number, operations: WorkspaceOperationState[], missing: string[] | undefined, now: number): void;
  takeChanges(): { operations?: WorkspaceOperationState[]; force: boolean; clearTimers: string[]; discardRetries: string[] };
}

let sequence = 0;
const pending = (operation: WorkspaceOperationState): boolean => isActiveOperation(operation) || operation.effect === 'unknown';

/** Convert a JS request to stable UTF-16 text for the Rust intent digest. */
function normalizeIntent(request: unknown): string {
  const omitted = new Set(['operationId', 'operationScope', 'hostSessionId', 'scopeEpoch', 'requestId', 'projectRevision']);
  return JSON.stringify(request, (key, value) => {
    if (omitted.has(key)) return undefined;
    if (value && typeof value === 'object' && !Array.isArray(value)) return Object.fromEntries(Object.keys(value).sort().map(name => [name, value[name]]));
    return value;
  });
}

function sameOperation(previous: WorkspaceOperationState, next: WorkspaceOperationState): boolean {
  const keys = Object.keys(next) as Array<keyof WorkspaceOperationState>;
  return keys.length === Object.keys(previous).length && keys.every(key => Object.is(previous[key], next[key]));
}

/** Adapts the Rust replica to UI subscriptions, timers, and postMessage. */
export class ActionController {
  private context: ActionContext = { scopeRevision: 'offline:none' };
  private state?: OperationReplica;
  private states = new Map<string, WorkspaceOperationState>();
  private readonly retries = new Map<string, () => DispatchResult>();
  private readonly listeners = new Set<() => void>();
  private readonly acknowledgementTimers = new Map<string, ReturnType<typeof setTimeout>>();
  private snapshot: readonly WorkspaceOperationState[] = [];

  constructor(private readonly send: (request: any) => void, private readonly createReplica: () => OperationReplica) {}

  private get replica(): OperationReplica {
    if (this.state) return this.state;
    const state = this.createReplica();
    state.setScope(this.context.scopeRevision, this.context.localOperationScope, Date.now());
    state.takeChanges();
    return this.state = state;
  }

  dispose(): void {
    for (const timer of this.acknowledgementTimers.values()) clearTimeout(timer);
    this.acknowledgementTimers.clear();
    this.listeners.clear();
  }

  subscribe(listener: () => void): () => void {
    this.listeners.add(listener);
    return () => { this.listeners.delete(listener); };
  }

  getSnapshot(): readonly WorkspaceOperationState[] { return this.snapshot; }
  get(id: string): WorkspaceOperationState | undefined { return this.states.get(id); }

  restorePending(input: RestorableOperation): WorkspaceOperationState {
    const id = this.replica.restore({ ...input,
      scopeRevision: input.scopeRevision ?? effectiveOperationScope(input.action, this.context) ?? 'offline:none',
      lockKey: input.lockKey ?? writeResourceLock(input.resourceKey, this.context), kind: 'write', concurrency: 'exclusive',
      retryable: false, notify: true, status: 'queued', phase: '正在核對先前操作…', startedAt: Date.now()
    });
    this.publishChanges();
    return this.states.get(id)!;
  }

  private isCurrentScope(scopeRevision: string): boolean {
    return scopeRevision === this.context.scopeRevision || scopeRevision === this.context.localOperationScope;
  }

  isCurrentContext(operation: WorkspaceOperationState): boolean {
    return this.isCurrentScope(operation.scopeRevision) && (!operation.hostSessionId || operation.hostSessionId === this.state?.sessionId);
  }

  isResourceOperation(operation: WorkspaceOperationState, resourceKey: string): boolean {
    return operation.resourceKey === resourceKey && (operation.lockKey
      ? operation.lockKey === writeResourceLock(resourceKey, this.context) : this.isCurrentScope(operation.scopeRevision));
  }

  hasPendingWrite(resourceKey: string): boolean {
    return this.snapshot.some(state => state.kind === 'write' && this.isResourceOperation(state, resourceKey) && pending(state));
  }

  findByCorrelation(requestId: string): WorkspaceOperationState | undefined {
    const resolved = this.state?.findCorrelation(requestId);
    return resolved === undefined ? undefined : this.states.get(resolved);
  }

  isPending(resourceKey?: string): boolean {
    return this.snapshot.some(state => this.isCurrentScope(state.scopeRevision) && (!resourceKey || state.resourceKey === resourceKey) && pending(state));
  }

  setContext(context: ActionContext): void {
    const next = { ...this.context, ...context };
    const changed = next.scopeRevision !== this.context.scopeRevision || next.localOperationScope !== this.context.localOperationScope;
    const state = changed ? this.replica : undefined;
    this.context = next;
    if (state) {
      state.setScope(next.scopeRevision, next.localOperationScope, Date.now());
      this.publishChanges();
    }
  }

  dispatch(request: { type: string; [key: string]: any }, beforeSend?: (operation: WorkspaceOperationState) => void): DispatchResult {
    if (this.context.workspaceCapabilities) {
      try { assertWorkspaceAction(this.context.workspaceCapabilities, request); }
      catch (error) { return { status: 'blocked', reason: error instanceof Error ? error.message : '此功能需要本機專案資料夾。' }; }
    }
    const policy = describeAction(request, this.context);
    if (policy.kind === 'control' || policy.kind === 'local') {
      try {
        this.send(request.type === 'reconcileOperations' ? { ...request, pendingIds: request.pendingIds ?? this.state?.pendingIds() ?? [] } : request);
        return { status: 'started' };
      }
      catch (error) { return { status: 'blocked', reason: error instanceof Error ? error.message : String(error) }; }
    }
    const now = Date.now();
    const operationId = request.operationId ?? 'ui-' + now + '-' + (++sequence) + '-' + Math.random().toString(36).slice(2, 8);
    const nested = request.type === 'issueRequest' ? request.request : undefined;
    const confirmationTarget = request.type === 'confirmOperationResult' && typeof request.targetOperationId === 'string'
      ? this.states.get(request.targetOperationId) : undefined;
    const state: WorkspaceOperationState = {
      ...policy, requestId: operationId, scopeRevision: effectiveOperationScope(confirmationTarget?.action ?? request, this.context) ?? 'offline:none',
      correlationId: nested?.requestId ?? request.requestId,
      phase: '正在準備…', status: 'queued', startedAt: now
    };
    const decision = this.replica.dispatch(state, normalizeIntent(request));
    if (decision.status !== 'started') return decision;
    if (policy.retryable) this.retries.set(operationId, () => this.dispatch({ ...request, operationId: undefined }));
    this.publishChanges();
    try {
      const hostSessionId = this.replica.sessionId ?? this.context.hostSessionId;
      beforeSend?.(state);
      this.send({ ...request, operationId, operationScope: state.scopeRevision,
        ...(hostSessionId ? { hostSessionId } : {}),
        ...(this.context.scopeEpoch !== undefined ? { scopeEpoch: this.context.scopeEpoch } : {}) });
      const sent = this.states.get(operationId);
      if (sent && isActiveOperation(sent)) {
        const timer = setTimeout(() => {
          this.acknowledgementTimers.delete(operationId);
          const current = this.states.get(operationId);
          if (current && isActiveOperation(current) && current.revision === undefined) this.dispatch({ type: 'reconcileOperations' });
        }, 5000);
        (timer as unknown as { unref?: () => void }).unref?.();
        this.acknowledgementTimers.set(operationId, timer);
      }
      return decision;
    } catch (error) {
      this.complete(operationId, { status: 'failed', effect: 'none', error: error instanceof Error ? error.message : String(error) });
      return { status: 'blocked', operationId, reason: this.states.get(operationId)?.error };
    }
  }

  complete(operationId: string, outcome: OperationOutcome = {}): void {
    this.state?.finish(operationId, outcome, Date.now());
    this.publishChanges();
  }

  retry(operationId: string): DispatchResult {
    const state = this.states.get(operationId);
    if (!state?.retryable || pending(state) || !this.isCurrentScope(state.scopeRevision)) return { status: 'blocked', reason: '請先確認目前操作範圍與結果。' };
    return this.retries.get(operationId)?.() ?? { status: 'blocked', reason: '請從原操作位置重新載入。' };
  }

  setRetryHandler(operationId: string, handler: () => DispatchResult): void {
    const state = this.states.get(operationId);
    if (state?.kind === 'read' && state.retryable && this.retries.has(operationId)) this.retries.set(operationId, handler);
  }

  dismiss(operationId: string): void {
    this.state?.dismiss(operationId);
    this.publishChanges();
  }

  receive(operation: WorkspaceOperationState): void {
    this.replica.receive(operation);
    this.publishChanges();
  }

  reconcile(snapshot: OperationSnapshot): void {
    this.replica.reconcile(snapshot.sessionId, snapshot.revision, snapshot.operations, snapshot.missingIds, Date.now());
    if (this.replica.sessionId === snapshot.sessionId) this.context.hostSessionId = snapshot.sessionId;
    this.publishChanges();
  }

  private publishChanges(): void {
    const changes = this.state?.takeChanges();
    if (!changes) return;
    for (const id of changes.clearTimers) {
      const timer = this.acknowledgementTimers.get(id);
      if (timer) clearTimeout(timer);
      this.acknowledgementTimers.delete(id);
    }
    for (const id of changes.discardRetries) this.retries.delete(id);
    if (!changes.operations) return;
    const next = changes.operations.map(operation => {
      const previous = this.states.get(operation.requestId);
      return previous && sameOperation(previous, operation) ? previous : operation;
    });
    if (!changes.force && next.length === this.snapshot.length && next.every((state, index) => state === this.snapshot[index])) return;
    this.states = new Map(next.map(operation => [operation.requestId, operation]));
    this.snapshot = next;
    for (const listener of this.listeners) listener();
  }
}
