import type { WorkspaceRequest } from './workspaceProtocol';
import type { GitAction } from '../git/gitProtocol';
import type { IssueAction, IssuePanelRequest } from '../issues/protocol';
import type { WorkspaceCapabilities } from './workspaceCapabilities';
import type { CodexCliSource } from '../codex/cliProtocol';
import type { ReviewerToolId } from './reviewSessionProtocol';

export type ActionKind = 'local' | 'read' | 'write' | 'control';
export type ActionConcurrency = 'latest' | 'join' | 'exclusive' | 'parallel';
export interface ActionContext { scopeRevision?: string; localOperationScope?: string; accountKey?: string; rootKey?: string; hostSessionId?: string; scopeEpoch?: number; workspaceCapabilities?: WorkspaceCapabilities; }
export interface ActionPolicy {
  action: string; kind: ActionKind; concurrency: ActionConcurrency;
  resourceKey: string; lockKey: string; label: string;
  retryable: boolean; cancellable: boolean; notify: boolean;
}

// These exhaustive tables also classify control traffic, which must never
// produce further lifecycle messages or notifications.
export const workspaceActionKinds = {
  runCodexCli: 'write', openCodexChatDraft: 'write', codexCliSettings: 'read', resetCodexCliRun: 'control', showCodexCliTerminal: 'control',
  ready: 'control',
  loadEditorDraft: 'control', saveEditorDraft: 'control',
  reconcileOperations: 'control',
  gitReady: 'control',
  gitAcknowledgeResult: 'control',
  publishNotification: 'control',
  markNotificationsRead: 'control',
  markAllNotificationsRead: 'control',
  removeNotification: 'control',
  clearNotifications: 'control',
  cloneSelection: 'control',
  setIssueGraphVisibility: 'control',
  cancelRepositoryScan: 'control',
  cancelRepositoryOperation: 'control',
  resyncWorkspace: 'control',
  setMode: 'local',
  setProjectSource: 'local',
  setMergeRequestFilter: 'read',
  closeIssue: 'local',
  openAccountManager: 'local',
  pickWorkbenchControl: 'local',
  openNotificationTarget: 'local',
  openRelatedMergeRequest: 'read',
  openLogs: 'local',
  addAccount: 'write',
  openConfiguration: 'local',
  openLocalWorkspace: 'local',
  openExternal: 'local',
  openWorkflowKitDownload: 'local',
  openWorkspaceFolder: 'local',
  gitOpenMergeEditor: 'local',
  gitOpenFile: 'local',
  gitOpenDiff: 'local',
  gitPickRepository: 'local',
  gitPickBranch: 'local',
  gitPickRemote: 'local',
  openMergeRequestDiff: 'read',
  refresh: 'read',
  retryInstanceCheck: 'read',
  scanRepositories: 'read',
  selectIssueBoard: 'read',
  loadIssueGraph: 'read',
  retryWorkspaceSection: 'read',
  ensureWorkspaceSection: 'read',
  loadIssueRelations: 'read',
  selectProject: 'read',
  selectIssue: 'read',
  openIssue: 'read',
  createIssue: 'read',
  importIssueDrafts: 'read',
  loadDraftOptions: 'read',
  checkSimilarIssues: 'read',
  selectMergeRequest: 'read',
  refreshMergeRequest: 'read',
  loadMergeRequestSection: 'read',
  reconcileMergeRequestWrite: 'read',
  confirmOperationResult: 'read',
  loadSkillBranches: 'read',
  pickSkillBranch: 'read',
  loadReviewerCapabilities: 'read',
  loadReviewSessions: 'read',
  loadCommitReviewSessions: 'read',
  cancelReviewSession: 'write',
  copyReviewRefresh: 'write',
  copyReviewResume: 'write',
  openReviewReport: 'local',
  setWorkflowKitSource: 'read',
  refreshWorkflowKit: 'read',
  checkWorkflowKitReleases: 'read',
  gitOpenRepository: 'read',
  gitAction: 'read',
  issueRequest: 'read',
  connect: 'write',
  disconnect: 'write',
  switchAccount: 'write',
  removeAccount: 'write',
  selectGroup: 'write',
  mutateIssueRelations: 'write',
  selectProjectFolder: 'write',
  selectProjectRoot: 'write',
  resetProjectRoot: 'write',
  selectCloneRoot: 'write',
  resetCloneRoot: 'write',
  refreshBmad: 'read',
  copyBmadCommand: 'write',
  openBmadTerminal: 'local',
  openBmadArtifact: 'local',
  clone: 'write',
  syncRepos: 'write',
  copy: 'write',
  createIssueDrafts: 'write',
  startTimer: 'write',
  pauseTimer: 'write',
  resumeTimer: 'write',
  stopTimer: 'write',
  addManualTime: 'write',
  updateTimeEntry: 'write',
  submitTimeEntry: 'write',
  acknowledgeTimeEntry: 'write',
  postMergeRequestNote: 'write',
  replyMergeRequest: 'write',
  approveMergeRequest: 'write',
  mergeMergeRequest: 'write',
  copySkillGuidePrompt: 'write',
  selectWorkflowKitInstallRoot: 'write',
  resetWorkflowKitInstallRoot: 'write',
  installWorkflowKit: 'write',
} satisfies Record<WorkspaceRequest['type'], ActionKind>;
export const gitActionKinds = {
  refresh: 'read',
  open: 'read',
  readDiff: 'read',
  readCommit: 'read',
  history: 'read',
  rebasePreview: 'read',
  stageFile: 'write',
  stagePatch: 'write',
  commit: 'write',
  branch: 'write',
  checkout: 'write',
  deleteBranch: 'write',
  fetch: 'write',
  pull: 'write',
  push: 'write',
  merge: 'write',
  rebase: 'write',
  cherryPick: 'write',
  revert: 'write',
  stashSave: 'write',
  stashApply: 'write',
  stashDrop: 'write',
  reset: 'write',
  discard: 'write',
  abort: 'write',
  continue: 'write',
  skip: 'write',
} satisfies Record<GitAction['type'], ActionKind>;
export const issueActionKinds = {
  cancelUpload: 'control',
  reconcileOperations: 'control',
  confirmOperationResult: 'control',
  ready: 'control',
  refresh: 'read',
  loadSection: 'read',
  loadFormOptions: 'read',
  loadCreateProjects: 'read',
  loadNoteReactions: 'read',
  loadTemplate: 'read',
  selectProject: 'read',
  preview: 'read',
  search: 'read',
  searchProjects: 'read',
  image: 'read',
  copyDescription: 'write',
  create: 'write',
  update: 'write',
  upload: 'write',
  invoke: 'write',
  openIssueInGitLab: 'local',
  openLink: 'local',
  openAttachmentInBrowser: 'local',
} satisfies Record<IssuePanelRequest['type'], ActionKind>;
export const issueInvokeKinds = {
  close: 'write',
  reopen: 'write',
  subscribe: 'write',
  unsubscribe: 'write',
  todo: 'write',
  todoDone: 'write',
  note: 'write',
  editNote: 'write',
  deleteNote: 'write',
  thread: 'write',
  reply: 'write',
  resolveThread: 'write',
  react: 'write',
  unreact: 'write',
  reactNote: 'write',
  unreactNote: 'write',
  link: 'write',
  unlink: 'write',
  estimate: 'write',
  spend: 'write',
  resetEstimate: 'write',
  resetSpent: 'write',
  deleteTimelog: 'write',
  move: 'write',
  clone: 'write',
  delete: 'write',
  createChild: 'write',
  addChild: 'write',
  removeChild: 'write',
  setChildState: 'write',
  updateChild: 'write',
} satisfies Record<IssueAction, ActionKind>;
const quickActionKinds = {
  openWorkspace: 'read',
  openMyWork: 'read',
  openProjects: 'read',
  openAnalysis: 'read',
  openBmad: 'read',
  openReviewer: 'read',
  openGit: 'read',
  openAdmin: 'local',
  openRepository: 'read',
  openNotifications: 'read',
  openSettings: 'read',
  addAccount: 'write',
  manageAccounts: 'read',
  switchAccount: 'write',
  logoutAccount: 'write',
  removeAccount: 'write',
} satisfies Record<string, ActionKind>;

