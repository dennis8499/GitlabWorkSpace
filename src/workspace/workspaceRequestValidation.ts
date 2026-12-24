import type { WorkspaceRequest } from './workspaceProtocol';
import { skillGuideFeatureIds, workspaceSettingIds } from './workspaceProtocol';
import type { IssueAction, IssuePanelRequest } from '../issues/protocol';
import type { GitAction } from '../git/gitProtocol';
import { isGitPanelRequest } from '../git/gitProtocol';

type Check =
  | { kind: 'string'; min: number; max: number }
  | { kind: 'boolean' | 'integer' | 'id' | 'operationId' }
  | { kind: 'optional' | 'nullable' | 'defaultObject'; rule: Check }
  | { kind: 'one'; values: string[] }
  | { kind: 'any'; rules: Check[] }
  | { kind: 'array' | 'dictionary'; rule: Check; max: number }
  | { kind: 'object'; fields: Shape }
  | { kind: 'variant'; tag: string; schemas: Record<string, Shape>; common: Shape };
type Shape = Record<string, Check>;
const string = (max = 2048, min = 0): Check => ({ kind: 'string', min, max });
const text = string(32000), key = string(2048, 1), identity = string(160, 1), path = string(32767, 1);
const boolean: Check = { kind: 'boolean' };
const integer: Check = { kind: 'integer' };
const id: Check = { kind: 'id' };
const optional = (rule: Check): Check => ({ kind: 'optional', rule });
const nullable = (rule: Check): Check => ({ kind: 'nullable', rule });
const one = (...values: string[]): Check => ({ kind: 'one', values });
const array = (rule: Check, max = 1000): Check => ({ kind: 'array', rule, max });
const object = (fields: Shape): Check => ({ kind: 'object', fields });
const dictionary = (rule: Check, max = 1000): Check => ({ kind: 'dictionary', rule, max });
const strings = array(key), ids = array(id, 10000), tool = one('merge-reviewer', 'release-reviewer', 'security-reviewer');
const source = one('gitea', 'github'), mode = one('dashboard', 'clone', 'sa', 'bmad', 'developer', 'reviewer', 'git');
const metadata: Shape = { operationId: optional({ kind: 'operationId' }),
  operationScope: optional(string(500)), hostSessionId: optional(identity), scopeEpoch: optional(integer), projectRevision: optional(key), editorDraftWrite: optional(boolean),
  uiIntentId: optional(object({ viewId: identity, sequence: integer })), hostNavigationGeneration: optional(integer) };
const issueMetadata: Shape = { requestId: optional(identity), operationId: optional(identity), operationScope: optional(string(500)),
  projectId: optional(id), issueIid: optional(id) };

const issueFields: Shape = { title: optional(string(1024)), description: optional(string(1_100_000)), assigneeId: optional(nullable(id)),
  labels: optional(array(string(255), 1000)), milestoneId: optional(nullable(id)), dueDate: optional(nullable(string(32))),
  startDate: optional(nullable(string(32))), confidential: optional(boolean), discussionLocked: optional(boolean), stateEvent: optional(one('close', 'reopen')) };
