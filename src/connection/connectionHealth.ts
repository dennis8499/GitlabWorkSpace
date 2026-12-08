import { hostWorkspaceCore } from '../wasm/host';
import type { GitLabConnectionState } from './connectionState';

/** Only current authenticated traffic informs health. */
export function observeConnection(state: GitLabConnectionState, error?: unknown): GitLabConnectionState {
  const status = hostWorkspaceCore().observeGitLabConnection(error);
  return status ? { status } : state;
}