export const operationLabels: Record<string, string> = {
  runCodexCli: '啟動 Codex CLI', openCodexChatDraft: '開啟 Codex Chat 草稿', codexCliSettings: 'Codex CLI 環境',
  pickSkillBranch: '選擇審查分支',
  gitPickRepository: '選擇 Repo', gitPickBranch: '選擇分支', gitPickRemote: '選擇遠端', openMergeRequestDiff: '開啟 MR 原生 Diff',
  checkWorkflowKitReleases: '檢查最新正式版',
  loadReviewerCapabilities: '讀取 Reviewer 能力', loadReviewSessions: '讀取本機審查狀態', loadCommitReviewSessions: '讀取 Commit 審查紀錄', cancelReviewSession: '取消本機審查',
  copyReviewRefresh: '複製重新同步指令', copyReviewResume: '恢復本機審查', openReviewReport: '開啟審查報告',
  openBmad: '開啟 BMAD 開發流程', refreshBmad: '更新 BMAD 流程',
  copyBmadCommand: '複製 BMAD 指令', openBmadTerminal: '開啟 BMAD 專案終端', openBmadArtifact: '查看 BMAD 產物',
  gitAction: '執行版控操作', issueRequest: '處理 Issue 操作',
  openWorkspace: '開啟工作台', openProjects: '開啟專案', openAnalysis: '開啟分析', openMyWork: '開啟我的工作', openReviewer: '開啟待審查', openGit: '開啟版控', openAdmin: '開啟 Log', openLogs: '開啟 Log', openRepository: '開啟 Repo', manageAccounts: '開啟帳號管理', openSettings: '開啟設定',
  refresh: '更新目前頁面', retryInstanceCheck: '偵測 GitLab 功能', connect: '連線 GitLab', addAccount: '登入 GitLab', openConfiguration: '開啟設定', switchAccount: '切換帳號', removeAccount: '移除帳號', disconnect: '登出', logoutAccount: '登出',
  selectGroup: '切換 Group', selectProjectFolder: '辨識專案資料夾', selectProjectRoot: '選擇專案目錄', resetProjectRoot: '重新辨識專案目錄', scanRepositories: '掃描本機 Repo', clone: '下載／更新 Repo', syncRepos: '更新預設分支',
  refreshWorkflowKit: '檢查 Skills', installWorkflowKit: '安裝／更新 Skills', copySkillGuidePrompt: '複製提示詞', copy: '複製內容',
  selectIssue: '載入 Issue', openIssue: '開啟 Issue', createIssue: '開啟新增 Issue', createIssueDrafts: '建立 Issue', selectMergeRequest: '載入 MR', refreshMergeRequest: '檢查 MR 分支', loadMergeRequestSection: '載入 MR 內容', loadSkillBranches: '讀取分支候選',
  postMergeRequestNote: '發布 MR 留言', replyMergeRequest: '回覆 MR', approveMergeRequest: '核准 MR', mergeMergeRequest: '合併 MR', submitTimeEntry: '送出工時',
  loadIssueRelations: '載入 Issue 關聯', loadIssueGraph: '載入工作圖', ensureWorkspaceSection: '載入篩選選項', loadDraftOptions: '載入欄位選項', gitOpenRepository: '開啟 Repo', selectProject: '載入專案', selectIssueBoard: '載入看板'
};

