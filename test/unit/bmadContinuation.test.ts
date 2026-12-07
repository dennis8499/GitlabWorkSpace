import assert from 'node:assert/strict';
import test from 'node:test';
import { createHash, randomUUID } from 'node:crypto';
import { lstat, mkdir, mkdtemp, readFile, realpath, rm, symlink, writeFile } from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import { BmadArtifactStore } from '../../src/workspace/bmadArtifactStore';
import { prepareBmadContinuation, seedBmadContinuation } from '../../src/workspace/bmadContinuation';
import type { BmadCommandRequest, BmadWorkflowSnapshot } from '../../src/workspace/bmadProtocol';

const hash = (text: string) => createHash('sha256').update(text).digest('hex');
async function fixture(t: test.TestContext) {
  const root = await realpath(await mkdtemp(path.join(os.tmpdir(), 'glw-bmad-continuation-')));
  t.after(() => rm(root, { recursive: true, force: true, maxRetries: 3, retryDelay: 50 }));
  const group = path.join(root, 'group'), storage = path.join(root, 'storage'), previousOutput = path.join(root, 'previous-output');
  const ticketFolder = path.join('epic-orders', 'tickets'), planName = 'story-pay-plan.md';
  await mkdir(group); await mkdir(storage); await mkdir(path.join(previousOutput, ticketFolder), { recursive: true });
  const specification = '---\nticket: 1\nstatus: in-progress\nbaseline_revision: abcdef\n---\nOriginal execution Repo: /removed/task/repository\n';
  await writeFile(path.join(previousOutput, ticketFolder, planName), specification);
  await writeFile(path.join(previousOutput, ticketFolder, 'tickets.toml'), '[[entry]]\nid = 1\ntype = "story"\ntitle = "Pay"\n');
  const store = new BmadArtifactStore(storage), capture = (await store.capture({ sourceRoot: group, taskId: 'previous-task', outputRoot: previousOutput }))!;
  const unrelated = path.join(root, 'unrelated'); await mkdir(unrelated); await writeFile(path.join(unrelated, 'unrelated.md'), 'another task');
  await store.capture({ sourceRoot: group, taskId: 'another-task', outputRoot: unrelated });
  const sourceRoot = path.join(capture.root, '_bmad-output'), specFile = path.join(sourceRoot, ticketFolder, planName),
    inventory = path.join(sourceRoot, ticketFolder, 'tickets.toml'), ticketScope = path.join(sourceRoot, 'epic-orders');
  const snapshot: BmadWorkflowSnapshot = { root: group, revision: 'fixed', version: '7.2.0', guidanceVersion: '7.2.0', compatibility: 'verified',
    installation: { state: 'ready', reason: '' }, codex: { state: 'ready', reason: '', skills: ['bmad-build'] }, observation: { state: 'watching' },
    catalogSource: 'installed', nodes: [], phases: [], edges: [], steps: [{ id: 'build', status: 'draft', summary: '', artifacts: [{ id: 'spec', path: specFile,
      relativePath: 'epic-orders/tickets/story-pay-plan.md', fingerprint: hash(specification), status: 'draft', reason: '' }] }],
    stories: [{ id: 'saved-ticket', label: 'Pay', mode: 'ticket', path: specFile, inventoryPath: inventory, planPath: specFile,
      ticketScope, ticketRef: '1', status: 'in-progress', reason: '', association: 'confirmed' }],
    currentCandidates: [], recommendations: [], watchDirectories: [], diagnostics: [],
    persistedArtifactRoots: await store.roots(group) };
  const outputRoot = path.join(storage, 'codex-bmad-artifacts', randomUUID());
  const request: BmadCommandRequest = { revision: 'fixed', command: 'entry', entry: 'build', operation: 'resume', artifactId: 'spec' };
  return { group, storage, capture, sourceRoot, specFile, inventory, ticketScope, outputRoot, snapshot, request, specification, ticketFolder, planName };
}

test('a chosen ticket relocates its scope and plan without changing its native reference or Repo evidence', async t => {
  const f = await fixture(t), request = { ...f.request, artifactId: undefined, storyId: f.snapshot.stories[0].id };
  const prompt = `$bmad-build ticket "1"\nScope: ${JSON.stringify(f.ticketScope)}\n${f.specFile}\n${f.specFile.split(path.sep).join('/')}`;
  const prepared = prepareBmadContinuation({ snapshot: f.snapshot, request, outputRoot: f.outputRoot, prompt });
  assert.deepEqual(prepared.seed, { sourceRoot: f.sourceRoot, targetRoot: f.outputRoot });
  assert.ok(prepared.prompt.includes(`Scope: ${JSON.stringify(path.join(f.outputRoot, 'epic-orders'))}`));
  assert.ok(prepared.prompt.includes('ticket "1"'));
  assert.ok(prepared.prompt.includes(path.join(f.outputRoot, f.ticketFolder, f.planName)));
  assert.ok(!prepared.prompt.includes(f.capture.root)); assert.match(prepared.prompt, /原 Repo／基準不存在.*先提問/);
  assert.match(prepared.prompt, /不把舊 patch 套用至其他 Repo/);
  await assert.rejects(lstat(f.outputRoot), { code: 'ENOENT' });
});

