// Run against two trusted, unpacked extension directories. No VS Code or network access is needed.
const assert = require('node:assert/strict');
const path = require('node:path');
const { isDeepStrictEqual } = require('node:util');
const [baseline, candidate = '.'] = process.argv.slice(2);
if (!baseline) throw new Error('Usage: node scripts/compare-workspace-core.cjs <baseline-extension> [candidate-extension]');
const load = (root, name) => require(path.resolve(root, 'out/src', name + '.js'));
const checks = {}, mismatches = [];
function exercise(root, module, method, args) {
  const bindings = load(root, module);
  // Older packages supplied a few functions through a shared Host adapter.
  const legacy = root === baseline && !bindings[method] ? load(root, 'wasm/host').hostWorkspaceCore() : undefined;
  const fn = legacy && bindings.repositorySelection
    ? bindings.repositorySelection(legacy)[method] : (legacy ?? bindings)[method];
  assert.equal(typeof fn, 'function', module + '.' + method);
  try {
    const result = fn(...structuredClone(args));
    return { result: JSON.parse(JSON.stringify([result], (_, value) => value instanceof Map ? [...value] : value))[0] };
  } catch (error) { return { error: error.message }; }
}
function compare(module, method, ...cases) {
  for (const args of cases) {
    const expected = exercise(baseline, module, method, args);
    const actual = exercise(candidate, module, method, args);
    if (!isDeepStrictEqual(expected, actual)) mismatches.push({ method, args, expected, actual });
    checks[method] = (checks[method] ?? 0) + 1;
  }
}

const remote = 'https://gitlab.example.test/team';
for (const url of ['', 'host', remote, remote + '/', remote + '/a.git', remote + '?x', remote + '/%2F', remote + '/%25',
  'http://gitlab.example.test/team', 'https://user@gitlab.example.test', 'https://gitlab.example.test/other/repo.git']) {
  compare('api/urlPolicy', 'normalizeGitLabBaseUrl', [url]);
  compare('api/urlPolicy', 'isAllowedGitRemote', [remote, url]);
  compare('git/gitRemotePolicy', 'isTrustedGitLabRemote', [remote, url]);
}
for (const command of ['fetch', 'push', 'pull', 'ls-remote', 'clone']) {
  compare('git/gitRemotePolicy', 'gitNetworkRemoteUrl', [[command, '--', 'origin'], [{ name: 'origin', fetchUrl: remote, pushUrl: remote + '/push' }]]);
}
compare('git/gitRemotePolicy', 'gitFetchArguments', ['origin'], ['origin', undefined, true], ['upstream', 'topic/a']);
const diff = 'diff --git a/a b/a\nindex abc..def 100644\n--- a/a\n+++ b/a\n@@ -1,2 +1,2 @@\n-old\n+新\n same\n';
for (const value of ['', diff, diff.replaceAll('\n', '\r\n'), diff + '\\ No newline at end of file\n']) {
  compare('git/gitDiffSelection', 'makeDiffLines', [value]);
  compare('git/gitDiffSelection', 'makeSelectedPatch', [value, 'a', [5, 6]], [value, 'other', [5]], [value, 'a', []]);
}
for (const count of [0, 1, 4, 25, 2000]) {
  const commits = Array.from({ length: count }, (_, i) => ({ hash: String(i), parents: i + 1 === count ? [] :
    [String(i + 1), ...(i % 7 ? [] : [String(i + 3)])] }));
  compare('git/gitGraphLayout', 'layoutGitGraph', [commits]);
}
for (const value of ['0', '2m', '1h30m', '3h 45m 4s', '1d', '-1', '5000000h', 'bad', '']) compare('workspace/timeTracker', 'parseTimeEntryDuration', [value]);
for (const seconds of [0, 1, 60, 3601, 86400]) compare('workspace/timeTracker', 'gitLabDuration', [seconds]);
for (const value of ['{}', 'null', 'oops', JSON.stringify({ schema: 'IssueDraftBundle/v1', analysisId: 'alpha',
  drafts: [{ id: '1', projectPath: 'team/one', title: 'draft', description: 'test', labels: ['x'] }] })]) {
  compare('workspace/issueDrafts', 'parseIssueDraftBundle', [value]);
}
for (const tool of ['merge-reviewer', 'release-reviewer']) {
  for (const state of ['ready', 'running', 'reviewing', 'validating', 'published', 'failed', 'cancelled']) {
    const session = { tool, state, privateRefCleanupPending: true, retainedContext: true };
    compare('workspace/reviewSessionPolicy', 'reviewSessionActions', [session, true], [{ ...session, reportPath: 'report', cleanupPending: true }, false]);
  }
}
const draft = { id: 'one', projectPath: 'team/repo', title: 'draft', description: ' 繁體中文 ',
  acceptanceCriteria: ['第 1 項', '第二項'], labels: ['docs'], sourceEvidence: [{ path: 'src/index.ts', claim: 'entry' }] };