const latestActions = new Set(['selectIssue', 'selectMergeRequest', 'selectProject', 'selectIssueBoard', 'loadSkillBranches', 'loadReviewerCapabilities', 'loadCommitReviewSessions', 'gitOpenRepository']);
const connectionActions = new Set(['connect', 'addAccount', 'disconnect', 'switchAccount', 'removeAccount', 'logoutAccount', 'selectGroup']);
const rootActions = new Set(['selectProjectFolder', 'selectProjectRoot', 'resetProjectRoot', 'selectCloneRoot', 'resetCloneRoot', 'selectWorkflowKitInstallRoot', 'resetWorkflowKitInstallRoot', 'clone', 'syncRepos', 'scanRepositories']);
const skillsActions = new Set(['installWorkflowKit', 'refreshWorkflowKit', 'checkWorkflowKitReleases', 'setWorkflowKitSource', 'refreshBmad', 'openBmadTerminal']);
const localWorkspaceActions = new Set([
  'pickSkillBranch', 'codexCliSettings',
  'gitPickRepository', 'gitPickBranch', 'gitPickRemote',
  'gitAction', 'gitOpenRepository', 'repositoryDetails', 'refreshRepositories', 'scanRepositories',
  'selectProjectFolder', 'selectProjectRoot', 'resetProjectRoot', 'selectCloneRoot', 'resetCloneRoot',
  'selectWorkflowKitInstallRoot', 'resetWorkflowKitInstallRoot',
  'installWorkflowKit', 'refreshWorkflowKit', 'checkWorkflowKitReleases', 'setWorkflowKitSource',
  'openWorkflowKitDownload', 'loadSkillBranches', 'copySkillGuidePrompt', 'copy',
  'loadReviewerCapabilities', 'loadReviewSessions', 'loadCommitReviewSessions', 'cancelReviewSession', 'copyReviewRefresh', 'copyReviewResume', 'openReviewReport',
  'refreshBmad', 'copyBmadCommand', 'openBmadTerminal', 'openBmadArtifact',
  'openLogs', 'openLocalWorkspace', 'openWorkspaceFolder',
  'openAnalysis', 'openBmad', 'openGit', 'openAdmin', 'openRepository'
]);

