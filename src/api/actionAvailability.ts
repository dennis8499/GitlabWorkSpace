import type { GitLabMergeRequest, GitLabProject, GitLabUser } from './types';
import { hostWorkspaceCore } from '../wasm/host';
import type { ActionAvailability } from './actionAvailabilityProtocol';

/** A failed permission probe is unknown, never proof of denied access. */
export async function checkPermissionAvailability(check: () => Promise<boolean>, deniedReason: string,
  sanitize: (message: string) => string): Promise<ActionAvailability> {
  try { return await check() ? { status: 'allowed' } : { status: 'denied', reason: deniedReason }; }
  catch (error) {
    return { status: 'unknown', reason: '無法確認操作權限，請重新檢查。',
      details: sanitize(error instanceof Error ? error.message : '權限檢查未完成。') };
  }
}

/** REST Issue deletion requires owner access; Work Item deletion has different rules. */
export function issueDeleteAvailability(project: GitLabProject, user: GitLabUser): ActionAvailability {
  return hostWorkspaceCore().issueDeleteAvailability(project, user);
}

export function mergeAvailability(request: GitLabMergeRequest, reviewedSha?: string): ActionAvailability {
  return hostWorkspaceCore().mergeAvailability(request, reviewedSha);
}
