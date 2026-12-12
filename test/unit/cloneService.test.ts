import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { existsSync, mkdtempSync, mkdirSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import test from 'node:test';
import type { GitLabProject } from '../../src/api/types';
import {
  cloneProjects,
  ClonePreflightError,
  createCloneEnvironmentForTest,
  createScopedGitEnvironment,
  planClones,
  prepareOperationLayout,
  projectRemoteMatches,
  sanitizeGitDiagnostic,
  syncLocalDefaultBranches
} from '../../src/git/cloneService';
import { groupRepositoryPath, sameRealLocalPath } from '../../src/workspace/workspacePaths';
import { OperationLog } from '../../src/logging/operationLog';
import type { OperationLogEntry } from '../../src/logging/logProtocol';

const dummyToken = 'clone-unit-test-token-do-not-use';
let remoteCounter = 0;

test('GUI scoped credentials preserve helpers while default clone credentials remain noninteractive', () => {
  const remote = 'https://gitlab.example.test/group/repo.git';
  const first = Number.parseInt(process.env.GIT_CONFIG_COUNT ?? '0', 10) || 0;
  const gui = createScopedGitEnvironment(remote, dummyToken, { preserveCredentialHelpers: true });
  assert.equal(Number(gui.GIT_CONFIG_COUNT), first + 1);
  assert.equal(gui.GCM_INTERACTIVE, process.env.GCM_INTERACTIVE);
  assert.equal(gui.GIT_ASKPASS, process.env.GIT_ASKPASS);
  assert.equal(gui.SSH_ASKPASS, process.env.SSH_ASKPASS);
  assert.equal(gui.SSH_ASKPASS_REQUIRE, process.env.SSH_ASKPASS_REQUIRE);
  assert.equal(gui['GIT_CONFIG_KEY_' + first], 'http.' + remote + '/.extraheader');
  const clone = createCloneEnvironmentForTest(remote, dummyToken);
  assert.equal(Number(clone.GIT_CONFIG_COUNT), first + 2); assert.equal(clone.GCM_INTERACTIVE, 'Never');
  assert.equal(clone.GIT_ASKPASS, ''); assert.equal(clone.SSH_ASKPASS, ''); assert.equal(clone.SSH_ASKPASS_REQUIRE, 'never');
  assert.equal(clone['GIT_CONFIG_KEY_' + (first + 1)], 'credential.helper'); assert.equal(clone['GIT_CONFIG_VALUE_' + (first + 1)], '');
});

function project(name: string, localPath = name, branch = 'main'): GitLabProject {
  return {
    id: name.length + 1,
    name,
    path: localPath,
    path_with_namespace: 'group/' + localPath,
    web_url: 'https://gitlab.example.test/group/' + localPath,
    http_url_to_repo: 'https://gitlab.example.test/group/' + localPath + '.git',
    ssh_url_to_repo: 'git@gitlab.example.test:group/' + localPath + '.git',
    default_branch: branch
  };
}

function git(args: string[], cwd?: string): string {
  return execFileSync('git', args, { cwd, encoding: 'utf8' }).trim();
}

function createBareRemote(temp: string, branch = 'main'): { source: string; bare: string } {
  const suffix = String(++remoteCounter) + '-' + branch;
  const source = path.join(temp, 'source-' + suffix);
  const bare = path.join(temp, 'remote-' + suffix + '.git');
  execFileSync('git', ['init', '--quiet', '--initial-branch=' + branch, source]);
  git(['-C', source, 'config', 'user.email', 'test@example.invalid']);
  git(['-C', source, 'config', 'user.name', 'Test User']);
  writeFileSync(path.join(source, 'README.md'), 'initial content\n');
  git(['-C', source, 'add', 'README.md']);
  git(['-C', source, 'commit', '--quiet', '-m', 'initial']);
  execFileSync('git', ['clone', '--quiet', '--bare', source, bare]);
  git(['-C', source, 'remote', 'add', 'origin', bare]);
  return { source, bare };
}

function commitAndPush(source: string, branch: string, filename: string, contents: string, message: string): void {
  writeFileSync(path.join(source, filename), contents);
  git(['-C', source, 'add', filename]);
  git(['-C', source, 'commit', '--quiet', '-m', message]);
  git(['-C', source, 'push', 'origin', branch]);
}

function createExistingRepo(workspace: string, repo: GitLabProject, bare: string, origin = repo.http_url_to_repo): string {
  const target = path.join(workspace, repo.path);
  execFileSync('git', ['clone', '--quiet', bare, target]);
  git(['-C', target, 'config', 'user.email', 'test@example.invalid']);
  git(['-C', target, 'config', 'user.name', 'GitLab Workspace Tests']);
  git(['-C', target, 'remote', 'set-url', 'origin', origin]);
  return target;
}

function addUrlRewrite(remoteUrl: string, localUrl: string): () => void {
  const parsedCount = Number.parseInt(process.env.GIT_CONFIG_COUNT ?? '0', 10);
  const index = Number.isFinite(parsedCount) && parsedCount >= 0 ? parsedCount : 0;
  const keyName = 'GIT_CONFIG_KEY_' + index;
  const valueName = 'GIT_CONFIG_VALUE_' + index;
  const previous = {
    count: process.env.GIT_CONFIG_COUNT,
    key: process.env[keyName],
    value: process.env[valueName]
  };
  process.env.GIT_CONFIG_COUNT = String(index + 1);
  process.env[keyName] = 'url.' + pathToFileURL(localUrl).href + '.insteadOf';
  process.env[valueName] = remoteUrl;
  return () => {
    if (previous.count === undefined) delete process.env.GIT_CONFIG_COUNT;
    else process.env.GIT_CONFIG_COUNT = previous.count;
    if (previous.key === undefined) delete process.env[keyName];
    else process.env[keyName] = previous.key;
    if (previous.value === undefined) delete process.env[valueName];
    else process.env[valueName] = previous.value;
  };
}

test('clones a repository and keeps credentials out of args and remote URL', async () => {
  const temp = mkdtempSync(path.join(os.tmpdir(), 'gitlab-workspace-clone-'));
  try {
    const workspace = path.join(temp, 'workspace');
    mkdirSync(workspace);
    const { bare } = createBareRemote(temp);
    const repo = project('demo');
    let argsText = '';
    const results = await cloneProjects(
      workspace,
      [repo],
      'https://gitlab.example.test',
      dummyToken,
      () => undefined,
      {
        cloneRunner: async (plan, _baseUrl, token) => {
          const args = ['clone', '--quiet', '--', bare, plan.targetPath];
          argsText = args.join(' ');
          execFileSync('git', args, {
            cwd: workspace,
            env: createCloneEnvironmentForTest(plan.project.http_url_to_repo, token)
          });
        }
      }
    );

    assert.equal(results.cloned.length, 1);
    assert.equal(results.completed.length, 1);
    const target = path.join(workspace, `${repo.path}--${repo.id}`);
    assert.equal(readFileSync(path.join(target, 'README.md'), 'utf8').trim(), 'initial content');
    const remoteUrl = git(['-C', target, 'remote', 'get-url', 'origin']);
    assert.doesNotMatch(argsText, /clone-unit-test-token-do-not-use/);
    assert.doesNotMatch(remoteUrl, /clone-unit-test-token-do-not-use|oauth2/);
    assert.equal(remoteUrl, bare);
  } finally {
    rmSync(temp, { recursive: true, force: true });
  }
});

test('cancelling an existing-repository update preserves an unknown effect and stops the batch', async () => {
  const temp = mkdtempSync(path.join(os.tmpdir(), 'gitlab-workspace-cancel-'));
  try {
    const workspace = path.join(temp, 'workspace'); mkdirSync(workspace);
    const repo = project('existing'), later = project('later');
    const { bare } = createBareRemote(temp); createExistingRepo(workspace, repo, bare);
    const controller = new AbortController(); let cloneCalls = 0, progress = 0;
    const result = await cloneProjects(workspace, [repo, later], 'https://gitlab.example.test', dummyToken, () => { progress++; }, {
      signal: controller.signal,
      updateRunner: async () => { controller.abort(); throw Object.assign(new Error('cancelled'), { name: 'AbortError' }); },
      cloneRunner: async () => { cloneCalls++; }
    });
    assert.equal(result.cancelled, true); assert.equal(result.effect, 'unknown'); assert.equal(cloneCalls, 0);
    assert.ok(existsSync(path.join(workspace, repo.path, '.git'))); assert.ok(progress > 0);
  } finally { rmSync(temp, { recursive: true, force: true }); }
});

test('cancelled metadata preflight passes its signal and starts no repository writes', async () => {
  const temp = mkdtempSync(path.join(os.tmpdir(), 'gitlab-workspace-preflight-cancel-'));
  try {
    const workspace = path.join(temp, 'workspace'); mkdirSync(workspace);
    const repo = project('existing'); const { bare } = createBareRemote(temp);
    createExistingRepo(workspace, repo, bare);
    const controller = new AbortController(); let writes = 0, reports = 0;
    await assert.rejects(cloneProjects(workspace, [{ ...repo, default_branch: null }], 'https://gitlab.example.test', dummyToken,
      () => { reports++; }, { signal: controller.signal,
        resolveProject: async (_project, signal) => {
          assert.equal(signal, controller.signal); assert.ok(reports > 0, 'preflight is visible before metadata returns');
          queueMicrotask(() => controller.abort());
          return new Promise((_resolve, reject) => signal!.addEventListener('abort', () => reject(signal!.reason), { once: true }));
        }, updateRunner: async () => { writes++; return { state: 'updated' }; }
      }), { name: 'AbortError' });
    assert.equal(writes, 0); assert.ok(existsSync(path.join(workspace, repo.path, '.git')));
  } finally { rmSync(temp, { recursive: true, force: true }); }
});

test('shows sanitized Git diagnostics when a clone is rejected by the server', async () => {
  const temp = mkdtempSync(path.join(os.tmpdir(), 'gitlab-workspace-clone-auth-'));
  const workspace = path.join(temp, 'workspace');
  mkdirSync(workspace);
  const server = createServer((_request, response) => {
    response.writeHead(401, { 'WWW-Authenticate': 'Basic realm="GitLab"' });
    response.end('unauthorized ' + dummyToken);
  });
  await new Promise<void>((resolve, reject) => {
    server.once('error', reject);
    server.listen(0, '127.0.0.1', resolve);
  });
  const address = server.address();
  assert.ok(address && typeof address !== 'string');
  const baseUrl = `http://127.0.0.1:${address.port}`;
  const repo = {
    ...project('clone-auth'),
    http_url_to_repo: `${baseUrl}/group/clone-auth.git`
  };
  const previousAskpass = process.env.GIT_ASKPASS;
  process.env.GIT_ASKPASS = path.join(temp, 'inherited-askpass-must-not-run');

  try {
    const result = await cloneProjects(workspace, [repo], baseUrl, dummyToken);
    assert.match(result.failureReason ?? '', /git clone, exit \d+/);
    assert.match(result.failureReason ?? '', /could not read Username|Authentication failed/i);
    assert.doesNotMatch(result.failureReason ?? '', /clone-unit-test-token-do-not-use|Authorization:|Basic [A-Za-z0-9+/=]+/i);
    assert.doesNotMatch(result.failureReason ?? '', /inherited-askpass-must-not-run/i);
  } finally {
    if (previousAskpass === undefined) delete process.env.GIT_ASKPASS;
    else process.env.GIT_ASKPASS = previousAskpass;
    await new Promise<void>((resolve, reject) => server.close((error) => error ? reject(error) : resolve()));
    rmSync(temp, { recursive: true, force: true });
  }
});

test('real local clone logs its project and target with one start and one terminal per Git execution', async () => {
  const temp = mkdtempSync(path.join(os.tmpdir(), 'gitlab-workspace-clone-log-'));
  const workspace = path.join(temp, 'workspace'); mkdirSync(workspace);
  const repo = project('logged-clone'), { bare } = createBareRemote(temp);
  const restoreRewrite = addUrlRewrite(repo.http_url_to_repo, bare);
  const lines: string[] = [], write = (line: string) => { lines.push(line); };
  const log = new OperationLog({ info: write, warn: write, error: write }); log.addSecret(dummyToken);
  try {
    const result = await log.run('projects', 'clone', { accountId: 'account', groupId: 991 }, () =>
      cloneProjects(workspace, [repo], 'https://gitlab.example.test', dummyToken));
    assert.deepEqual(result.cloned, [repo]);
    const entries = lines.map(line => {
      const match = /^\[([^\]]+)\] (\S+) (\S+) (\{.*\})$/.exec(line)!;
      return { ...JSON.parse(match[4]), feature: match[1], action: match[2], result: match[3] } as OperationLogEntry;
    });
    const clone = entries.filter(entry => entry.feature === 'git' && entry.action === 'clone');
    assert.deepEqual(clone.map(entry => entry.result), ['started', 'success']);
    assert.equal(clone[1].exitCode, 0); assert.equal(clone[0].commandId, clone[1].commandId);
    for (const entry of clone) {
      assert.equal(entry.projectId, repo.id); assert.equal(entry.groupId, 991); assert.equal(entry.accountId, 'account');
      assert.equal(entry.repositoryPath, path.join(workspace, `${repo.path}--${repo.id}`)); assert.equal(entry.targetPath, path.join(workspace, `${repo.path}--${repo.id}`));
      assert.equal(entry.network, true);
    }
    const commands = entries.filter(entry => entry.feature === 'git');
    for (const commandId of new Set(commands.map(entry => entry.commandId))) {
      assert.ok(commandId);
      const pair = commands.filter(entry => entry.commandId === commandId);
      assert.equal(pair.length, 2); assert.equal(pair[0].result, 'started'); assert.notEqual(pair[1].result, 'started');
    }
    assert.ok(!lines.join('\n').includes(dummyToken));
  } finally { log.dispose(); restoreRewrite(); rmSync(temp, { recursive: true, force: true }); }
});

