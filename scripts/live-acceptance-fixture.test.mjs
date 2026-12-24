import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import acceptance from './live-acceptance-fixture.cjs';
import { cleanupAcceptance } from './live-validation.mjs';

const { acceptanceTarget, acceptanceSchema, ownershipFile, acceptancePaths, readAcceptanceManifest, recordAcceptanceIssue,
  assertAcceptanceReport, assertAcceptanceRemote, assertFixturePath } = acceptance;
const runId = 'fixture-1';
const projectPath = 'grp-sn-maint/acceptance-sandbox';
const groupPath = 'grp-sn-maint';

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
    userId: 2, ownerMarker, group: { id: 3, fullPath: groupPath },
    project: { id: 4, path: projectPath, baseBranch: 'main', targetBranch: 'main', baseSha: 'a'.repeat(40),
      headSha: 'b'.repeat(40), sourceBranch: 'validation/' + runId + '/review', mergeRequestIid: 1 }
  };
  mkdirSync(locations.runDirectory, { recursive: true });
  mkdirSync(locations.checkout, { recursive: true });
  writeFileSync(path.join(locations.checkout, ownershipFile), ownerMarker);
  const save = () => writeFileSync(locations.manifest, JSON.stringify(manifest));
  save();

  let branch = { commit: { id: manifest.project.headSha } };
  const requests = [];
  const issues = [];
  const project = { id: 4, path: 'acceptance-sandbox', path_with_namespace: projectPath, default_branch: 'main', empty_repo: false,
    http_url_to_repo: `${acceptanceTarget.url}/${projectPath}.git`, namespace: { id: 3, full_path: groupPath },
    permissions: { project_access: { access_level: 40 } } };
  const mergeRequest = { iid: 1, state: 'merged', source_branch: manifest.project.sourceBranch, target_branch: 'main', description: `Run: ${runId}` };
  const branchRoute = `projects/4/repository/branches/${encodeURIComponent(manifest.project.sourceBranch)}`;
  const client = {
    key: acceptanceTarget.environment, url: new URL(acceptanceTarget.url),
    async request(route, options = {}) {
      requests.push({ route, method: options.method ?? 'GET' });
      if (route === 'version') return { version: acceptanceTarget.version };
      if (route === 'metadata') return { version: acceptanceTarget.version, enterprise: false };
      if (route === 'user') return { id: 2 };
      if (route === `projects/${encodeURIComponent(projectPath)}`) return project;
      if (route === 'groups/3') return { id: 3, full_path: groupPath, permissions: { group_access: { access_level: 40 } } };
      if (route === 'projects/4/merge_requests/1') return mergeRequest;
      const issueRoute = route.match(/^projects\/4\/issues\/(\d+)$/);
      if (issueRoute) {
        const issue = issues.find(item => item.iid === Number(issueRoute[1]));
        if (options.method === 'DELETE') {
          if (issue) issues.splice(issues.indexOf(issue), 1);
          return undefined;
        }
        if (!issue && options.tolerate404) return undefined;
        return issue;
      }
      if (route === branchRoute && options.method === 'DELETE') { branch = undefined; return; }
      if (route === branchRoute && !branch && options.tolerate404) return undefined;
      if (route === branchRoute && branch) return branch;
      throw new Error('Unexpected acceptance request ' + route);
    },
    async pages(route) {
      if (route.includes('/projects?')) return [project];
      if (route.includes('/issues?')) return issues.map(({ iid, title, author }) => ({ iid, title, author }));
      return [];
    }
  };
  return { root, locations, manifest, save, requests, client, branchRoute, issues };
}

