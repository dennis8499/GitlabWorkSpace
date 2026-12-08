import { AsyncLocalStorage } from 'node:async_hooks';
import { randomUUID } from 'node:crypto';
import { sanitizeDiagnostic } from '../logging/diagnosticText';
import { hostWorkspaceCore } from '../wasm/host';
import { isActiveOperation, type WorkspaceOperationState } from '../workspace/operationProtocol';
import type { NotificationLevel, NotificationOrigin, NotificationSnapshot, NotificationTarget } from './notificationProtocol';

interface NotificationContext { operationId: string; title: string; origin?: NotificationOrigin; target?: NotificationTarget; }
export interface NotificationInput { level?: NotificationLevel; title?: string; message: string; operationId?: string; origin?: NotificationOrigin; target?: NotificationTarget; }

/** Bridges the Host's diagnostic sanitizer and async context to the Rust ledger. */
export class NotificationCenter {
  readonly sessionId = randomUUID();
  private readonly ledger = new (hostWorkspaceCore().HostNotificationState)(this.sessionId);
  private readonly listeners = new Set<() => void>();
  private readonly context = new AsyncLocalStorage<NotificationContext>();
  private sanitizer: (message: string) => string = sanitizeDiagnostic;

  setSanitizer(sanitize: (message: string) => string): void { this.sanitizer = message => sanitize(sanitizeDiagnostic(message)); }

  onDidChange(listener: () => void): { dispose(): void } {
    this.listeners.add(listener);
    return { dispose: () => this.listeners.delete(listener) };
  }

  dispose(): void { this.listeners.clear(); this.ledger.discardAll(); }
  get unreadCount(): number { return this.ledger.unreadCount; }
  snapshot(): NotificationSnapshot { return this.ledger.snapshot(); }

  async run<T>(context: NotificationContext, task: () => Promise<T>, complete = false): Promise<T> {
    const captured = { ...context, origin: context.origin && { ...context.origin } };
    return this.context.run(captured, async () => {
      try {
        const result = await task();
        if (complete && !this.ledger.containsOperation(context.operationId)) this.publish({ message: '已完成。' });
        return result;
      } catch (error) {
        if (!(error instanceof Error && error.name === 'AbortError')) this.publish({ level: 'error',
          message: error instanceof Error ? error.message : String(error) });
        throw error;
      }
    });
  }

  /** A rejected contributed command makes VS Code show its own error popup. */
  runCommand<T>(context: NotificationContext, task: () => Promise<T>, complete = true): Promise<T | false> {
    return this.run(context, task, complete).catch(() => false);
  }

  publish(input: NotificationInput): void {
    const context = this.context.getStore();
    const operationId = input.operationId ?? context?.operationId;
    const message = this.sanitizer(input.message).slice(0, 2048);
    if (!message.trim()) return;
    const origin = context?.origin ?? input.origin;
    const changed = this.ledger.publish({
      id: operationId ? 'operation:' + operationId : 'notice:' + randomUUID(),
      operationId, message, level: input.level ?? 'info',
      title: this.sanitizer(input.title ?? context?.title ?? 'GitLab Workspace').slice(0, 200),
      origin: origin && { ...origin, baseUrl: origin.baseUrl && this.sanitizer(origin.baseUrl), root: origin.root && this.sanitizer(origin.root) },
      target: input.target, defaultTarget: context?.target
    }, Date.now());
    this.emit(changed);
  }

  publishState(key: string, input?: NotificationInput): void {
    const signature = input?.message.trim()
      ? JSON.stringify([input.level ?? 'info', this.sanitizer(input.message), input.title && this.sanitizer(input.title)]) : undefined;
    if (this.ledger.updateState(key, signature) && input) this.publish(input);
  }

  recordOperation(operation: WorkspaceOperationState): void {
    if (isActiveOperation(operation)) return;
    const signature = JSON.stringify([operation.status, operation.effect, operation.error && this.sanitizer(operation.error).slice(0, 2048),
      operation.refreshError && this.sanitizer(operation.refreshError).slice(0, 2048), this.sanitizer(operation.phase).slice(0, 2048)]);
    const notice = this.ledger.recordOperation(operation, signature);
    if (notice) this.publish(notice);
  }

  markRead(ids: readonly string[], revision?: number): void { this.emit(this.ledger.markRead(ids, revision)); }
  markAllRead(revision: number): void { this.emit(this.ledger.markRead(undefined, revision)); }
  remove(id: string): void { this.emit(this.ledger.remove(id)); }
  clear(revision: number): void { this.emit(this.ledger.clear(revision)); }

  private emit(changed: boolean): void {
    if (!changed) return;
    for (const listener of this.listeners) {
      try { listener(); } catch { /* Consumer disposal cannot fail domain operations. */ }
    }
  }
}