test('sanitizes credentials and bounds Git diagnostic text', () => {
  const authorization = Buffer.from('oauth2:' + dummyToken, 'utf8').toString('base64');
  const diagnostic = sanitizeGitDiagnostic(
    `fatal: denied for ${dummyToken}\nAuthorization: Basic ${authorization}\nhttps://user:password@gitlab.example.test/group/repo.git?private_token=query-secret`,
    [dummyToken]
  );
  assert.doesNotMatch(diagnostic, /clone-unit-test-token-do-not-use|oauth2:|Authorization: Basic|user:password|query-secret/);
  assert.match(diagnostic, /\[REDACTED\]/);
  assert.equal(sanitizeGitDiagnostic('x'.repeat(2000)).length, 1600);
});

test('updates an existing repository through a Windows short-path Group alias', { skip: process.platform !== 'win32' }, async (context) => {
  const temp = mkdtempSync(path.join(os.tmpdir(), 'gitlab-workspace-short-alias-'));
  const workspace = path.join(temp, 'workspace');
  mkdirSync(workspace);
  try {
    const script = `
Add-Type -TypeDefinition @'
using System;
using System.Text;
using System.Runtime.InteropServices;
public static class WorkspaceShortPath {
  [DllImport("kernel32.dll", CharSet = CharSet.Unicode, SetLastError = true)]
  public static extern uint GetShortPathName(string path, StringBuilder buffer, uint size);
}
'@
$buffer = New-Object System.Text.StringBuilder 32768
if ([WorkspaceShortPath]::GetShortPathName($env:GITLAB_WORKSPACE_TEST_LONG_PATH, $buffer, 32768) -eq 0) { exit 1 }
[Console]::OutputEncoding = New-Object System.Text.UTF8Encoding($false)
[Console]::Write($buffer.ToString())
`;
    const alias = execFileSync('powershell.exe', ['-NoLogo', '-NoProfile', '-NonInteractive', '-Command', script], {
      encoding: 'utf8', windowsHide: true, env: { ...process.env, GITLAB_WORKSPACE_TEST_LONG_PATH: workspace }
    }).trim();
    if (alias.toLowerCase() === workspace.toLowerCase()) {
      context.skip('This filesystem does not provide short-path aliases.');
      return;
    }
    const { bare } = createBareRemote(temp, 'main');
    const repo = project('alias-repo');
    createExistingRepo(workspace, repo, bare);
    let updates = 0;
    const result = await cloneProjects(alias, [repo], 'https://gitlab.example.test', dummyToken, undefined, {
      updateRunner: async () => { updates++; return { state: 'up-to-date' }; }
    });
    assert.equal(updates, 1);
    assert.equal(result.completed.length, 1);
    assert.equal(sameRealLocalPath(alias, workspace), true);

    const own = { ...project('workspace-root'), id: 1001 };
    const child = { ...project('new-child'), id: 1002 };
    git(['init', '--quiet', workspace]);
    git(['-C', workspace, 'remote', 'add', 'origin', own.http_url_to_repo]);
    const actions: Array<{ action: string; target: string }> = [];
    const rooted = await cloneProjects(alias, [own, child], 'https://gitlab.example.test', dummyToken, undefined, {
      groupProjects: [own, child],
      updateRunner: async plan => { actions.push({ action: 'update', target: plan.targetPath }); return { state: 'updated' }; },
      cloneRunner: async plan => { actions.push({ action: 'clone', target: plan.targetPath }); git(['init', '--quiet', plan.targetPath]); }
    });
    assert.deepEqual(actions, [{ action: 'update', target: alias }, { action: 'clone', target: path.join(alias, `${child.path}--${child.id}`) }]);
    assert.deepEqual(rooted.updated.map(item => item.id), [own.id]);
    assert.deepEqual(rooted.cloned.map(item => item.id), [child.id]);
    const synced: string[] = [];
    await syncLocalDefaultBranches(alias, [own], 'https://gitlab.example.test', dummyToken, undefined, {
      syncRunner: async plan => { synced.push(plan.targetPath); return { state: 'updated' }; }
    });
    assert.deepEqual(synced, [alias]);
    assert.equal(existsSync(path.join(workspace, own.path)), false);
  } finally {
    const actualTemp = realpathSync.native(temp);
    assert.equal(path.dirname(actualTemp).toLowerCase(), realpathSync.native(os.tmpdir()).toLowerCase());
    rmSync(actualTemp, { recursive: true, force: true });
  }
});

