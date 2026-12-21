import assert from 'node:assert/strict';
import test from 'node:test';
import { JSDOM, VirtualConsole } from 'jsdom';
import { describeAction } from '../../out/src/workspace/actionPolicy.js';
import { bmadUiSnapshot, bmadWorkspaceSnapshot } from '../fixtures/bmad-ui.mjs';
import { webviewBundle } from './webview-bundle.mjs';

const { html, mount: mountBundle } = await webviewBundle('dashboard');
const copy = value => JSON.parse(JSON.stringify(value));
const requestShape = ({ operationId, operationScope, hostSessionId, scopeEpoch, projectRevision, ...request }) => copy(request);

async function mount(t, initial = bmadWorkspaceSnapshot(), saved = { mode: 'bmad' }) {
  const errors = [], requests = [];
  const virtualConsole = new VirtualConsole();
  virtualConsole.on('jsdomError', error => errors.push(error.stack ?? error.message));
  const dom = new JSDOM(html, { url: 'https://bmad-dashboard.example.test', runScripts: 'outside-only', pretendToBeVisual: true, virtualConsole });
  dom.window.addEventListener('error', event => errors.push(event.error?.stack ?? event.message));
  t.after(() => { dom.window.close(); assert.deepEqual(errors, []); });
  let state = saved, revision = 0;
  dom.window.acquireVsCodeApi = () => ({ getState: () => state, setState: value => { state = copy(value); }, postMessage: request => {
    requests.push(request);
    if (request.operationId) queueMicrotask(() => dom.window.dispatchEvent(new dom.window.MessageEvent('message', { data: {
      type: 'operationChanged', operation: { ...describeAction(request, { scopeRevision: request.operationScope }),
        requestId: request.operationId, scopeRevision: request.operationScope, hostSessionId: 'bmad-test-host', revision: ++revision,
        label: '測試操作', status: 'succeeded', phase: '已完成', startedAt: Date.now(), finishedAt: Date.now() }
    } })));
  } });
  const tick = async () => { await new Promise(resolve => dom.window.requestAnimationFrame(() => dom.window.requestAnimationFrame(resolve))); };
  const sendSnapshot = async snapshot => { dom.window.dispatchEvent(new dom.window.MessageEvent('message', { data: { type: 'snapshot', snapshot } })); await tick(); };
  await mountBundle(dom.window); await tick();
  assert.equal(requests[0]?.type, 'ready');
  await sendSnapshot(initial); await tick();
  const document = dom.window.document;
  const button = text => [...document.querySelectorAll('.bmad-panel button')].find(item => item.textContent.trim() === text || item.getAttribute('aria-label') === text);
  const click = async text => { const item = button(text); assert.ok(item, `Missing BMAD button ${text}`); item.click(); await tick(); };
  return { dom, document, requests, tick, sendSnapshot, click, button, get saved() { return state; } };
}

test('dashboard directs BMAD installation to WorkflowKit before GitLab login', async t => {
  const data = bmadWorkspaceSnapshot();
  Object.assign(data.bmad, { version: undefined, compatibility: 'unknown', catalogSource: 'guidance', currentCandidates: [], stories: [], recommendations: [] });
  data.bmad.steps.forEach(step => { step.artifacts = []; step.status = 'not-observed'; });
  data.bmad.installation = { state: 'missing', reason: '請在設定安裝 WorkflowKit。' };
  data.bmad.codex = { state: 'missing', skills: [], reason: '尚未偵測 Codex Skills。' };
  const view = await mount(t, data);
  assert.ok(view.document.querySelector('.page[data-mode="bmad"] .bmad-panel'));
  assert.equal(view.document.querySelector('.bmad-panel h1').textContent, 'BMAD 使用指南');
  assert.equal(view.document.querySelector('#bmad-tab-start').getAttribute('aria-selected'), 'true');
  assert.equal(view.document.querySelector('.page .empty-state'), null);
  assert.ok(view.document.querySelector('.bmad-prompt-form'));
  assert.equal(view.button('複製 BMAD 提示詞').disabled, true);
  assert.doesNotMatch(view.document.querySelector('.bmad-panel').textContent, /npx bmad-method|官方安裝教學/);
  await view.click('開啟終端機');
  assert.deepEqual(requestShape(view.requests.findLast(item => item.type === 'openBmadTerminal')),
    { type: 'openBmadTerminal', revision: data.bmad.revision });
  await view.click('開啟 WorkflowKit 設定');
  assert.equal(view.document.activeElement?.getAttribute('data-settings-section'), 'workflowkit');
  assert.equal(view.document.querySelector('details.tool-settings').open, true);
  assert.ok(view.document.querySelector('.tool-drawer'));
  assert.equal(view.requests.some(item => ['connect', 'installWorkflowKit', 'copyBmadPrompt', 'openCodexTerminal'].includes(item.type)), false);
});


