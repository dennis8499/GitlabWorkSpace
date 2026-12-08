/* global window, document, getComputedStyle */
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import ts from 'typescript';
import { chromium } from 'playwright-core';
import { createWebviewCsp } from '../../out/src/webviewSecurity.js';
import { readWebviewAssets, webviewAssetPaths } from '../../scripts/webview-assets.mjs';

const root = fileURLToPath(new URL('../../', import.meta.url));
async function assetsForTest() {
  if (process.env.GITLAB_WORKSPACE_UI_SOURCE !== '1') return readWebviewAssets(path.join(root, 'resources/issue-webview'));
  const { build } = await import('vite');
  const result = await build({ configFile: path.join(root, 'vite.dashboard.config.mjs'), logLevel: 'silent', build: { write: false, emptyOutDir: false } });
  const files = new Map(result.output.map(item => [item.fileName, Buffer.from(item.type === 'chunk' ? item.code : item.source)]));
  for (const name of webviewAssetPaths(JSON.parse(files.get('asset-manifest.json').toString()))) assert.ok(files.has(name), `Missing emitted asset ${name}`);
  return files;
}

test('lazy feature chunks preserve navigation, retry and native modal behavior', { timeout: 60000 }, async t => {
  const assets = await assetsForTest();
  const manifest = JSON.parse(assets.get('asset-manifest.json').toString());
  const featureFile = name => {
    const entry = Object.entries(manifest).find(([key]) => key.endsWith('/' + name + '.tsx') || key === name + '.tsx');
    assert.ok(entry, `Missing lazy manifest entry ${name}`); return entry[1].file;
  };
  const source = await readFile(path.join(root, 'test/behavior/dashboard.test.mjs'), 'utf8');
  const ast = ts.createSourceFile('fixtures.mjs', source, ts.ScriptTarget.Latest, true, ts.ScriptKind.JS);
  const functions = ast.statements.filter(node => ts.isFunctionDeclaration(node) && ['project', 'snapshot'].includes(node.name?.text)).map(node => node.getText(ast));
  assert.equal(functions.length, 2);
  const initial = new Function(functions.join('\n') + '; return snapshot("dashboard");')();
  const browser = await chromium.launch({ headless: true, ...(process.env.CHROME_PATH ? { executablePath: process.env.CHROME_PATH } : { channel: 'chrome' }) });
  t.after(() => browser.close());
  const context = await browser.newContext({ viewport: { width: 1280, height: 900 }, reducedMotion: 'no-preference' });
  const page = await context.newPage(), requested = [], violations = [], errors = [];
  let blocked = featureFile('BmadPanel'), delayed = featureFile('SkillsGuide'), release;
  const delay = new Promise(resolve => { release = resolve; });
  page.on('pageerror', error => errors.push(String(error)));
  await page.route('**/*', async route => {
    const url = new URL(route.request().url()), name = url.pathname.slice(1);
    if (url.hostname !== '127.0.0.1' || !assets.has(name)) { violations.push(url.origin); await route.abort(); return; }
    requested.push(name);
    if (name === blocked) { blocked = undefined; await route.abort(); return; }
    if (name === delayed) { delayed = undefined; await delay; }
    let body = assets.get(name);
    if (name === 'dashboard.html') body = body.toString().replace('<head>', `<head><meta http-equiv="Content-Security-Policy" content="${createWebviewCsp("'self'", 'lazy-test', 'dashboard')}">`).replace(/<script\b/g, '<script nonce="lazy-test"');
    const types = { '.js': 'application/javascript', '.css': 'text/css', '.ttf': 'font/ttf', '.json': 'application/json', '.wasm': 'application/wasm' };
    await route.fulfill({ body, contentType: types[path.extname(name)] ?? 'text/html' });
  });
  await page.addInitScript(initial => {
    window.lazyRequests = []; window.lazyCsp = []; window.lazySaved = {};
    window.addEventListener('securitypolicyviolation', event => window.lazyCsp.push(event.violatedDirective));
    const send = data => window.dispatchEvent(new MessageEvent('message', { data }));
    window.acquireVsCodeApi = () => ({ getState: () => window.lazySaved, setState: value => { window.lazySaved = value; }, postMessage: message => {
      window.lazyRequests.push(message);
      if (message.type === 'ready') queueMicrotask(() => send({ type: 'snapshot', snapshot: initial }));
      if (message.type === 'gitReady') queueMicrotask(() => send({ type: 'gitRepositories', available: true, repositories: [], revision: 1 }));
    } });
  }, initial);
  await page.goto('http://127.0.0.1:7878/dashboard.html');
  await page.locator('.home-dashboard').waitFor();
  assert.ok(requested.some(name => name.endsWith('.wasm')), 'the packaged dashboard initialized its WASM core');
  const gitWasm = [...assets.keys()].find(name => name.endsWith('git_graph_view_bg.wasm'));
  const accountWasm = [...assets.keys()].find(name => name.endsWith('account_panel_view_bg.wasm'));
  const graphWasm = 'issue_graph_layout_bg.wasm';
  const relationsWasm = 'issue_panel_view_bg.wasm';
  const codexWasm = 'codex_runs_view_bg.wasm';
  assert.ok(gitWasm);
  assert.ok(accountWasm);
  assert.ok(!requested.includes(gitWasm), 'home does not load the Git renderer');
  assert.ok(!requested.includes(accountWasm), 'home does not load the account renderer');
  for (const asset of [graphWasm, relationsWasm, codexWasm]) {
    assert.ok(assets.has(asset));
    assert.ok(!requested.includes(asset), `home does not load ${asset}`);
  }
  const featureNames = ['IssueGraph', 'IssueRelationsView', 'GitControlPanel', 'SkillsGuide', 'BmadPanel', 'AccountPanel', 'CodexCliRunView'];
  for (const name of featureNames) assert.equal(requested.includes(featureFile(name)), false, `Home must not load ${name}`);
  let generation = 0;
  const send = data => page.evaluate(data => window.dispatchEvent(new MessageEvent('message', { data })), data);
  const navigate = mode => send({ type: 'hostNavigation', generation: ++generation, values: { mode } });

  await t.test('opening account settings loads its Rust renderer without issuing an account mutation', async () => {
    await send({ type: 'openAccountManager', intent: { id: 'lazy-account-settings', startLogin: false } });
    const dialog = page.getByRole('dialog', { name: '帳號與連線' });
    await dialog.locator('.accounts-panel').waitFor();
    assert.equal(requested.filter(name => name === accountWasm).length, 1);
    assert.ok(!requested.includes(gitWasm));
    const mutations = await page.evaluate(() => window.lazyRequests.filter(request =>
      ['addAccount', 'switchAccount', 'disconnect', 'removeAccount'].includes(request.type)));
    assert.deepEqual(mutations, []);
    await dialog.getByRole('button', { name: '關閉', exact: true }).click();
    await dialog.waitFor({ state: 'hidden' });
  });

  await t.test('opening Git loads its Rust renderer on demand', async () => {
    await navigate('git');
    await page.locator('.git-workbench').waitFor();
    assert.equal(requested.filter(name => name === gitWasm).length, 1);
    await navigate('dashboard');
    await page.locator('.home-dashboard').waitFor();
  });

  await t.test('the Issue graph and relation editor load their own WASM modules on demand', async () => {
    await navigate('developer');
    await page.getByRole('button', { name: '圖譜', exact: true }).click();
    const issue = initial.issues[0], id = `project:${issue.project_id}:issue:${issue.iid}`;
    await send({ type: 'snapshot', snapshot: { ...initial, activeMode: 'developer', issueGraph: {
      connectedScope: initial.connectedScope, status: 'ready', roots: [id],
      nodes: [{ id, kind: 'issue', title: issue.title, state: issue.state, iid: String(issue.iid),
        namespacePath: initial.projects[0].path_with_namespace, projectId: issue.project_id, isRoot: true,
        sourceIds: [], labels: [], assignees: [], boardIds: [], assignedToMe: true, relationsStatus: 'ready' }],
      edges: [], boardIssueIds: {}, boardStatus: {}, errors: [], updatedAt: Date.now()
    } } });
    const node = page.locator('.graph-node');
    await node.waitFor();
    assert.equal(requested.filter(name => name === graphWasm).length, 1);
    assert.ok(!requested.includes(relationsWasm));
    await node.focus();
    await page.keyboard.press('Enter');
    await page.locator('.issue-relation-editor').waitFor();
    assert.equal(requested.filter(name => name === relationsWasm).length, 1);
    await navigate('dashboard');
    await page.locator('.home-dashboard').waitFor();
  });

  await t.test('a delayed feature never restores an obsolete page', async () => {
    await navigate('sa'); await page.locator('.lazy-feature').waitFor();
    await navigate('dashboard'); release(); await page.locator('.home-dashboard').waitFor();
    await page.waitForFunction(() => document.querySelector('.page')?.dataset.mode === 'dashboard');
    await navigate('sa'); await page.locator('.skills-guide').waitFor();
    assert.equal(requested.filter(name => name === featureFile('SkillsGuide')).length, 1);
  });
  await t.test('a failed chunk can be retried without replaying business actions', async () => {
    await navigate('bmad'); await page.getByRole('button', { name: '重試載入BMAD' }).waitFor();
    const before = await page.evaluate(() => window.lazyRequests.length);
    await page.getByRole('button', { name: '重試載入BMAD' }).click();
    await page.locator('.bmad-panel').waitFor({ timeout: 5000 });
    assert.equal(await page.evaluate(() => window.lazyRequests.length), before);
  });
  await t.test('the Codex run renderer loads when there is a run and forwards its identity', async () => {
    assert.ok(!requested.includes(codexWasm));
    await send({ type: 'snapshot', snapshot: { ...initial, activeMode: 'bmad', codexCliRuns: [{
      runId: 'lazy-codex-run', title: '本機工作', state: 'running', source: 'bmad', terminalAvailable: true
    }] } });
    await page.getByRole('button', { name: '查看 本機工作 終端' }).click();
    assert.equal(requested.filter(name => name === codexWasm).length, 1);
    const request = await page.evaluate(() => window.lazyRequests.findLast(request => request.type === 'showCodexCliTerminal'));
    assert.equal(request?.runId, 'lazy-codex-run');
  });
  await t.test('HTML dialog uses the top layer and follows the VS Code reduce-motion class', async () => {
    await navigate('dashboard');
    await page.locator('.settings-trigger').focus();
    await send({ type: 'openSettings' });
    const dialog = page.locator('dialog.native-dialog'); await dialog.waitFor();
    assert.equal(await dialog.evaluate(element => element.matches(':modal')), true);
    await page.evaluate(() => document.body.classList.add('vscode-reduce-motion'));
    await page.waitForFunction(() => document.querySelector('dialog.native-dialog[open]')?.dataset.presence === 'entered');
    assert.equal(await dialog.evaluate(element => getComputedStyle(element).animationName), 'none');
    await page.keyboard.press('Escape'); await dialog.waitFor({ state: 'detached' });
    await page.waitForFunction(() => document.activeElement?.classList.contains('settings-trigger'));
  });
  assert.deepEqual(violations, []); assert.deepEqual(await page.evaluate(() => window.lazyCsp), []); assert.deepEqual(errors, []);
});