test('fast-forwards the GitLab default branch and switches from a feature branch', async () => {
  const temp = mkdtempSync(path.join(os.tmpdir(), 'gitlab-workspace-update-'));
  const workspace = path.join(temp, 'workspace');
  mkdirSync(workspace);
  const { source, bare } = createBareRemote(temp, 'release');
  const repo = project('demo', 'demo', 'release');
  const restoreRewrite = addUrlRewrite(repo.http_url_to_repo, bare);
  try {
    const firstRun = await cloneProjects(workspace, [repo], 'https://gitlab.example.test', dummyToken);
    assert.equal(firstRun.cloned.length, 1);
    const target = path.join(workspace, `${repo.path}--${repo.id}`);
    git(['-C', target, 'switch', '--quiet', '-c', 'feature/work']);
    commitAndPush(source, 'release', 'latest.txt', 'latest content\n', 'remote update');
    const results = await cloneProjects(workspace, [repo], 'https://gitlab.example.test', dummyToken);
    assert.equal(results.updated.length, 1);
    assert.equal(results.skipped.length, 0);
    assert.equal(git(['-C', target, 'branch', '--show-current']), 'release');
    assert.equal(readFileSync(path.join(target, 'latest.txt'), 'utf8').trim(), 'latest content');
    assert.equal(git(['-C', target, 'config', '--get', 'remote.origin.url']), repo.http_url_to_repo);
  } finally {
    restoreRewrite();
    rmSync(temp, { recursive: true, force: true });
  }
});

