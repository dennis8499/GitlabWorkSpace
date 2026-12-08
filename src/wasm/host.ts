import { createRequire } from 'node:module';
import type { ActionAvailability } from '../api/actionAvailabilityProtocol';
import type { GitLabReadInvalidation } from '../api/gitLabReadKeys';
import type { GitLabMergeRequest, GitLabProject, GitLabUser } from '../api/types';
import type { GitLabAccount } from '../connection/accountProtocol';
import type { GitLabConnectionState } from '../connection/connectionState';
import type { GitDiffLine } from '../git/gitDiffProtocol';
import type { GitGraphWireLayout } from '../git/gitGraphProtocol';
import type { GitCommitSummary, GitRebasePlan, GitRebaseTodoEntry } from '../git/gitProtocol';
import type { GitRemoteAddress } from '../git/gitRemotePolicy';
import type { NotificationInput } from '../notifications/notificationCenter';
import type { NotificationLevel, NotificationSnapshot, NotificationTarget } from '../notifications/notificationProtocol';
import type { CompactOperationReceipt, OperationOutcome, OperationProgress, OperationSnapshot, WorkspaceOperationState } from '../workspace/operationProtocol';
import type { OperationReplica } from '../workspace/actionController';
import type { SelectIssueGraphIndices } from '../workspace/issueGraph';
import type { IssueDraft, IssueDraftBundle, WorkspaceMode, WorkspaceResponse, WorkspaceSnapshot, WorkspaceTimerEntry } from '../workspace/workspaceProtocol';
import type { WorkflowKitPolicy, WorkflowKitPolicyInput } from '../workspace/workflowKitPolicy';
import type { BmadEntrypointBindings } from '../workspace/bmadEntrypoints';
import type { ReviewActionState, ReviewSessionActions } from '../workspace/reviewSessionProtocol';
import type { UiIntentTicket } from '../workspace/hostUiIntents';
import type { UiIntentField, UiIntentMetadata, UiIntentValues } from '../workspace/uiIntentProtocol';

export type RequestBudgetLimit = 'requests' | 'bytes' | 'time';

interface RequestBudgetState {
  readonly deadline: number;
  readonly sent: number;
  readonly received: number;
  reserve(now: number, aborted: boolean): RequestBudgetLimit | undefined;
  consume(bytes: number): RequestBudgetLimit | undefined;
}

interface GitLabReadValueStore {
  get(key: string, now: number): [value: unknown, fetchedAt: number, expiresAt: number] | undefined;
  store(key: string, value: unknown, fetchedAt: number, lifetimeMs: number, bytes: number): void;
  delete(key: string): void;
  expire(now: number): void;
  keys(): string[];
  clear(): void;
}

interface GitLabWriteInvalidationScope {
  readonly groupId: number | undefined;
  readonly projectId: number | undefined;
  readonly resource: GitLabReadInvalidation['resource'];
  setGroupIds(ids: Float64Array): void;
  matches(key: string): boolean;
  free(): void;
}

interface WorkspaceSnapshotStream {
  reset(): void;
  next(snapshot: WorkspaceSnapshot, scope: string): Extract<WorkspaceResponse, { type: 'snapshot' | 'snapshotPatch' }> | undefined;
}

interface HostOperationState {
  readonly revision: number;
  get(id: string): WorkspaceOperationState | undefined;
  reserve(operation: WorkspaceOperationState): WorkspaceOperationState | undefined;
  restoreReceipt(id: string, receipt: CompactOperationReceipt): WorkspaceOperationState | undefined;
  admit(id: string, receiptFailed: boolean, now: number): WorkspaceOperationState | undefined;
  note(id: string, outcome: OperationOutcome): void;
  progress(id: string, progress: OperationProgress): WorkspaceOperationState | undefined;
  finish(id: string, outcome: OperationOutcome, now: number): WorkspaceOperationState | undefined;
  fail(id: string, error: string, effect: unknown, cancelled: boolean, now: number): WorkspaceOperationState | undefined;
  resolve(id: string, outcome: OperationOutcome, now: number): WorkspaceOperationState | undefined;
  recover(operation: WorkspaceOperationState, outcome: OperationOutcome, now: number): WorkspaceOperationState | undefined;
  receipt(id: string): CompactOperationReceipt | undefined;
  markSaved(id: string): void;
  retirementCandidates(limit: number): Array<[id: string, revision: number | undefined]>;
  retire(id: string, revision: number | undefined, retainReceipt: boolean): void;
  list(scope?: string): WorkspaceOperationState[];
  snapshot(scope?: string, requested?: string[], stored?: Map<string, CompactOperationReceipt>): OperationSnapshot;
}

