import init, { layoutGitGraph as layout, makeDiffLines as diffLines } from 'gitlab-workspace-git-graph';
import type { GitDiffLine } from '../git/gitDiffProtocol';
import type { GitGraphLayout, GitGraphWireLayout } from '../git/gitGraphProtocol';
import type { GitCommitSummary } from '../git/gitProtocol';

export { gitGraphColor, makeSelectedPatch } from 'gitlab-workspace-git-graph';

export async function initializeGitCore(): Promise<void> {
  await init();
}

export function layoutGitGraph(commits: readonly GitCommitSummary[]): GitGraphLayout {
  const { rows, lanes } = layout(commits) as GitGraphWireLayout;
  return { rows: new Map(rows), lanes };
}

export function makeDiffLines(diff: string): GitDiffLine[] {
  return diffLines(diff) as GitDiffLine[];
}