test('accepts an SSH origin and leaves it unchanged after an update', async () => {
  const temp = mkdtempSync(path.join(os.tmpdir(), 'gitlab-workspace-ssh-'));
  const workspace = path.join(temp, 'workspace');
  mkdirSync(workspace);
  const { source, bare } = createBareRemote(temp);
  const repo = project('ssh-demo');
  const sshRepo = { ...repo, ssh_url_to_repo: undefined };
  const target = createExistingRepo(workspace, sshRepo, bare, repo.ssh_url_to_repo!);
  commitAndPush(source, 'main', 'latest.txt', 'ssh update\n', 'remote update');
  const restoreRewrite = addUrlRewrite(repo.http_url_to_repo, bare);
  try {
    const results = await cloneProjects(
      workspace,
      [sshRepo],
      'https://gitlab.example.test',
      dummyToken,
      () => undefined,
      { resolveProject: async () => repo }
    );
    assert.equal(results.updated.length, 1);
    assert.equal(readFileSync(path.join(target, 'latest.txt'), 'utf8').trim(), 'ssh update');
    assert.equal(git(['-C', target, 'config', '--get', 'remote.origin.url']), repo.ssh_url_to_repo);
  } finally {
    restoreRewrite();
    rmSync(temp, { recursive: true, force: true });
  }
});

test('creates a local tracking branch when the GitLab default branch is not present locally', async () => {
  const temp = mkdtempSync(path.join(os.tmpdir(), 'gitlab-workspace-new-branch-'));
  const workspace = path.join(temp, 'workspace');
  mkdirSync(workspace);
  const { source, bare } = createBareRemote(temp);
  const repo = project('new-branch');
  const target = createExistingRepo(workspace, repo, bare);
  git(['-C', target, 'switch', '--quiet', '-c', 'feature/work']);
  git(['-C', target, 'branch', '-D', 'main']);
  commitAndPush(source, 'main', 'latest.txt', 'new branch content\n', 'remote update');
  const restoreRewrite = addUrlRewrite(repo.http_url_to_repo, bare);
  try {
    const results = await cloneProjects(workspace, [repo], 'https://gitlab.example.test', dummyToken);
    assert.equal(results.updated.length, 1);
    assert.equal(git(['-C', target, 'branch', '--show-current']), 'main');
    assert.equal(git(['-C', target, 'config', '--get', 'branch.main.remote']), 'origin');
    assert.equal(readFileSync(path.join(target, 'latest.txt'), 'utf8').trim(), 'new branch content');
  } finally {
    restoreRewrite();
    rmSync(temp, { recursive: true, force: true });
  }
});

test('skips dirty and divergent repositories while continuing with later clones', async () => {
  const temp = mkdtempSync(path.join(os.tmpdir(), 'gitlab-workspace-skip-'));
  const workspace = path.join(temp, 'workspace');
  mkdirSync(workspace);
  const dirtyRemote = createBareRemote(temp, 'main');
  const dirtyProject = project('dirty');
  const dirtyTarget = createExistingRepo(workspace, dirtyProject, dirtyRemote.bare);
  git(['-C', dirtyTarget, 'switch', '--quiet', '-c', 'feature/local']);
  writeFileSync(path.join(dirtyTarget, 'README.md'), 'staged local change\n');
  git(['-C', dirtyTarget, 'add', 'README.md']);
  writeFileSync(path.join(dirtyTarget, 'untracked.txt'), 'keep me');

  const divergentRemote = createBareRemote(temp, 'main');
  const divergentProject = project('divergent');
  const divergentTarget = createExistingRepo(workspace, divergentProject, divergentRemote.bare);
  writeFileSync(path.join(divergentTarget, 'local.txt'), 'local commit\n');
  git(['-C', divergentTarget, 'add', 'local.txt']);
  git(['-C', divergentTarget, 'commit', '--quiet', '-m', 'local commit']);
  commitAndPush(divergentRemote.source, 'main', 'remote.txt', 'remote commit\n', 'remote commit');

  const newProject = project('new-after-skips');
  const restoreDirtyRewrite = addUrlRewrite(dirtyProject.http_url_to_repo, dirtyRemote.bare);
  const restoreDivergentRewrite = addUrlRewrite(divergentProject.http_url_to_repo, divergentRemote.bare);
  try {
    let cloneCalls = 0;
    const results = await cloneProjects(
      workspace,
      [dirtyProject, divergentProject, newProject],
      'https://gitlab.example.test',
      dummyToken,
      () => undefined,
      { cloneRunner: async () => { cloneCalls += 1; } }
    );
    assert.equal(results.skipped.length, 2);
    assert.match(results.skipped[0].reason, /local changes or untracked files/);
    assert.match(results.skipped[1].reason, /diverged/);
    assert.equal(results.cloned.length, 1);
    assert.equal(cloneCalls, 1);
    assert.equal(git(['-C', dirtyTarget, 'branch', '--show-current']), 'feature/local');
    assert.equal(existsSync(path.join(dirtyTarget, 'untracked.txt')), true);
    assert.equal(git(['-C', divergentTarget, 'branch', '--show-current']), 'main');
    assert.equal(existsSync(path.join(divergentTarget, 'remote.txt')), false);
  } finally {
    restoreDivergentRewrite();
    restoreDirtyRewrite();
    rmSync(temp, { recursive: true, force: true });
  }
});

test('treats a local branch ahead of GitLab as synchronized', async () => {
  const temp = mkdtempSync(path.join(os.tmpdir(), 'gitlab-workspace-ahead-'));
  const workspace = path.join(temp, 'workspace');
  mkdirSync(workspace);
  const { bare } = createBareRemote(temp);
  const repo = project('ahead');
  const target = createExistingRepo(workspace, repo, bare);
  writeFileSync(path.join(target, 'local.txt'), 'local commit\n');
  git(['-C', target, 'add', 'local.txt']);
  git(['-C', target, 'commit', '--quiet', '-m', 'local commit']);
  const localHead = git(['-C', target, 'rev-parse', 'HEAD']);
  const restoreRewrite = addUrlRewrite(repo.http_url_to_repo, bare);
  try {
    const results = await cloneProjects(workspace, [repo], 'https://gitlab.example.test', dummyToken);
    assert.equal(results.updated.length, 1);
    assert.equal(git(['-C', target, 'rev-parse', 'HEAD']), localHead);
    assert.equal(git(['-C', target, 'branch', '--show-current']), 'main');
  } finally {
    restoreRewrite();
    rmSync(temp, { recursive: true, force: true });
  }
});

