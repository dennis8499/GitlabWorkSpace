import { randomUUID } from 'node:crypto';
import type { WorkspaceSnapshot } from './workspaceProtocol';
import { hostWorkspaceCore } from '../wasm/host';

/** One ordered stream per visible Webview. */
export class SnapshotTransport {
  private readonly stream;

  constructor() {
    const { SnapshotStream } = hostWorkspaceCore();
    this.stream = new SnapshotStream(randomUUID);
  }

  reset(): void { this.stream.reset(); }

  next(snapshot: WorkspaceSnapshot, scope: string) {
    return this.stream.next(snapshot, scope);
  }
}
