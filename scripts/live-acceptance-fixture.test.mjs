import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import acceptance from './live-acceptance-fixture.cjs';
import { cleanupAcceptance } from './live-validation.mjs';

const { acceptanceTarget, acceptanceSchema, ownershipFile, acceptancePaths, readAcceptanceManifest, assertAcceptanceReport, assertAcceptanceRemote, assertFixturePath } = acceptance;
const runId = 'fixture-1';

function fixture(t) {
  const root = mkdtempSync(path.join(os.tmpdir(), 'glw-acceptance-test-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const locations = acceptancePaths(root, runId);
  t.after(() => {
    const checkoutOwner = path.dirname(locations.checkout);
    if (existsSync(checkoutOwner)) {
      assertFixturePath(checkoutOwner, checkoutOwner, true);
      rmSync(checkoutOwner, { recursive: true, force: true });
    }
  });
  const ownerMarker = locations.slug + '-unique';
  const manifest = {
    ...acceptanceTarget, schema: acceptanceSchema, phase: 'ready', runId, checkoutRoot: locations.checkout,
    parentId: 1, userId: 2, ownerMarker, group: { id: 3, fullPath: locations.group },
    project: { id: 4, path: locations.group + '/service', baseSha: 'a'.repeat(40), headSha: 'b'.repeat(40),
      sourceBranch: 'validation/' + runId + '/review', mergeRequestIid: 1 }
  };
  mkdirSync(locations.runDirectory, { recursive: true });
  mkdirSync(locations.checkout, { recursive: true });
  writeFileSync(path.join(locations.checkout, ownershipFile), ownerMarker);
  const save = () => writeFileSync(locations.manifest, JSON.stringify(manifest));
  save();

  const description = 'GitLab Workspace isolated live-validation fixture; owner=' + ownerMarker;
  let group = { id: 3, full_path: locations.group, parent_id: 1, description };
  const projects = [{ id: 4, path_with_namespace: locations.group + '/service', description }];
  const requests = [];
  const client = {
    key: acceptanceTarget.environment, url: new URL(acceptanceTarget.url),
    async request(route, options) {
      requests.push({ route, method: options?.method ?? 'GET' });
      if (route === 'user') return { id: 2 };
      if (route === 'groups/' + encodeURIComponent(locations.group)) return group;
      if (route === 'groups/3' && options?.method === 'DELETE') { group = undefined; return; }
      throw new Error('Unexpected acceptance request ' + route);
    },
    async pages(route) { return route.endsWith('/subgroups') ? [] : projects; }
  };
  return { root, locations, manifest, save, requests, client, projects };
}

test('acceptance binds its manifest to the run, version, group and existing checkout', t => {
  const f = fixture(t);
  assert.deepEqual(readAcceptanceManifest(f.root, runId), f.manifest);
  f.manifest.group.fullPath += '-other';
  f.save();
  assert.throws(() => readAcceptanceManifest(f.root, runId), /group does not match/);
  f.manifest.group.fullPath = f.locations.group;
  f.manifest.url = 'https://gitlab.example.invalid';
  f.save();
  assert.throws(() => readAcceptanceManifest(f.root, runId), /isolated CE/);
  f.manifest.url = acceptanceTarget.url;
  f.save();
  writeFileSync(path.join(f.locations.checkout, ownershipFile), 'a different run');
  assert.throws(() => readAcceptanceManifest(f.root, runId), /ownership differs/);
});

test('acceptance reads a Windows checkout when the Host uses different drive-letter casing', { skip: process.platform !== 'win32' }, t => {
  const f = fixture(t);
  const checkout = f.manifest.checkoutRoot;
  const otherCase = checkout.replace(/^[a-z](?=:)/i, letter =>
    letter === letter.toUpperCase() ? letter.toLowerCase() : letter.toUpperCase());
  if (otherCase === checkout) {
    t.skip('The Windows temporary directory uses a UNC path.');
    return;
  }
  f.manifest.checkoutRoot = otherCase;
  f.save();
  assert.deepEqual(readAcceptanceManifest(f.root, runId), f.manifest);
});

test('acceptance rejects a checkout path outside the recorded run or missing its absolute root', t => {
  const f = fixture(t);
  for (const checkout of [path.join(f.root, 'other-checkout'), path.relative(f.root, f.locations.checkout)]) {
    f.manifest.checkoutRoot = checkout;
    f.save();
    assert.throws(() => readAcceptanceManifest(f.root, runId), /manifest does not match/);
  }
});

test('acceptance cleanup preserves a group that contains an unexpected project', async t => {
  const f = fixture(t);
  f.projects.push({ id: 5, path_with_namespace: f.locations.group + '/other' });
  await assert.rejects(cleanupAcceptance(f.client, runId, f.root), /outside its manifest/);
  assert.equal(f.requests.some(request => request.method === 'DELETE'), false);
  assert.equal(existsSync(f.locations.checkout), true);
  assert.equal(readAcceptanceManifest(f.root, runId).phase, 'ready');
});

test('acceptance cleanup deletes only the recorded group and retains its receipt', async t => {
  const f = fixture(t);
  const outcome = await cleanupAcceptance(f.client, runId, f.root);
  assert.equal(outcome.deleted, true);
  assert.deepEqual(f.requests.filter(request => request.method === 'DELETE'), [{ route: 'groups/3', method: 'DELETE' }]);
  assert.equal(existsSync(f.locations.checkout), false);
  assert.equal(JSON.parse(readFileSync(f.locations.manifest, 'utf8')).phase, 'cleaned');
});

test('acceptance cleanup confirms deferred deletion without sending another delete', async t => {
  const f = fixture(t);
  const groupRoute = 'groups/' + encodeURIComponent(f.locations.group);
  const request = f.client.request;
  const group = await request(groupRoute);
  let pendingReads = 2;
  f.client.request = async (route, options) => {
    const result = await request(route, options);
    if (route !== groupRoute || result || pendingReads === 0) return result;
    pendingReads -= 1;
    return group;
  };
  await assert.rejects(cleanupAcceptance(f.client, runId, f.root), /has not completed fixture deletion/);
  assert.equal(existsSync(f.locations.checkout), true);
  assert.equal((await cleanupAcceptance(f.client, runId, f.root)).deleted, true);
  assert.deepEqual(f.requests.filter(request => request.method === 'DELETE'), [{ route: 'groups/3', method: 'DELETE' }]);
  assert.equal(existsSync(f.locations.checkout), false);
});

test('interrupted acceptance setup can recover only its marked group and project', async t => {
  const f = fixture(t);
  f.manifest.phase = 'preparing';
  delete f.manifest.group;
  delete f.manifest.project;
  f.save();
  const expectedMarker = f.projects[0].description;
  f.projects[0].description = 'an unrelated project';
  await assert.rejects(cleanupAcceptance(f.client, runId, f.root), /outside its manifest/);
  assert.equal(f.requests.some(request => request.method === 'DELETE'), false);
  f.projects[0].description = expectedMarker;
  assert.equal((await cleanupAcceptance(f.client, runId, f.root)).deleted, true);
  const receipt = readAcceptanceManifest(f.root, runId, { allowIncomplete: true });
  assert.equal(receipt.group.id, 3);
  assert.equal(receipt.project.id, 4);
  assert.equal(receipt.phase, 'cleaned');
});

test('acceptance cleanup reports a preserved local directory and still removes the marked remote group', async t => {
  const f = fixture(t);
  f.manifest.phase = 'preparing';
  f.save();
  rmSync(path.join(f.locations.checkout, ownershipFile));
  const local = path.join(f.locations.checkout, 'local.txt');
  writeFileSync(local, 'keep this content');
  const receipt = await cleanupAcceptance(f.client, runId, f.root);
  assert.equal(receipt.deleted, true);
  assert.deepEqual(receipt.preserved, [f.locations.checkout]);
  assert.equal(readFileSync(local, 'utf8'), 'keep this content');
});

test('a passing smoke report cannot stand in for executed acceptance checks', () => {
  const acceptance = Object.fromEntries(['account-and-group', 'http-clone-and-sync', 'issue-lifecycle',
    'issue-discussion-and-time', 'merge-request'].map(check => [check, 'PASS']));
  assert.doesNotThrow(() => assertAcceptanceReport({ status: 'PASS', acceptance }));
  assert.throws(() => assertAcceptanceReport({ status: 'PASS' }), /required live acceptance/);
  assert.throws(() => assertAcceptanceReport({ status: 'FAIL', acceptance }), /required live acceptance/);
  assert.throws(() => assertAcceptanceReport({ status: 'PASS', acceptance: { ...acceptance, 'merge-request': 'SKIPPED' } }), /required live acceptance/);
});

test('acceptance commands reject an unpinned environment before making an authenticated request', () => {
  const entry = fileURLToPath(new URL('./live-validation.mjs', import.meta.url));
  const blockNetwork = 'data:text/javascript,' + encodeURIComponent("globalThis.fetch = () => { throw new Error('Unexpected validation fetch'); };");
  for (const command of ['setup-acceptance', 'cleanup-acceptance']) {
    const invocation = spawnSync(process.execPath, ['--import', blockNetwork, entry, command, '--environment', 'unpinned', '--run-id', runId], {
      encoding: 'utf8', env: { ...process.env, GLW_CURRENT_TOKEN: 'fixture-credential' }
    });
    assert.equal(invocation.status, 1);
    assert.match(invocation.stderr, /Choose --environment current/);
    assert.doesNotMatch(invocation.stderr, /Unexpected validation fetch|fixture-credential/);
  }
});

test('fixture seeding requires the exact Git remote inside the recorded group', t => {
  const f = fixture(t);
  const project = f.manifest.project.path;
  assert.doesNotThrow(() => assertAcceptanceRemote(acceptanceTarget.url + '/' + project + '.git', project));
  assert.throws(() => assertAcceptanceRemote(acceptanceTarget.url + '/other/service.git', project), /dedicated project/);
});