test('task drafts and copy requests stay associated with the selected root', async t => {
  const rootA = 'C:/專案/服務 A', rootB = 'C:/專案/服務 B';
  const view = await mount(t, bmadWorkspaceSnapshot(rootA));
  await view.click('開始使用');
  let input = view.document.querySelector('#bmad-requirement');
  input.value = '第一個需求\n檢查畫面'; input.dispatchEvent(new view.dom.window.Event('input', { bubbles: true })); await view.tick();
  await view.click('複製 BMAD 提示詞');
  assert.deepEqual(requestShape(view.requests.findLast(item => item.type === 'copyBmadCommand')),
    { type: 'copyBmadCommand', command: 'task', requirement: '第一個需求\n檢查畫面', revision: bmadUiSnapshot(rootA).revision });
  await view.sendSnapshot(bmadWorkspaceSnapshot(rootB)); await view.click('開始使用');
  input = view.document.querySelector('#bmad-requirement'); assert.equal(input.value, '');
  input.value = '第二個需求'; input.dispatchEvent(new view.dom.window.Event('input', { bubbles: true })); await view.tick();
  await view.sendSnapshot(bmadWorkspaceSnapshot(rootA));
  assert.equal(view.document.querySelector('#bmad-requirement').value, '第一個需求\n檢查畫面');
  assert.equal(view.saved.bmadUiByRoot['project-root:' + rootB.toLowerCase()].requirement, '第二個需求');
});

test('settings shows the observed external BMAD version without claiming kit ownership', async t => {
  const data = bmadWorkspaceSnapshot();
  data.bmad.version = '7.2.0';
  const installed = { status: 'installed', version: '1.3.1', bmadMode: 'external', integrity: 'verified', interfaceCompatibility: 'compatible' };
  data.workflowKit = installed; data.workflowKitInstallTarget.state = installed;
  const view = await mount(t, data);
  await view.click('開始使用'); await view.click('開啟 WorkflowKit 設定');
  assert.ok(view.document.querySelector('.tool-drawer').textContent.includes(
    'BMAD：外部安裝（保留，由使用者管理） · v' + data.bmad.version
  ));
});

test('BMAD runs the current validated request in Codex CLI only after the user selects Execute', async t => {
  const data = bmadWorkspaceSnapshot(), view = await mount(t, data);
  await view.click('開始使用');
  const form = view.document.querySelector('.bmad-prompt-form');
  const execute = [...form.querySelectorAll('button')].find(button => button.textContent === '在 Codex Chat 開啟');
  assert.equal(execute.disabled, true);
  const input = form.querySelector('#bmad-requirement');
  input.value = '實作付款驗證\n保留測試證據'; input.dispatchEvent(new view.dom.window.Event('input', { bubbles: true })); await view.tick();
  assert.equal(view.requests.some(request => request.type === 'openCodexChatDraft'), false);
  assert.equal(execute.disabled, false);
  execute.click(); await view.tick();
  const commands = view.requests.filter(request => request.type === 'openCodexChatDraft');
  assert.deepEqual(commands.map(requestShape), [{
    type: 'openCodexChatDraft', source: { kind: 'bmad', request: { command: 'task', requirement: input.value, revision: data.bmad.revision } }
  }]);
  assert.equal(view.requests.some(request => request.type === 'copyBmadCommand'), false);
});