const relationSchemas = {
  createChild: { title: string(1024, 1) }, addChild: { taskIid: id },
  link: { targetProjectId: id, targetIssueIid: id, linkType: one('relates_to', 'blocks', 'is_blocked_by') }, unlink: { linkId: id }
};
const variant = (schemas: Record<string, Shape>, common: Shape = {}, tag = 'type'): Check => ({ kind: 'variant', tag, schemas, common });
const relation = variant(relationSchemas);
const invokeSchemas = {
  close: {}, reopen: {}, subscribe: {}, unsubscribe: {}, todo: {}, todoDone: { todoId: id },
  note: { body: string(1_100_000, 1), internal: optional(boolean) }, thread: { body: string(1_100_000, 1), internal: optional(boolean) },
  editNote: { discussionId: key, noteId: id, body: string(1_100_000, 1) }, deleteNote: { discussionId: key, noteId: id },
  reply: { discussionId: key, body: string(1_100_000, 1) }, resolveThread: { discussionId: key, resolved: boolean },
  react: { name: string(100, 1) }, unreact: { reactionId: id }, reactNote: { noteId: id, name: string(100, 1) }, unreactNote: { noteId: id, reactionId: id },
  link: relationSchemas.link, unlink: relationSchemas.unlink, estimate: { duration: string(100, 1) },
  spend: { duration: string(100, 1), spentDate: optional(string(32)), summary: optional(text) },
  resetEstimate: {}, resetSpent: {}, deleteTimelog: { timelogId: key }, move: { toProjectId: id }, clone: { toProjectId: id, withNotes: optional(boolean) }, delete: {},
  createChild: { title: string(1024, 1), description: optional(text) }, addChild: { taskIid: id }, removeChild: { taskId: key },
  setChildState: { taskId: key, stateEvent: one('close', 'reopen') }, updateChild: { taskId: key, title: string(1024, 1), description: optional(text) }
} satisfies Record<IssueAction, Shape>;
const invoke = variant(Object.fromEntries(Object.entries(invokeSchemas).map(([action, fields]) =>
  [action, { payload: { kind: 'defaultObject', rule: object(fields) } }])),
{ ...issueMetadata, type: one('invoke'), issueId: id }, 'action');
const draftText = string(1_100_000);
const draftForm = object({
  title: draftText, description: draftText, assigneeId: string(80), labels: array(string(255)),
  milestoneId: string(80), dueDate: string(32), startDate: string(32), confidential: boolean, discussionLocked: boolean
});
const draftSubmission = object({
  issueId: nullable(id), projectId: id, action: nullable(one(...Object.keys(invokeSchemas))), replyId: nullable(key),
  issueIid: optional(id), operationId: optional(identity), resourceKey: optional(key), scopeRevision: optional(key),
  lockKey: optional(key), draftVersion: optional(identity), creating: boolean, form: nullable(draftForm),
  submission: nullable(object({ body: optional(draftText), taskId: optional(key), taskTitle: draftText, taskDescription: draftText }))
});
const draftData = variant({
  issue: { value: object({
    create: dictionary(draftForm), issues: dictionary(draftForm),
    conversations: dictionary(object({ comment: draftText, reply: dictionary(draftText), internal: optional(boolean) })),
    childTasks: optional(dictionary(object({ selectedId: optional(key), drafts: dictionary(object({ title: draftText, description: draftText })) }))),
    tabs: optional(dictionary(object({ tab: one('content', 'relations', 'time'), revision: integer }))),
    pending: optional(dictionary(draftSubmission)), uncertain: optional(dictionary(draftSubmission)), versions: optional(dictionary(identity, 10_000))
  }) },
  mr: { value: object({
    note: draftText, replies: dictionary(draftText), versions: dictionary(identity, 10_000),
    pending: dictionary(object({ field: key, version: identity }))
  }) }
}, {}, 'kind');
const draftAddress: Shape = { connectedScope: identity, epoch: integer, editor: string(80, 1), draftId: identity };
const issueSchemas = {
  ready: {}, reconcileOperations: { pendingIds: optional(array(identity, 200)) }, confirmOperationResult: { targetOperationId: identity },
  cancelUpload: { targetRequestId: identity }, refresh: {},
  loadSection: { sections: array(one('options', 'activity', 'links', 'mergeRequests', 'reactions', 'todos', 'tasks', 'permissions', 'projects', 'dates', 'timelogs'), 12) },
  loadFormOptions: { projectId: id, section: one('fields', 'members', 'labels', 'milestones', 'templates'), mode: optional(one('next')) },
  loadCreateProjects: { query: optional(string(200)), mode: optional(one('next')), queryIdentity: optional(key) },
  loadNoteReactions: { noteId: id }, loadTemplate: { requestId: identity, projectId: id, key }, copyDescription: { requestId: identity, issueId: id },
  selectProject: { projectId: id }, create: { projectId: id, input: object({ ...issueFields, title: string(1024, 1) }) },
  update: { issueId: id, input: object(issueFields), expectedUpdatedAt: optional(key) },
  preview: { requestId: identity, projectId: id, markdown: string(1_100_000), target: optional(key) },
  search: { requestId: identity, projectId: id, query: string(200), mode: optional(one('next')), queryIdentity: optional(key) },
  searchProjects: { requestId: identity, query: string(200), mode: optional(one('next')), queryIdentity: optional(key) },
  upload: { requestId: identity, projectId: id, target: optional(key) }, image: { requestId: identity, url: string(8192, 1) },
  invoke: {}, openIssueInGitLab: { issueId: id }, openLink: { url: string(8192, 1) },
  openAttachmentInBrowser: { url: string(8192, 1), projectId: id }
} satisfies Record<IssuePanelRequest['type'], Shape>;
const { invoke: _invoke, ...otherIssueSchemas } = issueSchemas;
const issueRequest: Check = { kind: 'any', rules: [invoke, variant(otherIssueSchemas, issueMetadata)] };

