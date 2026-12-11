import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdtemp, mkdir, readFile, readdir, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import * as installed from '../../src/workspace/installedReviewer';
import * as capabilities from '../../src/workspace/reviewerCapabilities';
import * as pythonRuntime from '../../src/workspace/pythonRuntime';
import * as sessions from '../../src/workspace/reviewSessions';
import { reviewRunnerRuntime } from '../../src/workspace/reviewLaunch';
import type { ReviewLaunchRequest } from '../../src/workspace/reviewLaunchProtocol';
import type { InstalledReviewerBinding } from '../../src/workspace/reviewSessionProtocol';

const loader = require('node:module'), original = loader._load;
loader._load = (name: string, ...args: unknown[]) => name === 'vscode' ? { workspace: { getConfiguration: () => ({ get: () => 'python' }) } } : original(name, ...args);
let WorkspacePanel: any;
try { ({ WorkspacePanel } = require('../../src/workspace/workspacePanel')); } finally { loader._load = original; }

async function fixture(t: test.TestContext) {
  const root = await mkdtemp(path.join(os.tmpdir(), 'review-launch-host-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  const runtime = path.join(root, 'runtime'), project = path.join(root, 'Project', 'service'), requestId = 'c'.repeat(32);
  await mkdir(project, { recursive: true });
  const binding: InstalledReviewerBinding = { schema: 'InstalledReviewerBinding/v1', tool: 'merge-reviewer', version: '0.21.0',
    script_path: path.join(root, '.agents/skills/merge-reviewer/scripts/review_session.py'), script_sha256: 'a'.repeat(64), skill_sha256: 'b'.repeat(64),
    payload_sha256: 'c'.repeat(64), payload_files: 32, workflow_kit_runner: { script_path: path.join(root, '.agents/gitlab-workspace-kit/run.py'),
      script_sha256: 'd'.repeat(64), review_launch_request: 1, review_launch_sha256: 'e'.repeat(64), read_only_inspection: true } };
  const before = [installed.readInstalledReviewerBinding, capabilities.readReviewerCapabilities, pythonRuntime.resolvePythonRuntime] as const;
  Object.assign(installed, { readInstalledReviewerBinding: async () => binding });
  Object.assign(capabilities, { readReviewerCapabilities: async () => ({ schema: 'MergeReviewCapabilities/v1', protocol_version: 1,
    draft_formats: ['compact', 'v3'], features: { launch_preflight: true, read_only_inspection: true } }) });
  Object.assign(pythonRuntime, { resolvePythonRuntime: async () => ({ executable: 'python', args: [], env: process.env, version: 'test' }) });
  t.after(() => { Object.assign(installed, { readInstalledReviewerBinding: before[0] }); Object.assign(capabilities, { readReviewerCapabilities: before[1] });
    Object.assign(pythonRuntime, { resolvePythonRuntime: before[2] }); });
  const context = { root, workspaceRoot: root, revision: 'r', mode: 'group', reviewRuntimeRoot: runtime, reviewAuthScope: 'f'.repeat(64),
    installed: { status: 'installed', version: '1.8.0', capabilities: [] }, availableFeatures: ['merge-repo'],
    reviewerRepositories: [{ name: 'service', path: project }], repositories: [{ name: 'service', path: project }] };
  const panel = Object.assign(Object.create(WorkspacePanel.prototype), { getSkillsContext: () => context,
    workflowKit: { verifyInstallation: async () => ({ marker: { version: context.installed.version }, runner: binding.workflow_kit_runner }),
      assertInstallationCurrent: async () => undefined },
    refreshWorkflowKit: async () => {}, refreshInventory: async () => {}, operationPhase: () => {},
    workflowCliSpec: async (_title: string, _root: string, _tool: string, prompt: string, writableRoots: string[]) => ({ prompt, writableRoots }) });
  const job = { schema: 'MergeReviewSession/v1', request_id: requestId, runtime_root: runtime, state: 'reviewing', phase: 'review', updated_at: '2026-11-10T00:00:00Z',
    inputs: { workspace: root, project, base: 'origin/main', head: 'feature/change' } };
  const save = async (value: { inputs: object; [key: string]: unknown }) => {
    await mkdir(path.join(runtime, 'jobs'), { recursive: true });
    await writeFile(path.join(runtime, '.merge-reviewer-runtime.json'), JSON.stringify({ schema: 'MergeReviewRuntime/v1', directory: runtime }));
    const inputDigest = createHash('sha256').update(JSON.stringify(Object.fromEntries(Object.entries(value.inputs).sort(([a], [b]) => a < b ? -1 : a > b ? 1 : 0)))).digest('hex');
    await writeFile(path.join(runtime, 'jobs', requestId + '.json'), JSON.stringify({ ...value, input_digest: inputDigest }));
  };
  return { root, runtime, project, panel, requestId, job, save, binding };
}
test('an unverified installation blocks the copy and launch capability probes', async t => {
  const f = await fixture(t), inputs = { 'merge-repo.repo': f.project, 'merge-repo.base': 'origin/main', 'merge-repo.head': 'feature/change' };
  const probe = t.mock.method(capabilities, 'readReviewerCapabilities', async () => assert.fail('the helper was executed'));
  t.mock.method(f.panel.workflowKit, 'verifyInstallation', async () => { throw new Error('installation could not be verified'); });
  const request = { featureId: 'merge-repo', revision: 'r', inputs };
  await assert.rejects(f.panel.copySkillGuidePrompt(request), /installation could not be verified/);
  await assert.rejects(f.panel.prepareSkillGuideTask(request, f.requestId), /installation could not be verified/);
  assert.equal(probe.mock.callCount(), 0);
  await assert.rejects(readdir(path.join(reviewRunnerRuntime(f.runtime), 'launch')), { code: 'ENOENT' });
});
test('Host prepares a structured launch with the displayed Repo and branches without starting native capture', async t => {
  const f = await fixture(t), inputs = { 'merge-repo.repo': f.project, 'merge-repo.base': 'origin/main', 'merge-repo.head': 'feature/change' };
  const task = await f.panel.prepareSkillGuideTask({ featureId: 'merge-repo', revision: 'r', inputs }, f.requestId);
  const filename = path.join(reviewRunnerRuntime(f.runtime), 'launch', f.requestId + '.json');
  const request = JSON.parse(await readFile(filename, 'utf8')) as ReviewLaunchRequest;
  assert.equal(request.workspace, f.root); assert.equal(request.project, f.project);
  assert.equal(request.base, inputs['merge-repo.base']); assert.equal(request.head, inputs['merge-repo.head']);
  assert.equal(request.auth_scope, 'f'.repeat(64)); assert.equal(request.request_id, f.requestId);
  assert.ok(task.prompt.includes(`Repo：${request.project}`)); assert.ok(task.prompt.includes(`分支：${request.head} → ${request.base}`));
  assert.ok(task.writableRoots.includes(reviewRunnerRuntime(f.runtime)));
  await assert.rejects(readdir(f.runtime), { code: 'ENOENT' });
});
test('Host rejects terminal resume before any helper dispatch, and published cleanup retains the original request', async t => {
  const f = await fixture(t), control = { revision: 'r', requestId: f.requestId, tool: 'merge-reviewer' };
  for (const state of ['failed', 'cancelled']) {
    await f.save({ ...f.job, state, phase: 'terminal' });
    await assert.rejects(f.panel.controlReviewSession(control, 'resume', true), /已終止/);
  }
  await f.save({ ...f.job, terminal: true, recoverable: false });
  await assert.rejects(f.panel.controlReviewSession(control, 'resume', true), /已終止/);
  await f.save({ ...f.job, state: 'published', phase: 'complete' });
  await assert.rejects(f.panel.controlReviewSession(control, 'resume', true), /已發布/);
  await f.save({ ...f.job, state: 'published', phase: 'complete', cleanup_pending: true });
  const result = await f.panel.controlReviewSession(control, 'resume', true);
  assert.equal(result.reviewRequestId, f.requestId); assert.equal(result.runtimeRoot, f.runtime);
  assert.ok(result.prompt.includes('--action finish'));
  const bytes = JSON.parse(await readFile(path.join(reviewRunnerRuntime(f.runtime), 'launch', f.requestId + '.json'), 'utf8'));
  assert.equal(bytes.request_id, f.requestId); assert.equal(bytes.refresh, undefined);
});

test('Host carries local-only mode from the form through resume and a new review', async t => {
  const f = await fixture(t);
  t.mock.method(capabilities, 'readMergeNoFetchSupport', async () => true);
  const inputs = { 'merge-repo.repo': f.project, 'merge-repo.base': 'main', 'merge-repo.head': 'feature/change',
    'merge-repo.network': '僅本機' };
  const task = await f.panel.prepareSkillGuideTask({ featureId: 'merge-repo', revision: 'r', inputs }, f.requestId);
  const launchPath = path.join(reviewRunnerRuntime(f.runtime), 'launch', f.requestId + '.json');
  const original = await readFile(launchPath);
  assert.equal(JSON.parse(original.toString('utf8')).no_fetch, true);
  assert.match(task.prompt, /不執行 Git fetch 或套件上游 Web Search/);
  await f.save({ ...f.job, inputs: { ...f.job.inputs, base: 'main', head: 'feature/change', no_fetch: true, refresh: false } });
  const control = { revision: 'r', requestId: f.requestId, tool: 'merge-reviewer' };
  const resumed = await f.panel.controlReviewSession(control, 'resume', true);
  assert.equal(resumed.localOnly, true); assert.match(resumed.prompt, /僅本機/);
  assert.deepEqual(await readFile(launchPath), original);
  const refreshed = await f.panel.controlReviewSession(control, 'refresh', true);
  assert.notEqual(refreshed.reviewRequestId, f.requestId); assert.equal(refreshed.localOnly, true);
  const next = JSON.parse(await readFile(path.join(reviewRunnerRuntime(f.runtime), 'launch', refreshed.reviewRequestId + '.json'), 'utf8'));
  assert.equal(next.no_fetch, true); assert.equal(next.refresh, true);
});

test('Host refuses an unknown or conflicting historical network mode before dispatch', async t => {
  const f = await fixture(t), control = { revision: 'r', requestId: f.requestId, tool: 'merge-reviewer' };
  await f.save(f.job);
  await assert.rejects(f.panel.controlReviewSession(control, 'resume', true), /無法確認原審查的資料來源模式/);
  await assert.rejects(f.panel.controlReviewSession(control, 'refresh', true), /無法確認原審查的資料來源模式/);
  const online = { 'merge-repo.repo': f.project, 'merge-repo.base': 'origin/main', 'merge-repo.head': 'feature/change' };
  await f.panel.prepareSkillGuideTask({ featureId: 'merge-repo', revision: 'r', inputs: online }, f.requestId);
  await f.save({ ...f.job, inputs: { ...f.job.inputs, no_fetch: true } });
  await assert.rejects(f.panel.controlReviewSession(control, 'refresh', true), /啟動紀錄與工作紀錄不一致/);
});

test('Host refuses to resume local-only evidence when the installed helper no longer proves support', async t => {
  const f = await fixture(t), control = { revision: 'r', requestId: f.requestId, tool: 'merge-reviewer' };
  await f.save({ ...f.job, inputs: { ...f.job.inputs, no_fetch: true } });
  t.mock.method(capabilities, 'readMergeNoFetchSupport', async () => false);
  await assert.rejects(f.panel.controlReviewSession(control, 'resume', true), /無法確認僅本機審查能力/);
  t.mock.method(capabilities, 'readReviewerCapabilities', async () => undefined);
  await assert.rejects(f.panel.controlReviewSession(control, 'resume', true), /無法確認僅本機審查能力/);
});

test('Host rejects conflicting native context or tampered saved inputs without a launch file', async t => {
  const f = await fixture(t), control = { revision: 'r', requestId: f.requestId, tool: 'merge-reviewer' };
  await f.save({ ...f.job, inputs: { ...f.job.inputs, no_fetch: false } });
  const context = path.join(f.runtime, 'sessions', f.requestId);
  await mkdir(context, { recursive: true });
  await writeFile(path.join(context, '.merge-reviewer-owned.json'), JSON.stringify({ schema: 'merge-reviewer-session/v2',
    directory: context, runtime: f.runtime, request_id: f.requestId, token: 'a'.repeat(32) }));
  const manifest = { schema: 'merge-reviewer-workspace-context/v3', request_id: f.requestId, dependency_no_fetch: true };
  await writeFile(path.join(context, 'manifest.json'), JSON.stringify(manifest));
  await assert.rejects(f.panel.controlReviewSession(control, 'resume', true), /資料來源模式紀錄不一致/);
  await assert.rejects(f.panel.controlReviewSession(control, 'refresh', true), /資料來源模式紀錄不一致/);
  await writeFile(path.join(context, 'manifest.json'), JSON.stringify({ ...manifest, dependency_no_fetch: false }));
  const jobPath = path.join(f.runtime, 'jobs', f.requestId + '.json');
  const saved = JSON.parse(await readFile(jobPath, 'utf8'));
  saved.inputs.no_fetch = true;
  await writeFile(jobPath, JSON.stringify(saved));
  await assert.rejects(f.panel.controlReviewSession(control, 'resume', true), /資料來源模式紀錄不一致/);
});

test('Host rejects a saved Repo that resolves to a different filesystem object', async t => {
  const f = await fixture(t), control = { revision: 'r', requestId: f.requestId, tool: 'merge-reviewer' };
  await f.save({ ...f.job, inputs: { ...f.job.inputs, no_fetch: false } });
  const original = sessions.sameReviewPath;
  t.mock.method(sessions, 'sameReviewPath', async (first: unknown, second: unknown) =>
    first === f.project && second === f.project ? false : original(first, second));
  await assert.rejects(f.panel.controlReviewSession(control, 'resume', true), /Repo 身分不一致/);
  await assert.rejects(f.panel.controlReviewSession(control, 'refresh', true), /Repo 身分不一致/);
});

test('saved jobs reject case-only runtime, workspace, and Repo aliases for different objects', { skip: process.platform !== 'win32' }, async t => {
  const f = await fixture(t);
  await f.save({ ...f.job, inputs: { ...f.job.inputs, no_fetch: false } });
  const jobPath = path.join(f.runtime, 'jobs', f.requestId + '.json');
  const markerPath = path.join(f.runtime, '.merge-reviewer-runtime.json');
  const originalJob = JSON.parse(await readFile(jobPath, 'utf8'));
  const alias = (value: string) => path.join(path.dirname(value), path.basename(value).toUpperCase());
  const runtimeAlias = alias(f.runtime), workspaceAlias = alias(f.root), repoAlias = alias(f.project);
  const reportDir = path.join(f.project, 'review-reports'), reportAlias = alias(reportDir);
  await mkdir(reportDir);
  const filesystem = require('node:fs/promises') as typeof import('node:fs/promises');
  const originalRealpath = filesystem.realpath;
  t.mock.method(filesystem, 'realpath', (async (value: unknown) => {
    const file = String(value);
    return [runtimeAlias, workspaceAlias, repoAlias, reportAlias].includes(file) ? file : originalRealpath(file);
  }) as typeof filesystem.realpath);
  for (const job of [
    { ...originalJob, runtime_root: runtimeAlias },
    { ...originalJob, inputs: { ...originalJob.inputs, workspace: workspaceAlias } },
    { ...originalJob, inputs: { ...originalJob.inputs, project: repoAlias } },
  ]) {
    await writeFile(jobPath, JSON.stringify(job));
    await assert.rejects(sessions.readReviewJob(f.runtime, f.requestId, f.root, [f.project]), /不屬於目前工作區/);
  }
  await writeFile(jobPath, JSON.stringify({ ...originalJob, report_path: path.join(reportAlias, 'report.md') }));
  await assert.rejects(sessions.readReviewJob(f.runtime, f.requestId, f.root, [f.project]), /審查報告路徑無效/);
  await writeFile(jobPath, JSON.stringify(originalJob));
  await writeFile(markerPath, JSON.stringify({ schema: 'MergeReviewRuntime/v1', directory: runtimeAlias }));
  await assert.rejects(sessions.readReviewJob(f.runtime, f.requestId, f.root, [f.project]), /runtime 所有權無效/);
});

test('published local-only refresh accepts the original project spelling after native cleanup', { skip: process.platform !== 'win32' }, async t => {
  const f = await fixture(t);
  t.mock.method(capabilities, 'readMergeNoFetchSupport', async () => true);
  const inputs = { 'merge-repo.repo': f.project, 'merge-repo.base': 'main', 'merge-repo.head': 'feature/change',
    'merge-repo.network': '僅本機' };
  await f.panel.prepareSkillGuideTask({ featureId: 'merge-repo', revision: 'r', inputs }, f.requestId);
  const launchPath = path.join(reviewRunnerRuntime(f.runtime), 'launch', f.requestId + '.json');
  const launch = JSON.parse(await readFile(launchPath, 'utf8'));
  launch.project = f.project.replaceAll('\\', '/').toLowerCase();
  await writeFile(launchPath, JSON.stringify(launch));
  await f.save({ ...f.job,
    inputs: { ...f.job.inputs, base: 'main', no_fetch: true, refresh: false } });
  const jobPath = path.join(f.runtime, 'jobs', f.requestId + '.json');
  const job = JSON.parse(await readFile(jobPath, 'utf8'));
  const original = Object.fromEntries(Object.entries({ ...job.inputs, project: launch.project }).sort(([a], [b]) => a < b ? -1 : a > b ? 1 : 0));
  job.input_digest = createHash('sha256').update(JSON.stringify(original)).digest('hex');
  await writeFile(jobPath, JSON.stringify(job));
  const priorBytes = await readFile(launchPath);
  const resumed = await f.panel.controlReviewSession({ revision: 'r', requestId: f.requestId, tool: 'merge-reviewer' }, 'resume', true);
  assert.equal(resumed.localOnly, true); assert.deepEqual(await readFile(launchPath), priorBytes);
  job.state = 'published'; job.phase = 'complete';
  await writeFile(jobPath, JSON.stringify(job));
  const refreshed = await f.panel.controlReviewSession({ revision: 'r', requestId: f.requestId, tool: 'merge-reviewer' }, 'refresh', true);
  const next = JSON.parse(await readFile(path.join(reviewRunnerRuntime(f.runtime), 'launch', refreshed.reviewRequestId + '.json'), 'utf8'));
  assert.equal(next.no_fetch, true); assert.equal(next.refresh, true);
});