test('dashboard sends native command identity and exact revision while leaving observed progress unchanged', async t => {
  const data = bmadWorkspaceSnapshot(); const view = await mount(t, data);
  assert.equal(view.document.querySelector('.bmad-progress-details').open, false);
  view.document.querySelector('.bmad-current-card button').click(); await view.tick();
  assert.deepEqual(requestShape(view.requests.findLast(item => item.type === 'copyBmadCommand')),
    { type: 'copyBmadCommand', command: 'skill', skill: 'bmad-build', stepId: 'build', storyId: data.bmad.stories[0].id, revision: data.bmad.revision });
  await view.click('開啟產物');
  assert.deepEqual(requestShape(view.requests.findLast(item => item.type === 'openBmadArtifact')),
    { type: 'openBmadArtifact', stepId: 'build', path: data.bmad.steps.find(step => step.id === 'build').artifacts[0].path, revision: data.bmad.revision });
  assert.match(view.document.querySelector('.bmad-artifact .bmad-status-badge').textContent, /進行中/);
  assert.equal(view.button('確認這份產物已完成'), undefined); assert.equal(view.button('撤銷人工確認'), undefined);
  assert.equal(view.requests.some(item => ['confirmBmadArtifact', 'revokeBmadConfirmation'].includes(item.type)), false);
  await view.click('重新偵測');
  assert.deepEqual(requestShape(view.requests.findLast(item => item.type === 'refreshBmad')), { type: 'refreshBmad' });
});

test('dashboard applies live native evidence without discarding task selection or parallel positions', async t => {
  const data = bmadWorkspaceSnapshot(); const view = await mount(t, data);
  await view.click('我想做什麼'); view.document.querySelector('[data-task-id="spec"]').click(); await view.tick();
  const updated = copy(data); updated.bmad.revision = 'revision-after-write';
  updated.bmad.observation = { state: 'watching', lastSuccessfulAt: '2026-10-18T09:01:00Z' };
  const artifact = updated.bmad.steps.find(step => step.id === 'build').artifacts[0];
  Object.assign(artifact, { status: 'complete', nativeStatus: 'done', stage: 'Build 已完成', reason: '原生文件標示 done。', marker: 'status: done' });
  await view.sendSnapshot(updated);
  assert.equal(view.document.querySelector('#bmad-tab-capabilities').getAttribute('aria-selected'), 'true');
  assert.equal(view.document.querySelector('[data-task-id="spec"]').getAttribute('aria-pressed'), 'true');
  assert.ok(view.document.querySelector('.bmad-observation time[datetime="2026-10-18T09:01:00Z"]'));
  await view.click('目前進度');
  assert.match(view.document.querySelector('.bmad-artifact').textContent, /原生狀態已完成/);
  assert.equal(view.document.querySelectorAll('.bmad-current-card').length, 2);
  await view.click('開啟產物'); assert.equal(view.requests.findLast(item => item.type === 'openBmadArtifact').revision, 'revision-after-write');
});

test('dashboard persists section, task and collapsed catalog choices independently per project', async t => {
  const rootA = 'C:/專案/服務 A', rootB = 'C:/專案/服務 B';
  const view = await mount(t, bmadWorkspaceSnapshot(rootA));
  await view.click('我想做什麼'); view.document.querySelector('[data-task-id="product"]').click(); await view.tick();
  view.document.querySelector('.bmad-catalog-toggle').click(); await view.tick();
  view.document.querySelector('[data-step-id="prd"]').click(); await view.tick();
  view.document.getElementById('bmad-phase-solutioning').click(); await view.tick();
  assert.equal(view.saved.bmadUiByRoot['project-root:' + rootA.toLowerCase()].selectedTaskId, 'product');
  assert.equal(view.saved.bmadUiByRoot['project-root:' + rootA.toLowerCase()].showCatalog, true);
  await view.sendSnapshot(bmadWorkspaceSnapshot(rootB)); await view.click('開始使用');
  assert.equal(view.saved.bmadUiByRoot['project-root:' + rootB.toLowerCase()].selectedSection, 'start');
  await view.sendSnapshot(bmadWorkspaceSnapshot(rootA));
  assert.equal(view.document.querySelector('#bmad-tab-capabilities').getAttribute('aria-selected'), 'true');
  assert.equal(view.document.querySelector('[data-task-id="product"]').getAttribute('aria-pressed'), 'true');
  assert.equal(view.document.querySelector('[data-step-id="prd"]').getAttribute('aria-pressed'), 'true');
  assert.equal(view.document.getElementById('bmad-phase-solutioning').getAttribute('aria-expanded'), 'false');
  const reopened = await mount(t, bmadWorkspaceSnapshot(rootA, bmadUiSnapshot(rootA)), view.saved);
  assert.equal(reopened.document.querySelector('.bmad-step-detail h3').textContent, '建立或檢查 PRD');
  assert.equal(reopened.document.querySelector('.bmad-catalog-toggle').getAttribute('aria-expanded'), 'true');
});