const pullSource = object({ remote: string(500, 1), branch: string(240, 1) });
const gitSchemas = {
  refresh: {}, open: { repoId: identity, refresh: optional(boolean) },
  readDiff: { path, staged: boolean, ref: optional(key), parent: optional(key) }, readCommit: { hash: key, parent: optional(key) },
  rebasePreview: { ref: key, pullSource: optional(pullSource) }, stageFile: { path, staged: boolean },
  stagePatch: { path, lines: array(integer, 100000), basedOnDiff: string(1_100_000), reverse: optional(boolean) },
  history: { ref: optional(key), skip: optional(integer) }, commit: { message: string(100000), amend: optional(boolean), expectedCommitState: optional(string(64, 64)) },
  branch: { name: key }, checkout: { name: key }, deleteBranch: { name: key }, fetch: { remote: key },
  pull: { remote: key, branch: key, strategy: one('configured', 'merge', 'rebase', 'rebase-merges', 'ff-only', 'interactive') },
  push: { remote: key, branch: key, force: optional(boolean), setUpstream: optional(boolean) }, merge: { ref: key },
  rebase: { ref: key, interactive: optional(boolean), expectedTargetHash: optional(key), pullSource: optional(pullSource),
    todo: optional(array(object({ hash: key, action: one('pick', 'squash', 'fixup', 'reword', 'edit', 'drop'), message: optional(string(100000)) }), 10000)) },
  cherryPick: { hash: key, mainline: optional(id) }, revert: { hash: key, mainline: optional(id) },
  stashSave: { message: string(1000), includeUntracked: boolean }, stashApply: { hash: key, pop: optional(boolean) }, stashDrop: { hash: key },
  reset: { hash: key, mode: one('soft', 'mixed', 'hard') }, discard: { path }, abort: {}, continue: {}, skip: {}
} satisfies Record<GitAction['type'], Shape>;
const bmad: Shape = { revision: key, command: one('task', 'codex', 'skill', 'entry'), skill: optional(key), stepId: optional(key),
  artifactId: optional(path), storyId: optional(path), requirement: optional(string(8000)),
  entry: optional(one('goal', 'plan', 'build', 'verify', 'project')), operation: optional(one('start', 'resume', 'status')), nativeSkill: optional(key) };
const draft = object({ id: identity, projectPath: key, title: string(1024, 1), description: string(1_100_000),
  acceptanceCriteria: array(text), sourceEvidence: array(object({ path, claim: text })), labels: optional(array(string(255))) });
const review: Shape = { revision: key, requestId: identity, tool };
const projectIssue: Shape = { projectId: id, issueIid: id }, projectMr: Shape = { projectId: id, iid: id };
const time: Shape = { duration: string(100, 1), summary: text, spentAt: optional(string(64)) };
const recovery = object({ requestId: identity, resourceKey: key, action: identity, label: string(200, 1),
  correlationId: optional(identity), lockKey: optional(key), kind: optional(one('local', 'control', 'read', 'write')) });
