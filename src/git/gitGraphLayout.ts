import { hostWorkspaceCore } from '../wasm/host';
import type { GitGraphLayout } from './gitGraphProtocol';
import type { GitCommitSummary } from './gitProtocol';

export function layoutGitGraph(commits: readonly GitCommitSummary[]): GitGraphLayout {
  const { rows, lanes } = hostWorkspaceCore().layoutGitGraph(commits);
  return { rows: new Map(rows), lanes };
}
