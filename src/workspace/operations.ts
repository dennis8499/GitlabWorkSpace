import { hostWorkspaceCore } from '../wasm/host';
import { describeAction } from './actionPolicy';
import type { CompactOperationReceipt, OperationOutcome, OperationProgress, OperationReceiptStore, OperationSnapshot, WorkspaceOperationState } from './operationProtocol';
export { operationLabels } from './actionPolicy';
export * from './operationProtocol';

interface OperationTrackerOptions { store?: OperationReceiptStore; historyLimit?: number; onStoreError?(message: string): void; }

export function operationResource(request: { type: string; [key: string]: unknown }): string { return describeAction(request).resourceKey; }

/** Runs the Host promises and persists receipts assigned by the Rust ledger. */
export class OperationTracker {
  readonly sessionId = globalThis.crypto?.randomUUID?.() ?? 'host-' + Date.now() + '-' + Math.random().toString(36).slice(2);
  private readonly ledger = new (hostWorkspaceCore().HostOperationState)(this.sessionId);
  private readonly tasks = new Map<string, Promise<void>>();
  private readonly listeners = new Set<(state: WorkspaceOperationState) => void>();
  private retirement: Promise<void> = Promise.resolve();
  private storeWarning = false;

  constructor(publish?: (state: WorkspaceOperationState) => void, private readonly options: OperationTrackerOptions = {}) {
    if (publish) this.listeners.add(publish);
  }

  initialize(): Promise<void> { return this.options.store?.initialize?.() ?? Promise.resolve(); }
  async flush(): Promise<void> { await this.retirement; await this.options.store?.flush?.(); }
  get revision(): number { return this.ledger.revision; }
  subscribe(listener: (state: WorkspaceOperationState) => void): { dispose(): void } {
    this.listeners.add(listener);
    return { dispose: () => { this.listeners.delete(listener); } };
  }
  dispose(): void { this.listeners.clear(); }
  get(requestId: string): WorkspaceOperationState | undefined { return this.ledger.get(requestId); }
  list(scope?: string): WorkspaceOperationState[] { return this.ledger.list(scope); }

  resolveUnknown(requestId: string, outcome: OperationOutcome & { effect: 'none' | 'applied' }): void {
    this.recordConfirmation(this.ledger.resolve(requestId, outcome, Date.now()));
  }

  recoverConfirmed(input: WorkspaceOperationState, outcome: OperationOutcome & { effect: 'none' | 'applied' }): void {
    this.recordConfirmation(this.ledger.recover(input, outcome, Date.now()));
  }

  private recordConfirmation(state?: WorkspaceOperationState): void {
    if (!state) return;
    this.emit(state);
    void this.saveReceipt(state.requestId).then(() => this.retireFinished());
  }

  snapshot(scope?: string, requestedIds?: string[]): OperationSnapshot {
    return this.ledger.snapshot(scope, requestedIds);
  }

  async snapshotWithStored(scope?: string, requestedIds?: string[], signal?: AbortSignal): Promise<OperationSnapshot> {
    signal?.throwIfAborted();
    const initial = this.snapshot(scope, requestedIds);
    const store = this.options.store;
    if (!store || !initial.missingIds?.length) return initial;
    const receipts = new Map<string, CompactOperationReceipt>();
    const ids = initial.missingIds;
    let cursor = 0;
    await Promise.all(Array.from({ length: Math.min(4, ids.length) }, async () => {
      while (cursor < ids.length) {
        signal?.throwIfAborted();
        const id = ids[cursor++];
        try {
          const receipt = await store.get(id);
          if (receipt) receipts.set(id, receipt);
        } catch { this.reportStoreError(); }
      }
    }));
    signal?.throwIfAborted();
    return this.ledger.snapshot(scope, requestedIds, receipts);
  }

  private emit(state?: WorkspaceOperationState): void {
    if (!state) return;
    for (const listener of this.listeners) {
      try { listener({ ...state }); } catch { /* A consumer cannot change the operation outcome. */ }
    }
  }

  private reportStoreError(): void {
    if (this.storeWarning) return;
    this.storeWarning = true;
    try { this.options.onStoreError?.('操作收據無法讀寫；已保留目前狀態，請檢查儲存空間後再試。'); }
    catch { /* Diagnostics never fail an adapter. */ }
  }

  private async saveReceipt(id: string): Promise<boolean> {
    const receipt = this.options.store && this.ledger.receipt(id);
    if (!receipt) return true;
    try {
      await this.options.store!.save(receipt);
      this.ledger.markSaved(id);
      this.storeWarning = false;
      return true;
    } catch {
      this.reportStoreError();
      return false;
    }
  }

  private retireFinished(): Promise<void> {
    this.retirement = this.retirement.then(async () => {
      const candidates = this.ledger.retirementCandidates(this.options.historyLimit ?? 1000);
      for (const [id, revision] of candidates) {
        if (await this.saveReceipt(id)) this.ledger.retire(id, revision, !this.options.store);
      }
    }).catch(() => this.reportStoreError());
    return this.retirement;
  }

  noteError(requestId: string, error: string): void { this.noteOutcome(requestId, { status: 'failed', error }); }
  noteOutcome(requestId: string, outcome: OperationOutcome): void { this.ledger.note(requestId, outcome); }
  update(requestId: string, patch: OperationProgress): void { this.emit(this.ledger.progress(requestId, patch)); }

  run(input: WorkspaceOperationState, task: () => Promise<void | 'failed' | 'cancelled' | OperationOutcome>): Promise<void> {
    const id = input.requestId;
    const existing = this.tasks.get(id);
    if (existing) return existing;
    const replay = this.ledger.reserve(input);
    if (replay) {
      this.emit(replay);
      return Promise.resolve();
    }
    const promise = this.execute(id, task);
    this.tasks.set(id, promise);
    void promise.finally(() => this.tasks.delete(id)).catch(() => undefined);
    return promise;
  }

  private async execute(id: string, task: () => Promise<void | 'failed' | 'cancelled' | OperationOutcome>): Promise<void> {
    let storeFailed = false;
    if (this.options.store) {
      try {
        const receipt = await this.options.store.get(id);
        if (receipt) {
          this.emit(this.ledger.restoreReceipt(id, receipt));
          await this.retireFinished();
          return;
        }
      } catch {
        this.reportStoreError();
        storeFailed = true;
      }
    }
    const admitted = this.ledger.admit(id, storeFailed, Date.now());
    this.emit(admitted);
    if (admitted?.status !== 'running') {
      if (admitted?.effect !== 'unknown') {
        await this.saveReceipt(id);
        await this.retireFinished();
      }
      return;
    }
    let completed: WorkspaceOperationState | undefined;
    try {
      const result = await task();
      completed = this.ledger.finish(id, typeof result === 'string' ? { status: result } : result ?? {}, Date.now());
    } catch (error) {
      const effect = error && typeof error === 'object' ? (error as { effect?: unknown }).effect : undefined;
      completed = this.ledger.fail(id, error instanceof Error ? error.message : String(error), effect,
        error instanceof Error && error.name === 'AbortError', Date.now());
      throw error;
    } finally {
      this.emit(completed);
      if (completed?.effect !== 'unknown') await this.saveReceipt(id);
      await this.retireFinished();
    }
  }
}