const codexSourceSchemas: Record<string, Shape> = {
  skill: { featureId: one(...skillGuideFeatureIds), inputs: dictionary(text, 100), revision: key },
  bmad: { request: object({ ...bmad, command: one('task', 'skill', 'entry') }) },
  review: { ...review, action: one('resume', 'refresh') },
  'merge-request': { ...projectMr, reviewerTool: tool, expectedScope: optional(key) }
};
const codexCliSource = variant(codexSourceSchemas, {}, 'kind');
export const workspaceRequestSchemas = {
  loadEditorDraft: draftAddress,
  saveEditorDraft: { ...draftAddress, draftSessionId: identity, data: draftData, submittingOperationId: optional({ kind: 'operationId' }) },
  runCodexCli: { source: codexCliSource },
  copyMergeRequestReviewPrompt: { projectId: id, iid: id, reviewerTool: tool, expectedScope: optional(key) },
  resetCodexCliRun: { runId: identity }, showCodexCliTerminal: { runId: identity },
  codexCliSettings: { action: one('check', 'login', 'executable') },
  ready: { projectSource: optional(one('gitlab', 'local')), developerView: optional(one('list', 'graph')), mergeRequestFilter: optional(one('all', 'reviewer', 'assigned')) },
  reconcileOperations: { pendingIds: optional(array(identity, 200)) }, confirmOperationResult: { targetOperationId: identity, recovery: optional(recovery) },
  refresh: { mode: optional(mode), projectSource: optional(one('gitlab', 'local')) }, retryInstanceCheck: {},
  setMode: { mode, projectSource: optional(one('gitlab', 'local')), mergeRequestFilter: optional(one('all', 'reviewer', 'assigned')) },
  setMergeRequestFilter: { filter: one('all', 'reviewer', 'assigned'), connectedScope: key }, setProjectSource: { source: one('gitlab', 'local') },
  issueRequest: { request: issueRequest, revision: optional(integer) }, closeIssue: {}, connect: {}, openAccountManager: {},
  openConfiguration: { setting: optional(one(...workspaceSettingIds)) },
  disconnect: { accountId: optional(identity) }, addAccount: { accountId: optional(identity) }, switchAccount: { accountId: identity }, removeAccount: { accountId: identity },
  openLogs: {}, scanRepositories: { resume: optional(boolean) }, cancelRepositoryScan: {}, cancelRepositoryOperation: {}, resyncWorkspace: {},
  selectGroup: { groupId: optional(id) }, selectIssueBoard: { boardId: id, connectedScope: key, mode: optional(one('continue', 'cancel')) },
  loadIssueGraph: { connectedScope: key, forceNetwork: optional(boolean), nodeIds: optional(strings), loadBoards: optional(boolean), moreRoots: optional(boolean), cancel: optional(boolean) },
  setIssueGraphVisibility: { visible: boolean, connectedScope: key },
  retryWorkspaceSection: { section: one('projects', 'issues', 'mergeRequests', 'milestones', 'boards'), connectedScope: key, mode: optional(one('next', 'all', 'history', 'current', 'cancel')) },
  ensureWorkspaceSection: { section: one('milestones', 'boards'), connectedScope: key },
  loadIssueRelations: { requestId: identity, connectedScope: key, ...projectIssue }, mutateIssueRelations: { requestId: identity, connectedScope: key, ...projectIssue, action: relation },
  openLocalWorkspace: {}, selectProjectFolder: { folderUri: path }, selectProjectRoot: {}, resetProjectRoot: {}, selectCloneRoot: {}, resetCloneRoot: {},
  refreshBmad: { probeBuildAuto: optional(boolean) }, copyBmadCommand: bmad, openBmadTerminal: { revision: key }, openBmadArtifact: { revision: key, stepId: key, path },
  clone: { projectIds: ids, cloneAll: optional(boolean) }, cloneSelection: { requestId: identity, scopeKey: optional(key), projectIds: ids }, syncRepos: { projectIds: optional(ids) },
  selectProject: { projectId: id }, selectIssue: projectIssue, openIssue: { ...projectIssue, tab: optional(one('content', 'relations', 'time')) }, createIssue: { projectId: optional(id) },
  pickWorkbenchControl: { kind: one('workflow', 'folder', 'account', 'tools') },
  openNotificationTarget: { id: key, destination: one('origin', 'logs') },
  openRelatedMergeRequest: { projectId: id, iid: id, issueIid: id, mergeRequestProjectId: id },
  copy: { text: string(1_100_000) }, importIssueDrafts: { json: string(2_000_000) },
  createIssueDrafts: { analysisId: identity, drafts: array(draft, 1000), options: dictionary(object({ assigneeId: optional(id), labels: array(string(255)), milestoneId: optional(id) })) },
  loadDraftOptions: { projectId: id }, checkSimilarIssues: { drafts: array(draft, 1000) }, openExternal: { url: string(8192, 1) },
  startTimer: projectIssue, pauseTimer: { id: identity }, resumeTimer: { id: identity }, stopTimer: { id: identity },
  addManualTime: { ...projectIssue, ...time }, updateTimeEntry: { id: identity, ...time, spentAt: string(64) }, submitTimeEntry: { id: identity }, acknowledgeTimeEntry: { id: identity },
  selectMergeRequest: projectMr, refreshMergeRequest: projectMr, reconcileMergeRequestWrite: projectMr,
  loadMergeRequestSection: { ...projectMr, section: one('diffs', 'discussions') }, postMergeRequestNote: { ...projectMr, body: string(1_100_000, 1) },
  loadSkillBranches: { repo: path, revision: key, requestId: identity },
  pickSkillBranch: { repo: path, revision: key, requestId: identity, field: one('merge-repo.base', 'merge-repo.head', 'release-review.base', 'release-review.head', 'security-review.base', 'security-review.head'), localOnly: optional(boolean) },
  loadReviewerCapabilities: review, loadReviewSessions: { revision: key, tool, requestId: optional(identity) },
  runWikiDoctor: { revision: key, requestId: identity },
  cancelReviewSession: review, copyReviewRefresh: review, copyReviewResume: review, openReviewReport: review,
  replyMergeRequest: { ...projectMr, discussionId: key, body: string(1_100_000, 1) }, approveMergeRequest: { ...projectMr, sha: string(64, 40) }, mergeMergeRequest: { ...projectMr, sha: string(64, 40) },
  setWorkflowKitSource: { source }, openWorkflowKitDownload: { source }, refreshWorkflowKit: {}, checkWorkflowKitReleases: { source },
  copySkillGuidePrompt: { featureId: one(...skillGuideFeatureIds), inputs: dictionary(text, 100), revision: key }, openWorkspaceFolder: {}, selectWorkflowKitInstallRoot: {}, resetWorkflowKitInstallRoot: {}, installWorkflowKit: { releaseId: key },
  publishNotification: { level: one('info', 'warn', 'error'), message: string(4096), title: optional(string(200)) },
  markNotificationsRead: { ids: array(identity, 500), revision: integer }, markAllNotificationsRead: { revision: integer }, removeNotification: { id: identity }, clearNotifications: { revision: integer },
  gitReady: {}, gitAcknowledgeResult: { requestId: identity }, gitOpenRepository: { path }, gitOpenMergeEditor: { repositoryId: identity, path }, gitOpenFile: { repositoryId: identity, path },
  gitPickRepository: { requestId: identity }, gitPickBranch: { repositoryId: identity, requestId: identity, create: optional(boolean) }, gitPickRemote: { repositoryId: identity, requestId: identity },
  openMergeRequestDiff: { ...projectMr, diffVersionId: id, oldPath: path, newPath: path },
  gitOpenDiff: { repositoryId: identity, path, staged: boolean, ref: optional(key), parent: optional(key) }, gitAction: { requestId: identity, repoId: identity, action: variant(gitSchemas) }
} satisfies Record<WorkspaceRequest['type'], Shape>;