interface HostNotificationState {
  readonly unreadCount: number;
  discardAll(): void;
  snapshot(): NotificationSnapshot;
  containsOperation(id: string): boolean;
  publish(input: NotificationInput & { id: string; title: string; level: NotificationLevel; defaultTarget?: NotificationTarget }, now: number): boolean;
  updateState(key: string, signature?: string): boolean;
  recordOperation(operation: WorkspaceOperationState, signature: string): NotificationInput | undefined;
  markRead(ids?: readonly string[], revision?: number): boolean;
  remove(id: string): boolean;
  clear(revision: number): boolean;
}

type AccountChange = { type: 'group'; id: string; group?: GitLabAccount['group'] }
  | { type: 'user'; id: string; user: GitLabUser }
  | { type: 'needsLogin'; id: string }
  | { type: 'logout'; id: string; remove: boolean };

interface IssueTimerLedger {
  restore(entries: WorkspaceTimerEntry[], now: number): boolean;
  clear(): void;
  list(): WorkspaceTimerEntry[];
  tick(now: number): 'unchanged' | 'changed' | 'persist';
  markSaved(now: number): void;
  requireCapacity(): void;
  add(entry: WorkspaceTimerEntry): WorkspaceTimerEntry;
  pause(id: string, now: number): WorkspaceTimerEntry;
  resume(id: string, now: number): WorkspaceTimerEntry;
  stop(id: string, now: number): WorkspaceTimerEntry;
  requireEditable(id: string): void;
  edit(id: string, elapsed: number, summary: string, spentAt: string | undefined, now: number): WorkspaceTimerEntry;
  beginSubmission(id: string, now: number): WorkspaceTimerEntry;
  cancelUnsavedSubmission(id: string, error: string): void;
  finishSubmission(id: string, outcome: 'applied' | 'none' | 'unknown', error: string | undefined, now: number): WorkspaceTimerEntry;
  acknowledge(id: string, now: number): void;
}