for (const drafts of [[draft], [draft, draft], [{ ...draft, labels: undefined }], [{ ...draft, id: '' }],
  [{ ...draft, sourceEvidence: [{ path: '../file', claim: 'outside' }] }]]) {
  compare('workspace/issueDrafts', 'parseIssueDraftBundle', [JSON.stringify({ schema: 'IssueDraftBundle/v1', analysisId: 'task', drafts })]);
}
compare('workspace/issueDrafts', 'buildIssueDraftDescription', ['task', draft], ['abc', { ...draft, description: '', sourceEvidence: [] }]);
for (const body of ['', null, '<!-- gitlab-workspace:analysis=task:draft=one -->', 'text <!-- gitlab-workspace:analysis=task:draft=two -->']) {
  compare('workspace/issueDrafts', 'containsIssueDraftMarker', [body, 'task', 'one']);
}
for (const ids of [[], [2, 3, 1], [2, 2, 4], [0, 1, -3, 2.5]]) {
  compare('workspace/repositorySelection', 'reconcileProjectSelection', [ids, [1, 2, 2, 4]]);
  compare('workspace/repositorySelection', 'toggleProjectSelection', [ids, [1, 3], true], [ids, [2, 3], false]);
}
for (const profile of ['group', 'repository', undefined]) for (const hasWorkspace of [true, false]) {
  compare('workspace/workflowKitPolicy', 'workflowKitPolicy', [{ profile, hasWorkspace }], [{ profile, hasWorkspace, workspaceChanging: true }]);
}
for (const key of ['group/1/projects', 'group/1/verified-mr-diff', 'group/1/project-search/abc', 'project/2/labels', 'project/2/issues',
  'project/2/immutable-file/a', 'project/2/template-names', 'group/1/milestones', 'project/2/templates', 'group/1/merge-requests', '']) {
  compare('api/gitLabReadKeys', 'gitLabReadLifetimeMs', [key]);
}
const availability = 'api/actionAvailability';
for (const namespace of ['team', 'team/sub', 'team/sub/project', 'Team/sub/project', 'team2/sub', '', undefined]) {
  compare(availability, 'gitLabNamespaceInGroup', [namespace, 'team'], [namespace, 'team/sub']);
}
for (const level of [10, 30, 40, 50, undefined]) for (const admin of [true, false, undefined]) {
  const user = { id: 1, is_admin: admin };
  const permissions = { project_access: { access_level: level } };
  compare(availability, 'issueDeleteAvailability', [{ permissions }, user], [{ permissions, owner: { id: 1 } }, user]);
}
for (const details of [{}, { user: { can_merge: false } }, { state: 'closed' }, { has_conflicts: true }, { draft: true },
  { merge_commit_sha: 'done' }, { rebase_in_progress: true }, { work_in_progress: true },
  ...['checking', 'mergeable', 'not_approved', 'conflict', 'ci_must_pass', 'unknown', 'draft_status', 'not_open', 'blocked_status',
    'discussions_not_resolved', 'jira_association_missing'].map(detailed_merge_status => ({ detailed_merge_status }))]) {
  const request = { state: 'opened', sha: 'new', user: { can_merge: true }, ...details };
  compare(availability, 'mergeAvailability', [request], [request, 'old'], [request, 'new']);
}
const validation = 'workspace/workspaceRequestValidation';
const schemas = load(baseline, validation).workspaceRequestSchemas;
assert.deepEqual(load(candidate, validation).workspaceRequestSchemas, schemas);
// Derive examples from the old package so changes in required fields or nested
// variants exercise complete requests as well as intentionally invalid ones.
function exampleFields(fields, includeOptional) {
  return Object.fromEntries(Object.entries(fields)
    .filter(([, rule]) => includeOptional || rule.kind !== 'optional')
    .map(([key, rule]) => [key, example(rule, includeOptional)]));
}
function example(rule, includeOptional) {
  switch (rule.kind) {
    case 'string': return 'a'.repeat(Math.max(1, rule.min));
    case 'boolean': return true;
    case 'id': case 'integer': return 1;
    case 'operationId': return 'abc-12';
    case 'optional': case 'nullable': case 'defaultObject': return example(rule.rule, includeOptional);
    case 'one': return rule.values[0];
    case 'any': return example(rule.rules[0], includeOptional);
    case 'array': return [example(rule.rule, includeOptional)];
    case 'dictionary': return { a: example(rule.rule, includeOptional) };
    case 'object': return exampleFields(rule.fields, includeOptional);
    case 'variant': {
      const [type, fields] = Object.entries(rule.schemas)[0];
      return { [rule.tag]: type, ...exampleFields({ ...rule.common, ...fields }, includeOptional) };
    }
    default: throw new Error('Unsupported request rule ' + rule.kind);
  }
}
for (const [type, fields] of Object.entries(schemas)) {
  const minimal = { type, ...exampleFields(fields, false) };
  const complete = { type, ...exampleFields(fields, true), operationId: 'abc-12' };
  compare(validation, 'isWorkspaceRequest', [{ type }], [{ type, operationId: 'abc-12' }], [{ type, unexpected: true }],
    [minimal], [complete], [{ ...complete, uiIntentId: { viewId: 'test', sequence: 0 } }],
    [{ ...complete, operationId: 'bad id' }], [{ ...complete, extra: true }]);
  for (const field of Object.keys(fields)) {
    compare(validation, 'isWorkspaceRequest', [{ ...complete, [field]: null }], [{ ...complete, [field]: -1 }]);
  }
}
for (const value of [null, [], 'ready', { type: 'ready', developerView: 'graph' }, { type: 'selectProject', projectId: 42 },
  { type: 'selectProject', projectId: -1 }, { type: 'setMode', mode: 'git' }, { type: 'setMode', mode: 'admin' },
  { type: 'loadEditorDraft', connectedScope: 'one', epoch: 2, editor: 'mr', draftId: '123' }]) {
  compare(validation, 'isWorkspaceRequest', [value]);
}
console.log(JSON.stringify({ checks, total: Object.values(checks).reduce((a, b) => a + b, 0), mismatches: mismatches.length }));
if (mismatches.length) {
  console.error(JSON.stringify(mismatches).slice(0, 2500));
  process.exitCode = 1;
}
