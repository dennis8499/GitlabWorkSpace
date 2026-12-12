import assert from 'node:assert/strict';
import { mkdtemp, mkdir, realpath, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { commitReviewWorkspace, listCommitReviewSessions, resolveCommitReviewSession } from '../../src/workspace/commitReviewSessions';
import { buildCommitResumePrompt } from '../../src/webview/commitGuideData';

const id = 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa';
const snapshotId = 'b'.repeat(64);

async function evidence(root: string, repository: string, schema = 'commit-reviewer-facts/v2'): Promise<void> {
  const directory = path.join(root, '.commit-reviewer-runtime', id);
  await mkdir(directory, { recursive: true });
  await writeFile(path.join(directory, 'snapshot.json'), JSON.stringify({ schema, snapshot_id: snapshotId, repo: repository,
    mode: 'commit', captured_at: '2026-12-01T10:00:00+08:00', branch: 'feature', head_sha: 'a'.repeat(40),
    identity_evidence: { aliases: ['alias@example.test'] } }));
  await writeFile(path.join(directory, 'analysis.json'), JSON.stringify({ snapshot_id: snapshotId }));
  await writeFile(path.join(directory, 'changes.patch'), 'diff');
}

test('lists and resumes only the selected workspace-bound snapshot', async t => {
  const temporary = await mkdtemp(path.join(os.tmpdir(), 'glw-commit-sessions-'));
  t.after(() => rm(temporary, { recursive: true, force: true }));
  const folder = path.join(temporary, 'workspace'), repository = path.join(folder, 'repo');
  await mkdir(repository, { recursive: true });
  const repo = await realpath(repository), workspace = await realpath(folder);
  await evidence(workspace, repo);
  assert.equal(await commitReviewWorkspace(repo, [workspace]), workspace);
  const sessions = await listCommitReviewSessions(repo, [workspace]);
  assert.equal(sessions.length, 1);
  assert.equal(sessions[0].inWorkspace, true);
  const selected = await resolveCommitReviewSession(repo, [workspace], undefined, sessions[0]);
  assert.equal(selected.runtime, path.join(workspace, '.commit-reviewer-runtime', id));
  await resolveCommitReviewSession(repo, [workspace], undefined, { ...sessions[0], selfEmails: 'alias@example.test' });
  await assert.rejects(resolveCommitReviewSession(repo, [workspace], undefined, { ...sessions[0], selfEmails: '' }), /別名.*不同/);
  await assert.rejects(resolveCommitReviewSession(repo, [workspace], undefined, { ...sessions[0], selfEmails: 'other@example.test' }), /別名.*不同/);
  await assert.rejects(resolveCommitReviewSession(repo, [workspace], undefined, { ...sessions[0], snapshotId: 'c'.repeat(64) }), /變更/);
  await assert.rejects(resolveCommitReviewSession(repo, [workspace], undefined, { ...sessions[0], rootId: 'f'.repeat(64) }), /工作區/);
  const child = path.join(repo, 'src'); await mkdir(child);
  await assert.rejects(commitReviewWorkspace(repo, [child]), /Repo 根目錄/);
});

test('legacy and outside-workspace records are visible but cannot resume', async t => {
  const temporary = await mkdtemp(path.join(os.tmpdir(), 'glw-commit-legacy-'));
  t.after(() => rm(temporary, { recursive: true, force: true }));
  const folder = path.join(temporary, 'workspace'), repo = path.join(folder, 'repo'), legacy = path.join(temporary, 'legacy');
  await mkdir(repo, { recursive: true }); await mkdir(legacy);
  const actualRepo = await realpath(repo), actualFolder = await realpath(folder), actualLegacy = await realpath(legacy);
  await evidence(actualFolder, actualRepo, 'commit-reviewer-facts/v1');
  await evidence(actualLegacy, actualRepo);
  const sessions = await listCommitReviewSessions(actualRepo, [actualFolder], actualLegacy);
  assert.equal(sessions.length, 2);
  const old = sessions.find(session => session.schema.endsWith('/v1'))!;
  const outside = sessions.find(session => !session.inWorkspace)!;
  await assert.rejects(resolveCommitReviewSession(actualRepo, [actualFolder], actualLegacy, old), /舊版/);
  await assert.rejects(resolveCommitReviewSession(actualRepo, [actualFolder], actualLegacy, outside), /加入 VS Code 工作區/);
});

test('opening a nested folder keeps earlier evidence in its open parent accessible', async t => {
  const temporary = await mkdtemp(path.join(os.tmpdir(), 'glw-commit-overlap-'));
  t.after(() => rm(temporary, { recursive: true, force: true }));
  const folder = path.join(temporary, 'workspace'), repository = path.join(folder, 'repo');
  await mkdir(repository, { recursive: true });
  const repo = await realpath(repository), workspace = await realpath(folder);
  await evidence(workspace, repo);
  const folders = [workspace, path.join(temporary, 'unavailable'), repo];
  const sessions = await listCommitReviewSessions(repo, folders);
  assert.equal(sessions.length, 1);
  assert.equal(sessions[0].inWorkspace, true);
  const selected = await resolveCommitReviewSession(repo, folders, undefined, sessions[0]);
  assert.equal(selected.runtime, path.join(workspace, '.commit-reviewer-runtime', id));
});

test('opening an unrelated old evidence folder makes its matching records visible', async t => {
  const temporary = await mkdtemp(path.join(os.tmpdir(), 'glw-commit-reopened-'));
  t.after(() => rm(temporary, { recursive: true, force: true }));
  const repository = path.join(temporary, 'repo'), oldRoot = path.join(temporary, 'old-workspace');
  await mkdir(repository); await mkdir(oldRoot);
  const repo = await realpath(repository), old = await realpath(oldRoot);
  await evidence(old, repo, 'commit-reviewer-facts/v1');
  const sessions = await listCommitReviewSessions(repo, [repo, old]);
  assert.equal(sessions.length, 1);
  assert.equal(sessions[0].inWorkspace, true);
  assert.equal(sessions[0].schema, 'commit-reviewer-facts/v1');
  await assert.rejects(resolveCommitReviewSession(repo, [repo, old], undefined, sessions[0]), /舊版/);
});

test('resume prompt verifies existing evidence instead of inspecting over it', () => {
  const prompt = buildCommitResumePrompt({ root: 'C:/workspace', repositories: [], commitPython: { executable: 'C:/Python 3/python.exe', args: [] },
    commitHelperPath: 'C:/kit/commit_review.py', workflowKitRunner: { script_path: 'C:/kit/run.py', script_sha256: 'a'.repeat(64) } }, 'C:/workspace/runtime', ['alias@example.test']);
  assert.match(prompt, /verify argv/);
  assert.match(prompt, /report argv/);
  assert.doesNotMatch(prompt, /inspect argv/);
  assert.match(prompt, /明確確認/);
  assert.match(prompt, /--self-email.*alias@example.test/);
});