test('only the explicitly selected capture is seeded and retries preserve continued work', async t => {
  const f = await fixture(t), prepared = prepareBmadContinuation({ snapshot: f.snapshot, request: f.request, outputRoot: f.outputRoot, prompt: JSON.stringify(f.specFile) });
  await seedBmadContinuation({ storage: f.storage, ...prepared.seed! });
  const target = path.join(f.outputRoot, f.ticketFolder, f.planName);
  assert.equal(await readFile(target, 'utf8'), f.specification);
  assert.equal(await readFile(path.join(f.outputRoot, f.ticketFolder, 'tickets.toml'), 'utf8'), await readFile(f.inventory, 'utf8'));
  await assert.rejects(lstat(path.join(f.outputRoot, 'unrelated.md')), { code: 'ENOENT' });
  await writeFile(target, '# Continued progress\n');
  await seedBmadContinuation({ storage: f.storage, ...prepared.seed! });
  assert.equal(await readFile(target, 'utf8'), '# Continued progress\n');
  assert.equal(await readFile(f.specFile, 'utf8'), f.specification);
  const receipt = JSON.parse(await readFile(f.outputRoot + '.continuation.json', 'utf8'));
  assert.equal(receipt.state, 'complete'); assert.equal(receipt.digest, f.capture.digest);
});

test('resume without a selected record asks rather than guessing among saved tasks', async t => {
  const f = await fixture(t), request = { ...f.request, artifactId: undefined };
  const prepared = prepareBmadContinuation({ snapshot: f.snapshot, request, outputRoot: f.outputRoot, prompt: '$wk-goal' });
  assert.equal(prepared.seed, undefined); assert.match(prepared.prompt, /尚未綁定.*選擇工作紀錄/);
  assert.throws(() => prepareBmadContinuation({ snapshot: { ...f.snapshot, persistedArtifactRoots: [] }, request: f.request, outputRoot: f.outputRoot, prompt: 'resume' }), /不屬於/);
  assert.throws(() => prepareBmadContinuation({ snapshot: f.snapshot, request: { ...f.request, artifactId: 'gone' }, outputRoot: f.outputRoot, prompt: 'resume' }), /已不存在/);
});

test('source drift and unmanaged destinations fail before copying any document', async t => {
  const f = await fixture(t); await writeFile(f.specFile, 'drifted after observation');
  await assert.rejects(seedBmadContinuation({ storage: f.storage, sourceRoot: f.sourceRoot, targetRoot: f.outputRoot }), /已變更/);
  await assert.rejects(lstat(f.outputRoot), { code: 'ENOENT' });
  await assert.rejects(seedBmadContinuation({ storage: f.storage, sourceRoot: f.sourceRoot, targetRoot: path.join(f.group, 'outputs') }), /受管理/);
});

test('an existing different working document is retained instead of overwritten', async t => {
  const f = await fixture(t), target = path.join(f.outputRoot, f.ticketFolder, f.planName);
  await mkdir(path.dirname(target), { recursive: true }); await writeFile(target, 'User work that must remain');
  await assert.rejects(seedBmadContinuation({ storage: f.storage, sourceRoot: f.sourceRoot, targetRoot: f.outputRoot }), /保留原檔案/);
  assert.equal(await readFile(target, 'utf8'), 'User work that must remain');
  assert.equal(await readFile(f.specFile, 'utf8'), f.specification);
});

test('a forged traversal entry is rejected even when its manifest digest is internally consistent', async t => {
  const f = await fixture(t), capture = structuredClone(f.capture);
  capture.files[0].path = '_bmad-output/../../outside.md';
  capture.digest = hash(JSON.stringify([capture.sourceRoot, capture.taskId, capture.files, capture.projectChanges]));
  await writeFile(path.join(capture.root, 'manifest.json'), JSON.stringify(capture));
  await assert.rejects(seedBmadContinuation({ storage: f.storage, sourceRoot: f.sourceRoot, targetRoot: f.outputRoot }), /inventory/);
  await assert.rejects(lstat(f.outputRoot), { code: 'ENOENT' });
});

test('a redirected saved document is rejected without changing the link target', async t => {
  const f = await fixture(t), outside = path.join(f.group, 'outside.md'); await writeFile(outside, 'Keep this original file');
  await rm(f.specFile);
  try { await symlink(outside, f.specFile, 'file'); }
  catch (error) { if (['EPERM', 'EACCES'].includes((error as NodeJS.ErrnoException).code ?? '')) { t.skip('Symbolic link creation is unavailable in this environment'); return; } throw error; }
  await assert.rejects(seedBmadContinuation({ storage: f.storage, sourceRoot: f.sourceRoot, targetRoot: f.outputRoot }));
  assert.equal(await readFile(outside, 'utf8'), 'Keep this original file');
});
