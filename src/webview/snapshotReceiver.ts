import type { WorkspaceResponse, WorkspaceSnapshot } from '../workspace/workspaceProtocol';

type Snapshot = Extract<WorkspaceResponse, { type: 'snapshot' }>;
type Patch = Extract<WorkspaceResponse, { type: 'snapshotPatch' }>;

/** Apply ordered patches and ask for a single full snapshot when a delivery was missed. */
export class SnapshotReceiver {
  private current?: { streamId: string; scope: string; version: number; snapshot: WorkspaceSnapshot };
  private readonly retired = new Set<string>();
  private resyncRequested = false;

  receive(message: Snapshot | Patch): Snapshot | { type: 'resyncWorkspace' } | undefined {
    const { streamId, scope, version } = message;
    if (streamId && this.retired.has(streamId)) return;
    const current = this.current;
    const same = current && current.streamId === streamId && current.scope === scope;
    if (same && version !== undefined && version < current.version) return;
    if (message.type === 'snapshotPatch') {
      if (same && message.version === current.version) return;
      if (!same || current.version !== message.baseVersion || message.version <= message.baseVersion) {
        if (this.resyncRequested) return;
        this.resyncRequested = true;
        return { type: 'resyncWorkspace' };
      }
      const snapshot = { ...current.snapshot, ...message.changes };
      for (const key of message.cleared) delete snapshot[key];
      message = { type: 'snapshot', snapshot, streamId, scope, version };
    }
    if (streamId && scope && version !== undefined) {
      if (current && current.streamId !== streamId) this.retired.add(current.streamId);
      this.current = { streamId, scope, version, snapshot: message.snapshot };
    } else this.current = undefined;
    this.resyncRequested = false;
    return message;
  }
}
