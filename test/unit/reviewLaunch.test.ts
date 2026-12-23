import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdtemp, mkdir, readFile, readdir, rm, symlink, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { readSavedReviewLaunch, saveReviewLaunchRequest, reviewRunnerRuntime, reviewRunnerWritableRoots } from '../../src/workspace/reviewLaunch';
import { reviewLaunchCommand, supportsReviewLaunch, type ReviewLaunchRequest } from '../../src/workspace/reviewLaunchProtocol';
import { buildSkillGuideContext, getSkillGuideCard } from '../../src/webview/skillsGuideData';
import { buildSkillGuidePrompt } from '../../src/webview/skillsGuideData';
import { readWorkflowKitRunnerBinding, workflowKitPythonCommand } from '../../src/workspace/workflowKitRunner';
import { sameReviewPath } from '../../src/workspace/reviewSessions';
import type { NativeMergeReviewerCapabilities } from '../../src/workspace/reviewSessionProtocol';

const capabilities: NativeMergeReviewerCapabilities = { schema: 'MergeReviewCapabilities/v1', protocol_version: 1,
  draft_formats: ['compact', 'v3'], features: { artifact_scopes: ['context', 'runtime'], read_only_artifact_view: true,
    request_preflight: true, incremental_resume: true, phase_metrics: true, launch_preflight: true, read_only_inspection: true } };
