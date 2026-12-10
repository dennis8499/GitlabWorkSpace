import assert from 'node:assert/strict';
import { readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import type * as VSCode from 'vscode';
import { chromium } from 'playwright-core';
import { observeGitLabApi, type ApiMetric } from './liveApiMetrics';

export async function runStartupDiagnostic(vscode: typeof VSCode): Promise<void> {
  const baseUrl = process.env.GLW_LIVE_BASE_URL!;
  const scenario = process.env.GLW_LIVE_STARTUP_DIAGNOSTIC;
  const priming = process.env.GLW_LIVE_PRIME_PROFILE === '1';
  const token = process.env.GLW_LIVE_TOKEN;
  const reportPath = process.env.GLW_LIVE_REPORT!;
  const originalFetch = globalThis.fetch;
  const measurements: Array<{ stage: string; elapsedMs: number; rss: number; heapUsed: number; external: number; arrayBuffers: number }> = [];
  let apiMetrics: ApiMetric[] = [];
  let browser: Awaited<ReturnType<typeof chromium.connectOverCDP>> | undefined;
  try {
    assert.equal(new URL(baseUrl).hostname, '127.0.0.1');
    assert.ok(scenario === 'resume' || scenario === 'fresh-login');
    assert.equal(vscode.version, process.env.GLW_LIVE_VSCODE_VERSION);
    const extension = vscode.extensions.getExtension('local-dev.gitlab-workspace');
    assert.ok(extension, 'The actual VSIX is available.');
    assert.equal(extension.packageJSON.version, process.env.GLW_LIVE_EXPECTED_VERSION);
    const fixture = JSON.parse(readFileSync(process.env.GLW_LIVE_MANIFEST!, 'utf8')) as {
      group: { id: number; fullPath: string }; resources: { projects: Array<{ path: string }> };
    };
    assert.equal(fixture.group.fullPath, process.env.GLW_LIVE_GROUP_PATH);
    const repoPaths = fixture.resources.projects.map((repo) => repo.path);
    const launched = Number(process.env.GLW_LIVE_COLD_STARTED_AT);
    assert.ok(Number.isFinite(launched));
    const capture = (stage: string) => {
      const { rss, heapUsed, external, arrayBuffers } = process.memoryUsage();
      measurements.push({ stage, elapsedMs: Date.now() - launched, rss, heapUsed, external, arrayBuffers });
    };
    const { fetch: recordFetch, metrics } = observeGitLabApi(baseUrl, originalFetch);
    apiMetrics = metrics;
    globalThis.fetch = recordFetch;
    const activationAlreadyStarted = extension.isActive;
    capture('before-activation');
    await extension.activate();
    capture('activated');

    browser = await chromium.connectOverCDP(`http://127.0.0.1:${Number(process.env.GLW_LIVE_CDP_PORT)}`, { timeout: 25_000 });
    const page = browser.contexts().flatMap((context) => context.pages()).find((candidate) => /workbench\.html|vscode-file:/.test(candidate.url()));
    assert.ok(page, 'The isolated VS Code workbench is available.');
    if (priming || scenario === 'fresh-login') {
      assert.ok(token, 'The isolated login has a disposable credential.');
      await Promise.all([vscode.commands.executeCommand('gitlabWorkspace.connect'), (async () => {
        const quickInput = page.locator('.quick-input-widget:visible');
        const url = quickInput.locator('input[type="text"]');
        await url.fill(baseUrl, { timeout: 20_000 });
        await url.press('Enter');
        const credential = quickInput.locator('input[type="password"]');
        await credential.fill(token, { timeout: 20_000 });
        await credential.press('Enter');
      })()]);
      process.env.GLW_LIVE_TOKEN = '';
      assert.ok(metrics.some((item) => item.path === 'user' && item.status === 200), 'The normal login verified the credential.');
      capture('signed-in');
      await vscode.commands.executeCommand('gitlabWorkspace.selectGroup', { id: fixture.group.id });
    } else {
      assert.ok(!token, 'The restarted window obtains the credential from the saved profile.');
    }

    const webview = page.frameLocator('iframe.webview').frameLocator('iframe#active-frame');
    await Promise.all([vscode.commands.executeCommand('gitlabWorkspace.openCloneMode'), (async () => {
      const gitLabProjects = webview.locator('.project-tabs').getByRole('button', { name: 'GitLab 專案', exact: true });
      await gitLabProjects.waitFor({ timeout: 20_000 });
      if (!await gitLabProjects.evaluate((button) => button.classList.contains('primary'))) await gitLabProjects.click({ timeout: 30_000 });
      await webview.locator('.workspace-tasks .page-heading').getByText(fixture.group.fullPath, { exact: true }).waitFor({ timeout: 60_000 });
      capture('account-and-group-ready');
      await webview.locator('.clone-list-column').getByText(`${repoPaths.length} 個 Repo`, { exact: true }).waitFor({ timeout: 120_000 });
      await webview.locator('.clone-list-column').getByText(repoPaths.at(-1)!, { exact: true }).waitFor({ timeout: 20_000 });
      capture('project-list-ready');
    })()]);

    if (!priming) {
      const git = vscode.extensions.getExtension<{ getAPI(version: 1): { repositories: { rootUri: VSCode.Uri }[] } }>('vscode.git');
      const normalize = (value: string) => process.platform === 'win32' ? value.toLocaleLowerCase('en-US') : value;
      const expected = repoPaths.map((repo) => normalize(path.resolve(process.env.GLW_LIVE_WORKSPACE_ROOT!, path.posix.basename(repo))));
      const deadline = performance.now() + 120_000;
      for (;;) {
        const roots = git?.isActive ? git.exports?.getAPI(1).repositories ?? [] : [];
        const actual = new Set(roots.map((repo) => normalize(path.resolve(repo.rootUri.fsPath))));
        if (expected.every((repo) => actual.has(repo))) break;
        assert.ok(performance.now() < deadline, 'Native Git discovers the full fixture inventory.');
        await new Promise((resolve) => setTimeout(resolve, 100));
      }
      capture('git-inventory-ready');
    }
    writeFileSync(reportPath, JSON.stringify({
      schema: 'GitLabWorkspaceLiveExtensionEvidence/v1', mode: 'startup-diagnostic', status: 'PASS',
      environment: process.env.GLW_LIVE_ENVIRONMENT, startupScenario: scenario, vscodeVersion: vscode.version,
      expectedGitLabVersion: process.env.GLW_LIVE_EXPECTED_GITLAB_VERSION, selectedGroup: fixture.group.fullPath, activationAlreadyStarted, priming,
      testedArtifact: { vsix: process.env.GLW_LIVE_VSIX, sha256: process.env.GLW_LIVE_VSIX_SHA256, version: extension.packageJSON.version },
      fixture: { runId: process.env.GLW_LIVE_RUN_ID, expectedRepoCount: repoPaths.length }, measurements, api: metrics
    }, null, 2) + '\n', 'utf8');
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    writeFileSync(reportPath, JSON.stringify({ status: 'FAIL', error: token ? message.replaceAll(token, '[redacted]') : message,
      measurements, api: apiMetrics }, null, 2) + '\n', 'utf8');
  } finally {
    process.env.GLW_LIVE_TOKEN = '';
    globalThis.fetch = originalFetch;
    try { await browser?.close(); }
    finally { await vscode.commands.executeCommand('workbench.action.quit'); }
  }
}
