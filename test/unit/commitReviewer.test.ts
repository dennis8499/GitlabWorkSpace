import assert from 'node:assert/strict';
import test from 'node:test';
import { createHash } from 'node:crypto';
import { mkdtemp, mkdir, writeFile, rm } from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import { commitReviewRuntime, readInstalledCommitReviewer } from '../../src/workspace/commitReviewer';
import { canCopySkillPrompt, getSkillGuideCard, restoreSkillGuideState } from '../../src/webview/skillsGuideData';
import { buildSkillGuidePrompt } from '../../src/workspace/skillGuideCommands';
import { isWorkspaceRequest } from '../../src/workspace/workspaceRequestValidation';
import { COMMIT_IDENTITY_CAPABILITY } from '../../src/workspace/commitReviewerProtocol';

const repo = 'C:/工作區 with spaces/service';
const context = { root: 'C:/工作區 with spaces', workspaceRoot: 'C:/工作區 with spaces', repositories: [{ name: 'service', path: repo }] };

test('CommitReviewer cards keep native mode inputs, data argv and current model settings', () => {
  for (const feature of ['commit-draft', 'mr-precheck']) {
    const card = getSkillGuideCard('commit-reviewer', feature);
    const inputs = { [`${feature}.repo`]: repo, ...(feature === 'commit-draft' ? { [`${feature}.issues`]: '#123, team/service#456' } : {}) };
    assert.equal(canCopySkillPrompt(card, inputs), true);
    const prompt = buildSkillGuidePrompt(card, inputs, { ...context, workflowKitRunner: { script_path: 'C:/kit/run.py', script_sha256: 'a'.repeat(64) } });
    const args = JSON.parse(prompt.split('\n').find(line => line.startsWith('inspect argv：'))!.split('argv：')[1]);
    assert.equal(args[0], 'python');
    assert.ok(args.includes('C:/kit/run.py'));
    assert.equal(args[args.indexOf('--repo') + 1], repo);
    assert.equal(args[args.indexOf('--mode') + 1], feature === 'commit-draft' ? 'commit' : 'mr');
    assert.match(prompt, /shell=False/);
    assert.match(prompt, /exit 3/);
    assert.match(prompt, /只有收到開發者明確確認後/);
    assert.match(prompt, /confirmations 記錄該項 ID、確認人及理由/);
    assert.doesNotMatch(prompt, /review_session\.py|\$model-routing|Luna/);
    assert.throws(() => buildSkillGuidePrompt(card, inputs, { ...context, repositories: [] }), /唯一/);
    assert.match(buildSkillGuidePrompt(card, inputs, { ...context, workspaceRootAmbiguous: true }), /\.commit-reviewer-runtime/);
    assert.equal(canCopySkillPrompt(card, { ...inputs, [`${feature}.effort`]: 'max' }), false);
  }
});

test('draft references, alias lists and MR branch input reject incomplete or retired parameters', () => {
  const draft = getSkillGuideCard('commit-reviewer', 'commit-draft');
  for (const issues of ['', '#0', 'https://gitlab.test/issues/123', '#123; echo injected']) {
    assert.equal(canCopySkillPrompt(draft, { 'commit-draft.repo': repo, 'commit-draft.issues': issues }), false);
  }
  const mr = getSkillGuideCard('commit-reviewer', 'mr-precheck');
  for (const target of ['HEAD', '-main', 'main~1', 'refs/tags/v1', 'bad branch', 'a'.repeat(40)]) {
    assert.equal(canCopySkillPrompt(mr, { 'mr-precheck.repo': repo, 'mr-precheck.target': target }), false);
  }
  assert.equal(canCopySkillPrompt(mr, { 'mr-precheck.repo': repo, 'mr-precheck.remote': '--all' }), false);
  for (const remote of ['_upstream', '上游', 'team/upstream']) {
    assert.equal(canCopySkillPrompt(mr, { 'mr-precheck.repo': repo, 'mr-precheck.remote': remote }), true);
  }
  const state = restoreSkillGuideState({ tool: 'commit-reviewer', selections: { 'commit-reviewer': 'mr-precheck' },
    inputs: { 'mr-precheck.repo': repo, 'mr-precheck.remote': 'origin', 'mr-precheck.target': 'release/1.0' } });
  assert.equal(state.tool, 'commit-reviewer');
  assert.equal(state.inputs['mr-precheck.target'], 'release/1.0');
  assert.equal(canCopySkillPrompt(mr, state.inputs), true);
});