test('resolves a missing default branch and skips when project details still have none', async () => {
  const temp = mkdtempSync(path.join(os.tmpdir(), 'gitlab-workspace-default-branch-'));
  const workspace = path.join(temp, 'workspace');
  mkdirSync(workspace);
  const { bare } = createBareRemote(temp);
  const repo = project('missing-branch');
  const _target = createExistingRepo(workspace, repo, bare);
  const noBranch = { ...repo, default_branch: null };
  let updateCalls = 0;
  try {
    const resolved = await cloneProjects(
      workspace,
      [noBranch],
      'https://gitlab.example.test',
      dummyToken,
      () => undefined,
      {
        resolveProject: async (current) => ({ ...current, default_branch: 'main' }),
        updateRunner: async (plan) => {
          updateCalls += 1;
          assert.equal(plan.defaultBranch, 'main');
          return { state: 'up-to-date' };
        }
      }
    );
    assert.equal(resolved.updated.length, 1);
    assert.equal(updateCalls, 1);

    const stillMissing = await cloneProjects(
      workspace,
      [noBranch],
      'https://gitlab.example.test',
      dummyToken,
      () => undefined,
      {
        resolveProject: async (current) => ({ ...current, default_branch: null }),
        updateRunner: async () => {
          throw new Error('must not run');
        }
      }
    );
    assert.equal(stillMissing.skipped.length, 1);
    assert.match(stillMissing.skipped[0].reason, /default branch/);
  } finally {
    rmSync(temp, { recursive: true, force: true });
  }
});

test('preflights all destinations and rejects ordinary folders or a different origin', async () => {
  const temp = mkdtempSync(path.join(os.tmpdir(), 'gitlab-workspace-preflight-'));
  try {
    const workspace = path.join(temp, 'workspace');
    mkdirSync(workspace);
    const second = project('second');
    mkdirSync(path.join(workspace, `${second.path}--${second.id}`));
    let started = 0;
    await assert.rejects(
      cloneProjects(
        workspace,
        [project('first'), project('second')],
        'https://gitlab.example.test',
        dummyToken,
        () => undefined,
        { cloneRunner: async () => { started += 1; } }
      ),
      (error: unknown) => error instanceof ClonePreflightError && /No repositories were changed/.test(error.message)
    );
    assert.equal(started, 0);
    assert.equal(existsSync(path.join(workspace, 'first')), false);

    const { bare } = createBareRemote(temp);
    const wrongWorkspace = path.join(temp, 'wrong-workspace');
    mkdirSync(wrongWorkspace);
    const wrongProject = project('wrong');
    const wrongOrigin = 'https://gitlab.example.test/group/someone-else.git';
    createExistingRepo(wrongWorkspace, { ...wrongProject, path: `${wrongProject.path}--${wrongProject.id}` }, bare, wrongOrigin);
    let wrongOriginCloneCalls = 0;
    const notCloned = project('not-cloned');
    await assert.rejects(
      cloneProjects(
        wrongWorkspace,
        [notCloned, wrongProject],
        'https://gitlab.example.test',
        dummyToken,
        () => undefined,
        { cloneRunner: async () => { wrongOriginCloneCalls += 1; } }
      ),
      ClonePreflightError
    );
    assert.equal(wrongOriginCloneCalls, 0);
    assert.equal(existsSync(path.join(wrongWorkspace, 'not-cloned')), false);
  } finally {
    rmSync(temp, { recursive: true, force: true });
  }
});

test('does not delete an existing repository after update failure and skips the rest of the batch', async () => {
  const temp = mkdtempSync(path.join(os.tmpdir(), 'gitlab-workspace-update-failure-'));
  try {
    const workspace = path.join(temp, 'workspace');
    mkdirSync(workspace);
    const { bare } = createBareRemote(temp);
    const repo = project('existing');
    const target = createExistingRepo(workspace, repo, bare);
    const next = project('not-run');
    const results = await cloneProjects(
      workspace,
      [repo, next],
      'https://gitlab.example.test',
      dummyToken,
      () => undefined,
      {
        updateRunner: async () => { throw new Error('private Git output'); },
        cloneRunner: async () => { throw new Error('must not run'); }
      }
    );
    assert.equal(results.failed, repo);
    assert.match(results.failureReason ?? '', /could not update/);
    assert.equal(results.skipped.length, 1);
    assert.equal(existsSync(target), true);
    assert.equal(readFileSync(path.join(target, 'README.md'), 'utf8').trim(), 'initial content');
  } finally {
    rmSync(temp, { recursive: true, force: true });
  }
});

test('fetches and fast-forwards only the current GitLab default branch', async () => {
  const temp = mkdtempSync(path.join(os.tmpdir(), 'gitlab-workspace-local-sync-'));
  const workspace = path.join(temp, 'workspace');
  mkdirSync(workspace);
  const { source, bare } = createBareRemote(temp, 'release');
  const repo = project('sync-demo', 'sync-demo', 'release');
  const target = createExistingRepo(workspace, repo, bare);
  const restoreRewrite = addUrlRewrite(repo.http_url_to_repo, bare);
  try {
    commitAndPush(source, 'release', 'latest.txt', 'latest content\n', 'remote update');
    const first = await syncLocalDefaultBranches(workspace, [repo], 'https://gitlab.example.test', dummyToken);
    assert.equal(first.found, 1);
    assert.deepEqual(first.updated, [repo]);
    assert.deepEqual(first.upToDate, []);
    assert.equal(git(['-C', target, 'branch', '--show-current']), 'release');
    assert.equal(readFileSync(path.join(target, 'latest.txt'), 'utf8').trim(), 'latest content');

    const second = await syncLocalDefaultBranches(workspace, [repo], 'https://gitlab.example.test', dummyToken);
    assert.deepEqual(second.updated, []);
    assert.deepEqual(second.upToDate, [repo]);
  } finally {
    restoreRewrite();
    rmSync(temp, { recursive: true, force: true });
  }
});

