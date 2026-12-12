/** A verified WorkflowKit must declare this before CommitReviewer can run. */
export const COMMIT_IDENTITY_CAPABILITY = 'commit-identity-freshness-v2';

export interface CommitReviewSessionSummary {
  rootId: string;
  sessionId: string;
  snapshotId: string;
  repository: string;
  mode: 'commit' | 'mr';
  capturedAt: string;
  branch: string | null;
  headSha: string | null;
  schema: 'commit-reviewer-facts/v1' | 'commit-reviewer-facts/v2';
  aliases: string[] | null;
  inWorkspace: boolean;
}
