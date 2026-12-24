import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { buildSkillGuidePrompt, canCopySkillPrompt, getSkillGuideCard, restoreSkillGuideState } from '../../src/webview/skillsGuideData';
import { parseReviewOptions, supportsReviewLaunch, type ReviewLaunchRequest } from '../../src/workspace/reviewLaunchProtocol';
import { saveReviewLaunchRequest, readSavedReviewLaunch } from '../../src/workspace/reviewLaunch';
import { defaultReviewRuntime } from '../../src/workspace/reviewSessions';
import type { SecurityReviewerCapabilities } from '../../src/workspace/reviewSessionProtocol';

const tool = 'security-reviewer';
const card = getSkillGuideCard(tool);
const project = path.resolve('訂單服務');
const minimal = { 'security-review.repo': project };

test('security form accepts a snapshot, commit or complete branch pair and preserves scope across reloads', () => {
  assert.equal(card.id, 'security-review');
  assert.equal(canCopySkillPrompt(card, minimal), true);
  assert.deepEqual(parseReviewOptions(tool, minimal), { security: { mode: 'snapshot' } });
  const pair = { ...minimal, 'security-review.base': 'main', 'security-review.head': 'feature/control' };
  assert.equal(canCopySkillPrompt(card, pair), true);
  assert.deepEqual(parseReviewOptions(tool, pair), { security: { mode: 'diff' } });
  for (const values of [{ ...minimal, 'security-review.base': 'main' }, { ...minimal, 'security-review.head': 'topic' },
    { ...minimal, 'security-review.path': '../escape' }, { ...minimal, 'security-review.evidence': '/elsewhere/result.sarif' },
    { ...pair, 'security-review.commit': '1234567' }, { ...minimal, 'security-review.commit': 'bad!' }]) {
    assert.equal(canCopySkillPrompt(card, values), false);
  }
  const inputs = { ...minimal, 'security-review.depth': '深入複核', 'security-review.path': 'src/Reports',
    'security-review.commit': 'abcdef1', 'security-review.network': '僅本機', 'security-review.evidence': 'report.sarif' };
  const restored = restoreSkillGuideState({ tool, selections: {}, inputs });
  assert.equal(canCopySkillPrompt(card, restored.inputs), true);
  assert.deepEqual(parseReviewOptions(tool, restored.inputs).security, {
    mode: 'commit', commit: 'abcdef1', path: 'src/Reports', deep: true, evidence: 'report.sarif' });
  const prompt = buildSkillGuidePrompt(card, restored.inputs, { root: project, repositories: [{ name: '訂單服務', path: project }] });
  assert.match(prompt, /\$security-reviewer/);
  assert.match(prompt, /僅本機/);
  assert.match(prompt, /abcdef1/);
  assert.doesNotMatch(prompt, /release-reviewer|merge-reviewer/);
});

test('security binding isolates runtime and preserves single-version identity and offline scope on resume', async t => {
  const base = await mkdtemp(path.join(os.tmpdir(), 'security-review-'));
  t.after(() => rm(base, { recursive: true, force: true }));
  assert.notEqual(defaultReviewRuntime(base, tool), defaultReviewRuntime(base, 'release-reviewer'));
  const req: ReviewLaunchRequest = { schema: 'ReviewLaunchRequest/v2', tool, request_id: 'b'.repeat(32),
    project, workspace: project, base: '', head: '', runtime_root: path.join(base, 'security'), no_fetch: true,
    draft_format: 'security-v1', security: { mode: 'snapshot', deep: true, path: 'src' },
    binding: { schema: 'InstalledReviewerBinding/v1', tool, version: '0.1.0', script_path: 'skill',
      skill_sha256: 's', script_sha256: 's', payload_sha256: 'p', payload_files: 9,
      workflow_kit_runner: { script_path: 'runner', script_sha256: 'r', review_launch_versions: [1, 2],
        review_launch_request: 1, read_only_inspection: true, review_launch_sha256: 'l' } } };
  const caps: SecurityReviewerCapabilities = { schema: 'SecurityReviewCapabilities/v1', tool, skill_version: '0.1.0',
    payload_sha256: 'p', payload_files: 9, git_commands: 0, network_commands: 0,
    features: { security_scope: true, launch_preflight: true, read_only_inspection: true } };
  assert.equal(supportsReviewLaunch(req.binding, caps), false);
  req.binding.workflow_kit_runner!.security_review_launch = 1;
  assert.equal(supportsReviewLaunch(req.binding, caps), true);
  const original = await saveReviewLaunchRequest(req);
  assert.deepEqual(await readSavedReviewLaunch(req.runtime_root, req.request_id), original.request);
  assert.equal((await saveReviewLaunchRequest(req, 'status', true)).sha256, original.sha256);
  await assert.rejects(saveReviewLaunchRequest({ ...req, head: 'main' }));
  await assert.rejects(saveReviewLaunchRequest({ ...req, security: { mode: 'snapshot' } }, 'start', true));
  await assert.rejects(saveReviewLaunchRequest({ ...req, no_fetch: false }, 'start', true));
  await assert.rejects(saveReviewLaunchRequest({ ...req, security: { mode: 'diff' } }));
});
