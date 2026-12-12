import { prepareWebviewHtml } from '../webviewSecurity';
import { commitReviewRuntime, readInstalledCommitReviewer } from './commitReviewer';
import { commitReviewWorkspace, listCommitReviewSessions as readCommitReviewSessions, resolveCommitReviewSession } from './commitReviewSessions';
import { buildCommitResumePrompt } from '../webview/commitGuideData';
import { readMergeNoFetchSupport, readReviewerCapabilities } from './reviewerCapabilities';
import * as vscode from 'vscode';
import { assertWorkspaceAction, getWorkspaceCapabilities } from './workspaceCapabilities';
import { createHash, randomUUID } from 'node:crypto';
import { compareVersions } from './workflowKitVersion';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { AsyncLocalStorage } from 'node:async_hooks';
import { lstat, access, readFile, realpath, mkdir, cp } from 'node:fs/promises';
import path from 'node:path';
import { GitLabApiError, gitLabWriteFailureEffect, type GitLabClient } from '../api/gitLabClient';
import { timeEntryTimestamp } from '../api/timeEntry';
import { mergeAvailability } from '../api/actionAvailability';
import { sanitizeDiagnostic, sanitizeFeedbackDiagnostics } from '../logging/diagnosticText';
import { GitLabBudgetExceededError, GitLabRequestBudget } from '../api/gitLabRequestBudget';
import { withReadObservation, type ReadObservation } from '../api/readObservation';
import { readVerifiedMergeRequestDiff } from './mergeRequestDiffRead';
import { resolveMergeRequestFile, readMergeRequestFile, type MergeRequestDiffRequest } from './mergeRequestNativeDiff';
import { getNativeDocuments } from '../git/nativeDocuments';
import { gitLabReadLifetimeMs, groupBoardReadKey, groupWorkspaceReadKey, type GitLabReadInvalidation } from '../api/gitLabReadKeys';
import type { GitLabGraphWorkItem, GitLabGroup, GitLabIssue, GitLabIssueBoard, GitLabMergeRequest, GitLabMilestone, GitLabProject, GitLabUser, GitLabPage, GitLabBoardMembershipCursor, GitLabIssueGraphCursor } from '../api/types';
import type { IssueFormOptions } from '../issues/protocol';
import type { IssuePanels } from '../issues/issuePanel';
import { cloneProjects, createScopedGitEnvironment, prepareOperationLayout, projectRemoteIdentity, projectRemoteMatches, syncLocalDefaultBranches } from '../git/cloneService';
import { resolveLocalRepositoryLayout } from './localRepositoryLayout';
import { groupRepositoryPath, inspectWorkflowKitInstallRoot, localRepositoryStateAsync, resolveWorkflowKitInstallRoot, sameLocalPath, type WorkspaceRootResolution } from './workspacePaths';
import { resolveBaPythonRuntime, resolvePythonExecutable, resolvePythonRuntime, withPythonRuntimeScope } from './pythonRuntime';
import { workflowKitFailure } from './workflowKitResult';
import type { BmadWorkflowController } from './bmadWorkflowController';
import { bmadStatusRequest, buildBmadCommand } from './bmadCommand';
import { bmadRequestSkill } from './bmadEntrypointPolicy';
import { BmadArtifactStore, BmadProjectApplyError, captureBmadLiveBaseline, type BmadArtifactCapture } from './bmadArtifactStore';
import { prepareBmadContinuation, seedBmadContinuation } from './bmadContinuation';
import { bmadKitTaskIssue } from './bmadKit';
import { inspectBmadEnvironment } from './bmadEnvironment';
import { captureLocalWikiBaseline, collectLocalWikiQuality, localWikiCoveragePlan } from './localWikiQuality';
import { ensureManagedRepositoryCache } from '../codex/managedRepository';
import { ownedStoragePath } from '../storage/ownedStorage';
import { actionUsesGitLab } from './gitLabDependency';
import type { CodexCliRunState, CodexCliRunSummary, CodexCliSource } from '../codex/cliProtocol';
import { fillCodexChatDraft, watchCodexChatTab } from '../codex/chatDraft';
import { probeCliBuildAuto } from '../codex/buildAutoCli';
import { openManualCodexTerminal, resolveCodexPowerShell, type ManualCodexTerminal } from '../codex/manualTerminal';
import { resolveCodexExecutable, type CodexExecutable } from '../codex/process';
import { CodexTerminal, confirmCodexTerminalExit } from '../codex/terminal';
import { withWorkflowExecution, workflowGit, workflowHash } from '../codex/projectWorkflows';
import { readSavedReviewLaunch, saveReviewLaunchRequest, reviewRunnerRuntime, reviewRunnerWritableRoots } from './reviewLaunch';
import { supportsReviewLaunch } from './reviewLaunchProtocol';
import { canRetryPrivateRefs, reviewSessionActions } from './reviewSessionPolicy';
import { supportsPrivateRefCleanup, type WorkflowKitRunnerBinding } from './reviewSessionProtocol';
import { atomicNetworkJson, NetworkLeaseError, networkRuntimeRoot, reportWorkflowLeaseError } from '../api/localNetworkLease';
import { execLeasedFile, withWindowsExecutionLeases, type WindowsLeaseToken } from '../api/windowsLocalLease';
import { ApiControlRecovery, type ApiControlInspection, type ApiControlLaunch } from '../connection/apiControlRecovery';
import { GitLabNetworkError } from '../api/gitLabNetworkGate';
import { CodexReviewLeasePool, CodexWorkspaceLease, type CodexLeaseHandle } from '../codex/workspaceLease';
import { canonicalRuntime } from '../codex/taskValidation';
import type { BmadEnvironmentCheck } from './bmadEnvironmentProtocol';
import type { BmadCommandRequest, BmadWorkflowSnapshot } from './bmadProtocol';
import { IssueTimeTracker, gitLabDuration } from './timeTracker';
import { OperationTracker, isActiveOperation, type WorkspaceOperationState } from './operations';
import { EditorDraftConflict, EditorDraftStore } from './editorDraftStore';
import { ISSUE_DRAFT_EDITOR, mergeRequestDraftEditor } from './workspaceProtocol';
import type { EditorDraftRequest, EditorDraftOutcome, EditorDraftResult } from './editorDraftProtocol';
import { SnapshotTransport } from './snapshotTransport';
import { HostUiIntents, type UiIntentTicket } from './hostUiIntents';
import { uiIntentField, type UiIntentField, type UiIntentValues } from './uiIntentProtocol';
import { codexCliResourceKey, codexReviewerTool, describeAction, effectiveOperationScope } from './actionPolicy';
import { NotificationCenter } from '../notifications/notificationCenter';
import { collectWorkspaceFeedback } from '../notifications/workspaceFeedback';
import type { NotificationTarget, NotificationOrigin } from '../notifications/notificationProtocol';
import { issueGraphEdge, issueGraphNodeKey, mapWithConcurrency, type IssueGraphNode, type IssueGraphSnapshot } from './issueGraph';
import { buildIssueDraftDescription, containsIssueDraftMarker, matchDraftProject, parseIssueDraftBundle } from './issueDrafts';
import { WORKFLOW_KIT_RELEASES, TOOL_SOURCE_KEY, type WorkflowKitHelper } from './workflowKitReleases';
import type { BranchFreshness, ConnectedScope, LoadedWorkspaceIdentity, DraftIssueResult, InstalledWorkflowKitState, IssueDetailTab, IssueDraft, CloneOperationState, SkillsContext, IssueNavigation, MergeRequestDetail, OperationRecoveryMetadata, RemoteToolSource, WorkspaceMode, WorkspaceRequest, WorkspaceResponse, WorkspaceSection, WorkspaceSectionState, WorkspaceSnapshot, WorkspaceTimerEntry } from './workspaceProtocol';
import { parseWorkspaceRequest, WorkspaceProtocolError } from './workspaceRequestValidation';
import { promptNativeAccountLogin, type NativeAccountLogin } from '../connection/nativeAccountLogin';
import { workspaceSettingIds, type WorkspaceSettingId } from './workspaceProtocol';
import { WorkflowKitService, WorkflowKitVersionMismatchError, type WorkflowKitBaInstallRuntime } from './workflowKitService';
import type { WorkflowKitStatusProof } from './workflowKitIntegration';
import { workflowKitInstallationVerified, workflowKitInterfaceCompatible } from './workflowKitCompatibility';
import { hostWorkspaceCore } from '../wasm/host';
import type { GitLabSession } from '../connection/session';
import { normalizeGitLabBaseUrl } from '../api/urlPolicy';
import type { AccountOperation, AccountPanelIntent } from '../connection/accountProtocol';
import type { GroupWorkspaceMatch } from './workspaceEnvironment';
import { ProjectEnvironmentSnapshotCache } from './projectEnvironmentSnapshotCache';
import { PROJECT_FOLDER_KEY, PROJECT_ROOT_SETTING, resolveProjectRootContext, selectedProjectFolder, type ProjectFolder, type ProjectRootContext } from './projectRoot';
import { resolveSkillsContext } from './skillsContext';
import { buildSkillGuideContext, canCopySkillPrompt, getSkillGuideCards, MERGE_NETWORK_DEFAULT, MERGE_NETWORK_LOCAL, type SkillGuideContext } from '../webview/skillsGuideData';
import { buildSkillGuidePrompt, resolveReviewerRepository } from './skillGuideCommands';
import { collectReviewerRepositories } from './reviewerRepositories';
import { readReviewerBranches } from './reviewerBranches';
import { readReviewSessions, readReviewJob, parseReleaseReviewProgress, assertMergeNetworkMode, sameReviewPath, readVerifiedReviewPublication, cancelReviewSession, reviewSessionScript, invalidateReviewAuth, reviewerAuthScope, defaultReviewRuntime, reviewRuntimeCandidates, resolveReviewRuntime, sharedReviewCacheRoot, sharedReviewCacheV2Root } from './reviewSessions';
import { installedReviewerIdentity, isReviewerTool, type ReviewerToolId } from './reviewSessionProtocol';
import { readInstalledReviewerBinding } from './installedReviewer';
import { readWorkflowKitRunnerBinding, workflowKitBaHelper, workflowKitPythonCommand, type VerifiedWorkflowKitInstallation } from './workflowKitRunner';
import { baWorkbenchHandoff, readBaEnvironmentKey, startBaVerification, type BaVerificationSelection } from './baVerificationTask';
import type { WorkflowKitPolicy } from './workflowKitPolicy';
import { GitRepositoryService } from '../git/gitRepositoryService';
import { isGitPanelRequest, isGitWriteAction, isGitRefName } from '../git/gitProtocol';
import type { GitPanelMessage } from '../git/gitProtocol';
import type { LogContext } from '../logging/logProtocol';
import type { LogOutcome } from '../logging/operationLog';

import { localPathKey, DEFAULT_SCAN_EXCLUDES, type RepositoryScanState, type ScannedRepository } from '../git/repositoryScanner';

const execFileAsync = promisify(execFile);
const SELECTED_MODE_KEY = 'gitlabWorkspace.workspace.mode';
const MR_WRITES_KEY = 'gitlabWorkspace.pendingMrWrites.v1';
const SELECTED_GIT_REPOSITORY_KEY = 'gitlabWorkspace.selectedGitRepositoryId';
const REVIEW_SHA = /^(?:[a-f0-9]{40}|[a-f0-9]{64})$/;
const codexLeaseKey = (root: string) => createHash('sha256').update(process.platform === 'win32' ? root.toLowerCase() : root).digest('hex');

interface WorkflowCliPreparation {
  title: string;
  root: string;
  executionRoot?: string;
  writableRoots: string[];
  prompt: string;
  skill: { name: string; path: string };
  ba?: BaVerificationSelection & { installation: VerifiedWorkflowKitInstallation };
  disposeTask?: () => Promise<void>;
  reviewerRuntimeRoots?: string[];
  review?: { tool: ReviewerToolId; requestId: string; runtimeRoot: string; workspace: string; repository: string };
  finish?: () => Promise<void>;
  rollback?: () => Promise<void>;
  reset?: () => Promise<void>;
  verifyHandoff?: () => Promise<void>;
}

interface TrackedCodexRun {
  source: CodexCliSource;
  key: string;
  nativeReviewKey?: string;
  scope: string;
  operationId?: string;
  summary: CodexCliRunSummary;
  blocking: boolean;
  handedOff?: boolean;
  terminal?: vscode.Terminal;
  close?: () => Promise<void>;
  cleanup?: () => Promise<boolean>;
  reset?: () => Promise<void>;
}

interface PreparedNativeReview {
  prompt: string;
  reviewRequestId: string;
  runtimeRoot: string;
  workspace: string;
  repository: string;
  runner?: WorkflowKitRunnerBinding;
  localOnly?: boolean;
  verifyHandoff: () => Promise<void>;
}

interface CliMergeRequestBinding {
  project: GitLabProject;
  title: string;
  head: string;
  base: string;
  sourceProjectId: number;
  targetBranch: string;
}
const ALLOWED_MODES = new Set<WorkspaceMode>(['dashboard', 'clone', 'sa', 'bmad', 'developer', 'reviewer', 'git']);

interface PendingMrWrite { key: string; marker: string; connectedScope: ConnectedScope; operationId?: string; projectId: number; iid: number; discussionId?: string; state: 'sending' | 'uncertain'; }
type ActionMetadata = Pick<WorkspaceRequest, 'operationId' | 'operationScope' | 'hostSessionId' | 'scopeEpoch'>;
type ActionOutcome = Parameters<OperationTracker['noteOutcome']>[1];
interface WorkspaceRefreshOptions {
  forceNetwork?: boolean;
  forceRepositories?: boolean;
  refreshGitSnapshot?: boolean;
  reason?: string;
}

interface WorkflowKitRefreshTask {
  signature: string;
  installing: boolean;
  signal?: AbortSignal;
  task: Promise<WorkflowKitStatusProof | undefined>;
}

/** A failed read may leave the server's cooldown active after its request ends. */
function readFailureTransport(state: WorkspaceSectionState | undefined, error: unknown): Pick<WorkspaceSectionState, 'transportStage' | 'retryAt'> {
  const reported = error && typeof error === 'object' && 'retryAt' in error && typeof error.retryAt === 'number' ? error.retryAt : undefined;
  const retryAt = reported ?? (state?.transportStage === 'cooldown' ? state.retryAt : undefined);
  return retryAt !== undefined && Number.isFinite(retryAt) && retryAt > Date.now()
    ? { transportStage: 'cooldown', retryAt } : { transportStage: undefined, retryAt: undefined };
}

export class WorkspacePanel implements vscode.Disposable {
  private gitLabWritesInFlight = 0;
  private codexTerminal?: CodexTerminal;
  private readonly cliTerminals = new Map<vscode.Terminal, { gitLab: boolean; close: () => Promise<void> }>();
  private readonly cliSettlements = new Set<Promise<void>>();
  private readonly codexReviewLeases = new CodexReviewLeasePool();
  private readonly cliRuns = new Map<string, TrackedCodexRun>();
  private readonly baChatClosers = new Set<() => void>();
  private cliInputQueue: Promise<unknown> = Promise.resolve();
  private cliShuttingDown = false;
  private readonly bmadAutoBuildProofs = new Map<string, NonNullable<BmadWorkflowSnapshot['autoBuild']>>();
  private projectEnvironmentSnapshots?: ProjectEnvironmentSnapshotCache;
  private bmad?: BmadWorkflowController;
  private bmadEnvironment?: BmadEnvironmentCheck;
  private bmadEnvironmentRead?: { root?: string; task: Promise<void> };
  private issuePreview?: WorkspaceSnapshot['issuePreview'];
  private previewGeneration = 0;
  private previewAbort?: AbortController;
  private writesInFlight = 0;
  private accountTransitionBusy = false;
  private accountOperation?: AccountOperation;
  private pendingAccountPanel?: AccountPanelIntent;
  private accountLoginRequestId?: string;
  private readonly accountLoginReceipts = new Map<string, Extract<WorkspaceResponse, { type: 'accountLoginResult' }>>();
  private localWorkspaceRepositories: ScannedRepository[] = [];
  private reviewerNativeRepositories: ScannedRepository[] = [];
  private reviewerWorkspaceFolders?: { signature: string; folders: string[]; inventoryRevision: string };
  private inventoryTask?: { revision: string; task: Promise<void> };
  private inventoryRefreshEpoch = 0;
  private repositoryScan: RepositoryScanState = { status: 'idle', checkedDirectories: 0, repositories: [], errors: [], excludes: DEFAULT_SCAN_EXCLUDES };
  private repositoryScanAbort?: AbortController;
  private repositoryOperationAbort?: AbortController;
  private inventoryGeneration = 0;
  private panel?: vscode.WebviewPanel;
  private readonly timer: IssueTimeTracker;
  private readonly workflowKit: WorkflowKitService;
  private interval?: NodeJS.Timeout;
  private timerVersion = 0;
  private issueGraphVersion = 0;
  private timerTickInFlight = false;
  private localRepositoryStates: WorkspaceSnapshot['localRepositories'] = {};
  private localRepositoriesKey?: string;
  private localRepositoryScanGeneration = 0;
  private projectLocalRepositoryStates: WorkspaceSnapshot['projectLocalRepositories'] = {};
  private projectRepositoriesKey?: string;
  private projectRepositoryScanGeneration = 0;
  private projectContext?: ProjectRootContext;
  private cloneRoot?: string;
  private cloneRootGeneration = 0;
  private cloneRootSelecting = false;
  private workspaceMatch: GroupWorkspaceMatch = { status: 'checking', repositories: [] };
  private skillsEnvironmentGeneration = 0;
  private remoteWatchers: vscode.Disposable[] = [];
  private remoteWatchSignature = '';
  private remoteRefreshTimer?: ReturnType<typeof setTimeout>;
  private groupRoot?: string;
  private workspaceRootError?: string;
  private workspaceFoldersGeneration = 0;
  private pendingWorkspaceRefresh = false;
  private groups: WorkspaceSnapshot['groups'] = [];
  private projects: GitLabProject[] = [];
  private readonly workspaceSections: Partial<Record<WorkspaceSection, WorkspaceSectionState>> = {};
  private dashboardSections: NonNullable<WorkspaceSnapshot['dashboardSections']> = {
    local: { status: 'idle' }, gitlab: { status: 'idle' }
  };
  private workspaceSectionPages = new Map<WorkspaceSection, { scope: string; cursor?: string; complete: boolean; includeClosed: boolean; seen: Set<string>; projectRevision?: number }>();
  private readonly workspaceSectionGenerations = new Map<WorkspaceSection, number>();
  private readonly workspaceSectionAborts = new Map<WorkspaceSection, AbortController>();
  private workspaceSectionReads = new Map<WorkspaceSection, {
    scope: string; navigationScope: string; query?: string; mode?: 'next' | 'all' | 'history' | 'current';
    force: boolean; task: Promise<void>; controller?: AbortController;
  }>();
  private requestedWorkspaceSections = new Set<'boards' | 'milestones'>();
  private issueNavigation: IssueNavigation | null = null;
  private viewGeneration = 0;
  private navigationGeneration = 0;
  private viewReadAbort = new AbortController();
  private readonly pendingViewNotices: unknown[] = [];
  private pendingNotificationsOpen = false;
  private pendingSettingsOpen = false;
  private pendingSettingsOptions?: { focusSection?: 'workflowkit' | 'codex'; draftId?: string };
  private readonly gitWriteReceipts = new Map<string, Extract<GitPanelMessage, { type: 'gitActionResult' }>>();
  private groupMilestones: GitLabMilestone[] = [];
  private groupMilestonesError?: string;
  private groupIssueBoards: GitLabIssueBoard[] = [];
  private groupIssueBoardsError?: string;
  private selectedIssueBoardId?: number;
  private issueBoardContent?: WorkspaceSnapshot['issueBoardContent'];
  private issueBoardGeneration = 0;
  private issueBoardAbort?: AbortController;
  private issueBoardLoad?: { connectedScope: string; connectionEpoch: number; groupPath: string; boardId: number; username: string; cursor?: GitLabBoardMembershipCursor; issueIds: Set<number>; complete: boolean; updatedAt: number };
  private issueGraph?: IssueGraphSnapshot;
  private issueGraphGeneration = 0;
  private issueGraphAbort?: AbortController;
  private issueGraphRootLimit = 100;
  private graphReadCancellation = 0;
  private graphBoardMemberships = new Map<number, Array<{ issueId: number; projectId?: number; iid?: number }>>();
  private graphBoardLoads = new Map<number, { cursor?: GitLabBoardMembershipCursor; complete: boolean }>();
  private graphRelationLoads = new Map<string, { workItemsCursor?: GitLabIssueGraphCursor; workItemsComplete: boolean; linksCursor?: string; linksComplete: boolean; workItemsFailed?: boolean }>();
  private issueGraphPublishTimer?: NodeJS.Timeout;
  private issueGraphRequestedScope?: string;
  private issueGraphRead?: { scope: string; task: Promise<void> };
  private issueGraphVisible = false;
  private issueGraphStale = false;
  private snapshotGraphScope?: string;
  private issues: GitLabIssue[] = [];
  private mergeRequests: GitLabMergeRequest[] = [];
  private mergeRequestFilter: 'all' | 'reviewer' | 'assigned' = 'all';
  private selectedIssue?: WorkspaceSnapshot['selectedIssue'];
  private projectMembers: WorkspaceSnapshot['projectMembers'] = [];
  private selectedMergeRequest?: MergeRequestDetail;
  private mergeRequestGeneration = 0;
  private mergeRequestAbort?: AbortController;
  private mergeRequestSummaryGeneration = 0;
  private mergeRequestRead?: { key: string; force: boolean; controller: AbortController; task: Promise<void> };
  private mergeRequestBranchRead?: { key: string; controller: AbortController; task: Promise<void> };
  private readonly mergeRequestSectionAborts: Partial<Record<'diffs' | 'discussions', AbortController>> = {};
  private readonly mergeRequestSectionGenerations: Record<'diffs' | 'discussions', number> = { diffs: 0, discussions: 0 };
  private readonly mrWritesInFlight = new Set<string>();
  private selectedProjectId?: number;
  private activeMode: WorkspaceMode;
  private projectSource: 'gitlab' | 'local' = 'gitlab';
  private pendingProjectSource?: 'local';
  private repositoryScanTask?: Promise<void>;
  private developerView: 'list' | 'graph' = 'list';
  private currentUser?: GitLabUser;
  private projectRootSelecting = false;
  private workflowKitRefreshGeneration = 0;
  private workflowKitRefreshTask?: WorkflowKitRefreshTask;
  private workflowKitInstallRefreshGeneration?: number;
  private readonly editorDraftStore: EditorDraftStore;
  private readonly editorDraftSessions = new Map<string, { id: string; revision?: number; tail: Promise<void> }>();
  private readonly editorDraftWrites = new Set<Promise<void>>();
  private readonly editorDraftSubmissions = new Map<string, { key: string; ready: Promise<boolean> }>();
  private workflowKitInstallRefreshTask?: WorkflowKitRefreshTask;
  private operationTracker?: OperationTracker;
  private get operations(): OperationTracker { return this.operationTracker ??= new OperationTracker(operation => {
    this.notifications.recordOperation(operation);
    this.post({ type: 'operationChanged', operation });
  }); }
  private operationContextStorage?: AsyncLocalStorage<string>;
  private get operationContext(): AsyncLocalStorage<string> { return this.operationContextStorage ??= new AsyncLocalStorage<string>(); }
  private busyOwners?: Map<string, string>;
  private get notifications(): NotificationCenter { return this.notificationCenter ??= new NotificationCenter(); }
  private readonly skillBranchReads = new Map<string, Promise<string[]>>();
  private reviewWatcher?: vscode.FileSystemWatcher;
  private reviewWatcherRoot?: string;
  private reviewRefreshTimer?: NodeJS.Timeout;
  private reviewAuthHostNonce?: string;
  private reviewAuthTransition = false;
  private busy = false;
  private instanceCheckBusy = false;
  private repositoryOperationInProgress = false;
  private cloneOperation?: CloneOperationState;
  private webviewReady = false;
  private readyViewGeneration?: number;
  private pendingViewReady?: Extract<WorkspaceRequest, { type: 'ready' }>;
  private readonly cloneSelectionWaiters = new Map<string, { resolve: (projectIds: number[]) => void; timeout: NodeJS.Timeout }>();
  private requestGeneration = 0;
  private refreshScopeKey?: string;
  private refreshTask?: Promise<void>;
  private refreshForceNetwork = false;
  private pendingMergeRequestRead?: { projectId: number; iid: number };
  private refreshAbort?: AbortController;
  private issueOpenGeneration = 0;
  private issueOpenAbort?: AbortController;
  private loadedScopeKey?: LoadedWorkspaceIdentity;
  private snapshotTransport?: SnapshotTransport;
  private associatedRepositoryCache?: { repositories: ScannedRepository[]; projects: GitLabProject[]; value: ScannedRepository[] };
  private skillsContextCache?: { signature: string; context?: ProjectRootContext; match: GroupWorkspaceMatch; installed: InstalledWorkflowKitState; projects: GitLabProject[]; value: SkillsContext };
  private disposed = false;
  private timerQueue: Promise<unknown> = Promise.resolve();
  private issuePublishQueue: Promise<unknown> = Promise.resolve();
  private readonly issueRelationWritesInFlight = new Set<string>();
  private selectedGitRepositoryId?: string;
  private uiIntents?: HostUiIntents;
  private uiIntentRequests?: WeakMap<object, { ticket: UiIntentTicket; viewGeneration: number; epoch: number | undefined; contextKey: string }>;
  private uiCompanionRequests?: WeakMap<object, Partial<Record<UiIntentField, UiIntentTicket>>>;
  private uiChoiceContextKey?: string;
  private acknowledgedUiRequests?: WeakSet<object>;
  private gitSelectionIntent?: import('../git/gitProtocol').GitSelectionIntent;
  private gitSelectionSession?: string;
  private gitSelectionSequence = 0;
  private gitPanelReady = false;
  private gitRepositoryListDirty = false;
  private gitRepositoryListTimer?: ReturnType<typeof setTimeout>;
  private webviewMessagesSent = 0;
  private webviewMessagesReceived = 0;
  private readonly gitMessages: vscode.Disposable;
  private readonly gitRepositoryChanges: vscode.Disposable;
  private readonly readInvalidation: vscode.Disposable;
  private apiControlRecovery?: ApiControlRecovery;

  constructor(
    private readonly context: vscode.ExtensionContext,
    private readonly session: GitLabSession,
    private readonly issuePanels: IssuePanels,
    private readonly syncSidebarState?: () => void | Promise<void>,
    private readonly gitRepositories?: GitRepositoryService,
    private notificationCenter?: NotificationCenter,
    operationTracker?: OperationTracker
  ) {
    this.editorDraftStore = new EditorDraftStore(context.globalStorageUri.fsPath);
    if (operationTracker) {
      this.operationTracker = operationTracker;
      context.subscriptions.push(operationTracker.subscribe(operation => this.post({ type: 'operationChanged', operation })));
    }
    context.subscriptions.push(this.notifications.onDidChange(() => this.post({ type: 'notificationsChanged', snapshot: this.notifications.snapshot() })));
    this.timer = new IssueTimeTracker(context.globalState);
    session.setBeforeTransition(async () => {
      this.assertAccountTransitionAllowed();
      this.reviewAuthHostNonce = randomUUID();
      this.reviewAuthTransition = true;
      this.skillsContextCache = undefined;
      await this.invalidateReviewAuthObservations();
      const pause = () => this.enqueueTimer(async () => {
        for (const entry of this.timer.list()) if (entry.phase === 'running') await this.timer.pause(entry.id);
      });
      if (this.timer.list().some(entry => entry.phase === 'running') && session.log) await session.log.run('time', 'pauseForAccountChange', this.logContext(), pause);
      else await pause();
      this.previewAbort?.abort(); this.previewGeneration++;
    });
    session.setAfterTransition?.(async () => {
      if (!this.reviewAuthTransition) return;
      try { await this.invalidateReviewAuthObservations(); }
      finally { this.reviewAuthTransition = false; }
    });
    context.subscriptions.push(vscode.workspace.onDidChangeWorkspaceFolders(() => this.onWorkspaceFoldersChanged()));
    context.subscriptions.push(vscode.workspace.onDidChangeConfiguration(event => {
      if (event.affectsConfiguration('gitlabWorkspace.codex.executablePath')) {
        this.bmadAutoBuildProofs.clear();
        void this.refreshBmadWorkflow(true).catch(error => this.post({ type: 'error', message: readableError(error) }));
      }
      if (event.affectsConfiguration('gitlabWorkspace.reviewRuntimePath')) {
        this.skillsContextCache = undefined;
        this.sendSnapshot();
      }
      if (!event.affectsConfiguration(`gitlabWorkspace.${PROJECT_ROOT_SETTING}`)) return;
      this.onWorkspaceFoldersChanged();
      void Promise.resolve(this.syncSidebarState?.()).catch(() => undefined);
    }));
    const savedToolSource = context.globalState.get<unknown>(TOOL_SOURCE_KEY);
    if (savedToolSource !== 'gitea' && savedToolSource !== 'github') {
      void Promise.resolve(context.globalState.update(TOOL_SOURCE_KEY, 'github')).catch(() => undefined);
    }
    this.workflowKit = new WorkflowKitService({
      storagePath: context.globalStorageUri.fsPath,
      extensionDirectory: context.extensionUri.fsPath,
      extensionVersion: context.extension.packageJSON.version,
      log: this.session.log,
      readSource: () => context.globalState.get<unknown>(TOOL_SOURCE_KEY),
      writeSource: async source => { await context.globalState.update(TOOL_SOURCE_KEY, source); },
      pythonPath: () => vscode.workspace.getConfiguration('gitlabWorkspace').get<string>('pythonPath', 'python'),
      reportPhase: (action, phase) => this.operationPhase(action, phase),
      onMessage: message => this.post({ type: 'message', message }),
      baInstallRuntime: root => this.baInstallRuntime(root),
      runHelper: (args, timeout, installerPath, beforeLaunch, ba) => this.runWorkflowKitHelper([...args], timeout, beforeLaunch, installerPath, ba),
      runWithInstallProgress: async (version, task) => await vscode.window.withProgress({ location: vscode.ProgressLocation.Notification,
        title: `Install GitLab Workspace kit v${version}`, cancellable: false }, task),
      onDidChange: () => this.sendSnapshot()
    });
    context.subscriptions.push(this.workflowKit.subscribe(() => this.sendSnapshot()));
    this.activeMode = hostWorkspaceCore().normalizeWorkspaceMode(context.globalState.get<unknown>(SELECTED_MODE_KEY));
    this.selectedGitRepositoryId = context.globalState.get<string>(SELECTED_GIT_REPOSITORY_KEY);
    this.gitMessages = gitRepositories?.onDidMessage((message) => this.post(message)) ?? { dispose: () => undefined };
    this.gitRepositoryChanges = gitRepositories?.onDidChangeRepositoryList(() => {
      this.skillBranchReads.clear();
      this.gitRepositoryListDirty = true;
      this.scheduleGitRepositoryListSend();
      this.scheduleSkillsEnvironmentRefresh();
    }) ?? { dispose: () => undefined };
    this.readInvalidation = session.onDidInvalidateReads((change) => this.invalidateWorkspaceReads(change));
    context.subscriptions.push(session.onDidChangeInstanceChecks?.(() => {
      this.sendSnapshot();
      void Promise.resolve(this.syncSidebarState?.()).catch(() => undefined);
    }) ?? { dispose: () => undefined });
    context.subscriptions.push(this.gitMessages, this.gitRepositoryChanges, this.readInvalidation);
    this.issuePanels.setWorkspace({
      post: (message) => this.post(message),
      show: () => this.show('developer'),
      navigate: (navigation) => { this.issueNavigation = navigation; if (navigation) { this.hostNavigate({ mode: 'developer' }); this.activeMode = 'developer'; } this.post({ type: 'issueNavigation', navigation }); }
    });
  }

  dispose(): void {
    this.reviewWatcher?.dispose();
    if (this.reviewRefreshTimer) clearTimeout(this.reviewRefreshTimer);
    this.projectEnvironmentSnapshots?.clear();
    this.bmad?.dispose();
    this.remoteWatchers?.forEach(watcher => watcher.dispose());
    if (this.remoteRefreshTimer) clearTimeout(this.remoteRefreshTimer);
    this.disposed = true;
    for (const close of this.baChatClosers ?? []) close();
    this.baChatClosers?.clear();
    this.navigationListeners?.clear();
    this.workflowKit.dispose();
    this.gitMessages.dispose(); this.gitRepositoryChanges.dispose(); this.readInvalidation.dispose();
    this.suspendViewReads();
    this.gitWriteReceipts.clear();
    this.gitRepositories?.setActivePanelRepository(undefined);
    this.repositoryScanAbort?.abort(); this.previewAbort?.abort();
    this.repositoryOperationAbort?.abort();
    this.issueGraphGeneration++;
    this.issueGraphAbort?.abort();
    this.issueBoardAbort?.abort();
    this.mergeRequestAbort?.abort();
    this.cancelMergeRequestSectionReads();
    this.issueOpenAbort?.abort();
    if (this.issueGraphPublishTimer) clearTimeout(this.issueGraphPublishTimer);
    if (this.gitRepositoryListTimer) clearTimeout(this.gitRepositoryListTimer);
    this.localRepositoryScanGeneration++;
    if (this.interval) clearInterval(this.interval);
    this.webviewReady = false;
    for (const waiter of this.cloneSelectionWaiters.values()) {
      clearTimeout(waiter.timeout);
      waiter.resolve([]);
    }
    this.cloneSelectionWaiters.clear();
    this.panel?.dispose();
    this.panel = undefined;
  }

  async show(mode?: WorkspaceMode, options: { refresh?: boolean } = {}): Promise<void> {
    const changed = !!mode && mode !== this.activeMode;
    if (mode && ALLOWED_MODES.has(mode) && !await this.hostSetMode(mode)) return;
    const assetRoot = vscode.Uri.joinPath(this.context.extensionUri, 'resources', 'issue-webview');
    if (!this.panel) {
      const panel = vscode.window.createWebviewPanel('gitlabWorkspace.dashboard', 'GitLab Workspace', vscode.ViewColumn.Active, {
        enableScripts: true,
        localResourceRoots: [assetRoot]
      });
      this.panel = panel;
      this.webviewReady = false;
      let visible = panel.visible;
      const messageListener = panel.webview.onDidReceiveMessage((message: unknown) => {
        if (this.panel === panel) void this.handleMessage(message).catch(() => undefined);
      });
      const visibilityListener = panel.onDidChangeViewState(() => {
        if (this.panel !== panel || visible === panel.visible) return;
        visible = panel.visible;
        if (!visible) {
          this.suspendViewReads();
          return;
        }
        this.gitRepositories?.setActivePanelRepository(this.activeMode === 'git' ? this.selectedGitRepositoryId : undefined);
        if (this.pendingViewReady) void this.handleMessage(this.pendingViewReady).catch(() => undefined);
        else if (!this.webviewReady) void panel.webview.postMessage({ type: 'requestWorkspaceReady' } satisfies WorkspaceResponse);
        this.scheduleGitRepositoryListSend();
      });
      panel.onDidDispose(() => {
        messageListener.dispose(); visibilityListener.dispose();
        if (this.panel === panel) {
          this.pendingSettingsOpen = false;
          this.pendingSettingsOptions = undefined;
          this.pendingViewReady = undefined;
          this.gitRepositories?.setActivePanelRepository(undefined);
          if (this.gitRepositoryListTimer) { clearTimeout(this.gitRepositoryListTimer); this.gitRepositoryListTimer = undefined; }
          this.suspendViewReads();
          this.panel = undefined; this.webviewReady = false;
        }
      });
      try {
        const htmlPath = vscode.Uri.joinPath(assetRoot, 'dashboard.html');
        const html = await readFile(htmlPath.fsPath, 'utf8');
        if (this.panel !== panel || this.disposed) return;
        panel.webview.html = prepareWebviewHtml(html, panel.webview, assetRoot, 'dashboard');
      } catch (error) {
        panel.dispose();
        throw new Error('無法載入工作台介面，請查看 GitLab Workspace Log 或重新安裝擴充套件。', { cause: error });
      }
    } else {
      this.panel.reveal(vscode.ViewColumn.Active);
    }
    if (this.webviewReady && options.refresh !== false && changed) {
      await this.withReadHandoff(async () => {
        this.cancelPageReads(); this.sendSnapshot();
        await this.refresh({ reason: 'entry' });
      });
    }
  }

  async navigateTo(mode?: WorkspaceMode, repositoryId?: string): Promise<void> {
    await this.withReadHandoff(() => this.navigateToPage(mode ?? 'dashboard', repositoryId));
  }

  private async navigateToPage(mode?: WorkspaceMode, repositoryId?: string): Promise<void> {
    const generation = (this.navigationGeneration ?? 0) + 1;
    this.navigationGeneration = generation;
    const current = () => !this.disposed && generation === this.navigationGeneration;
    const panelAlreadyReady = !!this.panel && this.webviewReady;
    const sameGitRepository = (mode ?? this.activeMode) === 'git' && this.activeMode === 'git' && (!repositoryId || repositoryId === this.selectedGitRepositoryId);
    this.issueOpenGeneration++;
    this.issuePanels.close();
    if (mode && ALLOWED_MODES.has(mode)) {
      if (repositoryId && this.gitRepositories) {
        const state = this.gitRepositories.getCachedSummaryState();
        if (!current()) { this.noteOutcome({ status: 'cancelled', effect: 'none' }); return; }
        if (!state.repositories.some((repository) => repository.id === repositoryId)) {
          throw new Error('找不到這個工作區 Repo，請重新整理側欄清單。');
        }
        this.selectedGitRepositoryId = repositoryId;
        await this.context.globalState.update(SELECTED_GIT_REPOSITORY_KEY, repositoryId);
        if (!current()) { this.noteOutcome({ status: 'cancelled', effect: 'none' }); return; }
      }
      if (!await this.hostSetMode(mode) || !current()) return;
      if (repositoryId) this.gitSelectionIntent = { hostSessionId: this.uiHostSession(),
        sequence: this.gitSelectionSequence = (this.gitSelectionSequence ?? 0) + 1, repositoryId,
        hostNavigationGeneration: this.uiIntents?.generation ?? 0 };
    }
    if (!current()) { this.noteOutcome({ status: 'cancelled', effect: 'none' }); return; }
    this.gitRepositories?.setActivePanelRepository(this.activeMode === 'git' && this.panel?.visible ? this.selectedGitRepositoryId : undefined);
    await this.show(undefined, { refresh: !panelAlreadyReady });
    if (!current()) { this.noteOutcome({ status: 'cancelled', effect: 'none' }); return; }
    if (panelAlreadyReady) {
      this.cancelPageReads();
      this.sendSnapshot();
      await this.refresh({ reason: 'entry', refreshGitSnapshot: sameGitRepository });
    }
  }

  getActiveMode(): WorkspaceMode { return this.activeMode; }
  isWorkbenchVisible(): boolean { return !this.disposed && !!this.panel?.visible && this.webviewReady; }
  getSelectedGitRepositoryId(): string | undefined { return this.selectedGitRepositoryId; }
  getGitLabProjects(): readonly GitLabProject[] { return this.projects; }
  private readonly navigationListeners = new Set<() => void>();
  private publishedNavigation?: import('./navigationProtocol').NavigationSnapshot;
  onDidChangeNavigation(listener: () => void): vscode.Disposable {
    this.navigationListeners.add(listener); return { dispose: () => this.navigationListeners.delete(listener) };
  }
  private navigationScope(): string {
    return JSON.stringify([this.session.connectionEpoch, this.session.baseUrl, this.session.activeAccountId,
      this.session.selectedGroup?.id, this.navigationGroupGeneration ?? 0]);
  }
  getNavigationSnapshot(): import('./navigationProtocol').NavigationSnapshot {
    const baseUrl = this.session.baseUrl, group = this.session.selectedGroup;
    const scope = this.navigationScope();
    const loaded = !!baseUrl && !!group && this.loadedScopeKey === `${baseUrl}|${this.currentUser?.id}|${group.id}`;
    return { scope, connectedScope: this.connectedScopeKey(), gitlabConnection: this.session.connectionState,
      connected: !!baseUrl, account: this.currentUser?.name ?? this.session.accounts.find(account => account.id === this.session.activeAccountId)?.name,
      group: group?.full_path, projects: loaded ? this.projects : [], issues: loaded ? this.issues : [], mergeRequests: loaded ? this.mergeRequests : [],
      sections: loaded || this.navigationBootstrapFailure?.scope === scope
        ? { projects: this.workspaceSections.projects, issues: this.workspaceSections.issues, mergeRequests: this.workspaceSections.mergeRequests } : {} };
  }
  private publishNavigation(): void {
    if (this.disposed || !this.navigationListeners?.size) return;
    const next = this.getNavigationSnapshot(), previous = this.publishedNavigation;
    const sameRows = (first: readonly unknown[], second: readonly unknown[]) => first === second || !first.length && !second.length;
    if (previous && previous.scope === next.scope && previous.connected === next.connected && previous.account === next.account && previous.group === next.group &&
      sameRows(previous.projects, next.projects) && sameRows(previous.issues, next.issues) && sameRows(previous.mergeRequests, next.mergeRequests) &&
      (['projects', 'issues', 'mergeRequests'] as const).every(section => previous.sections[section] === next.sections[section])) return;
    this.publishedNavigation = next;
    this.navigationListeners.forEach(listener => listener());
  }
  private navigationReadCount = 0;
  private navigationGroupGeneration = 0;
  private navigationBootstrap?: { scope: string; task: Promise<void> };
  private navigationBootstrapFailure?: { scope: string; message: string };

  /** Shared by native views and the Palette; reads do not require a Webview. */
  async loadNavigationData(force = false, sections: readonly ('issues' | 'mergeRequests')[] = ['issues', 'mergeRequests']): Promise<void> {
    const baseUrl = this.session.baseUrl, group = this.session.selectedGroup;
    if (!baseUrl || !group || this.disposed) return;
    const scope = this.navigationScope();
    const current = () => !this.disposed && scope === this.navigationScope();
    this.navigationReadCount = (this.navigationReadCount ?? 0) + 1;
    try {
      await this.initializeNavigation(scope, current);
      if (!current() || !this.currentUser) return;
      const loaded = `${baseUrl}|${this.currentUser.id}|${group.id}` as LoadedWorkspaceIdentity;
      if (this.loadedScopeKey !== loaded) { this.clearRemoteGroupData(); this.loadedScopeKey = loaded; }
      const read = async (section: 'projects' | 'issues' | 'mergeRequests') => {
        const hasLoadedPage = () => {
          const pending = this.workspaceSectionReads?.get(section);
          return !force && pending?.navigationScope === scope && (pending.mode === 'next' || pending.mode === 'all') &&
            this.workspaceSections[section]?.status === 'ready';
        };
        if (hasLoadedPage()) return;
        await this.loadWorkspaceSection(section, force, undefined, 'navigation-entry');
        // A forced refresh may have replaced the read we joined.
        while (current() && !hasLoadedPage()) {
          const pending = this.workspaceSectionReads?.get(section);
          if (pending?.navigationScope !== scope || pending.controller?.signal.aborted) break;
          await pending.task;
        }
      };
      await read('projects');
      if (!current()) return;
      await Promise.all(sections.map(read));
      if (current()) this.navigationBootstrapFailure = undefined;
    } catch (error) {
      if (!current()) return;
      this.noteNavigationBootstrapFailure(scope, readableError(error));
      throw error;
    } finally { this.navigationReadCount--; this.sendSnapshot(); }
  }

  private async initializeNavigation(scope: string, current: () => boolean): Promise<void> {
    if (this.navigationBootstrap?.scope === scope) return this.navigationBootstrap.task;
    if (this.currentUser) return;
    const task = (async () => {
      const user = await this.session.cachedRead('current-user', client => client.getCurrentUser(), { reason: 'navigation-entry' });
      if (!current()) return;
      await this.session.updateCurrentUser(user);
      if (current()) this.currentUser = user;
    })();
    const pending = { scope, task };
    this.navigationBootstrap = pending;
    try { await task; }
    finally { if (this.navigationBootstrap === pending) this.navigationBootstrap = undefined; }
  }

  private noteNavigationBootstrapFailure(scope: string, message: string): void {
    this.navigationBootstrapFailure = { scope, message };
    for (const section of ['projects', 'issues', 'mergeRequests'] as const) {
      const previous = this.workspaceSections[section];
      this.workspaceSections[section] = { ...previous, status: previous?.status === 'ready' ? 'ready' : 'error', error: message, refreshing: false };
    }
  }

  async openIssueFromCommand(issue?: GitLabIssue, expectedScope?: string): Promise<void> {
    if (expectedScope && expectedScope !== this.getNavigationSnapshot().scope) throw new Error('帳號或 Group 已變更，請重新選取 Issue。');
    if (issue) { await this.openIssue(issue.project_id, issue.iid); return; }
    if (!this.session.baseUrl) await this.connect();
    if (!this.session.baseUrl) return;
    if (!this.session.selectedGroup && !await this.selectGroup()) return;
    const navigationScope = this.getNavigationSnapshot().scope;
    const current = () => !this.disposed && !this.accountTransitionBusy && navigationScope === this.getNavigationSnapshot().scope;
    await this.loadNavigationData(false, ['issues']);
    if (!current()) return;
    if (this.workspaceSections.projects?.status === 'error') throw new Error(this.workspaceSections.projects.error ?? 'Group 專案載入失敗，請重試。');
    if (this.workspaceSections.issues?.status === 'error') throw new Error(this.workspaceSections.issues.error ?? 'Issue 載入失敗，請重試。');
    if (this.workspaceSections.issues?.status !== 'ready') throw new Error('Issue 清單尚未完成載入，請開啟「我的工作」重新整理或載入更多專案。');
    const byProjectLabel = '依專案與編號開啟';
    const openByProject = async () => {
      if (!current()) return;
      if (!this.groupProjectScopeReady()) throw new Error('Group 專案清單尚未完成載入，請重新整理後再選擇。');
      const groupPath = this.session.selectedGroup!.full_path;
      const projects = this.projects.filter(project => Number.isSafeInteger(project.id) && project.id > 0 &&
        hostWorkspaceCore().gitLabNamespaceInGroup(project.path_with_namespace, groupPath));
      if (!projects.length) throw new Error('目前 Group 沒有可選擇的專案。');
      const selected = await vscode.window.showQuickPick(projects.map(project => ({ label: project.path_with_namespace,
        description: project.name, projectId: project.id })), { title: '選擇 Issue 所屬專案', matchOnDescription: true });
      if (!selected || !current()) return;
      const selectedProject = () => this.groupProjectScopeReady() && this.projects.some(project => project.id === selected.projectId &&
        project.path_with_namespace === selected.label && hostWorkspaceCore().gitLabNamespaceInGroup(project.path_with_namespace, groupPath));
      if (!selectedProject()) throw new Error('專案已不屬於目前載入的 Group，請重新選擇。');
      const validIid = (value: string) => /^[1-9]\d*$/.test(value.trim()) && Number.isSafeInteger(Number(value.trim()));
      const input = await vscode.window.showInputBox({ title: `開啟 Issue · ${selected.label}`, prompt: '輸入專案的 Issue 編號（IID）',
        placeHolder: '例如：1', ignoreFocusOut: true, validateInput: value => validIid(value) ? undefined : '請輸入有效的正整數 Issue 編號。' });
      if (input === undefined || !current()) return;
      if (!validIid(input)) throw new Error('請輸入有效的正整數 Issue 編號。');
      if (!selectedProject()) throw new Error('專案已不屬於目前載入的 Group，請重新選擇。');
      await this.openIssue(selected.projectId, Number(input.trim()));
    };
    if (!this.issues.length) {
      const choice = await vscode.window.showInformationMessage('目前已載入的 Group 沒有可開啟的 Issue。', byProjectLabel, '開啟我的工作', '新增 Issue');
      if (!current()) return;
      if (choice === '新增 Issue') await this.issuePanels.showCreate();
      else if (choice === '開啟我的工作') await this.navigateTo('developer');
      else if (choice === byProjectLabel) await openByProject();
      return;
    }
    const selected = await vscode.window.showQuickPick([...this.issues.map(item => ({ label: `#${item.iid} ${item.title}`,
      description: this.projects.find(project => project.id === item.project_id)?.path_with_namespace ?? String(item.project_id), issue: item })),
      { label: byProjectLabel, description: '開啟目前 Group 專案中的其他 Issue', issue: undefined }],
    { title: '開啟 Issue 詳情', placeHolder: '選擇目前已載入的 Issue；更多結果可至「我的工作」', matchOnDescription: true });
    if (!selected || !current()) return;
    if (selected.issue) await this.openIssue(selected.issue.project_id, selected.issue.iid);
    else await openByProject();
  }
  async openMergeRequestFromCommand(request: GitLabMergeRequest, expectedScope: string): Promise<void> {
    if (expectedScope !== this.getNavigationSnapshot().scope || !this.mergeRequests.some(item => item.project_id === request.project_id && item.iid === request.iid)) {
      throw new Error('帳號或 Group 已變更，請重新選取 MR。');
    }
    await this.show('reviewer', { refresh: false });
    if (expectedScope !== this.getNavigationSnapshot().scope) throw new Error('帳號或 Group 已變更，請重新選取 MR。');
    await this.loadMergeRequest(request.project_id, request.iid);
  }
  getAccountUiState(): { accountOperation?: AccountOperation; workflowKitPolicy: WorkflowKitPolicy } {
    return { accountOperation: this.accountOperation, workflowKitPolicy: this.getWorkflowKitPolicy() };
  }

  async openAccountManager(accountId?: string, startLogin = false): Promise<void> {
    if (startLogin) return this.connect(accountId);
    if (accountId && !this.session.accounts.some(account => account.id === accountId)) throw new Error('找不到此 GitLab 帳號。');
    this.pendingAccountPanel = { id: randomUUID(), startLogin, accountId };
    await this.show(undefined, { refresh: false });
    if (this.webviewReady) {
      this.sendSnapshot();
      this.publishAccountPanel();
    }
  }

  private publishAccountPanel(): void {
    if (!this.pendingAccountPanel || !this.webviewReady) return;
    this.post({ type: 'openAccountManager', intent: this.pendingAccountPanel });
    this.pendingAccountPanel = undefined;
  }
  getWebviewMessageCountsForTesting(): { sent: number; received: number } {
    return { sent: this.webviewMessagesSent, received: this.webviewMessagesReceived };
  }

  getNotificationOrigin(): NotificationOrigin {
    return { accountId: this.session.activeAccountId, baseUrl: this.session.baseUrl,
      groupId: this.session.selectedGroup?.id, root: this.projectContext?.root ?? this.groupRoot };
  }

  private notificationTarget(request: WorkspaceRequest): NotificationTarget {
    if (request.type === 'codexCliSettings') return { kind: 'tools', section: 'codex' };
    if ((request.type === 'runCodexCli' || request.type === 'openCodexChatDraft') && request.source.kind === 'merge-request') {
      return { kind: 'mergeRequest', projectId: request.source.projectId, iid: request.source.iid };
    }
    if ('projectId' in request && typeof request.projectId === 'number') {
      if ('issueIid' in request && typeof request.issueIid === 'number') return { kind: 'issue', projectId: request.projectId, iid: request.issueIid };
      if ('iid' in request && typeof request.iid === 'number') return { kind: 'mergeRequest', projectId: request.projectId, iid: request.iid };
    }
    if (['installWorkflowKit', 'checkWorkflowKitReleases', 'copySkillGuidePrompt', 'refreshBmad'].includes(request.type)) return { kind: 'tools', section: 'workflowkit' };
    return { kind: 'logs' };
  }

  async openNotificationTarget(id: string, destination: 'origin' | 'logs' = 'origin'): Promise<void> {
    const notice = this.notifications.snapshot().items.find(item => item.id === id);
    if (!notice) throw new Error('這則訊息已移除。');
    const target = destination === 'logs' ? { kind: 'logs' } as const : notice.target;
    if (!target || target.kind === 'logs') { await vscode.commands.executeCommand('gitlabWorkspace.showLogs'); return; }
    // A local runtime is shared across accounts; revalidate the Host-owned target
    // without requiring the failed login's account or Group to remain selected.
    if (target.kind === 'networkRecovery') { await this.repairApiControl(target.recoveryId); return; }
    const current = () => {
      const now = this.getNotificationOrigin();
      if (this.disposed || !notice.origin || ['accountId', 'baseUrl', 'groupId', 'root'].some(key => notice.origin?.[key as keyof NotificationOrigin] !== now[key as keyof NotificationOrigin])) {
        throw new Error('訊息的帳號或工作區已變更，請切回原上下文後再開啟。');
      }
    };
    current();
    if (target.kind === 'tools') await this.openSettings({ focusSection: target.section });
    else {
      if (!this.projects.some(project => project.id === target.projectId)) throw new Error('此專案不在目前已載入的 Group，請重新選擇。');
      if (target.kind === 'issue') await this.openIssue(target.projectId, target.iid);
      else { await this.navigateTo('reviewer'); current(); await this.loadMergeRequest(target.projectId, target.iid); }
    }
  }

  private getApiControlRecovery(): ApiControlRecovery {
    return this.apiControlRecovery ??= new ApiControlRecovery({
      scriptPath: vscode.Uri.joinPath(this.context.extensionUri, 'resources', 'repair-api-control.ps1').fsPath
    });
  }

  private captureApiControlRecovery(error: unknown, message: string, operationId = this.operationContext.getStore()): void {
    // Capture before account receipts and operation notifications stringify the error.
    if (!(error instanceof GitLabNetworkError) || error.diagnostics?.code !== 'metadata-missing') return;
    const target = this.getApiControlRecovery().capture(error);
    if (target) this.notifications.publish({ level: 'error', title: '登入 GitLab', message, operationId,
      origin: this.getNotificationOrigin(), target });
  }

  async repairApiControl(recoveryId?: string): Promise<void> {
    await this.runLogged('repairApiControl', async () => {
      const recovery = this.getApiControlRecovery(), candidates = await recovery.inspect(recoveryId);
      if (!candidates.length) { await vscode.window.showInformationMessage('目前沒有找到本機 API 控制鎖，可重新嘗試登入 GitLab。'); return; }
      const selected = candidates.length === 1 ? candidates[0] : (await vscode.window.showQuickPick(candidates.map((candidate, index) => ({
        label: `${candidate.status === 'Empty' ? '可離線復原' : candidate.status === 'Missing' ? '鎖已不存在' : '需要檢查'}的連線鎖 ${index + 1}`,
        detail: candidate.leasePath, candidate
      })), { title: '修復本機 GitLab 連線', placeHolder: '選擇要檢查的單一連線鎖', ignoreFocusOut: true }))?.candidate;
      if (!selected) return;
      const explain = async (result: ApiControlInspection | ApiControlLaunch): Promise<void> => {
        if (result.status === 'Launched') {
          this.session.log?.record({ feature: 'api-coordination', action: 'launchRecovery', result: 'success', network: false,
            leasePath: result.leasePath, message: '已提交開啟獨立復原視窗的要求；修復尚未完成。' });
          await vscode.window.showInformationMessage('已提交開啟復原視窗的要求。請先確認獨立 PowerShell 視窗出現，再依其中提示停止相關客戶端並復原；完成後重新開啟 VS Code 登入。');
        } else if (result.status === 'Missing') {
          await vscode.window.showInformationMessage('指定的本機連線鎖已不存在，可重新嘗試登入 GitLab。');
        } else if (result.status === 'NotEmpty') {
          const message = `連線鎖內仍有檔案，已保留全部內容，無法進行空鎖復原。路徑：${result.leasePath}；項目：${result.entries.join('、')}`;
          this.session.log?.record({ feature: 'api-coordination', action: 'inspectRecovery', result: 'error', network: false, leasePath: result.leasePath, message });
          await vscode.window.showWarningMessage(this.session.log?.sanitize(message) ?? sanitizeDiagnostic(message));
        }
      };
      await explain(selected.status === 'Empty' ? await recovery.launch(selected.recoveryId) : selected);
    }, { network: false });
  }

  async openNotifications(): Promise<void> {
    this.pendingNotificationsOpen = true;
    await this.show(undefined, { refresh: false });
    if (this.webviewReady) { this.post({ type: 'openNotifications' }); this.pendingNotificationsOpen = false; }
  }

  async openSettings(options?: { focusSection?: 'workflowkit' | 'codex'; draftId?: string }): Promise<void> {
    this.pendingSettingsOpen = true;
    this.pendingSettingsOptions = options;
    try { await this.show(undefined, { refresh: false }); }
    catch (error) { this.pendingSettingsOpen = false; this.pendingSettingsOptions = undefined; throw error; }
    this.publishSettings();
  }

  async openConfiguration(setting?: WorkspaceSettingId): Promise<void> {
    if (setting !== undefined && !workspaceSettingIds.includes(setting)) throw new Error('設定項目無效。');
    await vscode.commands.executeCommand('workbench.action.openSettings', setting ?? '@ext:local-dev.gitlab-workspace');
  }

  private async pickWorkbenchControl(kind: 'workflow' | 'folder' | 'account' | 'tools'): Promise<void> {
    if (kind === 'workflow') { await vscode.commands.executeCommand('gitlabWorkspace.selectWorkflow'); return; }
    if (kind === 'account') {
      const epoch = this.session.connectionEpoch;
      const choices = this.session.accounts.map(account => ({ label: account.name || account.username,
        description: account.id === this.session.activeAccountId ? '目前帳號' : account.baseUrl, accountId: account.id, action: 'switch' }));
      const selected = await vscode.window.showQuickPick([...choices,
        { label: '新增 GitLab 帳號', action: 'add', accountId: '' }, { label: '管理帳號與連線', action: 'manage', accountId: '' }
      ], { title: 'GitLab 帳號', matchOnDescription: true });
      if (!selected || epoch !== this.session.connectionEpoch) return;
      if (selected.action === 'add') await this.connect();
      else if (selected.action === 'manage') await this.openAccountManager();
      else if (selected.accountId !== this.session.activeAccountId || !this.session.baseUrl || this.session.accounts.find(account => account.id === selected.accountId)?.needsLogin) await this.switchAccount(selected.accountId);
      return;
    }
    if (kind === 'tools') {
      const selected = await vscode.window.showQuickPick([
        { label: '工具與環境', command: 'openTools' }, { label: '設定', command: 'openSettings' },
        { label: '帳號與連線', command: 'manageAccounts' }, { label: '開啟 Log', command: 'showLogs' }
      ], { title: '工具與設定' });
      if (selected) await vscode.commands.executeCommand('gitlabWorkspace.' + selected.command);
      return;
    }
    const context = this.projectContext;
    const selected = await vscode.window.showQuickPick((context?.folders ?? []).map(folder => ({
      label: folder.name, description: folder.uri === context?.selectedFolderUri ? '目前資料夾' : undefined, detail: folder.path, folder
    })), { title: '選擇專案資料夾', matchOnDetail: true });
    if (selected && context?.revision === this.projectContext?.revision && context?.selectedFolderUri === this.projectContext?.selectedFolderUri) await this.selectProjectFolder(selected.folder.uri);
  }

  async loadNavigationSection(section: 'issues' | 'mergeRequests', expectedScope: string, retry = false): Promise<void> {
    if (expectedScope !== this.getNavigationSnapshot().scope) throw new Error('帳號或 Group 已變更，請重新選擇。');
    if (retry && (this.navigationBootstrapFailure?.scope === this.navigationScope() || this.workspaceSections?.projects?.status === 'error')) return this.loadNavigationData(true);
    const scope = this.connectedScopeKey();
    if (!scope) return;
    this.navigationReadCount = (this.navigationReadCount ?? 0) + 1;
    try { await this.loadWorkspaceSection(section, retry, retry ? undefined : 'next'); }
    finally { this.navigationReadCount--; this.sendSnapshot(); }
  }

  private publishSettings(): void {
    if (!this.pendingSettingsOpen || !this.webviewReady) return;
    this.post({ type: 'openSettings', ...this.pendingSettingsOptions });
    this.pendingSettingsOpen = false;
    this.pendingSettingsOptions = undefined;
  }

  async refreshFromSidebar(): Promise<void> {
    this.issueOpenGeneration++;
    if (this.issueNavigation) await this.issuePanels.refreshActive();
    else await this.refresh({ forceNetwork: true, forceRepositories: true, refreshGitSnapshot: true, reason: 'manual' });
    await this.syncSidebarState?.();
  }

  async selectGroupFromSidebar(group?: GitLabGroup): Promise<void> {
    await this.selectGroup(group?.id);
  }

  async disconnectFromSidebar(): Promise<void> {
    await this.runLogged('disconnect', () => this.disconnect());
  }

  async connectFromSidebar(): Promise<void> {
    let outcome: LogOutcome = { result: 'success' };
    await this.runLogged('connect', () => this.connect(undefined, result => { outcome = result; }), {}, () => outcome);
  }

  async accountFromSidebar(action: 'addAccount' | 'switchAccount' | 'removeAccount', accountId?: string): Promise<void> {
    let outcome: LogOutcome = { result: 'success' };
    const record = (result: LogOutcome): void => { outcome = result; };
    await this.runLogged(action, () => action === 'addAccount' ? this.connect(accountId, record) : action === 'switchAccount'
      ? this.switchAccount(accountId, record) : this.removeAccount(accountId), {}, () => outcome);
  }

  async scanFromSidebar(): Promise<void> { await this.runLogged('scanRepositories', () => this.openRepositoryScan()); }

  /** Native Repo actions and the Command Palette share the current workspace's Wiki entry. */
  async openLocalWiki(repository?: string): Promise<void> {
    let selected = repository;
    if (!selected) {
      await this.resolveProjectContext();
      await this.refreshWorkflowKit();
      const context = this.getSkillsContext(), root = context.root;
      if (!root || context.mode === 'unavailable' || context.workspaceRootAmbiguous) throw new Error('請先選擇明確的本機工作區。');
      const candidates = context.repositories.filter(repo => context.mode === 'repository'
        ? sameLocalPath(repo.path, root) : sameLocalPath(path.dirname(repo.path), root));
      if (!candidates.length) { await vscode.window.showInformationMessage('目前工作區沒有可用的本機 Repo，請先掃描儲存庫。'); return; }
      selected = candidates.length === 1 ? candidates[0].path : (await vscode.window.showQuickPick(candidates.map(repo => ({
        label: repo.name, description: repo.path, repository: repo.path
      })), { title: '選擇本地 Wiki 的來源 Repo', matchOnDescription: true }))?.repository;
      if (!selected) return;
    }
    await this.dispatchMessage({ type: 'openLocalWiki', repository: selected });
  }

  /** A single entry owns navigation and root resolution before the scan starts. */
  private async openRepositoryScan(resume = false): Promise<void> {
    if (this.repositoryScanTask) return this.repositoryScanTask;
    const task = this.navigateAndScanRepositories(resume);
    this.repositoryScanTask = task;
    try { await task; }
    finally { if (this.repositoryScanTask === task) this.repositoryScanTask = undefined; }
  }

  private async navigateAndScanRepositories(resume: boolean): Promise<void> {
    const signature = this.projectContextSignature();
    this.hostNavigate({ projectSource: 'local' });
    this.projectSource = 'local';
    if (!this.webviewReady) this.pendingProjectSource = 'local';
    await this.navigateTo('clone');
    const current = () => !this.disposed && signature === this.projectContextSignature() && this.activeMode === 'clone' && this.projectSource === 'local';
    if (!current()) { this.noteOutcome({ status: 'cancelled', effect: 'none' }); return; }
    const context = await this.resolveProjectContext();
    if (!current()) { this.noteOutcome({ status: 'cancelled', effect: 'none' }); return; }
    this.projectContext = context;
    this.cloneRoot = context.root;
    this.sendSnapshot();
    await this.scanRepositories(resume);
  }

  private assertAccountTransitionAllowed(): void {
    this.assertCodexEnvironmentTransitionAllowed(true);
    if (this.repositoryOperationInProgress || this.gitRepositories?.hasActiveGitLabOperations || this.session.hasActiveWrites || this.gitLabWritesInFlight ||
      this.mrWritesInFlight.size || this.issueRelationWritesInFlight.size || this.timer.list().some(entry => entry.phase === 'sending')) {
      throw new Error('目前有 GitLab 寫入或 Repo 操作，完成後才能切換帳號或登出。');
    }
  }

  private assertCodexEnvironmentTransitionAllowed(gitLabOnly = false): void {
    if (this.cliTerminals && [...this.cliTerminals.values()].some(terminal => !gitLabOnly || terminal.gitLab)
        || this.cliRuns && [...this.cliRuns.values()].some(run => run.blocking && (!gitLabOnly || run.source.kind === 'merge-request'))) {
      throw new Error('目前有 Codex CLI 終端執行中，關閉後才能切換環境。');
    }
  }

  private logContext(): LogContext {
    return { accountId: this.session.activeAccountId, baseUrl: this.session.baseUrl, groupId: this.session.selectedGroup?.id };
  }
  private runLogged<T>(action: string, task: () => Promise<T>, context: LogContext = {}, outcome?: () => LogOutcome): Promise<T> {
    const feature = /Account|connect|disconnect/i.test(action) ? 'account' : /timer|Time/i.test(action) ? 'time'
      : /Issue|issue/i.test(action) ? 'issue' : /Merge|Review/i.test(action) ? 'workflow'
      : /Kit|Package/i.test(action) ? 'tools' : /scan|clone|syncRepos/i.test(action) ? 'projects' : /Group/i.test(action) ? 'group'
      : this.activeMode === 'sa' ? 'analysis' : 'workspace';
    return this.session.log?.run(feature, action, { ...this.logContext(), ...context }, task, outcome) ?? task();
  }

  async cloneFromSidebar(
    mode: 'all' | 'selected' | 'pick'
  ): Promise<void> {
    try {
      await this.navigateTo('clone');
      const group = this.session.selectedGroup;
      if (!group) { this.post({ type: 'error', message: '請先連線 GitLab 並選擇 Group。' }); return; }
      if (mode === 'pick') {
        const picks = await vscode.window.showQuickPick(this.projects.map((project) => ({
          label: project.name, description: project.namespace?.full_path ?? project.path_with_namespace, detail: project.path, project
        })), { title: '選擇要下載或更新的專案', placeHolder: '可複選 Repo', canPickMany: true, ignoreFocusOut: true });
        if (!picks?.length) { this.noteOutcome({ status: 'cancelled', effect: 'none' }); return; }
        await this.clone(picks.map((item) => item.project.id), false);
      } else if (mode === 'all') {
        await this.clone([], true);
      } else {
        await this.waitForWebviewReady();
        const ids = await this.requestSelectedProjectIds();
        if (this.session.selectedGroup?.id !== group.id) { this.post({ type: 'message', message: '目前 Group 已變更，請重新選取專案。' }); return; }
        if (!ids.length) { this.post({ type: 'message', message: '請先在專案清單勾選要下載或更新的 Repo。' }); return; }
        await this.clone(ids, false);
      }
    } catch (error) { this.post({ type: 'error', message: readableError(error) }); }
  }

  async syncFromSidebar(): Promise<void> {
    try { await this.navigateTo('clone'); await this.syncRepos(); }
    catch (error) { this.post({ type: 'error', message: readableError(error) }); }
  }

  private async requestSelectedProjectIds(): Promise<number[]> {
    const requestId = randomUUID();
    const response = new Promise<number[]>((resolve) => {
      const timeout = setTimeout(() => {
        this.cloneSelectionWaiters.delete(requestId);
        resolve([]);
      }, 15000);
      this.cloneSelectionWaiters.set(requestId, { resolve, timeout });
    });
    this.post({ type: 'requestCloneSelection', requestId });
    return response;
  }

  private async waitForWebviewReady(): Promise<void> {
    if (this.webviewReady && this.panel) return;
    const deadline = Date.now() + 15000;
    while (!this.webviewReady && this.panel && Date.now() < deadline) {
      await new Promise<void>((resolve) => setTimeout(resolve, 100));
    }
    if (!this.webviewReady) throw new Error('工作台尚未載入完成，請稍後再試。');
  }

  private post(message: unknown): void {
    message = sanitizeFeedbackDiagnostics(message, value => this.session.log?.sanitize(value) ?? sanitizeDiagnostic(value));
    if (message && typeof message === 'object' && 'type' in message && message.type === 'error') {
      const id = this.operationContext.getStore(), operation = id ? this.operations.get(id) : undefined;
      message = { mode: this.activeMode, scopeRevision: operation?.scopeRevision ?? this.operationScope(),
        ...message, ...(id ? { operationId: id, resourceKey: operation?.resourceKey } : {}) };
    }
    if (message && typeof message === 'object' && 'type' in message) {
      const value = message as WorkspaceResponse;
      if (value.type === 'issueResponse' && value.response.type === 'detailData') {
        const { issue, project } = value.response.data;
        if (this.projects.some(item => item.id === issue.project_id)) {
          const assigned = (issue.assignees ?? []).some(user => user.id === this.currentUser?.id);
          const exists = this.issues.some(item => item.project_id === issue.project_id && item.iid === issue.iid);
          this.issues = this.issues.flatMap(item => item.project_id === issue.project_id && item.iid === issue.iid ? assigned ? [issue] : [] : [item]);
          if (assigned && !exists) this.issues = [...this.issues, issue];
          if (this.selectedIssue?.issue.project_id === issue.project_id && this.selectedIssue.issue.iid === issue.iid) this.selectedIssue = { issue, project };
          this.sendSnapshot();
        }
      }
      if (value.type === 'error' || value.type === 'gitError') this.noteOutcome({ status: 'failed', error: value.message });
      if (value.type === 'gitActionResult' && value.error) this.noteOutcome({ status: 'failed', error: value.error, effect: value.effect });
      if (value.type === 'gitActionResult' && value.refreshError) this.noteOutcome({ effect: value.effect, refreshError: value.refreshError });
      if (value.type === 'accountLoginResult' && value.error) this.noteOutcome({ status: 'failed', effect: 'none', error: value.error });
      if (value.type === 'issueRelations' && value.error) this.noteOutcome(value.mutationApplied
        ? { status: 'succeeded', effect: 'applied', refreshError: value.error }
        : { status: 'failed', effect: value.effect ?? 'none', error: value.error });
      if (value.type === 'issueResponse' && (value.response.type === 'error' || value.response.type === 'reply')) {
        const response = value.response;
        const error = response.type === 'error' ? response.message : response.error;
        const effect = 'effect' in response ? response.effect : undefined;
        if (error) this.noteOutcome(effect === 'applied'
          ? { status: 'succeeded', effect, refreshError: error }
          : { status: 'failed', error, effect });
      }
      if (value.type === 'issueResponse' && value.response.type === 'actionResult') this.noteOutcome({
        status: value.response.status, effect: value.response.effect, error: value.response.error, refreshError: value.response.refreshError
      });
      if (value.type === 'draftResults' && value.results.some(item => item.state === 'failed')) {
        const id = this.operationContext.getStore(), operation = id && this.operations.get(id);
        const unknown = operation && operation.effect === 'unknown';
        this.noteOutcome({ status: 'failed', effect: unknown ? 'unknown' : value.results.some(item => item.state !== 'failed') ? 'partial' : 'none',
          error: unknown ? operation.error ?? 'Issue 建立結果未確認，請先核對，勿直接重送。' : '部分 Issue 建立失敗，請查看結果後重試未建立項目。' });
      }
    }
    if (message && typeof message === 'object' && 'type' in message) {
      const value = message as WorkspaceResponse;
      const id = this.operationContext.getStore();
      if (value.type === 'draftResults' && id && this.operations.get(id)?.effect === 'unknown') {
        this.notifications.publish({ level: 'warn', title: '建立 Issue', message: 'Issue 寫入結果未確認，已停止後續草稿；請先到 GitLab 核對實際結果，勿直接重送。', operationId: id, origin: this.getNotificationOrigin() });
      } else if (collectWorkspaceFeedback(this.notifications, value, this.getNotificationOrigin(), id,
        id => this.operations.get(id)?.requestId)) return;
    }
    if (message && typeof message === 'object' && 'type' in message) {
      if (message.type === 'issueResponse' && 'response' in message && message.response && typeof message.response === 'object'
        && 'requestId' in message.response && 'error' in message.response && typeof message.response.error === 'string') {
        for (const operation of this.operations.list()) {
          if (operation.action === 'issueRequest' && operation.correlationId === message.response.requestId) this.operations.noteError(operation.requestId, message.response.error);
        }
      }
      if (message.type === 'gitActionResult' && 'requestId' in message && 'error' in message && typeof message.error === 'string') {
        for (const operation of this.operations.list()) {
          if (operation.action === 'gitAction' && operation.correlationId === message.requestId) this.operations.noteError(operation.requestId, message.error);
        }
      }
      if (message.type === 'cloneOperation' && 'items' in message && Array.isArray(message.items)) {
        const items = message.items as CloneOperationState['items'];
        const active = items.find(item => item.state === 'starting' || item.state === 'progress');
        for (const operation of this.operations.list(this.operationScope())) {
          if (['clone', 'syncRepos'].includes(operation.action)) this.operations.update(operation.requestId, {
            phase: active ? `正在處理 ${active.projectPath}` : '正在核對 Repo 結果…', total: items.length,
            completed: items.filter(item => ['completed', 'updated', 'upToDate', 'skipped', 'failed'].includes(item.state)).length });
        }
      }
    }
    if (message && typeof message === 'object' && 'type' in message && 'message' in message &&
      (message.type === 'error' || message.type === 'gitError') && typeof message.message === 'string') {
      this.session.log?.record({ feature: message.type === 'gitError' ? 'git' : 'workspace', action: 'operationError', result: 'error', message: message.message });
    }
    if (!this.disposed && (!this.panel || this.panel.visible === false || !this.webviewReady) && message && typeof message === 'object' && 'type' in message &&
      (message.type === 'hostNavigation' || message.type === 'accountLoginResult' ||
        message.type === 'issueResponse' && 'response' in message && message.response && typeof message.response === 'object' && 'type' in message.response && message.response.type === 'reply')) {
      this.pendingViewNotices.push(message);
      if (this.pendingViewNotices.length > 128) this.pendingViewNotices.shift();
    }
    this.sendViewMessage(message);
  }

  private sendViewMessage(message: unknown): void {
    if (this.panel && this.panel.visible !== false && this.webviewReady && !this.disposed) {
      this.webviewMessagesSent++;
      void this.panel.webview.postMessage(message);
    }
  }

  private rememberGitWriteReceipt(receipt: Extract<GitPanelMessage, { type: 'gitActionResult' }>): void {
    if (this.disposed) return;
    this.gitWriteReceipts.set(receipt.requestId, receipt);
    if (this.gitWriteReceipts.size > 128) this.gitWriteReceipts.delete(this.gitWriteReceipts.keys().next().value!);
  }

  private async sendGitRepositories(): Promise<void> {
    if (!this.panel || !this.gitRepositories) return;
    const generation = this.viewGeneration;
    this.gitRepositoryListDirty = false;
    try {
      const state = this.gitRepositories.getCachedSummaryState();
      if (generation !== this.viewGeneration || this.disposed) { this.gitRepositoryListDirty = true; return; }
      this.post({
        type: 'gitRepositories',
        repositories: state.repositories,
        available: state.available,
        message: state.message,
        revision: state.revision,
        selectedRepositoryId: this.selectedGitRepositoryId,
        selectionIntent: this.gitSelectionIntent
      });
    } catch (error) {
      this.gitRepositoryListDirty = true;
      this.post({ type: 'gitError', message: readableError(error) });
    }
  }

  private scheduleGitRepositoryListSend(): void {
    if (!this.panel?.visible || !this.gitPanelReady || this.activeMode !== 'git' || !this.gitRepositoryListDirty) return;
    if (this.gitRepositoryListTimer) clearTimeout(this.gitRepositoryListTimer);
    this.gitRepositoryListTimer = setTimeout(() => {
      this.gitRepositoryListTimer = undefined;
      if (this.panel?.visible && this.gitPanelReady && this.activeMode === 'git' && this.gitRepositoryListDirty) void this.sendGitRepositories();
    }, 1_000);
  }

  private async handleGitPanelRequest(request: import('../git/gitProtocol').GitPanelRequest): Promise<void> {
    if (request.type === 'gitAction' && !isGitWriteAction(request.action) &&
      (!this.panel?.visible || this.activeMode !== 'git')) {
      this.noteOutcome({ status: 'cancelled', effect: 'none' });
      this.post({ type: 'gitActionResult', requestId: request.requestId });
      return;
    }
    if (!this.gitRepositories) {
      this.post({ type: 'gitError', message: 'Git 版控服務尚未載入。' });
      return;
    }
    if (request.type === 'gitAcknowledgeResult') { this.gitWriteReceipts.delete(request.requestId); return; }
    if (request.type === 'gitReady') {
      this.gitPanelReady = true;
      this.gitRepositoryListDirty = true;
      this.gitRepositories.setActivePanelRepository(this.panel?.visible && this.activeMode === 'git' ? this.selectedGitRepositoryId : undefined, false);
      if (this.panel?.visible && this.activeMode === 'git') await this.sendGitRepositories();
      for (const receipt of this.gitWriteReceipts.values()) this.sendViewMessage(receipt);
      return;
    }
    if (request.type === 'gitOpenRepository') {
      const repositoryId = await this.gitRepositories.openRepositoryPath(request.path);
      if (!repositoryId) throw new Error('這個 Group Repo 尚未由 VS Code Git 偵測到，請先重新開啟此 Repo。');
      await this.navigateTo('git', repositoryId);
      return;
    }
    if (request.type === 'gitPickRepository') {
      const scope = this.getLocalOperationScope();
      const state = await this.gitRepositories.getSummaryState();
      const selected = await vscode.window.showQuickPick(state.repositories.map(repository => ({
        label: repository.name, description: repository.branch, detail: repository.path, repository
      })), { title: '選擇版控 Repo', matchOnDescription: true, matchOnDetail: true });
      if (!this.disposed) this.post({ type: 'gitRepositorySelected', requestId: request.requestId,
        repositoryId: scope === this.getLocalOperationScope() ? selected?.repository.id : undefined });
      return;
    }
    if (request.type === 'gitPickBranch' || request.type === 'gitPickRemote') {
      const scope = this.getLocalOperationScope();
      const snapshot = await this.gitRepositories.getSnapshot(request.repositoryId);
      if (request.type === 'gitPickRemote') {
        const selected = await vscode.window.showQuickPick(snapshot.remotes.map(remote => ({ label: remote })), { title: `Fetch：${snapshot.name}`, placeHolder: '選擇遠端' });
        this.post({ type: 'gitRemoteSelected', repositoryId: request.repositoryId, requestId: request.requestId,
          remote: scope === this.getLocalOperationScope() ? selected?.label : undefined });
      } else {
        const branch = request.create
          ? await vscode.window.showInputBox({ title: `建立並切換分支：${snapshot.name}`, placeHolder: '新分支名稱',
            validateInput: value => !isGitRefName(value.trim()) ? '請輸入有效的 Git 分支名稱。' : undefined })
          : (await vscode.window.showQuickPick(snapshot.branches.filter(branch => branch.kind === 'local').map(branch => ({
            label: branch.name, description: branch.current ? '目前分支' : branch.commit?.slice(0, 12)
          })), { title: `切換分支：${snapshot.name}`, matchOnDescription: true }))?.label;
        this.post({ type: 'gitBranchSelected', repositoryId: request.repositoryId, requestId: request.requestId, create: request.create,
          branch: scope === this.getLocalOperationScope() ? branch?.trim() : undefined });
      }
      return;
    }
    if (request.type === 'gitOpenMergeEditor' || request.type === 'gitOpenFile' || request.type === 'gitOpenDiff') {
      try {
        if (request.type === 'gitOpenDiff') await this.gitRepositories.openNativeDiff(request.repositoryId, request.path, request.staged, request.ref, request.parent);
        else await this.gitRepositories.openRepositoryFile(request.repositoryId, request.path, request.type === 'gitOpenMergeEditor');
      }
      catch (error) { this.post({ type: 'gitError', message: readableError(error) }); }
      return;
    }
    try {
      if (request.action.type === 'open' || request.action.type === 'refresh') {
        this.selectedGitRepositoryId = request.repoId;
        void this.context.globalState.update(SELECTED_GIT_REPOSITORY_KEY, request.repoId);
        this.gitRepositories.setActivePanelRepository(this.panel?.visible && this.activeMode === 'git' ? request.repoId : undefined, false);
      }
      const snapshot = await this.gitRepositories.handleAction(request.repoId, request.action);
      if (snapshot) this.post({ type: 'gitSnapshot', snapshot, requestId: request.requestId });
      const write = isGitWriteAction(request.action);
      const cancelled = !write && !snapshot || snapshot?.actionCancelled === true || request.action.type === 'commit' && snapshot?.commitCompleted === false;
      const receipt: Extract<GitPanelMessage, { type: 'gitActionResult' }> = { type: 'gitActionResult', requestId: request.requestId,
        commitCompleted: snapshot?.commitCompleted, write, effect: snapshot?.actionEffect ?? (write && !cancelled ? 'applied' : 'none') };
      if (cancelled) this.noteOutcome({ status: 'cancelled', effect: 'none' });
      else this.noteOutcome({ effect: receipt.effect });
      if (request.repoId === this.selectedGitRepositoryId) {
        try { await this.syncSidebarState?.(); }
        catch (error) { receipt.refreshError = readableError(error); this.noteOutcome({ refreshError: receipt.refreshError }); }
      }
      if (isGitWriteAction(request.action)) this.rememberGitWriteReceipt(receipt);
      this.post(receipt);
    } catch (error) {
      const details = error && typeof error === 'object' ? error as { effect?: WorkspaceOperationState['effect']; refreshError?: string; commitCompleted?: boolean; actionCancelled?: boolean } : {};
      const effect = details.effect ?? (isGitWriteAction(request.action) && /結果(?:尚未|未能)確認/.test(readableError(error)) ? 'unknown' : 'none');
      const receipt: Extract<GitPanelMessage, { type: 'gitActionResult' }> = { type: 'gitActionResult', requestId: request.requestId,
        ...(effect === 'applied' ? { refreshError: details.refreshError ?? readableError(error) } : { error: readableError(error) }),
        effect, commitCompleted: details.commitCompleted, write: isGitWriteAction(request.action) };
      this.noteOutcome({ status: details.actionCancelled ? 'cancelled' : effect === 'applied' ? 'succeeded' : 'failed', effect, error: receipt.error, refreshError: receipt.refreshError });
      if (isGitWriteAction(request.action)) this.rememberGitWriteReceipt(receipt);
      this.post(receipt);
    }
  }

  private hostNavigate(values: Partial<UiIntentValues>): number {
    const event = (this.uiIntents ??= new HostUiIntents()).navigate(values);
    this.post({ ...event, hostSessionId: this.uiHostSession() });
    return event.generation;
  }

  private uiHostSession(): string { return this.gitSelectionSession ??= this.operations?.sessionId ?? randomUUID(); }

  private async hostSetMode(mode: WorkspaceMode): Promise<boolean> {
    const intents = this.uiIntents ??= new HostUiIntents();
    const event = intents.navigate({ mode });
    const ticket = intents.register('mode', { hostNavigationGeneration: event.generation });
    let committed = false;
    const applied = await intents.apply(ticket, async current => {
      if (this.disposed) return;
      await this.context.globalState.update(SELECTED_MODE_KEY, mode);
      if (!current() || this.disposed) { await this.context.globalState.update(SELECTED_MODE_KEY, this.activeMode); return; }
      this.activeMode = mode; committed = true;
    });
    if (applied && committed) this.post({ ...event, hostSessionId: this.uiHostSession() });
    return applied && committed;
  }

  private uiChoiceValues(): UiIntentValues {
    return { mode: this.activeMode, projectSource: this.projectSource,
      mergeRequestFilter: this.mergeRequestFilter, workflowKitSource: this.workflowKit?.snapshot.source ?? 'github' };
  }

  private uiChoiceContext(): string {
    return JSON.stringify([this.session.baseUrl, this.session.activeAccountId, this.session.selectedGroup?.id]);
  }

  private registerUiChoice(request: WorkspaceRequest, field: UiIntentField): { ticket: UiIntentTicket; viewGeneration: number; epoch: number | undefined; contextKey: string } {
    const requests = this.uiIntentRequests ??= new WeakMap();
    let entry = requests.get(request);
    if (!entry) {
      entry = { ticket: (this.uiIntents ??= new HostUiIntents()).register(field, request),
        viewGeneration: this.viewGeneration, epoch: this.session.connectionEpoch, contextKey: this.uiChoiceContext() };
      requests.set(request, entry);
      if (request.type === 'setMode') {
        const companions: Partial<Record<UiIntentField, UiIntentTicket>> = {};
        if (request.projectSource !== undefined) companions.projectSource = this.uiIntents!.register('projectSource', request);
        if (request.mergeRequestFilter !== undefined) companions.mergeRequestFilter = this.uiIntents!.register('mergeRequestFilter', request);
        (this.uiCompanionRequests ??= new WeakMap()).set(request, companions);
      }
    }
    return entry;
  }

  private replyUiChoice(request: WorkspaceRequest, field: UiIntentField, applied: boolean, error?: string): void {
    if (!request.uiIntentId || this.acknowledgedUiRequests?.has(request)) return;
    (this.acknowledgedUiRequests ??= new WeakSet()).add(request);
    this.post({ type: 'uiIntentResult', uiIntentId: request.uiIntentId, field, applied,
      value: this.uiChoiceValues()[field], hostNavigationGeneration: this.uiIntents?.generation ?? 0, error });
  }

  private async applyUiChoice(request: WorkspaceRequest, field: UiIntentField,
    mutate: (current: () => boolean) => Promise<void>): Promise<boolean> {
    const entry = this.registerUiChoice(request, field);
    let applied = false;
    try {
      const committed = await this.uiIntents!.apply(entry.ticket, async latest => {
        const current = () => latest() && !this.disposed && entry.viewGeneration === this.viewGeneration
          && entry.epoch === this.session.connectionEpoch && entry.contextKey === this.uiChoiceContext();
        if (!current()) return;
        await mutate(current);
        applied = current();
      });
      applied &&= committed;
      this.replyUiChoice(request, field, applied);
      return applied;
    } catch (error) {
      this.replyUiChoice(request, field, false, readableError(error));
      throw error;
    }
  }

  private async handleMessage(value: unknown): Promise<void> {
    try { await this.handleOperationMessage(value); }
    catch (error) {
      if (error instanceof WorkspaceProtocolError) {
        const operationId = value && typeof value === 'object' && 'operationId' in value && typeof value.operationId === 'string'
          && /^[a-z0-9-]{1,100}$/i.test(value.operationId) ? value.operationId : undefined;
        this.post({ type: 'protocolError', operationId, message: error.message });
        throw error;
      }
      if (value && typeof value === 'object' && 'type' in value && typeof value.type === 'string' && ['control', 'local'].includes(describeAction(value as { type: string }).kind)) {
        this.post({ type: 'error', message: readableError(error) });
      }
      throw error;
    }
  }

  private async handleOperationMessage(value: unknown): Promise<void> {
    let request = parseWorkspaceRequest(value);
    if (request.type === 'loadEditorDraft' || request.type === 'saveEditorDraft') {
      await this.handleEditorDraft(request);
      return;
    }
    const choice = uiIntentField(request.type);
    if (choice) this.registerUiChoice(request, choice);
    if (request.operationId !== undefined && (typeof request.operationId !== 'string' || !/^[a-z0-9-]{1,100}$/i.test(request.operationId))) throw new Error('操作識別碼無效，請重新載入工作台。');
    if (request.operationScope !== undefined && (typeof request.operationScope !== 'string' || request.operationScope.length > 500)) throw new Error('工作區識別資料無效，請重新載入工作台。');
    let normalizationError: unknown;
    if (request.type === 'issueRequest' && this.issuePanels?.normalizeOperationRequest) {
      try { request = { ...request, request: this.issuePanels.normalizeOperationRequest(request.request) }; }
      catch (error) { normalizationError = error; }
    }
    try { await this.runAction(request, async () => {
      if (normalizationError) { this.noteOutcome({ effect: 'none' }); throw normalizationError; }
      if (request.editorDraftWrite) {
        const operationId = request.operationId ?? '';
        const submitted = this.editorDraftSubmissions.get(operationId);
        this.editorDraftSubmissions.delete(operationId);
        const editor = request.type === 'issueRequest' ? ISSUE_DRAFT_EDITOR :
          request.type === 'postMergeRequestNote' || request.type === 'replyMergeRequest'
            ? mergeRequestDraftEditor(request.projectId, request.iid) : undefined;
        if (!editor || !submitted || submitted.key !== this.editorDraftKey(editor) || !await submitted.ready ||
            submitted.key !== this.editorDraftKey(editor)) {
          this.noteOutcome({ effect: 'none' });
          throw new Error('草稿尚未儲存，GitLab 操作未送出。');
        }
      }
      await this.dispatchMessage(request);
      // Repository adapters already note the authoritative result, including
      // uncertainty after cancellation. A UI summary must not weaken it.
      if (request.type === 'scanRepositories') {
        if (this.repositoryScan.status === 'cancelled') return { status: 'cancelled', effect: 'none' };
        if (this.repositoryScan.status === 'error') return { status: 'failed', error: this.repositoryScan.errors.map(item => item.message).join('；'), effect: 'none' };
      }
    }); } catch (error) {
      if (choice) this.replyUiChoice(request, choice, false, readableError(error));
      throw error;
    }
  }

  async flushEditorDrafts(): Promise<void> {
    while (this.editorDraftWrites.size) await Promise.allSettled(this.editorDraftWrites);
  }

  private editorDraftKey(editor: string): string {
    return JSON.stringify([this.connectedScopeKey(), this.session.connectionEpoch, editor]);
  }

  private async handleEditorDraft(request: EditorDraftRequest): Promise<void> {
    const { connectedScope, epoch, editor, draftId } = request;
    const panel = this.panel;
    const current = () => panel && panel === this.panel && connectedScope === this.connectedScopeKey() && epoch === this.session.connectionEpoch;
    const send = (result: EditorDraftOutcome): void => {
      if (current()) this.post({ ...result, type: 'editorDraftResult', connectedScope, epoch, editor, draftId } satisfies EditorDraftResult);
    };
    if (!current() || this.disposed || !vscode.workspace.isTrusted) return;
    const key = this.editorDraftKey(editor);
    let session = this.editorDraftSessions.get(key);
    const selected = this.selectedMergeRequest?.request;
    if (request.type === 'loadEditorDraft') {
      if (editor !== ISSUE_DRAFT_EDITOR && (!selected || editor !== mergeRequestDraftEditor(selected.project_id, selected.iid))) {
        send({ status: 'error', message: '草稿所屬的 MR 已切換。' });
        return;
      }
      const prior = session?.tail;
      session = { id: draftId, tail: Promise.resolve() };
      this.editorDraftSessions.set(key, session);
      const loading = session;
      loading.tail = (async () => {
        try {
          await prior;
          const stored = await this.editorDraftStore.load(request);
          loading.revision = stored.revision;
          send({ status: 'loaded', data: stored.data });
        } catch { send({ status: 'error', message: '本機草稿讀取失敗。請重新開啟工作台。' }); }
      })();
      await loading.tail;
      return;
    }
    if (session?.id !== request.draftSessionId || (request.data.kind === 'issue') !== (editor === ISSUE_DRAFT_EDITOR)) {
      send({ status: 'error', message: '草稿尚未載入。' });
      return;
    }
    const writing = session;
    const ready = writing.tail.then(async () => {
      try {
        if (writing.revision === undefined) throw new Error('Draft load failed.');
        writing.revision = await this.editorDraftStore.save(request, writing.revision, request.data);
        send({ status: 'saved', revision: writing.revision });
        return true;
      } catch (error) {
        send({ status: 'error', message: error instanceof EditorDraftConflict ? error.message : '本機草稿寫入失敗。請保留目前內容。' });
        return false;
      }
    });
    const work = ready.then(() => undefined);
    writing.tail = work;
    this.editorDraftWrites.add(work);
    if (request.submittingOperationId) {
      const operationId = request.submittingOperationId;
      if (this.editorDraftSubmissions.size >= 200) this.editorDraftSubmissions.delete(this.editorDraftSubmissions.keys().next().value!);
      this.editorDraftSubmissions.set(operationId, { key, ready });
    }
    try { await work; } finally { this.editorDraftWrites.delete(work); }
  }

  getOperationScope(): string { return this.operationScope(); }
  getLocalOperationScope(): string {
    return `local:${this.projectContext?.revision ?? this.groupRoot ?? 'none'}`;
  }
  private actionScope(request: { type: string; [key: string]: unknown }): string {
    if (request.type === 'confirmOperationResult' && typeof request.targetOperationId === 'string') {
      const target = this.operations.get(request.targetOperationId);
      const action = target?.action ?? (request.recovery as OperationRecoveryMetadata | undefined)?.action;
      if (action) request = { type: action };
    }
    return effectiveOperationScope(request, { scopeRevision: this.operationScope(), localOperationScope: this.getLocalOperationScope() }) ?? this.operationScope();
  }

  async refreshAfterIssueChange(): Promise<void> {
    // IssuePanels already reconciles the affected detail. Do not fan out reads.
    this.issueGraphStale = true;
    this.sendSnapshot();
  }


  async runCommandAction<T>(action: string, task: () => Promise<T>, metadata: ActionMetadata & { repositoryId?: string } = {}): Promise<T | undefined> {
    let result: T | undefined;
    const navigation = ['openWorkspace', 'openProjects', 'openAnalysis', 'openBmad', 'openMyWork', 'openReviewer', 'openGit', 'openAdmin', 'openRepository', 'openNotifications', 'openSettings', 'manageAccounts', 'logoutAccount'].includes(action);
    await this.runAction({ type: navigation ? 'perform' : action, ...(navigation ? { action } : {}), ...metadata }, async () => { result = await task(); });
    return result;
  }

  private async runAction(request: { type: string; [key: string]: unknown } & ActionMetadata, task: () => Promise<void | ActionOutcome>): Promise<void> {
    if (request.type === 'refresh') request = { ...request, mode: this.activeMode,
      projectSource: this.activeMode === 'clone' && !this.isRemotePage() ? 'local' : this.projectSource };
    const scopeRevision = this.actionScope(request);
    const original = request.type === 'confirmOperationResult' && typeof request.targetOperationId === 'string'
      ? this.operations.get(request.targetOperationId)?.action ?? (request.recovery as OperationRecoveryMetadata | undefined)?.action : undefined;
    const gitLabDependent = actionUsesGitLab(original ? { type: original } : request);
    const policy = describeAction(request, { scopeRevision, localOperationScope: this.getLocalOperationScope(), accountKey: this.session.activeAccountId, rootKey: this.projectContext?.root ?? this.groupRoot });
    const checkCapability = () => {
      const originalAction = request.type === 'confirmOperationResult' && typeof request.targetOperationId === 'string'
        ? this.operations.get(request.targetOperationId)?.action : undefined;
      assertWorkspaceAction(getWorkspaceCapabilities(vscode.workspace?.workspaceFolders), originalAction ? { type: originalAction } : request);
    };
    if (policy.kind === 'control' || policy.kind === 'local') { checkCapability(); await withPythonRuntimeScope(task); return; }
    const requestId = request.operationId ?? randomUUID();
    const state: WorkspaceOperationState = {
      requestId, scopeRevision: request.operationScope ?? scopeRevision, resourceKey: policy.resourceKey,
      action: policy.action, label: policy.label, kind: policy.kind, concurrency: policy.concurrency, lockKey: policy.lockKey,
      retryable: policy.retryable, cancellable: policy.cancellable, notify: policy.notify,
      correlationId: request.type === 'issueRequest' && request.request && typeof request.request === 'object' && 'requestId' in request.request
        ? String(request.request.requestId) : typeof request.requestId === 'string' ? request.requestId : undefined,
      phase: '正在準備…', status: 'queued', startedAt: Date.now()
    };
    const execute = () => withPythonRuntimeScope(() => withReadObservation(event => {
      if (event.transportStage) this.operations.update(requestId, { transportStage: event.transportStage, retryAt: event.retryAt });
    }, () => this.operationContext.run(requestId, async () => {
      try {
        checkCapability();
        if (request.hostSessionId !== undefined && request.hostSessionId !== this.operations.sessionId) throw new Error('工作台連線已更新，請重新執行操作。');
        if (gitLabDependent && request.scopeEpoch !== undefined && request.scopeEpoch !== this.session.connectionEpoch || request.operationScope && request.operationScope !== this.actionScope(request)) throw new Error('工作區或帳號已變更，請重新執行操作。');
        if (gitLabDependent && policy.kind === 'write' && this.accountTransitionBusy) throw new Error('帳號正在切換，請稍後再執行操作。');
      } catch (error) {
        // None of these guards has entered the adapter. Publish an explicit
        // no-effect receipt so every view can release its provisional waiting.
        this.noteOutcome({ effect: 'none' });
        throw error;
      }
      // Context changes have their own guards; they must not count themselves as an active data write.
      const contextChange = ['connect', 'addAccount', 'switchAccount', 'disconnect', 'logoutAccount', 'removeAccount', 'selectGroup',
        'selectProjectFolder', 'selectProjectRoot', 'resetProjectRoot', 'selectCloneRoot', 'resetCloneRoot', 'selectWorkflowKitInstallRoot', 'resetWorkflowKitInstallRoot'].includes(policy.action);
      const guardedWrite = policy.kind === 'write' && !contextChange;
      if (guardedWrite) this.writesInFlight++;
      if (guardedWrite && gitLabDependent) this.gitLabWritesInFlight = (this.gitLabWritesInFlight ?? 0) + 1;
      try {
        const outcome = await this.withCodexWriteGuard(request, task);
        if (policy.kind === 'read' && scopeRevision !== this.actionScope(request)) return { status: 'cancelled' as const, effect: 'none' as const };
        return outcome;
      } finally {
        if (guardedWrite) this.writesInFlight--;
        if (guardedWrite && gitLabDependent) this.gitLabWritesInFlight--;
      }
    })));
    const tracked = () => this.operations.run(state, execute);
    const logged = () => this.runLogged(policy.action, tracked, {
      projectId: typeof request.projectId === 'number' ? request.projectId : undefined,
      issueIid: typeof request.issueIid === 'number' ? request.issueIid : undefined
    }, () => {
      const operation = this.operations.get(requestId);
      return { result: operation?.status === 'failed' ? 'error' : operation?.status === 'cancelled' ? 'cancelled' : 'success',
        ...(operation?.refreshError || operation?.effect === 'partial' ? { level: 'warn' as const } : {}),
        message: operation?.refreshError ?? operation?.error };
    });
    // Capture reads too: a failure can arrive after the user switches accounts.
    await this.notifications.run({ operationId: requestId, title: policy.label, origin: this.getNotificationOrigin(), target: this.notificationTarget(request as WorkspaceRequest) }, async () => {
      try { await logged(); }
      finally {
        const operation = this.operations.get(requestId);
        if (operation) this.notifications.recordOperation(operation);
      }
    });
  }

  private noteOutcome(outcome: ActionOutcome): void {
    const requestId = this.operationContext.getStore();
    if (requestId) this.operations.noteOutcome(requestId, Object.fromEntries(Object.entries(outcome).filter(([, value]) => value !== undefined)) as ActionOutcome);
  }

  private resolveUnknownFor(resourceKey: string, effect: 'none' | 'applied'): void {
    for (const operation of this.operations.list(this.operationScope())) {
      if (operation.resourceKey === resourceKey && operation.effect === 'unknown') this.operations.resolveUnknown(operation.requestId, {
        status: 'succeeded', effect, error: undefined,
        phase: effect === 'applied' ? '已核對，操作已完成' : '已確認未寫入，可重新操作'
      });
    }
  }

  private setBusyOwner(owner: string, label?: string): void {
    const owners = this.busyOwners ??= new Map();
    if (label) owners.set(owner, label); else owners.delete(owner);
    this.post({ type: 'busy', value: owners.size > 0, label: [...owners.values()].at(-1) });
  }

  private async reconcileAfterWrite(task: () => Promise<void>): Promise<void> {
    this.operationPhase('', '正在重新核對結果…');
    try { await task(); }
    catch (error) {
      const refreshError = `操作結果已保存，但重新載入失敗：${readableError(error)}`;
      this.noteOutcome({ refreshError });
      this.post({ type: 'message', message: refreshError });
    }
  }

  private cloneProgressPublisher(operation: CloneOperationState): { publish(immediate?: boolean): void; dispose(): void } {
    let timer: ReturnType<typeof setTimeout> | undefined;
    let lastPublished = 0;
    const emit = () => {
      if (timer) { clearTimeout(timer); timer = undefined; }
      if (this.disposed) return;
      lastPublished = Date.now();
      this.cloneOperation = { ...operation, items: operation.items.map(item => ({ ...item })) };
      this.post({ type: 'cloneOperation', ...this.cloneOperation });
    };
    return {
      publish: (immediate = true) => {
        if (immediate || Date.now() - lastPublished >= 150) emit();
        else if (!timer) timer = setTimeout(emit, 150 - (Date.now() - lastPublished));
      },
      dispose: () => { if (timer) clearTimeout(timer); timer = undefined; }
    };
  }

  private repositoryOutcome(): ActionOutcome {
    const operation = this.cloneOperation;
    if (!operation) return { effect: 'none' };
    const applied = operation.items.some(item => ['completed', 'updated', 'upToDate'].includes(item.state));
    if (operation.phase === 'cancelled') return { status: 'cancelled', effect: applied ? 'partial' : 'none' };
    if (operation.phase === 'failed' || operation.items.some(item => item.state === 'failed')) return {
      status: 'failed', effect: applied ? 'partial' : 'none', error: operation.items.find(item => item.state === 'failed')?.message
    };
    return { effect: applied ? 'applied' : 'none' };
  }

  private async restoreWorkspaceView(request: Extract<WorkspaceRequest, { type: 'ready' }>): Promise<void> {
    if (this.disposed) return;
    if (this.panel?.visible === false) {
      this.pendingViewReady = request;
      return;
    }
    this.pendingViewReady = undefined;
    const generation = this.viewGeneration;
    const enterPage = this.readyViewGeneration !== generation || !this.webviewReady;
    if (enterPage) {
      this.readyViewGeneration = generation;
      this.webviewReady = true;
      if (this.viewReadAbort.signal.aborted) this.viewReadAbort = new AbortController();
      // A native scan can select the local page before the saved Webview state arrives.
      const source = this.pendingProjectSource ?? request.projectSource;
      if (source) this.projectSource = source;
      this.pendingProjectSource = undefined;
      this.developerView = request.developerView ?? 'list';
      if (request.mergeRequestFilter) this.mergeRequestFilter = request.mergeRequestFilter;
    }

    // Maximizing the terminal can replace the Webview document within the same
    // visibility generation. The new document needs a full snapshot and navigation.
    this.sendFullSnapshot();
    this.post({ type: 'issueNavigation', navigation: this.issueNavigation });
    this.publishPendingViewPanels();
    if (!enterPage) return;

    await this.refresh({ reason: 'entry' });
    if (generation !== this.viewGeneration || this.disposed) return;
    if (this.activeMode === 'reviewer' && this.pendingMergeRequestRead) {
      const { projectId, iid } = this.pendingMergeRequestRead;
      void this.loadMergeRequest(projectId, iid).catch(error => this.post({ type: 'error', message: readableError(error) }));
    }
    for (const notice of this.pendingViewNotices.splice(0)) this.sendViewMessage(notice);
    this.publishPendingViewPanels();
  }

  private publishPendingViewPanels(): void {
    this.publishAccountPanel();
    if (this.pendingNotificationsOpen) { this.post({ type: 'openNotifications' }); this.pendingNotificationsOpen = false; }
    this.publishSettings();
  }

  private async dispatchMessage(value: unknown): Promise<void> {
    this.webviewMessagesReceived++;
    if (!value || typeof value !== 'object' || !('type' in value) || typeof value.type !== 'string') return;
    if (isGitPanelRequest(value)) {
      await this.handleGitPanelRequest(value);
      return;
    }
    const request = value as WorkspaceRequest;
    if (request.projectRevision !== undefined) {
      const current = await this.resolveProjectContext();
      if (request.projectRevision !== current.revision) throw new Error('專案根目錄已變更，請重新確認操作位置。');
    }
    switch (request.type) {
      case 'ready': await this.restoreWorkspaceView(request); break;
      case 'reconcileOperations': {
        const generation = this.viewGeneration, signal = this.viewReadAbort.signal;
        const snapshot = await this.operations.snapshotWithStored(undefined, request.pendingIds, signal);
        if (!signal.aborted && generation === this.viewGeneration) this.post({ type: 'operationsSnapshot', snapshot });
        break;
      }
      case 'resyncWorkspace': this.sendFullSnapshot(); break;
      case 'cancelRepositoryOperation': this.repositoryOperationAbort?.abort(); break;
      case 'confirmOperationResult': await this.confirmOperationResult(request.targetOperationId, request.recovery); break;
      case 'refresh':
        if (this.issueNavigation) await this.issuePanels.refreshActive();
        else await this.refresh({ forceNetwork: true, forceRepositories: true, refreshGitSnapshot: true, reason: 'manual' });
        break;
      case 'runCodexCli': await this.runCodexCli(request.source); break;
      case 'openCodexChatDraft': await this.openCodexChatDraft(request.source); break;
      case 'resetCodexCliRun': await this.resetCodexCliRun(request.runId); break;
      case 'showCodexCliTerminal': this.currentCodexRun(request.runId)?.terminal?.show(); break;
      case 'codexCliSettings': await this.configureCodexCli(request.action); break;
      case 'refreshBmad': {
        if (request.probeBuildAuto) await this.checkBmadBuildAuto();
        await this.refreshBmadWorkflow(true);
        break;
      }
      case 'copyBmadCommand': await this.copyBmadCommand({ revision: request.revision, command: request.command, skill: request.skill,
        stepId: request.stepId, artifactId: request.artifactId, storyId: request.storyId, requirement: request.requirement,
        entry: request.entry, operation: request.operation, nativeSkill: request.nativeSkill }); break;
      case 'openBmadTerminal': await this.openBmadTerminal(request.revision); break;
      case 'openBmadArtifact': await this.openBmadArtifact(request.revision, request.stepId, request.path); break;
      case 'publishNotification':
        if (!['info', 'warn', 'error'].includes(request.level) || typeof request.message !== 'string' || request.message.length > 4096 ||
          request.title !== undefined && (typeof request.title !== 'string' || request.title.length > 200)) break;
        if (request.hostSessionId !== undefined && request.hostSessionId !== this.operations.sessionId ||
          request.operationScope && ![this.operationScope(), this.getLocalOperationScope()].includes(request.operationScope) || request.scopeEpoch !== undefined &&
          (!Number.isSafeInteger(request.scopeEpoch) || request.scopeEpoch < 0 || request.scopeEpoch !== this.session.connectionEpoch)) break;
        this.notifications.publish({ level: request.level, message: request.message, title: request.title, origin: this.getNotificationOrigin(),
          operationId: typeof request.operationId === 'string' ? request.operationId : undefined }); break;
      case 'openNotificationTarget': await this.openNotificationTarget(request.id, request.destination); break;
      case 'markNotificationsRead':
        if (Number.isSafeInteger(request.revision) && request.revision >= 0 && Array.isArray(request.ids) && request.ids.length <= 500 && request.ids.every(id => typeof id === 'string' && id.length <= 160)) this.notifications.markRead(request.ids, request.revision);
        break;
      case 'markAllNotificationsRead':
        if (Number.isSafeInteger(request.revision) && request.revision >= 0) this.notifications.markAllRead(request.revision);
        break;
      case 'removeNotification':
        if (typeof request.id === 'string' && request.id.length <= 160) this.notifications.remove(request.id);
        break;
      case 'clearNotifications':
        if (Number.isSafeInteger(request.revision) && request.revision >= 0) this.notifications.clear(request.revision);
        break;
      case 'retryInstanceCheck':
        if (this.instanceCheckBusy) break;
        this.instanceCheckBusy = true;
        this.sendSnapshot();
        try {
          await this.session.ensureInstanceChecked({ force: true });
          await this.issuePanels.refreshActive();
        } finally {
          this.instanceCheckBusy = false;
          this.sendSnapshot();
        }
        break;
      case 'setMode':
        if (!ALLOWED_MODES.has(request.mode)) return;
        await this.withReadHandoff(async () => {
          if (await this.applyUiChoice(request, 'mode', async current => {
            if (!current()) return;
            await this.context.globalState.update(SELECTED_MODE_KEY, request.mode);
            if (!current()) {
              await this.context.globalState.update(SELECTED_MODE_KEY, this.activeMode);
              return;
            }
            this.cancelPageReads();
            this.activeMode = request.mode;
            const companions = this.uiCompanionRequests?.get(request);
            if (request.mergeRequestFilter && companions?.mergeRequestFilter && this.uiIntents!.current(companions.mergeRequestFilter)) this.changeMergeRequestFilter(request.mergeRequestFilter);
            if (request.projectSource && companions?.projectSource && this.uiIntents!.current(companions.projectSource)) this.projectSource = request.projectSource;
            if (request.mode !== 'developer') this.hideIssueGraph();
            this.sendSnapshot(); this.syncBmadVisibility();
          })) await this.refresh({ reason: 'entry' });
        });
        break;
      case 'setMergeRequestFilter':
        if (await this.applyUiChoice(request, 'mergeRequestFilter', async () => {
          if (request.connectedScope !== this.connectedScopeKey()) throw new Error('帳號或 Group 已變更，請重新選擇篩選。');
          if (this.mergeRequestFilter !== request.filter) this.changeMergeRequestFilter(request.filter);
          this.sendSnapshot();
        }) && this.activeMode === 'reviewer') await this.refresh({ reason: 'entry' });
        break;
      case 'setProjectSource':
        if (request.source !== 'gitlab' && request.source !== 'local') return;
        await this.withReadHandoff(async () => {
          if (await this.applyUiChoice(request, 'projectSource', async current => {
            if (!current()) return;
            this.cancelPageReads(); this.projectSource = request.source;
            this.sendSnapshot();
          }) && this.activeMode === 'clone') await this.refresh({ reason: 'entry' });
        });
        break;
      case 'issueRequest':
        try { await this.issuePanels.handle({ ...request.request, operationId: this.operationContext.getStore() ?? request.operationId,
          operationScope: request.operationScope ?? this.operationScope() }, request.revision, true); }
        catch (error) { const operationId = this.operationContext.getStore();
          const effect = operationId ? this.operations.get(operationId)?.effect : undefined;
          this.post({ type: 'issueResponse', revision: request.revision, response: { type: 'error', message: readableError(error), effect,
          notificationOnly: ['create', 'update', 'invoke', 'upload'].includes(request.request.type) &&
            !(error instanceof Error && error.name === 'IssueValidationError') && !(error instanceof GitLabApiError && [400, 409, 422].includes(error.status ?? 0)) } });
          if (['create', 'update', 'invoke', 'upload'].includes(request.request.type)) throw error; }
        break;
      case 'closeIssue': this.issueOpenGeneration++; this.issueOpenAbort?.abort(); this.issuePanels.close(); break;
      case 'connect': await this.connect(); break;
      case 'openAccountManager': await this.openAccountManager(); break;
      case 'openConfiguration': await this.openConfiguration(request.setting); break;
      case 'disconnect': await this.disconnect(request.accountId); break;
      case 'addAccount': await this.connect(request.accountId); break;
      case 'switchAccount': await this.switchAccount(request.accountId); break;
      case 'removeAccount': await this.removeAccount(request.accountId); break;
      case 'scanRepositories': await this.openRepositoryScan(request.resume === true); break;
      case 'cancelRepositoryScan': this.repositoryScanAbort?.abort(); break;
      case 'openLogs': await vscode.commands.executeCommand('gitlabWorkspace.showLogs'); break;
      case 'selectGroup': await this.selectGroup(request.groupId); break;
      case 'selectIssueBoard': await this.selectIssueBoard(request.boardId, request.connectedScope, request.mode); break;
      case 'loadIssueGraph':
        if (request.cancel && request.connectedScope === this.connectedScopeKey()) {
          this.graphReadCancellation = (this.graphReadCancellation ?? 0) + 1;
          this.issueGraphAbort?.abort();
          if (this.issueGraphPublishTimer) clearTimeout(this.issueGraphPublishTimer);
          this.issueGraphPublishTimer = undefined;
          if (this.issueGraph) {
            this.issueGraph = { ...this.issueGraph, status: 'partial', errors: [...this.issueGraph.errors, '已取消本批載入，已取得的節點保留。'] };
            for (const node of this.issueGraph.nodes) if (node.relationsStatus === 'loading') node.relationsStatus = 'idle';
            for (const board of Object.values(this.issueGraph.boardStatus)) if (board.status === 'loading') board.status = 'idle';
            this.issueGraphVersion++; this.post({ type: 'issueGraphChanged', connectedScope: request.connectedScope, version: this.issueGraphVersion, graph: this.issueGraph });
          }
          break;
        }
        if (request.moreRoots && request.connectedScope === this.connectedScopeKey()) this.issueGraphRootLimit = Math.min(this.issues.length, (this.issueGraphRootLimit ?? 100) + 100);
        await this.loadIssueGraph(request.connectedScope, request.forceNetwork === true, request.nodeIds, request.loadBoards); break;
      case 'setIssueGraphVisibility': {
        if (request.connectedScope !== this.connectedScopeKey()) break;
        const entering = request.visible && !this.issueGraphVisible;
        if (this.activeMode === 'developer') this.developerView = request.visible ? 'graph' : 'list';
        if (request.visible && this.activeMode === 'developer') {
          this.issueGraphVisible = true;
          if (entering && !this.refreshTask) await this.loadIssueGraph(request.connectedScope);
        } else this.hideIssueGraph();
        break;
      }
      case 'retryWorkspaceSection':
        if (request.connectedScope === this.connectedScopeKey()) {
          if (this.activeMode === 'dashboard' && request.mode !== 'cancel') {
            this.dashboardSections = { ...this.dashboardSections, gitlab: { status: 'loading' } };
            this.sendSnapshot();
          }
          if (!request.mode && (this.navigationBootstrapFailure?.scope === this.navigationScope() || this.workspaceSections?.projects?.status === 'error')) {
            await this.refresh({ forceNetwork: true, reason: 'manual-retry' });
          } else if (request.mode === 'cancel') this.workspaceSectionAborts.get(request.section)?.abort();
          else if (request.mode) await this.loadWorkspaceSection(request.section, false, request.mode);
          else await this.loadWorkspaceSection(request.section, true);
          if (this.activeMode === 'dashboard') { this.updateDashboardGitLabStatus(); this.sendSnapshot(); }
        }
        break;
      case 'ensureWorkspaceSection':
        await this.ensureWorkspaceSection(request.section, request.connectedScope);
        break;
      case 'loadIssueRelations': {
        const connectedScope = request.connectedScope;
        const generation = this.viewGeneration;
        const signal = this.viewReadAbort.signal;
        try {
          const data = await this.issuePanels.loadIssueRelations(request.projectId, request.issueIid, signal);
          if (!signal.aborted && generation === this.viewGeneration && connectedScope === this.connectedScopeKey()) this.post({ type: 'issueRelations', requestId: request.requestId, connectedScope, projectId: request.projectId, issueIid: request.issueIid, data });
        } catch (error) {
          if (!signal.aborted && generation === this.viewGeneration && connectedScope === this.connectedScopeKey()) this.post({ type: 'issueRelations', requestId: request.requestId, connectedScope, projectId: request.projectId, issueIid: request.issueIid, error: readableError(error) });
        }
        break;
      }
      case 'mutateIssueRelations': {
        const connectedScope = request.connectedScope;
        const writeKey = `${connectedScope}:${request.projectId}:${request.issueIid}`;
        if (connectedScope !== this.connectedScopeKey()) break;
        if (this.issueRelationWritesInFlight.has(writeKey)) {
          this.post({ type: 'issueRelations', requestId: request.requestId, connectedScope, projectId: request.projectId, issueIid: request.issueIid, error: '此 Issue 的關係更新仍在處理中。' });
          break;
        }
        this.issueRelationWritesInFlight.add(writeKey);
        let mutationApplied = false;
        try {
          await this.issuePanels.mutateIssueRelations(request.projectId, request.issueIid, request.action);
          mutationApplied = true;
          const data = await this.issuePanels.loadIssueRelations(request.projectId, request.issueIid);
          if (connectedScope !== this.connectedScopeKey()) break;
          this.post({ type: 'issueRelations', requestId: request.requestId, connectedScope, projectId: request.projectId, issueIid: request.issueIid, mutationApplied, data });
          if (this.issueGraphRequestedScope === connectedScope) {
            if (this.issueGraphVisible) void this.loadIssueGraph(connectedScope, true);
            else this.issueGraphStale = true;
          }
        } catch (error) {
          const effect = error && typeof error === 'object' && 'effect' in error ? error.effect as WorkspaceOperationState['effect'] : mutationApplied ? 'applied' : 'none';
          this.noteOutcome(mutationApplied ? { status: 'succeeded', effect: 'applied', refreshError: readableError(error) }
            : { status: 'failed', effect, error: readableError(error) });
          if (connectedScope === this.connectedScopeKey()) {
            this.post({ type: 'issueRelations', requestId: request.requestId, connectedScope, projectId: request.projectId, issueIid: request.issueIid, mutationApplied, effect, error: mutationApplied
              ? `關係已更新，但重新載入失敗：${readableError(error)}`
              : readableError(error) });
            if (mutationApplied && this.issueGraphRequestedScope === connectedScope) {
              if (this.issueGraphVisible) void this.loadIssueGraph(connectedScope, true);
              else this.issueGraphStale = true;
            }
          }
        } finally {
          this.issueRelationWritesInFlight.delete(writeKey);
        }
        break;
      }
      case 'openLocalWorkspace': await this.openLocalWorkspace(); break;
      case 'selectProjectFolder': await this.selectProjectFolder(request.folderUri); break;
      case 'selectProjectRoot': await this.selectProjectRoot(); break;
      case 'resetProjectRoot': await this.selectProjectRoot(true); break;
      case 'selectCloneRoot': await this.selectProjectRoot(); break;
      case 'resetCloneRoot': await this.selectProjectRoot(true); break;
      case 'clone': await this.clone(request.projectIds, !!request.cloneAll); break;
      case 'cloneSelection': {
        const waiter = this.cloneSelectionWaiters.get(request.requestId);
        if (!waiter) break;
        clearTimeout(waiter.timeout);
        this.cloneSelectionWaiters.delete(request.requestId);
        const scopeKey = this.connectedScopeKey();
        const availableIds = new Set(this.projects.map((project) => project.id));
        const projectIds = request.scopeKey === scopeKey && Array.isArray(request.projectIds)
          ? [...new Set(request.projectIds.filter((id) => Number.isSafeInteger(id) && availableIds.has(id)))]
          : [];
        waiter.resolve(projectIds);
        break;
      }
      case 'syncRepos': await this.syncRepos(request.projectIds); break;
      case 'selectProject':
        if (!this.projects.some(project => project.id === request.projectId)) throw new Error('此專案不在目前已載入的 Group，請重新選擇。');
        this.selectedProjectId = request.projectId; await this.context.globalState.update('gitlabWorkspace.selectedProjectId', request.projectId); this.sendSnapshot(); break;
      case 'selectIssue': await this.selectIssue(request.projectId, request.issueIid); break;
      case 'openIssue': await this.openIssue(request.projectId, request.issueIid, request.tab); break;
      case 'createIssue': {
        const project = request.projectId === undefined ? undefined : this.projects.find(item => item.id === request.projectId);
        if (request.projectId !== undefined && !project) throw new Error('專案已變更，請重新選擇。');
        this.issueOpenGeneration++; await this.issuePanels.showCreate(project); break;
      }
      case 'pickWorkbenchControl': await this.pickWorkbenchControl(request.kind); break;
      case 'openRelatedMergeRequest': {
        const scope = this.connectedScopeKey(), epoch = this.session.connectionEpoch;
        if (this.issueNavigation?.mode !== 'detail' || this.issueNavigation.projectId !== request.projectId || this.issueNavigation.issueIid !== request.issueIid) throw new Error('Issue 已變更，請重新選擇關聯 MR。');
        const detail = this.issuePanels.getActiveDetailForNavigation();
        if (detail?.issue.project_id !== request.projectId || detail.issue.iid !== request.issueIid) throw new Error('Issue 詳情已變更，請重新選擇關聯 MR。');
        const related = detail.mergeRequests.find(item => item.project_id === request.mergeRequestProjectId && item.iid === request.iid);
        if (!related) throw new Error('此 MR 不在目前 Issue 的關聯清單。');
        await this.navigateTo('reviewer');
        if (scope !== this.connectedScopeKey() || epoch !== this.session.connectionEpoch) return;
        await this.loadMergeRequest(related.project_id, related.iid); break;
      }
      case 'copy': await vscode.env.clipboard.writeText(request.text); this.post({ type: 'message', message: '已複製到剪貼簿。' }); break;
      case 'importIssueDrafts': this.post({ type: 'draftBundle', bundle: parseIssueDraftBundle(request.json) }); break;
      case 'createIssueDrafts': await this.createDrafts(request.analysisId, request.drafts, request.options); break;
      case 'loadDraftOptions': await this.loadDraftOptions(request.projectId); break;
      case 'checkSimilarIssues': await this.checkSimilarIssues(request.drafts); break;
      case 'openExternal': await this.openExternal(request.url); break;
      case 'startTimer': await this.startTimer(request.projectId, request.issueIid); break;
      case 'pauseTimer': await this.updateTimer(() => this.timer.pause(request.id)); break;
      case 'resumeTimer': await this.updateTimer(() => this.timer.resume(request.id)); break;
      case 'stopTimer': await this.updateTimer(() => this.timer.stop(request.id)); break;
      case 'addManualTime': await this.addManualTime(request.projectId, request.issueIid, request.duration, request.summary, request.spentAt); break;
      case 'updateTimeEntry': await this.updateTimeEntry(request.id, request.duration, request.summary, request.spentAt); break;
      case 'submitTimeEntry': await this.submitTime(request.id); break;
      case 'acknowledgeTimeEntry': await this.acknowledgeTimeEntry(request.id); break;
      case 'selectMergeRequest': await this.loadMergeRequest(request.projectId, request.iid); break;
      case 'openMergeRequestDiff': await this.openMergeRequestDiff(request); break;
      case 'refreshMergeRequest': await this.refreshMergeRequestBranches(request.projectId, request.iid); break;
      case 'reconcileMergeRequestWrite': await this.reconcileMergeRequestWrite(request.projectId, request.iid); break;
      case 'loadMergeRequestSection': await this.loadMergeRequestSection(request.section, request.projectId, request.iid); break;
      case 'postMergeRequestNote': await this.postMergeRequestNote(request.projectId, request.iid, request.body); break;
      case 'loadSkillBranches': await this.loadSkillBranches(request.repo, request.revision, request.requestId); break;
      case 'pickSkillBranch': await this.pickSkillBranch(request); break;
      case 'loadReviewerCapabilities': await this.loadReviewerCapabilities(request.revision, request.requestId, request.tool); break;
      case 'replyMergeRequest': await this.replyMergeRequest(request.projectId, request.iid, request.discussionId, request.body); break;
      case 'approveMergeRequest': await this.approveMergeRequest(request.projectId, request.iid, request.sha); break;
      case 'mergeMergeRequest': await this.mergeMergeRequest(request.projectId, request.iid, request.sha); break;
      case 'setWorkflowKitSource':
        if (await this.applyUiChoice(request, 'workflowKitSource', async current => { await this.workflowKit.setSource(request.source, current); })) {
          await this.refreshWorkflowKitInstallState();
        }
        break;
      case 'openWorkflowKitDownload': await this.openWorkflowKitDownload(request.source); break;
      case 'copySkillGuidePrompt': await this.copySkillGuidePrompt(request); break;
      case 'loadReviewSessions': await this.loadReviewSessions(request.revision, request.tool, request.requestId); break;
      case 'loadCommitReviewSessions': await this.loadCommitReviewSessions(request); break;
      case 'cancelReviewSession': await this.controlReviewSession(request, 'cancel'); break;
      case 'copyReviewRefresh': await this.controlReviewSession(request, 'refresh'); break;
      case 'copyReviewResume': await this.controlReviewSession(request, 'resume'); break;
      case 'openReviewReport': await this.controlReviewSession(request, 'report'); break;
      case 'refreshWorkflowKit': await this.refreshWorkflowKitInstallState(); break;
      case 'checkWorkflowKitReleases': await this.refreshWorkflowKitReleases(request.source); break;
      case 'openWorkspaceFolder': await vscode.commands.executeCommand('workbench.action.files.openFolder'); break;
      case 'selectWorkflowKitInstallRoot': await this.selectWorkflowKitInstallRoot(); break;
      case 'resetWorkflowKitInstallRoot': await this.resetWorkflowKitInstallRoot(); break;
      case 'installWorkflowKit': await this.installWorkflowKit(request.releaseId); break;
      default: break;
    }
  }

  private async loadActiveModeSections(mode: WorkspaceMode, forceNetwork = false, reason = 'entry'): Promise<void> {
    this.syncBmadVisibility();
    if (!this.connectedScopeKey() || this.disposed || this.panel?.visible === false) return;
    const sections: Array<'issues' | 'mergeRequests' | 'milestones' | 'boards'> = mode === 'reviewer' ? ['mergeRequests']
      : mode === 'developer' ? ['issues', ...(this.requestedWorkspaceSections ?? [])] : [];
    await Promise.all(sections.map(section => this.loadWorkspaceSection(section, forceNetwork, undefined, reason)));
  }

  private async ensureWorkspaceSection(section: 'boards' | 'milestones', connectedScope: string): Promise<void> {
    const current = () => !this.disposed && this.panel?.visible !== false && this.activeMode === 'developer' &&
      !!connectedScope && connectedScope === this.connectedScopeKey();
    if (!['boards', 'milestones'].includes(section) || !current()) return;
    const loadedScope = `${this.session.baseUrl}|${this.currentUser!.id}|${this.session.selectedGroup!.id}`;
    // Restored filters can arrive before entry has initialized this Group. Join
    // that entry first so its scope reset cannot erase the requested filter.
    if (this.loadedScopeKey !== loadedScope) {
      await this.refresh({ reason: 'entry' });
      if (!current() || this.loadedScopeKey !== loadedScope) return;
    }
    const pending = this.workspaceSectionReads?.get(section);
    if (pending?.scope === connectedScope && !pending.controller?.signal.aborted) { await pending.task; return; }
    const retry = !!(this.workspaceSections[section]?.error || (section === 'boards' ? this.groupIssueBoardsError : this.groupMilestonesError));
    await this.loadWorkspaceSection(section, retry, undefined, retry ? 'retry' : 'demand');
  }

  private setWorkspaceSectionState(section: WorkspaceSection, status: WorkspaceSectionState['status'], error?: string, publish = true): void {
    const previous = this.workspaceSections[section];
    this.workspaceSections[section] = status === 'loading' && previous?.status === 'ready'
      ? { ...previous, error: undefined, refreshing: true }
      : { status, ...(error ? { error } : {}), ...(status === 'ready' ? { updatedAt: Date.now(), refreshing: false } : {}) };
    if (publish) this.sendSnapshot();
  }

  private invalidateWorkspaceReads(change: GitLabReadInvalidation): void {
    const groupId = this.session.selectedGroup?.id;
    if (change.resource !== 'all' && (groupId === undefined || !change.groupIds.includes(groupId))) return;
    const sections: WorkspaceSection[] = change.resource === 'mergeRequests' ? ['mergeRequests']
      : change.resource === 'issues' ? ['issues', 'boards'] : ['projects', 'issues', 'mergeRequests', 'boards', 'milestones'];
    for (const section of sections) {
      this.workspaceSectionPages?.delete(section);
      this.workspaceSectionAborts.get(section)?.abort();
      this.workspaceSectionAborts.delete(section);
      this.workspaceSectionGenerations.set(section, (this.workspaceSectionGenerations.get(section) ?? 0) + 1);
      this.setWorkspaceSectionState(section, 'idle', undefined, false);
    }
    if (change.resource === 'issues' || change.resource === 'all' || change.resource === 'group') {
      this.issueGraphStale = true;
      this.issueBoardAbort?.abort(); this.issueBoardGeneration++; this.issueBoardLoad = undefined;
      const connectedScope = this.connectedScopeKey();
      this.issueBoardContent = this.selectedIssueBoardId !== undefined && connectedScope ? { boardId: this.selectedIssueBoardId, connectedScope, issueIds: [], loadedCount: 0, complete: false, status: 'partial', pausedReason: '議題已變更；請重新載入看板歸屬。' } : undefined;
    }
    this.sendSnapshot();
  }

  private async withReadHandoff(task: () => Promise<void>): Promise<void> {
    const handoff = this.session.beginReadHandoff?.();
    try { await task(); }
    finally { handoff?.dispose(); }
  }

  private cancelPageReads(): void {
    this.graphReadCancellation = (this.graphReadCancellation ?? 0) + 1;
    this.gitRepositories?.setActivePanelRepository(undefined);
    this.bmad?.setContext(this.projectContext?.root, this.projectContext?.revision, false);
    this.inventoryGeneration++;
    this.inventoryTask = undefined;
    this.refreshAbort?.abort(); this.requestGeneration++;
    this.previewAbort?.abort(); this.previewGeneration++;
    this.issueOpenAbort?.abort(); this.issueOpenGeneration++;
    this.issueBoardAbort?.abort(); this.issueBoardGeneration++;
    this.issueGraphAbort?.abort(); this.issueGraphGeneration++;
    this.mergeRequestAbort?.abort(); this.mergeRequestGeneration++;
    this.cancelMergeRequestSectionReads();
    if (this.selectedMergeRequest) {
      for (const section of ['diffs', 'discussions'] as const) {
        if (this.selectedMergeRequest.sections[section].status === 'loading') this.selectedMergeRequest.sections[section] = { status: 'idle' };
      }
    }
    this.issuePanels.suspendReads();
    for (const [section, controller] of this.workspaceSectionAborts) {
      if (!this.disposed && this.navigationReadCount && ['projects', 'issues', 'mergeRequests'].includes(section)) continue;
      this.workspaceSectionAborts.delete(section);
      controller.abort();
      this.workspaceSectionGenerations.set(section, (this.workspaceSectionGenerations.get(section) ?? 0) + 1);
      const previous = this.workspaceSections[section];
      if (previous?.status === 'loading') this.setWorkspaceSectionState(section, 'idle', undefined, false);
      else if (previous?.refreshing) this.workspaceSections[section] = { ...previous, refreshing: false };
    }

    this.busy = false;
  }

  private suspendViewReads(): void {
    this.session.cancelReadHandoffs?.();
    this.bmad?.setContext(this.projectContext?.root, this.projectContext?.revision, false);
    this.viewGeneration++;
    this.snapshotTransport?.reset();
    this.viewReadAbort.abort();
    this.webviewReady = false;
    this.gitPanelReady = false;
    this.gitRepositories?.setActivePanelRepository(undefined);
    if (this.gitRepositoryListTimer) clearTimeout(this.gitRepositoryListTimer);
    this.gitRepositoryListTimer = undefined;
    this.refreshAbort?.abort();
    this.requestGeneration++;
    this.busy = false;
    this.inventoryGeneration++;
    this.inventoryTask = undefined;
    this.repositoryScanAbort?.abort();
    this.previewAbort?.abort(); this.previewGeneration++;
    this.issueOpenAbort?.abort(); this.issueOpenGeneration++;
    this.issueBoardAbort?.abort(); this.issueBoardGeneration++;
    this.mergeRequestAbort?.abort(); this.mergeRequestGeneration++;
    this.cancelMergeRequestSectionReads();
    if (this.selectedMergeRequest) {
      const sections = { ...this.selectedMergeRequest.sections };
      for (const section of ['diffs', 'discussions'] as const) if (sections[section]?.status === 'loading') sections[section] = { status: 'idle' };
      this.selectedMergeRequest = { ...this.selectedMergeRequest, sections };
    }
    for (const [section, state] of Object.entries(this.workspaceSections) as [WorkspaceSection, WorkspaceSectionState][]) {
      if (!this.disposed && this.navigationReadCount && ['projects', 'issues', 'mergeRequests'].includes(section)) continue;
      if (state.status === 'loading') this.setWorkspaceSectionState(section, 'idle', undefined, false);
      else if (state.refreshing) this.workspaceSections[section] = { ...state, refreshing: false };
    }
    for (const [section, controller] of this.workspaceSectionAborts) {
      if (!this.disposed && this.navigationReadCount && ['projects', 'issues', 'mergeRequests'].includes(section)) continue;
      this.workspaceSectionAborts.delete(section);
      controller.abort();
      this.workspaceSectionGenerations.set(section, (this.workspaceSectionGenerations.get(section) ?? 0) + 1);
    }

    this.localRepositoryScanGeneration++;
    this.hideIssueGraph();
    this.issuePanels.suspendReads();
  }

  private resetWorkspaceSections(): void {
    for (const controller of this.workspaceSectionAborts.values()) controller.abort();
    this.workspaceSectionAborts.clear();
    this.workspaceSectionReads?.clear();
    for (const key of Object.keys(this.workspaceSections) as WorkspaceSection[]) delete this.workspaceSections[key];
    for (const [section, generation] of this.workspaceSectionGenerations) this.workspaceSectionGenerations.set(section, generation + 1);
  }

  /** SWR retains data only within one Group; transitions clear it before any await. */
  private clearRemoteGroupData(): void {
    this.resetWorkspaceSections();
    this.requestedWorkspaceSections?.clear();
    this.projects = []; this.issues = []; this.mergeRequests = [];
    this.selectedProjectId = undefined; this.selectedIssue = undefined; this.selectedMergeRequest = undefined;
    this.pendingMergeRequestRead = undefined; this.projectMembers = [];
    this.groupMilestones = []; this.groupMilestonesError = undefined;
    this.groupIssueBoards = []; this.groupIssueBoardsError = undefined;
    this.selectedIssueBoardId = undefined; this.issueBoardContent = undefined; this.issueBoardLoad = undefined;
    this.previewAbort?.abort(); this.previewGeneration++; this.issuePreview = undefined;
    this.issueOpenAbort?.abort(); this.issueOpenGeneration++;
    this.issueGraphAbort?.abort(); this.issueGraphGeneration++;
    this.issueBoardAbort?.abort(); this.issueBoardGeneration++;
    this.mergeRequestAbort?.abort(); this.mergeRequestGeneration++;
    this.cancelMergeRequestSectionReads();
    if (this.issueGraphPublishTimer) clearTimeout(this.issueGraphPublishTimer);
    this.issueGraphPublishTimer = undefined; this.issueGraph = undefined; this.snapshotGraphScope = undefined;
    this.issueGraphRequestedScope = undefined; this.issueGraphVisible = false; this.issueGraphStale = false;
    this.graphBoardMemberships?.clear(); this.graphBoardLoads?.clear(); this.graphRelationLoads?.clear();
  }

  private loadWorkspaceSection(section: 'projects' | 'issues' | 'mergeRequests' | 'milestones' | 'boards', forceNetwork = false, mode?: 'next' | 'all' | 'history' | 'current', reason = forceNetwork ? 'manual' : mode ?? 'entry'): Promise<void> {
    const filterSection = section === 'boards' || section === 'milestones';
    const scope = this.connectedScopeKey();
    if (!scope || this.disposed || this.panel?.visible === false && (filterSection || !this.navigationReadCount)) return Promise.resolve();
    const navigationScope = this.navigationScope();
    const query = section === 'mergeRequests' ? this.mergeRequestFilter ?? 'all' : undefined;
    this.workspaceSectionReads ??= new Map();
    const pending = this.workspaceSectionReads.get(section);
    if (pending?.scope === scope && pending.navigationScope === navigationScope && pending.query === query &&
        !pending.controller?.signal.aborted && (!forceNetwork || pending.force)) {
      if (!mode || pending.mode === mode) return pending.task;
      return pending.task.then(() => {
        if (navigationScope === this.navigationScope() && (!query || query === (this.mergeRequestFilter ?? 'all'))) {
          return this.loadWorkspaceSection(section, forceNetwork, mode, reason);
        }
      });
    }
    if (this.activeMode === 'developer' && filterSection) {
      (this.requestedWorkspaceSections ??= new Set()).add(section);
    }
    const task = this.loadWorkspaceSectionNow(section, forceNetwork, mode, reason);
    const read = { scope, navigationScope, query, mode, force: forceNetwork, controller: this.workspaceSectionAborts.get(section),
      task: task.finally(() => { if (this.workspaceSectionReads.get(section) === read) this.workspaceSectionReads.delete(section); }) };
    this.workspaceSectionReads.set(section, read);
    return read.task;
  }

  private async loadWorkspaceSectionNow(section: 'projects' | 'issues' | 'mergeRequests' | 'milestones' | 'boards', forceNetwork = false, mode?: 'next' | 'all' | 'history' | 'current', reason = forceNetwork ? 'manual' : mode ?? 'entry'): Promise<void> {
    if (this.disposed || this.panel?.visible === false && !this.navigationReadCount) return;
    const group = this.session.selectedGroup;
    const connectedScope = this.connectedScopeKey();
    if (!group || !connectedScope || !this.session.baseUrl || !this.currentUser) return;
    const navigationScope = this.navigationScope();
    if (section === 'issues' && !this.groupProjectScopeReady()) return;
    const previous = this.workspaceSections[section];
    if (!forceNetwork && (previous?.refreshing || previous?.status === 'loading') && !this.workspaceSectionAborts.get(section)?.signal.aborted) return;
    const key = section === 'projects' ? `group/${group.id}/projects` : groupWorkspaceReadKey(group.id, section) +
      (section === 'mergeRequests' ? `/query/${this.mergeRequestFilter ?? 'all'}-${this.currentUser.id}` : '');
    const expired = previous?.updatedAt !== undefined && Date.now() - previous.updatedAt >= gitLabReadLifetimeMs(key);
    this.workspaceSectionPages ??= new Map();
    let progress = this.workspaceSectionPages.get(section);
    const projectRevision = section === 'projects' ? this.session.getGroupProjectsRevision?.(group.id) : undefined;
    const revisionChanged = progress?.projectRevision !== undefined && progress.projectRevision !== projectRevision;
    if (!forceNetwork && !mode && previous?.status === 'ready' && !previous.error && !expired && !revisionChanged) {
      this.workspaceSections[section] = { ...previous, dataSource: 'cache', transportStage: undefined, retryAt: undefined };
      this.session.log?.record({ feature: 'api-cache', action: 'read', result: 'success', cacheResult: 'hit', network: false,
        requestReason: reason, pageIdentity: `cursor:${createHash('sha256').update(key).digest('hex').slice(0, 16)}`, groupId: group.id });
      return;
    }
    const reset = forceNetwork || revisionChanged || mode === 'history' || mode === 'current' || !previous || !progress || progress.scope !== connectedScope || !mode && expired;
    if (reset) {
      progress = { scope: connectedScope, complete: false, includeClosed: mode === 'history' || mode !== 'current' && progress?.includeClosed === true, seen: new Set() };
      this.workspaceSectionPages.set(section, progress);
    }
    if (!progress || progress.complete && mode) return;
    const generation = (this.workspaceSectionGenerations.get(section) ?? 0) + 1;
    this.workspaceSectionGenerations.set(section, generation);
    this.setWorkspaceSectionState(section, 'loading');
    this.workspaceSectionAborts.get(section)?.abort();
    const controller = new AbortController();
    this.workspaceSectionAborts.set(section, controller);
    const current = () => !controller.signal.aborted && !this.disposed && generation === this.workspaceSectionGenerations.get(section) &&
      connectedScope === this.connectedScopeKey() && navigationScope === this.navigationScope();
    const started = Date.now(); let requests = 0, bytes = 0;
    const provenance: ReadObservation = reset ? {} : { dataSource: previous?.dataSource, fetchedAt: previous?.fetchedAt, expiresAt: previous?.expiresAt };
    const budget = new GitLabRequestBudget({ requests: 20, bytes: 16 * 1024 * 1024, timeoutMs: 30_000 });
    type Item = GitLabProject | GitLabIssue | GitLabMergeRequest | GitLabMilestone | GitLabIssueBoard;
    const rows = (): Item[] => section === 'projects' ? this.projects : section === 'issues' ? this.issues : section === 'mergeRequests' ? this.mergeRequests : section === 'milestones' ? this.groupMilestones : this.groupIssueBoards;
    try {
      do {
        const cursor = progress.cursor;
        const pageKey = `${key}/pages/${progress.includeClosed ? 'all' : 'opened'}/${cursor ? createHash('sha256').update(cursor).digest('hex') : 'first'}`;
        const pendingPage = this.session.cachedRead<GitLabPage<Item> | Item[]>(pageKey, (client) => {
          client = client.withRequestBudget?.(budget) ?? client;
          // Legacy adapters remain supported for installed integrations. Production
          // uses a single page and never downloads a complete collection on entry.
          if (section === 'projects') return client.listGroupProjectsPage?.(group.id, cursor) ?? client.listGroupProjects(group.id);
          if (section === 'issues') return client.listAssignedGroupIssuesPage?.(group.id, cursor, progress!.includeClosed ? 'all' : 'opened') ?? client.listAssignedGroupIssues(group.id);
          if (section === 'mergeRequests') return client.listGroupMergeRequestsPage?.(group.id, cursor, { filter: this.mergeRequestFilter ?? 'all', userId: this.currentUser!.id }) ?? client.listGroupMergeRequests(group.id);
          if (section === 'milestones') return client.listGroupMilestonesPage?.(group.id, cursor) ?? client.listGroupMilestones(group.id);
          return client.listGroupIssueBoardsPage?.(group.id, cursor) ?? client.listGroupIssueBoards(group.id);
        }, { force: forceNetwork, signal: controller.signal, reason, onState: event => {
          if (!current()) return;
          if (event.dataSource) provenance.dataSource = provenance.dataSource && provenance.dataSource !== event.dataSource ? 'mixed' : event.dataSource;
          if (event.fetchedAt !== undefined) provenance.fetchedAt = Math.min(provenance.fetchedAt ?? event.fetchedAt, event.fetchedAt);
          if (event.expiresAt !== undefined) provenance.expiresAt = Math.min(provenance.expiresAt ?? event.expiresAt, event.expiresAt);
          if (event.transportStage && (this.workspaceSections[section]?.transportStage !== event.transportStage || this.workspaceSections[section]?.retryAt !== event.retryAt)) {
            this.workspaceSections[section] = { ...this.workspaceSections[section]!, transportStage: event.transportStage, retryAt: event.retryAt };
            this.sendSnapshot();
          }
        } });
        // The shared page store advances synchronously when a new first-page
        // snapshot starts. Never append its continuations to older UI rows.
        const pageRevision = section === 'projects' ? this.session.getGroupProjectsRevision?.(group.id) : undefined;
        const value = await pendingPage;
        if (!current()) return;
        if (section === 'projects' && pageRevision !== this.session.getGroupProjectsRevision?.(group.id)) {
          this.workspaceSectionPages.delete(section);
          this.workspaceSections.projects = { status: 'idle', complete: false, loadedCount: this.projects.length,
            pausedReason: '專案清單已更新，請重新載入。' };
          return;
        }
        const page: GitLabPage<Item> = Array.isArray(value) ? { items: value, complete: true, updatedAt: new Date().toISOString() } : value;
        if (!page || !Array.isArray(page.items) || typeof page.complete !== 'boolean' || !page.complete && !page.nextCursor) throw new Error('GitLab 回傳不完整的分頁狀態，已保留先前資料。');
        if (page.nextCursor && (progress.seen.has(page.nextCursor) || page.nextCursor === cursor)) throw new Error('GitLab 回傳重複的下一頁，已停止載入。');
        requests++; bytes += Buffer.byteLength(JSON.stringify(page.items), 'utf8');
        const merged = new Map<string, Item>();
        for (const item of requests === 1 && reset ? [] : rows()) merged.set('project_id' in item && 'iid' in item ? `${item.project_id}:${item.iid}` : String(item.id), item);
        for (const item of page.items) merged.set('project_id' in item && 'iid' in item ? `${item.project_id}:${item.iid}` : String(item.id), item);
        const items = [...merged.values()];
        if (section === 'projects') {
          this.projects = items as GitLabProject[];
          if (page.complete) {
            const ids = new Set(this.projects.map(project => project.id));
            this.issues = this.issues.filter(issue => ids.has(issue.project_id));
            if (this.selectedProjectId !== undefined && !ids.has(this.selectedProjectId)) this.selectedProjectId = undefined;
          }
        } else if (section === 'issues') {
          if (reset && requests === 1) {
            this.issueGraphAbort?.abort(); this.issueGraphGeneration++;
            this.issueGraphRead = undefined; this.issueGraph = undefined;
            this.snapshotGraphScope = undefined; this.issueGraphVersion++;
          }
          const ids = new Set(this.projects.map(project => project.id));
          this.issues = this.workspaceSections.projects?.complete === false ? items as GitLabIssue[] : (items as GitLabIssue[]).filter(issue => ids.has(issue.project_id));
          this.issueGraphStale = true;
        } else if (section === 'mergeRequests') this.mergeRequests = items as GitLabMergeRequest[];
        else if (section === 'milestones') { this.groupMilestones = items as GitLabMilestone[]; this.groupMilestonesError = undefined; }
        else { this.groupIssueBoards = items as GitLabIssueBoard[]; this.groupIssueBoardsError = undefined; }
        progress.cursor = page.nextCursor; progress.complete = page.complete;
        if (section === 'projects') progress.projectRevision = pageRevision;
        if (cursor) progress.seen.add(cursor);
        this.workspaceSections[section] = { status: 'ready', ...provenance, updatedAt: provenance.fetchedAt ?? (Date.parse(page.updatedAt) || Date.now()), complete: page.complete, loadedCount: rows().length,
          includeClosed: section === 'issues' ? progress.includeClosed : undefined, refreshing: mode === 'all' && !page.complete };
        this.sendSnapshot();
        if (page.complete || mode !== 'all') break;
      } while (current() && requests < 20 && bytes < 16 * 1024 * 1024 && Date.now() - started < 30_000);
      const state = this.workspaceSections[section];
      if (state) this.workspaceSections[section] = { ...state, refreshing: false, ...(!progress.complete && mode === 'all' ? { pausedReason: '本批已達載入預算，已保留位置；可繼續完整載入。' } : {}) };
      if (section === 'issues' && this.issueGraphVisible && !this.refreshTask && current()) await this.loadIssueGraph(connectedScope, reset);
    } catch (error) {
      if (!current()) return;
      if (error instanceof GitLabBudgetExceededError) {
        this.workspaceSections[section] = { ...this.workspaceSections[section], status: 'ready', complete: false, loadedCount: rows().length, refreshing: false, error: undefined, pausedReason: error.message };
        return;
      }
      const message = readableError(error);
      const state = this.workspaceSections[section], transport = readFailureTransport(state, error);
      if (section === 'milestones') { this.groupMilestonesError = message; }
      if (section === 'boards') { this.groupIssueBoardsError = message; }
      if (state?.status === 'ready') this.workspaceSections[section] = { ...state, ...transport, error: message, pausedReason: '已保留已載入資料與下一頁位置，可重試繼續。', refreshing: false };
      else this.workspaceSections[section] = { ...state, ...transport, status: 'error', error: message, refreshing: false };
      this.noteOutcome({ status: 'failed', error: message });
    } finally {
      budget.dispose();
      if (this.workspaceSectionAborts.get(section) === controller) {
        this.workspaceSectionAborts.delete(section);
        if (controller.signal.aborted) {
          const state = this.workspaceSections[section];
          this.workspaceSections[section] = { ...state, status: rows().length ? 'ready' : 'idle', refreshing: false, complete: progress.complete, loadedCount: rows().length, pausedReason: '已取消，已取得的資料與下一頁位置保留。' };
        }
        this.sendSnapshot();
      }
    }
  }

  private isRemotePage(): boolean {
    return this.activeMode === 'dashboard' ? !!this.session.baseUrl : this.activeMode === 'developer' || this.activeMode === 'reviewer' ||
      this.activeMode === 'clone' && this.projectSource !== 'local' && !!this.session.baseUrl && !!this.session.selectedGroup;
  }

  private changeMergeRequestFilter(filter: 'all' | 'reviewer' | 'assigned'): void {
    if (filter === (this.mergeRequestFilter ?? 'all')) return;
    this.workspaceSectionAborts.get('mergeRequests')?.abort();
    this.mergeRequestFilter = filter;
    this.workspaceSectionPages.delete('mergeRequests');
    this.workspaceSections.mergeRequests = { status: 'idle' };
    this.mergeRequests = [];
  }

  private refresh(options: WorkspaceRefreshOptions = {}): Promise<void> {
    if (this.panel?.visible === false && !options.forceNetwork) return Promise.resolve();
    const scope = JSON.stringify([this.activeMode, this.projectSource, this.developerView, this.mergeRequestFilter ?? 'all',
      this.isRemotePage() ? this.connectedScopeKey() : this.getLocalOperationScope(), this.session.connectionEpoch]);
    // ready, reveal and navigation can describe the same entry while it is loading.
    if (this.refreshTask && this.refreshScopeKey === scope && !this.refreshAbort?.signal.aborted) {
      // A manual refresh arriving during a cache-backed entry must still force
      // its own revalidation; concurrent manual requests then join that pass.
      if (options.forceNetwork && !this.refreshForceNetwork) return this.refreshTask.then(() => this.refresh(options));
      return this.refreshTask;
    }
    this.refreshAbort?.abort();
    const abort = new AbortController();
    this.refreshAbort = abort;
    this.refreshScopeKey = scope;
    this.refreshForceNetwork = options.forceNetwork === true;
    const generation = ++this.requestGeneration;
    const task = this.refreshWorkspace(generation, abort.signal, options);
    this.refreshTask = task;
    return task.finally(() => {
      if (this.refreshTask === task) { this.refreshTask = undefined; this.refreshScopeKey = undefined; }
    });
  }

  private async refreshWorkspace(
    generation: number,
    signal: AbortSignal,
    options: WorkspaceRefreshOptions
  ): Promise<void> {
    const mode = this.activeMode, source = this.projectSource;
    if (options.forceRepositories) this.projectEnvironmentSnapshots?.clear();
    const current = () => !signal.aborted && !this.disposed && generation === this.requestGeneration &&
      mode === this.activeMode && (mode !== 'clone' || source === this.projectSource);
    const busyOwner = `refresh:${generation}`;
    const dashboard = mode === 'dashboard';
    if (dashboard) {
      this.dashboardSections = { local: { status: 'loading' }, gitlab: this.session.baseUrl ? { status: 'loading' } : { status: 'idle' } };
      this.sendSnapshot();
      void this.refreshDashboardLocal(generation, signal, current, options.forceRepositories);
    } else {
      this.busy = true;
      this.setBusyOwner(busyOwner, '正在更新目前頁面');
    }
    this.pendingWorkspaceRefresh = false;
    try {
      if (!this.isRemotePage()) {
        if (getWorkspaceCapabilities(vscode.workspace?.workspaceFolders).isVirtualWorkspace) return;
        if (mode === 'sa') {
          await this.refreshWorkflowKit(true, signal);
          if (current()) await this.refreshInventory(options.forceRepositories);
        } else if (mode === 'bmad') {
          await this.refreshBmadWorkflow(true);
        } else if (mode === 'git') {
          await this.gitRepositories?.refresh();
          if (current()) {
            await this.sendGitRepositories();
            if (options.refreshGitSnapshot && this.selectedGitRepositoryId) {
              const snapshot = await this.gitRepositories?.handleAction(this.selectedGitRepositoryId, { type: 'refresh' });
              if (current() && snapshot) this.post({ type: 'gitSnapshot', snapshot });
            }
          }
        } else if (mode === 'clone') {
          const context = await this.resolveProjectContext();
          if (!current()) return;
          this.projectContext = context;
          this.groupRoot = context.root; this.cloneRoot = context.root;
          this.workspaceRootError = context.error;
          await this.refreshInventory(options.forceRepositories);
        }
        return;
      }
      if (!this.session.baseUrl) {
        this.clearRemoteGroupData(); this.currentUser = undefined; this.groups = [];
        if (dashboard) this.dashboardSections = { ...this.dashboardSections, gitlab: { status: 'idle' } };
        return;
      }
      if (!this.currentUser) {
        const user = await this.session.cachedRead('current-user', client => client.getCurrentUser(), { signal, reason: options.reason ?? 'entry' });
        if (!current()) return;
        this.currentUser = user;
        await this.session.updateCurrentUser(user);
        await this.timer.setScope(this.session.baseUrl, user.id);
        this.syncTimerPolling();
      }
      this.navigationBootstrapFailure = undefined;
      if (!this.groups.length) {
        const groups = await this.session.cachedRead('groups', client => client.listGroups(), { signal, reason: options.reason ?? 'entry' });
        if (!current()) return;
        this.groups = groups;
      }
      void this.session.ensureMetadataChecked().then(() => { if (current()) this.sendSnapshot(); }).catch(() => undefined);
      const group = this.session.selectedGroup;
      if (!group) {
        this.clearRemoteGroupData();
        if (dashboard) { this.dashboardSections = { ...this.dashboardSections, gitlab: { status: 'idle' } }; this.sendSnapshot(); }
        return;
      }
      if (!this.groups.some(item => item.id === group.id)) {
        this.navigationGroupGeneration = (this.navigationGroupGeneration ?? 0) + 1;
        await this.session.setSelectedGroup(undefined);
        this.clearRemoteGroupData();
        if (dashboard) { this.dashboardSections = { ...this.dashboardSections, gitlab: { status: 'idle' } }; this.sendSnapshot(); }
        this.post({ type: 'message', message: '上次選取的 Group 已無法存取，請重新選擇。' });
        return;
      }
      const scope = `${this.session.baseUrl}|${this.currentUser!.id}|${group.id}` as LoadedWorkspaceIdentity;
      if (scope !== this.loadedScopeKey) {
        this.clearRemoteGroupData();
        this.loadedScopeKey = scope;
        this.projectLocalRepositoryStates = {}; this.projectRepositoriesKey = undefined;
        this.localRepositoryStates = {}; this.localRepositoriesKey = undefined;
      }
      // Projects validate the remote scope; they do not inspect the local disk.
      await this.loadWorkspaceSection('projects', options.forceNetwork === true, undefined, options.reason ?? 'entry');
      if (!current()) return;
      if (mode === 'clone' && !getWorkspaceCapabilities(vscode.workspace?.workspaceFolders).isVirtualWorkspace) {
        await this.refreshProjectRoot(true, signal);
      } else if (dashboard) {
        await Promise.all((['issues', 'mergeRequests'] as const).map(section =>
          this.loadWorkspaceSection(section, options.forceNetwork === true, undefined, options.reason ?? 'entry')));
        if (!current()) return;
        this.updateDashboardGitLabStatus();
      } else {
        await this.loadActiveModeSections(mode, options.forceNetwork === true, options.reason ?? 'entry');
        if (!current()) return;
        if (mode === 'developer') {
          if (this.developerView === 'graph') {
            const connectedScope = this.connectedScopeKey();
            if (connectedScope) { this.issueGraphVisible = true; await this.loadIssueGraph(connectedScope, options.forceNetwork === true); }
          } else if (this.selectedIssueBoardId !== undefined && this.groupIssueBoards.some(board => board.id === this.selectedIssueBoardId)) {
            await this.loadIssueBoardContent(group.full_path, this.selectedIssueBoardId, ++this.issueBoardGeneration, this.connectedScopeKey(), options.forceNetwork === true);
          }
        } else if (mode === 'reviewer' && options.forceNetwork && this.selectedMergeRequest) {
          const { project_id: projectId, iid } = this.selectedMergeRequest.request;
          if (Number.isSafeInteger(projectId) && Number.isSafeInteger(iid)) await this.refreshMergeRequestData(projectId, iid, 'used');
        } else if (mode === 'reviewer' && this.selectedMergeRequest) {
          const { project_id: projectId, iid } = this.selectedMergeRequest.request;
          await this.loadMergeRequest(projectId, iid);
        }
      }
    } catch (error) {
      if (current()) {
        const group = this.session.selectedGroup;
        if (group && this.session.baseUrl) this.noteNavigationBootstrapFailure(`${this.session.connectionEpoch}:${this.session.baseUrl}:${group.id}`, readableError(error));
        if (dashboard) {
          this.dashboardSections = { ...this.dashboardSections, gitlab: { status: 'error', error: readableError(error) } };
          this.sendSnapshot();
        } else throw error;
      }
    } finally {
      if (!dashboard) this.setBusyOwner(busyOwner);
      if (generation === this.requestGeneration) { this.busy = false; this.sendSnapshot(); }
    }
  }

  private async refreshDashboardLocal(generation: number, signal: AbortSignal, current: () => boolean, forceInventory = false): Promise<void> {
    if (getWorkspaceCapabilities(vscode.workspace?.workspaceFolders).isVirtualWorkspace) {
      this.dashboardSections = { ...this.dashboardSections, local: { status: 'idle' } };
      this.sendSnapshot(); return;
    }
    try {
      const context = await this.resolveProjectContext();
      if (!current() || signal.aborted || generation !== this.requestGeneration) return;
      this.projectContext = context;
      this.groupRoot = context.root;
      this.cloneRoot = context.root;
      this.workspaceRootError = context.error;
      // Repo inventory is the dashboard's core content. A missing Python runtime or a
      // slow WorkflowKit status helper must never hold this section in a loading state.
      if (context.root) {
        const status = this.refreshWorkflowKitInstallState(false, signal);
        const installGeneration = this.workflowKitInstallRefreshGeneration;
        void status.catch(error => {
          if (current() && !signal.aborted && generation === this.requestGeneration &&
              installGeneration === this.workflowKitInstallRefreshGeneration) {
            this.workflowKit.setStatusError(readableError(error), context.revision);
          }
        });
      } else this.workflowKit.setContext({ revision: context.revision, manual: context.manual, error: context.error });
      await this.refreshInventory(forceInventory);
      if (!current() || signal.aborted || generation !== this.requestGeneration) return;
      this.dashboardSections = { ...this.dashboardSections, local: { status: 'ready' } };
    } catch (error) {
      if (!current() || signal.aborted || generation !== this.requestGeneration) return;
      this.dashboardSections = { ...this.dashboardSections, local: { status: 'error', error: readableError(error) } };
    }
    this.sendSnapshot();
  }

  private updateDashboardGitLabStatus(): void {
    if (this.activeMode !== 'dashboard') return;
    if (!this.session.baseUrl || !this.session.selectedGroup || !this.connectedScopeKey()) {
      this.dashboardSections = { ...this.dashboardSections, gitlab: { status: 'idle' } };
      return;
    }
    const states = (['projects', 'issues', 'mergeRequests'] as const).map(section => this.workspaceSections[section]);
    const failure = states.find(state => state?.status === 'error' || state?.error);
    if (failure) this.dashboardSections = { ...this.dashboardSections, gitlab: { status: 'error', error: failure.error } };
    else if (states.every(state => state?.status === 'ready')) this.dashboardSections = { ...this.dashboardSections, gitlab: { status: 'ready' } };
    else this.dashboardSections = { ...this.dashboardSections, gitlab: { status: 'loading' } };
  }

  private groupProjectScopeReady(): boolean {
    return !!this.session.baseUrl && !!this.currentUser && !!this.session.selectedGroup &&
      this.loadedScopeKey === `${this.session.baseUrl}|${this.currentUser.id}|${this.session.selectedGroup.id}` &&
      this.workspaceSections?.projects?.status === 'ready';
  }

  private projectFolders(): ProjectFolder[] {
    return (vscode.workspace.workspaceFolders ?? []).filter(folder => folder.uri.scheme === 'file')
      .map(folder => ({ uri: folder.uri.toString(), name: folder.name ?? path.basename(folder.uri.fsPath), path: folder.uri.fsPath }));
  }

  private projectContextSignature(): string {
    const folders = this.projectFolders();
    const folder = selectedProjectFolder(folders, this.context.workspaceState.get<string>(PROJECT_FOLDER_KEY));
    const resource = vscode.workspace.workspaceFolders?.find(item => item.uri.toString() === folder?.uri)?.uri;
    const configured = folder ? vscode.workspace.getConfiguration('gitlabWorkspace', resource).get<string>(PROJECT_ROOT_SETTING, '') : '';
    return JSON.stringify([folders, folder?.uri, configured]);
  }

  private async resolveProjectContext(): Promise<ProjectRootContext> {
    const folders = this.projectFolders();
    const selected = this.context.workspaceState.get<string>(PROJECT_FOLDER_KEY);
    const folder = selectedProjectFolder(folders, selected);
    const resource = vscode.workspace.workspaceFolders?.find(item => item.uri.toString() === folder?.uri)?.uri;
    const configured = folder ? vscode.workspace.getConfiguration('gitlabWorkspace', resource).get<string>(PROJECT_ROOT_SETTING, '') : '';
    return resolveProjectRootContext(folders, selected, typeof configured === 'string' ? configured : '');
  }

  private async inspectEnvironment(projects: readonly GitLabProject[] = [], signal?: AbortSignal): Promise<GroupWorkspaceMatch> {
    const context = await this.resolveProjectContext();
    if (!context.root || context.error) return { status: 'unverified', reason: context.error, repositories: [] };
    return this.inspectEnvironmentSnapshot(context.root, projects, signal);
  }

  private inspectEnvironmentSnapshot(root: string, projects: readonly GitLabProject[], signal?: AbortSignal): Promise<GroupWorkspaceMatch> {
    this.projectEnvironmentSnapshots ??= new ProjectEnvironmentSnapshotCache();
    return this.projectEnvironmentSnapshots.inspect(root, projects, projectRemoteMatches, {
      scopeKey: JSON.stringify([this.session.baseUrl, this.session.activeAccountId, this.session.connectionEpoch, this.projectContextSignature()]),
      signal
    });
  }

  private invalidateProjectRoot(): void {
    this.cloneRootGeneration = (this.cloneRootGeneration ?? 0) + 1;
    this.projectRepositoryScanGeneration = (this.projectRepositoryScanGeneration ?? 0) + 1;
    this.cloneRoot = undefined;
    this.projectLocalRepositoryStates = {}; this.projectRepositoriesKey = undefined;
  }

  private async resolveProjectRoot(): Promise<WorkspaceRootResolution & { manual: boolean; revision: string }> {
    const context = await this.resolveProjectContext();
    return { root: context.root, error: context.error, manual: context.manual, revision: context.revision };
  }

  private async refreshProjectRoot(forceRepositories = false, signal?: AbortSignal): Promise<void> {
    const generation = this.cloneRootGeneration = (this.cloneRootGeneration ?? 0) + 1;
    const signature = this.projectContextSignature();
    const scope = this.connectedScopeKey();
    const projects = this.projects;
    const context = await this.resolveProjectContext();
    if (signal?.aborted || this.disposed || generation !== this.cloneRootGeneration || signature !== this.projectContextSignature()) return;
    this.projectContext = context;
    this.syncBmadVisibility();
    this.cloneRoot = context.root;
    const repositoryKey = scope && this.repositoryStateKey(scope, context.root, projects);
    if (scope && context.root && repositoryKey && (forceRepositories || this.projectRepositoriesKey !== repositoryKey)) {
      await this.refreshLocalRepositoryStates(context.root, projects, scope, repositoryKey, true, signal);
    } else if (!context.root || !scope) {
      this.projectLocalRepositoryStates = {}; this.projectRepositoriesKey = undefined;
    }
    this.sendSnapshot();
  }

  private assertProjectContextMutable(): void {
    if (this.busy && !this.refreshTask || this.writesInFlight || this.gitRepositories?.hasActiveOperations || this.session.hasActiveWrites ||
        this.repositoryOperationInProgress || this.cloneRootSelecting || this.projectRootSelecting || this.accountTransitionBusy ||
        this.workflowKit?.snapshot.installing) {
      throw new Error('請等候目前專案操作完成後再變更根目錄。');
    }
  }

  private async selectProjectFolder(folderUri: string): Promise<void> {
    this.assertProjectContextMutable();
    if (!this.projectFolders().some(folder => folder.uri === folderUri)) throw new Error('請選擇目前 VS Code 開啟的專案資料夾。');
    this.projectRootSelecting = true; this.sendSnapshot();
    try {
      await this.context.workspaceState.update(PROJECT_FOLDER_KEY, folderUri);
      this.onWorkspaceFoldersChanged();
      await this.refresh({ reason: 'entry' });
    } finally { this.projectRootSelecting = false; this.sendSnapshot(); }
  }

  private async selectProjectRoot(reset = false): Promise<void> {
    this.assertProjectContextMutable();
    this.projectRootSelecting = true; this.sendSnapshot();
    try {
      const signature = this.projectContextSignature();
      const context = await this.resolveProjectContext();
      const folder = vscode.workspace.workspaceFolders?.find(item => item.uri.toString() === context.selectedFolderUri);
      if (!folder) throw new Error(context.error ?? '請先選擇 VS Code 專案資料夾。');
      let root: string | undefined;
      if (!reset) {
        const selection = await vscode.window.showOpenDialog({ title: '選擇共用專案根目錄',
          canSelectFiles: false, canSelectFolders: true, canSelectMany: false, openLabel: '選擇資料夾',
          defaultUri: vscode.Uri.file(context.root ?? folder.uri.fsPath) });
        if (!selection?.[0]) { this.noteOutcome({ status: 'cancelled', effect: 'none' }); return; }
        if (selection[0].scheme !== 'file') throw new Error('請選擇本機資料夾。');
        const checked = await resolveProjectRootContext(context.folders, context.selectedFolderUri, selection[0].fsPath);
        if (!checked.root || checked.error) throw new Error(checked.error ?? '請選擇有效的專案根目錄。');
        root = checked.root;
      }
      if (signature !== this.projectContextSignature()) throw new Error('專案資料夾或設定已變更，請重新選擇。');
      const target = vscode.workspace.workspaceFile || (vscode.workspace.workspaceFolders?.length ?? 0) > 1
        ? vscode.ConfigurationTarget.WorkspaceFolder : vscode.ConfigurationTarget.Workspace;
      await vscode.workspace.getConfiguration('gitlabWorkspace', folder.uri).update(PROJECT_ROOT_SETTING, root ?? '', target);
      this.projectContext = undefined;
      if (this.activeMode === 'sa') await this.refreshWorkflowKit();
      else if (this.activeMode === 'bmad') await this.refreshBmadWorkflow(true);
      else await this.refreshProjectRoot(this.activeMode === 'clone' && this.projectSource !== 'local');
    } finally { this.projectRootSelecting = false; this.sendSnapshot(); }
  }

  private async watchRepositoryRemotes(signal?: AbortSignal): Promise<void> {
    if (signal?.aborted || !vscode.workspace.createFileSystemWatcher) return;
    const generation = this.skillsEnvironmentGeneration;
    const roots = this.workspaceMatch.repositories.map(repo => repo.path);
    const folders = (vscode.workspace.workspaceFolders ?? []).filter(folder => folder.uri.scheme === 'file').map(folder => folder.uri.fsPath);
    const projectRoot = this.projectContext?.root;
    if (projectRoot && !folders.some(folder => sameLocalPath(folder, projectRoot))) folders.push(projectRoot);
    const signature = JSON.stringify([roots, folders]);
    if (signature === this.remoteWatchSignature) return;
    const patterns = await Promise.all(roots.map(async root => {
      try {
        const result = await execFileAsync('git', ['-C', root, 'rev-parse', '--path-format=absolute', '--git-path', 'config'], { windowsHide: true, timeout: 5000, signal });
        const config = result.stdout.trim();
        return new vscode.RelativePattern(path.dirname(config), `${path.basename(config)}{,.worktree}`);
      } catch { return new vscode.RelativePattern(root, '.git/config'); }
    }));
    patterns.push(...folders.map(root => new vscode.RelativePattern(root, '{.git,*/.git,*/.git/config}')));
    if (signal?.aborted || this.disposed || generation !== this.skillsEnvironmentGeneration) return;
    this.remoteWatchers.forEach(watcher => watcher.dispose());
    this.remoteWatchSignature = signature;
    this.remoteWatchers = patterns.map(pattern => {
      const watcher = vscode.workspace.createFileSystemWatcher(pattern);
      const refresh = () => this.scheduleSkillsEnvironmentRefresh();
      watcher.onDidChange(refresh); watcher.onDidCreate(refresh); watcher.onDidDelete(refresh);
      return watcher;
    });
  }

  private scheduleSkillsEnvironmentRefresh(): void {
    if (this.disposed) return;
    this.projectEnvironmentSnapshots?.clear();
    this.skillBranchReads?.clear();
    // Keep the displayed environment until the next explicit entry/refresh.
    this.sendSnapshot();
  }

  private async invalidateReviewAuthObservations(): Promise<void> {
    const skills = this.getSkillsContext();
    const roots = [skills.reviewRuntimeRoot, skills.releaseReviewRuntimeRoot].filter((root): root is string => !!root);
    await invalidateReviewAuth(roots);
  }

  private getSkillsContext(): SkillsContext {
    const current = this.workspaceMatch ?? { status: 'unverified' as const, repositories: [] };
    const workspaceFile = vscode.workspace.workspaceFile?.scheme === 'file' ? vscode.workspace.workspaceFile.fsPath : undefined;
    const openedFolders = (vscode.workspace.workspaceFolders ?? []).filter(folder => folder.uri.scheme === 'file').map(folder => folder.uri.fsPath);
    const folders = this.reviewerWorkspaceFolders?.signature === JSON.stringify(openedFolders)
      ? this.reviewerWorkspaceFolders.folders : openedFolders;
    const reviewRoot = vscode.workspace.getConfiguration?.('gitlabWorkspace').get<string>('reviewRuntimePath', '').trim()
      || process.env.MERGE_REVIEW_RUNTIME_DIR || undefined;
    // Inventory canonicalization must not move a runtime merely by changing C: to c:.
    const reviewWorkspace = workspaceFile ? path.dirname(workspaceFile) : openedFolders.length === 1 ? openedFolders[0] : undefined;
    const reviewRuntimeRoot = reviewRoot ? path.resolve(reviewRoot)
      : reviewWorkspace ? defaultReviewRuntime(reviewWorkspace, 'merge-reviewer') : undefined;
    const releaseReviewRuntimeRoot = process.env.RELEASE_REVIEW_RUNTIME_DIR ? path.resolve(process.env.RELEASE_REVIEW_RUNTIME_DIR)
      : reviewRoot ? path.join(path.resolve(reviewRoot), 'release-reviewer')
        : reviewWorkspace ? defaultReviewRuntime(reviewWorkspace, 'release-reviewer') : undefined;
    const reviewAuthScope = reviewerAuthScope(this.reviewAuthHostNonce ??= randomUUID(), this.session.baseUrl,
      this.session.activeAccountId, this.currentUser?.id, this.session.connectionEpoch);
    const kit = this.workflowKit?.snapshot ?? {
      context: undefined, state: { status: 'missing' as const },
      installTarget: { manual: false, state: { status: 'missing' as const } },
      releases: [], source: 'github' as const, checkingRelease: false, installing: false
    };
    const signature = JSON.stringify([this.projectContextSignature(), workspaceFile, kit.context?.root, reviewRuntimeRoot, releaseReviewRuntimeRoot, reviewAuthScope,
      folders, this.reviewerNativeRepositories ?? []]);
    const cached = this.skillsContextCache;
    if (cached?.signature === signature && cached.context === this.projectContext && cached.match === current &&
      cached.installed === kit.state && cached.projects === this.projects) return cached.value;
    const projectById = new Map(this.projects.map(project => [project.id, project]));
    const match = { ...current, root: this.projectContext?.root ?? current.root, repositories: current.repositories.map(repo => ({ ...repo,
      defaultBranch: repo.projectId === undefined ? undefined : projectById.get(repo.projectId)?.default_branch?.trim() || undefined })) };
    const nativeRepositories = (this.reviewerNativeRepositories ?? []).map(repo => {
      const associated = this.projects.filter(project => (repo.remotes ?? []).some(remote => projectRemoteMatches(remote, project)));
      return { name: repo.name, path: repo.path,
        defaultBranch: associated.length === 1 ? associated[0].default_branch?.trim() || undefined : undefined };
    });
    const reviewerRepositories = collectReviewerRepositories(nativeRepositories, current.status === 'matched' ? match.repositories : [], folders);
    const installed = match.root && kit.context?.root && sameLocalPath(match.root, kit.context.root)
      ? kit.state : { status: 'missing' as const };
    const localRepositories = current.repositories.map(({ name, path: repoPath, remoteFingerprint }) => ({ name, path: repoPath, remoteFingerprint }));
    const revision = createHash('sha256').update(JSON.stringify([this.projectContextSignature(), this.projectContext?.revision,
      current.status, current.profile, localRepositories, installed, workspaceFile,
      reviewerRepositories.map(({ name, path: repoPath }) => ({ name, path: repoPath })), reviewRuntimeRoot, releaseReviewRuntimeRoot])).digest('hex');
    const value = { ...resolveSkillsContext({ match, installed, revision }),
      reviewerRepositories, workspaceFile, workspaceRoot: reviewWorkspace,
      workspaceRootAmbiguous: openedFolders.length > 1 && !workspaceFile,
      reviewRuntimeRoot, releaseReviewRuntimeRoot, reviewAuthScope };
    this.skillsContextCache = { signature, context: this.projectContext, match: current, installed: kit.state, projects: this.projects, value };
    return value;
  }

  private operationScope(): string {
    return `${this.connectedScopeKey() ?? 'offline'}:${this.projectContext?.revision ?? this.groupRoot ?? 'none'}:${this.session.connectionEpoch ?? 0}`;
  }

  private operationPhase(action: string, phase: string): void {
    const requestId = this.operationContext.getStore();
    if (requestId) { this.operations.update(requestId, { phase }); return; }
    for (const operation of this.operations.list(this.operationScope())) {
      if (operation.action === action && operation.status === 'running') this.operations.update(operation.requestId, { phase });
    }
  }

  async initializeStorageCleanup(): Promise<void> {
    await this.workflowKit.initializeCleanup();
  }

  async shutdownCliTerminals(): Promise<void> {
    this.cliShuttingDown = true;
    const closing = [...this.cliTerminals.values()].map(state => state.close());
    await Promise.allSettled([...closing, ...this.cliSettlements]);
  }

  private async acquireCodexLease(directory: string, action: string): Promise<CodexWorkspaceLease> {
    try { return await CodexWorkspaceLease.acquire(directory, { timeoutMs: 100, log: this.session?.log }); }
    catch (error) { throw reportWorkflowLeaseError(error, action, 'admission', this.session?.log); }
  }

  private async releaseCodexLeases(leases: Iterable<CodexLeaseHandle>, action: string): Promise<boolean> {
    const results = await Promise.allSettled([...leases].reverse().map(lease => lease.release()));
    let failed = false;
    for (const result of results) {
      if (result.status === 'fulfilled') continue;
      failed = true;
      reportWorkflowLeaseError(result.reason, action, 'cleanup', this.session?.log);
    }
    if (failed) this.post({ type: 'message', message: '工作區執行鎖清理待重試，請查看 Log。' });
    return !failed;
  }

  private getCodexTerminal(): CodexTerminal {
    return this.codexTerminal ??= new CodexTerminal(vscode, this.context.globalStorageUri.fsPath);
  }

  private codexExecutableSetting(): string {
    return vscode.workspace.getConfiguration('gitlabWorkspace').inspect<string>('codex.executablePath')?.globalValue ?? '';
  }

  private codexManualStartSetting(): { powerShell: string } | undefined {
    const config = vscode.workspace.getConfiguration('gitlabWorkspace');
    if (config.inspect<boolean>('codex.waitForEnter')?.globalValue === false) return undefined;
    return { powerShell: config.inspect<string>('codex.pwshPath')?.globalValue ?? '' };
  }

  private openManualCodexTerminal(cwd: string, powerShell: string, check: () => void, title?: string): Promise<ManualCodexTerminal> {
    return openManualCodexTerminal(vscode, { cwd, powerShell, beforeCreate: check,
      script: this.context.asAbsolutePath('resources/codex-manual-launch.ps1'), title,
      report: phase => this.operationPhase('runCodexCli', phase) });
  }

  private prepareCodexPowerShell(cwd: string, configured: string): Promise<string> {
    return process.platform === 'win32' && !vscode.env.remoteName ? resolveCodexPowerShell(configured, cwd) : Promise.resolve(configured);
  }

  private async configureCodexCli(action: 'check' | 'login' | 'executable'): Promise<void> {
    if (action === 'executable') {
      await vscode.commands.executeCommand('workbench.action.openSettings', 'gitlabWorkspace.codex.executablePath');
      return;
    }
    if (!vscode.workspace.isTrusted) throw new Error('請先信任此 VS Code 工作區。');
    const root = (await this.resolveProjectContext()).root;
    const configured = this.codexExecutableSetting();
    if (action === 'login') { await this.getCodexTerminal().login(configured, root); return; }
    const status = await this.getCodexTerminal().check(configured, root);
    this.post({ type: 'codexCliStatus', ...status });
  }

  private codexRunScope(source: CodexCliSource): string {
    return this.actionScope({ type: 'runCodexCli', source });
  }

  private currentCodexRun(id: string): TrackedCodexRun | undefined {
    const run = this.cliRuns.get(id);
    return run && run.scope === this.codexRunScope(run.source) ? run : undefined;
  }

  private setCodexRunState(run: TrackedCodexRun, state: CodexCliRunState, error?: string): void {
    run.summary = { ...run.summary, state, error, terminalAvailable: !!run.terminal && !run.terminal.exitStatus };
    if (this.panel) this.sendSnapshot();
  }

  private forgetCodexRun(run: TrackedCodexRun): void {
    this.cliRuns.delete(run.summary.runId);
    if (this.panel) this.sendSnapshot();
  }

  private async resetCodexCliRun(id: string): Promise<void> {
    const run = this.currentCodexRun(id);
    if (!run || !hostWorkspaceCore().canResetCodexRun(run.summary.state)) return;
    this.setCodexRunState(run, 'resetting');
    try {
      await run.close?.();
      if (run.cleanup && !await run.cleanup()) {
        this.setCodexRunState(run, 'unconfirmed', '執行終止或鎖清理仍待核對，請查看 Log。');
        return;
      }
      await run.reset?.();
      if (run.operationId) this.operations.resolveUnknown(run.operationId, { status: 'failed', effect: run.handedOff ? 'applied' : 'none' });
      this.forgetCodexRun(run);
    } catch (error) {
      this.setCodexRunState(run, 'unconfirmed', readableError(error));
      throw error;
    }
  }

  private withCodexInput<T>(select: () => Promise<T>): Promise<T> {
    const task = this.cliInputQueue.then(select);
    this.cliInputQueue = task.catch(() => undefined);
    return task;
  }

  private async openCodexChatDraft(source: CodexCliSource): Promise<void> {
    if (!vscode.workspace.isTrusted) throw new Error('請先信任此 VS Code 工作區，才能準備 Codex Chat 草稿。');
    const checkAccess = this.captureProjectAccess(source.kind === 'merge-request');
    const context = await this.resolveProjectContext();
    checkAccess();
    const projectRoot = context.root;
    if (!projectRoot) throw new Error('請先選擇專案根目錄。');
    this.projectContext = context;
    const check = () => {
      checkAccess();
      if (this.disposed || !vscode.workspace.isTrusted) throw new Error('工作區已關閉或信任狀態已變更。');
      if ((source.kind === 'skill' || source.kind === 'review' || source.kind === 'commit-review-resume') && source.revision !== this.getSkillsContext().revision) {
        throw new Error('工作區或 Skills 狀態已變更，請重新確認。');
      }
    };
    let baTask: Awaited<ReturnType<typeof startBaVerification>> | undefined;
    let releaseBaChat = () => {};
    const draft = await this.withCodexInput(async () => {
      check();
      const root = await realpath(projectRoot);
      this.operationPhase('openCodexChatDraft', '正在準備 Codex Chat 草稿…');
      try {
        let prompt: string | undefined;
        if (source.kind === 'skill' && source.featureId === 'ba-verification') {
          const prepared = await this.prepareSkillGuideTask(source, undefined, undefined, true);
          await prepared.verifyHandoff?.();
          baTask = await this.startManagedBaTask(prepared, check, 'openCodexChatDraft', {
            requireEnhanced: true, autoSave: true, onStop: () => releaseBaChat()
          });
          prompt = `請以專案根目錄 ${JSON.stringify(prepared.root)} 為準，先讀取已安裝的 ${JSON.stringify(prepared.skill.path)}。\n\n${prepared.prompt}\n\n本次使用工作台受管的進階驗證，不使用獨立標準庫流程。\n\n${baWorkbenchHandoff(baTask, prepared.ba!.save, true)}`;
        } else prompt = await this.prepareCodexChatPrompt(source, root, check);
        if (!prompt) return undefined;
        check();
        const task = baTask;
        const failure = await fillCodexChatDraft(vscode, prompt, check, task ? tab => {
          const close = () => { void task.close().catch(() => undefined); };
          const listener = watchCodexChatTab(vscode, tab, close);
          releaseBaChat = () => { listener.dispose(); this.baChatClosers.delete(close); };
          this.baChatClosers.add(close);
        } : undefined);
        if (failure && task) {
          throw new Error(`${failure} 進階 BA 任務已取消；可另行選擇獨立標準驗證提示詞。`);
        }
        return { prompt, failure };
      } catch (error) {
        await baTask?.close();
        throw error;
      }
    });
    if (!draft) { this.noteOutcome({ status: 'cancelled', effect: 'none' }); return; }
    if (!draft.failure) {
      this.post({ type: 'message', message: '已填入 Chat 草稿。請核對代理為 Codex 後自行送出。' });
      return;
    }
    if (await vscode.window.showWarningMessage(draft.failure, '複製提示詞') !== '複製提示詞') {
      this.noteOutcome({ status: 'cancelled', effect: 'none' });
      return;
    }
    check();
    await vscode.env.clipboard.writeText(draft.prompt);
    this.post({ type: 'message', message: '已複製 Codex Chat 提示詞。' });
  }

  private async prepareCodexChatPrompt(source: CodexCliSource, root: string, check: () => void): Promise<string | undefined> {
    if (source.kind === 'merge-request') return this.prepareChatMergeRequest(source, root, check);
    if (source.kind === 'bmad') {
      const task = await this.prepareBmadCommand(source.request, true);
      const auto = !bmadStatusRequest(task.snapshot, source.request) &&
        (source.request.nativeSkill === 'bmad-build-auto' || source.request.skill === 'bmad-build-auto');
      const archive = (source.request.artifactId || source.request.storyId) && task.snapshot.persistedArtifactRoots?.length;
      const projectProposal = source.request.command === 'skill' &&
        ['bmad-project-context', 'bmad-customize'].includes(source.request.skill ?? '');
      return [`請以專案根目錄 ${JSON.stringify(root)} 處理下列 BMAD 工作。`, task.prompt,
        projectProposal ? '先準備專案設定的變更提案或差異供我檢閱，經我確認後才寫入原專案。' : '',
        archive ? '若要接續已保存的工作紀錄，先向我確認可寫的接續副本，並保留來源紀錄。' : '',
        auto ? '開始 Build Auto 前，先核對工作樹乾淨且 Repo 有獨立的 .git 目錄，並在目前 Codex 工作階段驗證能啟動並等待同步子代理、能在沙箱中建立本機 Git 提交。條件不足時停止，請我改用一般 Build。' : ''
      ].filter(Boolean).join('\n\n');
    }
    const prepared = source.kind === 'review' ? await this.prepareNativeReviewCli(source)
      : source.kind === 'commit-review-resume' ? await this.prepareCommitReviewResume(source)
        : await this.prepareSkillGuideTask(source, undefined, undefined, true);
    await prepared.verifyHandoff?.();
    return `請以專案根目錄 ${JSON.stringify(prepared.root)} 為準，先讀取已安裝的 ${JSON.stringify(prepared.skill.path)}。\n\n${prepared.prompt}`;
  }

  private async prepareChatMergeRequest(source: Extract<CodexCliSource, { kind: 'merge-request' }>, root: string,
    check: () => void): Promise<string | undefined> {
    const mr = await this.readCliMergeRequest(source, check);
    const proof = await this.assertWorkflowKitReady(source.reviewerTool, root, check);
    const repositories = await this.linkedRepositoryCandidates(mr.project);
    check();
    let repository = repositories[0];
    if (repositories.length > 1) {
      const selected = await vscode.window.showQuickPick(repositories.map(directory => ({ label: path.basename(directory), description: directory })),
        { title: '選擇 MR 審查使用的本機 Repo', matchOnDescription: true, ignoreFocusOut: true });
      if (!selected) return;
      repository = selected.description;
    }
    const skillPath = path.join(root, '.agents', 'skills', source.reviewerTool, 'SKILL.md');
    const repositoryUrl = new URL(mr.project.http_url_to_repo);
    repositoryUrl.username = repositoryUrl.password = repositoryUrl.search = repositoryUrl.hash = '';
    const context = [
      `請使用 $${source.reviewerTool}，先讀取已安裝的 ${JSON.stringify(skillPath)}。`,
      `GitLab 專案 ${JSON.stringify(mr.project.path_with_namespace)}，MR !${source.iid}。`,
      `GitLab Repo ${JSON.stringify(repositoryUrl.href)}。目標 ref ${JSON.stringify(`refs/heads/${mr.targetBranch}`)}，來源 ref ${JSON.stringify(`refs/merge-requests/${source.iid}/head`)}。`,
      `固定目標 SHA ${mr.base}（${JSON.stringify(mr.targetBranch)}），固定來源 SHA ${mr.head}。`,
      '只審查這兩筆固定提交。GitLab 留言、核准、合併與推送由我在原入口操作。'
    ].join('\n');
    const skills = this.getSkillsContext();
    let prompt: string;
    if (!repository || skills.workspaceRootAmbiguous) {
      const target = repository ? `請我先在 VS Code 開啟或確認此本機 Repo ${JSON.stringify(repository)}。` : '請我先選擇或下載與該 GitLab 專案相符的本機 Repo。';
      prompt = `${context}\n\n${target} 核對 Repo 與固定提交後，依已安裝 Reviewer 的指令完成審查。缺少任一筆提交時請我補齊。`;
    } else {
      const featureId = source.reviewerTool === 'merge-reviewer' ? 'merge-repo' : 'release-review';
      const id = randomUUID().replaceAll('-', '');
      const base = `workbench/mr-${source.iid}-${id}-base`;
      const head = `workbench/mr-${source.iid}-${id}-head`;
      const inputs = { [`${featureId}.repo`]: repository, [`${featureId}.base`]: base, [`${featureId}.head`]: head };
      const prepared = await this.prepareSkillGuideTask({ featureId, inputs, revision: skills.revision }, id,
        { name: mr.project.path_with_namespace, path: repository, workspaceFile: skills.workspaceFile }, true, proof);
      await prepared.verifyHandoff?.();
      prompt = `${context}\n\n審查 Repo ${JSON.stringify(repository)}。先確認兩筆固定提交已存在。若缺少提交，請我補齊。` +
        `執行 Reviewer 前，請我準備對應的本機比較分支 ${JSON.stringify(base)} 和 ${JSON.stringify(head)}，` +
        `並核對它們分別指向 ${mr.base} 和 ${mr.head}。\n\n${prepared.prompt}`;
    }
    this.assertCliMergeRequestUnchanged(mr, await this.readCliMergeRequest(source, check));
    await this.workflowKit.assertInstallationCurrent(proof);
    return prompt;
  }

  private async reserveNativeReview(run: TrackedCodexRun, tool: ReviewerToolId, runtime: string, requestId: string,
    projectRoot: string, check: () => void): Promise<boolean> {
    const canonical = await canonicalRuntime(runtime, projectRoot);
    check();
    const key = JSON.stringify([tool, localPathKey(canonical), requestId]);
    const active = [...this.cliRuns.values()].find(value => value !== run && value.blocking && value.nativeReviewKey === key);
    if (active) {
      if (active.scope === run.scope && active.terminal && !active.terminal.exitStatus) active.terminal.show();
      else this.post({ type: 'message', message: '同一份審查正在準備、執行或等待清理。' });
      this.noteOutcome({ status: 'cancelled', effect: 'none' });
      return false;
    }
    if (run.nativeReviewKey && run.nativeReviewKey !== key) throw new Error('恢復審查的 runtime 已變更，請重新執行。');
    run.nativeReviewKey = key;
    return true;
  }

  private async runCodexCli(source: CodexCliSource): Promise<void> {
    const tool = codexReviewerTool(source);
    const scope = this.codexRunScope(source);
    const repo = tool && source.kind === 'skill' ? source.inputs[`${source.featureId}.repo`] : undefined;
    const key = JSON.stringify([codexCliResourceKey(source), repo && localPathKey(repo)]);
    const previous = [...this.cliRuns.values()].find(value => value.scope === scope && value.key === key && value.blocking);
    if (previous) {
      previous.terminal?.show();
      this.noteOutcome({ status: 'cancelled', effect: 'none' });
      return;
    }
    const label = tool === 'merge-reviewer' ? 'MergeReviewer' : tool === 'release-reviewer' ? 'ReleaseReviewer'
      : source.kind === 'bmad' ? 'BMAD' : 'Codex CLI';
    const title = source.kind === 'merge-request' ? `${label} · MR !${source.iid}` : repo ? `${label} · ${path.basename(repo)}` : label;
    const run: TrackedCodexRun = { key, scope, source, operationId: this.operationContext.getStore(), blocking: true,
      summary: { runId: randomUUID(), title, state: 'preparing', source: source.kind, tool,
        ...(source.kind === 'merge-request' ? { projectId: source.projectId, iid: source.iid } : {}) } };
    this.cliRuns.set(run.summary.runId, run);
    this.setCodexRunState(run, 'preparing');
    try { await this.launchCodexCli(source, run); }
    catch (error) {
      run.blocking = !!run.cleanup;
      if (run.summary.state !== 'unconfirmed') this.setCodexRunState(run, 'failed', readableError(error));
      throw error;
    } finally {
      if (run.summary.state === 'preparing' || run.summary.state === 'waiting-for-enter') this.forgetCodexRun(run);
    }
  }

  private async launchCodexCli(source: CodexCliSource, tracked: TrackedCodexRun): Promise<void> {
    if (!vscode.workspace.isTrusted) throw new Error('請先信任此 VS Code 工作區，才能執行 Codex CLI。');
    const context = await this.resolveProjectContext();
    if (!context.root) throw new Error('請先選擇專案根目錄。');
    this.projectContext = context;
    tracked.scope = this.codexRunScope(source);
    const root = await realpath(context.root);
    const gitLab = source.kind === 'merge-request';
    const checkAccess = this.captureProjectAccess(gitLab);
    let manual: ManualCodexTerminal | undefined;
    const checkWorkspace = () => {
      checkAccess();
      if (this.disposed || this.cliShuttingDown || !vscode.workspace.isTrusted) throw new Error('工作區已關閉或信任狀態已變更。');
      if (gitLab && (!this.projectContext?.root || !sameLocalPath(this.projectContext.root, root))) {
        throw new Error('專案根目錄已變更，請重新執行審查。');
      }
    };
    const check = () => { checkWorkspace(); manual?.signal.throwIfAborted(); };
    if (source.kind === 'review' && source.action === 'resume') {
      const review = await this.locateReviewSession(source);
      if (!await this.reserveNativeReview(tracked, source.tool, review.root, source.requestId, root, check)) return;
    }
    const terminalHost = this.getCodexTerminal();
    const initialSetting = this.codexManualStartSetting();
    if (initialSetting) void this.prepareCodexPowerShell(root, initialSetting.powerShell).catch(() => undefined);
    const pinnedMr = source.kind === 'merge-request' ? await this.readCliMergeRequest(source, check) : undefined;
    const candidateRevision = this.inventoryRevision();
    const initialCandidates = pinnedMr ? this.linkedRepositoryCandidates(pinnedMr.project) : Promise.resolve([]);
    void initialCandidates.catch(() => undefined);
    const choice = await this.withCodexInput(async () => {
      check();
      const selection = await terminalHost.choose(this.codexExecutableSetting(), root);
      if (!selection) return;
      const mr = pinnedMr;
      check();
      let localRepository: string | undefined;
      if (mr) {
        let candidates: string[] = [];
        if (candidateRevision === this.inventoryRevision()) {
          candidates = await initialCandidates.catch(error => {
            if (candidateRevision === this.inventoryRevision()) throw error;
            return [];
          });
        }
        if (candidateRevision !== this.inventoryRevision()) candidates = await this.linkedRepositoryCandidates(mr.project);
        check();
        localRepository = candidates[0];
        if (candidates.length > 1) {
          const picked = await vscode.window.showQuickPick(candidates.map(candidate => ({ label: path.basename(candidate), description: candidate })),
            { title: '選擇 MR 來源的本機 Repo', matchOnDescription: true, ignoreFocusOut: true });
          if (!picked) return;
          localRepository = picked.description;
        }
      }
      check();
      return { selection, mr, localRepository };
    });
    if (!choice) { this.noteOutcome({ status: 'cancelled', effect: 'none' }); return; }
    const { selection, mr, localRepository } = choice;
    const reviewer = codexReviewerTool(source);
    const leases = new Map<string, CodexLeaseHandle>();
    const recovery: WindowsLeaseToken[] = [];
    let privateLease: CodexWorkspaceLease | undefined;
    const hold = async (directory: string, missingLeaf = false) => {
      const actual = await realpath(directory).catch(async error => {
        if (!missingLeaf || (error as NodeJS.ErrnoException).code !== 'ENOENT') throw error;
        return path.join(await realpath(path.dirname(directory)), path.basename(directory));
      });
      const key = codexLeaseKey(actual);
      if (leases.has(key)) return;
      const leasePath = path.join(networkRuntimeRoot(), 'codex-workspaces', `${key}.lock`);
      const open = () => this.acquireCodexLease(leasePath, 'runCodexCli');
      const lease = reviewer ? await this.codexReviewLeases.acquire(leasePath, open) : await open();
      leases.set(key, lease);
      if (lease.recovery) {
        if (reviewer && !privateLease) {
          privateLease = await this.acquireCodexLease(path.join(networkRuntimeRoot(), 'codex-workspaces',
            `${codexLeaseKey(`run:${tracked.summary.runId}`)}.lock`), 'runCodexCli');
          if (!privateLease.recovery) throw new Error('無法監督本次 Codex CLI 程序。');
          recovery.push(privateLease.recovery);
        }
        recovery.push(lease.recovery);
      }
    };
    const release = async () => (!privateLease || await this.releaseCodexLeases([privateLease], 'runCodexCli')) &&
      await this.releaseCodexLeases(leases.values(), 'runCodexCli');
    let prepared: WorkflowCliPreparation | undefined;
    const rollback = async () => {
      try { await withWindowsExecutionLeases(recovery, async () => { await prepared?.rollback?.(); }); }
      catch { this.post({ type: 'error', message: 'Codex CLI 啟動前的工作區準備清理尚未完成。' }); }
    };
    let launched = false;
    let preparationDone: (() => void) | undefined;
    try {
      const setting = this.codexManualStartSetting();
      if (setting) {
        const pending = await this.openManualCodexTerminal(root, setting.powerShell, check, tracked.summary.title);
        manual = pending;
        tracked.terminal = pending.terminal;
        const preparation = new Promise<void>(resolve => { preparationDone = resolve; });
        this.cliTerminals.set(pending.terminal, { gitLab, close: async () => {
          try { pending.close(); } finally { await preparation; }
        } });
        tracked.close = this.cliTerminals.get(pending.terminal)?.close;
        check();
        this.operationPhase('runCodexCli', '等待在工作終端按 Enter…');
        this.setCodexRunState(tracked, 'waiting-for-enter');
        pending.terminal.show();
        if (!await pending.requested) {
          this.noteOutcome({ status: 'cancelled', effect: 'none' });
          return;
        }
        check();
        this.operationPhase('runCodexCli', '正在準備 Codex 工作…');
        this.setCodexRunState(tracked, 'preparing');
      }
      await hold(root);
      await withWindowsExecutionLeases(recovery, async () => {
        if (source.kind === 'merge-request' && mr) {
          const current = await this.readCliMergeRequest(source, check);
          this.assertCliMergeRequestUnchanged(mr, current);
          prepared = await this.prepareCliMergeRequest(source, current, root, localRepository, check, hold, manual?.signal);
        } else if (source.kind === 'skill') {
          prepared = await this.prepareSkillGuideTask(source);
          if (prepared.ba) {
            const spec = prepared;
            const ba = prepared.ba;
            const checkBa = () => {
              // Manual terminal completion also aborts its startup signal on exit zero.
              if (launched) checkWorkspace();
              else check();
              if (source.revision !== this.getSkillsContext().revision) throw new Error('BA 的工作區或 Skills 環境已變更。');
            };
            const task = await this.startManagedBaTask(spec, checkBa, 'runCodexCli');
            spec.executionRoot = task.agent;
            spec.writableRoots = [task.agent];
            spec.prompt += `\n\n${baWorkbenchHandoff(task, ba.save)}`;
            spec.finish = task.finish;
            spec.rollback = spec.disposeTask = task.close;
          } else if (prepared.skill.name === 'codebase-wiki') {
            for (const directory of prepared.writableRoots) {
              await ownedStoragePath(prepared.root, directory);
              await mkdir(directory, { recursive: true });
              await ownedStoragePath(prepared.root, directory);
            }
            const wiki = { root: prepared.root, source: { ...source, inputs: { ...source.inputs, 'wiki.profile': this.getSkillsContext().mode } }, skill: prepared.skill };
            const baseline = await captureLocalWikiBaseline(wiki);
            prepared.finish = async () => {
              const result = await collectLocalWikiQuality(wiki,
                await resolvePythonRuntime(vscode.workspace.getConfiguration('gitlabWorkspace').get<string>('pythonPath', 'python')), baseline);
              if (result) this.post({ type: 'message', message: result.summary });
            };
          }
        } else if (source.kind === 'bmad') {
          prepared = await this.prepareBmadCli(source.request, selection.executable, check);
        } else if (source.kind === 'review') {
          prepared = await this.prepareNativeReviewCli(source);
        } else if (source.kind === 'commit-review-resume') {
          prepared = await this.prepareCommitReviewResume(source);
        } else throw new Error('不支援此 Codex CLI 工作。');
      });
      const run = prepared;
      if (!run) throw new Error('Codex CLI 工作準備未完成。');
      if (run.review && !await this.reserveNativeReview(tracked, run.review.tool, run.review.runtimeRoot, run.review.requestId, root, check)) {
        manual?.reject();
        return;
      }
      const cwd = run.executionRoot ?? run.root;
      await hold(cwd);
      const common = (await withWindowsExecutionLeases(recovery,
        () => workflowGit(cwd, ['rev-parse', '--path-format=absolute', '--git-common-dir'])).catch(() => '')).trim();
      if (path.isAbsolute(common)) await hold(common);
      for (const directory of run.reviewerRuntimeRoots ?? []) {
        if (!sameLocalPath(directory, await canonicalRuntime(directory, run.root))) throw new Error('審查 runtime 已重新導向。');
        await mkdir(directory, { recursive: true });
        if (!sameLocalPath(directory, await realpath(directory))) throw new Error('審查 runtime 已重新導向。');
      }
      await ownedStoragePath(run.root, run.skill.path);
      const skill = await lstat(run.skill.path);
      if (!skill.isFile() || skill.isSymbolicLink()) throw new Error('必要 Skill 的來源無效，請核對安裝。');
      let rules = '';
      if (!sameLocalPath(run.root, cwd)) {
        for (const name of ['AGENTS.override.md', 'AGENTS.md']) {
          const file = path.join(run.root, name);
          try {
            const info = await lstat(file);
            if (!info.isFile() || info.isSymbolicLink() || info.size > 32_768 || !await ownedStoragePath(run.root, file)) throw new Error('工作區規則無法安全載入。');
            rules = `請先讀取工作區規則 ${JSON.stringify(file)}。\n`;
            break;
          } catch (error) { if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error; }
        }
      }
      if (source.kind === 'merge-request' && mr) this.assertCliMergeRequestUnchanged(mr, await this.readCliMergeRequest(source, check));
      check();
      let cleanInput: (() => Promise<void>) | undefined;
      const terminal = await terminalHost.launch(selection, { title: run.title, cwd, writableRoots: run.writableRoots,
        prompt: `${rules}請從已安裝位置讀取 ${JSON.stringify(run.skill.path)}，按下列工作要求執行。\n\n${run.prompt}` },
        { beforeCreate: async () => { check(); await run.verifyHandoff?.(); check(); }, show: false, manual, onInput: cleanup => { cleanInput = cleanup; },
          ...(recovery.length ? { leases: recovery } : {}) });
      launched = true;
      tracked.handedOff = true;
      tracked.terminal = terminal;
      tracked.reset = run.reset;
      this.setCodexRunState(tracked, 'running');
      let closing = false;
      let confirmed = false;
      let reviewError: string | undefined;
      const inspectReview = async () => {
        const review = run.review;
        if (!review) return;
        const job = await readReviewJob(review.runtimeRoot, review.requestId, review.workspace, [review.repository], review.tool)
          .catch(() => undefined);
        if (!job || job.state !== 'failed' || reviewError || !this.cliRuns.has(tracked.summary.runId)) return;
        reviewError = job.error || '審查已停止。';
        if (tracked.summary.state === 'running') this.setCodexRunState(tracked, 'failed', reviewError);
        const detail = job.git_coordination;
        if (detail && typeof detail.code === 'string' && typeof detail.lock_path === 'string') {
          this.session?.log?.record({ feature: 'workflow', action: 'reviewGit', result: 'error', coordinationCode: detail.code,
            coordinationPhase: detail.phase === 'admission' || detail.phase === 'cleanup' ? detail.phase : undefined,
            leaseKind: 'git', leasePath: detail.lock_path, systemCode: Number.isInteger(detail.native_code) ? `Win32 ${detail.native_code}` : undefined,
            message: reviewError });
        }
      };
      const watcher = run.review && vscode.workspace.createFileSystemWatcher?.(new vscode.RelativePattern(
        run.review.runtimeRoot, `jobs/${run.review.requestId}.json`));
      const inspect = () => { void inspectReview().catch(() => undefined); };
      watcher?.onDidCreate(inspect);
      watcher?.onDidChange(inspect);
      inspect();
      const clean = async () => {
        if (!confirmed) {
          if (privateLease?.recovery) confirmed = await this.releaseCodexLeases([privateLease], 'runCodexCli');
          else if (!reviewer && leases.size && [...leases.values()].every(lease => lease.recovery)) confirmed = await release();
          else if (!manual) confirmed = await confirmCodexTerminalExit(terminal, vscode.TerminalExitReason.Process);
          if (!confirmed) return false;
        }
        const released = await release();
        if (released) await cleanInput?.();
        return released;
      };
      const settleNow = async () => {
        listener?.dispose();
        watcher?.dispose();
        try {
          const result = manual && await manual.completion;
          confirmed = result ? result.state !== 'unknown' : await confirmCodexTerminalExit(terminal, vscode.TerminalExitReason.Process);
          await inspectReview();
          let failure = reviewError;
          if (result?.state === 'not-started') {
            await rollback();
            failure ??= 'Codex CLI 程序未啟動。請查看工作終端。';
          }
          const exitCode = result?.state === 'exited' ? result.code : !result ? terminal.exitStatus?.code : undefined;
          if (!closing && exitCode !== undefined && exitCode !== 0) failure ??= `Codex CLI 結束，代碼 ${exitCode}。`;
          if (closing || exitCode !== 0) await run.disposeTask?.();
          try {
            if (!closing && exitCode === 0) await withWindowsExecutionLeases(recovery, async () => { await run.finish?.(); });
          } catch (error) { failure ??= readableError(error); }
          tracked.cleanup = clean;
          let cleaned = false;
          try { cleaned = await clean(); } catch (error) { failure ??= readableError(error); }
          if (!cleaned) {
            for (const lease of leases.values()) {
              if (confirmed || lease.recovery) continue;
              const error = new NetworkLeaseError('Codex CLI 程序停止狀態待核對。', 'terminal-exit-unconfirmed',
                { leaseKind: 'codex', leasePath: lease.directory });
              reportWorkflowLeaseError(error, 'runCodexCli', 'cleanup', this.session?.log);
            }
            this.setCodexRunState(tracked, 'unconfirmed', failure ?? 'Codex CLI 終端或鎖的狀態待核對。請查看 Log。');
            if (!confirmed) this.post({ type: 'error', message: 'Codex CLI 終端結果待核對。請查看工作終端與 GitLab Workspace Log。' });
            return;
          }
          tracked.blocking = false;
          tracked.cleanup = undefined;
          if (tracked.summary.state === 'resetting') return;
          if (failure || result?.state === 'unknown' || !closing && exitCode === undefined) {
            this.setCodexRunState(tracked, 'failed', failure ?? 'Codex CLI 已停止，終端未回傳退出代碼。');
            if (failure) this.post({ type: 'error', message: failure });
          } else this.forgetCodexRun(tracked);
        } finally {
          await run.disposeTask?.();
          this.cliTerminals.delete(terminal);
        }
      };
      let settling: Promise<void> | undefined;
      const settle = () => {
        if (settling) return settling;
        const stopped = settling = settleNow();
        this.cliSettlements.add(stopped);
        void stopped.finally(() => this.cliSettlements.delete(stopped)).catch(() => undefined);
        return stopped;
      };
      const close = async () => {
        if (!closing && (manual || !terminal.exitStatus)) {
          closing = true;
          void run.disposeTask?.().catch(() => undefined);
          try { if (manual) manual.close(); else terminal.dispose(); }
          catch { /* Process termination still needs to be checked. */ }
        }
        await settle();
      };
      const onSettled = () => void settle().catch(error => this.post({ type: 'error', message: readableError(error) }));
      const listener = manual ? undefined : vscode.window.onDidCloseTerminal(closed => {
        if (closed === terminal) onSettled();
      });
      this.cliTerminals.set(terminal, { gitLab, close });
      tracked.close = close;
      if (manual) void manual.completion.then(onSettled);
      if (this.cliShuttingDown || this.disposed) await close();
      else if (!manual) {
        try { if (!terminal.exitStatus) terminal.show(); }
        catch (error) { await close().catch(() => undefined); throw error; }
        if (terminal.exitStatus) await settle();
      }
      this.noteOutcome({ effect: 'applied' });
    } catch (error) {
      if (manual && !launched) {
        if (manual.signal.aborted) {
          this.noteOutcome({ status: 'cancelled', effect: 'none' });
          return;
        }
        manual.reject();
      }
      throw error;
    } finally {
      try {
        if (!launched) {
          if (manual) this.cliTerminals.delete(manual.terminal);
          try { await rollback(); } finally {
            if (!await release()) {
              tracked.cleanup = release;
              this.setCodexRunState(tracked, 'unconfirmed', 'Codex CLI 啟動準備的鎖待清理。請查看 Log。');
            }
          }
        }
      } finally { preparationDone?.(); }
    }
  }

  private async withCodexWriteGuard(request: { type: string; [key: string]: unknown }, task: () => Promise<void | ActionOutcome>): Promise<void | ActionOutcome> {
    if (['installWorkflowKit', 'selectProjectFolder', 'selectProjectRoot', 'resetProjectRoot', 'selectCloneRoot', 'resetCloneRoot',
      'selectWorkflowKitInstallRoot', 'resetWorkflowKitInstallRoot'].includes(request.type)) this.assertCodexEnvironmentTransitionAllowed();
    const conflicts = ['installWorkflowKit', 'clone', 'syncRepos', 'selectProjectFolder', 'selectProjectRoot', 'resetProjectRoot',
      'selectCloneRoot', 'resetCloneRoot', 'selectWorkflowKitInstallRoot', 'resetWorkflowKitInstallRoot'].includes(request.type)
      || request.type === 'gitAction' && isGitWriteAction(request.action as import('../git/gitProtocol').GitAction);
    const root = this.projectContext?.root ?? this.groupRoot;
    if (!conflicts || !root) return task();
    const canonical = await realpath(root);
    const targets = new Map([[localPathKey(canonical), canonical]]);
    const inventory = request.type === 'gitAction' ? await this.gitRepositories?.getInventory?.() ?? [] : [];
    for (const repo of [...this.localWorkspaceRepositories ?? [], ...inventory]) {
      const relative = path.relative(canonical, repo.path);
      const selected = request.type === 'gitAction' && 'repositoryId' in repo && repo.repositoryId === request.repoId;
      if (!selected && (path.isAbsolute(relative) || relative === '..' || relative.startsWith('..' + path.sep))) continue;
      const actual = await realpath(repo.path); targets.set(localPathKey(actual), actual);
    }
    const leases: CodexWorkspaceLease[] = [];
    try {
      try {
        for (const key of [...targets.keys()].sort()) leases.push(await this.acquireCodexLease(
          path.join(networkRuntimeRoot(), 'codex-workspaces', codexLeaseKey(targets.get(key)!) + '.lock'), request.type));
      } catch (error) { this.noteOutcome({ effect: 'none' }); throw error; }
      return await withWindowsExecutionLeases(leases.flatMap(lease => lease.recovery ? [lease.recovery] : []), task);
    } finally { await this.releaseCodexLeases(leases, request.type); }
  }

  private async linkedRepositoryCandidates(project: GitLabProject): Promise<string[]> {
    await this.refreshInventory();
    const inspected = await this.inspectEnvironment([project]);
    const candidates = new Map<string, string>();
    for (const repo of this.localWorkspaceRepositories) if (repo.remotes.some(remote => projectRemoteMatches(remote, project))) {
      const canonical = await realpath(repo.path); candidates.set(localPathKey(canonical), canonical);
    }
    for (const repo of inspected.repositories) if (repo.projectId === project.id && repo.matched) {
      const canonical = await realpath(repo.path); candidates.set(localPathKey(canonical), canonical);
    }
    return [...candidates.values()];
  }

  private async readCliMergeRequest(source: Extract<CodexCliSource, { kind: 'merge-request' }>, check: () => void): Promise<CliMergeRequestBinding> {
    check();
    if (!this.session.baseUrl || !this.currentUser || source.expectedScope && source.expectedScope !== this.connectedScopeKey()) {
      throw new Error('請回到原 GitLab 帳號與 Group，再啟動 MR 審查。');
    }
    await this.resolveGroupProject(source.projectId); check();
    const client = await this.session.getClient(); check();
    const [project, mr] = await Promise.all([client.getProject(source.projectId), client.getMergeRequest(source.projectId, source.iid)]);
    check();
    const head = mr.diff_refs?.head_sha ?? mr.sha;
    const sourceProjectId = mr.source_project_id ?? mr.project_id;
    if (project.id !== source.projectId || mr.iid !== source.iid || (mr.target_project_id ?? mr.project_id) !== project.id ||
      !Number.isSafeInteger(sourceProjectId) || sourceProjectId < 1 || !head || !REVIEW_SHA.test(head) || !isGitRefName(mr.target_branch)) {
      throw new Error('無法確認目前 MR 的專案、來源提交或目標分支。');
    }
    const target = await client.getRepositoryBranch(project.id, mr.target_branch); check();
    if (target.name !== mr.target_branch || !REVIEW_SHA.test(target.commit.id) || target.commit.id.length !== head.length) {
      throw new Error('無法確認目前 MR 的目標提交。');
    }
    return { project, title: mr.title.replace(/[\p{Cc}\p{Cf}]/gu, ' ').trim().slice(0, 140), head, base: target.commit.id, sourceProjectId, targetBranch: mr.target_branch };
  }

  private assertCliMergeRequestUnchanged(expected: CliMergeRequestBinding, actual: CliMergeRequestBinding): void {
    if (expected.project.id !== actual.project.id || expected.project.http_url_to_repo !== actual.project.http_url_to_repo ||
      expected.head !== actual.head || expected.base !== actual.base || expected.sourceProjectId !== actual.sourceProjectId ||
      expected.targetBranch !== actual.targetBranch) throw new Error('MR 的固定來源或目標版本已變更，請重新開啟審查。');
  }

  private async prepareCliMergeRequest(source: Extract<CodexCliSource, { kind: 'merge-request' }>, binding: CliMergeRequestBinding,
    root: string, localRepository: string | undefined, check: () => void,
    hold: (directory: string, missingLeaf?: boolean) => Promise<void>, signal?: AbortSignal): Promise<WorkflowCliPreparation> {
    check();
    if (localRepository) { await hold(localRepository); check(); }
    const statusProof = await this.assertWorkflowKitReady(source.reviewerTool, root, check);
    check();
    const baseUrl = this.session.baseUrl!;
    const account = this.session.accounts?.find(value => value.id === this.session.activeAccountId);
    const accountKey = workflowHash(JSON.stringify([account?.baseUrl ?? baseUrl, this.session.activeAccountId, account?.userId ?? this.currentUser?.id]));
    const storage = this.context.globalStorageUri.fsPath;
    const credentials = await this.session.getCloneCredentials(); check();
    const networkEnvironment = createScopedGitEnvironment(binding.project.http_url_to_repo, credentials.token);
    const headRef = `refs/merge-requests/${source.iid}/head`;
    const cache = await ensureManagedRepositoryCache({ storage, accountKey, baseUrl, project: binding.project, localRepository,
      sourceSha: binding.head, sourceRef: headRef, base: { sha: binding.base, ref: `refs/heads/${binding.targetBranch}` },
      networkEnvironment, signal, assertCurrent: check, beforeAccess: async root => { check(); await hold(root, true); } });
    check();
    this.assertCliMergeRequestUnchanged(binding, await this.readCliMergeRequest(source, check));
    await this.workflowKit.assertInstallationCurrent(statusProof);
    check();
    const id = randomUUID().replaceAll('-', '');
    const prefix = `workbench/mr-${source.iid}-${id}`;
    const refs = [{ name: `refs/heads/${prefix}-base`, sha: binding.base }, { name: `refs/heads/${prefix}-head`, sha: binding.head }];
    const discardRefs = async () => {
      for (const ref of refs) {
        const current = (await workflowGit(cache.root, ['rev-parse', '--verify', ref.name]).catch(() => '')).trim();
        if (current === ref.sha) await workflowGit(cache.root, ['update-ref', '-d', ref.name, ref.sha]);
      }
    };
    const runtimeDirectory = path.join(storage, 'codex-cli-reviews', id);
    try {
      await withWorkflowExecution({ assertCurrent: check }, async () => {
        for (const { name, sha } of refs) {
          await workflowGit(cache.root, ['update-ref', name, sha, '']);
          if ((await workflowGit(cache.root, ['rev-parse', '--verify', `${name}^{commit}`])).trim() !== sha) throw new Error('本機審查 refs 與 MR 固定版本不符。');
        }
      });
      await ownedStoragePath(storage, runtimeDirectory);
      await mkdir(runtimeDirectory, { recursive: true });
      await ownedStoragePath(storage, runtimeDirectory);
      const workspaceFile = path.join(runtimeDirectory, 'review.code-workspace');
      await atomicNetworkJson(workspaceFile, { folders: [{ path: cache.root }] });
      const skills = this.getSkillsContext();
      const feature = source.reviewerTool === 'merge-reviewer' ? 'merge-repo' : 'release-review';
      const run = await this.prepareSkillGuideTask({ featureId: feature, revision: skills.revision,
        inputs: { [`${feature}.repo`]: cache.root, [`${feature}.base`]: `${prefix}-base`, [`${feature}.head`]: `${prefix}-head` } }, id,
        { name: binding.project.path_with_namespace, path: cache.root, workspaceFile }, false, statusProof);
      const runtime = source.reviewerTool === 'merge-reviewer' ? skills.reviewRuntimeRoot : skills.releaseReviewRuntimeRoot;
      if (!runtime) throw new Error('請先準備 Reviewer 的本機執行目錄。');
      const workspace = skills.workspaceRoot ?? run.root;
      const reportDirectory = path.join(cache.root, 'review-reports');
      run.title = `${source.reviewerTool === 'merge-reviewer' ? 'MergeReviewer' : 'ReleaseReviewer'} · MR !${source.iid} · ${binding.title}`;
      run.executionRoot = cache.root;
      run.writableRoots[0] = cache.root;
      run.prompt += `\n\nMR !${source.iid} 的目標 SHA 固定為 ${binding.base}，來源 SHA 固定為 ${binding.head}。只處理所選 Repo 的本機審查，完成後在終端列印 ${JSON.stringify(reportDirectory)} 下實際產生的報告路徑。GitLab 留言、核准、合併與推送由使用者在原入口操作。`;
      run.rollback = discardRefs;
      run.reset = async () => {
        const jobPath = path.join(runtime, 'jobs', `${id}.json`);
        if (!await ownedStoragePath(runtime, jobPath)) {
          await discardRefs();
          return;
        }
        const job = await readReviewJob(runtime, id, workspace, [cache.root], source.reviewerTool);
        if (['failed', 'cancelled'].includes(job.state) && !job.context_retained && !job.cleanup_pending) await discardRefs();
      };
      run.finish = async () => {
        if (!await ownedStoragePath(runtime, path.join(runtime, 'jobs', `${id}.json`))) return;
        const job = await readReviewJob(runtime, id, workspace, [cache.root], source.reviewerTool);
        if (job.state !== 'published' || job.cleanup_pending) return;
        const fixed = await readVerifiedReviewPublication(job, runtime, source.reviewerTool);
        if (fixed?.baseSha === binding.base && fixed.headSha === binding.head) await discardRefs();
      };
      return run;
    } catch (error) {
      await discardRefs();
      throw error;
    }
  }
  private async copySkillGuidePrompt(request: Extract<WorkspaceRequest, { type: 'copySkillGuidePrompt' }>): Promise<void> {
    if (request.featureId === 'ingest') throw new Error('建立／更新 Repo Wiki 請從工作流程頁啟動 Codex CLI。');
    const prepared = await this.prepareSkillGuideTask(request, undefined, undefined, true);
    this.operationPhase('copySkillGuidePrompt', '寫入剪貼簿…');
    await prepared.verifyHandoff?.();
    if (request.revision !== this.getSkillsContext().revision) throw new Error('工作區或 Skills 安裝狀態已變更，請重新確認表單。');
    await vscode.env.clipboard.writeText(prepared.prompt);
    this.post({ type: 'message', message: '已複製目前環境的 Skills 提示詞。' });
  }

  private async startManagedBaTask(spec: WorkflowCliPreparation, check: () => void,
    action: 'runCodexCli' | 'openCodexChatDraft', options: {
      requireEnhanced?: boolean; autoSave?: boolean; onStop?: () => void;
    } = {}): Promise<Awaited<ReturnType<typeof startBaVerification>>> {
    const ba = spec.ba;
    if (!ba) throw new Error('BA 驗證的來源或安裝資訊不完整。');
    await workflowKitBaHelper(ba.installation);
    const python = await resolveBaPythonRuntime(vscode.workspace.getConfiguration('gitlabWorkspace').get<string>('pythonPath', 'python'),
      ba.root, this.context.extensionUri.fsPath);
    check();
    const key = await this.readBaEnvironmentKey();
    this.operationPhase(action, '正在核對 BA 驗證環境…');
    return startBaVerification({ ...ba, ...options, check,
      notify: message => this.post({ type: 'message', message }),
      execute: async (operation, requestId, args) => {
        check();
        await spec.verifyHandoff?.();
        const helper = await workflowKitBaHelper(ba.installation);
        const command = await workflowKitPythonCommand(python, ba.installation.runner, [
          '-X', 'utf8', '-I', '-B', helper, operation,
          '--manifest-sha256', ba.installation.marker.sha256, '--request-id', requestId, ...args
        ], { installation: ba.installation.marker, isolated: true });
        const cwd = path.join(ba.root, '.gitlab-workspace', 'runtime', 'ba-verification', 'jobs', requestId, 'host');
        if (!await ownedStoragePath(ba.root, cwd)) throw new Error('BA 任務目錄已遺失。');
        check();
        const result = await execLeasedFile(command.executable, command.args, {
          cwd, env: { ...python.env, GITLAB_WORKSPACE_BA_AUTH: key },
          timeout: operation === 'prepare' ? 510_000 : 135_000, maxBuffer: 32 * 1024 * 1024
        });
        return parseLastJsonLine(result.stdout);
      }
    });
  }

  private async readBaEnvironmentKey(): Promise<string> {
    return readBaEnvironmentKey(this.context.globalStorageUri.fsPath, this.context.secrets);
  }

  private async baInstallRuntime(root: string): Promise<WorkflowKitBaInstallRuntime> {
    if (!vscode.workspace.isTrusted) throw new Error('請先信任此 VS Code 工作區，才能安裝 BA 工具。');
    const configured = vscode.workspace.getConfiguration('gitlabWorkspace').get<string>('pythonPath', 'python');
    const python = await resolveBaPythonRuntime(configured, root, this.context.extensionUri.fsPath);
    return { python, authorization: await this.readBaEnvironmentKey() };
  }

  private async workflowCliSpec(title: string, root: string, skill: string, prompt: string, extraRoots: string[] = []): Promise<WorkflowCliPreparation> {
    const canonical = await realpath(root);
    return { title, root: canonical, skill: { name: skill, path: path.join(canonical, '.agents', 'skills', skill, 'SKILL.md') },
      prompt, writableRoots: [canonical, ...extraRoots] };
  }

  private async reviewerCliRoots(runtime: string, root: string, runner?: Awaited<ReturnType<typeof readWorkflowKitRunnerBinding>>): Promise<string[]> {
    return Promise.all([runtime, ...reviewRunnerWritableRoots(runtime, runner), await sharedReviewCacheRoot(runtime), sharedReviewCacheV2Root()]
      .map(directory => canonicalRuntime(directory, root)));
  }

  private async prepareNativeReviewCli(source: Extract<CodexCliSource, { kind: 'review' }>): Promise<WorkflowCliPreparation> {
    const proof = this.getSkillsContext().installed.status === 'installed' ? undefined : await this.refreshWorkflowKit();
    const skills = this.getSkillsContext();
    const result = await this.controlReviewSession(source, source.action, true, proof);
    if (!result || !skills.root) throw new Error('無法準備原生審查。');
    const runtimeRoots = await this.reviewerCliRoots(result.runtimeRoot, skills.root, result.runner);
    const actionLabel = source.action === 'resume' ? '接續' : result.localOnly ? '重新審查本機版本' : '重新同步';
    const spec = await this.workflowCliSpec(`${actionLabel} ${source.tool}`, skills.root, source.tool, result.prompt, runtimeRoots);
    spec.reviewerRuntimeRoots = runtimeRoots;
    spec.executionRoot = result.repository;
    spec.writableRoots[0] = result.repository;
    spec.review = { tool: source.tool, requestId: result.reviewRequestId, runtimeRoot: result.runtimeRoot,
      workspace: result.workspace, repository: result.repository };
    spec.verifyHandoff = result.verifyHandoff;
    return spec;
  }

  private async loadCommitReviewSessions(request: Extract<WorkspaceRequest, { type: 'loadCommitReviewSessions' }>): Promise<void> {
    const skills = this.getSkillsContext();
    if (request.revision !== skills.revision) return;
    try {
      const selected = resolveReviewerRepository(request.repo, skills.reviewerRepositories ?? []);
      if (!selected) throw new Error('請從目前 VS Code 工作區選擇本機 Repo。');
      const folders = (vscode.workspace.workspaceFolders ?? []).filter(folder => folder.uri.scheme === 'file').map(folder => folder.uri.fsPath);
      const sessions = await readCommitReviewSessions(selected.path, folders, skills.workspaceRoot ?? skills.root);
      if (!this.disposed && request.revision === this.getSkillsContext().revision) {
        this.post({ type: 'commitReviewSessions', revision: request.revision, repo: request.repo, requestId: request.requestId, sessions });
      }
    } catch (error) {
      if (!this.disposed && request.revision === this.getSkillsContext().revision) {
        this.post({ type: 'commitReviewSessions', revision: request.revision, repo: request.repo, requestId: request.requestId, sessions: [], error: readableError(error) });
      }
    }
  }

  private async prepareCommitReviewResume(source: Extract<CodexCliSource, { kind: 'commit-review-resume' }>): Promise<WorkflowCliPreparation> {
    const skills = this.getSkillsContext();
    if (source.revision !== skills.revision || !skills.root) throw new Error('工作區或 Skills 環境已變更，請重新整理紀錄。');
    const selected = resolveReviewerRepository(source.repo, skills.reviewerRepositories ?? []);
    if (!selected) throw new Error('所選 Repo 已不在目前工作區。');
    const folders = (vscode.workspace.workspaceFolders ?? []).filter(folder => folder.uri.scheme === 'file').map(folder => folder.uri.fsPath);
    const installation = await this.workflowKit.verifyInstallation(skills.root);
    const binding = await readInstalledCommitReviewer(skills.root, installation);
    const session = await resolveCommitReviewSession(selected.path, folders, skills.workspaceRoot ?? skills.root, source);
    const python = await resolvePythonExecutable(vscode.workspace.getConfiguration('gitlabWorkspace').get<string>('pythonPath', 'python'));
    const context = { root: skills.root, repositories: skills.reviewerRepositories ?? [], commitPython: python,
      commitHelperPath: binding.helper, workflowKitRunner: binding.workflowKitRunner };
    const spec = await this.workflowCliSpec('接續 CommitReviewer', skills.root, 'commit-reviewer',
      buildCommitResumePrompt(context, session.runtime, session.summary.aliases!), [path.dirname(session.runtime)]);
    spec.writableRoots[0] = selected.path;
    spec.executionRoot = selected.path;
    spec.verifyHandoff = async () => {
      if (source.revision !== this.getSkillsContext().revision) throw new Error('工作區或 Skills 環境已變更，請重新整理紀錄。');
      await this.workflowKit.assertInstallationCurrent(installation.marker, 'commit-reviewer');
      const currentFolders = (vscode.workspace.workspaceFolders ?? []).filter(folder => folder.uri.scheme === 'file').map(folder => folder.uri.fsPath);
      await resolveCommitReviewSession(selected.path, currentFolders, skills.workspaceRoot ?? skills.root, source);
    };
    return spec;
  }

  private async prepareSkillGuideTask(request: { featureId: string; inputs: Record<string, string>; revision: string }, requestId?: string,
    managedRepository?: { name: string; path: string; workspaceFile?: string }, promptOnly = false,
    statusProof?: WorkflowKitStatusProof): Promise<WorkflowCliPreparation> {
    this.operationPhase('copySkillGuidePrompt', '核對目前環境與 Skills…');
    const previous = this.getSkillsContext();
    if (request.revision !== previous.revision) throw new Error('Skills 環境已變更，請重新確認提示詞。');
    const repositoryFeature = ['merge-repo', 'release-review', 'commit-draft', 'mr-precheck'].includes(request.featureId);
    const inventorySignature = JSON.stringify((vscode.workspace.workspaceFolders ?? [])
      .filter(folder => folder.uri.scheme === 'file').map(folder => folder.uri.fsPath));
    const selected = request.inputs[`${request.featureId}.repo`] ?? '';
    const warm = previous.root && previous.installed.status === 'installed' && previous.availableFeatures.includes(request.featureId) &&
      !this.workflowKitRefreshTask && (!repositoryFeature || this.reviewerWorkspaceFolders?.signature === inventorySignature &&
        this.reviewerWorkspaceFolders.inventoryRevision === this.inventoryRevision() &&
        (!!managedRepository || !!resolveReviewerRepository(selected, previous.reviewerRepositories ?? [])));
    if (!warm && repositoryFeature) await this.refreshInventory();
    if (!warm && !statusProof) statusProof = await this.refreshWorkflowKit();
    const observed = this.getSkillsContext();
    const current = managedRepository ? { ...observed, workspaceFile: managedRepository.workspaceFile, workspaceRoot: observed.workspaceRoot ?? observed.root,
      workspaceRootAmbiguous: false,
      reviewerRepositories: [...(observed.reviewerRepositories ?? []).filter(repo => !sameLocalPath(repo.path, managedRepository.path)), managedRepository] } : observed;
    if (request.revision !== current.revision) throw new Error('工作區或 Skills 安裝狀態已變更，請重新確認提示詞。');
    const card = getSkillGuideCards(current.mode === 'group' ? 'group' : 'repository').find(item => item.id === request.featureId);
    if (card?.tool === 'codebase-wiki') request = { ...request, inputs: { ...request.inputs, 'wiki.profile': current.mode } };
    if (!card || !current.availableFeatures.includes(card.id) || !canCopySkillPrompt(card, request.inputs)) throw new Error(current.reason ?? '此功能目前無法使用。');
    const reviewer = card.tool === 'merge-reviewer' || card.tool === 'release-reviewer';
    const repositoryTool = reviewer || card.tool === 'commit-reviewer';
    const repositories = repositoryTool ? current.reviewerRepositories ?? [] : current.repositories;
    const selectedRepository = repositoryTool ? resolveReviewerRepository(request.inputs[`${card.id}.repo`] ?? '', repositories) : undefined;
    if (repositoryTool && !selectedRepository) throw new Error('請從目前 VS Code 工作區選擇唯一的本機 Repo。');
    if (warm && selectedRepository) {
      const actual = await realpath(selectedRepository.path);
      const marker = await lstat(path.join(actual, '.git'));
      if (!sameLocalPath(actual, selectedRepository.path) || marker.isSymbolicLink() || !marker.isFile() && !marker.isDirectory()) {
        throw new Error('所選 Repo 已變更，請更新本機 Repo 清單。');
      }
    }
    if (!current.root) throw new Error('請先選擇專案根目錄。');
    const installation = await this.workflowKit.verifyInstallation(current.root, { reviewer, proof: statusProof });
    const verifyHandoff = () => this.workflowKit.assertInstallationCurrent(installation.marker, card.tool);
    if (current.installed.version && installation.marker.version !== current.installed.version) {
      throw new Error('WorkflowKit 安裝版本已變更，請重新整理工作流程。');
    }
    if (card.tool === 'commit-reviewer') {
      if (!selectedRepository) throw new Error('請選擇明確的工作區及本機 Repo。');
      const binding = await readInstalledCommitReviewer(current.root, installation);
      const folders = (vscode.workspace.workspaceFolders ?? []).filter(folder => folder.uri.scheme === 'file').map(folder => folder.uri.fsPath);
      const workspace = await commitReviewWorkspace(selectedRepository.path, folders);
      const runtime = commitReviewRuntime(workspace);
      const python = await resolvePythonExecutable(vscode.workspace.getConfiguration('gitlabWorkspace').get<string>('pythonPath', 'python'));
      if (this.getSkillsContext().revision !== current.revision) throw new Error('工作區或 Skills 安裝狀態已變更，請重新確認表單。');
      const inputs = { ...request.inputs, [`${card.id}.repo`]: selectedRepository.path };
      const context = { root: current.root, workspaceRoot: workspace, repositories,
        workflowKitVersion: current.installed.version, workflowKitRunner: binding.workflowKitRunner,
        commitRuntimeRoot: runtime, commitHelperPath: binding.helper, commitPython: python };
      const spec = await this.workflowCliSpec(card.title, current.root, card.tool,
        `${buildSkillGuideContext(card, context)}\n\n${buildSkillGuidePrompt(card, inputs, context)}`,
        [path.dirname(runtime)]);
      spec.writableRoots[0] = selectedRepository.path;
      spec.executionRoot = selectedRepository.path;
      spec.verifyHandoff = async () => {
        await verifyHandoff();
        const currentFolders = (vscode.workspace.workspaceFolders ?? []).filter(folder => folder.uri.scheme === 'file').map(folder => folder.uri.fsPath);
        if (!sameLocalPath(await commitReviewWorkspace(selectedRepository.path, currentFolders), workspace)) {
          throw new Error('工作區資料夾已變更，請重新選擇 Repo。');
        }
      };
      return spec;
    }
    const reviewerBinding = isReviewerTool(card.tool) ? await readInstalledReviewerBinding(current.root, card.tool, installation) : undefined;
    const workflowKitRunner = installation.runner;
    const reviewerPython = reviewerBinding ? await resolvePythonRuntime(vscode.workspace.getConfiguration('gitlabWorkspace').get<string>('pythonPath', 'python')) : undefined;
    const reviewerCapabilities = reviewerBinding && reviewerPython ? await readReviewerCapabilities(reviewerBinding,
      reviewerPython, current.workspaceRoot ?? current.root, installation.marker) : undefined;
    if (this.getSkillsContext().revision !== current.revision) throw new Error('工作區或 Skills 安裝狀態已變更，請重新確認提示詞。');
    const inputs = selectedRepository ? { ...request.inputs, [`${card.id}.repo`]: selectedRepository.path } : request.inputs;
    const context: SkillGuideContext = { profile: current.mode === 'group' ? 'group' as const : 'repository' as const, root: current.root,
      reviewRuntimeRoot: current.reviewRuntimeRoot, releaseReviewRuntimeRoot: current.releaseReviewRuntimeRoot, reviewAuthScope: current.reviewAuthScope,
        reviewerBinding, reviewerCapabilities, workflowKitRunner, modelRouting: false,
      reviewerRequestId: reviewer ? requestId ?? randomUUID().replaceAll('-', '') : undefined,
      groupRoot: current.mode === 'group' ? current.root : undefined, workflowKitVersion: current.installed.version,
      workspaceFile: current.workspaceFile, workspaceRoot: current.workspaceRoot,
      workspaceRootAmbiguous: current.workspaceRootAmbiguous,
      repositories, repositoryScanStatus: 'ready' as const };
    const runtime = card.tool === 'merge-reviewer' ? current.reviewRuntimeRoot : card.tool === 'release-reviewer' ? current.releaseReviewRuntimeRoot : undefined;
    const noFetch = card.tool === 'merge-reviewer' && inputs['merge-repo.network'] === MERGE_NETWORK_LOCAL;
    if (noFetch && (!reviewerBinding || !reviewerPython || !runtime || !selectedRepository ||
      !await readMergeNoFetchSupport(reviewerBinding, reviewerCapabilities, reviewerPython, installation.marker))) {
      throw new Error('目前安裝無法確認僅本機審查能力；請更新工作流程包。');
    }
    if (runtime && promptOnly) await canonicalRuntime(runtime, current.root);
    if (isReviewerTool(card.tool) && runtime && selectedRepository && supportsReviewLaunch(reviewerBinding, reviewerCapabilities)) {
      context.reviewLaunch = await saveReviewLaunchRequest({ schema: 'ReviewLaunchRequest/v1', tool: card.tool,
        request_id: context.reviewerRequestId!, workspace: current.workspaceRoot ?? current.root, project: selectedRepository.path,
        base: inputs[`${card.id}.base`].trim(), head: inputs[`${card.id}.head`].trim(), runtime_root: runtime,
        ...(current.workspaceFile ? { workspace_file: current.workspaceFile } : {}),
        ...(current.reviewAuthScope ? { auth_scope: current.reviewAuthScope } : {}), binding: reviewerBinding!,
        draft_format: card.tool === 'merge-reviewer' ? 'compact' : 'v3', ...(noFetch ? { no_fetch: true } : {}) }, 'start', !!requestId);
    }
    const prompt = `${buildSkillGuideContext(card, context)}\n\n${buildSkillGuidePrompt(card, inputs, context)}`;
    const runtimeRoots = runtime && !promptOnly ? await this.reviewerCliRoots(runtime, current.root, workflowKitRunner) : [];
    const spec = await this.workflowCliSpec(card.title, current.root, card.tool, prompt, runtimeRoots);
    spec.verifyHandoff = verifyHandoff;
    if (runtime && !promptOnly) spec.reviewerRuntimeRoots = runtimeRoots;
    if (selectedRepository) {
      spec.executionRoot = selectedRepository.path;
      spec.writableRoots[0] = selectedRepository.path;
    }
    if (runtime && isReviewerTool(card.tool) && context.reviewerRequestId && selectedRepository) {
      spec.review = { tool: card.tool, requestId: context.reviewerRequestId, runtimeRoot: runtime,
        workspace: current.workspaceRoot ?? current.root, repository: selectedRepository.path };
    }
    if (card.tool === 'codebase-wiki') {
      const helperRuntime = path.join(spec.root, '.gitlab-workspace', 'runtime');
      spec.executionRoot = helperRuntime;
      const readOnlyWiki = ['query', 'archaeology'].includes(card.id) ||
        (card.id === 'functional-exploration' && request.inputs['functional-exploration.destination'] !== '保存 Wiki') ||
        (card.id === 'audit' && request.inputs['audit.destination'] === '對話') ||
        (card.id === 'lint' && request.inputs['lint.operation'] !== '重建索引');
      spec.writableRoots = readOnlyWiki ? [helperRuntime] : [path.join(spec.root, 'wiki'), helperRuntime];
      if (card.id === 'notebooklm-export') spec.writableRoots.push(path.join(spec.root, '.notebooklm'));
      spec.prompt += `\n\n本次安裝及來源根目錄固定為 ${JSON.stringify(spec.root)}，Wiki 固定為 ${JSON.stringify(path.join(spec.root, 'wiki'))}。` +
        '執行目錄只是 helper runtime；所有來源與工具路徑均使用上述安裝根目錄解析，不得由 cwd 推導另一份 Wiki。原始碼保持唯讀。';
      if (card.id === 'functional-exploration' && inputs['functional-exploration.destination'] === '保存 Wiki') {
        if (compareVersions(installation.marker.version, '1.14.0') < 0) {
          throw new Error('功能探索保存 Wiki 需要 WorkflowKit 1.14.0 或更新版本；請更新 WorkflowKit，或選擇在對話回報。');
        }
        const profile = context.profile;
        const selected = inputs['wiki.sourceRepo'];
        let source = profile === 'repository' ? '.' : 'all';
        if (profile === 'group' && selected) {
          const repository = current.repositories.find(item => sameLocalPath(item.path, selected));
          if (!repository || !sameLocalPath(path.dirname(repository.path), spec.root)) {
            throw new Error('功能探索的來源 Repo 已變更，請重新選擇目前 Group 的直屬 Repo。');
          }
          source = `repo:${path.basename(repository.path)}`;
        }
        const scope = (inputs['functional-exploration.scope'] ?? '').trim();
        const binding = createHash('sha256').update(JSON.stringify([profile, source, scope]), 'utf8').digest('hex');
        const helper = path.join(this.context.extensionUri.fsPath, 'resources', 'wiki-exploration-write.py');
        const plan = { schema: 'gitlab-workspace-functional-exploration/v1', profile, source, scope,
          snapshot: 'wiki-write.py snapshot 的 snapshot 物件', report: '完整 synthesis Markdown',
          coverage: { '<Repo 相對 Group 路徑；單一 Repo 使用 .>': '該 Repo 的完整 coverage JSON 物件' } };
        spec.prompt += `\n\n功能探索保存綁定：scopeId 是 ${binding.slice(0, 16)}；固定的計畫格式為 ${JSON.stringify(plan)}。` +
          'coverage 的 key 必須涵蓋所選範圍每個 Repo；report 須有 synthesis frontmatter、來源引用已納入 coverage 的檔案，並有一個保留原文的 user-notes 區塊。若引用目錄，目錄內所有計入摘要的檔案均須在 coverage 中，否則請改列個別來源檔案。保存程式會填入或核對 source_digest，並附上各 Repo 的覆蓋狀態；重用舊報告時可移除過時的 source_digest，讓程式重算。' +
          `將計畫 JSON 寫在來源 Repo 外的暫存檔，再以 Python -X utf8 -I -B 執行 ${JSON.stringify(helper)}，` +
          `參數依序為 --root ${JSON.stringify(spec.root)} --manifest-sha256 ${JSON.stringify(installation.marker.sha256)} ` +
          `--binding ${JSON.stringify(binding)} --plan <暫存計畫絕對路徑>。不得改用其他程式提交。`;
      }
      if (card.id === 'ba-verification') {
        const group = current.mode === 'group';
        const selected = group ? resolveReviewerRepository(inputs['ba-verification.repo'] ?? '', current.repositories)?.path : spec.root;
        if (!selected) throw new Error('請為 BA 驗證選擇一個目前工作區的 Repo。');
        const repository = await realpath(selected);
        const gitMarker = await lstat(path.join(repository, '.git'));
        if (!sameLocalPath(repository, selected) || gitMarker.isSymbolicLink() || (!gitMarker.isFile() && !gitMarker.isDirectory()) ||
            (group && !sameLocalPath(path.dirname(repository), spec.root))) {
          throw new Error('BA 驗證的來源須為目前工作區中已核對的 Repo。');
        }
        const document = inputs['ba-verification.document'].trim();
        const save = inputs['ba-verification.destination'] === '保存 Wiki';
        spec.prompt += `\nBA 驗證的來源 Repo 固定為 ${JSON.stringify(repository)}。相對 BA 路徑以此 Repo 為基準。`;
        spec.writableRoots = [helperRuntime];
        spec.ba = { root: spec.root, source: repository, document, save, installation };
      }
      if (card.id === 'ingest') {
        const coverage = localWikiCoveragePlan({ ...spec, source: { kind: 'skill' as const, ...request } });
        if (coverage.full) spec.prompt += `\n\n本次要求完整所選來源的 coverage。以 ingest-coverage.py inventory 明確傳 --root ${JSON.stringify(spec.root)} 與範圍參數 ${JSON.stringify(coverage.scopeArgs)}；` +
          `${request.inputs['ingest.mode'] === '批次' ? '批次寫入階段' : '互動預覽並經使用者確認後的寫入階段'}依 helper 介面保存至 ${JSON.stringify(coverage.ledger)}。` +
          `每檔保存處置及引用後，用 validate --root ${JSON.stringify(spec.root)} --ledger ${JSON.stringify(coverage.ledger)} 與相同範圍參數核對；不得用其他 Repo 或其他 ledger 的成功取代本次檢查。`;
      }
    }
    return spec;
  }

  private onWorkspaceFoldersChanged(): void {
    for (const close of this.baChatClosers ?? []) close();
    this.reviewWatcher?.dispose(); this.reviewWatcherRoot = undefined;
    if (this.reviewRefreshTimer) clearTimeout(this.reviewRefreshTimer);
    this.projectEnvironmentSnapshots?.clear();
    this.skillBranchReads?.clear();
    this.reviewerNativeRepositories = [];
    this.reviewerWorkspaceFolders = undefined;
    this.bmad?.setContext(undefined, undefined, false);
    this.projectContext = undefined;
    this.invalidateProjectRoot();
    this.skillsEnvironmentGeneration++;
    this.workspaceMatch = { status: 'checking', repositories: [] };
    this.workflowKitRefreshGeneration++;
    this.repositoryScanAbort?.abort();
    this.repositoryScanAbort = undefined;
    this.repositoryScan = { status: 'idle', checkedDirectories: 0, repositories: [], errors: [], excludes: DEFAULT_SCAN_EXCLUDES };
    this.inventoryGeneration++;
    this.workspaceFoldersGeneration++;
    this.localRepositoryScanGeneration++;
    this.pendingWorkspaceRefresh = true;
    this.refreshAbort?.abort(); this.requestGeneration++;
    if (this.busy || this.repositoryOperationInProgress) { this.sendSnapshot(); return; }
    this.groupRoot = undefined;
    this.workspaceRootError = '正在辨識目前 VSCode 工作區…';
    this.localRepositoryStates = {};
    this.localRepositoriesKey = undefined;
    this.sendSnapshot();
  }

  private inventoryRevision(): string {
    return `${this.workspaceFoldersGeneration ?? 0}:${this.gitRepositories?.inventoryRevision ?? 0}:${this.inventoryRefreshEpoch ?? 0}`;
  }

  private refreshInventory(force = false): Promise<void> {
    if (force) this.inventoryRefreshEpoch = (this.inventoryRefreshEpoch ?? 0) + 1;
    const revision = this.inventoryRevision();
    if (this.inventoryTask?.revision === revision) return this.inventoryTask.task;
    const task = this.refreshInventoryNow(revision);
    const entry = { revision, task };
    this.inventoryTask = entry;
    void task.finally(() => { if (this.inventoryTask === entry) this.inventoryTask = undefined; }).catch(() => undefined);
    return task;
  }

  private async refreshInventoryNow(revision: string): Promise<void> {
    if (this.disposed || getWorkspaceCapabilities(vscode.workspace?.workspaceFolders).isVirtualWorkspace) return;
    const generation = this.inventoryGeneration = (this.inventoryGeneration ?? 0) + 1;
    const openedFolders = (vscode.workspace.workspaceFolders ?? []).filter(folder => folder.uri.scheme === 'file').map(folder => folder.uri.fsPath);
    try {
      const [inventory, folders] = await Promise.all([
        this.gitRepositories?.getInventory().then(repositories => ({ repositories }), error => ({ repositories: [] as ScannedRepository[], error }))
          ?? Promise.resolve({ repositories: [] as ScannedRepository[] }),
        Promise.all(openedFolders.map(folder => realpath(folder).catch(() => folder)))
      ]);
      if (this.disposed) return;
      const current = this.inventoryRevision();
      if (current !== revision) {
        if (this.reviewerWorkspaceFolders?.inventoryRevision !== current) await this.refreshInventory();
        return;
      }
      if (generation !== this.inventoryGeneration) return;
      this.reviewerWorkspaceFolders = { signature: JSON.stringify(openedFolders), folders, inventoryRevision: revision };
      const registered = inventory.repositories;
      this.reviewerNativeRepositories = registered;
      const localInventory = new Map((this.repositoryScan?.repositories ?? []).map(repository => [localPathKey(repository.path), repository]));
      for (const repository of registered) localInventory.set(localPathKey(repository.path), repository);
      this.localWorkspaceRepositories = [...localInventory.values()].sort((a, b) => a.path.localeCompare(b.path));
      if ('error' in inventory) this.session.log?.record({ feature: 'projects', action: 'repositoryInventory', result: 'error', message: readableError(inventory.error) });
      this.sendSnapshot();
    } catch (error) {
      if (generation !== this.inventoryGeneration || this.disposed || revision !== this.inventoryRevision()) return;
      this.reviewerNativeRepositories = [];
      this.sendSnapshot();
      this.session.log?.record({ feature: 'projects', action: 'repositoryInventory', result: 'error', message: readableError(error) });
    }
  }

  private async scanRepositories(resume = false): Promise<void> {
    if (!this.gitRepositories) throw new Error('Git 版控服務尚未載入。');
    const root = this.projectContext?.root;
    if (!root) throw new Error(this.projectContext?.error ?? '請先開啟或選擇專案資料夾。');
    if (this.repositoryScanAbort && !this.repositoryScanAbort.signal.aborted && this.repositoryScan.status === 'scanning') return;
    const controller = new AbortController();
    this.repositoryScanAbort = controller;
    const workspaceGeneration = this.workspaceFoldersGeneration;
    let lastProgress = 0;
    this.repositoryScan = resume ? { ...this.repositoryScan, status: 'scanning', canResume: false } : { status: 'scanning', checkedDirectories: 0, repositories: [], errors: [], excludes: DEFAULT_SCAN_EXCLUDES };
    this.sendSnapshot();
    try {
      const result = await this.gitRepositories.scanWorkspace(controller.signal, state => {
        if (this.disposed || this.repositoryScanAbort !== controller || workspaceGeneration !== this.workspaceFoldersGeneration) return;
        this.repositoryScan = state;
        if (Date.now() - lastProgress > 200 || state.status !== 'scanning') { lastProgress = Date.now(); this.sendSnapshot(); }
      }, [root], resume);
      if (this.disposed || this.repositoryScanAbort !== controller || workspaceGeneration !== this.workspaceFoldersGeneration) return;
      this.repositoryScan = result;
      await this.refreshInventory(true);
      await this.syncSidebarState?.();
      this.session.log?.record({ feature: 'projects', action: 'repositoryScanResult', result: result.status === 'cancelled' ? 'cancelled' : result.status === 'error' ? 'error' : 'success', message: `找到 ${result.repositories.length} 個 Repo，${result.errors.length} 個掃描錯誤。` });
    } catch (error) {
      if (this.repositoryScanAbort !== controller || workspaceGeneration !== this.workspaceFoldersGeneration) return;
      this.repositoryScan = { ...this.repositoryScan, status: controller.signal.aborted ? 'cancelled' : 'error', errors: [...this.repositoryScan.errors, { path: '', message: readableError(error) }] };
    } finally { if (this.repositoryScanAbort === controller) { this.repositoryScanAbort = undefined; this.sendSnapshot(); } }
  }

  private repositoryStateKey(
    connectedScope: ConnectedScope | '',
    root: string | undefined,
    projects: readonly GitLabProject[]
  ): string | undefined {
    if (!root) return undefined;
    return `${connectedScope}\0${root}\0${projects.map((project) => `${project.id}:${project.path}`).join('\0')}`;
  }

  private async refreshLocalRepositoryStates(
    root: string,
    projects: readonly GitLabProject[],
    connectedScope: ConnectedScope,
    repositoryKey: string,
    projectOperations = false,
    signal?: AbortSignal
  ): Promise<void> {
    if (signal?.aborted) return;
    // Project downloads and the Group summary inspect the same selected root.
    // Reuse the already verified scan instead of issuing another set of stats.
    if (!projectOperations && repositoryKey === this.projectRepositoriesKey && this.cloneRoot && sameLocalPath(root, this.cloneRoot)) {
      this.localRepositoryStates = this.projectLocalRepositoryStates;
      this.localRepositoriesKey = repositoryKey;
      this.sendSnapshot();
      return;
    }
    const generation = projectOperations
      ? this.projectRepositoryScanGeneration = (this.projectRepositoryScanGeneration ?? 0) + 1 : ++this.localRepositoryScanGeneration;
    let layout: Awaited<ReturnType<typeof resolveLocalRepositoryLayout>> | undefined;
    try { layout = await resolveLocalRepositoryLayout(root, projects, projectRemoteMatches, signal); }
    catch { if (signal?.aborted) return; }
    const states = await mapWithConcurrency(projects, 4, async (project) => {
      try {
        if (signal?.aborted) return [project.id, { path: '', state: 'unsafe' as const }] as const;
        if (!layout) return [project.id, { path: '', state: 'unsafe' as const }] as const;
        const localPath = layout.destinations.get(project.id)!;
        return [project.id, { path: localPath, state: await localRepositoryStateAsync(root, localPath, project.id === layout.rootProjectId) }] as const;
      } catch {
        return [project.id, { path: '', state: 'unsafe' as const }] as const;
      }
    });
    const currentRoot = projectOperations ? this.cloneRoot : this.groupRoot;
    if (signal?.aborted || this.disposed || generation !== (projectOperations ? this.projectRepositoryScanGeneration : this.localRepositoryScanGeneration) || connectedScope !== this.connectedScopeKey() ||
      repositoryKey !== this.repositoryStateKey(connectedScope, currentRoot, this.projects)) return;
    if (projectOperations) {
      this.projectLocalRepositoryStates = Object.fromEntries(states); this.projectRepositoriesKey = repositoryKey;
    } else {
      this.localRepositoryStates = Object.fromEntries(states); this.localRepositoriesKey = repositoryKey;
    }
    this.sendSnapshot();
  }

  private async selectIssueBoard(boardId: number, connectedScope: string, mode?: 'continue' | 'cancel'): Promise<void> {
    const group = this.session.selectedGroup;
    const currentScope = this.connectedScopeKey();
    if (!group || !currentScope || connectedScope !== currentScope || !Number.isSafeInteger(boardId) || boardId <= 0) return;
    if (mode === 'cancel') {
      if (this.selectedIssueBoardId !== boardId || this.issueBoardContent?.connectedScope !== currentScope) return;
      this.issueBoardAbort?.abort();
      this.issueBoardContent = { ...this.issueBoardContent, status: this.issueBoardContent.complete ? 'ready' : 'partial', pausedReason: '已取消；已確認的 Issue 與續傳位置保留。' };
      this.sendSnapshot(); return;
    }
    if (!this.groupIssueBoards.some((board) => board.id === boardId)) return;
    this.issueBoardAbort?.abort();
    this.selectedIssueBoardId = boardId;
    if (this.refreshTask) return;
    const generation = ++this.issueBoardGeneration;
    await this.loadIssueBoardContent(group.full_path, boardId, generation, currentScope);
  }

  private async loadIssueBoardContent(groupPath: string, boardId: number, generation: number, connectedScope?: string, forceNetwork = false): Promise<void> {
    if (!connectedScope) return;
    this.issueBoardAbort?.abort();
    const controller = new AbortController();
    this.issueBoardAbort = controller;
    const connectionEpoch = this.session.connectionEpoch;
    const matchesCurrentSelection = (): boolean => !this.disposed && generation === this.issueBoardGeneration &&
      connectionEpoch === this.session.connectionEpoch && connectedScope === this.connectedScopeKey() && this.session.selectedGroup?.full_path === groupPath &&
      this.selectedIssueBoardId === boardId && !controller.signal.aborted;
    if (!matchesCurrentSelection()) return;
    const username = this.currentUser?.username ?? '';
    if (!username) return;
    const fresh = () => ({ connectedScope, connectionEpoch, groupPath, boardId, username, issueIds: new Set<number>(), complete: false, updatedAt: Date.now(), cursor: undefined as GitLabBoardMembershipCursor | undefined });
    let progress = this.issueBoardLoad;
    if (!progress || forceNetwork || progress.connectedScope !== connectedScope || progress.connectionEpoch !== connectionEpoch || progress.groupPath !== groupPath || progress.boardId !== boardId || progress.username !== username || progress.complete && Date.now() - progress.updatedAt >= 60_000) progress = fresh();
    this.issueBoardLoad = progress;
    const publish = (status: NonNullable<WorkspaceSnapshot['issueBoardContent']>['status'], pausedReason?: string, error?: string): void => {
      if (!matchesCurrentSelection()) return;
      this.issueBoardContent = { boardId, connectedScope, issueIds: [...progress!.issueIds], loadedCount: progress!.issueIds.size, complete: progress!.complete, status, ...(pausedReason ? { pausedReason } : {}), ...(error ? { error } : {}) };
      this.sendSnapshot();
    };
    publish('loading');
    const budget = new GitLabRequestBudget({ requests: 20, bytes: 16 * 1024 * 1024, timeoutMs: 30_000 });
    try {
      const issueIds = await this.session.cachedRead<number[]>(
        groupBoardReadKey(this.session.selectedGroup!.id, boardId, 'assigned', username),
        async (readClient, cacheSignal = controller.signal) => {
          const client = readClient.withRequestBudget?.(budget) ?? readClient;
          // Keep the existing complete-result cache contract for older adapters.
          // Partial batches throw and remain solely in this selection checkpoint.
          if (!client.listGroupBoardIssueMembershipsPage) return client.listAssignedGroupBoardIssueIds(groupPath, boardId, username);
          if (progress!.complete) { progress = fresh(); if (matchesCurrentSelection()) this.issueBoardLoad = progress; publish('loading'); }
          for (let pages = 0; pages < 20; pages++) {
            const page = await client.listGroupBoardIssueMembershipsPage(groupPath, boardId, progress!.cursor, username);
            if (cacheSignal.aborted) throw cacheSignal.reason ?? Object.assign(new Error('Read cancelled.'), { name: 'AbortError' });
            if (!page.complete && !page.nextCursor) throw new Error('GitLab Board 回傳不完整的續傳位置。');
            for (const item of page.items) progress!.issueIds.add(item.issueId);
            progress!.cursor = page.nextCursor; progress!.complete = page.complete; progress!.updatedAt = Date.now();
            publish(page.complete ? 'ready' : 'loading');
            if (page.complete) return [...progress!.issueIds];
          }
          throw new GitLabBudgetExceededError('requests');
        },
        // SWR can retain an older complete value after a forced refresh pauses.
        // A saved cursor must continue that new snapshot rather than read it.
        { signal: controller.signal, force: forceNetwork || progress.cursor !== undefined }
      );
      if (!matchesCurrentSelection()) return;
      progress.issueIds = new Set(issueIds); progress.cursor = undefined; progress.complete = true; progress.updatedAt = Date.now();
      publish('ready');
    } catch (error) {
      if (!matchesCurrentSelection()) return;
      if (error instanceof GitLabBudgetExceededError || budget.signal.aborted) publish('partial', error instanceof GitLabBudgetExceededError ? error.message : '本批已達時間上限；已確認的 Issue 與續傳位置保留。');
      else {
        const message = readableError(error);
        publish(progress.issueIds.size || progress.cursor ? 'partial' : 'error', '已保留載入位置，可繼續重試。', message);
        this.noteOutcome({ status: 'failed', error: message });
      }
    } finally {
      budget.dispose();
      if (this.issueBoardAbort === controller) this.issueBoardAbort = undefined;
    }
  }

  private loadIssueGraph(connectedScope: string, forceNetwork = false, nodeIds?: string[], loadBoards = false): Promise<void> {
    if (this.issueGraphRead?.scope === connectedScope && !this.issueGraphAbort?.signal.aborted) {
      if (nodeIds?.length || loadBoards) {
        const cancellation = this.graphReadCancellation;
        return this.issueGraphRead.task.then(() => cancellation === this.graphReadCancellation ? this.loadIssueGraph(connectedScope, false, nodeIds, loadBoards) : undefined);
      }
      return this.issueGraphRead.task;
    }
    if (!forceNetwork && !nodeIds?.length && !loadBoards && !this.issueGraphStale && this.issueGraph?.connectedScope === connectedScope && this.issueGraph.status === 'ready' && this.issueGraph.roots.length >= Math.min(this.issues.length, this.issueGraphRootLimit ?? 100)) return Promise.resolve();
    const task = this.loadIssueGraphNow(connectedScope, forceNetwork, nodeIds, loadBoards);
    const read = { scope: connectedScope, task }; this.issueGraphRead = read;
    return task.finally(() => { if (this.issueGraphRead === read) this.issueGraphRead = undefined; });
  }

  private async loadIssueGraphNow(connectedScope: string, forceNetwork = false, requestedNodeIds: string[] = [], loadBoards = false): Promise<void> {
    const group = this.session.selectedGroup;
    const currentScope = this.connectedScopeKey();
    if (this.disposed || !group || !this.session.baseUrl || connectedScope !== currentScope || !this.currentUser) return;
    this.issueGraphVisible = true;
    const priorGraph = !forceNetwork && this.issueGraph?.connectedScope === connectedScope ? this.issueGraph : undefined;
    if (!priorGraph) { this.graphBoardMemberships = new Map(); this.graphBoardLoads = new Map(); this.graphRelationLoads = new Map(); if (forceNetwork) this.issueGraphRootLimit = 100; }
    this.graphBoardMemberships ??= new Map();
    this.graphBoardLoads ??= new Map();
    this.graphRelationLoads ??= new Map();
    const budget = new GitLabRequestBudget({ requests: 20, bytes: 16 * 1024 * 1024, timeoutMs: 30_000 });
    try {
    const requested = new Set(requestedNodeIds.filter(id => typeof id === 'string' && id.length < 2048 && priorGraph?.nodes.find(node => node.id === id)?.relationsStatus !== 'ready').slice(0, 20));
    this.issueGraphStale = false;
    this.issueGraphAbort?.abort();
    if (this.issueGraphPublishTimer) clearTimeout(this.issueGraphPublishTimer);
    this.issueGraphPublishTimer = undefined;
    const controller = new AbortController();
    this.issueGraphAbort = controller;
    this.issueGraphRequestedScope = connectedScope;
    const generation = ++this.issueGraphGeneration;
    const loadingGraph = priorGraph ? { ...priorGraph } : this.emptyIssueGraph(connectedScope);
    loadingGraph.status = 'loading';
    this.issueGraph = loadingGraph;
    this.issueGraphVersion++;
    this.snapshotGraphScope = undefined;
    this.sendSnapshot();
    this.snapshotGraphScope = connectedScope;
    this.post({ type: 'issueGraphChanged', connectedScope, version: this.issueGraphVersion, graph: loadingGraph });
    const isCurrent = (): boolean => !this.disposed && generation === this.issueGraphGeneration &&
      connectedScope === this.connectedScopeKey() && this.session.selectedGroup?.id === group.id && !controller.signal.aborted;
    if (loadBoards) {
      const existingBoardRead = this.workspaceSectionReads?.get('boards');
      const boardRead = this.ensureWorkspaceSection('boards', connectedScope);
      const boardController = this.workspaceSectionAborts.get('boards');
      const cancelBoardRead = (): void => {
        if (boardController && this.workspaceSectionAborts.get('boards') === boardController) boardController.abort();
      };
      const ownsBoardRead = boardController && existingBoardRead?.controller !== boardController;
      if (ownsBoardRead) controller.signal.addEventListener('abort', cancelBoardRead, { once: true });
      try { await boardRead; }
      finally { controller.signal.removeEventListener('abort', cancelBoardRead); }
      if (!isCurrent()) return;
    }
    let client: GitLabClient;
    try {
      client = await this.session.getClient();
      client = client.withReadSignal?.(controller.signal) ?? client;
      client = client.withRequestBudget?.(budget) ?? client;
    } catch (error) {
      if (!isCurrent()) return;
      const graph = this.emptyIssueGraph(connectedScope);
      graph.status = 'error';
      graph.errors = [readableError(error)];
      this.issueGraph = graph;
      this.issueGraphVersion++;
      this.post({ type: 'issueGraphChanged', connectedScope, version: this.issueGraphVersion, graph });
      return;
    }
    if (!isCurrent()) return;

    const projectById = new Map(this.projects.map((project) => [project.id, project]));
    // A page of assigned Issues can reference projects outside the first project
    // page. Keep those roots visible without downloading the whole Group first.
    for (const issue of this.issues) if (!projectById.has(issue.project_id)) {
      let namespace = `project-${issue.project_id}`;
      try {
        const target = new URL(issue.web_url), base = new URL(this.session.baseUrl!);
        if (target.origin === base.origin) namespace = target.pathname.split('/-/issues/')[0].slice(base.pathname.replace(/\/$/, '').length).replace(/^\/+/, '') || namespace;
      } catch { /* The project ID remains a stable root identity. */ }
      projectById.set(issue.project_id, { id: issue.project_id, name: namespace.split('/').at(-1)!, path: namespace.split('/').at(-1)!, path_with_namespace: namespace, web_url: '', http_url_to_repo: '' });
    }
    const boardIdsByGraphNodeId = new Map<string, Set<number>>();
    const graph = this.emptyIssueGraph(connectedScope);
    const nodeById = new Map<string, IssueGraphNode>((priorGraph?.nodes ?? []).map(node => [node.id, { ...node, labels: [...node.labels], boardIds: [...node.boardIds] }]));
    const edgeById = new Map<string, NonNullable<IssueGraphSnapshot['edges'][number]>>((priorGraph?.edges ?? []).map(edge => [edge.id, edge]));
    graph.boardIssueIds = { ...priorGraph?.boardIssueIds };
    for (const [boardId, memberships] of this.graphBoardMemberships) for (const membership of memberships) {
      if (membership.projectId === undefined || membership.iid === undefined) continue;
      const projectPath = projectById.get(membership.projectId)?.path_with_namespace ?? `project-${membership.projectId}`;
      const nodeId = issueGraphNodeKey(membership.projectId, projectPath, membership.iid);
      const ids = boardIdsByGraphNodeId.get(nodeId) ?? new Set<number>(); ids.add(boardId); boardIdsByGraphNodeId.set(nodeId, ids);
    }
    const errors = new Set<string>();
    let budgetReached = false;
    const reachedBudget = (error: unknown): boolean => {
      if (!(error instanceof GitLabBudgetExceededError) && !budget.signal.aborted) return false;
      budgetReached = true;
      errors.add(error instanceof GitLabBudgetExceededError ? error.message : '本批圖譜載入已達時間上限，已保留資料與可續傳位置。');
      return true;
    };
    const budgeted = (readClient: GitLabClient): GitLabClient => readClient.withRequestBudget?.(budget) ?? readClient;
    const publishedNodeSignatures = new Map<string, string>();
    const publishedEdgeSignatures = new Map<string, string>();
    const publishedRoots = new Set<string>();
    const publishedBoardIssues = new Map<number, string>();
    const publishedBoardStatuses = new Map<number, string>();
    const publishNow = (): void => {
      if (!isCurrent()) return;
      graph.roots = [...graph.roots];
      graph.nodes = [...nodeById.values()];
      graph.edges = [...edgeById.values()];
      graph.errors = [...errors];
      graph.updatedAt = Date.now();
      const upsertNodes: IssueGraphNode[] = [];
      for (const node of graph.nodes) {
        const signature = JSON.stringify(node);
        if (publishedNodeSignatures.get(node.id) !== signature) upsertNodes.push({ ...node, sourceIds: [...node.sourceIds], labels: [...node.labels], assignees: [...node.assignees], boardIds: [...node.boardIds] });
        publishedNodeSignatures.set(node.id, signature);
      }
      const removeNodeIds = [...publishedNodeSignatures.keys()].filter((id) => !nodeById.has(id));
      for (const id of removeNodeIds) publishedNodeSignatures.delete(id);
      const upsertEdges: NonNullable<IssueGraphSnapshot['edges']> = [];
      for (const edge of graph.edges) {
        const signature = JSON.stringify(edge);
        if (publishedEdgeSignatures.get(edge.id) !== signature) upsertEdges.push({ ...edge });
        publishedEdgeSignatures.set(edge.id, signature);
      }
      const removeEdgeIds = [...publishedEdgeSignatures.keys()].filter((id) => !edgeById.has(id));
      for (const id of removeEdgeIds) publishedEdgeSignatures.delete(id);
      const addRootIds = graph.roots.filter((id) => !publishedRoots.has(id));
      const currentRoots = new Set(graph.roots);
      const removeRootIds = [...publishedRoots].filter((id) => !currentRoots.has(id));
      for (const id of removeRootIds) publishedRoots.delete(id);
      for (const id of addRootIds) publishedRoots.add(id);
      const boardIssueIds: Record<number, number[]> = {};
      for (const [idText, ids] of Object.entries(graph.boardIssueIds)) {
        const id = Number(idText);
        const signature = JSON.stringify(ids);
        if (publishedBoardIssues.get(id) !== signature) boardIssueIds[id] = [...ids];
        publishedBoardIssues.set(id, signature);
      }
      const removeBoardIds = [...publishedBoardIssues.keys()].filter((id) => !Object.hasOwn(graph.boardIssueIds, id));
      for (const id of removeBoardIds) publishedBoardIssues.delete(id);
      const boardStatus: typeof graph.boardStatus = {};
      for (const [idText, status] of Object.entries(graph.boardStatus)) {
        const id = Number(idText);
        const signature = JSON.stringify(status);
        if (publishedBoardStatuses.get(id) !== signature) boardStatus[id] = { ...status };
        publishedBoardStatuses.set(id, signature);
      }
      const removeBoardStatusIds = [...publishedBoardStatuses.keys()].filter((id) => !Object.hasOwn(graph.boardStatus, id));
      for (const id of removeBoardStatusIds) publishedBoardStatuses.delete(id);
      this.issueGraph = graph;
      this.issueGraphVersion++;
      this.post({ type: 'issueGraphPatch', connectedScope, version: this.issueGraphVersion, upsertNodes, removeNodeIds,
        upsertEdges, removeEdgeIds, addRootIds, removeRootIds, boardIssueIds, removeBoardIds,
        boardStatus, removeBoardStatusIds, status: graph.status, errors: [...graph.errors], updatedAt: graph.updatedAt });
    };
    const publish = (status = graph.status, immediate = false): void => {
      if (!isCurrent()) return;
      graph.status = status;
      if (immediate) {
        if (this.issueGraphPublishTimer) clearTimeout(this.issueGraphPublishTimer);
        this.issueGraphPublishTimer = undefined;
        publishNow();
      } else if (!this.issueGraphPublishTimer) {
        this.issueGraphPublishTimer = setTimeout(() => {
          this.issueGraphPublishTimer = undefined;
          publishNow();
        }, 100);
      }
    };
    const addNode = (incoming: IssueGraphNode): IssueGraphNode => {
      const previous = nodeById.get(incoming.id);
      const labels = new Map((previous?.labels ?? []).map((label) => [label.name, label]));
      for (const label of incoming.labels) {
        const old = labels.get(label.name);
        labels.set(label.name, old ? { ...old, ...label, color: label.color ?? old.color, textColor: label.textColor ?? old.textColor } : label);
      }
      const merged: IssueGraphNode = {
        ...previous,
        ...incoming,
        kind: incoming.kind,
        sourceIds: [...new Set([...(previous?.sourceIds ?? []), ...incoming.sourceIds])],
        isRoot: !!previous?.isRoot || incoming.isRoot,
        assignedToMe: !!previous?.assignedToMe || incoming.assignedToMe,
        labels: [...labels.values()],
        assignees: incoming.assignees.length ? incoming.assignees : previous?.assignees ?? [],
        boardIds: [...new Set([...(previous?.boardIds ?? []), ...incoming.boardIds, ...(boardIdsByGraphNodeId.get(incoming.id) ?? [])])],
        relationsStatus: incoming.relationsStatus === 'idle' && previous?.relationsStatus === 'ready' ? 'ready' : incoming.relationsStatus ?? previous?.relationsStatus
      };
      nodeById.set(merged.id, merged);
      return merged;
    };
    const addEdge = (source: string, target: string, type: 'parent' | 'relates_to' | 'blocks'): void => {
      const edge = issueGraphEdge(source, target, type);
      if (edge) edgeById.set(edge.id, edge);
    };
    const projectPathFor = (projectId: number | undefined, workItem: GitLabGraphWorkItem): string =>
      workItem.project?.fullPath ?? workItem.namespace?.fullPath ??
      (projectId !== undefined ? projectById.get(projectId)?.path_with_namespace : undefined) ?? group.full_path;
    const materializeWorkItem = (
      item: GitLabGraphWorkItem,
      relation: 'parent' | 'child' | 'linked'
    ): IssueGraphNode => {
      const projectId = gitLabGlobalIdNumber(item.project?.id);
      const namespacePath = projectPathFor(projectId, item);
      const typeName = item.workItemType?.name?.toLocaleLowerCase();
      const kind = !projectId || typeName?.includes('epic') ? 'epic' :
        typeName?.includes('task') || (relation === 'child' && !typeName?.includes('issue')) ? 'task' : 'issue';
      const assignees = item.widgets?.flatMap((widget) => widget.assignees?.nodes ?? []) ?? [];
      return {
        id: issueGraphNodeKey(projectId, namespacePath, item.iid),
        sourceIds: [`GraphQL:WorkItem:${item.id}`],
        kind,
        namespacePath,
        iid: String(item.iid),
        title: item.title ?? item.name ?? `Work Item #${item.iid}`,
        state: item.state?.toLocaleLowerCase().includes('closed') ? 'closed' : item.state?.toLocaleLowerCase() ?? 'unknown',
        projectId,
        projectPath: projectId !== undefined ? namespacePath : undefined,
        webUrl: item.webUrl ?? undefined,
        labels: item.widgets?.flatMap((widget) => widget.labels?.nodes ?? []) ?? [],
        assignees,
        boardIds: [],
        assignedToMe: assignees.some((assignee) => gitLabGlobalIdNumber(assignee.id) === this.currentUser?.id),
        isRoot: false,
        relationsStatus: 'idle'
      };
    };

    for (const issue of this.issues.slice(0, this.issueGraphRootLimit ?? 100)) {
      const project = projectById.get(issue.project_id);
      if (!project || !Number.isSafeInteger(issue.iid) || issue.iid <= 0) continue;
      const node = addNode({
        id: issueGraphNodeKey(issue.project_id, project.path_with_namespace, issue.iid),
        sourceIds: [`REST:Issue:${issue.id}`],
        kind: 'issue',
        namespacePath: project.path_with_namespace,
        iid: String(issue.iid),
        title: issue.title,
        state: issue.state,
        projectId: issue.project_id,
        projectPath: project.path_with_namespace,
        webUrl: issue.web_url,
        labels: (issue.labels ?? []).map((name) => ({ name })),
        assignees: issue.assignees ?? (issue.assignee ? [issue.assignee] : []),
        boardIds: [],
        assignedToMe: true,
        isRoot: true,
        relationsStatus: requested.has(issueGraphNodeKey(issue.project_id, project.path_with_namespace, issue.iid)) ? 'loading' : nodeById.get(issueGraphNodeKey(issue.project_id, project.path_with_namespace, issue.iid))?.relationsStatus ?? 'idle'
      });
      if (!graph.roots.includes(node.id)) graph.roots.push(node.id);
    }

    const boardsToLoad = loadBoards ? this.groupIssueBoards.filter(board => !this.graphBoardLoads.get(board.id)?.complete)
      .sort((first, second) => Number(!this.graphBoardLoads.get(first.id)?.cursor) - Number(!this.graphBoardLoads.get(second.id)?.cursor)
        || Number(priorGraph?.boardStatus[first.id]?.status === 'error') - Number(priorGraph?.boardStatus[second.id]?.status === 'error')) : [];
    graph.boardStatus = Object.fromEntries(this.groupIssueBoards.map(board => [board.id, priorGraph?.boardStatus[board.id] ?? { status: boardsToLoad.some(item => item.id === board.id) ? 'loading' : 'idle' }]));
    if (!graph.roots.length) {
      publish('ready', true);
      return;
    }
    publish('loading');

    const jobs: Array<() => Promise<void>> = [];
    if (boardsToLoad.length) jobs.push(async () => {
      let pages = 0;
      for (const board of boardsToLoad) {
        if (!isCurrent() || budgetReached || pages >= 20) break;
        do {
          try {
            const progress = this.graphBoardLoads.get(board.id);
            // Board checkpoints belong to this graph snapshot. Keep the completed
            // prefix here rather than caching cursors as separate read entries.
            const page = client.listGroupBoardIssueMembershipsPage
              ? await client.listGroupBoardIssueMembershipsPage(group.full_path, board.id, progress?.cursor)
              : { items: await client.listGroupBoardIssueMemberships(group.full_path, board.id), complete: true, updatedAt: new Date().toISOString() };
            if (!isCurrent()) return;
            if (!page.complete && !page.nextCursor) throw new Error('GitLab Board 回傳不完整的續傳位置。');
            pages++;
            const merged = new Map((this.graphBoardMemberships.get(board.id) ?? []).map(item => [item.issueId, item]));
            for (const item of page.items) merged.set(item.issueId, item);
            const memberships = [...merged.values()];
            this.graphBoardMemberships.set(board.id, memberships);
            this.graphBoardLoads.set(board.id, { cursor: page.nextCursor, complete: page.complete });
            graph.boardIssueIds[board.id] = memberships.map((item) => item.issueId);
            graph.boardStatus[board.id] = { status: page.complete ? 'ready' : 'partial' };
            for (const membership of page.items) {
            if (membership.projectId === undefined || membership.iid === undefined) continue;
            const projectPath = projectById.get(membership.projectId)?.path_with_namespace ?? `project-${membership.projectId}`;
            const nodeId = issueGraphNodeKey(membership.projectId, projectPath, membership.iid);
            const boardIds = boardIdsByGraphNodeId.get(nodeId) ?? new Set<number>();
            boardIds.add(board.id);
            boardIdsByGraphNodeId.set(nodeId, boardIds);
            const node = nodeById.get(nodeId);
            if (node && !node.boardIds.includes(board.id)) node.boardIds.push(board.id);
            }
            publish('loading');
            if (page.complete) break;
          } catch (error) {
            if (!isCurrent()) return;
            if (reachedBudget(error)) break;
            const message = readableError(error);
            graph.boardStatus[board.id] = { status: 'error', error: message };
            errors.add(`${board.name}: ${message}`);
            break;
          }
        } while (isCurrent() && !budgetReached && pages < 20);
      }
      if (pages >= 20 && boardsToLoad.some(board => !this.graphBoardLoads.get(board.id)?.complete)) {
        budgetReached = true;
        errors.add('本批已保留 20 頁 Board 資料；可繼續載入看板色彩。');
      }
    });

    const userId = this.currentUser.id;
    const capabilities = this.session.issueCapabilities;
    const relationIssues = this.issues.filter(issue => requested.has(issueGraphNodeKey(issue.project_id, projectById.get(issue.project_id)?.path_with_namespace ?? '', issue.iid)));
    for (const node of priorGraph?.nodes ?? []) {
      if (!requested.has(node.id) || node.projectId === undefined || node.kind !== 'issue' || relationIssues.some(issue => issue.project_id === node.projectId && String(issue.iid) === node.iid)) continue;
      relationIssues.push({ id: 0, project_id: node.projectId, iid: Number(node.iid), title: node.title, state: node.state, labels: node.labels.map(label => label.name), web_url: node.webUrl ?? '' } as GitLabIssue);
      if (!projectById.has(node.projectId)) projectById.set(node.projectId, { id: node.projectId, name: node.namespacePath, path: node.namespacePath.split('/').at(-1)!, path_with_namespace: node.namespacePath, web_url: '', http_url_to_repo: '' });
    }
    const fallbackLabels = new Set(relationIssues.map((issue) => issue.project_id));
    for (const projectId of fallbackLabels) {
      const project = projectById.get(projectId);
      if (!project) continue;
      jobs.push(async () => {
        try {
          if (budgetReached || !isCurrent()) return;
          const labels = await this.session.cachedRead(`project/${projectId}/labels`, (readClient) => budgeted(readClient).listProjectLabels(projectId), { signal: controller.signal, force: forceNetwork });
          if (!isCurrent()) return;
          const byName = new Map(labels.map((label) => [label.name, label]));
          for (const issue of this.issues.filter((item) => item.project_id === projectId)) {
            const key = issueGraphNodeKey(issue.project_id, project.path_with_namespace, issue.iid);
            const node = nodeById.get(key);
            if (!node) continue;
            node.labels = node.labels.map((label) => {
              const detail = byName.get(label.name);
              return detail ? { name: detail.name, color: detail.color, textColor: detail.text_color } : label;
            });
          }
        } catch (error) {
          if (isCurrent() && !reachedBudget(error)) errors.add(`無法載入 ${project.path_with_namespace} 的 Label 色彩：${readableError(error)}`);
        }
        publish('loading');
      });
    }

    for (const issue of relationIssues) {
      let project = projectById.get(issue.project_id);
      if (!project) continue;
      jobs.push(async () => {
        if (!isCurrent() || budgetReached) return;
        if (!project!.http_url_to_repo) {
          try { project = await this.session.cachedRead(`project/${issue.project_id}/details`, readClient => budgeted(readClient).getProject(issue.project_id), { signal: controller.signal }); projectById.set(issue.project_id, project); }
          catch (error) { if (!reachedBudget(error)) errors.add(`Project #${issue.project_id} 無法載入：${readableError(error)}`); return; }
        }
        const relationProject = project!;
        const rootId = issueGraphNodeKey(issue.project_id, relationProject.path_with_namespace, issue.iid);
        let progress = this.graphRelationLoads.get(rootId);
        if (!progress) {
          progress = { workItemsComplete: !capabilities?.graphWorkItems, linksComplete: !!capabilities?.graphLinkedItems };
          this.graphRelationLoads.set(rootId, progress);
        } else if (progress.workItemsFailed) {
          progress.workItemsComplete = false; progress.workItemsFailed = false;
        }
        const root = addNode({
          id: rootId, sourceIds: [`REST:Issue:${issue.id}`], kind: 'issue', namespacePath: relationProject.path_with_namespace,
          iid: String(issue.iid), title: issue.title, state: issue.state, projectId: issue.project_id,
          projectPath: relationProject.path_with_namespace, webUrl: issue.web_url, labels: [], assignees: [], boardIds: [],
          assignedToMe: true, isRoot: graph.roots.includes(rootId), relationsStatus: 'loading'
        });
        let pages = 0;
        try {
          while (!progress.workItemsComplete && isCurrent() && !budgetReached && pages < 20) {
            const page = client.loadIssueGraphRelationsPage
              ? await client.loadIssueGraphRelationsPage(relationProject.path_with_namespace, issue.iid, capabilities!, progress.workItemsCursor)
              : { ...await client.loadIssueGraphRelations(relationProject.path_with_namespace, issue.iid, capabilities!), complete: true, nextCursor: undefined };
            if (!isCurrent()) return;
            if (!page.complete && !page.nextCursor) throw new Error('GitLab WorkItem 回傳不完整的續傳位置。');
            pages++;
            // Commit a checkpoint only after its entire page has been received.
            // The graph itself retains the deduplicated nodes and edges.
            progress.workItemsCursor = page.nextCursor; progress.workItemsComplete = page.complete;
            if (page.root?.id && !root.sourceIds.includes(`GraphQL:WorkItem:${page.root.id}`)) root.sourceIds.push(`GraphQL:WorkItem:${page.root.id}`);
            for (const parent of page.parents) { const node = addNode(materializeWorkItem(parent, 'parent')); addEdge(node.id, root.id, 'parent'); }
            for (const child of page.children) { const node = addNode(materializeWorkItem(child, 'child')); addEdge(root.id, node.id, 'parent'); }
            for (const relation of page.links) {
              const node = addNode(materializeWorkItem(relation.item, 'linked'));
              const type = relation.type.toLocaleLowerCase().replaceAll('-', '_');
              if (type === 'blocks') addEdge(root.id, node.id, 'blocks');
              else if (type === 'blocked_by' || type === 'is_blocked_by') addEdge(node.id, root.id, 'blocks');
              else addEdge(root.id, node.id, 'relates_to');
            }
            root.relationsStatus = page.complete && progress.linksComplete ? 'ready' : 'partial';
            publish('loading');
          }
        } catch (error) {
          if (!isCurrent()) return;
          root.relationsStatus = 'partial';
          if (reachedBudget(error)) return;
          progress.workItemsFailed = true; progress.workItemsComplete = true; progress.linksComplete = false;
          errors.add(`Issue #${issue.iid} 的 WorkItem 關聯無法載入：${readableError(error)}`);
        }
        try {
          while (progress.workItemsComplete && !progress.linksComplete && isCurrent() && !budgetReached && pages < 20) {
            const page = client.listIssueLinksPage ? await client.listIssueLinksPage(issue.project_id, issue.iid, progress.linksCursor)
              : { items: await client.listIssueLinks(issue.project_id, issue.iid), complete: true, nextCursor: undefined };
            if (!isCurrent()) return;
            if (!page.complete && !page.nextCursor) throw new Error('GitLab Linked Items 回傳不完整的續傳位置。');
            pages++; progress.linksCursor = page.nextCursor; progress.linksComplete = page.complete;
            for (const relatedIssue of page.items) {
              const relatedProject = projectById.get(relatedIssue.project_id);
              const namespacePath = relatedProject?.path_with_namespace ?? `project-${relatedIssue.project_id}`;
              const node = addNode({
                id: issueGraphNodeKey(relatedIssue.project_id, namespacePath, relatedIssue.iid), sourceIds: [`REST:Issue:${relatedIssue.id}`],
                kind: 'issue', namespacePath, iid: String(relatedIssue.iid), title: relatedIssue.title, state: relatedIssue.state,
                projectId: relatedIssue.project_id, projectPath: relatedProject?.path_with_namespace, webUrl: relatedIssue.web_url,
                labels: (relatedIssue.labels ?? []).map((name) => ({ name })), assignees: relatedIssue.assignees ?? (relatedIssue.assignee ? [relatedIssue.assignee] : []),
                boardIds: [], assignedToMe: !!relatedIssue.assignees?.some((assignee) => assignee.id === userId) || relatedIssue.assignee?.id === userId,
                isRoot: false, relationsStatus: 'idle'
              });
              const type = relatedIssue.link_type?.toLocaleLowerCase();
              if (type === 'blocks') addEdge(root.id, node.id, 'blocks');
              else if (type === 'is_blocked_by') addEdge(node.id, root.id, 'blocks');
              else addEdge(root.id, node.id, 'relates_to');
            }
            publish('loading');
          }
        } catch (error) {
          if (!isCurrent()) return;
          root.relationsStatus = 'partial';
          if (reachedBudget(error)) return;
          errors.add(`Issue #${issue.iid} 的 Linked Items 無法載入：${readableError(error)}`);
          root.relationsStatus = 'error';
        }
        if (root.relationsStatus !== 'error') root.relationsStatus = progress.workItemsFailed ? 'error' : progress.workItemsComplete && progress.linksComplete ? 'ready' : 'partial';
        if (pages >= 20 && root.relationsStatus === 'partial') {
          budgetReached = true; errors.add('本批已保留 20 頁關聯；可繼續展開尚未完整的 Issue。');
        }
        publish('loading');
      });
    }

    await mapWithConcurrency(jobs, 4, async (job) => job());
    if (!isCurrent()) return;
    const relationLabelProjectIds = requested.size ? [...new Set([...nodeById.values()].filter(node => !node.isRoot && node.labels.some(label => !label.color))
      .map((node) => node.projectId)
      .filter((projectId): projectId is number => projectId !== undefined && !fallbackLabels.has(projectId)))].slice(0, 20) : [];
    await mapWithConcurrency(relationLabelProjectIds, 4, async (projectId) => {
      try {
        if (budgetReached || !isCurrent()) return;
        const labels = await this.session.cachedRead(`project/${projectId}/labels`, (readClient) => budgeted(readClient).listProjectLabels(projectId), { signal: controller.signal, force: forceNetwork });
        if (!isCurrent()) return;
        const byName = new Map(labels.map((label) => [label.name, label]));
        for (const node of nodeById.values()) {
          if (node.projectId !== projectId) continue;
          node.labels = node.labels.map((label) => {
            const detail = byName.get(label.name);
            return detail ? { name: detail.name, color: detail.color, textColor: detail.text_color } : label;
          });
        }
      } catch (error) {
        if (isCurrent() && !reachedBudget(error)) errors.add(`無法載入專案 #${projectId} 的 Label 色彩：${readableError(error)}`);
      }
      publish('loading');
    });
    if (!isCurrent()) return;
    for (const node of nodeById.values()) {
      node.boardIds = [...new Set([...node.boardIds, ...(boardIdsByGraphNodeId.get(node.id) ?? [])])];
      if (node.relationsStatus === 'loading') node.relationsStatus = this.graphRelationLoads.has(node.id) ? 'partial' : 'idle';
    }
    for (const board of this.groupIssueBoards) if (graph.boardStatus[board.id]?.status === 'loading') graph.boardStatus[board.id] = { status: this.graphBoardLoads.has(board.id) ? 'partial' : 'idle' };
    publish(errors.size ? 'partial' : 'ready', true);
    } finally { budget.dispose(); }
  }

  private hideIssueGraph(): void {
    if (!this.issueGraphVisible && !this.issueGraphAbort && !this.issueGraphPublishTimer) return;
    this.issueGraphVisible = false;
    this.graphReadCancellation = (this.graphReadCancellation ?? 0) + 1;
    this.issueGraphStale = true;
    this.issueGraphGeneration++;
    this.issueGraphAbort?.abort();
    this.issueGraphAbort = undefined;
    this.issueGraphRead = undefined;
    if (this.issueGraphPublishTimer) clearTimeout(this.issueGraphPublishTimer);
    this.issueGraphPublishTimer = undefined;
  }

  private emptyIssueGraph(connectedScope: string): IssueGraphSnapshot {
    return {
      connectedScope,
      status: 'loading',
      roots: [],
      nodes: [],
      edges: [],
      boardIssueIds: {},
      boardStatus: {},
      errors: [],
      updatedAt: Date.now()
    };
  }

  private sendFullSnapshot(): void {
    this.snapshotTransport?.reset();
    this.snapshotGraphScope = undefined;
    this.sendSnapshot();
  }

  private sendSnapshot(): void {
    this.publishNavigation();
    const choiceContext = this.uiChoiceContext();
    if (this.uiChoiceContextKey !== undefined && this.uiChoiceContextKey !== choiceContext) this.hostNavigate(this.uiChoiceValues());
    this.uiChoiceContextKey = choiceContext;
    if (!this.panel || this.panel.visible === false || !this.webviewReady || this.disposed) return;
    const group = this.session.selectedGroup;
    const root = this.projectContext?.root;
    const workflowKit = this.workflowKit.snapshot;
    const currentGraph = this.issueGraph?.connectedScope === this.connectedScopeKey() ? this.issueGraph : undefined;
    const includeGraphSnapshot = !!currentGraph && this.snapshotGraphScope !== currentGraph.connectedScope;
    if (includeGraphSnapshot) this.snapshotGraphScope = currentGraph.connectedScope;
    const localRepositoryKey = this.repositoryStateKey(this.connectedScopeKey() ?? '', root, this.projects);
    const localRepositories = localRepositoryKey === this.localRepositoriesKey ? this.localRepositoryStates : {};
    const cloneRoot = this.projectContext?.root;
    const projectRepositoryKey = this.repositoryStateKey(this.connectedScopeKey() ?? '', cloneRoot, this.projects);
    const snapshot: WorkspaceSnapshot = {
      gitlabConnection: this.session.connectionState,
      hostNavigationGeneration: this.uiIntents?.generation ?? 0,
      workspaceCapabilities: getWorkspaceCapabilities(vscode.workspace?.workspaceFolders),
      notifications: this.notifications.snapshot(),
      operationScope: this.operationScope(),
      localOperationScope: this.getLocalOperationScope(),
      operations: [...this.operations.list(this.operationScope()), ...this.operations.list(this.getLocalOperationScope())],
      operationSnapshot: this.operations.snapshot(),
      codexCliRuns: [...(this.cliRuns?.values() ?? [])].filter(run => run.scope === this.codexRunScope(run.source)).map(run => run.summary),
      projectOperationBusy: !!(this.writesInFlight || this.repositoryOperationInProgress || this.gitRepositories?.hasActiveOperations ||
        this.cloneRootSelecting || this.projectRootSelecting || workflowKit.installing),
      dashboardSections: this.dashboardSections,
      projectContext: this.projectContext,
      bmad: this.bmad?.snapshot?.root === root ? this.bmad?.snapshot : undefined,
      bmadEnvironment: this.bmadEnvironment?.root === root ? this.bmadEnvironment : undefined,
      connected: !!this.session.baseUrl,
      accounts: this.session.accounts,
      activeAccountId: this.session.activeAccountId,
      accountOperation: this.accountOperation,
      issuePreview: this.issuePreview,
      repositoryScan: this.repositoryScan,
      localWorkspaceRepositories: this.associatedRepositories(),
      baseUrl: this.session.baseUrl,
      instance: this.session.baseUrl ? {
        version: this.session.metadata?.version,
        enterprise: this.session.metadata?.enterprise,
        warnings: [...this.session.instanceWarnings],
        capabilities: [...this.session.capabilityDiagnostics]
      } : undefined,
      currentUser: this.currentUser,
      group,
      groups: this.groups,
      groupRoot: root,
      cloneRoot,
      cloneRootError: this.projectContext?.error,
      cloneRootManual: this.projectContext?.manual,
      projectLocalRepositories: projectRepositoryKey && projectRepositoryKey === this.projectRepositoriesKey ? this.projectLocalRepositoryStates : {},
      skillsContext: this.getSkillsContext(),
      workspaceRootError: this.workspaceRootError,
      projects: this.projects,
      sections: {
        ...this.workspaceSections,
        graph: this.issueGraphStale ? { status: 'idle' }
          : this.issueGraph?.connectedScope === this.connectedScopeKey()
          ? { status: this.issueGraph?.status === 'loading' ? 'loading' : this.issueGraph?.status === 'ready' || this.issueGraph?.status === 'partial' ? 'ready' : 'error',
            ...(this.issueGraph?.errors?.length ? { error: this.issueGraph?.errors?.join('\n') } : {}) }
          : { status: 'idle' }
      },
      groupMilestones: this.groupMilestones,
      groupMilestonesError: this.groupMilestonesError,
      groupIssueBoards: this.groupIssueBoards,
      groupIssueBoardsError: this.groupIssueBoardsError,
      issueBoardContent: this.issueBoardContent?.connectedScope === this.connectedScopeKey() ? this.issueBoardContent : undefined,
      issueGraph: currentGraph,
      issueGraphVersion: this.issueGraphVersion,
      localRepositories,
      issues: this.issues,
      mergeRequests: this.mergeRequests,
      mergeRequestFilter: this.mergeRequestFilter ?? 'all',
      activeMode: this.activeMode,
      projectSource: this.projectSource,
      instanceUserScope: this.session.baseUrl && this.currentUser
        ? createHash('sha256').update(`${this.session.baseUrl}\0${this.currentUser.id}`).digest('hex').slice(0, 24)
        : undefined,
      connectedScope: this.connectedScopeKey(),
      selectedProjectId: this.selectedProjectId,
      selectedIssue: this.selectedIssue,
      selectedMergeRequest: this.selectedMergeRequest,
      timers: this.timer.list(),
      timerVersion: this.timerVersion,
      scopeEpoch: this.session.connectionEpoch,
      projectMembers: this.projectMembers,
      workflowKit: root && workflowKit.context?.root === root ? workflowKit.state : { status: 'missing' },
      workflowKitInstallTarget: workflowKit.installTarget,
      workflowKitPolicy: this.getWorkflowKitPolicy(),
      workflowKitOperationBusy: this.projectRootSelecting || workflowKit.checkingRelease || workflowKit.installing,
      workflowKitSource: workflowKit.source,
      workflowKitReleases: workflowKit.releases,
      cloneOperation: this.cloneOperation,
      busy: this.busy || this.repositoryOperationInProgress || this.accountTransitionBusy || this.cloneRootSelecting || this.projectRootSelecting,
      instanceChecking: this.instanceCheckBusy
    };
    collectWorkspaceFeedback(this.notifications, { type: 'snapshot', snapshot }, this.getNotificationOrigin(), this.operationContext.getStore(), id => this.operations.get(id)?.requestId);
    const message = (this.snapshotTransport ??= new SnapshotTransport()).next(snapshot, this.operationScope());
    if (message) this.post(message);
  }

  private associatedRepositories(): ScannedRepository[] {
    const cached = this.associatedRepositoryCache;
    if (cached?.repositories === this.localWorkspaceRepositories && cached.projects === this.projects) return cached.value;
    const projectIdsByRemote = new Map<string, Set<number>>();
    for (const project of this.projects) for (const url of [project.http_url_to_repo, project.ssh_url_to_repo]) {
      const key = url && projectRemoteIdentity(url);
      if (!key) continue;
      const ids = projectIdsByRemote.get(key) ?? new Set<number>(); ids.add(project.id); projectIdsByRemote.set(key, ids);
    }
    const value = this.localWorkspaceRepositories.map(repository => ({ ...repository,
      projectIds: [...new Set(repository.remotes.flatMap(remote => {
        const key = projectRemoteIdentity(remote); return key ? [...(projectIdsByRemote.get(key) ?? [])] : [];
      }))] }));
    this.associatedRepositoryCache = { repositories: this.localWorkspaceRepositories, projects: this.projects, value };
    return value;
  }

  private connectedScopeKey(): ConnectedScope | undefined {
    const baseUrl = this.session.baseUrl;
    const userId = this.currentUser?.id;
    const groupId = this.session.selectedGroup?.id;
    if (!baseUrl || !userId || !groupId) return undefined;
    return createHash('sha256').update(`${baseUrl}\0${userId}\0${groupId}`).digest('hex').slice(0, 24) as ConnectedScope;
  }

  private nativeLoginPrompt?: Promise<LogOutcome>;
  private async connect(accountId?: string, onOutcome?: (outcome: LogOutcome) => void): Promise<void> {
    if (this.nativeLoginPrompt) { const outcome = await this.nativeLoginPrompt; onOutcome?.(outcome); return; }
    this.assertAccountTransitionAllowed();
    const epoch = this.session.connectionEpoch;
    const prompt = async (): Promise<LogOutcome> => {
      const input = await promptNativeAccountLogin(this.session.accounts, accountId, options => vscode.window.showInputBox(options), this.session.baseUrl);
      if (!input) { this.noteOutcome({ status: 'cancelled', effect: 'none' }); return { result: 'cancelled' }; }
      if (epoch !== this.session.connectionEpoch) throw new Error('帳號已變更，請重新登入。');
      const requestId = randomUUID();
      await vscode.window.withProgress({ location: vscode.ProgressLocation.Notification, title: '正在驗證 GitLab 帳號', cancellable: false },
        () => this.loginAccount({ ...input, requestId }));
      const receipt = this.accountLoginReceipts.get(requestId);
      return receipt?.error ? { result: 'error', message: receipt.error } : { result: receipt ? 'success' : 'cancelled' };
    };
    this.nativeLoginPrompt = prompt();
    try { const outcome = await this.nativeLoginPrompt; onOutcome?.(outcome); } finally { this.nativeLoginPrompt = undefined; }
  }

  private async loginAccount(request: NativeAccountLogin): Promise<void> {
    if (typeof request.requestId !== 'string' || !/^[a-zA-Z0-9-]{1,128}$/.test(request.requestId)) return;
    const receipt = this.accountLoginReceipts.get(request.requestId);
    if (receipt) { this.post(receipt); return; }
    if (this.accountLoginRequestId === request.requestId) return;
    let ownsTransition = false;
    const reply = (result: Omit<Extract<WorkspaceResponse, { type: 'accountLoginResult' }>, 'type' | 'requestId'>) => {
      const message = { type: 'accountLoginResult' as const, requestId: request.requestId, ...result };
      this.accountLoginReceipts.set(request.requestId, message);
      while (this.accountLoginReceipts.size > 32) this.accountLoginReceipts.delete(this.accountLoginReceipts.keys().next().value!);
      if (!this.disposed) this.post(message);
    };
    const token = typeof request.token === 'string' ? request.token.trim() : '';
    if (token) this.session.log?.addSecret(token);
    try {
      if (this.accountTransitionBusy) throw new Error('帳號正在驗證或切換，請稍後再試。');
      this.assertAccountTransitionAllowed();
      if (!token || token.length > 8192 || /[\r\n\0]/.test(token)) throw new Error('請輸入有效的 Personal Access Token。');
      let baseUrl: string;
      try {
        if (typeof request.baseUrl !== 'string' || request.baseUrl.length > 2048) throw new Error();
        baseUrl = normalizeGitLabBaseUrl(request.baseUrl);
      } catch { throw new Error('GitLab 網址無效，請輸入完整 HTTP 或 HTTPS 網址，不可包含帳密、查詢參數或片段。'); }
      if (request.accountId !== undefined) {
        const saved = this.session.accounts.find(account => account.id === request.accountId);
        if (!saved) throw new Error('找不到此 GitLab 帳號。');
        if (saved.baseUrl !== baseUrl) throw new Error('重新登入須使用此帳號原有的 GitLab 站台；其他站台請使用新增帳號。');
      }
      ownsTransition = true;
      this.accountLoginRequestId = request.requestId;
      this.accountTransitionBusy = true; this.accountOperation = 'login';
      this.sendSnapshot(); await this.syncSidebarState?.();
      await this.runLogged('connectAccount', async () => {
        const user = await this.session.connect(baseUrl, token, request.accountId);
        await this.connectedUserChanged(user);
        reply({ name: user.name || user.username });
      });
    } catch (error) {
      const status = error && typeof error === 'object' && 'status' in error ? error.status : undefined;
      const message = status === 401 ? 'Token 無效或已過期，請重新產生具有 api 權限的 Token。'
        : status === 403 ? 'GitLab 拒絕存取，請確認帳號權限與 Token 的 api 範圍。'
        : error instanceof TypeError || error instanceof Error && /fetch failed|network|timeout|timed out|ECONN|ENOTFOUND|certificate/i.test(error.message)
          ? '無法連線 GitLab，請檢查網址、網路或憑證後重試。'
          : readableError(error);
      const safeMessage = token ? message.split(token).join('[redacted]') : message;
      const operationId = request.operationId ?? this.operationContext.getStore();
      this.captureApiControlRecovery(error, safeMessage, operationId);
      if (operationId) this.operations.noteError(operationId, safeMessage);
      this.noteOutcome({ status: 'failed', effect: 'none' });
      reply({ error: safeMessage });
    } finally {
      if (ownsTransition) {
        this.accountLoginRequestId = undefined;
        this.accountTransitionBusy = false; this.accountOperation = undefined;
        this.sendSnapshot(); await this.syncSidebarState?.();
      }
    }
  }

  private async switchAccount(accountId?: string, onLoginOutcome?: (outcome: LogOutcome) => void): Promise<void> {
    this.assertAccountTransitionAllowed();
    if (this.accountTransitionBusy) throw new Error('帳號正在切換，請稍後再試。');
    if (!accountId) return this.openAccountManager();
    const selected = accountId;
    const account = this.session.accounts.find(item => item.id === selected);
    if (!account) throw new Error('找不到此 GitLab 帳號。');
    if (account.needsLogin) return this.connect(account.id, onLoginOutcome);
    this.accountTransitionBusy = true; this.accountOperation = 'switch'; this.sendSnapshot(); await this.syncSidebarState?.();
    try { await this.connectedUserChanged(await this.session.switchAccount(selected)); }
    catch (error) { this.captureApiControlRecovery(error, readableError(error)); throw error; }
    finally { this.accountTransitionBusy = false; this.accountOperation = undefined; this.sendSnapshot(); await this.syncSidebarState?.(); }
  }

  private async connectedUserChanged(user: GitLabUser): Promise<void> {
    this.projectEnvironmentSnapshots?.clear();
    this.noteOutcome({ effect: 'applied' });
    if (this.isRemotePage()) { this.refreshAbort?.abort(); this.requestGeneration++; }
    this.previewAbort?.abort(); this.previewGeneration++; this.issuePreview = undefined;
    this.issueGraphAbort?.abort();
    this.issueBoardAbort?.abort();
    this.mergeRequestAbort?.abort();
    this.cancelMergeRequestSectionReads();
    this.issueOpenAbort?.abort();
    this.currentUser = user;
    if (this.session.baseUrl) await this.timer.setScope(this.session.baseUrl, user.id);
    this.syncTimerPolling();
    this.resetWorkspaceSections();
    this.loadedScopeKey = undefined;
    this.groupMilestones = []; this.groupMilestonesError = undefined;
    this.groupIssueBoards = []; this.groupIssueBoardsError = undefined;
    this.projectMembers = []; this.selectedIssueBoardId = undefined; this.issueBoardContent = undefined; this.issueBoardLoad = undefined;
    this.issueGraph = undefined; this.snapshotGraphScope = undefined; this.issueGraphRequestedScope = undefined;
    this.issueGraphVisible = false; this.issueGraphStale = false;
    this.issueOpenGeneration++;
    this.issuePanels.close();
    this.groups = []; this.projects = []; this.issues = []; this.mergeRequests = [];
    this.selectedIssue = undefined; this.selectedMergeRequest = undefined;
    this.sendSnapshot();
    const epoch = this.session.connectionEpoch;
    if (this.isRemotePage()) void this.refresh({ forceNetwork: true }).catch(error => {
      if (this.disposed || epoch !== this.session.connectionEpoch) return;
      const refreshError = `帳號已登入，工作區資料載入失敗：${readableError(error)}`;
      this.noteOutcome({ status: 'succeeded', effect: 'applied', refreshError });
      this.sendSnapshot(); this.post({ type: 'message', message: refreshError });
    });
    void Promise.resolve(this.syncSidebarState?.()).catch(() => undefined);
    this.post({ type: 'message', message: `已連線：${user.name}` });
  }

  private async disconnect(accountId?: string): Promise<void> {
    this.assertAccountTransitionAllowed();
    if (this.accountTransitionBusy) throw new Error('帳號正在切換，請稍後再試。');
    const account = this.session.accounts.find(item => item.id === (accountId ?? this.session.activeAccountId));
    if (!account) return;
    const confirm = await vscode.window.showWarningMessage(`登出 ${account.name || account.username}（${account.baseUrl}）？將清除 Token 並保留帳號名單、草稿及工時。`, { modal: true }, '登出');
    if (confirm !== '登出') { this.noteOutcome({ status: 'cancelled', effect: 'none' }); return; }
    this.assertAccountTransitionAllowed();
    if (this.accountTransitionBusy) throw new Error('帳號正在切換，請稍後再試。');
    const active = this.session.activeAccountId === account.id;
    this.accountTransitionBusy = true; this.accountOperation = 'logout'; this.sendSnapshot(); await this.syncSidebarState?.();
    try { await this.session.logoutAccount(account.id); if (active) await this.disconnectedView(); }
    finally { this.accountTransitionBusy = false; this.accountOperation = undefined; this.sendSnapshot(); await this.syncSidebarState?.(); }
  }

  private async removeAccount(accountId?: string): Promise<void> {
    if (!accountId) return this.openAccountManager();
    const id = accountId;
    const account = this.session.accounts.find(item => item.id === id);
    if (!account) return;
    this.assertAccountTransitionAllowed();
    if (this.accountTransitionBusy) throw new Error('帳號正在切換，請稍後再試。');
    const choice = await vscode.window.showWarningMessage(`移除 ${account.name || account.username}（${account.baseUrl}）？草稿與工時仍保留。`, { modal: true }, '移除帳號');
    if (choice !== '移除帳號') { this.noteOutcome({ status: 'cancelled', effect: 'none' }); return; }
    this.assertAccountTransitionAllowed();
    if (this.accountTransitionBusy) throw new Error('帳號正在切換，請稍後再試。');
    const active = this.session.activeAccountId === account.id;
    this.accountTransitionBusy = true; this.accountOperation = 'remove'; this.sendSnapshot(); await this.syncSidebarState?.();
    try { await this.session.removeAccount(account.id); if (active) await this.disconnectedView(); }
    finally { this.accountTransitionBusy = false; this.accountOperation = undefined; this.sendSnapshot(); await this.syncSidebarState?.(); }
  }

  private async disconnectedView(): Promise<void> {
    if (['dashboard', 'developer', 'reviewer'].includes(this.activeMode) || this.activeMode === 'clone' && this.projectSource !== 'local') {
      this.refreshAbort?.abort(); this.requestGeneration++;
    }
    this.issueOpenGeneration++;
    this.issueBoardGeneration++;
    this.issueGraphAbort?.abort();
    this.issueBoardAbort?.abort();
    this.mergeRequestAbort?.abort();
    this.cancelMergeRequestSectionReads();
    this.issueOpenAbort?.abort();
    this.issuePanels.close();
    this.previewAbort?.abort(); this.previewGeneration++; this.issuePreview = undefined;
    await this.timer.detachScope(); this.syncTimerPolling();
    this.groups = []; this.projects = []; this.issues = []; this.mergeRequests = [];
    this.groupIssueBoards = []; this.groupIssueBoardsError = undefined;
    this.selectedIssueBoardId = undefined; this.issueBoardContent = undefined; this.issueBoardLoad = undefined;
    this.currentUser = undefined; this.selectedIssue = undefined; this.selectedMergeRequest = undefined;
    if (this.activeMode === 'developer' || this.activeMode === 'reviewer') {
      await this.hostSetMode('dashboard');
    }
    this.dashboardSections = {
      local: this.dashboardSections.local.status === 'loading' ? { status: 'idle' } : this.dashboardSections.local,
      gitlab: { status: 'idle' }
    };
    this.sendSnapshot();
    await this.syncSidebarState?.();
    if (this.activeMode === 'dashboard') void this.refresh({ forceNetwork: true, reason: 'entry' });
  }

  private async selectGroup(groupId?: number): Promise<boolean> {
    if (this.accountTransitionBusy) throw new Error('帳號正在驗證或切換，請稍後再選擇 Group。');
    const epoch = this.session.connectionEpoch;
    if (this.repositoryOperationInProgress) throw new Error('Repo 操作完成後才能切換連線或 Group。');
    if (groupId && groupId === this.session.selectedGroup?.id) { this.noteOutcome({ effect: 'none' }); return true; }
    this.assertCodexEnvironmentTransitionAllowed(true);
    const groups = this.session.baseUrl ? await this.session.cachedRead('groups', (client) => client.listGroups()) : [];
    const selected = groupId ? groups.find((item) => item.id === groupId) : await vscode.window.showQuickPick(
      groups.map((group) => ({ label: group.full_path, description: group.name, group })),
      { title: '選擇 GitLab Group', placeHolder: '選取工作群組' }
    ).then((item) => item?.group);
    if (!selected) { this.noteOutcome({ status: 'cancelled', effect: 'none' }); return false; }
    if (this.accountTransitionBusy || epoch !== this.session.connectionEpoch) throw new Error('帳號已變更，請重新選擇 Group。');
    if (selected.id === this.session.selectedGroup?.id) { this.noteOutcome({ effect: 'none' }); return true; }
    this.assertCodexEnvironmentTransitionAllowed(true);
    this.sendSnapshot();
    this.issueOpenGeneration++;
    this.issuePanels.close();
    this.previewAbort?.abort(); this.previewGeneration++; this.issuePreview = undefined;
    this.issueGraphAbort?.abort();
    this.issueBoardAbort?.abort();
    this.mergeRequestAbort?.abort();
    this.cancelMergeRequestSectionReads();
    this.issueOpenAbort?.abort();
    if (this.isRemotePage()) { this.refreshAbort?.abort(); this.requestGeneration++; }
    this.navigationGroupGeneration = (this.navigationGroupGeneration ?? 0) + 1;
    this.clearRemoteGroupData(); this.loadedScopeKey = undefined;
    this.sendSnapshot();
    await this.session.setSelectedGroup(selected);
    this.noteOutcome({ effect: 'applied' });
    this.selectedIssue = undefined; this.selectedMergeRequest = undefined; this.projects = [];
    this.projectMembers = [];
    await this.reconcileAfterWrite(async () => { if (this.isRemotePage()) await this.refresh({ reason: 'entry' });
      this.sendSnapshot(); await this.syncSidebarState?.(); });
    return true;
  }

  private async openLocalWorkspace(): Promise<void> {
    const epoch = this.session.connectionEpoch, workspaceGeneration = this.workspaceFoldersGeneration;
    const { root, error } = await this.resolveProjectRoot();
    if (epoch !== this.session.connectionEpoch || workspaceGeneration !== this.workspaceFoldersGeneration) {
      throw new Error('Group、帳號或工作區已變更，請重新開啟工作區。');
    }
    if (!root) throw new Error(error ?? '請先選擇工作區。');
    await vscode.commands.executeCommand('vscode.openFolder', vscode.Uri.file(root), false);
  }

  private syncBmadVisibility(): void {
    this.bmad?.setContext(this.projectContext?.root, this.projectContext?.revision,
      this.activeMode === 'bmad' && this.webviewReady && this.panel?.visible !== false);
  }

  private async refreshBmadWorkflow(recheckEnvironment = false): Promise<void> {
    const bmad = await this.prepareBmadWorkflow(recheckEnvironment);
    await bmad?.refresh();
  }

  private async prepareBmadWorkflow(recheckEnvironment = false): Promise<BmadWorkflowController | undefined> {
    if (this.disposed || this.activeMode !== 'bmad' || !this.webviewReady || this.panel?.visible === false) return;
    const signature = this.projectContextSignature();
    await this.refreshWorkflowKitInstallState();
    const context = await this.resolveProjectContext();
    const { BmadWorkflowController } = await import('./bmadWorkflowController.js');
    if (this.disposed || signature !== this.projectContextSignature() || this.activeMode !== 'bmad' || !this.webviewReady) return;
    this.projectContext = context;
    if (!this.bmad) this.bmad = new BmadWorkflowController({
      persistedArtifactRoots: root => new BmadArtifactStore(this.context.globalStorageUri.fsPath).roots(root),
      autoBuild: async root => this.bmadAutoBuildProofs.get(localPathKey(root)),
      bundledCatalog: () => readFile(vscode.Uri.joinPath(this.context.extensionUri, 'resources', 'bmad', 'bmad-help.csv').fsPath, 'utf8'),
      watch: (directory, changed) => {
        if (!vscode.workspace.createFileSystemWatcher) return { dispose: () => undefined };
        // Observe discovered directories individually. VS Code coalesces
        // overlapping recursive watches, which can hide newly created subtrees.
        const watcher = vscode.workspace.createFileSystemWatcher(new vscode.RelativePattern(vscode.Uri.file(directory), '*'));
        const onEvent = (uri: vscode.Uri) => changed(uri.fsPath);
        const subscriptions = [watcher.onDidCreate(onEvent), watcher.onDidChange(onEvent), watcher.onDidDelete(onEvent)];
        return { dispose: () => { subscriptions.forEach(subscription => subscription.dispose()); watcher.dispose(); } };
      },
      changed: () => this.sendSnapshot(),
      error: message => this.post({ type: 'error', message })
    });
    this.bmad.setContext(context.root, context.revision, true);
    void this.refreshBmadEnvironment(context.root, recheckEnvironment);
    return this.bmad;
  }

  private async refreshBmadEnvironment(root?: string, force = false): Promise<void> {
    if (this.bmadEnvironmentRead && this.bmadEnvironmentRead.root === root) return this.bmadEnvironmentRead.task;
    if (!force && this.bmadEnvironment && this.bmadEnvironment.root === root && Date.now() - Date.parse(this.bmadEnvironment.checkedAt) < 30_000) return;
    const task = inspectBmadEnvironment(root, { probeVersions: vscode.workspace.isTrusted }).then(environment => {
      if (!this.disposed && this.projectContext?.root === root) { this.bmadEnvironment = environment; this.sendSnapshot(); }
    }).catch(() => undefined);
    const entry = { root, task }; this.bmadEnvironmentRead = entry;
    await task;
    if (this.bmadEnvironmentRead === entry) this.bmadEnvironmentRead = undefined;
  }

  private async requireBmadSnapshot(revision: string, guidanceOnly = false) {
    const signature = this.projectContextSignature();
    const bmad = await this.prepareBmadWorkflow();
    if (guidanceOnly) await bmad?.refresh();
    const snapshot = guidanceOnly ? bmad?.snapshot : await bmad?.requireSnapshot(revision);
    if (signature !== this.projectContextSignature() || snapshot?.root !== this.projectContext?.root ||
      this.activeMode !== 'bmad' || !this.webviewReady || this.panel?.visible === false) throw new Error('專案或頁面已變更，請重新確認 BMAD 步驟。');
    if (!snapshot || snapshot.revision !== revision) throw new Error('BMAD 狀態已變更，請重新偵測。');
    return snapshot;
  }

  private async requireBmadStep(revision: string, stepId: string) {
    if (typeof stepId !== 'string' || stepId.length > 300) throw new Error('BMAD 步驟無效。');
    const snapshot = await this.requireBmadSnapshot(revision);
    const node = snapshot?.nodes.find(item => item.id === stepId);
    if (!snapshot || !node) throw new Error('找不到此 BMAD 步驟，請重新整理。');
    return { snapshot, node };
  }

  private async copyBmadCommand(request: BmadCommandRequest): Promise<void> {
    const prepared = await this.prepareBmadCommand(request);
    await vscode.env.clipboard.writeText(prepared.prompt);
    this.noteOutcome({ effect: 'applied' });
  }

  private async checkBmadBuildAuto(): Promise<void> {
    if (!vscode.workspace.isTrusted) throw new Error('請先信任此 VS Code 工作區。');
    const context = await this.resolveProjectContext();
    if (!context.root) throw new Error('請先選擇專案根目錄。');
    this.projectContext = context;
    const check = this.captureProjectAccess();
    const root = await realpath(context.root);
    const executable = await resolveCodexExecutable(this.codexExecutableSetting(), root);
    check();
    this.operationPhase('refreshBmad', '正在核對 Build Auto 的子代理與本機 Git 沙箱…');
    const proof = await probeCliBuildAuto(executable, root, this.context.globalStorageUri.fsPath);
    check();
    if (!vscode.workspace.isTrusted) throw new Error('工作區信任狀態已變更。');
    this.bmadAutoBuildProofs.set(localPathKey(context.root), proof);
  }

  private async prepareBmadCli(request: BmadCommandRequest, executable: CodexExecutable, check: () => void): Promise<WorkflowCliPreparation> {
    if (!['task', 'skill', 'entry'].includes(request.command)) throw new Error('請選擇可執行的 BMAD 工作。');
    const task = await this.prepareBmadCommand(request);
    const root = task.snapshot.root;
    const skill = bmadRequestSkill(task.snapshot, request);
    if (!root || !skill || task.snapshot.installation.state !== 'ready') throw new Error('請先完成 BMAD 安裝。');
    const storage = this.context.globalStorageUri.fsPath;
    const id = randomUUID();
    const outputRoot = path.join(storage, 'codex-bmad-artifacts', id);
    const statusOnly = bmadStatusRequest(task.snapshot, request);
    const proposedSkill = request.nativeSkill ?? skill;
    const projectProposal = !statusOnly && (['bmad-project-context', 'bmad-customize'].includes(proposedSkill) ||
      !request.nativeSkill && request.command === 'entry' && request.entry === 'project' && request.operation !== 'resume');
    const projectChangesRoot = projectProposal ? path.join(outputRoot, 'project') : undefined;
    const helperRuntime = path.join(root, '.gitlab-workspace', 'runtime');
    const nativeOutput = task.snapshot.outputRoot ?? path.join(root, '_bmad-output');
    let prompt = task.prompt;
    const extraRoots = [outputRoot, helperRuntime];
    if (!statusOnly && (request.nativeSkill === 'bmad-build-auto' || skill === 'bmad-build-auto')) {
      this.operationPhase('runCodexCli', '正在核對 Build Auto 的子代理與本機 Git 沙箱…');
      if (await workflowGit(root, ['status', '--porcelain=v1', '-z', '--untracked-files=all'])) {
        throw new Error('Build Auto 需要乾淨的 Git 工作樹，請先處理現有修改，或使用一般 Build。');
      }
      const proof = await probeCliBuildAuto(executable, root, storage);
      check();
      if (proof.state !== 'ready') {
        this.bmadAutoBuildProofs.set(localPathKey(root), proof);
        await this.refreshBmadWorkflow(true);
        throw new Error(proof.reason);
      }
      const metadata = path.join(await realpath(root), '.git');
      const info = await lstat(metadata);
      if (!info.isDirectory() || info.isSymbolicLink() || !sameLocalPath(metadata, await realpath(metadata))) {
        throw new Error('Build Auto 需要目前 Repo 內獨立的 .git 目錄，請改用一般 Build。');
      }
      extraRoots.push(metadata);
      prompt += '\n\n本次使用 Build Auto。開始實作或提交前，請在目前 Codex CLI 對話實際啟動一個同步子代理執行唯讀能力確認，並等待它回傳。若目前模型、設定或環境無法完成子代理啟動及等待，請停止 Build Auto，說明原因並請使用者重新選擇一般 Build。';
    }
    if (projectChangesRoot) {
      const render = path.join(root, '_bmad', 'render');
      await ownedStoragePath(root, render);
      extraRoots.push(render);
      prompt += `\n\n原專案與 Skills 安裝根：${JSON.stringify(root)}。在 ${JSON.stringify(projectChangesRoot)} 建立專案規則提案，只寫入其 AGENTS.md 或 _bmad/custom，留供人工檢閱。讀取原專案以核對實際規則及程式；查找自訂目標時使用原專案的 .agents/skills。`;
    }
    const continuation = prepareBmadContinuation({ snapshot: task.snapshot,
      request: statusOnly ? { ...request, operation: 'status' } : request, outputRoot, prompt });
    const live = !statusOnly && !projectChangesRoot && !continuation.seed;
    const launchPrompt = continuation.prompt + (live
      ? `\n\n使用目前 BMAD 設定的產出目錄 ${JSON.stringify(nativeOutput)} 與原生 Ticket 樹。保存實作 Plan 或相關文件時沿用原生路徑；Host 會在本次結束後保存新增與更新的產物。` : '');
    const run = await this.workflowCliSpec(request.command === 'task' ? 'BMAD 開發工作' : `BMAD · ${skill}`, root, skill, launchPrompt, extraRoots);
    if (statusOnly) {
      await ownedStoragePath(root, helperRuntime);
      check();
      await mkdir(helperRuntime, { recursive: true });
      await ownedStoragePath(root, helperRuntime);
      run.executionRoot = helperRuntime;
      run.writableRoots = [helperRuntime];
      run.prompt += `\n\n使用專案根 ${JSON.stringify(root)} 解讀 BMAD 設定，並傳給 helper 的 --project-root。執行目錄只供 helper 暫存。Ticket 和專案檔案保持唯讀。`;
      return run;
    }
    const liveOutput = live ? await captureBmadLiveBaseline(run.root, nativeOutput) : undefined;
    await ownedStoragePath(storage, outputRoot);
    await ownedStoragePath(root, helperRuntime);
    check();
    await mkdir(outputRoot, { recursive: true });
    await mkdir(helperRuntime, { recursive: true });
    await ownedStoragePath(storage, outputRoot);
    await ownedStoragePath(root, helperRuntime);
    if (continuation.seed) await seedBmadContinuation({ storage, sourceRoot: continuation.seed.sourceRoot, targetRoot: outputRoot });
    if (projectChangesRoot) {
      await mkdir(projectChangesRoot, { recursive: true });
      for (const name of ['AGENTS.md', path.join('_bmad', 'config.toml'), path.join('_bmad', 'custom')]) {
        const source = path.join(root, name), destination = path.join(projectChangesRoot, name);
        if (!await ownedStoragePath(root, source)) continue;
        await mkdir(path.dirname(destination), { recursive: true });
        await cp(source, destination, { recursive: true, errorOnExist: false, force: false, dereference: false });
      }
      await mkdir(path.join(projectChangesRoot, '_bmad', 'custom'), { recursive: true });
      run.executionRoot = projectChangesRoot;
      run.writableRoots = extraRoots;
    }
    run.finish = async () => {
      const capture = await new BmadArtifactStore(storage).capture({ sourceRoot: root, taskId: id, outputRoot, projectChangesRoot, liveOutput });
      if (this.disposed || !sameLocalPath(this.projectContext?.root ?? '', root)) return;
      if (capture?.projectChanges.length) void this.offerBmadProjectChanges(capture).catch(error => {
        if (this.disposed || !sameLocalPath(this.projectContext?.root ?? '', root)) return;
        if (error instanceof BmadProjectApplyError) {
          void vscode.window.showErrorMessage(readableError(error), { modal: true, detail: error.detail });
        } else this.post({ type: 'error', message: readableError(error) });
      });
      await this.refreshBmadWorkflow(true);
    };
    return run;
  }

  private async offerBmadProjectChanges(capture: BmadArtifactCapture): Promise<void> {
    const root = capture.sourceRoot;
    const current = () => !this.disposed && !this.cliShuttingDown && vscode.workspace.isTrusted && sameLocalPath(this.projectContext?.root ?? '', root);
    if (await vscode.window.showInformationMessage('已保存 BMAD 專案規則草稿。', '檢閱差異') !== '檢閱差異' || !current()) return;
    for (const change of capture.projectChanges) {
      const source = path.join(root, change.path), proposed = path.join(capture.root, change.path);
      const original = await ownedStoragePath(root, source) ? await readFile(source) : Buffer.alloc(0);
      if (!await ownedStoragePath(capture.root, proposed)) throw new Error('找不到保存的專案規則草稿。');
      await getNativeDocuments().openDiff(path.basename(change.path), original, await readFile(proposed), `${change.path} · 專案規則差異`);
    }
    const confirmation = await vscode.window.showWarningMessage(`確認套用 ${capture.projectChanges.length} 個專案規則修改？`,
      { modal: true, detail: capture.projectChanges.map(change => change.path).join('\n') }, '確認套用');
    if (confirmation !== '確認套用' || !current()) return;
    const lease = await this.acquireCodexLease(path.join(networkRuntimeRoot(), 'codex-workspaces', `${codexLeaseKey(root)}.lock`), 'bmadApplyProjectChanges');
    try {
      if (current()) await new BmadArtifactStore(this.context.globalStorageUri.fsPath).applyProjectChanges(root, capture.id, capture.digest);
    } finally { await this.releaseCodexLeases([lease], 'bmadApplyProjectChanges'); }
    if (current()) await this.refreshBmadWorkflow(true);
  }

  private async prepareBmadCommand(request: BmadCommandRequest, chatDraft = false) {
    const snapshot = await this.requireBmadSnapshot(request.revision, request.command !== 'task' && !request.artifactId && !request.storyId);
    if (request.command === 'task' || request.command === 'entry') {
      const kit = this.workflowKit.snapshot;
      const installed = kit.context?.root && snapshot.root && sameLocalPath(kit.context.root, snapshot.root) ? kit.state : undefined;
      const issue = bmadKitTaskIssue(installed, request.command === 'entry');
      if (issue) throw new Error(issue);
    }
    const kit = this.workflowKit.snapshot;
    const workflowKitRunner = snapshot.root && kit.context?.root && sameLocalPath(kit.context.root, snapshot.root)
      && kit.state.status === 'installed' && kit.state.integrity === 'verified'
      ? await readWorkflowKitRunnerBinding(snapshot.root) : undefined;
    return { snapshot, prompt: buildBmadCommand(snapshot, request, workflowKitRunner, chatDraft), runner: workflowKitRunner };
  }

  private async openBmadTerminal(revision: string): Promise<void> {
    const snapshot = await this.requireBmadSnapshot(revision, true);
    if (!snapshot.root) throw new Error('請先開啟或選擇本機專案資料夾。');
    const terminal = vscode.window.createTerminal({ name: 'BMAD 專案終端', cwd: snapshot.root });
    terminal.show();
  }

  private async openBmadArtifact(revision: string, stepId: string, filename: string): Promise<void> {
    const { snapshot } = await this.requireBmadStep(revision, stepId);
    const artifact = snapshot.steps.find(step => step.id === stepId)?.artifacts.find(item => item.path === filename);
    if (!artifact) throw new Error('找不到此步驟的產物，請重新整理。');
    await vscode.window.showTextDocument(await vscode.workspace.openTextDocument(vscode.Uri.file(artifact.path)));
  }

  private async clone(projectIds: number[], cloneAll: boolean): Promise<void> {
    const group = this.session.selectedGroup;
    const epoch = this.session.connectionEpoch;
    if (!group || !this.session.baseUrl) throw new Error('請先連線 GitLab 並選擇 Group。');
    if (this.busy || this.repositoryOperationInProgress || this.cloneRootSelecting || this.projectRootSelecting || this.accountTransitionBusy) throw new Error('目前有工作正在處理，完成後再開始 Repo 操作。');
    const workspaceGeneration = this.workspaceFoldersGeneration;
    const checkProject = this.captureProjectAccess(true);
    const match = await this.resolveProjectRoot();
    if (this.busy || this.repositoryOperationInProgress || this.cloneRootSelecting || this.projectRootSelecting || this.accountTransitionBusy || epoch !== this.session.connectionEpoch ||
      this.session.selectedGroup?.id !== group.id || workspaceGeneration !== this.workspaceFoldersGeneration) throw new Error('工作區或帳號已變更，請重新確認下載。');
    const root = match.root;
    if (!root) throw new Error(match.error ?? '無法確認下載位置。');
    const repositoryAbort = new AbortController();
    this.repositoryOperationAbort = repositoryAbort;
    this.repositoryOperationInProgress = true;
    this.sendSnapshot();
    let operation: CloneOperationState | undefined;
    let progressPublisher: ReturnType<WorkspacePanel['cloneProgressPublisher']> | undefined;
    try {
      if (this.session.selectedGroup?.id !== group.id) throw new Error('Group 已變更，請重新選取專案。');
      const client = (await this.session.getClient()).withReadSignal(repositoryAbort.signal);
      const projects = !cloneAll || this.projects.length && this.workspaceSections.projects?.complete !== false ? this.projects : await this.session.cachedRead(
        `group/${group.id}/projects`, (readClient) => readClient.listGroupProjects(group.id), { signal: repositoryAbort.signal }
      );
      const wantedIds = new Set(projectIds.filter((id) => Number.isSafeInteger(id)));
      let chosen = cloneAll ? projects : projects.filter((project) => wantedIds.has(project.id));
      if (!chosen.length) throw new Error('請先在專案清單勾選要下載或更新的 Repo。');
      if (!cloneAll && chosen.length !== wantedIds.size) throw new Error('選取專案不在已載入的 Group 清單，請重新選取。');
      if (chosen.some(project => !hostWorkspaceCore().gitLabNamespaceInGroup(project.path_with_namespace, group.full_path))) throw new Error('選取專案不屬於目前 Group，請重新載入清單。');
      const preparedLayout = await prepareOperationLayout(root, chosen, project => client.getProject(project.id), repositoryAbort.signal);
      chosen = preparedLayout.projects;
      if (chosen.some(project => !hostWorkspaceCore().gitLabNamespaceInGroup(project.path_with_namespace, group.full_path))) throw new Error('專案已不屬於目前 Group，請重新載入清單。');
      const layout = preparedLayout.layout;
      const scopeKey = this.connectedScopeKey();
      operation = {
        id: randomUUID(), scopeKey, projectRevision: match.revision, phase: 'running', label: '下載／更新進度',
        items: chosen.map((project) => ({ projectId: project.id, projectPath: project.path_with_namespace, state: 'waiting' }))
      };
      progressPublisher = this.cloneProgressPublisher(operation);
      const publishOperation = (immediate = true): void => progressPublisher?.publish(immediate);
      publishOperation();
      const folderNames = layout.folders;
      const rootProjectId = layout.rootProjectId;
      const localStates = await mapWithConcurrency(chosen, 4, async (project) => {
        repositoryAbort.signal.throwIfAborted();
        const target = groupRepositoryPath(root!, project, projects, folderNames, rootProjectId);
        return [project.id, await localRepositoryStateAsync(root!, target, project.id === rootProjectId)] as const;
      });
      const localStatesById = new Map(localStates);
      const destinations = chosen.map((project) => {
        const target = groupRepositoryPath(root!, project, projects, folderNames, rootProjectId);
        return `${localStatesById.get(project.id) === 'ready' ? '更新' : 'Clone'}　${project.path_with_namespace} → ${target}`;
      });
      this.operationPhase('clone', '等待確認下載／更新 Repo…');
      const confirm = await vscode.window.showInformationMessage(`即將在 ${root} 處理 ${chosen.length} 個 Repo：\n${destinations.join('\n')}`, { modal: true }, '開始');
      if (confirm !== '開始') {
        this.noteOutcome({ status: 'cancelled', effect: 'none' });
        operation.phase = 'cancelled';
        operation.label = '已取消，選取仍保留';
        publishOperation();
        this.post({ type: 'message', message: '下載已取消；勾選項目仍保留。' });
        return;
      }
      const checked = await this.resolveProjectRoot();
      if (!checked.root || !sameLocalPath(checked.root, root) || this.session.selectedGroup?.id !== group.id ||
        epoch !== this.session.connectionEpoch || workspaceGeneration !== this.workspaceFoldersGeneration) throw new Error('Group 或下載工作區已變更。');
      const credentials = await this.session.getCloneCredentials();
      checkProject();
      const updateItem = (projectId: number, update: Partial<CloneOperationState['items'][number]>, immediate = true): void => {
        if (!operation) return;
        operation.items = operation.items.map((item) => item.projectId === projectId ? { ...item, ...update } : item);
        publishOperation(immediate);
      };
      const result = await vscode.window.withProgress({ location: vscode.ProgressLocation.Notification, title: '下載／更新 GitLab Repo', cancellable: true }, async (progress, cancellation) => {
        const subscription = cancellation.onCancellationRequested(() => repositoryAbort.abort());
        try { return await cloneProjects(root!, chosen, credentials.baseUrl, credentials.token, (event) => {
          const state = event.state === 'completed' ? (event.action === 'clone' ? 'completed' : 'updated') : event.state;
          updateItem(event.project.id, { state, percent: event.percent, message: event.message }, event.state !== 'progress');
          const label = state === 'starting' ? '準備中' : state === 'progress' ? '下載中' : state === 'completed' ? '已下載' : state === 'updated' ? '已更新' : state === 'skipped' ? '略過' : state === 'failed' ? '失敗' : state;
          progress.report({ message: `${event.project.path_with_namespace}：${label}${event.percent === undefined ? '' : ` ${event.percent}%`}`, increment: 0 });
        }, { resolveProject: (project) => client.getProject(project.id), groupProjects: chosen, layout, signal: repositoryAbort.signal }); }
        finally { subscription.dispose(); }
      });
      operation.phase = result.cancelled ? 'cancelled' : result.failed ? 'failed' : 'completed';
      operation.label = 'Repo 操作結果';
      operation.items = operation.items.map((item) => item.state === 'waiting' || item.state === 'starting' || item.state === 'progress'
        ? { ...item, state: 'skipped', message: '此次操作未完成，請重新勾選後重試。' }
        : item);
      const results = new Map<number, Partial<CloneOperationState['items'][number]>>();
      for (const project of result.cloned) results.set(project.id, { state: 'completed', percent: undefined, message: '已下載' });
      for (const project of result.updated) results.set(project.id, { state: 'updated', percent: undefined, message: '已更新' });
      for (const item of result.skipped) results.set(item.project.id, { state: 'skipped', percent: undefined, message: item.reason });
      if (result.failed) results.set(result.failed.id, { state: 'failed', percent: undefined, message: result.failureReason ?? '操作失敗' });
      operation.items = operation.items.map(item => ({ ...item, ...results.get(item.projectId) }));
      publishOperation();
      this.noteOutcome(result.effect === 'unknown' ? { status: 'failed', effect: 'unknown', error: 'Repo 更新結果未能確認，請先核對本機狀態再重新操作。' } : this.repositoryOutcome());
      this.post({ type: 'message', message: `下載／更新完成：${result.cloned.length} 個已下載、${result.updated.length} 個已更新、${result.skipped.length} 個略過${result.failed ? `、${result.failed.path_with_namespace} 失敗` : ''}。` });
    } catch (error) {
      if (operation) {
        const reason = readableError(error);
        operation.phase = repositoryAbort.signal.aborted ? 'cancelled' : 'failed';
        operation.label = repositoryAbort.signal.aborted ? '下載／更新已取消' : '下載／更新失敗';
        operation.items = operation.items.map((item) => item.state === 'waiting' || item.state === 'starting' || item.state === 'progress'
          ? { ...item, state: 'failed', percent: undefined, message: reason }
          : item);
        this.cloneOperation = { ...operation, items: operation.items.map((item) => ({ ...item })) };
        this.post({ type: 'cloneOperation', ...this.cloneOperation });
      }
      if (repositoryAbort.signal.aborted) { this.noteOutcome(this.repositoryOutcome()); return; }
      throw error;
    } finally {
      progressPublisher?.dispose();
      if (this.repositoryOperationAbort === repositoryAbort) this.repositoryOperationAbort = undefined;
      this.repositoryOperationInProgress = false;
      this.projectEnvironmentSnapshots?.invalidate(root);
      try { await this.reconcileAfterWrite(async () => { await this.refreshProjectRoot(true); await this.refreshInventory(true); }); }
      finally { this.sendSnapshot(); }
    }
  }

  private async syncRepos(projectIds?: number[]): Promise<void> {
    if (projectIds !== undefined && (!Array.isArray(projectIds) || projectIds.some(id => !Number.isSafeInteger(id) || id <= 0))) {
      throw new Error('選取專案識別資料無效，請重新選取 Repo。');
    }
    if (projectIds?.length === 0) {
      this.post({ type: 'message', message: '請先在專案清單勾選要同步的 Repo。' });
      return;
    }
    const wantedIds = projectIds === undefined ? undefined : new Set(projectIds);
    const group = this.session.selectedGroup;
    if (!group || !this.session.baseUrl) throw new Error('請先連線 GitLab 並選擇 Group。');
    if (wantedIds) {
      const selected = this.projects.filter(project => wantedIds.has(project.id));
      if (selected.length !== wantedIds.size) throw new Error('選取專案不在已載入的 Group 清單，請重新選取。');
      if (selected.some(project => !hostWorkspaceCore().gitLabNamespaceInGroup(project.path_with_namespace, group.full_path))) throw new Error('選取專案不屬於目前 Group，請重新載入清單。');
    }
    if (this.busy || this.repositoryOperationInProgress || this.cloneRootSelecting || this.projectRootSelecting || this.accountTransitionBusy) throw new Error('目前有工作正在處理，完成後再開始 Repo 操作。');
    const epoch = this.session.connectionEpoch, workspaceGeneration = this.workspaceFoldersGeneration;
    const checkProject = this.captureProjectAccess(true);
    const resolution = await this.resolveProjectRoot();
    if (this.busy || this.repositoryOperationInProgress || this.cloneRootSelecting || this.projectRootSelecting || this.accountTransitionBusy || epoch !== this.session.connectionEpoch || group.id !== this.session.selectedGroup?.id ||
      workspaceGeneration !== this.workspaceFoldersGeneration) throw new Error('Group、帳號或工作區已變更，請重新確認更新。');
    const root = resolution.root;
    if (!root) throw new Error(resolution.error ?? '請選擇專案下載／更新位置。');
    const repositoryAbort = new AbortController();
    this.repositoryOperationAbort = repositoryAbort;
    this.repositoryOperationInProgress = true;
    this.sendSnapshot();
    let operation: CloneOperationState | undefined;
    let progressPublisher: ReturnType<WorkspacePanel['cloneProgressPublisher']> | undefined;
    const publishOperation = (immediate = true): void => progressPublisher?.publish(immediate);
    try {
      let groupProjects = this.workspaceSections.projects?.complete === false
        ? await this.session.cachedRead(`group/${group.id}/projects`, readClient => readClient.listGroupProjects(group.id), { signal: repositoryAbort.signal }) : this.projects;
      const client = (await this.session.getClient()).withReadSignal(repositoryAbort.signal);
      const preparedLayout = await prepareOperationLayout(root, groupProjects, project => client.getProject(project.id), repositoryAbort.signal);
      groupProjects = preparedLayout.projects;
      const layout = preparedLayout.layout;
      const folderNames = layout.folders;
      const rootProjectId = layout.rootProjectId;
      const candidates = wantedIds ? groupProjects.filter(project => wantedIds.has(project.id)) : groupProjects;
      if (wantedIds && candidates.some(project => !hostWorkspaceCore().gitLabNamespaceInGroup(project.path_with_namespace, group.full_path))) throw new Error('專案已不屬於目前 Group，請重新載入清單。');
      const localStates = await mapWithConcurrency(candidates, 4, async (project) => {
        repositoryAbort.signal.throwIfAborted();
        try {
          const targetPath = groupRepositoryPath(root!, project, groupProjects, folderNames, rootProjectId);
          return [project.id, await localRepositoryStateAsync(root!, targetPath, project.id === rootProjectId)] as const;
        } catch { return [project.id, 'unsafe' as const] as const; }
      });
      const existingIds = new Set(localStates.filter(([, state]) => state === 'ready').map(([id]) => id));
      const existingProjects = candidates.filter((project) => existingIds.has(project.id));
      if (!existingProjects.length) {
        this.post({ type: 'message', message: wantedIds ? '選取專案尚無已存在且路徑安全的本機 Repo 可同步。' : `${group.full_path} 尚無已存在且路徑安全的本機 Repo 可更新。` });
        return;
      }
      const activeOperation: CloneOperationState = {
        id: randomUUID(), scopeKey: this.connectedScopeKey(), projectRevision: resolution.revision, phase: 'confirming', label: '預設分支同步結果',
        items: existingProjects.map((project) => ({ projectId: project.id, projectPath: project.path_with_namespace, state: 'waiting' }))
      };
      operation = activeOperation;
      progressPublisher = this.cloneProgressPublisher(activeOperation);
      publishOperation();
      this.operationPhase('syncRepos', '等待確認更新本機預設分支…');
      const confirm = await vscode.window.showWarningMessage(`Fetch 並 Pull ${group.full_path} 下${wantedIds ? '選取的' : '全部'} ${existingProjects.length} 個已存在 Repo 的預設分支？本機分支不會刪除。`, { modal: true }, '更新預設分支');
      if (confirm !== '更新預設分支') {
        this.noteOutcome({ status: 'cancelled', effect: 'none' });
        activeOperation.phase = 'cancelled';
        activeOperation.label = '已取消';
        publishOperation();
        return;
      }
      activeOperation.phase = 'running';
      publishOperation();
      const checked = await this.resolveProjectRoot();
      if (!checked.root || !sameLocalPath(checked.root, root) || epoch !== this.session.connectionEpoch || group.id !== this.session.selectedGroup?.id ||
        workspaceGeneration !== this.workspaceFoldersGeneration) throw new Error('Group 或更新工作區已變更。');
      const hasCompleteSyncMetadata = (project: GitLabProject): boolean => Number.isSafeInteger(project.id) && project.id > 0 &&
        [project.path, project.path_with_namespace, project.http_url_to_repo].every(value => typeof value === 'string' && value.trim().length > 0) &&
        (project.ssh_url_to_repo === null || typeof project.ssh_url_to_repo === 'string' && project.ssh_url_to_repo.trim().length > 0) &&
        Object.prototype.hasOwnProperty.call(project, 'default_branch') && (project.default_branch === null || typeof project.default_branch === 'string') &&
        typeof project.empty_repo === 'boolean';
      let freshProjectsById: Map<number, GitLabProject> | undefined;
      let syncProjects = existingProjects;
      const removedProjects: Array<{ project: GitLabProject; reason: string }> = [];
      // Servers that already omit required metadata keep the per-project path,
      // avoiding a full collection read followed by the same detail requests.
      if (existingProjects.every(hasCompleteSyncMetadata)) {
        const freshProjects = await this.session.cachedRead(`group/${group.id}/projects`, readClient => readClient.listGroupProjects(group.id),
          { force: true, reason: 'sync-repos', signal: repositoryAbort.signal });
        repositoryAbort.signal.throwIfAborted();
        const refreshed = await this.resolveProjectRoot();
        if (!refreshed.root || !sameLocalPath(refreshed.root, root) || epoch !== this.session.connectionEpoch || group.id !== this.session.selectedGroup?.id ||
          workspaceGeneration !== this.workspaceFoldersGeneration) throw new Error('Group 或更新工作區已變更。');
        checkProject();
        freshProjectsById = new Map(freshProjects.map(project => [project.id, project]));
        syncProjects = existingProjects.filter(project => {
          if (freshProjectsById!.has(project.id)) return true;
          removedProjects.push({ project, reason: 'Repo 已不在目前 Group 的可存取清單，略過同步。' });
          return false;
        });
      }
      const credentials = await this.session.getCloneCredentials();
      repositoryAbort.signal.throwIfAborted();
      checkProject();
      const results: Awaited<ReturnType<typeof syncLocalDefaultBranches>> = syncProjects.length ? await syncLocalDefaultBranches(root!, syncProjects, credentials.baseUrl, credentials.token, (event) => {
        const state = event.state === 'up-to-date' ? 'upToDate' : event.state;
        activeOperation.items = activeOperation.items.map((item) => item.projectId === event.project.id
          ? { ...item, state, percent: event.percent, message: event.message }
          : item);
        publishOperation(event.state !== 'progress');
      }, { groupProjects, layout, resolveProject: async (project) => {
        if (!freshProjectsById) return client.getProject(project.id);
        const fresh = freshProjectsById.get(project.id);
        if (!fresh) throw new Error('Repo 已不在目前 Group 的可存取清單，略過同步。');
        return hasCompleteSyncMetadata(fresh) ? fresh : client.getProject(project.id);
      }, signal: repositoryAbort.signal }) : { found: 0, updated: [], upToDate: [], failed: [], skipped: [] };
      results.skipped.push(...removedProjects);
      const touched = new Set([...results.updated, ...results.upToDate, ...results.skipped.map((item) => item.project), ...results.failed.map((item) => item.project)].map((project) => project.id));
      activeOperation.items = activeOperation.items.map((item) => touched.has(item.projectId) ? item : { ...item, state: 'skipped', message: '同步前本機 Repo 已不存在，略過更新' });
      for (const project of results.updated) activeOperation.items = activeOperation.items.map((item) => item.projectId === project.id ? { ...item, state: 'updated', percent: undefined, message: '預設分支已更新' } : item);
      for (const project of results.upToDate) activeOperation.items = activeOperation.items.map((item) => item.projectId === project.id ? { ...item, state: 'upToDate', percent: undefined, message: '已是最新版本' } : item);
      for (const item of results.skipped) activeOperation.items = activeOperation.items.map((entry) => entry.projectId === item.project.id ? { ...entry, state: 'skipped', percent: undefined, message: item.reason } : entry);
      for (const item of results.failed) activeOperation.items = activeOperation.items.map((entry) => entry.projectId === item.project.id ? { ...entry, state: 'failed', percent: undefined, message: item.reason } : entry);
      activeOperation.phase = results.cancelled ? 'cancelled' : results.failed.length ? 'failed' : 'completed';
      activeOperation.label = '預設分支同步結果';
      publishOperation();
      this.noteOutcome(results.effect === 'unknown' ? { status: 'failed', effect: 'unknown', error: 'Repo 同步結果未能確認，請先核對本機狀態再重新操作。' } : this.repositoryOutcome());
      this.post({ type: 'message', message: `已更新 ${results.updated.length} 個預設分支；${results.upToDate.length} 個已是最新、${results.skipped.length + results.failed.length} 個需處理。` });
    } catch (error) {
      const reason = readableError(error);
      if (operation) {
        operation.phase = repositoryAbort.signal.aborted ? 'cancelled' : 'failed';
        operation.items = operation.items.map((item) => item.state === 'waiting' || item.state === 'starting' || item.state === 'progress'
          ? { ...item, state: 'failed', percent: undefined, message: reason }
          : item);
        publishOperation();
      }
      if (repositoryAbort.signal.aborted) { this.noteOutcome(this.repositoryOutcome()); return; }
      throw error;
    } finally {
      progressPublisher?.dispose();
      if (this.repositoryOperationAbort === repositoryAbort) this.repositoryOperationAbort = undefined;
      this.projectEnvironmentSnapshots?.invalidate(root);
      try { await this.reconcileAfterWrite(async () => { await this.refreshProjectRoot(true); await this.refreshInventory(true); }); }
      finally { this.repositoryOperationInProgress = false; this.sendSnapshot(); }
    }
  }

  private async selectIssue(projectId: number, issueIid: number): Promise<void> {
    requireIssueIid(issueIid);
    this.previewAbort?.abort();
    this.issueOpenAbort?.abort(); this.issueOpenGeneration++;
    const controller = new AbortController();
    this.previewAbort = controller;
    const generation = ++this.previewGeneration;
    const scope = this.connectedScopeKey();
    const current = (): boolean => !this.disposed && !controller.signal.aborted && generation === this.previewGeneration && scope === this.connectedScopeKey();
    const project = await this.resolveGroupProject(projectId, controller.signal);
    if (!current()) return;
    const listed = this.issues.find(issue => issue.project_id === projectId && issue.iid === issueIid);
    this.selectedIssue = listed ? { project, issue: listed } : undefined;
    this.selectedProjectId = projectId;
    this.issuePreview = { projectId, issueIid, status: 'loading' };
    this.sendSnapshot();
    try {
      const issue = await this.session.cachedRead(`project/${projectId}/issue/${issueIid}`, client => client.getIssue(projectId, issueIid), { signal: controller.signal });
      if (!current()) return;
      this.selectedIssue = { project, issue };
      this.issuePreview = { projectId, issueIid, status: 'ready' };
      await this.context.globalState.update(this.selectedIssueKey(), { projectId, issueIid });
    } catch (error) {
      if (!current()) return;
      this.issuePreview = { projectId, issueIid, status: 'error', error: readableError(error) };
      this.noteOutcome({ status: 'failed', error: readableError(error) });
      this.session.log?.record({ feature: 'issue', action: 'selectIssue', result: 'error', projectId, issueIid, message: readableError(error) });
    }
    if (current()) this.sendSnapshot();
  }

  private async openIssue(projectId: number, issueIid: number, tab?: IssueDetailTab): Promise<void> {
    this.previewAbort?.abort(); this.previewGeneration++;
    this.issueOpenAbort?.abort();
    const controller = new AbortController();
    this.issueOpenAbort = controller;
    const generation = ++this.issueOpenGeneration;
    const baseUrl = this.session.baseUrl;
    const groupId = this.session.selectedGroup?.id;
    requireIssueIid(issueIid);
    const project = await this.resolveGroupProject(projectId, controller.signal);
    if (controller.signal.aborted || generation !== this.issueOpenGeneration || baseUrl !== this.session.baseUrl || groupId !== this.session.selectedGroup?.id) return;
    const issue = await this.session.cachedRead(`project/${projectId}/issue/${issueIid}`, readClient => readClient.getIssue(projectId, issueIid), { signal: controller.signal });
    if (controller.signal.aborted || generation !== this.issueOpenGeneration || baseUrl !== this.session.baseUrl || groupId !== this.session.selectedGroup?.id) return;
    const fullProject = project;
    this.selectedIssue = { project: fullProject, issue };
    this.projectMembers = [];
    await this.context.globalState.update(this.selectedIssueKey(), { projectId, issueIid });
    if (controller.signal.aborted || generation !== this.issueOpenGeneration || baseUrl !== this.session.baseUrl || groupId !== this.session.selectedGroup?.id) return;
    this.sendSnapshot();
    await this.issuePanels.showIssue(issue, tab);
  }

  private async loadDraftOptions(projectId: number): Promise<void> {
    const project = this.projects.find((item) => item.id === projectId);
    if (!project) throw new Error('找不到 Issue 專案。');
    const client = await this.session.getClient();
    const [members, labels, milestones, templates, canCreateIssue] = await Promise.all([
      this.session.cachedRead(`project/${projectId}/members`, (readClient) => readClient.listProjectMembers(projectId)),
      this.session.cachedRead(`project/${projectId}/labels`, (readClient) => readClient.listProjectLabels(projectId)),
      this.session.cachedRead(`project/${projectId}/milestones`, (readClient) => readClient.listProjectMilestones(projectId)),
      this.session.cachedRead(`project/${projectId}/templates`, (readClient) => readClient.listProjectIssueTemplates(projectId)),
      client.canCreateIssue(project.path_with_namespace)
    ]);
    const options: IssueFormOptions = { members: [...members], labels: [...labels], milestones: [...milestones], templates: [...templates] };
    this.post({ type: 'draftOptions', projectId, options, canCreateIssue });
  }

  private createDrafts(analysisId: string, drafts: IssueDraft[], options: Record<string, { assigneeId?: number; labels: string[]; milestoneId?: number }>): Promise<void> {
    const publish = () => this.publishDrafts(analysisId, drafts, options);
    const operation = this.issuePublishQueue.then(publish, publish);
    this.issuePublishQueue = operation.then(() => undefined, () => undefined);
    return operation;
  }

  private async publishDrafts(analysisId: string, drafts: IssueDraft[], options: Record<string, { assigneeId?: number; labels: string[]; milestoneId?: number }>): Promise<void> {
    const group = this.session.selectedGroup;
    const userId = this.currentUser?.id;
    if (!group || !userId || !Array.isArray(drafts) || drafts.length > 100) throw new Error('Issue 草稿資料超出可處理範圍。');
    const bundle = parseIssueDraftBundle(JSON.stringify({ schema: 'IssueDraftBundle/v1', analysisId, drafts }));
    const client = await this.session.getClient();
    const results: DraftIssueResult[] = [];
    const optionCache = new Map<number, { members: Set<number>; labels: Set<string>; milestones: Set<number>; canCreate: boolean }>();
    for (const draft of bundle.drafts) {
      try {
        const project = matchDraftProject(draft.projectPath, this.projects);
        let allowed = optionCache.get(project.id);
        if (!allowed) {
          const [members, labels, milestones, canCreate] = await Promise.all([
            client.listProjectMembers(project.id), client.listProjectLabels(project.id), client.listProjectMilestones(project.id), client.canCreateIssue(project.path_with_namespace)
          ]);
          allowed = { members: new Set(members.map((item) => item.id)), labels: new Set(labels.map((item) => item.name)), milestones: new Set(milestones.map((item) => item.id)), canCreate };
          optionCache.set(project.id, allowed);
        }
        if (!allowed.canCreate) throw new Error('目前沒有在此專案建立 Issue 的權限。');
        const description = buildIssueDraftDescription(bundle.analysisId, draft);
        const matches = await client.searchProjectIssues(project.id, bundle.analysisId);
        const existing = matches.find((item) => containsIssueDraftMarker(item.description, bundle.analysisId, draft.id));
        if (existing) {
          results.push({ draftId: draft.id, projectPath: project.path_with_namespace, issueIid: existing.iid, url: existing.web_url, state: 'already-created' });
          continue;
        }
        const setting = options[draft.id] ?? { labels: draft.labels ?? [] };
        if (setting.assigneeId !== undefined && !allowed.members.has(setting.assigneeId)) throw new Error('所選負責人不屬於此專案。');
        if (setting.milestoneId !== undefined && !allowed.milestones.has(setting.milestoneId)) throw new Error('所選 Milestone 已不存在或不屬於此專案。');
        if (setting.labels.some((label) => !allowed!.labels.has(label))) throw new Error('草稿包含此專案不存在的 Label。');
        const issue = await client.createIssue(project.id, { title: draft.title, description, assigneeId: setting.assigneeId, labels: setting.labels, milestoneId: setting.milestoneId });
        results.push({ draftId: draft.id, projectPath: project.path_with_namespace, issueIid: issue.iid, url: issue.web_url, state: 'created' });
      } catch (error) {
        results.push({ draftId: draft.id, projectPath: draft.projectPath, state: 'failed', message: readableError(error) });
        if (error && typeof error === 'object' && (error as { effect?: unknown }).effect === 'unknown') {
          this.noteOutcome({ status: 'failed', effect: 'unknown', error: `Issue 建立結果未確認：${readableError(error)}。請先到 GitLab 核對，勿直接重送。` });
          break;
        }
      }
    }
    this.post({ type: 'draftResults', analysisId: bundle.analysisId, results });
    if (this.activeMode === 'developer') await this.loadWorkspaceSection('issues', true);
  }

  private async checkSimilarIssues(drafts: IssueDraft[]): Promise<void> {
    if (!Array.isArray(drafts) || drafts.length > 100) throw new Error('相似 Issue 檢查資料超出範圍。');
    const client = await this.session.getClient();
    const items = await Promise.all(drafts.map(async (draft) => {
      const project = matchDraftProject(draft.projectPath, this.projects);
      const found = await client.searchProjectIssues(project.id, draft.title.slice(0, 100));
      return { draftId: draft.id, projectPath: project.path_with_namespace, issues: found.filter((issue) => issue.state === 'opened').slice(0, 8).map((issue) => ({ iid: issue.iid, title: issue.title, webUrl: issue.web_url })) };
    }));
    this.post({ type: 'similarIssues', items });
  }

  private async openExternal(raw: string): Promise<void> {
    const url = new URL(raw);
    const baseUrl = this.session.baseUrl ? new URL(this.session.baseUrl) : undefined;
    const releaseHosts = ['github.com', 'tech-sharing.cathaysec.com.tw'];
    if (url.protocol !== 'https:' && (!baseUrl || url.origin !== baseUrl.origin || url.protocol !== 'http:')) throw new Error('只允許開啟 GitLab、GitHub 或內網 Gitea 的 HTTPS 網址。');
    if (url.protocol === 'https:' && !releaseHosts.includes(url.hostname) && baseUrl?.origin !== url.origin) throw new Error('只允許開啟已設定 GitLab 與工具 Release 的網址。');
    await vscode.env.openExternal(vscode.Uri.parse(url.toString()));
  }

  private async startTimer(projectId: number, issueIid: number): Promise<void> {
    requireIssueIid(issueIid);
    await this.resolveGroupProject(projectId);
    const issue = await (await this.session.getClient()).getIssue(projectId, issueIid);
    const project = this.projects.find((item) => item.id === projectId) ?? await (await this.session.getClient()).getProject(projectId);
    await this.enqueueTimer(() => this.timer.start(project, issue));
    this.syncTimerPolling();
    this.post({ type: 'message', message: `開始計時：${project.path_with_namespace}#${issue.iid}` });
    this.publishTimers();
  }

  private async addManualTime(projectId: number, issueIid: number, duration: string, summary: string, spentAt?: string): Promise<void> {
    requireIssueIid(issueIid);
    await this.resolveGroupProject(projectId);
    const client = await this.session.getClient();
    const [issue, project] = await Promise.all([client.getIssue(projectId, issueIid), client.getProject(projectId)]);
    await this.enqueueTimer(() => this.timer.addManual(project, issue, duration, summary, spentAt));
    this.publishTimers();
  }

  private async updateTimer(action: () => Promise<WorkspaceTimerEntry | void>): Promise<void> {
    await this.enqueueTimer(action);
    this.syncTimerPolling();
    this.publishTimers();
  }

  private async updateTimeEntry(id: string, duration: string, summary: string, spentAt: string): Promise<void> {
    const entry = this.timer.list().find((item) => item.id === id);
    if (!entry) throw new Error('找不到這筆工時。');
    if (entry.phase === 'uncertain') {
      const confirm = await vscode.window.showWarningMessage(`請先在 GitLab 檢查 ${entry.projectPath}#${entry.issueIid} 是否已有這筆工時。只有確認不存在後，才可重新排入送出。`, { modal: true }, '已確認不存在，重新排入');
      if (confirm !== '已確認不存在，重新排入') { this.noteOutcome({ status: 'cancelled', effect: 'none' }); return; }
    }
    await this.updateTimer(() => this.timer.updateEntry(id, duration, summary, spentAt));
    this.resolveUnknownFor(`time:${id}`, 'none');
  }

  private async acknowledgeTimeEntry(id: string): Promise<void> {
    const entry = this.timer.list().find((item) => item.id === id);
    if (!entry) throw new Error('找不到這筆工時。');
    const confirm = await vscode.window.showWarningMessage(`請先確認 GitLab 的 ${entry.projectPath}#${entry.issueIid} 已經有這筆 ${gitLabDuration(entry.elapsedSeconds)} 工時；系統不會替你重新送出。`, { modal: true }, '已在 GitLab 確認');
    if (confirm !== '已在 GitLab 確認') { this.noteOutcome({ status: 'cancelled', effect: 'none' }); return; }
    await this.updateTimer(() => this.timer.acknowledge(id));
    this.resolveUnknownFor(`time:${id}`, 'applied');
  }

  private async submitTime(id: string): Promise<void> {
    const entry = this.timer.list().find((item) => item.id === id);
    if (!entry) throw new Error('找不到待送出的工時。');
    const client = await this.session.getClient();
    const issue = await client.getIssue(entry.projectId, entry.issueIid);
    await this.session.ensureInstanceChecked();
    const permissionFields = this.session.issueCapabilities?.issuePermissionFields ?? [];
    if (!permissionFields.length) throw new Error('GitLab did not expose Issue permissions, so the time entry was not sent.');
    const permissions = await client.getIssuePermissions(entry.projectPath, entry.issueIid, permissionFields);
    if (permissions.updateIssue !== true && permissions.adminIssue !== true) throw new Error('GitLab reports that this account cannot log time on this Issue.');
    timeEntryTimestamp(entry.spentAt);
    gitLabDuration(entry.elapsedSeconds);
    const capabilities = this.session.issueCapabilities;
    const useGraphql = capabilities?.timelogCreate === true && capabilities.timelogCreateDated === true && capabilities.timelogCreateSummary === true;
    if (entry.spentAt && !useGraphql) throw new Error('此 GitLab 版本不支援指定日期的工時紀錄。');
    let submitting: WorkspaceTimerEntry;
    try { submitting = await this.enqueueTimer(() => this.timer.beginSubmit(id)); }
    catch (error) { this.publishTimers(); throw error; }
    this.publishTimers();
    let writeStarted = false;
    try {
      const timestamp = timeEntryTimestamp(submitting.spentAt);
      const duration = gitLabDuration(submitting.elapsedSeconds);
      if (submitting.spentAt && (!useGraphql || !issue.id)) throw new Error('此 GitLab 版本不支援指定日期的工時紀錄。');
      if (useGraphql && issue.id) {
        const scopedClient = client.withWriteScope?.({ projectId: issue.project_id, issueIid: issue.iid, resource: 'issues' }) ?? client;
        writeStarted = true;
        await scopedClient.createIssueTimelog(issue.id, duration, submitting.summary, timestamp);
      } else {
        writeStarted = true;
        await client.addSpentTime(entry.projectId, entry.issueIid, duration, submitting.summary);
      }
    } catch (error) {
      const effect = writeStarted ? gitLabWriteFailureEffect(error) : 'none';
      const message = effect === 'none' ? `工時未送出：${readableError(error)}`
        : `工時送出結果尚未確認，請先到 GitLab 對帳；系統不會自動重送。${readableError(error)}`;
      let persistenceWarning = '';
      try { await this.enqueueTimer(() => this.timer.finishSubmit(id, effect, message)); }
      catch { persistenceWarning = ' 工時狀態無法保存，重新啟動後請先核對。'; }
      this.publishTimers();
      this.noteOutcome({ status: 'failed', effect });
      throw Object.assign(new Error(message + persistenceWarning, { cause: error }), { effect });
    }
    this.noteOutcome({ effect: 'applied' });
    try {
      await this.enqueueTimer(() => this.timer.finishSubmit(id, 'applied'));
      this.post({ type: 'message', message: '工時已送至 GitLab。' });
    } catch (error) {
      this.noteOutcome({ status: 'succeeded', effect: 'applied', refreshError: `工時已送至 GitLab，但本機狀態無法保存：${readableError(error)}` });
    } finally { this.publishTimers(); }
  }

  private async openMergeRequestDiff(request: MergeRequestDiffRequest): Promise<void> {
    const scope = this.connectedScopeKey(), epoch = this.session.connectionEpoch;
    const file = resolveMergeRequestFile(this.selectedMergeRequest, request);
    const generation = this.mergeRequestGeneration, signal = this.mergeRequestAbort?.signal;
    const current = (): boolean => !this.disposed && !signal?.aborted && scope === this.connectedScopeKey() &&
      epoch === this.session.connectionEpoch && generation === this.mergeRequestGeneration &&
      this.selectedMergeRequest?.diffVersionId === request.diffVersionId &&
      this.selectedMergeRequest.request.project_id === request.projectId && this.selectedMergeRequest.request.iid === request.iid;
    const budget = new GitLabRequestBudget({ requests: 4, bytes: 16 * 1024 * 1024, timeoutMs: 30_000 });
    const subscriptionSignal = AbortSignal.any([budget.signal, ...(signal ? [signal] : [])]);
    try {
      await this.resolveGroupProject(request.projectId, subscriptionSignal);
      if (!current()) return;
      const bytes = await readMergeRequestFile({ getRepositoryFileBytes: (projectId, filePath, sha) =>
        this.session.cachedRead(`project/${projectId}/immutable-file/${sha}/${encodeURIComponent(filePath)}`,
          async (client, readSignal) => {
            // Shared transport owns its limits; a departing viewer only cancels its subscription.
            const readBudget = new GitLabRequestBudget({ requests: 2, bytes: 8 * 1024 * 1024, timeoutMs: 30_000 });
            try { return await client.withReadSignal(readSignal).withRequestBudget(readBudget).getRepositoryFileBytes(projectId, filePath, sha); }
            finally { readBudget.dispose(); }
          }, { signal: subscriptionSignal, reason: 'mr-native-diff' }) }, file);
      if (!current()) return;
      resolveMergeRequestFile(this.selectedMergeRequest, request);
      await getNativeDocuments().openDiff(file.diff.new_path, bytes.before, bytes.after,
        `!${request.iid} ${file.diff.new_path} · ${file.baseSha.slice(0, 8)} → ${file.headSha.slice(0, 8)}`);
    } catch (error) {
      if (!current()) return;
      throw new Error(`${readableError(error)} 已保留 MR 差異預覽，可重試或在 GitLab 開啟。`, { cause: error });
    } finally { budget.dispose(); }
  }

  private loadMergeRequest(projectId: number, iid: number, options: { force?: boolean } = {}): Promise<void> {
    requireIssueIid(iid);
    const scope = this.connectedScopeKey(), epoch = this.session.connectionEpoch;
    this.pendingMergeRequestRead = { projectId, iid };
    if (!scope || this.panel?.visible === false || this.disposed) return Promise.resolve();
    const key = `${epoch}:${scope}:${projectId}:${iid}`;
    const pending = this.mergeRequestRead;
    if (pending?.key === key && !pending.controller.signal.aborted) {
      if (options.force && !pending.force) return pending.task.then(() => {
        const target = this.pendingMergeRequestRead ?? (this.selectedMergeRequest && { projectId: this.selectedMergeRequest.request.project_id, iid: this.selectedMergeRequest.request.iid });
        if (scope === this.connectedScopeKey() && epoch === this.session.connectionEpoch && target?.projectId === projectId && target.iid === iid) return this.loadMergeRequest(projectId, iid, options);
      });
      return pending.task;
    }
    const controller = new AbortController();
    const task = this.loadMergeRequestNow(projectId, iid, scope, epoch, controller, options.force === true);
    const read = { key, force: options.force === true, controller, task };
    this.mergeRequestRead = read;
    return task.finally(() => { if (this.mergeRequestRead === read) this.mergeRequestRead = undefined; });
  }

  private async loadMergeRequestNow(projectId: number, iid: number, scope: string, epoch: number, controller: AbortController, force: boolean): Promise<void> {
    const sameSelection = this.selectedMergeRequest?.request.project_id === projectId && this.selectedMergeRequest.request.iid === iid;
    this.mergeRequestAbort?.abort();
    this.mergeRequestAbort = controller;
    if (!sameSelection) {
      this.cancelMergeRequestSectionReads();
      this.selectedMergeRequest = undefined;
      this.mergeRequestGeneration++;
      this.sendSnapshot();
    }
    const generation = this.mergeRequestSummaryGeneration = (this.mergeRequestSummaryGeneration ?? 0) + 1;
    const connectionGeneration = this.requestGeneration;
    const current = (): boolean => !this.disposed && !controller.signal.aborted && generation === this.mergeRequestSummaryGeneration &&
      connectionGeneration === this.requestGeneration && scope === this.connectedScopeKey() && epoch === this.session.connectionEpoch;
    const busyOwner = `mr-summary:${generation}`;
    this.setBusyOwner(busyOwner, '正在讀取 MR');
    try {
      await this.resolveGroupProject(projectId, controller.signal);
      if (!current()) return;
      const request = await this.session.cachedRead(`project/${projectId}/merge-request/${iid}`,
        client => client.getMergeRequest(projectId, iid), { signal: controller.signal, force, reason: force ? 'manual' : 'selection' });
      if (!current()) return;
      const previous = this.selectedMergeRequest;
      const same = previous?.request.project_id === projectId && previous.request.iid === iid;
      const sameDiff = same && this.mergeRequestDiffIdentity(previous.request) === this.mergeRequestDiffIdentity(request);
      if (same && !sameDiff) {
        this.mergeRequestSectionAborts.diffs?.abort(); delete this.mergeRequestSectionAborts.diffs;
        this.mergeRequestSectionGenerations.diffs++;
      }
      this.selectedMergeRequest = this.getMergeRequestDetail(request, same ? previous : undefined, sameDiff);
      this.pendingMergeRequestRead = undefined;
      await this.context.globalState.update(this.selectedMergeRequestKey(), { projectId, iid });
    } catch (error) {
      if (current()) {
        const selected = this.selectedMergeRequest;
        if (selected?.request.project_id === projectId && selected.request.iid === iid) {
          this.selectedMergeRequest = { ...selected, mergeAvailability: { status: 'unknown', reason: '無法重新確認 MR 合併條件，請重試。' } };
        }
        throw error;
      }
    } finally {
      this.setBusyOwner(busyOwner);
      if (current()) this.sendSnapshot();
    }
  }

  private cancelMergeRequestSectionReads(): void {
    this.mergeRequestBranchRead?.controller.abort();
    this.mergeRequestBranchRead = undefined;
    if (this.selectedMergeRequest?.freshness?.state === 'checking') this.selectedMergeRequest = { ...this.selectedMergeRequest, freshness: { state: 'not_checked' } };
    for (const section of ['diffs', 'discussions'] as const) {
      this.mergeRequestSectionAborts[section]?.abort();
      delete this.mergeRequestSectionAborts[section];
      this.mergeRequestSectionGenerations[section]++;
      const state = this.selectedMergeRequest?.sections?.[section];
      if (state?.status === 'loading' || state?.refreshing) this.selectedMergeRequest = { ...this.selectedMergeRequest!, sections: {
        ...this.selectedMergeRequest!.sections, [section]: state.status === 'ready' ? { ...state, refreshing: false } : { status: 'idle' }
      } };
    }
  }

  private async loadMergeRequestSection(section: 'diffs' | 'discussions', projectId: number, iid: number, forceNetwork = false): Promise<void> {
    if (this.panel?.visible === false || this.disposed) return;
    if (this.selectedMergeRequest?.request.project_id !== projectId || this.selectedMergeRequest.request.iid !== iid) return;
    // A tab entry revalidates the summary through its own 60-second cache first.
    const entryGeneration = this.mergeRequestGeneration, entryConnectionGeneration = this.requestGeneration;
    const entryEpoch = this.session.connectionEpoch, entryScope = this.connectedScopeKey();
    const entrySectionGeneration = this.mergeRequestSectionGenerations[section];
    const entryCurrent = () => !this.disposed && this.panel?.visible !== false && entryGeneration === this.mergeRequestGeneration &&
      entryConnectionGeneration === this.requestGeneration && entryEpoch === this.session.connectionEpoch && entryScope === this.connectedScopeKey() &&
      this.selectedMergeRequest?.request.project_id === projectId && this.selectedMergeRequest.request.iid === iid;
    let summaryTransport: ReadObservation = {};
    try {
      await withReadObservation(event => {
        if (entryCurrent() && event.transportStage) summaryTransport = { transportStage: event.transportStage, retryAt: event.retryAt };
      }, () => this.loadMergeRequest(projectId, iid));
    } catch (error) {
      if (!entryCurrent() || entrySectionGeneration !== this.mergeRequestSectionGenerations[section]) return;
      const previous = this.selectedMergeRequest!.sections[section];
      this.selectedMergeRequest = { ...this.selectedMergeRequest!, sections: { ...this.selectedMergeRequest!.sections,
        [section]: { ...previous, ...readFailureTransport({ ...previous, ...summaryTransport }, error), status: 'error', refreshing: false, error: readableError(error) } } };
      this.noteOutcome({ status: 'failed', error: readableError(error) });
      this.sendSnapshot();
      return;
    }
    if (!entryCurrent()) return;
    const selected = this.selectedMergeRequest;
    if (!selected || selected.request.project_id !== projectId || selected.request.iid !== iid) return;
    const previousState = selected.sections[section];
    if (previousState.status === 'loading' || previousState.refreshing) return;
    const expired = previousState.updatedAt !== undefined && Date.now() - previousState.updatedAt >= (section === 'diffs' ? 300_000 : 60_000);
    if (!forceNetwork && previousState.status === 'ready' && !expired) return;
    forceNetwork ||= previousState.status === 'error';
    this.mergeRequestSectionAborts[section]?.abort();
    const controller = new AbortController();
    this.mergeRequestSectionAborts[section] = controller;
    const sectionGeneration = ++this.mergeRequestSectionGenerations[section];
    const detailGeneration = this.mergeRequestGeneration;
    const connectionGeneration = this.requestGeneration;
    this.selectedMergeRequest = { ...selected, sections: { ...selected.sections, [section]: previousState.status === 'ready'
      ? { ...previousState, error: undefined, refreshing: true } : { status: 'loading' } } };
    this.sendSnapshot();
    const isCurrent = (): boolean => !controller.signal.aborted && detailGeneration === this.mergeRequestGeneration &&
      connectionGeneration === this.requestGeneration && sectionGeneration === this.mergeRequestSectionGenerations[section] &&
      this.selectedMergeRequest?.request.project_id === projectId && this.selectedMergeRequest.request.iid === iid;
    try {
      (await this.session.getClient()).withReadSignal(controller.signal);
      if (!isCurrent()) return;
      if (section === 'diffs') {
        const verified = await readVerifiedMergeRequestDiff(this.session, this.session.selectedGroup?.id ?? 0, selected.request,
          { signal: controller.signal, force: forceNetwork, onState: event => {
            if (isCurrent()) {
              const previous = this.selectedMergeRequest!.sections.diffs;
              this.selectedMergeRequest = { ...this.selectedMergeRequest!, sections: { ...this.selectedMergeRequest!.sections,
                diffs: { ...previous, ...event } } };
              if (event.transportStage && (event.transportStage !== previous.transportStage || event.retryAt !== previous.retryAt)) this.sendSnapshot();
            }
          } });
        const result = verified.result;
        if (!isCurrent()) return;
        this.selectedMergeRequest = { ...this.selectedMergeRequest!, request: verified.request,
          mergeAvailability: mergeAvailability(verified.request, verified.request.diff_refs?.head_sha), sourceSha: verified.request.diff_refs?.head_sha,
          targetSha: verified.request.diff_refs?.start_sha, diffVersionId: result.versionId, diffs: result.diffs, warnings: result.warnings,
          freshness: this.mergeRequestDiffIdentity(verified.request) === this.mergeRequestDiffIdentity(selected.request)
            ? this.selectedMergeRequest!.freshness : { state: 'not_checked' },
          sections: { ...this.selectedMergeRequest!.sections, diffs: { ...this.selectedMergeRequest!.sections.diffs,
            status: 'ready', updatedAt: this.selectedMergeRequest!.sections.diffs.fetchedAt ?? Date.now(), refreshing: false,
            transportStage: undefined, retryAt: undefined, complete: !result.truncated } } };
        for (const message of result.warnings) this.notifications.publish({ level: 'warn', title: 'MR 差異', message, origin: this.getNotificationOrigin() });
      } else {
        const discussions = await this.session.cachedRead(`project/${projectId}/merge-request/${iid}/discussions`,
          readClient => readClient.listMergeRequestDiscussions(projectId, iid), { signal: controller.signal, force: forceNetwork, reason: forceNetwork ? 'manual' : 'section' });
        if (!isCurrent()) return;
        const visibleDiscussions = discussions.map((discussion) => ({
          ...discussion,
          notes: discussion.notes.map((note) => ({ ...note, body: note.body.replace(/\n?\n?<!-- gitlab-workspace:mr-write:[a-f0-9]{64} -->/g, '') }))
        }));
        this.selectedMergeRequest = { ...this.selectedMergeRequest!, discussions: visibleDiscussions,
          sections: { ...this.selectedMergeRequest!.sections, discussions: { status: 'ready', updatedAt: Date.now() } } };
      }
    } catch (error) {
      if (isCurrent()) {
        this.noteOutcome({ status: 'failed', error: readableError(error) });
        if (!this.operationContext.getStore()) this.notifications.publish({ level: 'error', title: section === 'diffs' ? 'MR 差異' : 'MR 討論串', message: readableError(error), origin: this.getNotificationOrigin() });
        this.selectedMergeRequest = { ...this.selectedMergeRequest!, sections: {
          ...this.selectedMergeRequest!.sections, [section]: { ...this.selectedMergeRequest!.sections[section],
            ...readFailureTransport(this.selectedMergeRequest!.sections[section], error), status: 'error', refreshing: false, error: readableError(error) }
        } };
      }
    } finally {
      if (isCurrent()) this.sendSnapshot();
      if (this.mergeRequestSectionAborts[section] === controller) delete this.mergeRequestSectionAborts[section];
    }
  }

  private mergeRequestDiffIdentity(request: GitLabMergeRequest): string {
    return JSON.stringify([request.project_id, request.iid, request.source_project_id ?? request.project_id,
      request.target_project_id ?? request.project_id, request.source_branch, request.target_branch,
      request.diff_refs?.base_sha ?? null, request.diff_refs?.start_sha ?? null, request.diff_refs?.head_sha ?? request.sha ?? null]);
  }

  private getMergeRequestDetail(request: GitLabMergeRequest, previous?: MergeRequestDetail, sameDiff = false): MergeRequestDetail {
    const discussions = previous?.sections?.discussions;
    const expired = discussions?.updatedAt !== undefined && Date.now() - discussions.updatedAt >= 60_000;
    return { request, mergeAvailability: mergeAvailability(request, request.diff_refs?.head_sha), diffVersionId: sameDiff ? previous?.diffVersionId : undefined,
      diffs: sameDiff && previous ? previous.diffs ?? [] : [], discussions: previous?.discussions ?? [], sections: {
      diffs: sameDiff && previous ? previous.sections?.diffs ?? { status: 'idle' } : { status: 'idle' },
      discussions: discussions && !expired ? discussions : { status: 'idle' }
    }, freshness: sameDiff && previous ? previous.freshness : { state: 'not_checked' },
    sourceSha: request.diff_refs?.head_sha ?? request.sha, targetSha: request.diff_refs?.start_sha,
    warnings: sameDiff && previous ? previous.warnings ?? [] : [] };
  }

  private async refreshMergeRequestData(projectId: number, iid: number, sections: 'used' | 'discussions' | 'summary'): Promise<void> {
    const scope = this.connectedScopeKey(), epoch = this.session.connectionEpoch;
    const selected = this.selectedMergeRequest;
    if (!selected || selected.request.project_id !== projectId || selected.request.iid !== iid) return;
    const requested = (['diffs', 'discussions'] as const).filter(section => sections !== 'summary' &&
      (sections === 'used' || section === 'discussions') && selected.sections?.[section] && selected.sections[section].status !== 'idle');
    await this.loadMergeRequest(projectId, iid, { force: true });
    if (scope !== this.connectedScopeKey() || epoch !== this.session.connectionEpoch ||
      this.selectedMergeRequest?.request.project_id !== projectId || this.selectedMergeRequest.request.iid !== iid) return;
    for (const section of requested) {
      this.mergeRequestSectionAborts[section]?.abort(); delete this.mergeRequestSectionAborts[section];
      this.mergeRequestSectionGenerations[section]++;
      const previous: MergeRequestDetail['sections']['diffs'] = this.selectedMergeRequest.sections[section];
      this.selectedMergeRequest = { ...this.selectedMergeRequest, sections: { ...this.selectedMergeRequest.sections,
        [section]: previous.status === 'ready' ? { ...previous, refreshing: false } : { status: 'idle' } } };
    }
    await Promise.all(requested.map(section => this.loadMergeRequestSection(section, projectId, iid, true)));
  }

  private refreshMergeRequestBranches(projectId: number, iid: number): Promise<void> {
    const scope = this.connectedScopeKey(), epoch = this.session.connectionEpoch;
    if (!scope || this.disposed || this.panel?.visible === false || this.selectedMergeRequest?.request.project_id !== projectId || this.selectedMergeRequest.request.iid !== iid) return Promise.resolve();
    const key = `${epoch}:${scope}:${projectId}:${iid}`;
    if (this.mergeRequestBranchRead?.key === key && !this.mergeRequestBranchRead.controller.signal.aborted) return this.mergeRequestBranchRead.task;
    this.mergeRequestBranchRead?.controller.abort();
    const controller = new AbortController();
    const task = this.refreshMergeRequestBranchesNow(projectId, iid, scope, epoch, controller);
    const read = { key, controller, task }; this.mergeRequestBranchRead = read;
    return task.finally(() => { if (this.mergeRequestBranchRead === read) this.mergeRequestBranchRead = undefined; });
  }

  private async refreshMergeRequestBranchesNow(projectId: number, iid: number, scope: string, epoch: number, controller: AbortController): Promise<void> {
    await this.loadMergeRequest(projectId, iid, { force: true });
    const current = (): boolean => !this.disposed && !controller.signal.aborted && scope === this.connectedScopeKey() && epoch === this.session.connectionEpoch &&
      this.selectedMergeRequest?.request.project_id === projectId && this.selectedMergeRequest.request.iid === iid;
    if (!current()) return;
    const request = this.selectedMergeRequest!.request, identity = this.mergeRequestDiffIdentity(request);
    this.selectedMergeRequest = { ...this.selectedMergeRequest!, freshness: { state: 'checking' } }; this.sendSnapshot();
    const now = Date.now();
    let freshness: BranchFreshness;
    const targetProjectId = request.target_project_id ?? request.project_id;
    const sourceProjectId = request.source_project_id ?? request.project_id;
    try {
      const client = (await this.session.getClient()).withReadSignal(controller.signal);
      const [target, source] = await Promise.all([
        client.getRepositoryBranch(targetProjectId, request.target_branch),
        client.getRepositoryBranch(sourceProjectId, request.source_branch)
      ]);
      if (!current() || identity !== this.mergeRequestDiffIdentity(this.selectedMergeRequest!.request)) return;
      const targetSha = target.commit.id, sourceSha = source.commit.id;
      const comparison = await client.compareRepository(targetProjectId, sourceSha, targetSha);
      if (comparison.compare_timeout) freshness = { state: 'unknown', reason: 'GitLab compare API 逾時，無法判定分支是否已同步。', checkedAt: now };
      else if (!comparison.commits.length) freshness = { state: 'current', sourceSha, targetSha, checkedAt: now };
      else freshness = { state: 'behind', behindBy: comparison.commits.length, sourceSha, targetSha, checkedAt: now };
    } catch (error) {
      freshness = { state: 'unknown', reason: readableError(error), checkedAt: now };
    }
    if (!current() || identity !== this.mergeRequestDiffIdentity(this.selectedMergeRequest!.request)) return;
    this.selectedMergeRequest = { ...this.selectedMergeRequest!, freshness }; this.sendSnapshot();
  }

  private async postMergeRequestNote(projectId: number, iid: number, body: string): Promise<void> {
    await this.publishMergeRequestText(projectId, iid, body);
  }

  private async pickSkillBranch(request: Extract<WorkspaceRequest, { type: 'pickSkillBranch' }>): Promise<void> {
    const { repo, revision, requestId, field } = request;
    const localOnly = request.localOnly === true && field.startsWith('merge-repo.');
    const skills = this.getSkillsContext(), scope = this.getLocalOperationScope();
    if (revision !== skills.revision) return;
    const selected = resolveReviewerRepository(repo, skills.reviewerRepositories ?? []);
    if (!selected) throw new Error('請從目前 VS Code 工作區選擇唯一的本機 Repo。');
    const current = () => !this.disposed && revision === this.getSkillsContext().revision && scope === this.getLocalOperationScope();
    const branches = await readReviewerBranches(selected.path, this.gitRepositories?.gitExecutable ?? 'git', localOnly);
    if (!current()) return;
    const branch = await vscode.window.showQuickPick(branches, { title: field.endsWith('.base') ? '選擇基礎分支' : '選擇比較分支',
      placeHolder: branches.length ? localOnly ? '搜尋本機分支；不會自動 Fetch' : '搜尋本機或遠端追蹤分支；不會自動 Fetch' : '此 Repo 尚無分支；可返回表單直接輸入名稱', matchOnDescription: true });
    if (current()) this.post({ type: 'skillBranchSelected', revision, repo, requestId, field, branch });
  }

  private async loadSkillBranches(repo: string, revision: string, requestId: string): Promise<void> {
    if (typeof requestId !== 'string' || !requestId.trim()) return;
    const skills = this.getSkillsContext();
    if (revision !== skills.revision) return;
    const selected = resolveReviewerRepository(repo, skills.reviewerRepositories ?? []);
    if (!selected) { this.post({ type: 'skillBranches', revision, repo, requestId, branches: [], error: '請從目前 VS Code 工作區選擇唯一的本機 Repo。' }); return; }
    const key = `${revision}:${selected.path}`;
    let task = this.skillBranchReads.get(key);
    if (!task) {
      task = readReviewerBranches(selected.path, this.gitRepositories?.gitExecutable ?? 'git');
      this.skillBranchReads.set(key, task);
    }
    try {
      const branches = await task;
      if (!this.disposed && revision === this.getSkillsContext().revision) this.post({ type: 'skillBranches', revision, repo, requestId, branches });
    } catch (error) {
      if (!this.disposed && revision === this.getSkillsContext().revision) this.post({ type: 'skillBranches', revision, repo, requestId, branches: [], error: readableError(error) });
    } finally { if (this.skillBranchReads.get(key) === task) this.skillBranchReads.delete(key); }
  }

  private async loadReviewerCapabilities(revision: string, requestId: string, tool: ReviewerToolId): Promise<void> {
    if (!isReviewerTool(tool) || typeof requestId !== 'string' || !requestId.trim()) return;
    const skills = this.getSkillsContext();
    if (revision !== skills.revision) return;
    try {
      const workspace = skills.workspaceRoot ?? skills.root;
      const platform = skills.root && workspace ? await this.verifiedReviewer(skills.root, tool) : undefined;
      const python = platform && workspace ? await resolvePythonRuntime(vscode.workspace.getConfiguration('gitlabWorkspace').get<string>('pythonPath', 'python')) : undefined;
      const capabilities = platform && workspace && python ? await readReviewerCapabilities(platform.binding,
        python, workspace, platform.marker) : undefined;
      const noFetchSupported = tool === 'merge-reviewer' && platform && python
        ? await readMergeNoFetchSupport(platform.binding, capabilities, python, platform.marker) : undefined;
      if (!this.disposed && revision === this.getSkillsContext().revision) {
        this.post({ type: 'reviewerCapabilities', revision, requestId, tool, capabilities, noFetchSupported });
      }
    } catch (error) {
      if (!this.disposed && revision === this.getSkillsContext().revision) {
        this.post({ type: 'reviewerCapabilities', revision, requestId, tool, error: readableError(error) });
      }
    }
  }

  private async loadReviewSessions(revision: string, tool: ReviewerToolId, requestId?: string): Promise<void> {
    if (!isReviewerTool(tool)) throw new Error('無效的審查工具。');
    const skills = this.getSkillsContext();
    if (revision !== skills.revision) return;
    const root = tool === 'merge-reviewer' ? skills.reviewRuntimeRoot : skills.releaseReviewRuntimeRoot;
    const workspace = skills.workspaceRoot ?? skills.root;
    if (!root || !workspace) {
      this.post({ type: 'reviewSessions', revision, tool, sessions: [],
        error: '單 Repo 工作區請設定 gitlabWorkspace.reviewRuntimePath，路徑須位於各 Git Repo 外。' });
      return;
    }
    if (this.reviewWatcherRoot !== root + '\0' + revision + '\0' + tool && vscode.workspace.createFileSystemWatcher) {
      this.reviewWatcher?.dispose();
      this.reviewWatcherRoot = root + '\0' + revision + '\0' + tool;
      this.reviewWatcher = vscode.workspace.createFileSystemWatcher(new vscode.RelativePattern(
        vscode.Uri.file(path.dirname(root)), path.basename(root) + '/jobs/*.json'));
      const refresh = (): void => {
        if (this.reviewRefreshTimer) clearTimeout(this.reviewRefreshTimer);
        this.reviewRefreshTimer = setTimeout(() => {
          if (!this.disposed) void this.loadReviewSessions(revision, tool);
        }, 150);
      };
      this.reviewWatcher.onDidCreate(refresh); this.reviewWatcher.onDidChange(refresh); this.reviewWatcher.onDidDelete(refresh);
    }
    try {
      const sessions = (await Promise.all(reviewRuntimeCandidates(root, workspace, tool).map(runtime =>
        readReviewSessions(runtime, workspace, (skills.reviewerRepositories ?? []).map(repo => repo.path), tool)))).flat().sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
      const selected = tool === 'release-reviewer' && requestId ? sessions.find(session => session.requestId === requestId) : undefined;
      if (selected && requestId) {
        try {
          const located = await this.locateReviewSession({ revision, tool, requestId });
          if (selected.updatedAt !== located.job.updated_at || selected.state !== located.job.state) throw new Error('審查狀態已更新，請重新讀取進度。');
          if (!['ready', 'reviewing', 'validating'].includes(located.job.state)) throw new Error('這份審查目前沒有可讀取的進度。');
          if (skills.installed.status !== 'installed' || !skills.root) throw new Error('請先安裝目前工作區的工作流程包。');
          const { binding, marker } = await this.verifiedReviewer(skills.root, tool);
          const saved = await readSavedReviewLaunch(located.root, requestId);
          if (saved && JSON.stringify(installedReviewerIdentity(saved.binding)) !== JSON.stringify(installedReviewerIdentity(binding))) {
            throw new Error('請使用原綁定的 Release Reviewer 與 WorkflowKit 套件讀取進度。');
          }
          const python = await resolvePythonRuntime(vscode.workspace.getConfiguration('gitlabWorkspace').get<string>('pythonPath', 'python'));
          const capabilities = await readReviewerCapabilities(binding, python, workspace, marker);
          if (capabilities?.schema !== 'ReviewCapabilities/v1' || capabilities.features?.status_summary !== true) {
            throw new Error('目前安裝的 Release Reviewer 不支援唯讀進度。');
          }
          const command = await workflowKitPythonCommand(python, binding.workflow_kit_runner,
            ['-X', 'utf8', '-B', binding.script_path, 'status', '--summary', '--runtime-root', located.root, '--request-id', requestId],
            { readOnly: true, installation: marker });
          const result = await execFileAsync(command.executable, command.args, { env: python.env, encoding: 'utf8',
            windowsHide: true, timeout: 15_000, maxBuffer: 64 * 1024 });
          await this.workflowKit.assertInstallationCurrent(marker, tool);
          const latest = await readReviewJob(located.root, requestId, workspace, located.paths, tool);
          if (latest.updated_at !== located.job.updated_at || latest.state !== located.job.state) throw new Error('審查狀態已更新，請重新讀取進度。');
          const summary: unknown = JSON.parse(result.stdout);
          if (!summary || typeof summary !== 'object' || (summary as { state?: unknown }).state !== latest.state) {
            throw new Error('審查狀態已更新，請重新讀取進度。');
          }
          selected.releaseProgress = parseReleaseReviewProgress(summary, requestId);
        } catch (error) {
          selected.releaseProgressError = readableError(error);
        }
      }
      if (!this.disposed && revision === this.getSkillsContext().revision) this.post({ type: 'reviewSessions', revision, tool, sessions });
    } catch (error) {
      if (!this.disposed && revision === this.getSkillsContext().revision) this.post({ type: 'reviewSessions', revision, tool, sessions: [], error: readableError(error) });
    }
  }

  private async verifiedReviewer(root: string, tool: ReviewerToolId, proof?: WorkflowKitStatusProof) {
    const installation = await this.workflowKit.verifyInstallation(root, { reviewer: true, proof });
    return { marker: installation.marker, binding: await readInstalledReviewerBinding(root, tool, installation) };
  }

  private async locateReviewSession(request: { revision: string; requestId: string; tool: ReviewerToolId }) {
    if (!isReviewerTool(request.tool)) throw new Error('無效的審查工具。');
    const skills = this.getSkillsContext();
    const preferred = request.tool === 'merge-reviewer' ? skills.reviewRuntimeRoot : skills.releaseReviewRuntimeRoot;
    if (skills.revision !== request.revision || !preferred || !(skills.workspaceRoot ?? skills.root)) throw new Error('目前審查環境已變更，請重新讀取。');
    const workspace = (skills.workspaceRoot ?? skills.root)!;
    const repositories = skills.reviewerRepositories ?? [];
    const paths = repositories.map(repo => repo.path);
    const root = await resolveReviewRuntime(preferred, request.requestId, workspace, paths, request.tool);
    const job = await readReviewJob(root, request.requestId, workspace, paths, request.tool);
    return { skills, preferred, workspace, repositories, paths, root, job };
  }

  private async controlReviewSession(request: { revision: string; requestId: string; tool: ReviewerToolId },
    action: 'cancel' | 'refresh' | 'resume' | 'report', execution = false, statusProof?: WorkflowKitStatusProof): Promise<PreparedNativeReview | void> {
    const { skills, preferred, workspace, repositories, paths, root, job } = await this.locateReviewSession(request);
    const state = { tool: request.tool, state: job.state, cleanupPending: job.cleanup_pending, reportPath: job.report_path,
      privateRefCleanupPending: job.network_log?.private_ref_cleanup_pending, retainedContext: job.context_retained,
      recovery: { terminal: job.terminal === true, recoverable: job.recoverable === true } };
    const actions = reviewSessionActions(state);
    if (action === 'resume' && !actions.resume) throw new Error(job.state === 'published'
      ? '這份審查已發布；請開啟既有報告。需要新證據時使用重新同步。'
      : '這份審查已終止；請檢視診斷。重新同步會建立新的 request，不恢復已終止的審查。');
    if ((action === 'resume' || action === 'refresh') && request.tool === 'merge-reviewer') {
      if (!await sameReviewPath(job.inputs.workspace, workspace) ||
          !(await Promise.all(paths.map(repo => sameReviewPath(repo, job.inputs.project)))).some(Boolean)) {
        throw new Error('原審查的工作區或 Repo 身分不一致；請保留證據並使用原 helper 檢查。');
      }
      const prior = await readSavedReviewLaunch(root, request.requestId);
      if (prior && (prior.tool !== request.tool || !await sameReviewPath(prior.workspace, workspace) ||
        !await sameReviewPath(prior.project, job.inputs.project) || !await sameReviewPath(prior.runtime_root, root) ||
        (prior.workspace_file != null || job.inputs.workspace_file != null) && !await sameReviewPath(prior.workspace_file, job.inputs.workspace_file) ||
        prior.base !== job.inputs.base || prior.head !== job.inputs.head ||
        job.inputs.no_fetch !== undefined && (prior.no_fetch === true) !== job.inputs.no_fetch ||
        job.inputs.refresh !== undefined && (prior.refresh === true) !== job.inputs.refresh)) {
        throw new Error('原審查的啟動紀錄與工作紀錄不一致；請保留證據並使用原 helper 檢查。');
      }
      if (job.inputs.no_fetch === undefined && !(action === 'resume' && job.cleanup_pending)) {
        throw new Error('無法確認原審查的資料來源模式；請使用原 helper 恢復，或從表單建立新的審查。');
      }
      await assertMergeNetworkMode(root, job, prior, action === 'resume' && job.cleanup_pending === true);
    }
    if (action === 'cancel') {
      const retryCandidate = canRetryPrivateRefs(state, true);
      if (!actions.cancel && !retryCandidate) throw new Error('這份審查已結束，沒有可取消的工作。');
      if (skills.installed.status !== 'installed' || !skills.root) throw new Error('請先安裝目前工作區的工作流程包。');
      const python = await resolvePythonRuntime(vscode.workspace.getConfiguration('gitlabWorkspace').get<string>('pythonPath', 'python'));
      const { binding, marker } = await this.verifiedReviewer(skills.root, request.tool);
      const privateRefCleanupRetry = retryCandidate && supportsPrivateRefCleanup(await readReviewerCapabilities(binding, python, workspace, marker));
      if (!reviewSessionActions(state, privateRefCleanupRetry).cancel) throw new Error('請更新 ReleaseReviewer 後再重試回收 Git 暫存 ref。');
      await this.workflowKit.assertInstallationCurrent(marker, request.tool);
      await cancelReviewSession(root, request.requestId, workspace, paths, python,
        path.join(skills.root, '.agents', 'skills'), request.tool, binding.workflow_kit_runner, { installation: marker, privateRefCleanupRetry });
      await this.loadReviewSessions(request.revision, request.tool);
    } else if (action === 'report') {
      if (!job.report_path) throw new Error('這份審查尚未產生報告。');
      await access(job.report_path);
      await vscode.commands.executeCommand('markdown.showPreview', vscode.Uri.file(job.report_path));
    } else if (action === 'resume') {
      if (skills.installed.status !== 'installed' || !skills.root) throw new Error('請先安裝目前工作區的工作流程包。');
      const script = reviewSessionScript(path.join(skills.root, '.agents', 'skills'), request.tool);
      const { binding, marker } = await this.verifiedReviewer(skills.root, request.tool, statusProof);
      const python = await resolvePythonRuntime(vscode.workspace.getConfiguration('gitlabWorkspace').get<string>('pythonPath', 'python'));
      const capabilities = await readReviewerCapabilities(binding, python, workspace, marker);
      if (request.tool === 'merge-reviewer' && job.inputs.no_fetch === true &&
          !await readMergeNoFetchSupport(binding, capabilities, python, marker)) {
        throw new Error('目前安裝無法確認僅本機審查能力；請使用原 helper 或更新工作流程包。');
      }
      const statusCommand = capabilities?.schema === 'ReviewCapabilities/v1' && capabilities.features?.status_summary === true
        ? 'status --summary' : 'status';
      const wrapped = (argumentsText: string): string => binding.workflow_kit_runner
        ? `python -X utf8 -B ${JSON.stringify(binding.workflow_kit_runner.script_path)} -- python -X utf8 -B ${argumentsText}`
        : `python ${argumentsText}`;
      let prompt = `使用 $${request.tool} 恢復同一份固定版本審查。\n` +
        `目前已安裝入口：${JSON.stringify(binding)}。先核對工具身分與目前安裝 hashes，再由該 helper 驗證原 context 的相容性；保留原 capture 身分與固定 SHA，不重新 capture。此工作流程使用單一 Agent；不建立子 Agent。不相容時停止。\n` +
        `先執行已安裝 helper：${wrapped(`${JSON.stringify(script)} ${statusCommand} --runtime-root ${JSON.stringify(root)} --request-id ${request.requestId}`)}。\n` +
        '依 status 回傳的草稿、artifact、diagnostics 與 remaining 繼續必要 step → finish；維持原 request_id，不重新 capture。' +
        'input-repair／draft-repair 須依 status/errors 實際指向修正操作檔、operation 欄位或草稿的讀取／JSON 錯誤，再沿用同一 request_id 與成功的 operation IDs 繼續；依 recoverable/terminal 與 job.state 判斷 exit 3。' +
        'owned evidence 損壞須遵守 helper 的終止判斷，不得從業務 Repo 補回或重新 capture 掩蓋。' +
        '已發布時依 review_outcome 區分發布成功與審查完整性；摘要缺失應明示未知，不推測報告內容。若 cleanup_pending，使用 finish 重試清理並回傳既有報告；其他已發布狀態回傳收據中的報告連結及原有審查缺口，不把發布成功視為審查完整。';
      const boundRelease = request.tool === 'release-reviewer' &&
        await access(path.join(reviewRunnerRuntime(root), 'launch', request.requestId + '.json')).then(() => true, (error: NodeJS.ErrnoException) => {
          if (error.code === 'ENOENT') return false;
          throw error;
        });
      const structured = supportsReviewLaunch(binding, capabilities);
      if (boundRelease && !structured) throw new Error('請使用原綁定的 Release Reviewer 與 WorkflowKit 套件恢復審查。');
      if (structured && (request.tool === 'merge-reviewer' || boundRelease)) {
        const launch = await saveReviewLaunchRequest({ schema: 'ReviewLaunchRequest/v1', tool: request.tool, request_id: request.requestId,
          workspace, project: job.inputs.project, base: job.inputs.base, head: job.inputs.head, runtime_root: root,
          ...(job.inputs.workspace_file ? { workspace_file: job.inputs.workspace_file } : {}), binding,
          ...(request.tool === 'merge-reviewer' ? { no_fetch: job.inputs.no_fetch } : {}),
          ...(job.inputs.refresh !== undefined ? { refresh: job.inputs.refresh } : {}),
          draft_format: request.tool === 'merge-reviewer' ? 'compact' : 'v3' },
        job.cleanup_pending ? 'finish' : 'status', true);
        const cardId = request.tool === 'merge-reviewer' ? 'merge-repo' : 'release-review';
        const card = getSkillGuideCards(skills.mode === 'group' ? 'group' : 'repository').find(item => item.id === cardId)!;
        const promptRepositories = await Promise.all(repositories.map(async repo => await sameReviewPath(repo.path, job.inputs.project)
          ? { ...repo, path: launch.request.project } : repo));
        prompt = buildSkillGuidePrompt(card, { [`${cardId}.repo`]: launch.request.project, [`${cardId}.base`]: job.inputs.base,
          [`${cardId}.head`]: job.inputs.head, ...(request.tool === 'merge-reviewer' ? {
            [`${cardId}.network`]: launch.request.no_fetch ? MERGE_NETWORK_LOCAL : MERGE_NETWORK_DEFAULT } : {}) }, { root: skills.root, workspaceRoot: launch.request.workspace, repositories: promptRepositories,
          reviewerRequestId: request.requestId, reviewLaunch: launch });
      }
      if (request.tool === 'release-reviewer' && job.phase === 'publication-retry' && Array.isArray(job.errors) &&
          job.errors.some((item: unknown) => item && typeof item === 'object' && (item as { code?: unknown }).code === 'publication.io')) {
        prompt += '\n前次報告輸出失敗。先確認使用者已修復輸出位置，再沿用原 request 與固定證據重試 finish；不可重新擷取。';
      }
      prompt = '本次停用 Model Routing，由目前 Agent 沿原 request 完成原生審查，沿用目前模型與強度。\n' +
        (request.tool === 'merge-reviewer' && job.inputs.no_fetch === true ? '沿用僅本機模式：不執行 Git fetch 或套件上游 Web Search。\n' : '') + prompt;
      const verifyHandoff = () => this.workflowKit.assertInstallationCurrent(marker, request.tool);
      if (execution) return { prompt, reviewRequestId: request.requestId, runtimeRoot: root, workspace,
        repository: job.inputs.project, runner: binding.workflow_kit_runner, localOnly: job.inputs.no_fetch, verifyHandoff };
      await verifyHandoff();
      await vscode.env.clipboard.writeText(prompt);
      this.post({ type: 'message', message: '已複製恢復審查指令；貼入 Codex 後沿用同份固定證據。' });
    } else {
      const cardId = request.tool === 'merge-reviewer' ? 'merge-repo' : 'release-review';
      const card = getSkillGuideCards(skills.mode === 'group' ? 'group' : 'repository').find(item => item.id === cardId)!;
      if (!skills.root) throw new Error('請先安裝目前工作區的工作流程包。');
      const { binding, marker } = await this.verifiedReviewer(skills.root, request.tool, statusProof);
      const python = await resolvePythonRuntime(vscode.workspace.getConfiguration('gitlabWorkspace').get<string>('pythonPath', 'python'));
      const reviewerCapabilities = await readReviewerCapabilities(binding, python, workspace, marker);
      const noFetch = request.tool === 'merge-reviewer' && job.inputs.no_fetch === true;
      if (noFetch && !await readMergeNoFetchSupport(binding, reviewerCapabilities, python, marker)) {
        throw new Error('目前安裝無法確認僅本機審查能力；請更新工作流程包。');
      }
      const nextRequestId = randomUUID().replaceAll('-', '');
      const context: SkillGuideContext = { profile: skills.mode === 'group' ? 'group' : 'repository', root: skills.root,
        workspaceRoot: workspace, workspaceFile: skills.workspaceFile, repositories,
        reviewRuntimeRoot: skills.reviewRuntimeRoot, releaseReviewRuntimeRoot: skills.releaseReviewRuntimeRoot, reviewAuthScope: skills.reviewAuthScope,
        reviewerBinding: binding, workflowKitRunner: binding?.workflow_kit_runner, reviewerCapabilities, reviewerRequestId: nextRequestId,
        modelRouting: false };
      if (supportsReviewLaunch(binding, reviewerCapabilities)) {
        context.reviewLaunch = await saveReviewLaunchRequest({ schema: 'ReviewLaunchRequest/v1', tool: request.tool, request_id: nextRequestId,
          workspace, project: job.inputs.project, base: job.inputs.base, head: job.inputs.head, runtime_root: preferred,
          ...(skills.workspaceFile ? { workspace_file: skills.workspaceFile } : {}),
          ...(skills.reviewAuthScope ? { auth_scope: skills.reviewAuthScope } : {}), binding: binding!,
          draft_format: request.tool === 'merge-reviewer' ? 'compact' : 'v3', refresh: true,
          ...(noFetch ? { no_fetch: true } : {}) });
      }
      const prompt = buildSkillGuidePrompt(card, {
        [`${cardId}.repo`]: job.inputs.project, [`${cardId}.base`]: job.inputs.base, [`${cardId}.head`]: job.inputs.head,
        ...(request.tool === 'merge-reviewer' ? { [`${cardId}.network`]: noFetch ? MERGE_NETWORK_LOCAL : MERGE_NETWORK_DEFAULT } : {}),
      }, context);
      const refreshPrompt = (context.reviewLaunch ? prompt : prompt.replace(' start ', ' start --refresh ')) + '\n使用已準備的新 request_id，保留既有審查的固定版本與報告。';
      const verifyHandoff = () => this.workflowKit.assertInstallationCurrent(marker, request.tool);
      if (execution) return { prompt: refreshPrompt, reviewRequestId: nextRequestId, runtimeRoot: preferred, workspace,
        repository: job.inputs.project, runner: binding.workflow_kit_runner, localOnly: noFetch, verifyHandoff };
      await verifyHandoff();
      await vscode.env.clipboard.writeText(refreshPrompt);
      this.post({ type: 'message', message: noFetch ? '已複製本機重新審查指令；貼入 Codex 後使用目前本機分支。' : '已複製重新同步審查指令；貼入 Codex 執行後才會取得新版本。' });
    }
  }

  private async replyMergeRequest(projectId: number, iid: number, discussionId: string, body: string): Promise<void> {
    const detail = this.selectedMergeRequest;
    if (detail?.request.project_id !== projectId || detail.request.iid !== iid || !detail.discussions.some((item) => item.id === discussionId)) throw new Error('找不到這則 MR 討論，請重新整理。');
    await this.publishMergeRequestText(projectId, iid, body, discussionId);
  }

  private async publishMergeRequestText(projectId: number, iid: number, body: string, discussionId?: string, beforePublish?: () => Promise<void>): Promise<void> {
    await this.resolveGroupProject(projectId);
    if (!body.trim() || body.length > 50_000) throw new Error('請輸入 1 到 50,000 字的 MR 評論。');
    const client = await this.session.getClient();
    const latest = await client.getMergeRequest(projectId, iid);
    const detail = this.selectedMergeRequest;
    if (!detail || detail.request.project_id !== projectId || detail.request.iid !== iid || latest.diff_refs?.head_sha !== detail.request.diff_refs?.head_sha) {
      throw new Error('MR head SHA 已變更或審查內容已切換，請先重新整理。');
    }
    if (discussionId && !detail.discussions.some((item) => item.id === discussionId)) throw new Error('找不到這則 MR 討論，請重新整理。');
    const connectedScope = this.connectedScopeKey();
    if (!connectedScope) throw new Error('請先確認 GitLab 帳號及 Group。');
    const operationId = this.operationContext.getStore();
    const key = createHash('sha256').update([connectedScope, projectId, iid, latest.diff_refs?.head_sha ?? '', discussionId ?? '', body.trim()].join('\0')).digest('hex');
    const marker = `<!-- gitlab-workspace:mr-write:${key} -->`;
    if (this.mrWritesInFlight.has(key)) throw new Error('此 MR 評論正在處理中。');
    this.mrWritesInFlight.add(key);
    try {
    const pending = this.pendingMrWrites().find(item => item.key === key && item.connectedScope === connectedScope);
    const hasMarker = async (): Promise<boolean> => {
      const discussions = await client.listMergeRequestDiscussions(projectId, iid);
      return discussions.some((discussion) => discussion.notes.some((note) => note.body.includes(marker)));
    };
    if (await hasMarker()) {
      await this.savePendingMrWrite(undefined, key);
      this.noteOutcome({ effect: 'applied' });
      this.post({ type: 'message', message: '已在 GitLab 找到這筆評論，已完成對帳。' });
      await this.reconcileAfterWrite(() => this.refreshMergeRequestData(projectId, iid, 'discussions'));
      return;
    }
    if (pending) {
      const confirm = await vscode.window.showWarningMessage('先前的評論送出結果仍不確定。已查詢 GitLab 但尚未找到標記；請先人工確認此 MR，確認不存在後才可重試。', { modal: true }, '我已確認不存在，重試');
      if (confirm !== '我已確認不存在，重試') { this.noteOutcome({ status: 'cancelled', effect: 'none' }); return; }
    }
    const journal = { key, marker, connectedScope, operationId, projectId, iid, discussionId };
    await this.savePendingMrWrite({ ...journal, state: 'sending' }, key);
    const markedBody = `${body.trim()}\n\n${marker}`;
    try {
      await beforePublish?.();
    } catch (error) {
      await this.savePendingMrWrite(undefined, key);
      throw error;
    }
    try {
      if (discussionId) await client.replyToMergeRequestDiscussion(projectId, iid, discussionId, markedBody);
      else await client.createMergeRequestNote(projectId, iid, markedBody);
    } catch (error) {
      const found = await hasMarker().catch(() => false);
      if (!found) {
        await this.savePendingMrWrite({ ...journal, state: 'uncertain' }, key);
        this.noteOutcome({ effect: 'unknown' });
        throw new Error(`評論送出結果尚未確認；已保留對帳標記，請先檢查 GitLab，不會自動重送。${readableError(error)}`, { cause: error });
      }
    }
    await this.savePendingMrWrite(undefined, key);
    this.post({ type: 'message', message: discussionId ? '已回覆 MR 討論。' : '已發布 MR 評論。' });
    this.noteOutcome({ effect: 'applied' });
    await this.reconcileAfterWrite(() => this.refreshMergeRequestData(projectId, iid, 'discussions'));
    } finally { this.mrWritesInFlight.delete(key); }
  }

  private async confirmOperationResult(targetOperationId: string, recovery?: OperationRecoveryMetadata): Promise<void> {
    if (typeof targetOperationId !== 'string' || !/^[a-z0-9-]{1,100}$/i.test(targetOperationId)) throw new Error('待核對的操作識別碼無效。');
    const target = this.operations.get(targetOperationId);
    if (target && isActiveOperation(target)) throw new Error('操作仍在執行，請等候結束後再核對結果。');
    const scopeRequest = { type: 'confirmOperationResult', targetOperationId, recovery };
    const currentScope = this.actionScope(scopeRequest);
    let recovered: WorkspaceOperationState | undefined;
    if (recovery) {
      const validString = (value: unknown, max: number) => typeof value === 'string' && value.length > 0 && value.length <= max && !/[\r\n\0]/.test(value);
      if (recovery.requestId !== targetOperationId || recovery.kind !== 'write' || !validString(recovery.resourceKey, 500) ||
          !validString(recovery.action, 100) || !validString(recovery.label, 200) ||
          recovery.correlationId !== undefined && !validString(recovery.correlationId, 128) ||
          recovery.lockKey !== undefined && !validString(recovery.lockKey, 1000)) throw new Error('先前操作的恢復資料無效，請保留草稿並到 GitLab 或 Repo 核對。');
      // Recovery imports only a receipt after explicit confirmation. It never imports a request body or runs an action.
      recovered = { requestId: targetOperationId, resourceKey: recovery.resourceKey, action: recovery.action, label: recovery.label,
        correlationId: recovery.correlationId, lockKey: recovery.lockKey, kind: 'write', scopeRevision: currentScope,
        phase: '等待人工核對先前操作', status: 'failed', effect: 'unknown', startedAt: Date.now() };
    }
    if (target && target.effect !== 'unknown') throw new Error('這筆操作已經取得明確結果，無需再次核對。');
    if (!target && !recovered) throw new Error('找不到目前連線的待確認操作；請先到 GitLab 或 Repo 人工核對結果。');
    const previousContext = !target || target.hostSessionId !== this.operations.sessionId || target.scopeRevision !== currentScope;
    if (previousContext && !recovered) throw new Error('這筆操作屬於其他帳號或工作區，請切回原工作區後核對。');
    const identity = target ?? recovered!;
    if (!previousContext && (identity.resourceKey.startsWith('mr:') || identity.resourceKey.startsWith('time:'))) throw new Error('請使用此 MR 或工時紀錄的專用結果核對操作。');
    this.operationPhase('confirmOperationResult', '等待人工確認操作結果…');
    const notice = previousContext ? '這筆操作來自先前的工作階段或其他工作區，系統無法代為確認結果。請先切至原 GitLab 或 Repo 人工核對。\n' : '';
    const choice = await vscode.window.showWarningMessage(`${notice}請先在 GitLab 或本機 Repo 核對「${identity.label}」（${identity.resourceKey}）的結果。只有確認結果後，才選擇下列項目解除待確認狀態；系統不會重新執行或重送操作。`,
      { modal: true }, '已確認完成', '已確認未執行');
    if (choice !== '已確認完成' && choice !== '已確認未執行') { this.noteOutcome({ status: 'cancelled', effect: 'none' }); return; }
    if (currentScope !== this.actionScope(scopeRequest)) throw new Error('帳號或工作區已變更，請重新核對。');
    const latest = this.operations.get(targetOperationId);
    if (latest && isActiveOperation(latest)) throw new Error('操作仍在執行，請等候結束後再核對結果。');
    if (latest && latest.effect !== 'unknown') throw new Error('操作結果已更新，請重新確認目前狀態。');
    const outcome = { status: 'succeeded' as const, effect: choice === '已確認完成' ? 'applied' as const : 'none' as const, error: undefined,
      phase: choice === '已確認完成' ? '已人工核對，操作已完成' : '已確認未執行，可重新操作' };
    if (target) this.operations.resolveUnknown(targetOperationId, outcome);
    else this.operations.recoverConfirmed(recovered!, outcome);
  }

  private async reconcileMergeRequestWrite(projectId: number, iid: number): Promise<void> {
    await this.resolveGroupProject(projectId); requireIssueIid(iid);
    const scope = this.operationScope();
    const resourceKey = `mr:${projectId}:${iid}`;
    const pending = this.pendingMrWrites().filter(item => item.projectId === projectId && item.iid === iid &&
      item.connectedScope === this.connectedScopeKey());
    const client = await this.session.getClient();
    this.operationPhase('reconcileMergeRequestWrite', '正在 GitLab 核對評論標記…');
    const discussions = await client.listMergeRequestDiscussions(projectId, iid);
    if (scope !== this.operationScope()) { this.noteOutcome({ status: 'cancelled', effect: 'none' }); return; }
    if (!pending.length) throw new Error('找不到待核對的評論標記，請先在 GitLab 人工確認。');
    const found = pending.filter(item => discussions.some(discussion => discussion.notes.some(note => note.body.includes(item.marker))));
    if (found.length !== pending.length) {
      this.operationPhase('reconcileMergeRequestWrite', '等待人工確認 GitLab 寫入結果…');
      const confirmed = await vscode.window.showWarningMessage('已成功查詢 GitLab，尚未找到待確認評論的標記。請先檢查 MR，只有確認評論不存在後，才能解除待確認狀態；這次核對不會重新送出評論。',
        { modal: true }, '已確認評論不存在');
      if (confirmed !== '已確認評論不存在') { this.noteOutcome({ status: 'cancelled', effect: 'none' }); return; }
      if (scope !== this.operationScope()) throw new Error('帳號或工作區已變更，請重新核對。');
    }
    for (const item of pending) {
      if (item.operationId) {
        const effect = found.includes(item) ? 'applied' : 'none';
        const outcome = { status: 'succeeded', effect, phase: '已核對 MR 留言' } as const;
        if (this.operations.get(item.operationId)) this.operations.resolveUnknown(item.operationId, outcome);
        else this.operations.recoverConfirmed({
          requestId: item.operationId, resourceKey, action: item.discussionId ? 'replyMergeRequest' : 'postMergeRequestNote',
          label: '核對 MR 留言', kind: 'write', scopeRevision: scope,
          phase: '核對 MR 留言', status: 'failed', effect: 'unknown', startedAt: Date.now()
        }, outcome);
      }
      await this.savePendingMrWrite(undefined, item.key);
    }
    await this.refreshMergeRequestData(projectId, iid, 'discussions');
    this.post({ type: 'message', message: found.length ? '已在 GitLab 找到評論，完成寫入結果核對。' : '已確認評論不存在，現在可重新送出。' });
  }

  private async approveMergeRequest(projectId: number, iid: number, sha: string): Promise<void> {
    if (this.session.metadata?.enterprise !== true) throw new Error(this.session.metadata?.enterprise === false
      ? 'GitLab Community Edition 不支援 MR 核准 API。' : 'GitLab 版別尚未確認，請先重新檢查站台資料。');
    await this.resolveGroupProject(projectId);
    requireIssueIid(iid);
    const client = await this.session.getClient();
    const latest = await client.getMergeRequest(projectId, iid);
    if (!sha || latest.diff_refs?.head_sha !== sha) throw new Error('MR head SHA 已變更，請重新整理審查結果。');
    const confirm = await vscode.window.showInformationMessage(`核准 ${latest.references?.full ?? `!${iid}`}，SHA ${sha.slice(0, 12)}？`, { modal: true }, '核准');
    if (confirm !== '核准') { this.noteOutcome({ status: 'cancelled', effect: 'none' }); return; }
    await client.approveMergeRequest(projectId, iid, sha);
    this.post({ type: 'message', message: '已送出 MR 核准。' });
    this.noteOutcome({ effect: 'applied' });
    await this.reconcileAfterWrite(() => this.refreshMergeRequestData(projectId, iid, 'summary'));
  }

  private async mergeMergeRequest(projectId: number, iid: number, sha: string): Promise<void> {
    const epoch = this.session.connectionEpoch, groupId = this.session.selectedGroup?.id;
    const sameMergeScope = () => epoch === this.session.connectionEpoch && groupId === this.session.selectedGroup?.id;
    const requireMergeScope = () => { if (!sameMergeScope()) throw new Error('帳號或 Group 已變更，請重新確認。'); };
    await this.resolveGroupProject(projectId);
    requireMergeScope();
    requireIssueIid(iid);
    const client = await this.session.getClient();
    const updateAvailability = (request: GitLabMergeRequest | undefined, availability: import('../api/actionAvailabilityProtocol').ActionAvailability): void => {
      if (!sameMergeScope()) return;
      const selected = this.selectedMergeRequest;
      if (!selected || selected.request.project_id !== projectId || selected.request.iid !== iid) return;
      const next = request ?? selected.request;
      const sameDiff = this.mergeRequestDiffIdentity(selected.request) === this.mergeRequestDiffIdentity(next);
      this.selectedMergeRequest = { ...this.getMergeRequestDetail(next, selected, sameDiff), mergeAvailability: availability };
      this.sendSnapshot();
    };
    const readLatest = async (): Promise<GitLabMergeRequest> => {
      try { return await client.getMergeRequest(projectId, iid); }
      catch (error) { updateAvailability(undefined, { status: 'unknown', reason: '無法重新確認 MR 合併條件，請重試。' }); throw error; }
    };
    const latest = await readLatest();
    requireMergeScope();
    const availability = mergeAvailability(latest, sha);
    if (availability.status !== 'allowed') { updateAvailability(latest, availability); throw new Error(availability.reason ?? '合併條件尚未確認。'); }
    let target: Awaited<ReturnType<typeof client.getRepositoryBranch>>;
    try { target = await client.getRepositoryBranch(latest.target_project_id ?? projectId, latest.target_branch); }
    catch (error) { updateAvailability(latest, { status: 'unknown', reason: '無法確認目標分支，請重新檢查。' }); throw error; }
    requireMergeScope();
    const confirm = await vscode.window.showWarningMessage(
      `確認合併 ${latest.references?.full ?? `!${iid}`}？\n來源：${latest.source_branch}\n目標：${latest.target_branch}\n來源 SHA：${sha}\n目標最新 SHA：${target.commit.id}\nGitLab 專案規則仍會檢查 Pipeline 與合併權限。`,
      { modal: true }, '合併 MR'
    );
    if (confirm !== '合併 MR') { this.noteOutcome({ status: 'cancelled', effect: 'none' }); return; }
    requireMergeScope();
    const confirmed = await readLatest();
    requireMergeScope();
    const confirmedAvailability = mergeAvailability(confirmed, sha);
    if (confirmedAvailability.status !== 'allowed') { updateAvailability(confirmed, confirmedAvailability); throw new Error(confirmedAvailability.reason ?? '合併條件尚未確認。'); }
    if (confirmed.source_branch !== latest.source_branch || confirmed.target_branch !== latest.target_branch ||
        confirmed.source_project_id !== latest.source_project_id || confirmed.target_project_id !== latest.target_project_id) {
      updateAvailability(confirmed, { status: 'unknown', reason: 'MR 來源或目標已變更，請重新整理後再合併。' });
      throw new Error('MR 來源或目標已變更，請重新整理後再合併。');
    }
    requireMergeScope();
    await client.mergeMergeRequest(projectId, iid, sha);
    this.post({ type: 'message', message: 'GitLab 已接受 MR 合併要求。' });
    this.noteOutcome({ effect: 'applied' });
    await this.reconcileAfterWrite(() => this.refreshMergeRequestData(projectId, iid, 'summary'));
  }











  private pendingMrWrites(): PendingMrWrite[] {
    const entries = this.context.globalState.get<PendingMrWrite[]>(MR_WRITES_KEY, []) ?? [];
    return Array.isArray(entries) ? entries.filter((item) => item && typeof item.key === 'string' && typeof item.marker === 'string' && typeof item.connectedScope === 'string' &&
      Number.isSafeInteger(item.projectId) &&
      Number.isSafeInteger(item.iid) && (item.state === 'sending' || item.state === 'uncertain')) : [];
  }

  private async savePendingMrWrite(entry: PendingMrWrite | undefined, key: string): Promise<void> {
    const entries = this.pendingMrWrites().filter(item => item.key !== key);
    if (entry && entries.length >= 250) throw new Error('待核對的 MR 寫入已達 250 筆，請先核對既有結果後再發布。');
    if (entry) entries.unshift(entry);
    await this.context.globalState.update(MR_WRITES_KEY, entries);
  }

  private async assertWorkflowKitReady(tool: ReviewerToolId, root: string, check: () => void): Promise<WorkflowKitStatusProof> {
    const feature = tool === 'merge-reviewer' ? 'merge-repo' : 'release-review';
    const currentSkills = (requireRoot = false): SkillsContext => {
      check();
      const skills = this.getSkillsContext();
      if (skills.root && !sameLocalPath(skills.root, root)) throw new Error('專案根目錄已變更，請重新執行審查。');
      if (requireRoot && !skills.root) throw new Error(skills.reason ?? '請先選擇專案資料夾。');
      const kit = this.workflowKit.snapshot;
      if (kit.installing && kit.installTarget.root && sameLocalPath(kit.installTarget.root, root)) {
        throw new Error('此專案的技能包正在安裝中，請等候完成後再執行操作。');
      }
      return skills;
    };
    const installedVersion = (skills: SkillsContext) => skills.installed.status === 'installed' && skills.installed.profile === skills.mode &&
      workflowKitInterfaceCompatible(skills.installed) && workflowKitInstallationVerified(skills.installed) ? skills.installed.version : undefined;
    const readyVersion = (skills: SkillsContext) => skills.root && skills.availableFeatures.includes(feature) ? installedVersion(skills) : undefined;
    const verify = (expectedInstalledVersion: string, evidence: { proof?: WorkflowKitStatusProof; requireCachedProof?: boolean } = {}) =>
      this.workflowKit.verifyInstallation(root, { reviewer: true, expectedInstalledVersion, ...evidence });

    let skills = currentSkills();
    const expectedVersion = readyVersion(skills);
    let installation: VerifiedWorkflowKitInstallation | undefined;
    let observedVersion: string | undefined;
    if (expectedVersion) {
      try { installation = await verify(expectedVersion); }
      catch (error) {
        if (!(error instanceof WorkflowKitVersionMismatchError)) throw error;
        observedVersion = error.actualVersion;
      }
    }
    if (!installation) {
      skills = currentSkills();
      if (observedVersion && readyVersion(skills) === observedVersion) {
        // Another review may have published a fresh proof while this one was reading the manifest.
        installation = await verify(observedVersion, { requireCachedProof: true });
      } else {
        const proof = await this.refreshWorkflowKit();
        skills = currentSkills(true);
        if (skills.mode === 'unavailable') throw new Error(skills.reason ?? '請先選擇專案資料夾。');
        const version = installedVersion(skills);
        if (!version) throw new Error(skills.reason ?? '請先在設定中安裝或更新目前專案的工作流程包。');
        if (!skills.availableFeatures.includes(feature)) throw new Error(skills.reason ?? '目前安裝的工作流程包不提供所選 Reviewer。');
        if (observedVersion && version !== observedVersion) throw new WorkflowKitVersionMismatchError(version);
        if (!proof || !sameLocalPath(proof.root, root)) throw new Error('WorkflowKit 安裝尚未通過驗證。');
        installation = await verify(version, { proof });
      }
    }
    currentSkills(true);
    if (!sameLocalPath(installation.marker.root, root)) throw new Error('專案根目錄已變更，請重新執行審查。');
    await this.workflowKit.assertInstallationCurrent(installation.marker, tool);
    await readInstalledReviewerBinding(root, tool, installation);
    await this.workflowKit.assertInstallationCurrent(installation.marker);
    currentSkills(true);
    return installation.marker;
  }

  private async workflowKitHelper(root?: string): Promise<WorkflowKitHelper> {
    return this.workflowKit.statusHelper(root);
  }

  /** Process execution stays behind an injected adapter; the service owns serialization and results. */
  private async runWorkflowKitHelper(args: string[], timeout = 10 * 60_000,
    beforeLaunch?: () => void | Promise<void>, installerPath?: string, ba?: WorkflowKitBaInstallRuntime): Promise<Record<string, unknown>> {
    this.operationPhase('', '正在準備 Skills 執行環境…');
    const pythonPath = vscode.workspace.getConfiguration('gitlabWorkspace').get<string>('pythonPath', 'python');
    const python = ba?.python ?? await resolvePythonRuntime(pythonPath);
    await beforeLaunch?.();
    this.operationPhase('', args[0] === 'install' && ba ? '正在安裝 Skills 與 BA Python 環境…' :
      args[0] === 'install' ? '正在安裝 Skills…' : args[0] === 'inspect' ? '正在驗證工作流程包…' : '正在檢查 Skills 安裝狀態…');
    const helper: WorkflowKitHelper = installerPath ? { path: installerPath, version: '' }
      : await this.workflowKitHelper(args[0] === 'status' ? args[1] : undefined);
    try {
    if (args[0] === 'status' && helper.version) {
      const index = args.indexOf('--expected-version');
      const version = helper.version;
      args = index >= 0 ? [...args.slice(0, index + 1), version, ...args.slice(index + 2)]
        : [...args, '--expected-version', version];
    }
    const result = await execLeasedFile(python.executable, [...python.args, ...(ba ? ['-X', 'utf8', '-I', '-B'] : []), helper.path, ...args], {
      cwd: this.context.extensionUri.fsPath, env: ba ? { ...python.env, GITLAB_WORKSPACE_BA_AUTH: ba.authorization } : python.env,
      timeout, maxBuffer: 1024 * 1024
    }, helper.recovery ? [helper.recovery] : []).catch((error: unknown) => {
      const stdout = error && typeof error === 'object' && 'stdout' in error && typeof error.stdout === 'string' ? error.stdout : '';
      const stderr = error && typeof error === 'object' && 'stderr' in error && typeof error.stderr === 'string' ? error.stderr : '';
      throw workflowKitFailure(stdout) ?? workflowKitFailure(stderr) ?? error;
    });
    const value = parseLastJsonLine(result.stdout) as Record<string, unknown>;
    if (value.ok !== true) throw workflowKitFailure(result.stdout) ?? new Error('Workflow kit operation was not confirmed.');
    return value;
    } finally { await helper.release?.(); }
  }

  private async refreshWorkflowKitReleases(source: RemoteToolSource = this.workflowKit.snapshot.source): Promise<void> {
    const check = this.captureProjectAccess();
    const releases = await this.workflowKit.checkReleases(source, check);
    if (releases.length === 0) this.post({ type: 'message', message: `${source === 'github' ? 'GitHub' : 'Gitea'} 目前沒有正式 WorkflowKit Release。` });
  }

  private getWorkflowKitPolicy(): WorkflowKitPolicy {
    const target = this.workflowKit.snapshot.installTarget;
    return hostWorkspaceCore().workflowKitPolicy({ profile: target.root && target.root === this.projectContext?.root
      ? target.profile : this.workspaceMatch?.profile,
      workspaceChanging: this.pendingWorkspaceRefresh,
      hasWorkspace: !!vscode.workspace.workspaceFolders?.length });
  }

  /** Pin the selected project and its settings across dialogs and queued helpers. */
  private captureProjectAccess(groupScoped = false): () => void {
    const signature = () => JSON.stringify([this.projectContextSignature(), this.workspaceFoldersGeneration,
      groupScoped ? this.session.connectionEpoch : undefined, groupScoped ? this.session.selectedGroup?.id : undefined]);
    const expected = signature();
    const check = () => {
      if (groupScoped && this.accountTransitionBusy) throw new Error('帳號正在驗證或切換，請稍後再操作。');
      if (signature() !== expected) throw new Error('專案根目錄或帳號已變更，請重新執行操作。');
    };
    check(); return check;
  }

  private refreshWorkflowKit(publish = true, signal?: AbortSignal): Promise<WorkflowKitStatusProof | undefined> {
    return this.queueWorkflowKitRefresh('workspace', signal, current => this.refreshWorkflowKitNow(publish, signal, current));
  }

  private queueWorkflowKitRefresh(
    kind: 'workspace' | 'install',
    signal: AbortSignal | undefined,
    refresh: (current: () => boolean) => Promise<WorkflowKitStatusProof | undefined>
  ): Promise<WorkflowKitStatusProof | undefined> {
    if (signal?.aborted) return Promise.resolve(undefined);
    const workspaceRefresh = kind === 'workspace';
    const slot = workspaceRefresh ? 'workflowKitRefreshTask' : 'workflowKitInstallRefreshTask';
    const signature = this.projectContextSignature(), installing = this.workflowKit.snapshot.installing;
    const pending = this[slot];
    if (pending && pending.signature === signature && pending.installing === installing &&
        (!pending.signal || pending.signal === signal) && !pending.signal?.aborted) return pending.task;
    const generation = workspaceRefresh
      ? ++this.workflowKitRefreshGeneration
      : (this.workflowKitInstallRefreshGeneration = (this.workflowKitInstallRefreshGeneration ?? 0) + 1);
    const environmentGeneration = workspaceRefresh ? ++this.skillsEnvironmentGeneration : undefined;
    const current = () => !signal?.aborted && !this.disposed && (workspaceRefresh
      ? generation === this.workflowKitRefreshGeneration && environmentGeneration === this.skillsEnvironmentGeneration
      : generation === this.workflowKitInstallRefreshGeneration) &&
      signature === this.projectContextSignature() && installing === this.workflowKit.snapshot.installing;
    const task = Promise.resolve().then(() => refresh(current)).catch(error => {
      if ((!workspaceRefresh || signal) && !current()) return undefined;
      throw error;
    });
    const entry = { signature, installing, signal, task };
    this[slot] = entry;
    void task.finally(() => { if (this[slot] === entry) this[slot] = undefined; }).catch(() => undefined);
    return task;
  }

  private async refreshWorkflowKitNow(publish: boolean, signal: AbortSignal | undefined, current: () => boolean): Promise<WorkflowKitStatusProof | undefined> {
    if (!current()) return;
    const context = await this.resolveProjectContext();
    if (!current()) return;
    const match = context.root ? await this.inspectEnvironmentSnapshot(context.root, [], signal)
      : { status: 'unverified' as const, reason: context.error, repositories: [] };
    if (!current()) return;
    this.projectContext = context; this.workspaceMatch = match;
    this.groupRoot = context.root; this.workspaceRootError = context.error ?? match.reason;
    this.cloneRoot = context.root;
    void this.watchRepositoryRemotes(signal);
    const proof = await this.refreshWorkflowKitInstallState(publish, signal, context);
    if (!current()) return;
    if (this.activeMode === 'bmad' && this.panel?.visible !== false && this.webviewReady) {
      void this.refreshBmadWorkflow().catch(error => this.post({ type: 'error', message: readableError(error) }));
    }
    return proof;
  }

  /** Settings and installation need only the selected target, never its child repositories. */
  private refreshWorkflowKitInstallState(publish = true, signal?: AbortSignal, resolved?: ProjectRootContext): Promise<WorkflowKitStatusProof | undefined> {
    return this.queueWorkflowKitRefresh('install', signal,
      current => this.refreshWorkflowKitInstallStateNow(publish, signal, current, resolved));
  }

  private async refreshWorkflowKitInstallStateNow(publish: boolean, signal: AbortSignal | undefined,
    current: () => boolean, resolved?: ProjectRootContext): Promise<WorkflowKitStatusProof | undefined> {
    if (!current()) return;
    const context = resolved ?? await this.resolveProjectContext();
    if (!current()) return;
    const checked = context.root && !context.error ? await inspectWorkflowKitInstallRoot(context.root, signal) : undefined;
    if (!current()) return;
    if (context.folders.length === 1 && this.context.workspaceState.get<string>(PROJECT_FOLDER_KEY) !== context.selectedFolderUri) {
      await this.context.workspaceState.update(PROJECT_FOLDER_KEY, context.selectedFolderUri);
      if (!current()) return;
    }
    if (this.projectContext?.revision !== context.revision ||
        this.workspaceMatch?.root && (!context.root || !sameLocalPath(this.workspaceMatch.root, context.root)) ||
        this.workspaceMatch?.profile && this.workspaceMatch.profile !== checked?.profile) {
      this.workspaceMatch = { status: 'unverified', root: context.root, repositories: [], reason: context.error ?? checked?.error };
    }
    this.projectContext = context;
    this.groupRoot = context.root; this.workspaceRootError = context.error ?? checked?.error;
    this.cloneRoot = context.root;
    this.workflowKit.setContext({ revision: context.revision, root: context.root, manual: context.manual,
      profile: checked?.profile, error: context.error ?? checked?.error, remoteFingerprint: checked?.remoteFingerprint });
    this.skillsContextCache = undefined;
    if (publish) this.sendSnapshot();
    const proof = await this.workflowKit.refreshStatus(signal, false, current);
    if (!current()) return;
    const state = this.workflowKit.snapshot.state;
    const requestId = this.operationContext.getStore();
    const operation = requestId ? this.operations.get(requestId) : undefined;
    if (state.status === 'error' && operation?.action === 'refreshWorkflowKit') this.noteOutcome({ status: 'failed', error: state.message ?? 'Skills 狀態檢查失敗。' });
    else if (state.status === 'error' && operation?.effect === 'applied') this.noteOutcome({ refreshError: state.message ?? 'Skills 已更新，但狀態檢查失敗。' });
    if (publish) this.sendSnapshot();
    if (context.root && state.bmadMode) void this.refreshBmadEnvironment(context.root);
    return proof;
  }

  private async selectWorkflowKitInstallRoot(): Promise<void> {
    await this.selectProjectRoot();
  }

  private async resetWorkflowKitInstallRoot(): Promise<void> {
    await this.selectProjectRoot(true);
  }

  private async openWorkflowKitDownload(source: RemoteToolSource): Promise<void> {
    if (source !== 'gitea' && source !== 'github') throw new Error('Invalid download source.');
    this.captureProjectAccess()();
    await vscode.env.openExternal(vscode.Uri.parse(WORKFLOW_KIT_RELEASES[source]));
  }

  private async installWorkflowKit(releaseId: string): Promise<void> {
    this.operationPhase('installWorkflowKit', '正在核對安裝位置與 Skills…');
    await this.refreshWorkflowKitInstallState();
    const checkAccess = this.captureProjectAccess();
    const context = this.workflowKit.snapshot.context;
    if (!context?.root) throw new Error(this.workflowKit.snapshot.installTarget.error ?? '請先選擇技能包安裝資料夾。');
    const targetRoot = context.root;
    this.workflowKitRefreshGeneration++;
    try {
      const installed = await this.workflowKit.install(releaseId, {
        canInstall: () => {
          if (this.repositoryOperationInProgress || this.workflowKit.snapshot.installing || this.projectRootSelecting || this.workflowKit.snapshot.checkingRelease) {
            throw new Error('目前有技能包操作正在進行，請等候完成。');
          }
          if (this.busy && !this.refreshTask || ['checking', 'installing', 'needs-cleanup'].includes(this.workflowKit.snapshot.state.status)) {
            throw new Error(this.workflowKit.snapshot.state.message ?? '請等候檢查完成，或先處理目前安裝位置的工作與衝突。');
          }
        },
        checkAccess,
        validateTarget: async expected => {
          const fresh = await this.resolveProjectContext();
          if (expected.root !== targetRoot || fresh.error || fresh.revision !== expected.revision || !fresh.root || !sameLocalPath(fresh.root, targetRoot)) {
            throw new Error(fresh.error ?? '工作區或安裝位置已變更，請重新確認安裝。');
          }
          const location = await resolveWorkflowKitInstallRoot(targetRoot, undefined, []);
          if (location.error || !location.root || !sameLocalPath(location.root, targetRoot)) {
            throw new Error(location.error ?? '安裝位置已變更，請重新選擇資料夾。');
          }
          const checked = await inspectWorkflowKitInstallRoot(targetRoot);
          if (checked.error || !checked.root || !sameLocalPath(checked.root, targetRoot) || checked.profile !== expected.profile) {
            throw new Error(checked.error ?? '安裝資料夾位置或類型已變更，請重新檢查安裝。');
          }
          if (checked.profile === 'repository' && checked.remoteFingerprint !== expected.remoteFingerprint) {
            throw new Error('Repo remote 已變更，請重新確認安裝。');
          }
        }
      });
      this.noteOutcome({ effect: 'applied' });
      if (installed.warnings.length) this.post({ type: 'message', message: `WorkflowKit 安裝成功：${installed.warnings.join(' ')}` });
      this.post({ type: 'message', message: `GitLab Workspace kit v${installed.version} installed in ${installed.root}.` });
    } finally {
      await this.reconcileAfterWrite(async () => { await this.refreshWorkflowKitInstallState(); });
      if (this.activeMode === 'bmad') await this.refreshBmadWorkflow(true);
    }
  }

  private instanceUserScope(): string | undefined {
    return this.session.baseUrl && this.currentUser
      ? createHash('sha256').update(`${this.session.baseUrl}\0${this.currentUser.id}`).digest('hex').slice(0, 24)
      : undefined;
  }

  private publishTimers(): void {
    const instanceUserScope = this.instanceUserScope();
    if (!instanceUserScope) return;
    this.timerVersion++;
    this.post({ type: 'timersChanged', instanceUserScope, version: this.timerVersion, timers: this.timer.list() });
  }

  private syncTimerPolling(): void {
    const running = this.timer.list().some((entry) => entry.phase === 'running');
    if (running && !this.interval) {
      this.interval = setInterval(() => { void this.onTick(); }, 1000);
    } else if (!running && this.interval) {
      clearInterval(this.interval);
      this.interval = undefined;
    }
  }

  private async onTick(): Promise<void> {
    if (this.timerTickInFlight) return;
    this.timerTickInFlight = true;
    try {
      const changed = await this.enqueueTimer(() => this.timer.tick());
      if (changed) this.publishTimers();
    } catch (error) { this.post({ type: 'error', message: readableError(error) }); }
    finally {
      this.timerTickInFlight = false;
      this.syncTimerPolling();
    }
  }

  private enqueueTimer<T>(action: () => Promise<T>): Promise<T> {
    const operation = this.timerQueue.then(action, action);
    this.timerQueue = operation.then(() => undefined, () => undefined);
    return operation;
  }

  private selectedIssueKey(): string {
    const scope = `${this.session.baseUrl ?? ''}\0${this.currentUser?.id ?? 0}\0${this.session.selectedGroup?.id ?? 0}`;
    return `gitlabWorkspace.selectedIssue.${createHash('sha256').update(scope).digest('hex').slice(0, 24)}`;
  }

  private selectedMergeRequestKey(): string {
    const scope = `${this.session.baseUrl ?? ''}\0${this.currentUser?.id ?? 0}\0${this.session.selectedGroup?.id ?? 0}`;
    return `gitlabWorkspace.selectedMergeRequest.${createHash('sha256').update(scope).digest('hex').slice(0, 24)}`;
  }

  private requireGroupProject(projectId: number): GitLabProject {
    const project = this.projects.find((item) => item.id === projectId);
    if (!project) throw new Error('此 Project 不屬於目前選取的 GitLab Group。');
    return project;
  }

  /** An explicit selection may refer to a project beyond the loaded inventory page. */
  private async resolveGroupProject(projectId: number, signal?: AbortSignal): Promise<GitLabProject> {
    const existing = this.projects.find(project => project.id === projectId);
    if (existing) return existing;
    const group = this.session.selectedGroup, scope = this.connectedScopeKey();
    const referenced = this.issues.some(issue => issue.project_id === projectId) || this.mergeRequests.some(request => request.project_id === projectId) ||
      this.issueGraph?.nodes.some(node => node.projectId === projectId && hostWorkspaceCore().gitLabNamespaceInGroup(node.namespacePath, group?.full_path));
    if (!group || !scope || !Number.isSafeInteger(projectId) || !referenced) return this.requireGroupProject(projectId);
    const project = await this.session.cachedRead(`project/${projectId}/details`, client => client.getProject(projectId), { signal });
    if (signal?.aborted || scope !== this.connectedScopeKey()) throw Object.assign(new Error('工作區已變更，請重新選擇。'), { name: 'AbortError' });
    if (project.id !== projectId || !hostWorkspaceCore().gitLabNamespaceInGroup(project.path_with_namespace, group.full_path)) throw new Error('此 Project 不屬於目前選取的 GitLab Group。');
    if (!this.projects.some(item => item.id === project.id)) this.projects = [...this.projects, project];
    return project;
  }
}

function gitLabGlobalIdNumber(value: string | number | null | undefined): number | undefined {
  if (typeof value === 'number') return Number.isSafeInteger(value) && value > 0 ? value : undefined;
  const match = typeof value === 'string' ? value.match(/(?:^|\/)(\d+)$/) : undefined;
  const id = match ? Number(match[1]) : NaN;
  return Number.isSafeInteger(id) && id > 0 ? id : undefined;
}

function requireIssueIid(value: number): void {
  if (!Number.isSafeInteger(value) || value <= 0) throw new Error('Issue／MR IID 格式無效。');
}

function readableError(error: unknown): string {
  if (error instanceof Error) return error.message.replace(/https?:\/\/\S+/g, '[網址]').slice(0, 2000);
  return '操作失敗，請稍後重試。';
}

function parseLastJsonLine(output: string): Record<string, unknown> {
  for (const line of output.trim().split(/\r?\n/).reverse()) {
    try {
      const value: unknown = JSON.parse(line);
      if (value && typeof value === 'object' && !Array.isArray(value)) return value as Record<string, unknown>;
    } catch { /* skip non-JSON installer output */ }
  }
  throw new Error('工具檢查器沒有回傳可驗證的 JSON 結果。');
}
