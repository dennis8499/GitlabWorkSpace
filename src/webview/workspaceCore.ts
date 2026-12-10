import init, { abiVersion, normalizeWorkspaceMode as normalize, OperationReplicaState, UiSelectionState,
  reconcileProjectSelection, toggleProjectSelection, bmadAutoBuildIssue, bmadEntrySkills, bmadRequestSkill,
  reviewerRepositoryIndex } from 'gitlab-workspace-wasm';
import { skillGuideCommands } from './skillsGuideData';
import { bmadEntrypointPolicy } from '../workspace/bmadEntrypoints';
import { ActionController } from '../workspace/actionController';
import { repositorySelection } from '../workspace/repositorySelection';
import type { WorkspaceMode } from '../workspace/workspaceProtocol';
import type { UiIntentField, UiIntentId, UiIntentMetadata, UiIntentValues } from '../workspace/uiIntentProtocol';

export { SnapshotReceiver, IssueGraphSelectionIndex } from 'gitlab-workspace-wasm';
export const projectSelection = repositorySelection({ reconcileProjectSelection, toggleProjectSelection });
export const bmadPolicy = bmadEntrypointPolicy({ bmadAutoBuildIssue, bmadEntrySkills, bmadRequestSkill });
export const skillGuide = skillGuideCommands(reviewerRepositoryIndex);

export async function initializeWorkspaceCore(): Promise<void> {
  await init();
  if (abiVersion() !== 1) throw new Error('GitLab Workspace WASM ABI differs from the Webview.');
}

export function normalizeWorkspaceMode(value: unknown): WorkspaceMode {
  return normalize(value) as WorkspaceMode;
}

export function createActionController(send: ConstructorParameters<typeof ActionController>[0]): ActionController {
  return new ActionController(send, () => new OperationReplicaState());
}

type Values = Partial<UiIntentValues>;
export interface UiSelectionIntents {
  readonly hostGeneration: number;
  begin(field: UiIntentField): UiIntentMetadata;
  snapshot(values: Values, generation?: number, sessionId?: string): Values;
  result(message: { uiIntentId: UiIntentId; field: UiIntentField; value: UiIntentValues[UiIntentField]; hostNavigationGeneration: number }): Values | undefined;
  blocked(field: UiIntentField, id: UiIntentId | undefined): Values;
  navigate(generation: number, values: Values, sessionId?: string): Values;
  reset(): void;
}

export function createUiSelectionIntents(initial: UiIntentValues): UiSelectionIntents {
  const viewId = globalThis.crypto?.randomUUID?.() ?? 'view-' + Date.now() + '-' + Math.random().toString(36).slice(2);
  return new UiSelectionState(initial, viewId);
}