test('the selected Python executable is used for the runner and native helper', () => {
  const card = getSkillGuideCard('commit-reviewer', 'commit-draft');
  const inputs = { 'commit-draft.repo': repo, 'commit-draft.issues': '#123' };
  const executable = 'C:/Python 3.14/python.exe';
  const prompt = buildSkillGuidePrompt(card, inputs, { ...context, commitPython: { executable, args: [] },
    workflowKitRunner: { script_path: 'C:/kit/run.py', script_sha256: 'a'.repeat(64) } });
  for (const label of ['inspect argv：', 'report argv：']) {
    const args = JSON.parse(prompt.split('\n').find(line => line.startsWith(label))!.slice(label.length));
    assert.equal(args[0], executable);
    assert.equal(args[args.indexOf('--') + 1], executable);
  }
});

test('email aliases beginning with a hyphen stay one argument in inspect and report', () => {
  const card = getSkillGuideCard('commit-reviewer', 'commit-draft');
  const prompt = buildSkillGuidePrompt(card, { 'commit-draft.repo': repo, 'commit-draft.issues': '#123',
    'commit-draft.selfEmails': '-alice@example.com' }, context);
  for (const label of ['inspect argv：', 'report argv：']) {
    const args = JSON.parse(prompt.split('\n').find(line => line.startsWith(label))!.slice(label.length));
    assert.ok(args.includes('--self-email=-alice@example.com'));
  }
});

test('CommitReviewer uses the Workflow Skill CLI request and rejects retired Git and Issue shortcuts', () => {
  for (const featureId of ['commit-draft', 'mr-precheck']) {
    assert.equal(isWorkspaceRequest({ type: 'runCodexCli', source: {
      kind: 'skill', featureId, revision: 'current', inputs: { [featureId + '.repo']: repo }
    } }), true);
  }
  const retired = { type: 'prepareCommitReview', mode: 'commit', revision: 'current' };
  assert.equal(isWorkspaceRequest({ ...retired, repo }), false);
  assert.equal(isWorkspaceRequest({ ...retired, projectId: 1, issueIid: 123 }), false);
});

test('each new task gets new evidence while resumed tasks retain their workspace-bound directory', () => {
  const root = path.resolve('workspace');
  const first = commitReviewRuntime(root);
  assert.notEqual(first, commitReviewRuntime(root));
  assert.equal(first, commitReviewRuntime(root, first));
  assert.throws(() => commitReviewRuntime(path.resolve('another'), first), /證據目錄/);
  assert.throws(() => commitReviewRuntime(root, path.join(root, '.commit-reviewer-runtime', 'untrusted')), /證據目錄/);
});

test('installed native CLI binding checks required payload bytes and old capabilities', async t => {
  const root = await mkdtemp(path.join(os.tmpdir(), 'glw-commit-binding-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  const prefix = '.agents/skills/commit-reviewer/';
  const files: Record<string, string> = {};
  for (const name of ['SKILL.md', 'VERSION', 'scripts/commit_review.py', 'scripts/git_evidence.py', 'assets/mr-report.md']) {
    const bytes = name === 'VERSION' ? '0.1.0\n' : 'fixture\n';
    const file = path.join(root, prefix, name);
    await mkdir(path.dirname(file), { recursive: true }); await writeFile(file, bytes);
    files[prefix + name] = createHash('sha256').update(bytes).digest('hex');
  }
  const runner = path.join(root, '.agents/gitlab-workspace-kit/run.py');
  await mkdir(path.dirname(runner), { recursive: true }); await writeFile(runner, 'runner\n');
  files['.agents/gitlab-workspace-kit/run.py'] = createHash('sha256').update('runner\n').digest('hex');
  const marker = path.join(root, '.gitlab-workspace/tool-manifests/workflow-kit.json');
  await mkdir(path.dirname(marker), { recursive: true });
  await writeFile(marker, JSON.stringify({ version: '1.5.0', files, capabilities: ['commit-draft', 'mr-precheck'] }));
  await assert.rejects(readInstalledCommitReviewer(root), /更新 Skills/);
  await writeFile(marker, JSON.stringify({ version: '1.15.0', files, capabilities: ['commit-draft', 'mr-precheck', COMMIT_IDENTITY_CAPABILITY] }));
  const binding = await readInstalledCommitReviewer(root);
  assert.equal(binding.version, '0.1.0');
  assert.equal(binding.helper, path.join(root, prefix, 'scripts/commit_review.py'));
  await writeFile(path.join(root, prefix, 'scripts/git_evidence.py'), 'changed');
  await assert.rejects(readInstalledCommitReviewer(root), /內容已變更/);
  await writeFile(marker, JSON.stringify({ files, capabilities: ['merge-repo'] }));
  await assert.rejects(readInstalledCommitReviewer(root), /更新 Skills/);
});
