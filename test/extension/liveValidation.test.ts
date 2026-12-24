import { prepareWebviewHtml } from '../../src/webviewSecurity';
import assert from 'node:assert/strict';
import { closeSync, existsSync, mkdirSync, openSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import * as vscode from 'vscode';
import { chromium, errors, type CDPSession, type Page } from 'playwright-core';
import { execFileSync } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { createRequire } from 'node:module';
import type { GitLabSession } from '../../src/connection/session';
import type { IssuePanelRequest } from '../../src/issues/protocol';
import type { NotificationSnapshot } from '../../src/notifications/notificationProtocol';
import type { WorkspaceRequest, WorkspaceSnapshot } from '../../src/workspace/workspaceProtocol';
import type { IssueGraphSnapshot } from '../../src/workspace/issueGraph';
import { observeGitLabApi, type ApiMetric } from './liveApiMetrics';

interface TestExtensionApi {
  session: GitLabSession;
  getWorkspaceForTesting(): { dispatchMessage(request: WorkspaceRequest): Promise<void> };
  getNotificationsForTesting(): NotificationSnapshot;
  setFetchForTesting(fetcher: typeof fetch): void;
  getGitRepositoryState(): Promise<{ repositories: Array<{ id: string; path: string; name: string; branches?: Array<{ name: string; kind: 'local' | 'remote' | 'tag'; current: boolean }> }>; available: boolean; message?: string }>;
  getGitRepositoryDetails?(repositoryId: string): Promise<{ branches: Array<{ name: string; kind: 'local' | 'remote' | 'tag'; current: boolean }> }>;
  getGitCommandCountForTesting(): number;
  getGitActivityForTesting(): { commands: number; auxiliaryCommands: number; nativeApiCalls: number; nativeStatusEvents: number };
  getWebviewMessageCountsForTesting(): { sent: number; received: number };
  setGitWarningPromptHandlerForTesting(handler: (message: string, options: vscode.MessageOptions, ...items: string[]) => Promise<string | undefined>): void;
  setGitActionTraceHandlerForTesting(handler: (event: { phase: 'start' | 'complete' | 'error'; repositoryId: string; action: string; error?: string }) => void): void;
}
interface TestWarningPrompt { message: string; modal: boolean; items: string[]; result?: string; }
interface TestGitActionTrace { phase: 'start' | 'complete' | 'error'; repositoryId: string; action: string; error?: string; }
type ExternalGitChangeCheck = (phase: string, mutate: () => void) => Promise<void>;

const enabled = process.env.GLW_LIVE_ENVIRONMENT === 'current';
const localGitGuiEnabled = process.env.GLW_LOCAL_GIT_GUI === '1';
const localGraphWorkerOnly = process.env.GLW_LOCAL_GRAPH_WORKER === '1';
const localGraphWorkerDisabled = process.env.GLW_LOCAL_GRAPH_WORKER === '0';

function liveFixtureProjectPaths(): string[] {
  const fixture = JSON.parse(readFileSync(process.env.GLW_LIVE_MANIFEST!, 'utf8')) as { resources: { projects: Array<{ path: string }> } };
  return fixture.resources.projects.map((project) => project.path);
}

function fixtureRepositoryPath(...parts: string[]): string {
  const resolved = path.resolve(...parts);
  return process.platform === 'win32' ? resolved.toLocaleLowerCase('en-US') : resolved;
}

function createLocal20Transport(baseUrl: string, manifest: { group: { id: number; fullPath: string }; resources: { projects: Array<{ id: number; name: string; path: string; path_with_namespace: string }> } }, expectedToken: string): typeof fetch {
  const origin = new URL(baseUrl).origin;
  const group = { id: manifest.group.id, name: manifest.group.fullPath.split('/').at(-1), full_path: manifest.group.fullPath,
    web_url: `${baseUrl}/groups/${manifest.group.fullPath}`, visibility: 'private' };
  const projects = manifest.resources.projects.map((item) => ({
    ...item, web_url: `${baseUrl}/${item.path_with_namespace}`, http_url_to_repo: `${baseUrl}/${item.path_with_namespace}.git`,
    ssh_url_to_repo: null, default_branch: 'main', empty_repo: false,
    namespace: { id: manifest.group.id, name: group.name, full_path: manifest.group.fullPath },
    permissions: { project_access: { access_level: 40 }, group_access: null }
  }));
  const json = (value: unknown, status = 200): Response => new Response(JSON.stringify(value), {
    status, headers: { 'content-type': 'application/json; charset=utf-8' }
  });
  return async (input, init) => {
    const url = new URL(typeof input === 'string' || input instanceof URL ? input.toString() : input.url);
    if (url.origin !== origin) throw new Error('The local20 transport blocked an external GitLab request.');
    const headers = new Headers(init?.headers ?? (input instanceof Request ? input.headers : undefined));
    if (headers.get('PRIVATE-TOKEN') !== expectedToken) return json({ message: 'Unauthorized' }, 401);
    const method = init?.method ?? (input instanceof Request ? input.method : 'GET');
    const route = url.pathname.replace(/^\/api\/(?:v\d+\/)?/, '');
    if (route === 'user' && method === 'GET') return json({ id: 8801, username: 'local20-fixture', name: 'Local 20 Repo Fixture' });
    if (route === 'metadata' && method === 'GET' || route === 'version' && method === 'GET') {
      return json({ version: process.env.GLW_LIVE_EXPECTED_GITLAB_VERSION, revision: 'local-fixture', enterprise: false });
    }
    if (route === 'graphql' && method === 'POST') {
      const body = typeof init?.body === 'string' ? init.body : '';
      const aliases = [...body.matchAll(/(type\d+):\s*__type\(name:\s*"([A-Za-z_][A-Za-z0-9_]*)"\)/g)].map((match) => match[1]);
      return json({ data: Object.fromEntries(aliases.map((alias) => [alias, null])) });
    }
    if (route === 'groups' && method === 'GET') return json([group]);
    if (route === `groups/${manifest.group.id}` && method === 'GET') return json(group);
    if (route.startsWith(`groups/${manifest.group.id}/projects`) && method === 'GET') return json(projects);
    if (route.startsWith(`groups/${manifest.group.id}/`) && method === 'GET') return json([]);
    if (method !== 'GET') throw new Error(`The local20 transport rejected unexpected write ${method} ${route}.`);
    return json([]);
  };
}

suite('Live GitLab Workspace Webview validation', function () {
  this.timeout(240_000);

  test('exercises the packaged Git GUI against an isolated local bare remote', async function () {
    if (!localGitGuiEnabled || localGraphWorkerOnly) this.skip();
    this.timeout(600_000);
    assert.equal(vscode.version, process.env.GLW_LOCAL_VSCODE_EXPECTED_VERSION, 'the packaged Git GUI is loaded in the verified installed VS Code Extension Host');
    const extension = vscode.extensions.getExtension('local-dev.gitlab-workspace');
    assert.ok(extension, 'the packaged project extension is loaded in the actual Extension Host');
    assert.equal(extension.packageJSON.version, process.env.GLW_LIVE_EXPECTED_VERSION, 'the actual packaged VSIX is loaded');
    const api = await extension.activate() as TestExtensionApi | undefined;
    assert.ok(api?.session, 'the packaged extension is active without a GitLab connection');
    const workspaceRoot = process.env.GLW_LIVE_WORKSPACE_ROOT!;
    const reportPath = process.env.GLW_LOCAL_GIT_GUI_REPORT!;
      const warningPrompts: TestWarningPrompt[] = [];
      const actionTrace: TestGitActionTrace[] = [];
      const nativeConfirmation = process.env.GLW_LOCAL_GIT_GUI_NATIVE_CONFIRM === '1';
      const promptRace: { beforeForcePush?: () => void } = {};
      if (!nativeConfirmation) {
        api.setGitWarningPromptHandlerForTesting(async (message, options, ...items) => {
          const result = items[0];
          warningPrompts.push({ message, modal: options.modal === true, items, ...(result ? { result } : {}) });
          if (items.includes('Force Push') && promptRace.beforeForcePush) {
            const changeRemote = promptRace.beforeForcePush;
            promptRace.beforeForcePush = undefined;
            changeRemote();
          }
          return result;
        });
      }
      api.setGitActionTraceHandlerForTesting((event) => actionTrace.push(event));
      const gitDiscoveryStarted = performance.now();
      let initialGitState = await api.getGitRepositoryState();
      let gitDiscoveryMs: number;
      let gitDetailsStaleRetries = 0;
      let remoteBranchNames: string[];
    const port = Number(process.env.GLW_LIVE_CDP_PORT);
    const runId = process.env.GLW_RUN_ID || `local-git-gui-${Date.now()}`;
    let browser: Awaited<ReturnType<typeof chromium.connectOverCDP>> | undefined;
    let workbenchPage: Page | undefined;
    let ui: WebviewCdp | undefined;
    const idleChecks: Array<Record<string, unknown>> = [];
    const externalChangeChecks: Array<Record<string, unknown>> = [];
    try {
      mkdirSync(path.join(path.dirname(reportPath), 'screenshots'), { recursive: true });
      browser = await chromium.connectOverCDP(`http://127.0.0.1:${port}`, { timeout: 25_000 });
      const context = browser.contexts()[0];
      assert.ok(context, 'the isolated VS Code Chromium context is available over CDP');
      const page = await waitForWorkbenchPage(context.pages());
      workbenchPage = page;
      await page.bringToFront();
      const focusDeadline = Date.now() + 5000;
      while (!vscode.window.state.focused && Date.now() < focusDeadline) await new Promise(resolve => setTimeout(resolve, 50));
      assert.equal(vscode.window.state.focused, true, 'the real VS Code window is focused so its native Git watcher may refresh');
      await vscode.commands.executeCommand('gitlabWorkspace.openGitMode');
      await page.locator('iframe.webview').waitFor({ state: 'attached', timeout: 20_000 });
      ui = await connectWorkspaceWebview(browser, port, path.join(path.dirname(reportPath), 'local-git-gui-cdp-targets.json'), path.join(path.dirname(reportPath), 'local-git-gui-webview-debug.json'));
      await ui.waitForVisible('.git-workbench', 20_000);
      while (!initialGitState.repositories.some((repository) => path.resolve(repository.path).toLocaleLowerCase('en-US') === path.resolve(workspaceRoot).toLocaleLowerCase('en-US')) && performance.now() - gitDiscoveryStarted < 30_000) {
        await new Promise((resolve) => setTimeout(resolve, 100));
        initialGitState = await api.getGitRepositoryState();
      }
      gitDiscoveryMs = Number((performance.now() - gitDiscoveryStarted).toFixed(2));
      const discoveredRepository = initialGitState.repositories.find((repository) => path.resolve(repository.path).toLocaleLowerCase('en-US') === path.resolve(workspaceRoot).toLocaleLowerCase('en-US'));
      assert.ok(discoveredRepository,
        `VS Code Git discovers the isolated demonstration Repo (${JSON.stringify(initialGitState)})`);
      await ui.waitUntil(`document.querySelector('button.git-repo-picker')?.title === ${JSON.stringify(discoveredRepository.path)}
        && document.querySelector('.git-repo-heading strong')?.textContent === 'service'
        && document.querySelector('.git-refresh')?.disabled === false && !document.querySelector('.git-status-message .spinner')`, 20_000,
      'The initial Git GUI open finishes before bootstrap branch details are read.');
      const detailsDeadline = Date.now() + 10_000;
      let discoveredDetails: { branches?: Array<{ name: string; kind: 'local' | 'remote' | 'tag'; current: boolean }> };
      for (;;) {
        try {
          initialGitState = await api.getGitRepositoryState();
          const currentRepository = initialGitState.repositories.find((repository) => path.resolve(repository.path).toLocaleLowerCase('en-US') === path.resolve(workspaceRoot).toLocaleLowerCase('en-US'));
          assert.ok(currentRepository, 'The isolated Repo remains registered during bootstrap detail discovery.');
          discoveredDetails = api.getGitRepositoryDetails ? await api.getGitRepositoryDetails(currentRepository.id) : currentRepository;
          break;
        } catch (error) {
          if (!(error instanceof Error) || error.message !== 'Repo 狀態已變更，請重新展開以讀取分支與 Stash。'
            || gitDetailsStaleRetries >= 5 || Date.now() >= detailsDeadline) throw error;
          gitDetailsStaleRetries++;
          await new Promise(resolve => setTimeout(resolve, 100));
        }
      }
      remoteBranchNames = discoveredDetails.branches?.filter((branch) => branch.kind === 'remote').map((branch) => branch.name) ?? [];
      assert.ok(remoteBranchNames.includes('origin/main'), `the branch list uses canonical remote names (${remoteBranchNames.join(', ')})`);
      assert.ok(!remoteBranchNames.some((name) => name.startsWith('origin/origin/')), `remote names are not prefixed twice (${remoteBranchNames.join(', ')})`);
      const nativeCommandCount = (): number => {
        const root = process.env.GLW_LOCAL_GIT_GUI_LOG_ROOT!;
        if (!existsSync(root)) return 0;
        return readdirSync(root, { recursive: true }).filter((name) => typeof name === 'string' && /vscode\.git[/\\]Git\.log$/i.test(name))
          .reduce((count, name) => count + (readFileSync(path.join(root, String(name)), 'utf8').match(/> git /g)?.length ?? 0), 0);
      };
      const checkIdle = async (phase: string): Promise<void> => {
        await new Promise((resolve) => setTimeout(resolve, 1250));
        if (phase === 'select-file') {
          const beforeClicks = api.getGitActivityForTesting();
          const repeated = await ui!.evaluate(`(() => { const button = document.querySelector('[aria-label="部分暫存預覽 service.ts"]'); if (!button) return false; for (let index = 0; index < 20; index++) button.click(); return true; })()`);
          assert.equal(repeated, true, 'the inline partial-staging preview is available for repeat clicks');
          await new Promise((resolve) => setTimeout(resolve, 500));
          const afterClicks = api.getGitActivityForTesting();
          assert.deepEqual([afterClicks.commands, afterClicks.auxiliaryCommands, afterClicks.nativeApiCalls],
            [beforeClicks.commands, beforeClicks.auxiliaryCommands, beforeClicks.nativeApiCalls], 'twenty inline clicks reuse the existing preview');
        }
        const before = api.getGitActivityForTesting();
        const nativeBefore = nativeCommandCount();
        const started = Date.now();
        await new Promise((resolve) => setTimeout(resolve, 60_000));
        const after = api.getGitActivityForTesting();
        const nativeAfter = nativeCommandCount();
        const delta = { commands: after.commands - before.commands, auxiliaryCommands: after.auxiliaryCommands - before.auxiliaryCommands, nativeApiCalls: after.nativeApiCalls - before.nativeApiCalls };
        idleChecks.push({ phase, idleMs: Date.now() - started, before, after, extensionDelta: delta,
          vscodeGitLog: { before: nativeBefore, after: nativeAfter, backgroundDelta: nativeAfter - nativeBefore } });
        console.info(`Git GUI idle ${phase}: ${JSON.stringify(delta)}; VS Code background commands: ${nativeAfter - nativeBefore}`);
        assert.deepEqual(delta, { commands: 0, auxiliaryCommands: 0, nativeApiCalls: 0 }, `${phase}: idle Git GUI must not launch additional extension Git commands or native API requests`);
      };
      const checkExternalChange: ExternalGitChangeCheck = async (phase, mutate) => {
        await ui!.waitUntil(`document.querySelector('.git-refresh')?.disabled === false && !document.querySelector('.git-status-message .spinner')`,
          15_000, `${phase}: the previous Git action must finish before the external fixture changes.`);
        const before = api.getGitActivityForTesting();
        const started = Date.now();
        mutate();
        await new Promise(resolve => setTimeout(resolve, 1250));
        const after = api.getGitActivityForTesting();
        const delta = { commands: after.commands - before.commands, auxiliaryCommands: after.auxiliaryCommands - before.auxiliaryCommands,
          nativeApiCalls: after.nativeApiCalls - before.nativeApiCalls };
        externalChangeChecks.push({ phase, idleMs: Date.now() - started, before, after, extensionDelta: delta });
        assert.deepEqual(delta, { commands: 0, auxiliaryCommands: 0, nativeApiCalls: 0 },
          `${phase}: external file/ref changes must wait for page entry or manual refresh before extension Git reads`);
      };
      const reopenGitWebview = async (phase: string): Promise<WebviewCdp> => {
        await ui?.close();
        await vscode.commands.executeCommand('gitlabWorkspace.openGitMode');
        ui = await connectWorkspaceWebview(browser!, port, path.join(path.dirname(reportPath), `local-git-gui-${phase}-targets.json`),
          path.join(path.dirname(reportPath), `local-git-gui-${phase}-debug.json`));
        await ui.waitForVisible('.git-workbench', 20_000);
        return ui;
      };
      const serviceFile = path.join(workspaceRoot, 'service.ts');
      const originalService = readFileSync(serviceFile);
      const changedService = Buffer.concat([originalService, Buffer.from('\n// Native worktree Diff fixture\n')]);
      let nativeDiffTab: vscode.Tab | undefined;
      try {
        writeFileSync(serviceFile, changedService);
        await refreshGitGui(ui);
        const change = '.git-change-name[title="service.ts"]';
        await ui.waitForVisible(change);
        await ui.click(change);
        nativeDiffTab = await waitForNativeGitDiff('service.ts');
        const comparison = nativeDiffTab.input as vscode.TabInputTextDiff;
        const indexedService = execFileSync('git', ['cat-file', 'blob', ':./service.ts'], { cwd: workspaceRoot, windowsHide: true });
        assert.deepEqual(Buffer.from(await vscode.workspace.fs.readFile(comparison.original)), indexedService);
        assert.deepEqual(Buffer.from(await vscode.workspace.fs.readFile(comparison.modified)), changedService);
      } finally {
        if (nativeDiffTab) await vscode.window.tabGroups.close(nativeDiffTab);
        writeFileSync(serviceFile, originalService);
      }
      ui = await reopenGitWebview('after-diff');
      await refreshGitGui(ui);
      const gitGui = await exerciseGitGui(ui, page, workspaceRoot, runId, warningPrompts, false, checkIdle, checkExternalChange,
        () => reopenGitWebview('after-merge-diff'));
      const compatibility: Record<string, unknown> = { nativeWorkingDiff: 'PASS' };
      const taggedHead = execFileSync('git', ['rev-parse', 'HEAD'], { cwd: workspaceRoot, encoding: 'utf8', windowsHide: true }).trim();
      const tagNames = ['validation/annotated', 'validation/lightweight'];
      execFileSync('git', ['tag', '-a', tagNames[0], '-m', 'Annotated graph tag'], { cwd: workspaceRoot, stdio: 'ignore', windowsHide: true });
      execFileSync('git', ['tag', tagNames[1]], { cwd: workspaceRoot, stdio: 'ignore', windowsHide: true });
      await refreshGitGui(ui);
      for (const tagName of tagNames) {
        await ui.waitUntil(`([...document.querySelectorAll('.git-commit-row')].some((row) => row.title?.endsWith('\\n' + ${JSON.stringify(taggedHead)}) && row.querySelector('.git-commit-refs')?.textContent?.includes(${JSON.stringify(tagName)})))`, 15_000, 'Tag labels attach to the tagged commit rather than the annotated tag object.');
        await ui.evaluate(`(() => { const button = [...document.querySelectorAll('.git-ref-name')].find((item) => item.textContent?.includes(${JSON.stringify(tagName)})); if (!button) throw new Error('Tag ref missing'); button.closest('details').open = true; button.click(); })()`);
        await ui.waitUntil(`document.querySelector('.git-commit-detail > code')?.textContent === ${JSON.stringify(taggedHead)}`, 10_000, 'Clicking either tag reads the tagged commit.');
      }
      compatibility.tags = 'PASS';
      const currentBranch = execFileSync('git', ['branch', '--show-current'], { cwd: workspaceRoot, encoding: 'utf8', windowsHide: true }).trim();
      await checkExternalChange('external-detached-head', () => {
        execFileSync('git', ['checkout', '--detach', 'HEAD'], { cwd: workspaceRoot, stdio: 'ignore', windowsHide: true });
      });
      await refreshGitGui(ui);
      await ui.waitUntil(`document.querySelector('button.git-branch-picker > .git-picker-label')?.textContent?.trim() === 'Detached HEAD ▾'`, 15_000, 'Detached HEAD is shown without inventing a local branch.');
      await ui.evaluate(`document.querySelector('.git-worktree-link')?.click()`);
      assert.ok(await ui.count('.git-wip-row .git-commit-graph path'), 'working changes connect to the detached HEAD commit');
      compatibility.detachedHead = 'PASS';
      execFileSync('git', ['checkout', currentBranch], { cwd: workspaceRoot, stdio: 'ignore', windowsHide: true });
      const emptyRepo = path.join(path.dirname(workspaceRoot), 'empty-repo');
      mkdirSync(emptyRepo, { recursive: true });
      execFileSync('git', ['init', '-b', 'main'], { cwd: emptyRepo, stdio: 'ignore', windowsHide: true });
      const nativeGitExtension = await vscode.extensions.getExtension('vscode.git')!.activate() as { getAPI(version: number): { openRepository(root: vscode.Uri): Promise<unknown> } };
      assert.ok(await nativeGitExtension.getAPI(1).openRepository(vscode.Uri.file(emptyRepo)));
      await nativeSelectGitRepository(ui, page, 'empty-repo');
      await ui.waitUntil(`document.querySelector('.git-repo-heading strong')?.textContent === 'empty-repo' && document.querySelector('.git-center .git-empty-list')?.textContent?.includes('尚無提交歷史')`, 15_000, 'An unborn Repo opens its empty graph.');
      assert.equal(await ui.count('.git-wip-row'), 1);
      assert.equal(await ui.evaluate(`document.querySelector('.git-commit-launch')?.disabled`), true);
      compatibility.emptyRepo = 'PASS';
      for (let index = 0; index < 4; index++) {
        await nativeSelectGitRepository(ui, page, 'service');
        await nativeSelectGitRepository(ui, page, 'empty-repo');
      }
      await nativeSelectGitRepository(ui, page, 'service');
      await ui.waitUntil(`document.querySelector('.git-repo-heading strong')?.textContent === 'service' && document.querySelector('button.git-branch-picker > .git-picker-label')?.textContent?.trim() === ${JSON.stringify(currentBranch + ' ▾')} && !document.querySelector('.git-progress') && !document.querySelector('.dashboard-error')`, 15_000, 'Rapid switching completes the latest open and renders its actual current branch without stale replies.');
      compatibility.rapidRepoSwitching = 'PASS';
      const worktreeRoot = path.join(path.dirname(workspaceRoot), 'validation-worktree');
      execFileSync('git', ['worktree', 'add', '-b', 'validation/worktree', worktreeRoot, 'HEAD'], { cwd: workspaceRoot, stdio: 'ignore', windowsHide: true });
      assert.ok(await nativeGitExtension.getAPI(1).openRepository(vscode.Uri.file(worktreeRoot)));
      await nativeSelectGitRepository(ui, page, 'validation-worktree');
      await ui.waitUntil(`document.querySelector('button.git-branch-picker > .git-picker-label')?.textContent?.trim() === 'validation/worktree ▾' && !!document.querySelector('.git-commit-row:not(.git-wip-row)')`, 15_000, 'The linked Worktree shows its own branch and shared commit history.');
      compatibility.worktree = 'PASS';
      const moduleSource = path.join(path.dirname(workspaceRoot), 'module-source');
      mkdirSync(moduleSource, { recursive: true });
      execFileSync('git', ['init', '-b', 'main'], { cwd: moduleSource, stdio: 'ignore', windowsHide: true });
      writeFileSync(path.join(moduleSource, 'README.md'), 'Isolated native submodule fixture', 'utf8');
      execFileSync('git', ['add', 'README.md'], { cwd: moduleSource, stdio: 'ignore', windowsHide: true });
      execFileSync('git', ['-c', 'user.name=Native Validation', '-c', 'user.email=native-validation@example.test', 'commit', '-m', 'Submodule fixture'], { cwd: moduleSource, stdio: 'ignore', windowsHide: true });
      execFileSync('git', ['-c', 'protocol.file.allow=always', 'submodule', 'add', moduleSource, 'validation-module'], { cwd: workspaceRoot, stdio: 'ignore', windowsHide: true });
      const submoduleRoot = path.join(workspaceRoot, 'validation-module');
      assert.ok(await nativeGitExtension.getAPI(1).openRepository(vscode.Uri.file(submoduleRoot)));
      await nativeSelectGitRepository(ui, page, 'validation-module');
      await ui.waitUntil(`document.querySelector('.git-repo-heading strong')?.textContent === 'validation-module' && document.querySelector('.git-commit-list')?.textContent?.includes('Submodule fixture')`, 15_000, 'The Submodule resolves its gitdir file and shows its own commit history.');
      compatibility.submodule = 'PASS';
      await nativeSelectGitRepository(ui, page, 'service');
      await ui.waitUntil(`document.querySelector('.git-repo-heading strong')?.textContent === 'service' && !document.querySelector('.git-progress')`, 15_000, 'The main Repo is selected before hiding the panel.');
      const lifecycleDraft = 'Hidden panel draft ' + runId;
      await ui.evaluate(`(() => { globalThis.__glwLifecycleProbe = true; const input = document.querySelector('.git-commit-composer textarea'); if (!input) throw new Error('Commit composer missing'); input.value = ${JSON.stringify(lifecycleDraft)}; input.dispatchEvent(new Event('input', { bubbles: true })); })()`);
      await vscode.commands.executeCommand('workbench.action.files.newUntitledFile');
      await ui.close();
      ui = undefined;
      await checkIdle('hidden');
      ui = await reopenGitWebview('restored');
      await ui.waitUntil(`document.querySelector('.git-commit-composer textarea')?.value === ${JSON.stringify(lifecycleDraft)}`, 15_000, 'The last commit draft survives native Webview destruction and restoration.');
      assert.equal(await ui.evaluate(`typeof globalThis.__glwLifecycleProbe`), 'undefined', 'VS Code recreated the Webview instead of retaining its DOM context');
      compatibility.hiddenRestoredDraft = 'PASS';
      const forceWithLease = (gitGui.advancedActions as { forceWithLease?: Record<string, unknown> } | undefined)?.forceWithLease;
      assert.ok(forceWithLease, 'The advanced Git GUI actions completed before testing a persistent uncertain write.');
      forceWithLease.unknownOutcome = await exerciseUncertainForcePush(ui, workspaceRoot, runId, promptRace, actionTrace);
      const screenshotPath = path.join(path.dirname(reportPath), 'screenshots', 'local-git-gui.png');
      try {
        await page.screenshot({ path: screenshotPath });
      } catch (error) {
        if (!(error instanceof errors.TimeoutError)) throw error;
        await page.bringToFront();
        await page.screenshot({ path: screenshotPath });
      }
      const status = gitGui.committed === true && gitGui.pushedWithUpstream === true ? 'PASS' : gitGui.commitUi && typeof gitGui.commitUi === 'object' && 'error' in gitGui.commitUi && Boolean(gitGui.commitUi.error) ? 'FAIL' : 'BLOCKED';
      writeFileSync(reportPath, `${JSON.stringify({
        schema: 'GitLabWorkspaceLocalGitGuiEvidence/v1', generatedAt: new Date().toISOString(),
        mode: 'local-only', vscodeVersion: vscode.version,
        testedArtifact: { vsix: process.env.GLW_LIVE_VSIX, sha256: process.env.GLW_LIVE_VSIX_SHA256 },
        repository: workspaceRoot, remoteKind: 'isolated-local-bare-repository', status, gitDiscoveryMs, gitDetailsStaleRetries, initialGitState, remoteBranchNames,
        interactiveConfirmationUI: status !== 'PASS' ? 'NOT_COMPLETE' :
          gitGui.commitConfirmation === 'not-required-staged-commit' && gitGui.pushConfirmation === 'workbench-dom' ? 'PASS: the staged Commit completed directly and the native Push confirmation was presented and clicked through the Workbench DOM.' :
          'BLOCKED: the Push decision used the Extension Host test adapter because the isolated VS Code modal was unavailable.',
        warningPrompts, actionTrace, idleChecks, externalChangeChecks, compatibility, gitGui
      }, null, 2)}\n`, 'utf8');
    } catch (error) {
      const message = error instanceof Error ? error.message : 'Local Git GUI validation failed.';
      const uiDiagnostics = await ui?.evaluate(`(() => {
        const geometry = selector => { const element = document.querySelector(selector); if (!element) return null;
          const rect = element.getBoundingClientRect(), style = getComputedStyle(element);
          return { x: rect.x, y: rect.y, width: rect.width, height: rect.height, display: style.display,
            visibility: style.visibility, inert: element.hasAttribute('inert'), hidden: element.hidden }; };
        return { width: innerWidth, height: innerHeight, devicePixelRatio,
          shell: document.querySelector('.git-shell')?.className, workbench: geometry('.git-workbench'),
          inspector: geometry('.git-inspector'), toggle: geometry('.git-right-toggle'), composer: geometry('.git-commit-composer'),
          textarea: geometry('.git-commit-composer textarea'), progress: document.querySelector('.git-status-message')?.textContent };
      })()`).catch(diagnosticError => ({ error: diagnosticError instanceof Error ? diagnosticError.message : String(diagnosticError) }));
      let failureScreenshot: string | undefined;
      if (workbenchPage) {
        const relativePath = 'screenshots/local-git-gui-failure.png';
        await workbenchPage.screenshot({ path: path.join(path.dirname(reportPath), relativePath) })
          .then(() => { failureScreenshot = relativePath; }, () => undefined);
      }
      writeFileSync(reportPath, `${JSON.stringify({
        schema: 'GitLabWorkspaceLocalGitGuiEvidence/v1', generatedAt: new Date().toISOString(),
        mode: 'local-only', vscodeVersion: vscode.version,
        testedArtifact: { vsix: process.env.GLW_LIVE_VSIX, sha256: process.env.GLW_LIVE_VSIX_SHA256 },
        status: 'FAIL', error: message, workspaceFolders: vscode.workspace.workspaceFolders?.map((folder) => folder.uri.fsPath),
        nativeGitRepositoryState: await api.getGitRepositoryState().catch((stateError: unknown) => ({
          repositories: [], available: false, message: stateError instanceof Error ? stateError.message : String(stateError)
        })),
        windowFocused: vscode.window.state.focused, nativeGitActivity: api.getGitActivityForTesting(),
        nativeWorkingChanges: (vscode.extensions.getExtension('vscode.git')?.exports as { getAPI(version: number): { repositories: Array<{ rootUri: vscode.Uri; state: { workingTreeChanges: Array<{ uri: vscode.Uri }> } }> } } | undefined)?.getAPI(1).repositories.map(repository => ({ path: repository.rootUri.fsPath, changes: repository.state.workingTreeChanges.map(change => change.uri.fsPath) })),
        actionTrace, idleChecks, externalChangeChecks, gitDetailsStaleRetries, uiDiagnostics, failureScreenshot
      }, null, 2)}\n`, 'utf8');
      throw error;
    } finally {
      await ui?.close();
      if (browser) await browser.close();
    }
  });

  test('runs the packaged 2000-node Canvas graph in a native Webview Blob Worker', async function () {
    if (localGraphWorkerDisabled || !localGitGuiEnabled && !localGraphWorkerOnly) this.skip();
    this.timeout(120_000);
    assert.equal(vscode.version, process.env.GLW_LOCAL_VSCODE_EXPECTED_VERSION);
    const extension = vscode.extensions.getExtension('local-dev.gitlab-workspace');
    assert.ok(extension, 'the packaged extension is installed in the native Extension Host');
    assert.equal(extension.packageJSON.version, process.env.GLW_LIVE_EXPECTED_VERSION);
    const reportPath = process.env.GLW_LOCAL_GRAPH_REPORT ?? process.env.GLW_LOCAL_GIT_GUI_REPORT!;
    const graphReportPath = localGraphWorkerOnly ? reportPath : path.join(path.dirname(reportPath), 'local-graph-worker-report.json');
    mkdirSync(path.dirname(graphReportPath), { recursive: true });
    let browser: Awaited<ReturnType<typeof chromium.connectOverCDP>> | undefined;
    const report = (result: Record<string, unknown>) => writeFileSync(graphReportPath, `${JSON.stringify({
      schema: 'GitLabWorkspaceNativeGraphWorkerEvidence/v1', generatedAt: new Date().toISOString(),
      mode: 'local-only', vscodeVersion: vscode.version,
      testedArtifact: { vsix: process.env.GLW_LIVE_VSIX, sha256: process.env.GLW_LIVE_VSIX_SHA256 },
      ...result
    }, null, 2)}\n`, 'utf8');
    try {
      const port = Number(process.env.GLW_LIVE_CDP_PORT);
      browser = await chromium.connectOverCDP(`http://127.0.0.1:${port}`, { timeout: 25_000 });
      const page = await waitForWorkbenchPage(browser.contexts()[0].pages());
      await page.bringToFront();
      const graphWorker = await exercisePackagedGraphWorker(extension.extensionUri, browser, port, path.dirname(graphReportPath));
      report({ status: 'PASS', graphWorker });
    } catch (error) {
      report({ status: 'FAIL', error: error instanceof Error ? error.message : String(error) });
      throw error;
    } finally {
      await browser?.close();
    }
  });

  test('authenticates in SecretStorage and renders the real GitLab Workspace Webview through CDP', async function () {
  if (!enabled) this.skip();
  assert.equal(vscode.version, process.env.GLW_LIVE_VSCODE_VERSION ?? '1.140.0', 'the real Extension Host uses the pinned local VS Code version');
  const environment = process.env.GLW_LIVE_ENVIRONMENT!;
  const expectedGitLabVersion = process.env.GLW_LIVE_EXPECTED_GITLAB_VERSION;
  assert.ok(expectedGitLabVersion, 'the live validation runner supplies the pinned GitLab version');
  assert.match(expectedGitLabVersion, /^\d+\.\d+\.\d+$/, 'the live target is an exact major.minor.patch version');
  assert.equal(expectedGitLabVersion.trim(), expectedGitLabVersion, 'the exact target version contains no surrounding whitespace');
  const baseUrl = process.env.GLW_LIVE_BASE_URL!;
  const groupPath = process.env.GLW_LIVE_GROUP_PATH!;
  const workspaceRoot = process.env.GLW_LIVE_WORKSPACE_ROOT!;
  const reportPath = process.env.GLW_LIVE_REPORT!;
  const fixture = process.env.GLW_LIVE_FIXTURE ?? 'demo';
  const runId = process.env.GLW_LIVE_RUN_ID ?? 'demo';
  assert.ok(fixture === 'demo' || fixture === 'load' || fixture === 'acceptance' || fixture === 'local20', 'the selected fixture is recognized');
  const acceptanceFixture = fixture === 'acceptance' ? loadLiveAcceptance(runId) : undefined;
  const localFixture = fixture === 'local20';
  if (localFixture) {
    assert.equal(process.env.GLW_LIVE_LOCAL_FIXTURE, '1', 'local20 is explicitly isolated from the real GitLab transport');
    assert.match(process.env.GLW_LIVE_TOKEN ?? '', /^local20-synthetic-/, 'local20 uses only a synthetic in-process credential');
  }
  const acceptance: Record<string, 'PASS'> = {};
  const expectedRepoCount = acceptanceFixture ? 1 : fixture === 'load' || localFixture ? 20 : 3;
  const benchmarkRun = process.env.GLW_LIVE_BENCHMARK === '1';
  const baselineBenchmark = process.env.GLW_LIVE_BENCHMARK_BASELINE === '1';
  const heapDiagnostic = process.env.GLW_LIVE_HEAP_DIAGNOSTIC === '1';
  if (heapDiagnostic) this.timeout(480_000);
  let token = process.env.GLW_LIVE_TOKEN!;
  assert.ok(token && new URL(baseUrl).hostname === '127.0.0.1');

  const extension = vscode.extensions.getExtension('local-dev.gitlab-workspace');
  assert.ok(extension, 'the project extension is loaded in the actual Extension Host');
  assert.equal(extension.packageJSON.version, process.env.GLW_LIVE_EXPECTED_VERSION, 'the actual packaged VSIX is loaded');
  const api = await extension.activate() as TestExtensionApi | undefined;
  assert.ok(api?.session, 'test mode exposes only the live GitLab session handle');

  const originalFetch = globalThis.fetch;
  let gitLabOffline = false;
  const local20Transport = localFixture
    ? createLocal20Transport(baseUrl, JSON.parse(readFileSync(process.env.GLW_LIVE_MANIFEST!, 'utf8')) as {
      group: { id: number; fullPath: string };
      resources: { projects: Array<{ id: number; name: string; path: string; path_with_namespace: string }> };
    }, token)
    : undefined;
  const { fetch: recordFetch, metrics, requestCount } = observeGitLabApi(baseUrl, async (input, init) => {
    if (gitLabOffline) throw new TypeError('The isolated GitLab transport is offline.');
    if (local20Transport) return local20Transport(input, init);
    return originalFetch(input, init);
  });
  api.setFetchForTesting(recordFetch);

  let browser;
  let ui: WebviewCdp | undefined;
  const memorySamples: Array<{
    stage: 'interactive' | 'warm-navigation' | 'graph-rendered'; operation?: number;
    extensionHostRssBytes: number; extensionHostHeapUsedBytes: number; rendererHeapUsedBytes: number; rendererHeapTotalBytes: number;
  }> = [];
  try {
    await assert.rejects(api.session.connect(baseUrl, 'invalid-live-validation-token'), (error: unknown) => {
      assert.ok(error instanceof Error);
      assert.doesNotMatch(error.message, /invalid-live-validation-token|private-token|authorization/i);
      return true;
    });
    assert.equal(api.session.baseUrl, undefined, 'a rejected token is not persisted in the extension SecretStorage');
    const connected = await api.session.connect(baseUrl, token);
    await api.session.ensureInstanceChecked();
    process.env.GLW_LIVE_TOKEN = '';
    assert.ok(connected.id > 0, 'GitLab validated the token against the requested localhost server');
    assert.equal(api.session.metadata?.version, expectedGitLabVersion, `the live server is the exact ${environment} target version`);
    assert.equal(api.session.metadata?.enterprise, false, 'the live target identifies itself as GitLab CE');
    const initialSchema = metrics.filter((item) => item.path === 'graphql' && item.method === 'POST');
    const initialSchemaRequests = initialSchema.length;
    if (!initialSchemaRequests) {
      assert.fail(`the real Schema detection reached the GitLab GraphQL endpoint (requests: ${JSON.stringify(metrics.map(({ path, method, status }) => ({ path, method, status })))})`);
    }
    const firstCapabilitySnapshot = (api.session as unknown as { state: { get<T>(key: string): T } }).state.get<{ scope: string }>('gitlabWorkspace.issueCapabilities.v1');
    const expectedCapabilityScope = JSON.stringify([baseUrl, connected.id, api.session.metadata?.version ?? null, api.session.metadata?.revision ?? null, api.session.metadata?.enterprise ?? null]);
    if (!baselineBenchmark && firstCapabilitySnapshot?.scope !== expectedCapabilityScope) {
      assert.equal(firstCapabilitySnapshot?.scope, expectedCapabilityScope, `GitLab's live capability probe was cached under its instance and account scope (${JSON.stringify({ metadata: api.session.metadata, currentUserId: (api.session as unknown as { state: { get<T>(key: string): T } }).state.get('gitlabWorkspace.currentUserId'), cachedScope: firstCapabilitySnapshot?.scope, capabilities: api.session.issueCapabilities, diagnostics: api.session.capabilityDiagnostics, graphql: metrics.filter((item) => item.path === 'graphql').map(({ status, elapsedMs }) => ({ status, elapsedMs })) })})`);
    }

    await api.session.connect(baseUrl, token);
    await api.session.ensureInstanceChecked();
    token = '';
    const reconnectSchemaRequests = metrics.filter((item) => item.path === 'graphql' && item.method === 'POST').length;
    if (!baselineBenchmark && reconnectSchemaRequests !== initialSchemaRequests) {
      const cachedCapabilities = (api.session as unknown as { state: { get<T>(key: string): T } }).state.get('gitlabWorkspace.issueCapabilities.v1');
      assert.equal(reconnectSchemaRequests, initialSchemaRequests,
        `same-account reconnect reuses the persistent, version-scoped capability cache (${JSON.stringify({ metadata: api.session.metadata, capabilities: api.session.issueCapabilities, diagnostics: api.session.capabilityDiagnostics, cachedCapabilities, graphql: metrics.filter((item) => item.path === 'graphql') })})`);
    }
    const groups = await api.session.cachedRead('live-validation-groups', (client) => client.listGroups(), { force: true });
    const group = groups.find((candidate) => candidate.full_path === groupPath);
    assert.ok(group, `the isolated ${environment} demo subgroup is visible to the connected user`);
    if (acceptanceFixture) {
      assert.equal(group.id, acceptanceFixture.group.id);
      assert.equal(connected.id, acceptanceFixture.userId);
    }
    await vscode.commands.executeCommand('gitlabWorkspace.selectGroup', group);
    await vscode.commands.executeCommand('gitlabWorkspace.openCloneMode');

    const cdpPort = Number(process.env.GLW_LIVE_CDP_PORT);
    browser = await chromium.connectOverCDP(`http://127.0.0.1:${cdpPort}`, { timeout: 25_000 });
    const context = browser.contexts()[0];
    assert.ok(context, 'the isolated VS Code Chromium context is available over CDP');
    const page = await waitForWorkbenchPage(context.pages());
    await page.locator('iframe.webview').waitFor({ state: 'attached', timeout: 20_000 });
    const evidenceStem = benchmarkRun ? path.basename(reportPath, '.json') : environment;
    ui = await connectWorkspaceWebview(browser, cdpPort, path.join(path.dirname(reportPath), `${evidenceStem}-cdp-targets.json`), path.join(path.dirname(reportPath), `${evidenceStem}-webview-cdp-debug.json`), originalFetch);
    const screenshotDir = path.join(path.dirname(reportPath), 'screenshots');
    const screenshots: string[] = [];
    mkdirSync(screenshotDir, { recursive: true });
    const captureScreenshot = async (name: string): Promise<void> => {
      if (process.env.GLW_LIVE_ROUND !== '1') return;
      const location = path.join(screenshotDir, `${evidenceStem}-${name}.png`);
      await page.screenshot({ path: location });
      screenshots.push(path.relative(path.dirname(reportPath), location));
    };
    await captureScreenshot('clone');
    await ui.waitForVisible('.clone-list-column', 20_000);
    const visibleRepoCount = await ui.text('.clone-list-column .count');
    assert.match(visibleRepoCount ?? '', new RegExp(`^${expectedRepoCount} 個 Repo$`));
    const cloneText = await ui.text('body');
    if (acceptanceFixture) {
      assert.ok(cloneText?.includes(acceptanceFixture.project.path), 'the fixture Repo is visible in the real Webview');
      const beforeSearch = requestCount();
      const searchCases = [[acceptanceFixture.project.path, 1], [`missing-${runId}`, 0], ['', 1]] as const;
      const offlineSearchResults: Array<{ text: string; elapsedMs: number }> = [];
      gitLabOffline = true;
      try {
        for (const [term, expectedCount] of searchCases) {
          const result = await ui.measureLocalFilter('input[aria-label="搜尋 Repo"]', term, '.clone-list-column .count');
          assert.equal(result.text, `${expectedCount} 個 Repo`, 'the real Webview filters the loaded Repo list offline');
          offlineSearchResults.push(result);
        }
      } finally { gitLabOffline = false; }
      const offlineSearchRequests = requestCount() - beforeSearch;
      assert.equal(offlineSearchRequests, 0, 'offline Repo search starts zero GitLab requests');
      const extensionEntry = path.resolve(extension.extensionPath, extension.packageJSON.main);
      const extensionRequire = createRequire(extensionEntry);
      const extensionModule = Object.values(require.cache).find(module => module && path.relative(extensionEntry, module.filename) === '');
      const { window } = (extensionModule ? extensionModule.require('vscode') : extensionRequire('vscode')) as typeof vscode;
      const verification = await exerciseGitLabAcceptance(api, acceptanceFixture, ui, window, runId, metrics, acceptance);
      writeFileSync(reportPath, JSON.stringify({
        schema: 'GitLabWorkspaceLiveExtensionEvidence/v1', status: 'PASS', environment, version: api.session.metadata?.version,
        vscodeVersion: vscode.version, selectedGroup: groupPath, runId, acceptance, verification, api: metrics,
        offlineRepoSearch: { status: 'PASS', transport: 'rejected during local search', requestsStarted: offlineSearchRequests, samples: offlineSearchResults },
        testedArtifact: { vsix: process.env.GLW_LIVE_VSIX, sha256: process.env.GLW_LIVE_VSIX_SHA256 }
      }, null, 2) + '\n', 'utf8');
      return;
    }
    const repoPaths = liveFixtureProjectPaths();
    const repoSamples = [...new Set([repoPaths[0], repoPaths[Math.floor(repoPaths.length / 2)], repoPaths.at(-1)])].filter((item): item is string => !!item);
    for (const projectPath of repoSamples) assert.ok(cloneText?.includes(projectPath), `the GUI lists the isolated ${projectPath} Repo`);
    const coldInteractiveReadyMs = Date.now() - Number(process.env.GLW_LIVE_COLD_STARTED_AT);
    const captureMemory = async (stage: typeof memorySamples[number]['stage'], operation?: number): Promise<void> => {
      const host = process.memoryUsage();
      const renderer = await ui!.memoryUsage();
      memorySamples.push({
        stage, operation, extensionHostRssBytes: host.rss, extensionHostHeapUsedBytes: host.heapUsed,
        rendererHeapUsedBytes: renderer.usedBytes, rendererHeapTotalBytes: renderer.totalBytes
      });
    };
    await captureMemory('interactive');

    await ui.waitForProperty('.settings-trigger', 'disabled', false, 30_000);
    await ui.click('.settings-trigger');
    await page.locator('.quick-input-widget .quick-input-list-entry').getByText('工具與環境', { exact: true }).click({ timeout: 20_000 });
    await ui.waitForVisible('.tool-drawer', 20_000);
    await ui.click('.instance-capabilities button');
    await ui.waitForProperty('.instance-capabilities button', 'disabled', true, 10_000);
    await ui.waitForProperty('.instance-capabilities button', 'disabled', false, 30_000);
    const refreshedSchemaRequests = metrics.filter((item) => item.path === 'graphql' && item.method === 'POST').length;
    assert.ok(refreshedSchemaRequests > reconnectSchemaRequests, 'the settings panel manual-detection action reaches GraphQL again');
    const refreshedSchema = metrics.filter((item) => item.path === 'graphql' && item.method === 'POST').slice(initialSchemaRequests);
    await ui.click('.drawer-heading button');

    const localSearchMs: number[] = [];
    let localSearchApiRequests = 0;
    if (fixture === 'load' || localFixture) {
      const selectedPath = repoPaths.at(-1);
      assert.ok(selectedPath, 'the load manifest contains the selected test Repo');
      const apiRequestsBeforeSearch = requestCount();
      for (let index = 0; index < 30; index++) {
        const expectedCount = index % 2 === 0 ? 1 : 0;
        const term = expectedCount ? selectedPath : `${runId}-missing-${index}`;
        const sample = await ui.measureLocalFilter('input[aria-label="搜尋 Repo"]', term, '.clone-list-column .count');
        assert.match(sample.text, new RegExp(`^${expectedCount} 個 Repo$`), 'Repo search updates local results without a GitLab read');
        localSearchMs.push(sample.elapsedMs);
      }
      localSearchApiRequests = requestCount() - apiRequestsBeforeSearch;
      if (localFixture || !benchmarkRun) assert.equal(localSearchApiRequests, 0, 'local Repo filtering makes no GitLab requests');
      await ui.measureLocalFilter('input[aria-label="搜尋 Repo"]', '', '.clone-list-column .count');
    }

    const latencyMs: number[] = [];
    const navigationBreakdown: Array<{ index: number; mode: string; commandMs: number; visibleWaitMs: number; gitCommands: number | null; webviewMessages: { sent: number; received: number } | null }> = [];
    const navigationApiRequestStart = requestCount();
    const modes = [
      { command: 'gitlabWorkspace.openCloneMode', mode: 'clone', selector: '.clone-list-column' },
      { command: 'gitlabWorkspace.openGitMode', mode: 'git', selector: '.git-workbench' }
    ];
    const measuredApi = api as Partial<Pick<TestExtensionApi, 'getGitCommandCountForTesting' | 'getWebviewMessageCountsForTesting'>>;
    const gitWarmupStarted = performance.now();
    await vscode.commands.executeCommand('gitlabWorkspace.openGitMode');
    await ui.waitForVisible('.git-workbench', 120_000);
    const gitInventoryDeadline = performance.now() + 120_000;
    const fixtureRepos = repoPaths.map((repoPath) => fixtureRepositoryPath(workspaceRoot, path.posix.basename(repoPath)));
    const discoveredFixtureRepos = async () => {
      const { repositories } = await api.getGitRepositoryState();
      if (fixture !== 'load' && !localFixture) return repositories.length >= expectedRepoCount + 1;
      const discovered = new Set(repositories.map((repo) => fixtureRepositoryPath(repo.path)));
      return fixtureRepos.every((repo) => discovered.has(repo));
    };
    while (!await discoveredFixtureRepos()) {
      assert.ok(performance.now() < gitInventoryDeadline, `Native Git discovers all ${expectedRepoCount} fixture Repos before warm navigation.`);
      await new Promise(resolve => setTimeout(resolve, 100));
    }
    await ui.waitUntil(`!!document.querySelector('button.git-repo-picker') && document.querySelector('.git-refresh')?.disabled === false`,
      20_000, 'The native Repo picker is available after repository discovery.');
    let lastGitCommandCount = measuredApi.getGitCommandCountForTesting?.() ?? null;
    let quietGitMs = 0;
    const quietGitStarted = performance.now();
    while (lastGitCommandCount !== null && quietGitMs < 3_000 && performance.now() - quietGitStarted < 45_000) {
      await new Promise((resolve) => setTimeout(resolve, 250));
      const nextGitCommandCount = measuredApi.getGitCommandCountForTesting?.() ?? null;
      if (nextGitCommandCount === lastGitCommandCount) quietGitMs += 250;
      else { lastGitCommandCount = nextGitCommandCount; quietGitMs = 0; }
    }
    const gitWarmupMs = Number((performance.now() - gitWarmupStarted).toFixed(2));
    for (let index = 0; index < 30; index++) {
      const target = modes[index % modes.length];
      const gitCommandsBefore = measuredApi.getGitCommandCountForTesting?.() ?? null;
      const messagesBefore = measuredApi.getWebviewMessageCountsForTesting?.() ?? null;
      const commandStarted = performance.now();
      await vscode.commands.executeCommand(target.command);
      const commandMs = performance.now() - commandStarted;
      const visibleStarted = performance.now();
      await ui.waitForVisible(target.selector, 10_000);
      const visibleWaitMs = performance.now() - visibleStarted;
      latencyMs.push(commandMs + visibleWaitMs);
      const gitCommandsAfter = measuredApi.getGitCommandCountForTesting?.() ?? null;
      const messagesAfter = measuredApi.getWebviewMessageCountsForTesting?.() ?? null;
      navigationBreakdown.push({
        index, mode: target.mode, commandMs, visibleWaitMs,
        gitCommands: gitCommandsBefore === null || gitCommandsAfter === null ? null : gitCommandsAfter - gitCommandsBefore,
        webviewMessages: messagesBefore === null || messagesAfter === null ? null : {
          sent: messagesAfter.sent - messagesBefore.sent, received: messagesAfter.received - messagesBefore.received
        }
      });
      await captureMemory('warm-navigation', index + 1);
    }
    const navigationApiRequests = requestCount() - navigationApiRequestStart;
    let renderedGraphNodes = 0;
    let narrowLayout: { viewport: number; content: number } | undefined;
    let graphHeap: Awaited<ReturnType<typeof diagnoseLoadGraphHeap>> | undefined;
    if (fixture === 'load') {
      await vscode.commands.executeCommand('gitlabWorkspace.openDeveloperMode');
      await ui.waitForVisible('.developer-view-switch', 20_000);
      const issueSection = "Array.from(document.querySelectorAll('.section-status')).find(section => section.textContent.trim().startsWith('指派 Issue'))";
      const loadAll = `Array.from((${issueSection})?.querySelectorAll('button') ?? []).find(button => button.textContent.trim() === '完整載入／繼續')`;
      const fullyLoaded = `(${issueSection})?.textContent.includes('200 筆')`;
      await ui.waitUntil(`Boolean(${loadAll}) || ${fullyLoaded}`, 30_000, 'The assigned Issues can load the full fixture.');
      await ui.evaluate(`(${loadAll})?.click()`);
      await ui.waitUntil(fullyLoaded, 120_000, 'The complete assigned Issue list contains 200 fixture Issues.');
      if (heapDiagnostic) {
        graphHeap = await diagnoseLoadGraphHeap(ui, reportPath);
        renderedGraphNodes = graphHeap.renderedGraphNodes;
      } else {
        renderedGraphNodes = await openLoadGraph(ui);
        await captureMemory('graph-rendered');
        await vscode.commands.executeCommand('workbench.action.closeSidebar');
        await vscode.commands.executeCommand('workbench.action.closeAuxiliaryBar');
        await page.setViewportSize({ width: 430, height: 900 });
        await captureScreenshot('narrow');
        narrowLayout = await ui.evaluate<{ viewport: number; content: number }>(`({ viewport: document.documentElement.clientWidth, content: document.querySelector('.app-shell')?.scrollWidth ?? 0 })`);
        if (!baselineBenchmark) assert.ok(narrowLayout.content <= narrowLayout.viewport + 1, `the load view fits a narrow 430 px window (${JSON.stringify(narrowLayout)})`);
      }
    }
    const bytes = await ui.htmlBytes();
    const gitGui = process.env.GLW_LIVE_GIT_GUI === '1' ? await exerciseGitGui(ui, page, workspaceRoot, runId) : undefined;
    const gitCommandCount = typeof measuredApi.getGitCommandCountForTesting === 'function' ? measuredApi.getGitCommandCountForTesting() : null;
    const webviewMessageCounts = typeof measuredApi.getWebviewMessageCountsForTesting === 'function' ? measuredApi.getWebviewMessageCountsForTesting() : null;
    if (gitGui) await captureScreenshot('git-gui');

    const report = {
      schema: 'GitLabWorkspaceLiveExtensionEvidence/v1', generatedAt: new Date().toISOString(),
      environment, baseUrl, expectedGitLabVersion, version: api.session.metadata?.version, revision: api.session.metadata?.revision ?? null,
      transport: localFixture ? 'synthetic-local-only' : 'gitlab-http',
      vscodeVersion: vscode.version, currentUserId: connected.id, selectedGroup: group.full_path,
      testedArtifact: { vsix: process.env.GLW_LIVE_VSIX, sha256: process.env.GLW_LIVE_VSIX_SHA256, version: extension.packageJSON.version },
      projects: groupPath, visibleRepoCount,
      schemaBytes: {
        initial: initialSchema.reduce((sum, request) => sum + (request.bytes ?? 0), 0),
        afterManualDetection: refreshedSchema.reduce((sum, request) => sum + (request.bytes ?? 0), 0),
        initialUnknownResponses: initialSchema.filter((request) => request.bytes === null).length,
        afterManualDetectionUnknownResponses: refreshedSchema.filter((request) => request.bytes === null).length
      },
      schemaGraphQlRequests: metrics.filter((item) => item.path === 'graphql' && item.method === 'POST').length,
      fixture: { kind: fixture, runId, expectedRepoCount, renderedGraphNodes },
      narrowLayout,
      status: 'PASS', coldInteractiveReadyMs,
      api: metrics, webview: { targetId: ui.targetId, viewport: await page.evaluate(() => ({ width: innerWidth, height: innerHeight })), frameBytes: bytes },
      operationCounts: {
        available: gitCommandCount !== null && webviewMessageCounts !== null,
        gitCommands: gitCommandCount,
        webviewMessages: webviewMessageCounts
      },
      warmNavigationMs: { samples: latencyMs, median: percentile(latencyMs, 0.5), p95: percentile(latencyMs, 0.95) },
      warmNavigationBreakdown: navigationBreakdown,
      gitWarmupMs, gitWarmupQuietMs: quietGitMs,
      navigationApiRequests,
      localRepoSearchMs: { samples: localSearchMs, median: percentile(localSearchMs, 0.5), p95: percentile(localSearchMs, 0.95) },
      localSearchApiRequests, gitGui,
      memory: {
        samples: memorySamples,
        extensionHostPeakRssBytes: Math.max(0, ...memorySamples.map((sample) => sample.extensionHostRssBytes)),
        extensionHostPeakHeapUsedBytes: Math.max(0, ...memorySamples.map((sample) => sample.extensionHostHeapUsedBytes)),
        rendererPeakHeapUsedBytes: Math.max(0, ...memorySamples.map((sample) => sample.rendererHeapUsedBytes)),
        rendererPeakHeapTotalBytes: Math.max(0, ...memorySamples.map((sample) => sample.rendererHeapTotalBytes))
      },
      graphHeap, screenshots
    };
    writeFileSync(reportPath, `${JSON.stringify(report, null, 2)}\n`, 'utf8');
  } catch (error) {
    let message = error instanceof Error ? error.message : 'Live GitLab Workspace validation failed.';
    const secrets = [token, process.env.GLW_LIVE_TOKEN, 'invalid-live-validation-token']
      .filter((secret): secret is string => Boolean(secret));
    for (const secret of secrets) {
      message = message.split(secret).join('[redacted]');
    }
    const status = /timed out|fetch failed|ECONNREFUSED|network error/i.test(message) ? 'BLOCKED' : 'FAIL';
    writeFileSync(reportPath, `${JSON.stringify({
      schema: 'GitLabWorkspaceLiveExtensionEvidence/v1', generatedAt: new Date().toISOString(),
      environment, baseUrl, expectedGitLabVersion,
      vscodeVersion: vscode.version, testedArtifact: { vsix: process.env.GLW_LIVE_VSIX, sha256: process.env.GLW_LIVE_VSIX_SHA256 },
      status, error: message, ...(acceptanceFixture ? { acceptance, api: metrics } : {})
    }, null, 2)}\n`, 'utf8');
    throw error;
  } finally {
    process.env.GLW_LIVE_TOKEN = '';
    await ui?.close();
    if (browser) await browser.close();
  }
  });
});


interface LiveAcceptanceManifest {
  userId: number;
  checkoutRoot: string;
  group: { id: number; fullPath: string };
  project: {
    id: number; path: string; baseBranch: string; targetBranch: string; sourceBranch: string; baseSha: string; headSha: string;
    mergeRequestIid: number; acceptanceIssueIid?: number;
  };
}

function loadLiveAcceptance(runId: string): LiveAcceptanceManifest {
  const repository = path.resolve(__dirname, '../../..');
  const loader = require('../../../scripts/live-acceptance-fixture.cjs') as {
    readAcceptanceManifest(root: string, id: string, options: { file?: string }): LiveAcceptanceManifest;
  };
  return loader.readAcceptanceManifest(repository, runId, { file: process.env.GLW_LIVE_MANIFEST });
}

function recordLiveAcceptanceIssue(runId: string, issue: { iid: number; project_id: number; title: string; author?: { id: number } }): void {
  const repository = path.resolve(__dirname, '../../..');
  const loader = require('../../../scripts/live-acceptance-fixture.cjs') as {
    recordAcceptanceIssue(root: string, id: string, issue: { iid: number; project_id: number; title: string; author?: { id: number } },
      options: { file: string }): LiveAcceptanceManifest;
  };
  loader.recordAcceptanceIssue(repository, runId, issue, { file: process.env.GLW_LIVE_MANIFEST! });
}

async function exerciseGitLabAcceptance(api: TestExtensionApi, manifest: LiveAcceptanceManifest, ui: WebviewCdp, window: typeof vscode.window,
  runId: string, metrics: ApiMetric[], passed: Record<string, 'PASS'>) {
  const client = await api.session.getClient();
  const { project } = manifest;
  const serverProject = await client.getProject(project.id);
  assert.equal(serverProject.path_with_namespace, project.path);
  const sandboxAccess = serverProject.permissions?.group_access?.access_level ?? serverProject.permissions?.project_access?.access_level;
  assert.ok(Number.isSafeInteger(sandboxAccess) && sandboxAccess! >= 30 && sandboxAccess! <= 40,
    'the fixture uses Developer or Maintainer access without Owner permissions');
  assert.equal(serverProject.default_branch, project.baseBranch, 'the dedicated project default branch is the acceptance target');
  passed['account-and-group'] = 'PASS';

  // VS Code suppresses modal prompts in Extension Test mode. Match the real request before supplying the fixture's decision.
  const confirmed: string[] = [];
  const confirm = async (method: 'showInformationMessage' | 'showWarningMessage', label: string,
    targets: string[], request: () => PromiseLike<unknown>) => {
    const original = window[method];
    const start = confirmed.length;
    const notificationRevision = api.getNotificationsForTesting().revision;
    let prompts = 0;
    assert.ok(Reflect.set(window, method, (...args: unknown[]) => {
      prompts++;
      const [message, options, ...items] = args;
      if (typeof message !== 'string' || (options as vscode.MessageOptions | undefined)?.modal !== true ||
          items.length !== 1 || items[0] !== label || !targets.every(target => message.includes(target))) {
        return Reflect.apply(original, window, args);
      }
      confirmed.push(label);
      return Promise.resolve(confirmed.length === start + 1 ? label : undefined);
    }), 'the fixture confirmation adapter can observe the packaged extension');
    try { await request(); }
    finally { Reflect.set(window, method, original); }
    if (confirmed.length !== start + 1) {
      const notices = api.getNotificationsForTesting().items.filter(item => item.contentRevision > notificationRevision && item.level !== 'info');
      const reason = notices.flatMap(item => item.messages).join(' · ');
      assert.fail(`The Host did not request exactly one ${label} confirmation for this fixture (${prompts} observed)${reason ? `: ${reason}` : ''}.`);
    }
  };
  await confirm('showInformationMessage', '開始', [project.path], () => vscode.commands.executeCommand('gitlabWorkspace.cloneAllRepositories'));
  const cloneRoot = path.join(manifest.checkoutRoot, serverProject.path + '--' + project.id);
  const git = (...args: string[]) => execFileSync('git', args, { cwd: cloneRoot, encoding: 'utf8', windowsHide: true }).trim();
  assert.ok(git('remote', 'get-url', 'origin') === serverProject.http_url_to_repo, 'the clone uses the fixture HTTP remote');
  assert.equal(git('rev-parse', 'HEAD'), project.baseSha);
  // The fixture must not depend on the user's filesystem monitor daemon to verify its clean worktree.
  git('config', '--local', 'core.fsmonitor', 'false');

  const host = api.getWorkspaceForTesting();
  const issueAction = (request: IssuePanelRequest) => host.dispatchMessage({ type: 'issueRequest', request });
  const title = 'Acceptance Issue ' + runId;
  const existingIssueIids = new Set((await client.searchProjectIssues(project.id, title))
    .filter(result => result.title === title && result.project_id === project.id).map(result => result.iid));
  await host.dispatchMessage({ type: 'createIssue', projectId: project.id });
  await ui.waitUntil(`Array.from(document.querySelectorAll('#issue-panel select')).some(select => select.value === ${JSON.stringify(String(project.id))} && select.selectedOptions[0]?.textContent === ${JSON.stringify(project.path)})`,
    30_000, 'the Issue form has loaded the selected fixture project');
  await issueAction({ type: 'create', projectId: project.id, input: { title, assigneeId: manifest.userId } });
  const createdIssues = (await client.searchProjectIssues(project.id, title)).filter(result =>
    result.title === title && result.project_id === project.id && result.author?.id === manifest.userId && !existingIssueIids.has(result.iid));
  assert.equal(createdIssues.length, 1, 'the run created one new Issue even when another Issue has the same title');
  const issue = createdIssues[0]!;
  recordLiveAcceptanceIssue(runId, issue);
  manifest.project.acceptanceIssueIid = issue.iid;
  await ui.waitUntil(`document.querySelector('#issue-panel h1')?.textContent === ${JSON.stringify(`#${issue.iid} ${title}`)}`,
    30_000, 'the Webview has opened the created Issue');
  const loadPermissions = () => issueAction({ type: 'loadSection', sections: ['permissions'] });
  const invokeIssue = async (action: 'close' | 'reopen' | 'note' | 'spend', payload?: Record<string, unknown>) => {
    await loadPermissions();
    await issueAction({ type: 'invoke', issueId: issue.id, action, payload });
  };
  await loadPermissions();
  const description = 'Updated acceptance description';
  await issueAction({ type: 'update', issueId: issue.id, expectedUpdatedAt: issue.updated_at, input: { description } });
  await invokeIssue('close');
  const closed = await client.getIssue(project.id, issue.iid);
  assert.equal(closed.state, 'closed');
  assert.equal(closed.description, description);
  await invokeIssue('reopen');
  assert.equal((await client.getIssue(project.id, issue.iid)).state, 'opened');

  const discussion = 'Acceptance discussion ' + runId;
  await invokeIssue('note', { body: discussion });
  assert.ok((await client.listIssueDiscussions(project.id, issue.iid)).some(thread =>
    thread.notes.some(item => item.body === discussion)));
  await invokeIssue('spend', { duration: '5m' });
  assert.equal((await client.getIssue(project.id, issue.iid)).time_stats?.total_time_spent, 300);
  passed['issue-discussion-and-time'] = 'PASS';
  await loadPermissions();
  await confirm('showWarningMessage', 'Delete Issue', [`#${issue.iid}?`],
    () => issueAction({ type: 'invoke', issueId: issue.id, action: 'delete' }));
  await assert.rejects(client.getIssue(project.id, issue.iid), { status: 404 });
  passed['issue-lifecycle'] = 'PASS';

  const iid = project.mergeRequestIid;
  const mr = await client.getMergeRequest(project.id, iid);
  const { base_sha, start_sha, head_sha } = mr.diff_refs ?? {};
  assert.ok(base_sha && start_sha && head_sha, 'GitLab prepared the acceptance MR diff refs');
  const refs = { base_sha, start_sha, head_sha };
  assert.equal(refs.head_sha, project.headSha);
  assert.equal(mr.source_branch, project.sourceBranch);
  const version = await client.findMergeRequestDiffVersion(project.id, iid, refs);
  assert.ok(version, 'the MR has a fixed diff version for the recorded refs');
  const beforeDiff = metrics.length;
  const reviewFile = `validation/review-${runId}.md`;
  await vscode.commands.executeCommand('gitlabWorkspace.openReviewerMode');
  await host.dispatchMessage({ type: 'selectMergeRequest', projectId: project.id, iid });
  await host.dispatchMessage({ type: 'loadMergeRequestSection', section: 'diffs', projectId: project.id, iid });
  await ui.waitUntil(`Array.from(document.querySelectorAll('.mr-native-diff')).some(button => button.textContent.includes(${JSON.stringify(reviewFile)}))`,
    30_000, 'the Webview shows the committed file in the fixed diff');
  assert.ok(metrics.slice(beforeDiff).some(metric => metric.method === 'GET' &&
    metric.path === 'projects/' + project.id + '/merge_requests/' + iid + '/versions/' + version && metric.status === 200),
  'the Host read the fixed review version');
  const diff = await client.getMergeRequestDiffVersion(project.id, iid, version, refs);
  assert.deepEqual(diff.diffRefs, refs);
  assert.equal(diff.truncated, false);
  assert.ok(diff.diffs.some(file => file.new_path === reviewFile && file.new_file === true && file.diff.includes('Fixture ' + runId)));
  const reportTab = "Array.from(document.querySelectorAll('button')).find(button => button.textContent.trim() === '留言與核准')";
  await ui.waitUntil('Boolean(' + reportTab + ')', 15_000, 'the Webview shows the MR report tab');
  await ui.evaluate('(' + reportTab + ').click()');
  await ui.waitUntil("Array.from(document.querySelectorAll('button')).some(button => button.textContent.trim() === '核准' && button.disabled)",
    15_000, 'the CE approval action is disabled');
  await assert.rejects(host.dispatchMessage({ type: 'approveMergeRequest', projectId: project.id, iid, sha: project.headSha }), /Community Edition/);
  const review = 'Acceptance MR note ' + runId;
  await host.dispatchMessage({ type: 'postMergeRequestNote', projectId: project.id, iid, body: review });
  assert.ok((await client.listMergeRequestDiscussions(project.id, iid)).some(thread =>
    thread.notes.some(item => item.body.startsWith(review + '\n\n<!-- gitlab-workspace:mr-write:'))));
  await confirm('showWarningMessage', '合併 MR', [project.sourceBranch, project.headSha],
    () => host.dispatchMessage({ type: 'mergeMergeRequest', projectId: project.id, iid, sha: project.headSha }));
  assert.equal((await client.getMergeRequest(project.id, iid)).state, 'merged');
  assert.equal(metrics.filter(metric => metric.method === 'POST' && metric.path.endsWith('/approve')).length, 0);
  passed['merge-request'] = 'PASS';

  const main = await client.getRepositoryBranch(project.id, project.targetBranch);
  assert.notEqual(main.commit.id, project.baseSha);
  const notificationRevision = api.getNotificationsForTesting().revision;
  await confirm('showWarningMessage', '更新預設分支', [manifest.group.fullPath],
    () => vscode.commands.executeCommand('gitlabWorkspace.syncLocalDefaultBranches'));
  const syncedHead = git('rev-parse', 'HEAD');
  if (syncedHead !== main.commit.id) {
    await ui.evaluate("document.querySelector('.repository-operation-trigger[aria-expanded=false]')?.click()").catch(() => undefined);
    const detail = await ui.text('.operation-message').catch(() => undefined);
    const notices = api.getNotificationsForTesting().items.filter(item => item.contentRevision > notificationRevision).flatMap(item => item.messages);
    assert.equal(syncedHead, main.commit.id, `The local default branch did not reach GitLab main (origin/main=${git('rev-parse', 'refs/remotes/origin/main')}, ` +
      `branch=${git('branch', '--show-current')}, status=${git('status', '--porcelain=v1') || 'clean'}). ${detail ?? notices.join(' · ')}`);
  }
  passed['http-clone-and-sync'] = 'PASS';
  return { projectId: project.id, issueIid: issue.iid, mergeRequestIid: iid, initialSha: project.baseSha, syncedSha: main.commit.id,
    diffVersion: version, confirmations: { mode: 'extension-host-test-adapter', labels: confirmed } };
}

async function waitForWorkbenchPage(pages: Page[]): Promise<Page> {
  for (let attempt = 0; attempt < 40; attempt++) {
    const page = pages.find((candidate) => /workbench\.html|vscode-file:/.test(candidate.url()));
    if (page) return page;
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
  throw new Error(`No VS Code workbench page was found over CDP (${pages.map((page) => page.url()).join(', ') || 'no pages'}).`);
}

async function exercisePackagedGraphWorker(
  extensionUri: vscode.Uri,
  browser: Awaited<ReturnType<typeof chromium.connectOverCDP>>,
  port: number,
  evidenceDirectory: string
): Promise<Record<string, unknown>> {
  const assetRoot = vscode.Uri.joinPath(extensionUri, 'resources', 'issue-webview');
  const panel = vscode.window.createWebviewPanel('gitlabWorkspace.nativeGraphWorkerProbe', 'Native Graph Worker Probe', vscode.ViewColumn.Active, {
    enableScripts: true, localResourceRoots: [assetRoot]
  });
  const scope = `native-worker-probe-${Date.now()}`;
  const currentUser = { id: 7, username: 'worker-probe', name: 'Worker Probe' };
  const project = { id: 1, name: 'Worker Probe', path: 'project', path_with_namespace: 'probe/project',
    web_url: 'https://probe.invalid/probe/project', http_url_to_repo: 'https://probe.invalid/probe/project.git' };
  const issues = Array.from({ length: 2000 }, (_, index) => ({ id: index + 1, iid: index + 1, project_id: 1,
    title: `Native Worker issue ${index + 1}`, state: 'opened', web_url: `${project.web_url}/-/issues/${index + 1}`, assignees: [currentUser], labels: [] }));
  const graph: IssueGraphSnapshot = {
    connectedScope: scope, status: 'ready', roots: issues.map(issue => `project:1:issue:${issue.iid}`),
    nodes: issues.map(issue => ({ id: `project:1:issue:${issue.iid}`, sourceIds: [`rest:${issue.id}`], kind: 'issue',
      namespacePath: project.path_with_namespace, projectId: 1, projectPath: project.path_with_namespace, iid: String(issue.iid),
      title: issue.title, state: 'opened', webUrl: issue.web_url, labels: [], assignees: [currentUser], boardIds: [], assignedToMe: true, isRoot: true })),
    edges: issues.slice(1).map((issue, index) => ({ id: `native-edge-${index}`, source: `project:1:issue:${issue.iid - 1}`, target: `project:1:issue:${issue.iid}`, type: 'relates_to' })),
    boardIssueIds: {}, boardStatus: {}, errors: [], updatedAt: Date.now()
  };
  const group = { id: 1, name: 'Worker Probe', full_path: 'probe', web_url: 'https://probe.invalid/probe' };
  const snapshot: WorkspaceSnapshot = {
    connected: true, baseUrl: 'https://probe.invalid', currentUser, group, groups: [group], projects: [project],
    connectedScope: scope, instanceUserScope: scope, operationScope: scope, activeMode: 'developer',
    groupMilestones: [], groupIssueBoards: [],
    localRepositories: {}, projectLocalRepositories: {}, issues, mergeRequests: [], projectMembers: [], timers: [],
    workflowKit: { status: 'missing' }, workflowKitInstallTarget: { manual: false, state: { status: 'missing' } }, workflowKitSource: 'github',
    sections: { projects: { status: 'ready' }, issues: { status: 'ready' }, graph: { status: 'ready' }, boards: { status: 'ready' }, milestones: { status: 'ready' } },
    issueGraph: graph, issueGraphVersion: 1
  };
  const requests: string[] = [];
  let readyCount = 0, graphVersion = 1;
  // This panel owns its messages: mock data never enters WorkspacePanel or an API adapter.
  const listener = panel.webview.onDidReceiveMessage((message: { type?: string }) => {
    if (typeof message?.type !== 'string') return;
    requests.push(message.type);
    if (message.type === 'ready') {
      void panel.webview.postMessage({ type: 'snapshot', snapshot }).then(() => { readyCount++; });
    } else if (message.type === 'loadIssueGraph') {
      void panel.webview.postMessage({ type: 'issueGraphChanged', connectedScope: scope, version: ++graphVersion, graph });
    }
  });
  let ui: WebviewCdp | undefined;
  let lifecycleCdp: CDPSession | undefined;
  type IframeTarget = { targetId: string; type: string; url: string; attached?: boolean };
  const targetEvents: Array<{ method: string; params: Record<string, unknown>; observedAt: string }> = [];
  let originalTargetId: string | undefined, hideStarted = false;
  let targetDestroyedEvent: (typeof targetEvents)[number] | undefined;
  const recordTargetEvent = (method: string, params: Record<string, unknown>): void => {
    const event = { method, params, observedAt: new Date().toISOString() };
    targetEvents.push(event);
    if (targetEvents.length > 256) targetEvents.shift();
    if (hideStarted && method === 'Target.targetDestroyed' && params.targetId === originalTargetId) targetDestroyedEvent = event;
  };
  try {
    const nonce = randomBytes(16).toString('base64');
    const instrumentation = `(() => {
      const probe = window.__glwNativeGraphWorkerProbe = { created: 0, terminated: 0, live: 0, starts: 0,
        pauses: 0, resumes: 0, responses: 0, positions: 0, finitePositions: false, canvasFrames: 0, urls: [], errors: [], nodes: 0,
        contextId: String(Date.now()) + '-' + Math.random().toString(36).slice(2) };
      const NativeWorker = window.Worker;
      window.Worker = class extends NativeWorker {
        constructor(url, options) {
          super(url, options); this.__probeTerminated = false;
          probe.created++; probe.live++; probe.urls.push(String(url));
          this.addEventListener('message', event => { const positions = event.data?.positions;
            if (positions) { probe.responses++; probe.positions = positions.length; probe.finitePositions = [...positions].every(Number.isFinite); } });
          this.addEventListener('error', event => probe.errors.push(event.message || 'Worker error'));
        }
        postMessage(message, ...rest) {
          if (message?.type === 'start') { probe.starts++; probe.nodes = message.nodes?.length; }
          if (message?.type === 'activity') { if (message.active) probe.resumes++; else probe.pauses++; }
          return super.postMessage(message, ...rest);
        }
        terminate() { if (!this.__probeTerminated) { this.__probeTerminated = true; probe.terminated++; probe.live--; } return super.terminate(); }
      };
      const clearRect = CanvasRenderingContext2D.prototype.clearRect;
      CanvasRenderingContext2D.prototype.clearRect = function (...args) { if (this.canvas.classList.contains('issue-graph-canvas')) probe.canvasFrames++; return clearRect.apply(this, args); };
      window.addEventListener('securitypolicyviolation', event => probe.errors.push('CSP: ' + event.violatedDirective + ' ' + event.blockedURI));
    })();`;
    let html = prepareWebviewHtml(readFileSync(vscode.Uri.joinPath(assetRoot, 'dashboard.html').fsPath, 'utf8'), panel.webview, assetRoot, 'dashboard', nonce);
    html = html.replace('</head>', `<meta name="glw-native-graph-worker-probe" content="owned"><script nonce="${nonce}">${instrumentation}</script></head>`);
    panel.webview.html = html;
    const readyDeadline = Date.now() + 20_000;
    while (readyCount === 0 && Date.now() < readyDeadline) await new Promise(resolve => setTimeout(resolve, 50));
    assert.ok(readyCount > 0, 'the packaged production dashboard requests and receives its owned mock snapshot');
    ui = await connectWorkspaceWebview(browser, port, path.join(evidenceDirectory, 'native-graph-worker-targets.json'),
      path.join(evidenceDirectory, 'native-graph-worker-debug.json'), fetch,
      `Boolean(document.querySelector('meta[name="glw-native-graph-worker-probe"]') && document.querySelector('.app-shell'))`);
    await ui.waitForVisible('.developer-view-switch', 10_000);
    await ui.click('.developer-view-switch button', 1);
    await ui.waitForVisible('canvas.issue-graph-canvas', 10_000);
    const probe = 'document.defaultView.__glwNativeGraphWorkerProbe';
    await ui.waitUntil(`${probe}.nodes === 2000 && ${probe}.live === 1 && ${probe}.responses > 0 && ${probe}.positions === 4000 && ${probe}.finitePositions && ${probe}.canvasFrames > 0`, 20_000,
      'The real production Canvas must receive finite positions for all 2000 nodes from its native Worker.');
    const startup = await ui.evaluate<Record<string, unknown>>(`JSON.parse(JSON.stringify(${probe}))`);
    originalTargetId = ui.targetId;
    startup.webviewTargetId = originalTargetId;
    assert.deepEqual(startup.errors, [], 'the real Worker starts without a CSP or Worker error');
    assert.ok((startup.urls as string[]).every(url => url.startsWith('blob:')), 'the packaged Worker uses VS Code-supported Blob URLs');
    const startupUrls = new Set(startup.urls as string[]);
    lifecycleCdp = await browser.newBrowserCDPSession();
    lifecycleCdp.on('Target.targetCreated', params => recordTargetEvent('Target.targetCreated', params));
    lifecycleCdp.on('Target.targetInfoChanged', params => recordTargetEvent('Target.targetInfoChanged', params));
    lifecycleCdp.on('Target.targetDestroyed', params => recordTargetEvent('Target.targetDestroyed', params));
    await lifecycleCdp.send('Target.setDiscoverTargets', { discover: true });
    const getTargets = async (): Promise<IframeTarget[]> => {
      const targets = await lifecycleCdp!.send('Target.getTargets') as { targetInfos: IframeTarget[] };
      return targets.targetInfos;
    };
    // Detach the guest debugger before hiding, then independently prove that the exact
    // app iframe still exists. A debugger disconnect alone is never cleanup evidence.
    await ui.close();
    ui = undefined;
    const beforeHideTarget = (await getTargets()).find(target => target.targetId === originalTargetId);
    assert.ok(beforeHideTarget && beforeHideTarget.type === 'iframe' && beforeHideTarget.url.startsWith('vscode-webview://'),
      'The exact production Webview iframe remains alive after its guest debugger detaches.');
    const readyBeforeHide = readyCount;
    hideStarted = true;
    await vscode.commands.executeCommand('workbench.action.files.newUntitledFile');
    let remainingOriginalTarget = (await getTargets()).find(target => target.targetId === originalTargetId);
    const destructionDeadline = Date.now() + 10_000;
    while (remainingOriginalTarget && !targetDestroyedEvent && Date.now() < destructionDeadline) {
      await new Promise(resolve => setTimeout(resolve, 50));
      remainingOriginalTarget = (await getTargets()).find(target => target.targetId === originalTargetId);
    }
    assert.equal(panel.visible, false, 'VS Code reports the owned panel hidden');
    assert.ok(targetDestroyedEvent || !remainingOriginalTarget,
      'Native hide must destroy the original Webview iframe target, independently of debugger attachment.');
    const hidden = { destroyed: true, strategy: 'browser-iframe-target-lifecycle', originalTarget: beforeHideTarget,
      guestDebuggerDetachedBeforeHide: true, originalTargetAbsent: !remainingOriginalTarget, targetDestroyedEvent: targetDestroyedEvent ?? null };
    panel.reveal(vscode.ViewColumn.Active);
    const restoredReadyDeadline = Date.now() + 20_000;
    while (readyCount <= readyBeforeHide && Date.now() < restoredReadyDeadline) await new Promise(resolve => setTimeout(resolve, 50));
    assert.ok(readyCount > readyBeforeHide, 'the recreated production Dashboard requests and receives a fresh full mock snapshot');
    ui = await connectWorkspaceWebview(browser, port, path.join(evidenceDirectory, 'native-graph-worker-restored-targets.json'),
      path.join(evidenceDirectory, 'native-graph-worker-restored-debug.json'), fetch,
      `Boolean(document.querySelector('meta[name="glw-native-graph-worker-probe"]') && document.querySelector('.app-shell'))`);
    await ui.waitForVisible('.developer-view-switch', 10_000);
    await ui.click('.developer-view-switch button', 1);
    await ui.waitForVisible('canvas.issue-graph-canvas', 10_000);
    await ui.waitUntil(`${probe}.nodes === 2000 && ${probe}.live === 1 && ${probe}.responses > 0 && ${probe}.positions === 4000 && ${probe}.finitePositions && ${probe}.canvasFrames > 0`, 20_000,
      'The recreated Canvas receives all 2000 finite node positions from a new native Blob Worker.');
    const restored = await ui.evaluate<Record<string, unknown>>(`JSON.parse(JSON.stringify(${probe}))`);
    restored.webviewTargetId = ui.targetId;
    assert.notEqual(ui.targetId, originalTargetId, 'VS Code creates a new iframe target after destroying the original Webview');
    assert.notEqual(restored.contextId, startup.contextId, 'VS Code recreates the Webview JavaScript context instead of retaining it');
    assert.deepEqual(restored.errors, [], 'the recreated Worker starts without CSP or Worker errors');
    assert.ok((restored.urls as string[]).every(url => url.startsWith('blob:') && !startupUrls.has(url)), 'the recreated context owns new production Blob Workers');
    assert.equal(panel.visible, true, 'VS Code reports the owned panel visible again');
    await ui.click('.developer-view-switch button', 0);
    await ui.waitUntil(`!document.querySelector('canvas.issue-graph-canvas') && ${probe}.live === 0 && ${probe}.terminated === ${probe}.created`, 10_000,
      'Leaving the production graph unmounts Canvas and terminates every native Worker.');
    const cleanup = await ui.evaluate<Record<string, unknown>>(`JSON.parse(JSON.stringify(${probe}))`);
    assert.deepEqual(cleanup.errors, [], 'native destruction, restoration and unmount cleanup complete without Worker errors');
    return { status: 'PASS', nodes: 2000, canvas: true, startup,
      hidden, restored, cleanup, readyCount, targetEvents, requests, apiDispatch: false };
  } catch (error) {
    writeFileSync(path.join(evidenceDirectory, 'native-graph-worker-failure.json'), `${JSON.stringify({
      error: error instanceof Error ? error.message : String(error), hostVisible: panel.visible, readyCount,
      originalTargetId, targetEvents,
      probe: await ui?.evaluate(`({ ...document.defaultView.__glwNativeGraphWorkerProbe, documentVisibility: document.visibilityState })`).catch(() => undefined)
    }, null, 2)}\n`, 'utf8');
    throw error;
  } finally {
    await ui?.close();
    await lifecycleCdp?.detach().catch(() => undefined);
    writeFileSync(path.join(evidenceDirectory, 'native-graph-worker-lifecycle-target-events.json'), `${JSON.stringify({ originalTargetId, targetEvents }, null, 2)}\n`, 'utf8');
    listener.dispose();
    panel.dispose();
  }
}

export async function connectWorkspaceWebview(
  browser: Awaited<ReturnType<typeof chromium.connectOverCDP>>,
  port: number,
  targetEvidencePath: string,
  debugEvidencePath: string,
  request: typeof fetch = fetch,
  readyExpression?: string
): Promise<WebviewCdp> {
  const browserCdp = await browser.newBrowserCDPSession();
  let targets: { targetInfos?: Array<{ targetId: string; type: string; url: string }> } = {};
  let webviewTargets: Array<{ targetId: string }> = [];
  const deadline = Date.now() + 20_000;
  try {
    while (Date.now() < deadline) {
      targets = await browserCdp.send('Target.getTargets') as typeof targets;
      webviewTargets = (targets.targetInfos ?? []).filter((target) => target.type === 'iframe' && target.url.startsWith('vscode-webview://'));
      if (webviewTargets.length) break;
      await new Promise((resolve) => setTimeout(resolve, 100));
    }
  } finally {
    await browserCdp.detach();
  }
  writeFileSync(targetEvidencePath, `${JSON.stringify(targets, null, 2)}\n`, 'utf8');
  const devtools = await request(`http://127.0.0.1:${port}/json/version`).then((response) => response.json()) as { webSocketDebuggerUrl?: string };
  return WebviewCdp.connect(devtools.webSocketDebuggerUrl!, webviewTargets, debugEvidencePath, readyExpression);
}

async function openLoadGraph(ui: WebviewCdp): Promise<number> {
  await ui.click('.developer-view-switch button', 1);
  const moreRoots = "Array.from(document.querySelectorAll('.developer-graph-panel button')).find(button => button.textContent.trim() === '顯示更多主要 Issue')";
  const graphLoaded = "document.querySelector('.issue-graph-svg')?.getAttribute('aria-label')?.includes('200 張主要 Issue')";
  await ui.waitUntil(`(Boolean(${moreRoots}) && !(${moreRoots}).disabled) || ${graphLoaded}`, 30_000, 'The graph exposes the next page of primary Issue nodes.');
  await ui.evaluate(`(${moreRoots})?.click()`);
  await ui.waitUntil(graphLoaded, 120_000, 'The assigned load fixture renders all 200 graph nodes.');
  const rendered = await ui.count('.issue-graph-svg .graph-node.primary');
  assert.equal(rendered, 200, 'the real Webview displays every primary graph node');
  return rendered;
}

async function diagnoseLoadGraphHeap(ui: WebviewCdp, reportPath: string) {
  const evidenceDir = path.dirname(reportPath);
  const stem = path.basename(reportPath, '.json');
  const started = performance.now();
  const samples: Array<{ cycle: number; stage: string; elapsedMs: number; usedBytes: number; totalBytes: number }> = [];
  const snapshots: Array<{ completedCycles: number; file: string; usedBytesAfterSnapshot: number }> = [];
  const capture = async (cycle: number, stage: string): Promise<void> => {
    samples.push({ cycle, stage, elapsedMs: Number((performance.now() - started).toFixed(2)), ...await ui.memoryUsage() });
  };
  const exercise = async (cycle: number): Promise<number> => {
    await capture(cycle, 'before-open');
    const rendered = await openLoadGraph(ui);
    await capture(cycle, 'rendered');
    await new Promise((resolve) => setTimeout(resolve, 1_000));
    await capture(cycle, 'graph-idle');
    await ui.click('.developer-view-switch button', 0);
    await ui.waitUntil("!document.querySelector('.issue-graph-svg')", 10_000, 'Returned to the Issue list.');
    await capture(cycle, 'returned-to-list');
    return rendered;
  };
  const snapshot = async (completedCycles: number): Promise<void> => {
    const file = `${stem}-list-after-${completedCycles}-cycles.heapsnapshot`;
    await ui.writeHeapSnapshot(path.join(evidenceDir, file));
    const { usedBytes } = await ui.memoryUsage();
    snapshots.push({ completedCycles, file, usedBytesAfterSnapshot: usedBytes });
  };

  await ui.startHeapAllocationTracking();
  const renderedGraphNodes = await exercise(0);
  const allocationTimeline = `${stem}-allocation-timeline.heapsnapshot`;
  await ui.writeHeapSnapshot(path.join(evidenceDir, allocationTimeline), true);
  // The first open loads the graph module. Start comparisons with the loaded module and the Issue list visible.
  await snapshot(0);
  for (let cycle = 1; cycle <= 10; cycle++) {
    await exercise(cycle);
    if (cycle % 5 === 0) await snapshot(cycle);
  }
  return { targetId: ui.targetId, renderedGraphNodes, allocationTimeline, samples, snapshots };
}

type CdpMessage = {
  id?: number; result?: Record<string, unknown>; error?: { message?: string };
  method?: string; sessionId?: string; params?: Record<string, unknown>;
};
type CdpRemoteObject = { result?: { value?: unknown }; exceptionDetails?: { text?: string } };

class RawCdpConnection {
  private sequence = 0;
  private closed = false;
  private readonly pending = new Map<number, { resolve: (value: Record<string, unknown>) => void; reject: (error: Error) => void }>();
  private readonly listeners = new Map<string, (params: Record<string, unknown>) => void>();

  private constructor(private readonly socket: WebSocket) {
    socket.addEventListener('message', (event) => {
      let message: CdpMessage;
      try { message = JSON.parse(String(event.data)) as CdpMessage; } catch { return; }
      if (message.id === undefined) {
        if (message.method && message.sessionId) this.listeners.get(`${message.sessionId}:${message.method}`)?.(message.params ?? {});
        return;
      }
      const pending = this.pending.get(message.id);
      if (!pending) return;
      this.pending.delete(message.id);
      if (message.error) pending.reject(new Error(message.error.message ?? 'Chromium rejected a CDP request.'));
      else pending.resolve(message.result ?? {});
    });
    socket.addEventListener('close', () => {
      this.closed = true;
      for (const pending of this.pending.values()) pending.reject(new Error('The VS Code CDP connection closed.'));
      this.pending.clear();
    });
  }

  static async connect(address: string): Promise<RawCdpConnection> {
    const socket = new WebSocket(address);
    await new Promise<void>((resolve, reject) => {
      socket.addEventListener('open', () => resolve(), { once: true });
      socket.addEventListener('error', () => reject(new Error('Could not open the VS Code CDP WebSocket.')), { once: true });
    });
    return new RawCdpConnection(socket);
  }

  send(method: string, params: Record<string, unknown> = {}, sessionId?: string): Promise<Record<string, unknown>> {
    if (this.closed || this.socket.readyState !== WebSocket.OPEN) return Promise.reject(new Error('The VS Code CDP connection closed.'));
    const id = ++this.sequence;
    const promise = new Promise<Record<string, unknown>>((resolve, reject) => this.pending.set(id, { resolve, reject }));
    try { this.socket.send(JSON.stringify({ id, method, params, ...(sessionId ? { sessionId } : {}) })); }
    catch (error) { this.pending.get(id)?.reject(error instanceof Error ? error : new Error('The VS Code CDP write failed.')); this.pending.delete(id); }
    return promise;
  }

  onEvent(sessionId: string, method: string, listener: (params: Record<string, unknown>) => void): () => void {
    const key = `${sessionId}:${method}`;
    assert.ok(!this.listeners.has(key), `One listener is allowed for ${method} in a CDP session.`);
    this.listeners.set(key, listener);
    return () => { this.listeners.delete(key); };
  }

  close(): void {
    if (this.closed) return;
    this.closed = true;
    for (const pending of this.pending.values()) pending.reject(new Error('The VS Code CDP connection closed.'));
    this.pending.clear(); this.socket.close();
  }
}

class WebviewCdp {
  private constructor(private readonly connection: RawCdpConnection, private readonly sessionId: string, readonly targetId: string) {}

  static async connect(address: string, candidates: Array<{ targetId: string }>, diagnosticPath: string, readyExpression = `Boolean(document.querySelector('.app-shell, .git-workbench'))`): Promise<WebviewCdp> {
    if (!address || !candidates.length) throw new Error('Chromium did not expose a VS Code Webview target.');
    const connection = await RawCdpConnection.connect(address);
    const diagnostics: unknown[] = [];
    try {
      for (const candidate of candidates) {
        const attached = await connection.send('Target.attachToTarget', { targetId: candidate.targetId, flatten: true });
        const sessionId = attached.sessionId;
        if (typeof sessionId !== 'string') continue;
        const webview = new WebviewCdp(connection, sessionId, candidate.targetId);
        await webview.send('Runtime.enable');
        const firstInspection = await webview.evaluate(`({href: location.href, readyState: document.readyState, title: document.title, body: document.body?.innerText?.slice(0, 350), frames: [...document.querySelectorAll('iframe')].map((item) => ({src: item.src, readyState: item.contentDocument?.readyState, title: item.contentDocument?.title, body: item.contentDocument?.body?.innerText?.slice(0, 500), bodyHtml: item.contentDocument?.body?.innerHTML?.slice(0, 350)})), clone: !!document.querySelector('.clone-list-column')})`).catch((error) => `evaluate failed: ${String(error)}`);
        diagnostics.push({ targetId: candidate.targetId, firstInspection });
        for (let attempt = 0; attempt < 100; attempt++) {
          const ready = await webview.evaluate<boolean>(readyExpression).catch(() => false);
          if (ready) return webview;
          await new Promise((resolve) => setTimeout(resolve, 100));
        }
        await connection.send('Target.detachFromTarget', { sessionId }).catch(() => undefined);
      }
    } catch (error) {
      connection.close();
      throw error;
    }
    writeFileSync(diagnosticPath, `${JSON.stringify(diagnostics, null, 2)}\n`, 'utf8');
    connection.close();
    throw new Error(`VS Code exposed Webview targets, but none contains the GitLab Workspace UI (${JSON.stringify(diagnostics)}).`);
  }

  private send(method: string, params: Record<string, unknown> = {}): Promise<Record<string, unknown>> {
    return this.connection.send(method, params, this.sessionId);
  }

  async evaluate<T>(expression: string): Promise<T> {
    const webviewExpression = `(() => { const find = (doc, depth = 0) => { if (!doc || depth > 6) return null; if (doc.querySelector('.app-shell, .git-workbench')) return doc; for (const iframe of doc.querySelectorAll('iframe')) { try { const result = find(iframe.contentDocument, depth + 1); if (result) return result; } catch {} } return null; }; const document = find(window.document) ?? window.document; return (${expression}); })()`;
    const response = await this.send('Runtime.evaluate', { expression: webviewExpression, awaitPromise: true, returnByValue: true, userGesture: true }) as unknown as CdpRemoteObject;
    if (response.exceptionDetails) throw new Error(response.exceptionDetails.text ?? 'Webview JavaScript evaluation failed.');
    return response.result?.value as T;
  }

  async waitForVisible(selector: string, timeoutMs = 10_000): Promise<void> {
    await this.waitUntil(`(() => { const e = document.querySelector(${JSON.stringify(selector)}); return !!e && e.getClientRects().length > 0; })()`, timeoutMs, `Webview element ${selector} did not become visible.`);
  }

  async waitForHidden(selector: string, timeoutMs = 20_000): Promise<void> {
    await this.waitUntil(`(() => { const e = document.querySelector(${JSON.stringify(selector)}); return !e || e.getClientRects().length === 0; })()`, timeoutMs, `Webview element ${selector} did not become hidden.`);
  }

  async waitForProperty(selector: string, property: 'disabled' | 'checked', value: boolean, timeoutMs = 10_000): Promise<void> {
    await this.waitUntil(`(() => { const e = document.querySelector(${JSON.stringify(selector)}); return !!e && e[${JSON.stringify(property)}] === ${value}; })()`, timeoutMs, `Webview control ${selector} did not reach ${property}=${value}.`);
  }

  async click(selector: string, index = 0): Promise<void> {
    const clicked = await this.evaluate<boolean>(`(() => { const e = document.querySelectorAll(${JSON.stringify(selector)})[${index}]; if (!e) return false; e.click(); return true; })()`);
    if (!clicked) throw new Error(`Could not click Webview element ${selector}[${index}].`);
  }

  async fill(selector: string, value: string, index = 0): Promise<void> {
    const focused = await this.evaluate<string | null>(`(() => {
      const e = document.querySelectorAll(${JSON.stringify(selector)})[${index}];
      if (!e || !('value' in e)) return null;
      e.focus();
      if (e.tagName === 'SELECT') return 'select';
      if (typeof e.select === 'function') e.select();
      return 'text';
    })()`);
    if (focused === 'text') await this.send('Input.insertText', { text: value });
    else if (focused === 'select') {
      const selected = await this.evaluate<boolean>(`(() => {
        const e = document.querySelectorAll(${JSON.stringify(selector)})[${index}];
        const view = e?.ownerDocument.defaultView;
        if (!e || !view || ![...e.options].some(option => option.value === ${JSON.stringify(value)})) return false;
        Object.getOwnPropertyDescriptor(view.HTMLSelectElement.prototype, 'value')?.set?.call(e, ${JSON.stringify(value)});
        e.dispatchEvent(new view.Event('change', { bubbles: true }));
        return true;
      })()`);
      if (!selected) throw new Error(`Could not select a value in Webview element ${selector}[${index}].`);
    } else throw new Error(`Could not focus Webview element ${selector}[${index}].`);
  }

  async selectOptionContaining(selector: string, text: string): Promise<void> {
    const selected = await this.evaluate<boolean>(`(() => {
      const e = document.querySelector(${JSON.stringify(selector)});
      const option = e && [...e.options].find((item) => item.textContent?.toLowerCase().includes(${JSON.stringify(text.toLowerCase())}));
      const view = e?.ownerDocument.defaultView;
      if (!e || !option || !view) return false;
      Object.getOwnPropertyDescriptor(view.HTMLSelectElement.prototype, 'value')?.set?.call(e, option.value);
      e.dispatchEvent(new view.Event('change', { bubbles: true }));
      return true;
    })()`);
    if (!selected) throw new Error(`Could not select a Webview option containing ${text}.`);
  }

  async setChecked(selector: string, checked: boolean, index = 0): Promise<void> {
    const changed = await this.evaluate<boolean>(`(() => { const e = document.querySelectorAll(${JSON.stringify(selector)})[${index}]; if (!e || !('checked' in e)) return false; if (e.checked !== ${checked}) e.click(); return true; })()`);
    if (!changed) throw new Error(`Could not set Webview checkbox ${selector}[${index}].`);
  }

  async text(selector: string): Promise<string | null> {
    return this.evaluate<string | null>(`document.querySelector(${JSON.stringify(selector)})?.textContent ?? null`);
  }

  async count(selector: string): Promise<number> {
    return this.evaluate<number>(`document.querySelectorAll(${JSON.stringify(selector)}).length`);
  }

  async htmlBytes(): Promise<number> {
    return this.evaluate<number>(`new TextEncoder().encode(document.body.innerHTML).length`);
  }

  async memoryUsage(): Promise<{ usedBytes: number; totalBytes: number }> {
    const response = await this.send('Runtime.getHeapUsage') as unknown as { usedSize?: number; totalSize?: number };
    if (!Number.isFinite(response.usedSize) || !Number.isFinite(response.totalSize)) {
      throw new Error('Chromium did not return Webview renderer heap metrics.');
    }
    return { usedBytes: response.usedSize!, totalBytes: response.totalSize! };
  }

  async startHeapAllocationTracking(): Promise<void> {
    await this.send('HeapProfiler.enable');
    await this.send('HeapProfiler.startTrackingHeapObjects', { trackAllocations: true });
  }

  async writeHeapSnapshot(file: string, stopTracking = false): Promise<void> {
    const descriptor = openSync(file, 'wx');
    let chunks = 0;
    let writeError: unknown;
    const unsubscribe = this.connection.onEvent(this.sessionId, 'HeapProfiler.addHeapSnapshotChunk', ({ chunk }) => {
      if (typeof chunk !== 'string' || writeError) return;
      try {
        writeFileSync(descriptor, chunk, 'utf8');
        chunks++;
      } catch (error) {
        writeError = error;
      }
    });
    try {
      await this.send(stopTracking ? 'HeapProfiler.stopTrackingHeapObjects' : 'HeapProfiler.takeHeapSnapshot');
      if (writeError) throw writeError;
      assert.ok(chunks > 0, 'Chromium returned heap snapshot data.');
    } finally {
      unsubscribe();
      closeSync(descriptor);
    }
  }

  async measureLocalFilter(selector: string, value: string, resultSelector: string): Promise<{ elapsedMs: number; text: string }> {
    return this.evaluate<{ elapsedMs: number; text: string }>(`(async () => {
      const input = document.querySelector(${JSON.stringify(selector)});
      const view = input?.ownerDocument.defaultView;
      if (!input || !view || input.tagName !== 'INPUT') throw new Error('The local search input was not found.');
      const started = view.performance.now();
      input.focus();
      Object.getOwnPropertyDescriptor(view.HTMLInputElement.prototype, 'value')?.set?.call(input, ${JSON.stringify(value)});
      input.dispatchEvent(new view.Event('input', { bubbles: true }));
      await new Promise(view.requestAnimationFrame.bind(view));
      await new Promise(view.requestAnimationFrame.bind(view));
      return { elapsedMs: view.performance.now() - started, text: document.querySelector(${JSON.stringify(resultSelector)})?.textContent?.trim() ?? '' };
    })()`);
  }

  async waitUntil(expression: string, timeoutMs: number, message: string): Promise<void> {
    const started = performance.now();
    while (performance.now() - started < timeoutMs) {
      if (await this.evaluate<boolean>(expression).catch(() => false)) return;
      await new Promise((resolve) => setTimeout(resolve, 50));
    }
    const preview = await this.text('body').catch(() => null);
    throw new Error(`${message}${preview ? ` (${preview.slice(0, 700)})` : ''}`);
  }

  async close(): Promise<void> {
    await this.connection.send('Target.detachFromTarget', { sessionId: this.sessionId }).catch(() => undefined);
    this.connection.close();
  }
}

function percentile(values: number[], fraction: number): number {
  const sorted = [...values].sort((a, b) => a - b);
  return sorted.length ? Number(sorted[Math.min(sorted.length - 1, Math.ceil(sorted.length * fraction) - 1)].toFixed(2)) : 0;
}

async function nativeSelectGitRepository(ui: WebviewCdp, page: Page, name: string): Promise<void> {
  await ui.waitForVisible('button.git-repo-picker', 20_000);
  const picker = page.locator('.quick-input-widget');
  await picker.waitFor({ state: 'hidden' });
  // A scripted click skips pointer focus. Let VS Code return focus to the Webview
  // before opening the next Quick Pick during rapid Repo switching.
  await ui.evaluate("document.querySelector('button.git-repo-picker')?.focus()");
  await ui.waitUntil("document.hasFocus() && document.activeElement?.matches('button.git-repo-picker')",
    5_000, 'The native picker did not return focus to the Repo selector.');
  await ui.click('button.git-repo-picker');
  const input = picker.locator('.quick-input-filter input');
  await input.waitFor({ state: 'visible', timeout: 25_000 });
  await input.fill(name);
  const namePattern = new RegExp('^' + name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + '$');
  const label = page.locator('.label-name', { hasText: namePattern });
  const entries = picker.locator('.quick-input-list-entry');
  const choice = entries.filter({ has: label });
  await choice.waitFor({ state: 'visible', timeout: 25_000 });
  const focused = picker.locator('.monaco-list-row.focused').filter({ has: label });
  const available = await entries.count();
  for (let index = 0; index < available && !await focused.count(); index++) await input.press('ArrowDown');
  await focused.waitFor({ state: 'visible', timeout: 5_000 });
  await input.press('Enter');
  await picker.waitFor({ state: 'hidden' });
  await ui.waitUntil(`document.querySelector('button.git-repo-picker')?.title.split(/[/\\\\]/).at(-1) === ${JSON.stringify(name)}`,
    20_000, `The Git GUI did not apply the native Repo choice for ${name}.`);
}

async function waitForNativeGitDiff(filename: string): Promise<vscode.Tab> {
  const deadline = Date.now() + 15_000;
  while (Date.now() < deadline) {
    const tab = vscode.window.tabGroups.all.flatMap(group => group.tabs).find(tab => tab.input instanceof vscode.TabInputTextDiff &&
      tab.input.modified.scheme === 'gitlab-workspace-diff' && tab.input.modified.path.endsWith('/' + filename));
    if (tab) return tab;
    await new Promise(resolve => setTimeout(resolve, 50));
  }
  return assert.fail(`Opening ${filename} did not show a native Diff tab.`);
}

async function exerciseGitGui(ui: WebviewCdp, page: Page, workspaceRoot: string, runId: string, warningPrompts: TestWarningPrompt[] = [], openWorkspace = true,
  checkIdle?: (phase: string) => Promise<void>, checkExternalChange?: ExternalGitChangeCheck,
  reopenAfterDiff?: () => Promise<WebviewCdp>): Promise<Record<string, unknown>> {
  const confirmationDialogs: string[] = [];
  page.on('dialog', async (dialog) => {
    const message = dialog.message();
    confirmationDialogs.push(message);
    if (/commit|push/i.test(message)) await dialog.accept();
    else await dialog.dismiss();
  });
  if (openWorkspace) await vscode.commands.executeCommand('gitlabWorkspace.openGitMode');
  await ui.waitForVisible('.git-workbench', 20_000);
  await nativeSelectGitRepository(ui, page, 'service');
  await ui.waitUntil(`document.querySelector('.git-repo-heading strong')?.textContent?.toLowerCase().includes('service')`, 15_000, 'The Git GUI did not activate the service Repo.');
  await ui.waitForVisible('.git-toolbar > button.secondary', 20_000);
  await ui.waitForProperty('.git-toolbar > button.secondary', 'disabled', false, 20_000);
  await checkIdle?.('open');
  const repoPath = path.basename(path.resolve(workspaceRoot)).toLocaleLowerCase('en-US') === 'service'
    ? workspaceRoot : path.join(workspaceRoot, 'service');
  const trackedFile = path.join(repoPath, 'service.ts');
  assert.ok(existsSync(trackedFile), 'the selected Demo Service repository is present in the disposable workspace');
  const currentBranch = execFileSync('git', ['branch', '--show-current'], { cwd: repoPath, encoding: 'utf8' }).trim();
  const branch = `validation/${runId}/${Date.now().toString(36)}`;

  await ui.click('.git-toolbar > button.secondary');
  const branchInput = page.locator('.quick-input-widget input[placeholder="新分支名稱"]');
  await branchInput.waitFor({ state: 'visible', timeout: 5_000 });
  await branchInput.fill(branch);
  assert.equal(await branchInput.inputValue(), branch, 'the native InputBox contains the exact branch entered through the Workbench keyboard input path');
  await branchInput.press('Enter');
  await page.locator('.quick-input-widget').waitFor({ state: 'hidden' });
  try {
    await ui.waitUntil(`document.querySelector('button.git-branch-picker > .git-picker-label')?.textContent?.trim() === ${JSON.stringify(`${branch} ▾`)}`, 15_000, 'The Git GUI did not switch to the new branch.');
  } catch {
    const picker = await ui.evaluate(`({ current: document.querySelector('button.git-branch-picker')?.textContent, error: document.querySelector('.git-error')?.textContent })`);
    assert.fail(`The Git GUI did not reflect the checked-out branch from the Git repository (${JSON.stringify(picker)}).`);
  }
  await waitForGitState(repoPath, ['branch', '--show-current'], (output) => output.trim() === branch, 'The branch is checked out in the actual local Git repository.');

  const original = await import('node:fs/promises').then(({ readFile }) => readFile(trackedFile, 'utf8'));
  const markerA = `// live GUI partial-stage ${runId}`;
  const markerB = `// live GUI whole-file stage ${runId}`;
  const changeWorktree = () => writeFileSync(trackedFile, `${original.trimEnd()}\n${markerA}\n${markerB}\n`, 'utf8');
  if (checkExternalChange) {
    await checkExternalChange('external-worktree', changeWorktree);
    assert.equal(await ui.evaluate(`Boolean(document.querySelector('.git-change-name')?.textContent?.includes('service.ts'))`), false,
      'An external working-tree edit leaves the displayed snapshot unchanged until the user refreshes.');
  } else changeWorktree();
  await refreshGitGui(ui);
  await ui.waitUntil(`Boolean(document.querySelector('.git-change-name')?.textContent?.includes('service.ts'))`, 15_000, 'Manual refresh did not load the externally changed working tree.');
  await ui.click('[aria-label="部分暫存預覽 service.ts"]');
  await ui.waitForVisible('.git-diff-line.add input[type="checkbox"]');
  assert.equal(await ui.count('.git-diff-line.add input[type="checkbox"]'), 2, 'the real Git diff exposes both added lines for line-level staging');
  await checkIdle?.('select-file');
  await ui.setChecked('.git-diff-line.add input[type="checkbox"]', true, 0);
  await ui.click('.git-diff-actions button', 0);
  await waitForGitUiAction(ui);
  const indexAfterPartial = await waitForGitState(repoPath, ['diff', '--cached', '--numstat'], (output) => /^1\s+0\s+service\.ts$/.test(output.trim()), 'Exactly one added line is staged through the Git GUI.');

  await ui.click('.git-change-row button[title="取消暫存整檔"]', 0);
  await waitForGitUiAction(ui);
  await waitForGitState(repoPath, ['diff', '--cached', '--numstat'], (output) => output.trim() === '', 'The Git GUI cancels staging for the entire file.');
  const beforeWholeFileStage = await ui.evaluate(`(() => ({
    selected: document.querySelector('.git-diff-heading')?.textContent,
    fileSections: [...document.querySelectorAll('.git-change-section')].map((section) => ({ title: section.querySelector('h3')?.textContent, rows: [...section.querySelectorAll('.git-change-row')].map((row) => ({ name: row.querySelector('.git-change-name')?.textContent, buttons: [...row.querySelectorAll('button')].map((button) => ({ title: button.title, disabled: button.disabled })) })) })),
    diffButtons: [...document.querySelectorAll('.git-diff-actions button')].map((button) => ({ title: button.title, text: button.textContent, disabled: button.disabled })),
    progress: document.querySelector('.git-progress')?.textContent ?? null,
    error: document.querySelector('.dashboard-error')?.textContent ?? null
  }))()`);
  await ui.click('.git-change-row button[title="暫存整檔"]', 0);
  await waitForGitUiAction(ui);
  let indexAfterWholeFile: string;
  try { indexAfterWholeFile = await waitForGitState(repoPath, ['diff', '--cached', '--numstat'], (output) => /^2\s+0\s+service\.ts$/.test(output.trim()), 'The whole-file stage includes both added lines.'); }
  catch (error) {
    const afterWholeFileStage = await ui.evaluate(`(() => ({
      selected: document.querySelector('.git-diff-heading')?.textContent,
      fileSections: [...document.querySelectorAll('.git-change-section')].map((section) => ({ title: section.querySelector('h3')?.textContent, rows: [...section.querySelectorAll('.git-change-row')].map((row) => ({ name: row.querySelector('.git-change-name')?.textContent, buttons: [...row.querySelectorAll('button')].map((button) => ({ title: button.title, disabled: button.disabled })) })) })),
      diffButtons: [...document.querySelectorAll('.git-diff-actions button')].map((button) => ({ title: button.title, text: button.textContent, disabled: button.disabled })),
      progress: document.querySelector('.git-progress')?.textContent ?? null,
      error: document.querySelector('.dashboard-error')?.textContent ?? null
    }))()`);
    throw new Error(`${String(error)} (UI before whole-file stage: ${JSON.stringify(beforeWholeFileStage)}; UI after: ${JSON.stringify(afterWholeFileStage)})`, { cause: error });
  }
  const commitMessage = `GUI validation ${runId}`;
  await checkIdle?.('stage');
  await ensureGitInspectorVisible(ui);
  await ui.fill('.git-commit-composer textarea[name="message"]', commitMessage);
  assert.equal(await ui.evaluate<string | null>(`new FormData(document.querySelector('.git-commit-composer')).get('message')`), commitMessage, 'the commit form contains the exact message typed through the Webview keyboard path');
  await page.bringToFront();
  await ui.click('.git-commit-composer button[type="submit"]');
  await ui.waitForVisible('.git-progress', 10_000);
  await ui.waitForHidden('.git-progress', 30_000);
  const commitSubject = await waitForGitState(repoPath, ['log', '-1', '--format=%s'], (output) => output.includes(`GUI validation ${runId}`), 'The staged changes appear in the committed Git history.');
  await checkIdle?.('commit');

  await ui.click('.git-push');
  await ui.waitForVisible('.git-dialog');
  const pushForm = await ui.evaluate(`Object.fromEntries(new FormData(document.querySelector('.git-dialog')).entries())`);
  await ui.click('.git-dialog button[type="submit"]');
  await ui.waitForVisible('.git-progress', 10_000);
  const pushDomConfirmed = await confirmWorkbenchDialog(page, 'Push');
  const pushBrowserDialog = confirmationDialogs.find((message) => /push/i.test(message));
  const pushTestAdapter = warningPrompts.some((prompt) => prompt.modal && prompt.items.includes('Push') && prompt.result === 'Push');
  if (!pushDomConfirmed && !pushBrowserDialog && !pushTestAdapter) {
    const pushUi = await ui.evaluate(`(() => ({
      pending: document.querySelector('.git-progress')?.textContent ?? null,
      error: document.querySelector('.dashboard-error')?.textContent ?? null,
      dialog: document.querySelector('.git-dialog')?.textContent ?? null,
      dialogValues: document.querySelector('.git-dialog') ? Object.fromEntries(new FormData(document.querySelector('.git-dialog')).entries()) : null,
      menuOpen: document.querySelector('.git-actions-menu')?.open ?? false
    }))()`);
    const remoteBranch = execFileSync('git', ['ls-remote', 'origin', 'refs/heads/' + branch], { cwd: repoPath, encoding: 'utf8' }).trim();
    return { branch, previousBranch: currentBranch, stagedPartialLines: 1, stagedWholeFileLines: 2,
      indexAfterPartial: indexAfterPartial.trim(), indexAfterWholeFile: indexAfterWholeFile.trim(),
      commitMessage: commitSubject.trim(), committed: true,
      push: 'BLOCKED: VS Code did not expose the Push confirmation to the isolated test host.', warningPrompts, confirmationDialogs, pushUi, pushForm, remoteBranch };
  }
  await ui.waitForHidden('.git-progress', 30_000);
  const upstream = await waitForGitState(repoPath, ['rev-parse', '--abbrev-ref', '@{upstream}'], (output) => output.includes(`origin/${branch}`), 'The Push action set the upstream to the matching remote branch.');

  await ui.evaluate(`document.querySelector('.git-back-graph')?.click()`);
  await ui.waitForVisible('.git-commit-list');
  await ui.waitUntil(`document.querySelector('.git-commit-list')?.textContent?.includes(${JSON.stringify(`GUI validation ${runId}`)})`, 10_000, 'The Git GUI history did not show the new commit.');
  const commits = await ui.count('.git-commit-row');
  const advancedActions = reopenAfterDiff ? await exerciseAdvancedGitGui(ui, repoPath, runId, reopenAfterDiff, checkExternalChange) : undefined;
  return { branch, previousBranch: currentBranch, stagedPartialLines: 1, stagedWholeFileLines: 2,
    indexAfterPartial: indexAfterPartial.trim(), indexAfterWholeFile: indexAfterWholeFile.trim(),
    commitMessage: commitSubject.trim(), committed: true, commitConfirmation: 'not-required-staged-commit',
    pushConfirmation: pushDomConfirmed ? 'workbench-dom' : pushBrowserDialog ? 'browser-dialog' : 'test-adapter', upstream: upstream.trim(), pushedWithUpstream: true, historyRows: commits,
    warningPrompts, confirmationDialogs, ...(advancedActions ? { advancedActions } : {}) };
}

async function exerciseAdvancedGitGui(ui: WebviewCdp, repoPath: string, runId: string, reopenAfterDiff: () => Promise<WebviewCdp>,
  checkExternalChange?: ExternalGitChangeCheck): Promise<Record<string, unknown>> {
  const runGit = (args: string[], cwd = repoPath) => execFileSync('git', args, { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim();
  const prepareExternalChange = async (phase: string, mutate: () => void): Promise<void> => {
    if (checkExternalChange) await checkExternalChange(phase, mutate); else mutate();
    await refreshGitGui(ui);
  };
  const openMenuAction = async (index: number): Promise<void> => {
    const direct = [".git-fetch", ".git-pull", ".git-push", "", "", ".git-stash"][index];
    if (direct) await ui.click(direct);
    else {
      if (!await ui.evaluate<boolean>(`document.querySelector('.git-actions-menu')?.open === true`)) await ui.click('.git-actions-menu summary');
      const menuIndex = ({ 3: 0, 4: 1, 6: 2, 7: 3, 8: 4 } as Record<number, number>)[index];
      await ui.click('.git-actions-menu .git-actions-popup button', menuIndex);
    }
    await ui.waitForVisible('.git-dialog', 5_000);
  };
  const submitGuiAction = async (): Promise<void> => {
    await ui.click('.git-dialog button[type="submit"]');
    await waitForGitUiAction(ui);
  };
  const appendMarker = async (marker: string): Promise<void> => {
    const trackedFile = path.join(repoPath, 'service.ts');
    const { readFile } = await import('node:fs/promises');
    const original = await readFile(trackedFile, 'utf8');
    await prepareExternalChange('external-stash-worktree', () => writeFileSync(trackedFile, `${original.trimEnd()}\n// ${marker}\n`, 'utf8'));
    await ui.waitUntil(`Boolean(document.querySelector('.git-change-name')?.textContent?.includes('service.ts'))`, 10_000,
      'Manual refresh did not load the isolated Repo change.');
  };

  await ui.evaluate(`document.querySelector('.git-worktree-link')?.click()`);
  const stashA = `GUI stash A ${runId}`;
  const stashB = `GUI stash B ${runId}`;
  await appendMarker(stashA);
  await openMenuAction(5);
  await ui.fill('.git-dialog input[name="message"]', stashA);
  await submitGuiAction();
  const stashAfterA = await waitForGitState(repoPath, ['stash', 'list', '--format=%gs'], (value) => value.includes(stashA), 'The Git GUI saved the first Stash.');
  assert.equal(runGit(['status', '--porcelain']), '', 'Creating a Stash clears the prepared working-tree change.');

  await appendMarker(stashB);
  await openMenuAction(5);
  await ui.fill('.git-dialog input[name="message"]', stashB);
  await submitGuiAction();
  const stashAfterB = runGit(['stash', 'list', '--format=%gs']);
  assert.ok(stashAfterB.includes(stashA) && stashAfterB.includes(stashB), 'The Git GUI retains multiple Stashes in order.');

  await openMenuAction(6);
  await ui.fill('.git-dialog select[name="operation"]', 'pop');
  await submitGuiAction();
  const stashAfterPop = runGit(['stash', 'list', '--format=%gs']);
  assert.ok(stashAfterPop.includes(stashA) && !stashAfterPop.includes(stashB), 'Pop applies and removes only the selected newest Stash.');
  assert.ok(readFileSync(path.join(repoPath, 'service.ts'), 'utf8').includes(stashB), 'The popped change is restored to the working tree.');

  await openMenuAction(6);
  await ui.fill('.git-dialog select[name="operation"]', 'drop');
  await submitGuiAction();
  assert.equal(runGit(['stash', 'list', '--format=%gs']), '', 'The confirmed Stash drop removes the selected Stash.');

  await ui.click('.git-change-section .git-change-row button[title="先建立復原 Stash，再還原此檔"]');
  await waitForGitUiAction(ui);
  const recoveredStash = runGit(['stash', 'list', '--format=%gs']);
  assert.match(recoveredStash, /GitLab Workspace 復原點/, 'Discard stores the file in a recovery Stash before restoring the worktree.');
  assert.equal(runGit(['status', '--porcelain']), '', 'Discard restores the tracked file to a clean worktree.');
  assert.ok(!readFileSync(path.join(repoPath, 'service.ts'), 'utf8').includes(stashB), 'Discard removes the popped marker from the working file.');

  const bareRemote = runGit(['remote', 'get-url', 'origin']);
  const fixtureRoot = path.dirname(path.dirname(repoPath));
  const peerPath = path.join(fixtureRoot, `peer-${runId.replace(/[^a-z0-9-]/gi, '-')}`);
  execFileSync('git', ['clone', '--branch', 'main', bareRemote, peerPath], { stdio: 'ignore', windowsHide: true });
  execFileSync('git', ['config', 'user.name', 'GitLab Workspace Validation'], { cwd: peerPath, stdio: 'ignore', windowsHide: true });
  execFileSync('git', ['config', 'user.email', 'gitlab-workspace-validation@localhost'], { cwd: peerPath, stdio: 'ignore', windowsHide: true });
  const remoteMarker = `remote-fetch-${runId.replace(/[^a-z0-9-]/gi, '-')}.txt`;
  writeFileSync(path.join(peerPath, remoteMarker), `Created for ${runId}\n`, 'utf8');
  execFileSync('git', ['add', '--', remoteMarker], { cwd: peerPath, stdio: 'ignore', windowsHide: true });
  execFileSync('git', ['commit', '-m', `Prepare remote Pull ${runId}`], { cwd: peerPath, stdio: 'ignore', windowsHide: true });
  execFileSync('git', ['push', 'origin', 'main'], { cwd: peerPath, stdio: 'ignore', windowsHide: true });
  const expectedRemoteMain = runGit(['--git-dir', bareRemote, 'rev-parse', 'refs/heads/main']);

  await ui.click('.git-fetch');
  await waitForGitUiAction(ui);
  const fetchedMain = runGit(['rev-parse', 'refs/remotes/origin/main']);
  assert.equal(fetchedMain, expectedRemoteMain, 'Fetch updates the remote-tracking ref from the isolated bare remote.');

  await openMenuAction(1);
  await ui.fill('.git-dialog input[name="branch"]', 'main');
  await ui.fill('.git-dialog select[name="strategy"]', 'merge');
  await submitGuiAction();
  const pulledFile = readFileSync(path.join(repoPath, remoteMarker), 'utf8');
  assert.ok(pulledFile.includes(runId), 'Pull merges the newly fetched remote default-branch commit through the Git GUI.');
  assert.equal(runGit(['merge-base', '--is-ancestor', expectedRemoteMain, 'HEAD'], repoPath), '', 'The fetched default branch is integrated into the current branch.');

  const rebaseBranch = runGit(['branch', '--show-current']);
  const rebaseBase = `validation/rebase-base-${runId.replace(/[^a-z0-9-]/gi, '-')}`;
  const rebaseSubjects = Array.from({ length: 6 }, (_, index) => `GUI rebase ${index + 1} ${runId}`);
  await prepareExternalChange('external-rebase-history', () => {
    runGit(['branch', rebaseBase]);
    for (let index = 0; index < rebaseSubjects.length; index++) {
      const filename = `gui-rebase-${index + 1}-${runId.replace(/[^a-z0-9-]/gi, '-')}.txt`;
      writeFileSync(path.join(repoPath, filename), `${rebaseSubjects[index]}\n`, 'utf8');
      runGit(['add', '--', filename]);
      runGit(['commit', '-m', rebaseSubjects[index]]);
    }
  });

  await openMenuAction(4);
  await ui.fill('.git-dialog select[name="ref"]', rebaseBase);
  assert.equal(await ui.evaluate<string>(`document.querySelector('.git-dialog select[name="ref"]')?.value ?? ''`), rebaseBase,
    'The interactive Rebase target is selected in the actual Webview form.');
  await ui.setChecked('.git-dialog input[name="interactive"]', true);
  await ui.click('.git-dialog button[type="submit"]');
  try {
    await ui.waitUntil('document.querySelectorAll(".git-rebase-todo-row select").length === 6', 15_000,
      'The Git GUI displays all six commits in the interactive Rebase editor.');
  } catch (error) {
    const rebaseUi = await ui.evaluate(`(() => ({
      dialog: document.querySelector('.git-dialog')?.innerText ?? null,
      dashboardError: document.querySelector('.dashboard-error')?.innerText ?? null,
      dialogError: document.querySelector('.git-dialog [role="alert"]')?.innerText ?? null,
      progress: document.querySelector('.git-progress')?.innerText ?? null,
      action: [...document.querySelectorAll('.git-actions-popup button')].map((button) => ({ text: button.innerText, disabled: button.disabled })),
      branches: [...(document.querySelector('.git-dialog select[name="ref"]')?.options ?? [])].map((option) => option.value),
      interactive: document.querySelector('.git-dialog input[name="interactive"]')?.checked ?? null,
      todoRows: document.querySelectorAll('.git-rebase-todo-row').length
    }))()`);
    throw new Error(`${String(error)} (Rebase UI: ${JSON.stringify(rebaseUi)})`, { cause: error });
  }
  const rebaseActions = ['pick', 'reword', 'edit', 'squash', 'fixup', 'drop'];
  for (let index = 0; index < rebaseActions.length; index++) {
    await ui.fill('.git-rebase-todo-row select', rebaseActions[index], index);
  }
  const rewordMessage = `GUI rebase reworded ${runId}`;
  const squashMessage = `GUI rebase squashed ${runId}`;
  await ui.fill('.git-rebase-todo-row textarea', rewordMessage, 0);
  await ui.fill('.git-rebase-todo-row textarea', squashMessage, 1);
  const todoActions = await ui.evaluate<string[]>(`[...document.querySelectorAll('.git-rebase-todo-row select')].map((control) => control.value)`);
  assert.deepEqual(todoActions, rebaseActions, 'The six supported interactive Rebase actions are configured through the real Webview form.');
  await ui.click('.git-dialog button[type="submit"]');
  await waitForGitUiAction(ui);
  await ui.waitUntil('Boolean(document.querySelector(".git-operation-banner"))', 15_000,
    'The interactive Rebase pauses at the selected edit commit.');
  assert.ok(runGit(['rev-parse', '--git-path', 'rebase-merge']), 'The native Git repository records the expected paused Rebase operation.');
  const actionsMenuOpen = await ui.evaluate<boolean>(`document.querySelector('.git-actions-menu')?.open === true`);
  if (!actionsMenuOpen) await ui.click('.git-actions-menu summary');
  const continued = await ui.evaluate<boolean>(`(() => { const button = [...document.querySelectorAll('.git-operation-actions button')].find((item) => item.textContent?.includes('繼續')); if (!button) return false; button.click(); return true; })()`);
  assert.ok(continued, 'The Git GUI exposes Continue for the edit pause.');
  await waitForGitUiAction(ui);
  await ui.waitUntil('!document.querySelector(".git-operation-banner")', 20_000,
    'The Git GUI continues the interactive Rebase after the edit pause.');
  const rebasedSubjects = runGit(['log', '--format=%s', `${rebaseBase}..HEAD`]).split(/\r?\n/).filter(Boolean);
  assert.equal(rebasedSubjects.length, 3, 'Pick, reword, edit, squash, fixup, and drop produce three final commits.');
  assert.ok(rebasedSubjects.includes(rewordMessage) && rebasedSubjects.includes(squashMessage),
    `Reword and Squash use the exact messages entered in the Webview (${JSON.stringify(rebasedSubjects)}).`);
  assert.ok(!rebasedSubjects.some((subject) => subject.includes('GUI rebase 6 ')), 'Drop omits the selected commit from the resulting history.');
  assert.equal(runGit(['branch', '--show-current']), rebaseBranch, 'Interactive Rebase keeps the original feature branch checked out.');

  await ui.evaluate(`document.querySelector('.git-worktree-link')?.click()`);
  const amendFile = `gui-amend-${runId.replace(/[^a-z0-9-]/gi, '-')}.txt`;
  const amendMessage = `GUI amend ${runId}`;
  const headBeforeAmend = runGit(['rev-parse', 'HEAD']);
  const parentBeforeAmend = runGit(['rev-parse', 'HEAD^']);
  await prepareExternalChange('external-amend-worktree', () => writeFileSync(path.join(repoPath, amendFile), `${amendMessage}\n`, 'utf8'));
  await ui.waitUntil(`Boolean([...document.querySelectorAll('.git-change-name')].some((item) => item.textContent?.includes(${JSON.stringify(amendFile)})))`, 10_000,
    'Manual refresh loads the working-tree list for the Amend fixture.');
  await ui.click(`[aria-label="暫存 ${amendFile}"]`);
  await waitForGitUiAction(ui);
  assert.match(runGit(['diff', '--cached', '--name-only']), new RegExp(amendFile), 'The Amend fixture is staged through the Git GUI.');
  await ensureGitInspectorVisible(ui);
  await ui.fill('.git-commit-composer textarea[name="message"]', amendMessage);
  await ui.click('.git-amend');
  await waitForGitUiAction(ui);
  const amendedHead = runGit(['rev-parse', 'HEAD']);
  assert.notEqual(amendedHead, headBeforeAmend, 'Amend replaces the current commit SHA.');
  assert.equal(runGit(['rev-parse', 'HEAD^']), parentBeforeAmend, 'Amend preserves the replaced commit parent.');
  assert.equal(runGit(['log', '-1', '--format=%s']), amendMessage, 'Amend stores the exact replacement message.');
  assert.ok(runGit(['for-each-ref', '--format=%(refname)', 'refs/gitlab-workspace/backups']).trim(),
    'Amend creates a recovery reference before rewriting history.');

  await openMenuAction(2);
  await ui.setChecked('.git-dialog input[name="force"]', true);
  await submitGuiAction();
  const forcePushSha = runGit(['ls-remote', 'origin', `refs/heads/${rebaseBranch}`]).split(/\s+/)[0];
  assert.equal(forcePushSha, amendedHead, 'Force-with-lease updates the remote only while its preflight SHA still matches.');

  const mergeBranch = `validation/merge-source-${runId.replace(/[^a-z0-9-]/gi, '-')}`;
  const mergeFile = `gui-merge-source-${runId.replace(/[^a-z0-9-]/gi, '-')}.txt`;
  const localMergeFile = `gui-merge-local-${runId.replace(/[^a-z0-9-]/gi, '-')}.txt`;
  let mergeSourceHead = '', localMergeHead = '';
  await prepareExternalChange('external-merge-history', () => {
    runGit(['branch', mergeBranch]);
    runGit(['checkout', mergeBranch]);
    writeFileSync(path.join(repoPath, mergeFile), `Created on ${mergeBranch}\n`, 'utf8');
    runGit(['add', '--', mergeFile]);
    runGit(['commit', '-m', `GUI merge source ${runId}`]);
    mergeSourceHead = runGit(['rev-parse', 'HEAD']);
    runGit(['checkout', rebaseBranch]);
    writeFileSync(path.join(repoPath, localMergeFile), `Created on ${rebaseBranch}\n`, 'utf8');
    runGit(['add', '--', localMergeFile]);
    runGit(['commit', '-m', `GUI merge local ${runId}`]);
    localMergeHead = runGit(['rev-parse', 'HEAD']);
  });

  await openMenuAction(3);
  await ui.fill('.git-dialog select[name="ref"]', mergeBranch);
  await submitGuiAction();
  const mergeHead = runGit(['rev-parse', 'HEAD']);
  const mergeParents = runGit(['show', '-s', '--format=%P', 'HEAD']).split(/\s+/);
  assert.equal(mergeParents.length, 2, 'The GUI Merge creates a two-parent merge commit for diverged branches.');
  assert.ok(mergeParents.includes(mergeSourceHead) && mergeParents.includes(localMergeHead), 'The GUI Merge retains both source histories.');
  assert.ok(readFileSync(path.join(repoPath, mergeFile), 'utf8').includes(mergeBranch), 'The GUI Merge brings in the source branch file.');
  assert.ok(readFileSync(path.join(repoPath, localMergeFile), 'utf8').includes(rebaseBranch), 'The GUI Merge preserves the current branch file.');
  const mergeSubject = runGit(['log', '-1', '--format=%s']);

  await ui.evaluate(`document.querySelector('.git-back-graph')?.click()`);
  await ui.waitUntil(`document.querySelector('.git-commit-list')?.textContent?.includes(${JSON.stringify(mergeSubject)})`, 10_000,
    'The Git GUI history displays the merge commit.');
  await ui.click('.git-commit-row:not(.git-wip-row)', 0);
  await ui.waitForVisible('.git-commit-detail select');
  await ui.fill('.git-commit-detail select', mergeParents[1]);
  assert.equal(await ui.evaluate<string>(`document.querySelector('.git-commit-detail select')?.value ?? ''`), mergeParents[1],
    'The Git GUI switches the selected Merge Parent.');
  await ui.waitUntil(`([...document.querySelectorAll('.git-commit-files button')].some((button) => button.textContent?.includes(${JSON.stringify(localMergeFile)})))`, 10_000,
    'The Git GUI reloads the commit file list for the selected Merge Parent.');
  const mergeDiffFile = localMergeFile;
  const mergeDiffIndex = await ui.evaluate<number>(`[...document.querySelectorAll('.git-commit-files button')].findIndex((button) => button.textContent?.includes(${JSON.stringify(mergeDiffFile)}))`);
  assert.ok(mergeDiffIndex >= 0, 'The selected merge parent exposes a file list for Diff review.');
  await ui.click('.git-commit-files button', mergeDiffIndex);
  const mergeDiffTab = await waitForNativeGitDiff(mergeDiffFile);
  try {
    const input = mergeDiffTab.input as vscode.TabInputTextDiff;
    const mergedBlob = execFileSync('git', ['cat-file', 'blob', `${mergeHead}:./${mergeDiffFile}`], { cwd: repoPath, windowsHide: true });
    assert.equal((await vscode.workspace.fs.readFile(input.original)).length, 0, 'the selected second parent does not contain the merged file');
    assert.deepEqual(Buffer.from(await vscode.workspace.fs.readFile(input.modified)), mergedBlob);
  } finally {
    await vscode.window.tabGroups.close(mergeDiffTab);
  }
  ui = await reopenAfterDiff();

  const pickFile = `gui-pick-${runId.replace(/[^a-z0-9-]/gi, '-')}.txt`;
  const pickMessage = `GUI pick target ${runId}`;
  await prepareExternalChange('external-pick-history', () => {
    writeFileSync(path.join(repoPath, pickFile), `${pickMessage}\n`, 'utf8');
    runGit(['add', '--', pickFile]);
    runGit(['commit', '-m', pickMessage]);
  });
  const pickSourceHead = runGit(['rev-parse', 'HEAD']);
  await ui.evaluate(`document.querySelector('.git-worktree-link')?.click()`);
  await ui.evaluate(`document.querySelector('.git-back-graph')?.click()`);
  const selectHistoryCommit = async (): Promise<void> => {
    await ui.waitUntil(`([...document.querySelectorAll('.git-commit-row')].some((row) => row.title?.endsWith('\\n' + ${JSON.stringify(pickSourceHead)})))`, 10_000,
      'The Git GUI history exposes the selected Cherry-pick/Revert source commit.');
    const clicked = await ui.evaluate<boolean>(`(() => { const row = [...document.querySelectorAll('.git-commit-row')].find((item) => item.title?.endsWith('\\n' + ${JSON.stringify(pickSourceHead)})); if (!row) return false; row.click(); return true; })()`);
    assert.ok(clicked, 'The source commit is selected from the actual Git GUI history list.');
    await ui.waitUntil(`document.querySelector('.git-commit-detail > code')?.textContent === ${JSON.stringify(pickSourceHead)}`, 10_000,
      'The Git GUI loads the selected commit detail.');
  };

  await selectHistoryCommit();
  await ui.click('.git-commit-actions button', 1);
  await ui.waitForVisible('.git-dialog');
  assert.equal(await ui.evaluate<string>(`document.querySelector('.git-dialog select[name="operation"]')?.value ?? ''`), 'revert',
    'The Git GUI dialog selects Revert when opened from the Revert action.');
  await submitGuiAction();
  assert.equal(existsSync(path.join(repoPath, pickFile)), false, 'Revert removes the selected commit file from the working tree.');
  assert.ok(runGit(['log', '-1', '--format=%s']).includes('Revert'), 'The GUI Revert records a new inverse commit.');
  const revertHead = runGit(['rev-parse', 'HEAD']);

  await selectHistoryCommit();
  await ui.click('.git-commit-actions button', 0);
  await ui.waitForVisible('.git-dialog');
  assert.equal(await ui.evaluate<string>(`document.querySelector('.git-dialog select[name="operation"]')?.value ?? ''`), 'cherryPick',
    'The Git GUI dialog selects Cherry-pick when opened from the Cherry-pick action.');
  await submitGuiAction();
  assert.equal(runGit(['rev-parse', 'HEAD^']), revertHead, 'Cherry-pick applies the selected source commit on top of the Revert commit.');
  assert.equal(readFileSync(path.join(repoPath, pickFile), 'utf8').replace(/\r\n/g, '\n'), `${pickMessage}\n`, 'Cherry-pick restores the selected commit content.');

  return {
    stashA: stashAfterA.trim(), stashPopLeavesOlderEntry: stashAfterPop.trim(),
    stashDropAndDiscardRecovery: recoveredStash.trim(),
    fetchRemoteMain: fetchedMain, pulledRemoteFile: remoteMarker,
    pullMergeHead: runGit(['log', '-1', '--format=%H %P %s']),
    interactiveRebase: { actions: rebaseActions, pauseAndContinue: true, resultingSubjects: rebasedSubjects },
    amend: { previousHead: headBeforeAmend, newHead: amendedHead, message: amendMessage, parent: parentBeforeAmend },
    forceWithLease: { pushedSha: forcePushSha },
    merge: { branch: mergeBranch, head: mergeHead, parents: mergeParents, parentDiff: { selectedParent: mergeParents[1], file: mergeDiffFile } },
    revertAndCherryPick: { sourceCommit: pickSourceHead, file: pickFile, revertAndReplay: true }
  };
}

async function exerciseUncertainForcePush(ui: WebviewCdp, repoPath: string, runId: string,
  promptRace: { beforeForcePush?: () => void }, actionTrace: TestGitActionTrace[]): Promise<Record<string, unknown>> {
  const runGit = (args: string[]) => execFileSync('git', args, { cwd: repoPath, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true }).trim();
  await ui.waitUntil(`document.querySelector('.git-push')?.disabled === false && document.querySelector('.git-refresh')?.disabled === false
    && !document.querySelector('.git-status-message .spinner')`, 15_000, 'The restored Repo finishes reading before the final uncertain-write check.');
  const branch = runGit(['branch', '--show-current']);
  assert.ok(branch, 'The uncertain-write fixture starts on a real local branch.');
  const target = `refs/heads/${branch}`;
  const localHeadBefore = runGit(['rev-parse', 'HEAD']);
  const remoteShaBefore = runGit(['ls-remote', 'origin', target]).split(/\s+/)[0];
  assert.ok(remoteShaBefore, 'The uncertain-write fixture has an existing remote branch for its lease.');
  const raceCommit = runGit(['commit-tree', runGit(['rev-parse', 'HEAD^{tree}']), '-p', localHeadBefore, '-m', `Concurrent remote update ${runId}`]);
  promptRace.beforeForcePush = () => runGit(['push', '--force', 'origin', `${raceCommit}:${target}`]);
  await ui.click('.git-push');
  await ui.waitForVisible('.git-dialog', 5_000);
  await ui.setChecked('.git-dialog input[name="force"]', true);
  // This check runs last: an uncertain terminal receipt deliberately keeps the
  // write lock. Extension tests cannot display the native confirmation prompt.
  await ui.click('.git-dialog button[type="submit"]');
  const uncertainLeaseExpression = `(() => {
    const operation = [...document.querySelectorAll('.operation-status.failed')].find(item => item.textContent?.includes('SHA')
      && [...item.querySelectorAll('button')].some(button => button.textContent?.trim() === '核對寫入結果'));
    return !!operation && !operation.querySelector('.spinner') && !!document.querySelector('.git-progress')?.textContent?.includes('結果待確認')
      && document.querySelector('.git-push')?.disabled === true && document.querySelector('.git-refresh')?.disabled === false;
  })()`;
  await ui.waitUntil(uncertainLeaseExpression, 30_000, 'A stale Force Push lease ends with an uncertain receipt, blocks writes and permits a read refresh.');
  const unknownLeaseState = await ui.evaluate(`({ progress: document.querySelector('.git-progress')?.textContent,
    writeBlocked: document.querySelector('.git-push')?.disabled === true,
    readAllowed: document.querySelector('.git-refresh')?.disabled === false })`);
  await ui.click('.notifications-trigger');
  const leaseRaceError = await ui.text('.notification-drawer');
  assert.ok(leaseRaceError?.includes('SHA'), `The Git GUI reports a remote SHA drift instead of overwriting it (${leaseRaceError ?? 'no error'}).`);
  await ui.click('.notification-drawer .drawer-heading button');
  const rejectedRemoteSha = runGit(['ls-remote', 'origin', target]).split(/\s+/)[0];
  const rejectedLocalHead = runGit(['rev-parse', 'HEAD']);
  assert.equal(rejectedRemoteSha, raceCommit, 'Force-with-lease preserves the concurrent remote update.');
  assert.equal(rejectedLocalHead, localHeadBefore, 'A rejected Force Push leaves the local branch unchanged.');

  const pushStarts = actionTrace.filter(event => event.phase === 'start' && event.action === 'push').length;
  const refreshTraceOffset = actionTrace.length;
  await ui.click('.git-refresh');
  const refreshDeadline = Date.now() + 10_000;
  while (!actionTrace.slice(refreshTraceOffset).some(event => event.phase === 'start' && event.action === 'refresh') && Date.now() < refreshDeadline) {
    await new Promise(resolve => setTimeout(resolve, 50));
  }
  assert.ok(actionTrace.slice(refreshTraceOffset).some(event => event.phase === 'start' && event.action === 'refresh'),
    'The real Git GUI dispatches a read refresh while the previous write remains uncertain.');
  await ui.waitUntil(uncertainLeaseExpression, 15_000, 'The read refresh completes while preserving the uncertain terminal receipt and its write lock.');
  assert.equal(actionTrace.filter(event => event.phase === 'start' && event.action === 'push').length, pushStarts,
    'Reading an uncertain result never resends its Push.');
  assert.equal(runGit(['ls-remote', 'origin', target]).split(/\s+/)[0], raceCommit, 'Read refresh preserves the concurrent remote update.');
  assert.equal(runGit(['rev-parse', 'HEAD']), localHeadBefore, 'Read refresh leaves the local branch unchanged.');
  return { ui: unknownLeaseState, terminalStatus: 'failed', effect: 'unknown', branch, localHeadBefore, remoteShaBefore,
    raceCommit, rejectedRemoteSha, rejectedLocalHead, rejectedRaceMessage: leaseRaceError, refreshAllowedWithoutResend: true,
    writeLockRetained: true, pushStartsUnchanged: true, confirmationValidation: 'separate-standalone-native-run' };
}

async function ensureGitInspectorVisible(ui: WebviewCdp): Promise<void> {
  if (!await ui.evaluate(`Boolean(document.querySelector('.git-inspector:not([inert])')?.getClientRects().length)`)) {
    await ui.waitForVisible('.git-right-toggle');
    await ui.click('.git-right-toggle');
  }
  await ui.waitForVisible('.git-inspector:not([inert])');
}

async function waitForGitState(repoPath: string, args: string[], matches: (output: string) => boolean, assertion: string, timeoutMs = 30_000): Promise<string> {
  const started = performance.now();
  let latest = '';
  while (performance.now() - started < timeoutMs) {
    try { latest = execFileSync('git', args, { cwd: repoPath, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }); }
    catch (error) { latest = error instanceof Error ? error.message : String(error); }
    if (matches(latest)) return latest;
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
  assert.fail(`${assertion} (last Git output: ${latest.trim() || '(empty)'})`);
}

async function waitForGitUiAction(ui: WebviewCdp): Promise<void> {
  await ui.waitForVisible('.git-progress', 10_000);
  await ui.waitForHidden('.git-progress', 30_000);
}

async function refreshGitGui(ui: WebviewCdp): Promise<void> {
  await ui.waitForProperty('.git-refresh', 'disabled', false, 15_000);
  await ui.click('.git-refresh');
  await ui.waitForVisible('.git-status-message .spinner', 10_000);
  await ui.waitForHidden('.git-status-message .spinner', 30_000);
  await ui.waitForProperty('.git-refresh', 'disabled', false, 15_000);
}

async function confirmWorkbenchDialog(page: Page, label: string): Promise<boolean> {
  const dialog = page.locator('.monaco-dialog-box');
  try { await dialog.waitFor({ state: 'visible', timeout: 5_000 }); }
  catch {
    const diagnostic = await page.evaluate(() => ({
      title: document.title,
      visibleDialogText: [...document.querySelectorAll('[role="dialog"], .monaco-dialog-box, .monaco-dialog')]
        .filter((element) => (element as HTMLElement).offsetParent !== null)
        .map((element) => ({ className: (element as HTMLElement).className, text: element.textContent?.slice(0, 1200) ?? '' })),
      bodyTextEnd: document.body.innerText.slice(-1600)
    })).catch((error: unknown) => ({ error: error instanceof Error ? error.message : String(error) }));
    const reportPath = process.env.GLW_LOCAL_GIT_GUI_REPORT;
    if (reportPath) {
      const evidenceRoot = path.dirname(reportPath);
      mkdirSync(path.join(evidenceRoot, 'screenshots'), { recursive: true });
      await page.screenshot({ path: path.join(evidenceRoot, 'screenshots', `${label.toLocaleLowerCase('en-US')}-native-confirmation.png`) }).catch(() => undefined);
      writeFileSync(path.join(evidenceRoot, `${label.toLocaleLowerCase('en-US')}-native-confirmation-debug.json`), `${JSON.stringify(diagnostic, null, 2)}\n`, 'utf8');
    }
    return false;
  }
  await dialog.getByRole('button', { name: label, exact: true }).click();
  return true;
}