/** Local project operations keep their identity when only the selected GitLab Group changes. */
export function isLocalWorkspaceAction(value: string | { type: string; [key: string]: unknown }): boolean {
  if (typeof value === 'string') return localWorkspaceActions.has(value);
  const action = value.type === 'perform' ? String(value.action) : value.type;
  if (action === 'runCodexCli' || action === 'openCodexChatDraft') return (value.source as { kind?: unknown } | undefined)?.kind !== 'merge-request';
  if (action === 'refresh') return ['sa', 'bmad', 'git'].includes(String(value.mode)) ||
    value.mode === 'clone' && value.projectSource === 'local';
  if (action === 'confirmOperationResult' && value.recovery && typeof value.recovery === 'object') {
    const original = (value.recovery as { action?: unknown }).action;
    return typeof original === 'string' && localWorkspaceActions.has(original);
  }
  return localWorkspaceActions.has(action);
}

export function effectiveOperationScope(value: string | { type: string; [key: string]: unknown }, context: ActionContext): string | undefined {
  return isLocalWorkspaceAction(value) ? context.localOperationScope ?? context.scopeRevision : context.scopeRevision;
}

const canonicalRoot = (value?: string): string => (value ?? 'workspace').replace(/\\/g, '/').replace(/\/$/, '').toLocaleLowerCase('en-US');
export function codexReviewerTool(source: CodexCliSource): ReviewerToolId | undefined {
  if (source.kind === 'merge-request') return source.reviewerTool;
  if (source.kind === 'review') return source.tool;
  if (source.kind === 'skill') {
    if (source.featureId === 'merge-repo') return 'merge-reviewer';
    if (source.featureId === 'release-review') return 'release-reviewer';
  }
}

export function codexCliResourceKey(source: CodexCliSource): string {
  if (source.kind === 'merge-request') return `mr:${source.projectId}:${source.iid}:codex:${source.reviewerTool}`;
  if (source.kind === 'commit-review-resume') return `codex-cli:commit-reviewer:${source.rootId}:${source.sessionId}`;
  const reviewer = codexReviewerTool(source);
  if (!reviewer) return 'codex-cli:workflow';
  return source.kind === 'review' ? `codex-cli:${reviewer}:${source.requestId}` : `codex-cli:${reviewer}:start`;
}

export function writeResourceLock(resourceKey: string, context: ActionContext = {}): string {
  const global = resourceKey === 'clipboard' || resourceKey === 'connection' || resourceKey.startsWith('git:') || resourceKey.startsWith('git-path:');
  const local = resourceKey === 'repositories' || resourceKey === 'skills' || resourceKey.startsWith('codex-cli:');
  return (global ? 'global' : local ? 'local:' + canonicalRoot(context.rootKey) : 'remote:' + (context.accountKey ?? context.scopeRevision ?? 'offline')) + ':' + resourceKey;
}