test('acceptance binds its manifest to the run, version, project and existing checkout', t => {
  const f = fixture(t);
  assert.deepEqual(readAcceptanceManifest(f.root, runId, { projectPath }), f.manifest);
  f.manifest.project.path += '-other';
  f.save();
  assert.throws(() => readAcceptanceManifest(f.root, runId, { projectPath }), /project does not match/);
  f.manifest.project.path = projectPath;
  f.manifest.url = 'https://gitlab.example.invalid';
  f.save();
  assert.throws(() => readAcceptanceManifest(f.root, runId, { projectPath }), /isolated CE/);
  f.manifest.url = acceptanceTarget.url;
  f.save();
  writeFileSync(path.join(f.locations.checkout, ownershipFile), 'a different run');
  assert.throws(() => readAcceptanceManifest(f.root, runId, { projectPath }), /ownership differs/);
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

test('acceptance records only the Issue created by its run', t => {
  const f = fixture(t);
  const issue = { iid: 10, project_id: 4, title: `Acceptance Issue ${runId}`, author: { id: 2 } };
  const recorded = recordAcceptanceIssue(f.root, runId, issue, { projectPath });
  assert.equal(recorded.project.acceptanceIssueIid, 10);
  assert.equal(readAcceptanceManifest(f.root, runId).project.acceptanceIssueIid, 10);
  assert.throws(() => recordAcceptanceIssue(f.root, runId, { ...issue, iid: 11 }, { projectPath }), /different Issue/);
});

test('acceptance cleanup deletes only the recorded Issue and branch and retains the project and MR receipt', async t => {
  const f = fixture(t);
  const title = `Acceptance Issue ${runId}`;
  recordAcceptanceIssue(f.root, runId, { iid: 10, project_id: 4, title, author: { id: 2 } }, { projectPath });
  f.issues.push(
    { iid: 10, project_id: 4, title, author: { id: 2 }, description: '' },
    { iid: 11, project_id: 4, title, author: { id: 2 }, description: 'Unrelated Issue with the same title' }
  );
  const outcome = await cleanupAcceptance(f.client, runId, f.root, projectPath);
  assert.equal(outcome.branchDeleted, true);
  assert.equal(outcome.issueDeleted, true);
  assert.equal(outcome.mergeRequestRetained, true);
  assert.equal(outcome.projectRetained, true);
  assert.deepEqual(f.requests.filter(request => request.method === 'DELETE'), [
    { route: 'projects/4/issues/10', method: 'DELETE' },
    { route: f.branchRoute, method: 'DELETE' }
  ]);
  assert.equal(f.requests.some(request => request.method === 'DELETE' && request.route.startsWith('groups/')), false);
  assert.deepEqual(f.issues.map(issue => issue.iid), [11]);
  assert.equal(existsSync(f.locations.checkout), false);
  assert.equal(JSON.parse(readFileSync(f.locations.manifest, 'utf8')).phase, 'cleaned');
});

test('acceptance cleanup refuses ambiguous Issues when the run did not record an IID', async t => {
  const f = fixture(t);
  const title = `Acceptance Issue ${runId}`;
  f.issues.push(
    { iid: 10, project_id: 4, title, author: { id: 2 } },
    { iid: 11, project_id: 4, title, author: { id: 2 } }
  );
  await assert.rejects(cleanupAcceptance(f.client, runId, f.root, projectPath), /IID is not recorded/);
  assert.equal(f.requests.some(request => ['DELETE', 'PUT'].includes(request.method)), false);
  assert.deepEqual(f.issues.map(issue => issue.iid), [10, 11]);
  assert.equal(existsSync(f.locations.checkout), true);
  assert.equal(readAcceptanceManifest(f.root, runId, { allowIncomplete: true }).phase, 'ready');
});

test('acceptance cleanup refuses a branch whose head changed after setup', async t => {
  const f = fixture(t);
  f.client.request = async (route, options = {}) => {
    if (route === 'version') return { version: acceptanceTarget.version };
    if (route === 'metadata') return { version: acceptanceTarget.version, enterprise: false };
    if (route === 'user') return { id: 2 };
    if (route === `projects/${encodeURIComponent(projectPath)}`) return {
      id: 4, path: 'acceptance-sandbox', path_with_namespace: projectPath, namespace: { id: 3, full_path: groupPath },
      permissions: { project_access: { access_level: 40 } }
    };
    if (route === 'groups/3') return { id: 3, full_path: groupPath, permissions: { group_access: { access_level: 40 } } };
    if (route === 'projects/4/merge_requests/1') return { iid: 1, state: 'merged', source_branch: f.manifest.project.sourceBranch,
      target_branch: 'main', description: `Run: ${runId}` };
    if (route === f.branchRoute) return { commit: { id: 'c'.repeat(40) } };
    throw new Error('Unexpected acceptance request ' + route);
  };
  f.client.pages = async (route) => route.includes('/projects?') ? [{ id: 4, path_with_namespace: projectPath }] : [];
  await assert.rejects(cleanupAcceptance(f.client, runId, f.root, projectPath), /head changed/);
  assert.equal(existsSync(f.locations.checkout), true);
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
    const invocation = spawnSync(process.execPath, ['--import', blockNetwork, entry, command, '--environment', 'unpinned', '--run-id', runId,
      '--project-path', projectPath], {
      encoding: 'utf8', env: { ...process.env, GLW_ACCEPTANCE_SANDBOX_TOKEN: 'fixture-credential' }
    });
    assert.equal(invocation.status, 1);
    assert.match(invocation.stderr, /Choose --environment current/);
    assert.doesNotMatch(invocation.stderr, /Unexpected validation fetch|fixture-credential/);
  }
});

test('fixture seeding requires the exact dedicated project remote', t => {
  const f = fixture(t);
  const project = f.manifest.project.path;
  assert.doesNotThrow(() => assertAcceptanceRemote(acceptanceTarget.url + '/' + project + '.git', project));
  assert.throws(() => assertAcceptanceRemote(acceptanceTarget.url + '/other/service.git', project), /dedicated project/);
});