interface WorkspaceCore extends BmadEntrypointBindings {
  abiVersion(): number;
  canRetryPrivateRefs(session: ReviewActionState, supported: boolean): boolean;
  canResetCodexRun(state: string): boolean;
  reviewerRepositoryIndex(input: string, repositories: readonly { name: string; path: string }[]): number | undefined;
  reviewSessionActions(session: ReviewActionState, cleanupRetry: boolean): ReviewSessionActions;
  selectIssueGraphIndices: SelectIssueGraphIndices;
  reconcileProjectSelection(selected: Float64Array, available: Float64Array): Float64Array;
  toggleProjectSelection(selected: Float64Array, projects: Float64Array, checked: boolean): Float64Array;
  mergeRequestVersionMatches(value: unknown, refs: { base_sha: string; start_sha: string; head_sha: string }, id?: number): boolean;
  mergeRequestDiffComplete(state: unknown, realSize: unknown, changes: number): boolean;
  parseIssueDraftBundle(input: string): IssueDraftBundle;
  buildIssueDraftDescription(analysisId: string, draft: IssueDraft): string;
  containsIssueDraftMarker(description: string | null | undefined, analysisId: string, draftId: string): boolean;
  issueDraftPathMatches(path: string, projectPath: string): boolean;
  normalizeWorkspaceMode(value: unknown): WorkspaceMode;
  layoutGitGraph(commits: readonly GitCommitSummary[]): GitGraphWireLayout;
  gitFetchArguments(remote: string, branch: string | undefined, prune: boolean): string[];
  gitNetworkRemoteUrl(args: readonly string[], remotes: readonly GitRemoteAddress[]): string | undefined;
  checkedGitRef(name: string): string;
  checkedGitText(value: string, label: string): string;
  validatePartialPatch(patch: string, relativePath: string): void;
  sameRebasePlan(first: GitRebasePlan, second: GitRebasePlan): boolean;
  validateRebaseTodo(plan: GitRebasePlan, todo?: GitRebaseTodoEntry[]): void;
  makeDiffLines(diff: string): GitDiffLine[];
  makeSelectedPatch(diff: string, file: string, selectedLines: number[]): string;
  normalizeGitLabBaseUrl(input: string): string;
  isAllowedGitRemote(baseUrl: string, remoteUrl: string): boolean;
  isTrustedGitLabRemote(baseUrl: string | undefined, remoteUrl: string): boolean;
  GitLabRequestBudgetState: new (requests: number, bytes: number, timeoutMs: number, now: number) => RequestBudgetState;
  GitLabReadValues: new (capacity: number, maxBytes: number) => GitLabReadValueStore;
  GitLabWriteInvalidation: new (pathname: string, graphqlProject: number | undefined,
    graphqlResource: 'issues' | 'mergeRequests' | undefined) => GitLabWriteInvalidationScope;
  gitLabReadLifetimeMs(key: string): number;
  gitLabNamespaceInGroup(namespace: string, group: string | undefined): boolean;
  issueDeleteAvailability(project: GitLabProject, user: GitLabUser): ActionAvailability;
  mergeAvailability(request: GitLabMergeRequest, reviewedSha?: string): ActionAvailability;
  SnapshotStream: new (newId: () => string) => WorkspaceSnapshotStream;
  HostOperationState: new (sessionId: string) => HostOperationState;
  HostNotificationState: new (sessionId: string) => HostNotificationState;
  readGitLabAccounts(stored: unknown, identify: (url: string, userId: number) => string): GitLabAccount[];
  validateGitLabAccountUser(user: unknown): void;
  saveGitLabAccount(previous: GitLabAccount[], id: string, url: string, user: GitLabUser): { account: GitLabAccount; accounts: GitLabAccount[] };
  changeGitLabAccounts(previous: GitLabAccount[], change: AccountChange): GitLabAccount[] | undefined;
  legacyGitLabIdentity(knownId: unknown, network: boolean): { kind: 'known'; user: GitLabUser } | { kind: 'verify' | 'defer' };
  observeGitLabConnection(error: unknown): GitLabConnectionState['status'] | undefined;
  OperationReplicaState: new () => OperationReplica;
  HostUiIntentState: new () => {
    readonly generation: number;
    register(field: UiIntentField, metadata: UiIntentMetadata): UiIntentTicket & { serial: number };
    current(field: UiIntentField, serial: number): boolean;
    navigate(values: Partial<UiIntentValues>): number;
  };
  WorkspaceRequestValidator: new (schema: unknown) => { isValid(value: unknown): boolean };
  workflowKitPolicy(input: WorkflowKitPolicyInput): WorkflowKitPolicy;
  IssueTimerState: new () => IssueTimerLedger;
  parseTimeEntryDuration(value: string): number;
  gitLabDuration(seconds: number): string;
}

const requireBinding = createRequire(__filename);
let core: WorkspaceCore | undefined;

export function hostWorkspaceCore(): WorkspaceCore {
  if (core) return core;
  const module = requireBinding('../../wasm/workspace_core.js') as WorkspaceCore;
  if (module.abiVersion() !== 1) throw new Error('GitLab Workspace WASM ABI differs from the Extension Host.');
  core = module;
  return core;
}

export function createHostOperationReplica(): OperationReplica {
  return new (hostWorkspaceCore().OperationReplicaState)();
}