test('synchronizes same-named repositories using the complete group folder mapping', async () => {
  const temp = mkdtempSync(path.join(os.tmpdir(), 'gitlab-workspace-duplicate-sync-'));
  const workspace = path.join(temp, 'Group Workspace');
  mkdirSync(workspace);
  const first = { ...project('alpha', 'portal'), path_with_namespace: 'group/first/portal', http_url_to_repo: 'https://gitlab.example.test/group/first/portal.git', ssh_url_to_repo: 'git@gitlab.example.test:group/first/portal.git' };
  const second = { ...project('bravoo', 'portal'), path_with_namespace: 'group/second/portal', http_url_to_repo: 'https://gitlab.example.test/group/second/portal.git', ssh_url_to_repo: 'git@gitlab.example.test:group/second/portal.git' };
  const { bare } = createBareRemote(temp);
  const target = groupRepositoryPath(workspace, second, [first, second]);
  execFileSync('git', ['clone', '--quiet', bare, target]);
  git(['-C', target, 'remote', 'set-url', 'origin', second.http_url_to_repo]);
  const restoreRewrite = addUrlRewrite(second.http_url_to_repo, bare);
  try {
    const result = await syncLocalDefaultBranches(
      workspace, [second], 'https://gitlab.example.test', dummyToken, () => undefined,
      { groupProjects: [first, second] }
    );
    assert.equal(result.found, 1);
    assert.deepEqual(result.upToDate, [second]);
    assert.deepEqual(result.skipped, []);
    assert.equal(groupRepositoryPath(workspace, second, [first, second]), target);
  } finally {
    restoreRewrite();
    rmSync(temp, { recursive: true, force: true });
  }
});

test('syncs no repositories when the Group workspace contains no existing project folder', async () => {
  const temp = mkdtempSync(path.join(os.tmpdir(), 'gitlab-workspace-local-sync-empty-'));
  const workspace = path.join(temp, 'workspace');
  mkdirSync(workspace);
  let syncCalls = 0;
  try {
    const result = await syncLocalDefaultBranches(
      workspace, [project('not-downloaded')], 'https://gitlab.example.test', dummyToken,
      () => undefined, { syncRunner: async () => { syncCalls++; return { state: 'updated' }; } }
    );
    assert.equal(result.found, 0);
    assert.deepEqual(result.updated, []);
    assert.deepEqual(result.upToDate, []);
    assert.equal(syncCalls, 0);
  } finally {
    rmSync(temp, { recursive: true, force: true });
  }
});

test('sync validates the workspace without a second full repository discovery', async () => {
  const temp = realpathSync(mkdtempSync(path.join(os.tmpdir(), 'gitlab-workspace-sync-discovery-')));
  const physicalWorkspace = path.join(temp, 'workspace'); mkdirSync(physicalWorkspace);
  const workspace = process.platform === 'win32' ? path.join(temp, 'WORKSPACE') : physicalWorkspace;
  const repos = [{ ...project('first'), id: 101 }, { ...project('second'), id: 102 }];
  for (const repo of repos) {
    const target = path.join(workspace, repo.path);
    git(['init', '--quiet', target]);
    git(['-C', target, 'remote', 'add', 'origin', repo.http_url_to_repo]);
  }
  const lines: string[] = [], write = (line: string) => { lines.push(line); };
  const log = new OperationLog({ info: write, warn: write, error: write });
  const synced: number[] = [];
  try {
    const result = await log.run('projects', 'syncRepos', {}, () =>
      syncLocalDefaultBranches(workspace, repos, 'https://gitlab.example.test', dummyToken, undefined, {
        syncRunner: async plan => { synced.push(plan.project.id); return { state: 'up-to-date' }; }
      }));
    assert.deepEqual(synced, repos.map(repo => repo.id));
    assert.equal(result.found, 2);
    const starts = lines.flatMap(line => {
      const match = /^\[git\] (\S+) started (\{.*\})$/.exec(line);
      return match ? [{ ...JSON.parse(match[2]), action: match[1] } as OperationLogEntry] : [];
    });
    assert.equal(starts.filter(entry => entry.action === 'rev-parse' && typeof entry.repositoryPath === 'string' &&
      sameRealLocalPath(entry.repositoryPath, workspace)).length, 1,
      'only the required layout validation discovers the container and its repositories');
    assert.equal(starts.filter(entry => entry.network).length, 0);
  } finally {
    log.dispose();
    assert.equal(path.dirname(temp), realpathSync(os.tmpdir()));
    rmSync(temp, { recursive: true, force: true });
  }
});

test('sync rejects invalid workspace directories even with an empty project list', async () => {
  const temp = realpathSync(mkdtempSync(path.join(os.tmpdir(), 'gitlab-workspace-sync-root-')));
  try {
    const file = path.join(temp, 'plain-file'); writeFileSync(file, 'not a directory');
    for (const root of [file, path.join(temp, 'missing')]) {
      await assert.rejects(syncLocalDefaultBranches(root, [], 'https://gitlab.example.test', dummyToken),
        /Choose an existing local folder/);
    }
  } finally {
    assert.equal(path.dirname(temp), realpathSync(os.tmpdir()));
    rmSync(temp, { recursive: true, force: true });
  }
});

test('sync still rejects a changed origin after the reviewed layout was prepared', async () => {
  const temp = realpathSync(mkdtempSync(path.join(os.tmpdir(), 'gitlab-workspace-sync-layout-')));
  const repo = project('reviewed');
  const target = path.join(temp, repo.path);
  try {
    git(['init', '--quiet', target]); git(['-C', target, 'remote', 'add', 'origin', repo.http_url_to_repo]);
    const reviewed = await prepareOperationLayout(temp, [repo]);
    git(['-C', target, 'remote', 'set-url', 'origin', 'https://gitlab.example.test/group/other.git']);
    let syncCalls = 0;
    await assert.rejects(syncLocalDefaultBranches(temp, [repo], 'https://gitlab.example.test', dummyToken, undefined, {
      layout: reviewed.layout, syncRunner: async () => { syncCalls++; return { state: 'updated' }; }
    }));
    assert.equal(syncCalls, 0);
  } finally {
    assert.equal(path.dirname(temp), realpathSync(os.tmpdir()));
    rmSync(temp, { recursive: true, force: true });
  }
});

test('refreshes project metadata and skips a repository the remote reports as empty', async () => {
  const temp = mkdtempSync(path.join(os.tmpdir(), 'gitlab-workspace-sync-empty-remote-'));
  try {
    const workspace = path.join(temp, 'workspace');
    mkdirSync(workspace);
    const bare = path.join(temp, 'empty.git');
    execFileSync('git', ['init', '--quiet', '--bare', '--initial-branch=main', bare]);
    const repo = project('empty-remote');
    createExistingRepo(workspace, repo, bare);
    let syncCalls = 0;
    let reportedMessage = '';

    const result = await syncLocalDefaultBranches(
      workspace,
      [repo],
      'https://gitlab.example.test',
      dummyToken,
      (event) => { reportedMessage = event.message ?? reportedMessage; },
      {
        resolveProject: async (current) => ({ ...current, default_branch: null, empty_repo: true }),
        syncRunner: async () => { syncCalls++; return { state: 'updated' }; }
      }
    );

    assert.deepEqual(result.skipped.map(({ reason }) => reason), ['GitLab 遠端 Repo 尚無任何提交，請先初始化遠端預設分支。']);
    assert.equal(result.failed.length, 0);
    assert.equal(syncCalls, 0);
    assert.equal(reportedMessage, 'GitLab 遠端 Repo 尚無任何提交，請先初始化遠端預設分支。');
  } finally {
    rmSync(temp, { recursive: true, force: true });
  }
});