/** Policy contains metadata only; bodies, credentials and uploads stay in transport. */
export function describeAction(value: { type: string }, context: ActionContext = {}): ActionPolicy {
  if (['prepareDelivery', 'commitDelivery', 'pushDelivery', 'createDeliveryMergeRequest', 'copyWikiUpdatePrompt', 'copyAndOpenCodex', 'openCodexTerminal'].includes(value.type)) {
    throw new Error('此操作已移除，請重新開啟工作台。');
  }
  const request = value as Record<string, any>;
  const action = request.type === 'perform' ? String(request.action) : request.type;
  let kind: ActionKind = request.type === 'perform' ? quickActionKinds[action as keyof typeof quickActionKinds] ?? 'control'
    : (workspaceActionKinds as Record<string, ActionKind>)[action] ?? 'control';
  if (['refreshRepositories', 'refreshMyWork', 'loadMoreMyWork', 'retryMyWorkSection', 'findRepositories', 'findMyWork', 'openIssue', 'openMergeRequest', 'openTools'].includes(action)) kind = 'read';
  let resourceKey = action;
  let slot = action;
  if (request.type === 'ensureWorkspaceSection') {
    resourceKey = 'workspace-section:' + request.section;
    slot = resourceKey + ':ensure:' + request.connectedScope;
  } else if (request.type === 'retryWorkspaceSection') {
    resourceKey = 'workspace-section:' + request.section;
    slot = resourceKey + ':' + (request.mode ?? 'refresh');
    if (request.mode === 'cancel') kind = 'control';
  } else if (request.type === 'selectIssueBoard') {
    resourceKey = 'issue-board';
    if (request.mode === 'cancel') kind = 'control';
  } else if (request.type === 'loadIssueGraph') {
    resourceKey = 'issue-graph';
    slot = request.loadBoards ? 'boards' : request.moreRoots ? 'roots' : request.nodeIds ? 'nodes:' + request.nodeIds.slice(0, 20).sort().join(',') : 'refresh';
    if (request.cancel) kind = 'control';
  } else if (request.type === 'gitAction') {
    const nested = request.action as GitAction;
    kind = gitActionKinds[nested.type];
    if (nested.type === 'rebasePreview' && nested.pullSource) kind = 'write';
    resourceKey = 'git:' + request.repoId;
    slot = nested.type === 'open' ? 'git:selection' : resourceKey + ':' + nested.type;
  } else if (request.type === 'issueRequest') {
    const nested = request.request as IssuePanelRequest;
    kind = nested.type === 'invoke' ? issueInvokeKinds[nested.action] : issueActionKinds[nested.type];
    const identity = nested as IssuePanelRequest & { projectId?: number; issueIid?: number };
    resourceKey = identity.projectId && identity.issueIid ? 'issue:' + identity.projectId + ':' + identity.issueIid
      : 'issue:' + ('issueId' in nested ? nested.issueId : 'projectId' in nested ? nested.projectId : 'current');
    slot = resourceKey + ':' + nested.type;
    if ('target' in nested && nested.target) slot += ':' + nested.target;
    if (nested.type === 'image') slot += ':' + nested.url;
    if (nested.type === 'loadSection') slot += ':' + [...nested.sections].sort().join(',');
    if (nested.type === 'loadFormOptions') slot += ':' + nested.section + ':' + (nested.mode ?? 'first');
    if (nested.type === 'loadNoteReactions') slot += ':' + nested.noteId;
  } else if ('iid' in request) {
    resourceKey = 'mr:' + request.projectId + ':' + request.iid;
    if (request.section) slot = resourceKey + ':' + request.section;
  } else if ('issueIid' in request) resourceKey = 'issue:' + request.projectId + ':' + request.issueIid;
  else if (request.type === 'repositoryDetails') { kind = 'read'; resourceKey = 'git:' + request.repositoryId + ':details'; }
  else if (request.type === 'cancelRepositoryDetails' || request.type === 'reconcileOperations') kind = 'control';
  else if (action === 'openRepository') resourceKey = 'git:' + request.repositoryId;
  else if (action === 'gitOpenRepository') resourceKey = 'git-path:' + canonicalRoot(request.path);
  else if ((action === 'runCodexCli' || action === 'openCodexChatDraft') && request.source) {
    resourceKey = codexCliResourceKey(request.source);
    slot = resourceKey;
  } else if (action === 'codexCliSettings') {
    kind = request.action === 'login' ? 'write' : request.action === 'executable' ? 'control' : 'read';
    resourceKey = 'codex-cli:settings';
    slot = request.action;
  }
  else if (action === 'copySkillGuidePrompt') resourceKey = 'skill:' + request.featureId;
  else if (action === 'pickSkillBranch') { resourceKey = 'skills'; slot = action + ':' + request.field + ':' + request.requestId; }
  else if (action === 'loadReviewerCapabilities') { resourceKey = 'review-capabilities:' + request.tool; slot = resourceKey; }
  else if (action === 'loadCommitReviewSessions') { resourceKey = 'skills'; slot = action + ':' + request.repo; }
  else if (['loadReviewSessions', 'cancelReviewSession', 'copyReviewRefresh', 'copyReviewResume', 'openReviewReport'].includes(action)) resourceKey = 'review:' + request.tool + ':' + (request.requestId ?? 'sessions');
  else if (connectionActions.has(action)) resourceKey = 'connection';
  else if (rootActions.has(action) || action === 'refreshRepositories') resourceKey = 'repositories';
  else if (skillsActions.has(action)) resourceKey = 'skills';
  else if (request.id && /Timer|TimeEntry/.test(action)) resourceKey = 'time:' + request.id;
  const clipboard = action === 'copy' || action === 'copySkillGuidePrompt' || action === 'copyReviewRefresh' || action === 'copyReviewResume' || action === 'copyBmadCommand' || (request.type === 'issueRequest' && request.request.type === 'copyDescription');
  const nestedType = request.type === 'gitAction' ? request.action.type : request.type === 'issueRequest' ? request.request.type : undefined;
  const latest = latestActions.has(action) || (request.type === 'perform' && action.startsWith('open') && !['openNotifications', 'openSettings'].includes(action))
    || (request.type === 'gitAction' && ['open', 'readDiff', 'readCommit', 'rebasePreview'].includes(nestedType))
    || (request.type === 'issueRequest' && ['selectProject', 'preview', 'search', 'searchProjects', 'loadTemplate', 'loadCreateProjects'].includes(nestedType)) || action === 'setMergeRequestFilter';
  const concurrency: ActionConcurrency = kind === 'write' ? 'exclusive' : latest ? 'latest' : kind === 'read' ? 'join' : 'parallel';
  const localResource = resourceKey.startsWith('codex-cli:') || resourceKey.startsWith('git:') || resourceKey.startsWith('git-path:') || resourceKey.startsWith('review:') || resourceKey.startsWith('review-capabilities:') || resourceKey === 'repositories' || resourceKey === 'skills';
  // Repo IDs are canonical service identities and must not be namespaced by
  // connection scope: switching accounts cannot permit a second local write.
  const namespace = clipboard || resourceKey === 'connection' || resourceKey.startsWith('git:') || resourceKey.startsWith('git-path:') ? 'global'
    : localResource ? 'local:' + canonicalRoot(context.rootKey) : 'remote:' + (context.accountKey ?? context.scopeRevision ?? 'offline');
  return { action, kind, concurrency, resourceKey,
    lockKey: namespace + ':' + (clipboard ? 'clipboard' : action === 'updateTimeEntry' || action === 'acknowledgeTimeEntry' ? resourceKey + ':confirmation' : kind === 'write' ? resourceKey : latest ? slot : resourceKey + ':' + slot),
    label: operationLabels[action] ?? (kind === 'read' ? '載入資料' : '處理操作'),
    retryable: kind === 'read', cancellable: action === 'scanRepositories', notify: kind === 'write' };
}