async function fixture(t: test.TestContext) {
  const root = await mkdtemp(path.join(os.tmpdir(), 'review-launch-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  const workspace = path.join(root, "中文 Project $data O'Brien"), runtime = path.join(root, 'native');
  const request: ReviewLaunchRequest = { schema: 'ReviewLaunchRequest/v1', tool: 'merge-reviewer', request_id: 'a'.repeat(32),
    workspace, project: path.join(workspace, 'service'), base: 'origin/main', head: 'feature/$amount', runtime_root: runtime,
    workspace_file: path.join(workspace, 'workspace.code-workspace'), auth_scope: 'f'.repeat(64), draft_format: 'compact',
    binding: { schema: 'InstalledReviewerBinding/v1', tool: 'merge-reviewer', version: '0.21.0',
      script_path: path.join(workspace, '.agents/skills/merge-reviewer/scripts/review_session.py'), script_sha256: 'a'.repeat(64),
      skill_sha256: 'b'.repeat(64), payload_sha256: 'c'.repeat(64), payload_files: 32,
      workflow_kit_runner: { script_path: path.join(workspace, '.agents/gitlab-workspace-kit/run.py'), script_sha256: 'd'.repeat(64),
        review_launch_request: 1, review_launch_sha256: 'e'.repeat(64), read_only_inspection: true } } };
  return { root, request, runtime, workspace };
}
test('launch input is immutable, UTF-8 and outside native ownership; resume retains the original fields', async t => {
  const f = await fixture(t), launch = await saveReviewLaunchRequest(f.request);
  const bytes = await readFile(launch.path), parsed = JSON.parse(bytes.toString('utf8'));
  assert.deepEqual(parsed, f.request);
  assert.equal(launch.sha256, createHash('sha256').update(bytes).digest('hex'));
  assert.equal(launch.path, path.join(reviewRunnerRuntime(f.runtime), 'launch', f.request.request_id + '.json'));
  await assert.rejects(readdir(f.runtime), { code: 'ENOENT' });
  assert.deepEqual(await saveReviewLaunchRequest(f.request), launch);
  const resumed = await saveReviewLaunchRequest({ ...f.request, auth_scope: undefined }, 'status', true);
  assert.equal(resumed.sha256, launch.sha256); assert.deepEqual(resumed.request, f.request);
  await assert.rejects(saveReviewLaunchRequest({ ...f.request, workspace: path.dirname(f.workspace) }), /輸入已變更/);
  await assert.rejects(saveReviewLaunchRequest({ ...f.request, request_id: '../outside' }), /輸入無效/);
});
test('a start cannot reuse a request ID with a different offline setting', async t => {
  const f = await fixture(t);
  await saveReviewLaunchRequest(f.request);
  await assert.rejects(saveReviewLaunchRequest({ ...f.request, no_fetch: true }, 'start', true), /輸入已變更/);
});
test('offline and refresh inputs remain fixed across replay and inspection', async t => {
  const f = await fixture(t), request = { ...f.request, no_fetch: true, refresh: true };
  const original = await saveReviewLaunchRequest(request);
  const status = await saveReviewLaunchRequest(f.request, 'status', true);
  assert.equal(status.sha256, original.sha256);
  assert.equal(status.request.no_fetch, true); assert.equal(status.request.refresh, true);
  assert.deepEqual(await readSavedReviewLaunch(f.runtime, request.request_id), request);
  await assert.rejects(saveReviewLaunchRequest({ ...request, no_fetch: false }, 'start', true), /輸入已變更/);
  await assert.rejects(saveReviewLaunchRequest({ ...request, refresh: false }, 'start', true), /輸入已變更/);
  await assert.rejects(saveReviewLaunchRequest({ ...f.request, no_fetch: false }, 'status', true), /輸入已變更/);
  await assert.rejects(saveReviewLaunchRequest({ ...request, request_id: 'b'.repeat(32), no_fetch: 'true' } as unknown as ReviewLaunchRequest), /輸入無效/);
});
test('inspection preserves saved bytes when Windows path spelling normalizes', { skip: process.platform !== 'win32' }, async t => {
  const f = await fixture(t);
  await mkdir(f.request.project, { recursive: true }); await mkdir(f.runtime);
  await writeFile(f.request.workspace_file!, '{}');
  const original = await saveReviewLaunchRequest({ ...f.request, no_fetch: true });
  const prior = JSON.parse((await readFile(original.path)).toString('utf8'));
  for (const key of ['workspace', 'project', 'runtime_root', 'workspace_file']) prior[key] = prior[key].replaceAll('\\', '/').toLowerCase();
  const saved = Buffer.from(JSON.stringify(prior));
  await writeFile(original.path, saved);
  const resumed = await saveReviewLaunchRequest({ ...f.request, no_fetch: true }, 'status', true);
  assert.equal(resumed.sha256, createHash('sha256').update(saved).digest('hex'));
  assert.deepEqual(await readFile(original.path), saved);
  assert.deepEqual(resumed.request, prior);
});
test('case-only paths need the same resolved object on Windows', { skip: process.platform !== 'win32' }, async t => {
  const f = await fixture(t), lower = path.join(f.root, 'service'), upper = path.join(f.root, 'Service');
  assert.equal(await sameReviewPath(lower, upper), false, 'missing paths do not prove identity');
  const filesystem = require('node:fs/promises') as typeof import('node:fs/promises');
  t.mock.method(filesystem, 'realpath', (async (value: unknown) => String(value) === lower ? lower : upper) as typeof filesystem.realpath);
  assert.equal(await sameReviewPath(lower, upper), false, 'different canonical objects remain distinct');
});
test('linked launch destinations and changed stored bytes are rejected', async t => {
  const f = await fixture(t), other = path.join(f.root, 'other'); await mkdir(other);
  await symlink(other, reviewRunnerRuntime(f.runtime), process.platform === 'win32' ? 'junction' : 'dir');
  await assert.rejects(saveReviewLaunchRequest(f.request), /連結/);
  await rm(reviewRunnerRuntime(f.runtime));
  const launch = await saveReviewLaunchRequest(f.request); await writeFile(launch.path, '{}');
  await assert.rejects(saveReviewLaunchRequest(f.request, 'status', true), /輸入已變更/);
});
test('a verified existing snapshot can upgrade its helper binding without replacing the old launch', async t => {
  const f = await fixture(t), original = await saveReviewLaunchRequest(f.request), bytes = await readFile(original.path);
  await mkdir(path.join(f.runtime, 'jobs'), { recursive: true });
  await writeFile(path.join(f.runtime, '.merge-reviewer-runtime.json'), JSON.stringify({ schema: 'MergeReviewRuntime/v1', directory: f.runtime }));
  await writeFile(path.join(f.runtime, 'jobs', f.request.request_id + '.json'), JSON.stringify({ schema: 'MergeReviewSession/v1', request_id: f.request.request_id,
    runtime_root: f.runtime, state: 'reviewing', phase: 'review', updated_at: new Date().toISOString(),
    inputs: { workspace: f.workspace, project: f.request.project, base: f.request.base, head: f.request.head } }));
  const request = { ...f.request, binding: { ...f.request.binding, version: '0.22.0', script_sha256: 'f'.repeat(64) } };
  await assert.rejects(saveReviewLaunchRequest(request), /輸入已變更/);
  const resumed = await saveReviewLaunchRequest(request, 'status', true);
  assert.notEqual(resumed.path, original.path); assert.equal(resumed.request.request_id, f.request.request_id);
  assert.deepEqual(await readFile(original.path), bytes);
  assert.deepEqual(await saveReviewLaunchRequest(request, 'status', true), resumed);
});
test('display and executable request share exact inputs; structured prompt is at least fifty percent shorter', async t => {
  const f = await fixture(t), launch = await saveReviewLaunchRequest(f.request), card = getSkillGuideCard('merge-reviewer');
  const context = { root: f.workspace, workspaceRoot: f.workspace, workspaceFile: f.request.workspace_file,
    workflowKitVersion: '1.8.0', reviewerRequestId: f.request.request_id, reviewRuntimeRoot: f.runtime,
    reviewerBinding: f.request.binding, workflowKitRunner: f.request.binding.workflow_kit_runner, reviewerCapabilities: capabilities,
    modelRouting: true, repositories: Array.from({ length: 16 }, (_, index) => ({ name: index ? 'peer-' + index : 'service',
      path: index ? path.join(f.workspace, 'peer-' + index) : f.request.project })) };
  const inputs = { 'merge-repo.repo': f.request.project, 'merge-repo.base': f.request.base, 'merge-repo.head': f.request.head };
  const legacy = buildSkillGuideContext(card, context) + '\n\n' + buildSkillGuidePrompt(card, inputs, context);
  const next = { ...context, reviewLaunch: launch };
  const compact = buildSkillGuideContext(card, next) + '\n\n' + buildSkillGuidePrompt(card, inputs, next);
  assert.ok(compact.length <= legacy.length * 0.5, `${compact.length}/${legacy.length}`);
  assert.doesNotMatch(compact, /獨立 Codex CLI/);
  const v6 = { ...capabilities, features: { ...capabilities.features, verified_dependency_web_search: true } };
  for (const source of [context, next]) {
    const prompt = buildSkillGuidePrompt(card, inputs, { ...source, reviewerCapabilities: v6 });
    assert.match(prompt, /首批 step.*獨立 Codex CLI.*另計模型用量.*證據 ID/);
  }
  assert.doesNotMatch(buildSkillGuidePrompt(card, inputs, { ...next, reviewerCapabilities: v6,
    reviewLaunch: { ...launch, action: 'finish' } }), /獨立 Codex CLI/);
  t.diagnostic(JSON.stringify({ legacyChars: legacy.length, structuredChars: compact.length, reductionPercent: (1 - compact.length / legacy.length) * 100 }));
  for (const field of ['workspace', 'project', 'base', 'head', 'request_id'] as const) assert.ok(compact.includes(launch.request[field]));
  assert.ok(compact.includes(launch.sha256)); assert.ok(compact.includes(reviewLaunchCommand(launch)));
  assert.throws(() => buildSkillGuidePrompt(card, { ...inputs, 'merge-repo.head': 'feature/changed' }, next), /摘要.*輸入不符/);
  const command = reviewLaunchCommand(launch);
  assert.ok(reviewLaunchCommand({ ...launch, shell: 'powershell' }).includes("O''Brien"));
  assert.ok(reviewLaunchCommand({ ...launch, shell: 'posix' }).includes("O'\"'\"'Brien")); assert.ok(command.includes('$data'));
  assert.equal(command.includes('--workspace'), false);
  assert.equal(supportsReviewLaunch(f.request.binding, capabilities), true);
  assert.equal(supportsReviewLaunch(f.request.binding, { ...capabilities, features: { ...capabilities.features, launch_preflight: false } }), false);
  assert.equal(supportsReviewLaunch({ ...f.request.binding, workflow_kit_runner: undefined }, capabilities), false);
});
test('runner roots do not depend on routing or publication state', async t => {
  const f = await fixture(t);
  assert.deepEqual(reviewRunnerWritableRoots(f.runtime, f.request.binding.workflow_kit_runner), [reviewRunnerRuntime(f.runtime)]);
  assert.deepEqual(reviewRunnerWritableRoots(f.runtime), []);
});

test('Release launch requires both capabilities and resumes the original binding', async t => {
  const f = await fixture(t);
  const runner = { ...f.request.binding.workflow_kit_runner!, review_launch_tools: ['release-reviewer'] as const };
  const binding = { ...f.request.binding, tool: 'release-reviewer' as const, workflow_kit_runner: runner };
  const request = { ...f.request, binding, tool: binding.tool, draft_format: 'v3' as const };
  const caps = { schema: 'ReviewCapabilities/v1' as const, tool: binding.tool, skill_version: binding.version,
    prepare_evidence: true, updates_schema: 'ReleaseReviewUpdates/v1' as const, shared_cache_schema: 'ReviewerSharedCache/v2' as const,
    payload_sha256: binding.payload_sha256, runtime_root: f.runtime, git_commands: 0 as const, network_commands: 0 as const,
    features: { launch_preflight: true, read_only_inspection: true } };
  assert.equal(supportsReviewLaunch(binding, caps), true);
  assert.equal(supportsReviewLaunch(f.request.binding, caps), false);
  assert.equal(supportsReviewLaunch(binding, { ...caps, features: {} }), false);
  const original = await saveReviewLaunchRequest(request);
  const resumed = await saveReviewLaunchRequest(request, 'status', true);
  assert.equal(original.sha256, resumed.sha256);
  const card = getSkillGuideCard('release-reviewer');
  const prompt = buildSkillGuidePrompt(card, {
    'release-review.repo': request.project, 'release-review.base': request.base, 'release-review.head': request.head,
  }, { root: f.workspace, workspaceRoot: f.workspace, reviewerRequestId: request.request_id,
    repositories: [{ name: 'service', path: request.project }], reviewLaunch: resumed });
  assert.match(prompt, /\$release-reviewer/);
  assert.match(prompt, /ReleaseReviewDraft\/v3/);
  assert.match(prompt, /--action status/);
  await assert.rejects(saveReviewLaunchRequest({ ...request, binding: { ...binding, version: '9.0.0' } }, 'status', true), /原綁定/);
});
test('new runner capabilities and launcher are authenticated, including on subsequent inspection commands', async t => {
  const f = await fixture(t), prefix = '.agents/gitlab-workspace-kit/';
  const assets = { 'run.py': '# runner\n', 'review_launch.py': '# launcher\n',
    'runner-capabilities.json': JSON.stringify({ schema: 'WorkflowKitRunnerCapabilities/v1', review_launch_request: 1, read_only_inspection: true }) };
  await mkdir(path.join(f.root, prefix), { recursive: true });
  const files: Record<string, string> = {};
  for (const [name, bytes] of Object.entries(assets)) {
    await writeFile(path.join(f.root, prefix, name), bytes); files[prefix + name] = createHash('sha256').update(bytes).digest('hex');
  }
  const marker = path.join(f.root, '.gitlab-workspace/tool-manifests/workflow-kit.json'); await mkdir(path.dirname(marker), { recursive: true });
  await writeFile(marker, JSON.stringify({ version: '1.8.0', files }));
  const binding = await readWorkflowKitRunnerBinding(f.root);
  assert.equal(binding?.review_launch_sha256, files[prefix + 'review_launch.py']);
  const python = { executable: 'python', args: [], env: process.env, version: 'test' };
  const command = await workflowKitPythonCommand(python, binding, ['-B', f.request.binding.script_path, 'capabilities'], { readOnly: true });
  assert.deepEqual(command.args.slice(0, 6), ['-X', 'utf8', '-B', binding!.script_path, '--read-only', '--']);
  await writeFile(path.join(f.root, prefix, 'review_launch.py'), '# changed');
  await assert.rejects(workflowKitPythonCommand(python, binding, ['status'], { readOnly: true }), /安裝紀錄不符/);
});

test('v2 comparison requires a matching runner and stays immutable on resume', async t => {
  const { request, runtime } = await fixture(t);
  const compare_with = 'f'.repeat(32);
  await assert.rejects(saveReviewLaunchRequest({ ...request, compare_with }), /版本/);
  request.schema = 'ReviewLaunchRequest/v2';
  await assert.rejects(saveReviewLaunchRequest({ ...request, compare_with }), /版本/);
  request.binding.workflow_kit_runner!.review_launch_versions = [1, 2];
  await assert.rejects(saveReviewLaunchRequest({ ...request, compare_with: request.request_id }), /參數/);
  await assert.rejects(saveReviewLaunchRequest({ ...request, no_fsmonitor: true }), /參數/);
  const launch = await saveReviewLaunchRequest({ ...request, compare_with, no_fetch: true });
  const saved = await readSavedReviewLaunch(runtime, request.request_id);
  assert.equal(saved?.compare_with, compare_with);
  assert.equal((await saveReviewLaunchRequest(saved!, 'status', true)).sha256, launch.sha256);
  await assert.rejects(saveReviewLaunchRequest({ ...saved!, compare_with: 'b'.repeat(32) }, 'status', true), /啟動輸入/);
});

test('v2 release options preserve distinct rollout peers and reject invalid orders and duplicate paths', async t => {
  const { request, workspace } = await fixture(t);
  request.schema = 'ReviewLaunchRequest/v2';
  request.binding.tool = request.tool = 'release-reviewer';
  request.binding.workflow_kit_runner!.review_launch_versions = [1, 2];
  request.draft_format = 'v3';
  request.previous_request_id = 'b'.repeat(32);
  request.no_fsmonitor = true;
  const peer = { path: path.join(workspace, '另一個 Repo'), rollout: { current: 'HEAD', planned: 'release/next',
    deploy_first: 'entry', rollback_first: 'none' } } as const;
  await assert.rejects(saveReviewLaunchRequest({ ...request, workspace_context: { repositories: [peer, peer] } }), /參數/);
  for (const rollout of [{ current: '--help' }, { planned: 'refs/tags/v1' }, { rollback_first: 'invalid' }]) {
    await assert.rejects(saveReviewLaunchRequest({ ...request, workspace_context: { repositories: [{ ...peer, rollout } as any] } }), /參數/);
  }
  request.workspace_context = { repositories: [peer] };
  const launch = await saveReviewLaunchRequest(request);
  assert.deepEqual((await readSavedReviewLaunch(request.runtime_root, request.request_id))?.workspace_context, request.workspace_context);
  await assert.rejects(saveReviewLaunchRequest({ ...request, no_fsmonitor: false }, 'start', true), /啟動輸入/);
  assert.equal((await saveReviewLaunchRequest(request, 'finish', true)).sha256, launch.sha256);
});
