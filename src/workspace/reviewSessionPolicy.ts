import { hostWorkspaceCore } from '../wasm/host';
import type { ReviewActionState, ReviewSessionActions } from './reviewSessionProtocol';

export function canRetryPrivateRefs(session: ReviewActionState, supported: boolean): boolean {
  return hostWorkspaceCore().canRetryPrivateRefs(session, supported);
}

export function reviewSessionActions(session: ReviewActionState, privateRefCleanupRetry = false): ReviewSessionActions {
  return hostWorkspaceCore().reviewSessionActions(session, privateRefCleanupRetry);
}
