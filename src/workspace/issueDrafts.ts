import type { GitLabProject } from '../api/types';
import { hostWorkspaceCore } from '../wasm/host';
import type { IssueDraft, IssueDraftBundle } from './workspaceProtocol';

export function parseIssueDraftBundle(input: string): IssueDraftBundle {
  return hostWorkspaceCore().parseIssueDraftBundle(input);
}

export function matchDraftProject(path: string, projects: readonly GitLabProject[]): GitLabProject {
  const core = hostWorkspaceCore();
  const matches = projects.filter(project => core.issueDraftPathMatches(path, project.path_with_namespace));
  if (matches.length !== 1) throw new Error(`找不到唯一的 Group 專案「${path}」。請在 Issue 草稿中使用 GitLab 完整專案路徑。`);
  return matches[0];
}

export function buildIssueDraftDescription(analysisId: string, draft: IssueDraft): string {
  return hostWorkspaceCore().buildIssueDraftDescription(analysisId, draft);
}

export function containsIssueDraftMarker(description: string | null | undefined, analysisId: string, draftId: string): boolean {
  return hostWorkspaceCore().containsIssueDraftMarker(description, analysisId, draftId);
}