test('surfaces the fetch error when project metadata reports a missing default branch', async () => {
  const temp = mkdtempSync(path.join(os.tmpdir(), 'gitlab-workspace-sync-no-remote-branch-'));
  const workspace = path.join(temp, 'workspace');
  mkdirSync(workspace);
  const bare = path.join(temp, 'empty.git');
  execFileSync('git', ['init', '--quiet', '--bare', '--initial-branch=main', bare]);
  const repo = project('missing-remote-branch');
  createExistingRepo(workspace, repo, bare);
  const restoreRewrite = addUrlRewrite(repo.http_url_to_repo, bare);
  try {
    const result = await syncLocalDefaultBranches(
      workspace,
      [repo],
      'https://gitlab.example.test',
      dummyToken,
      () => undefined,
      { resolveProject: async (current) => ({ ...current, empty_repo: false }) }
    );
    assert.equal(result.failed.length, 1);
    assert.match(result.failed[0].reason, /git fetch, exit 128/);
    assert.match(result.failed[0].reason, /couldn't find remote ref refs\/heads\/main/);
    assert.doesNotMatch(result.failed[0].reason, /clone-unit-test-token-do-not-use|Authorization:/i);
  } finally {
    restoreRewrite();
    rmSync(temp, { recursive: true, force: true });
  }
});

test('fast-forwards the current unborn default branch after its first remote commit', async () => {
  const temp = mkdtempSync(path.join(os.tmpdir(), 'gitlab-workspace-sync-unborn-'));
  try {
    const workspace = path.join(temp, 'workspace');
    mkdirSync(workspace);
    const bare = path.join(temp, 'empty.git');
    execFileSync('git', ['init', '--quiet', '--bare', '--initial-branch=main', bare]);
    const repo = project('unborn-default');
    const target = createExistingRepo(workspace, repo, bare);
    const source = path.join(temp, 'source');
    execFileSync('git', ['init', '--quiet', '--initial-branch=main', source]);
    git(['-C', source, 'config', 'user.email', 'test@example.invalid']);
    git(['-C', source, 'config', 'user.name', 'Test User']);
    git(['-C', source, 'remote', 'add', 'origin', bare]);
    const restoreRewrite = addUrlRewrite(repo.http_url_to_repo, bare);
    try {
      writeFileSync(path.join(source, 'README.md'), 'first remote commit\n');
      git(['-C', source, 'add', 'README.md']);
      git(['-C', source, 'commit', '--quiet', '-m', 'initial remote commit']);
      git(['-C', source, 'push', '--quiet', 'origin', 'main']);

      const first = await syncLocalDefaultBranches(
        workspace, [repo], 'https://gitlab.example.test', dummyToken, () => undefined,
        { resolveProject: async (current) => ({ ...current, empty_repo: false }) }
      );
      assert.deepEqual(first.updated, [{ ...repo, empty_repo: false }]);
      assert.equal(git(['-C', target, 'branch', '--show-current']), 'main');
      assert.equal(readFileSync(path.join(target, 'README.md'), 'utf8').trim(), 'first remote commit');

      const second = await syncLocalDefaultBranches(
        workspace, [repo], 'https://gitlab.example.test', dummyToken, () => undefined,
        { resolveProject: async (current) => ({ ...current, empty_repo: false }) }
      );
      assert.deepEqual(second.upToDate, [{ ...repo, empty_repo: false }]);
    } finally {
      restoreRewrite();
    }
  } finally {
    rmSync(temp, { recursive: true, force: true });
  }
});

test('matches SSH pushes to the selected GitLab project identity', () => {
  const repo = project('ssh-demo');
  assert.equal(projectRemoteMatches(repo.ssh_url_to_repo!, repo), true);
  assert.equal(projectRemoteMatches('git@other.example.test:group/ssh-demo.git', repo), false);
  assert.equal(projectRemoteMatches('git@gitlab.example.test:group/other.git', repo), false);
});

test('skips a repository on a feature branch without fetching or switching branches', async () => {
  const temp = mkdtempSync(path.join(os.tmpdir(), 'gitlab-workspace-local-sync-feature-'));
  const workspace = path.join(temp, 'workspace');
  mkdirSync(workspace);
  const { source, bare } = createBareRemote(temp);
  const repo = project('feature-sync');
  const target = createExistingRepo(workspace, repo, bare);
  git(['-C', target, 'switch', '--quiet', '-c', 'feature/work']);
  const trackedBefore = git(['-C', target, 'rev-parse', 'refs/remotes/origin/main']);
  commitAndPush(source, 'main', 'remote.txt', 'remote update\n', 'remote update');
  const restoreRewrite = addUrlRewrite(repo.http_url_to_repo, bare);
  try {
    const result = await syncLocalDefaultBranches(workspace, [repo], 'https://gitlab.example.test', dummyToken);
    assert.equal(result.skipped.length, 1);
    assert.match(result.skipped[0].reason, /not currently on its GitLab default branch/);
    assert.equal(git(['-C', target, 'branch', '--show-current']), 'feature/work');
    assert.equal(git(['-C', target, 'rev-parse', 'refs/remotes/origin/main']), trackedBefore);
    assert.equal(existsSync(path.join(target, 'remote.txt')), false);
  } finally {
    restoreRewrite();
    rmSync(temp, { recursive: true, force: true });
  }
});

test('skips dirty and divergent local default branches while continuing the batch', async () => {
  const temp = mkdtempSync(path.join(os.tmpdir(), 'gitlab-workspace-local-sync-skip-'));
  const workspace = path.join(temp, 'workspace');
  mkdirSync(workspace);

  const dirtyRemote = createBareRemote(temp);
  const dirtyProject = project('sync-dirty');
  const dirtyTarget = createExistingRepo(workspace, dirtyProject, dirtyRemote.bare);
  writeFileSync(path.join(dirtyTarget, 'local.txt'), 'keep this change\n');

  const divergentRemote = createBareRemote(temp);
  const divergentProject = project('sync-diverged');
  const divergentTarget = createExistingRepo(workspace, divergentProject, divergentRemote.bare);
  writeFileSync(path.join(divergentTarget, 'local.txt'), 'local commit\n');
  git(['-C', divergentTarget, 'add', 'local.txt']);
  git(['-C', divergentTarget, 'commit', '--quiet', '-m', 'local commit']);
  commitAndPush(divergentRemote.source, 'main', 'remote.txt', 'remote commit\n', 'remote commit');

  const restoreDirtyRewrite = addUrlRewrite(dirtyProject.http_url_to_repo, dirtyRemote.bare);
  const restoreDivergentRewrite = addUrlRewrite(divergentProject.http_url_to_repo, divergentRemote.bare);
  try {
    const result = await syncLocalDefaultBranches(
      workspace,
      [dirtyProject, divergentProject],
      'https://gitlab.example.test',
      dummyToken
    );
    assert.equal(result.found, 2);
    assert.equal(result.skipped.length, 2);
    assert.match(result.skipped[0].reason, /local changes or untracked files/);
    assert.match(result.skipped[1].reason, /diverged/);
    assert.equal(readFileSync(path.join(dirtyTarget, 'local.txt'), 'utf8').trim(), 'keep this change');
    assert.equal(git(['-C', divergentTarget, 'branch', '--show-current']), 'main');
    assert.equal(existsSync(path.join(divergentTarget, 'remote.txt')), false);
  } finally {
    restoreDivergentRewrite();
    restoreDirtyRewrite();
    rmSync(temp, { recursive: true, force: true });
  }
});

test('stops before syncing an occupied destination, then ignores unrelated and missing folders and continues after a Git failure', async () => {
  const temp = mkdtempSync(path.join(os.tmpdir(), 'gitlab-workspace-local-sync-batch-'));
  try {
    const workspace = path.join(temp, 'workspace');
    mkdirSync(workspace);
    const { bare } = createBareRemote(temp);
    const wrongProject = project('wrong-origin');
    createExistingRepo(workspace, wrongProject, bare, 'https://gitlab.example.test/group/other.git');
    const ordinaryProject = { ...project('ordinary-folder'), id: 100 };
    mkdirSync(path.join(workspace, ordinaryProject.path));
    const failedProject = { ...project('sync-failure'), id: 101 };
    createExistingRepo(workspace, failedProject, bare);
    const goodProject = { ...project('sync-success'), id: 99 };
    createExistingRepo(workspace, goodProject, bare);
    const missingProject = { ...project('not-downloaded'), id: 102 };
    const missingExternalProject = {
      ...project('external-not-downloaded'), id: 103,
      http_url_to_repo: 'https://other.example.test/group/external-not-downloaded.git'
    };
    const calls: string[] = [];

    const occupied = path.join(workspace, `${wrongProject.path}--${wrongProject.id}`);
    mkdirSync(occupied);
    await assert.rejects(syncLocalDefaultBranches(workspace, [failedProject, wrongProject], 'https://gitlab.example.test', dummyToken,
      undefined, { syncRunner: async () => { calls.push('unexpected'); return { state: 'updated' }; } }), /占用/);
    assert.equal(calls.length, 0);
    rmSync(occupied, { recursive: true });
    const result = await syncLocalDefaultBranches(
      workspace,
      [wrongProject, ordinaryProject, failedProject, missingProject, missingExternalProject, goodProject],
      'https://gitlab.example.test',
      dummyToken,
      () => undefined,
      {
        syncRunner: async (plan) => {
          calls.push(plan.project.path);
          if (plan.project.id === failedProject.id) throw new Error('private Git output');
          return { state: 'updated' };
        }
      }
    );

    assert.equal(result.found, 2);
    assert.deepEqual(result.skipped, []);
    assert.deepEqual(result.failed.map(({ project: failed }) => failed), [failedProject]);
    assert.equal(result.failed[0].reason, 'Git could not synchronize this repository.');
    assert.deepEqual(result.updated, [goodProject]);
    assert.deepEqual(calls, [failedProject.path, goodProject.path]);
  } finally {
    rmSync(temp, { recursive: true, force: true });
  }
});

test('rejects unsafe local names, gives same-named projects stable ID folders, and rejects foreign clone URLs', () => {
  const temp = mkdtempSync(path.join(os.tmpdir(), 'gitlab-workspace-plan-'));
  try {
    assert.throws(() => planClones(temp, [project('unsafe', '../outside')], 'https://gitlab.example.test'), /無法安全建立 Repo 路徑/);
    const duplicatePlans = planClones(temp, [project('one', 'same'), project('twooo', 'same')], 'https://gitlab.example.test');
    assert.deepEqual(duplicatePlans.map((plan) => path.basename(plan.targetPath)), ['same--4', 'same--6']);
    const external = { ...project('external'), http_url_to_repo: 'https://other.example.test/group/external.git' };
    assert.throws(() => planClones(temp, [external], 'https://gitlab.example.test'), /outside the configured GitLab server/);
  } finally {
    rmSync(temp, { recursive: true, force: true });
  }
});

test('an opened repository updates itself and clones another project into its own child folder', async () => {
  const temp = mkdtempSync(path.join(os.tmpdir(), 'clone-root-repo-'));
  try {
    const own = { ...project('alpha'), id: 1001 }; const other = { ...project('beta'), id: 1002 };
    const root = path.join(temp, 'renamed-alpha'); mkdirSync(root);
    git(['init', '--quiet', root]); git(['-C', root, 'remote', 'add', 'origin', own.http_url_to_repo]);
    const actions: Array<{ action: string; target: string }> = [];
    const result = await cloneProjects(root, [own, other], 'https://gitlab.example.test', dummyToken, undefined, {
      groupProjects: [own, other],
      updateRunner: async plan => { actions.push({ action: 'update', target: plan.targetPath }); return { state: 'updated' }; },
      cloneRunner: async plan => { actions.push({ action: 'clone', target: plan.targetPath }); git(['init', '--quiet', plan.targetPath]); }
    });
    assert.deepEqual(actions, [{ action: 'update', target: root }, { action: 'clone', target: path.join(root, 'beta--1002') }]);
    assert.deepEqual(result.updated.map(p => p.id), [own.id]); assert.deepEqual(result.cloned.map(p => p.id), [other.id]);
    const synced: string[] = [];
    await syncLocalDefaultBranches(root, [own], 'https://gitlab.example.test', dummyToken, undefined, {
      syncRunner: async plan => { synced.push(plan.targetPath); return { state: 'updated' }; }
    });
    assert.deepEqual(synced, [root]); assert.equal(existsSync(path.join(root, 'alpha')), false);
  } finally { rmSync(temp, { recursive: true, force: true }); }
});