export class WorkspaceProtocolError extends Error {
  constructor() { super('此操作已移除或工作台訊息格式無效，請重新開啟工作台。'); }
}
const schema = variant(workspaceRequestSchemas, metadata);

function record(value: unknown): value is Record<string, unknown> {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return false;
  const prototype = Object.getPrototypeOf(value);
  return prototype === null || prototype === Object.prototype;
}

function matches(value: unknown, rule: Check): boolean {
  switch (rule.kind) {
    case 'string': return typeof value === 'string' && value.length >= rule.min && value.length <= rule.max && !value.includes('\0');
    case 'boolean': return typeof value === 'boolean';
    case 'integer': return typeof value === 'number' && Number.isSafeInteger(value) && value >= 0;
    case 'id': return typeof value === 'number' && Number.isSafeInteger(value) && value > 0;
    case 'operationId': return typeof value === 'string' && /^[a-zA-Z0-9-]{1,100}$/.test(value);
    case 'optional': return value === undefined || matches(value, rule.rule);
    case 'nullable': return value === null || matches(value, rule.rule);
    case 'defaultObject': return matches(value ?? {}, rule.rule);
    case 'one': return typeof value === 'string' && rule.values.includes(value);
    case 'any': return rule.rules.some(option => matches(value, option));
    case 'array': return Array.isArray(value) && value.length <= rule.max && value.every(item => matches(item, rule.rule));
    case 'dictionary': {
      if (!record(value)) return false;
      const keys = Object.keys(value);
      return keys.length <= rule.max && keys.every(key => !['__proto__', 'prototype', 'constructor'].includes(key)
        && matches(key, identity) && matches(value[key], rule.rule));
    }
    case 'object': return record(value) && matchesShape(value, rule.fields);
    case 'variant': {
      if (!record(value)) return false;
      const name = value[rule.tag];
      return typeof name === 'string' && Object.hasOwn(rule.schemas, name)
        && matchesShape(value, rule.schemas[name], rule.tag, rule.common);
    }
  }
}

function matchesShape(value: Record<string, unknown>, fields: Shape, tag?: string, common?: Shape): boolean {
  for (const key of Object.keys(value)) {
    if (key !== tag && !Object.hasOwn(fields, key) && !(common && Object.hasOwn(common, key))) return false;
  }
  if (common) for (const key of Object.keys(common)) {
    if (!Object.hasOwn(fields, key) && !matches(value[key], common[key])) return false;
  }
  return Object.keys(fields).every(key => matches(value[key], fields[key]));
}

export function isWorkspaceRequest(value: unknown): value is WorkspaceRequest {
  try {
    if (!matches(value, schema)) return false;
    const request = value as WorkspaceRequest;
    if (!request.type.startsWith('git')) return true;
    const payload = Object.fromEntries(Object.entries(request).filter(([name]) => !Object.hasOwn(metadata, name)));
    return isGitPanelRequest(payload);
  } catch {
    return false;
  }
}

export function parseWorkspaceRequest(value: unknown): WorkspaceRequest {
  if (!isWorkspaceRequest(value)) throw new WorkspaceProtocolError();
  return value;
}
