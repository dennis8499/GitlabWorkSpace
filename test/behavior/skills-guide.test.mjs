import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import { JSDOM, VirtualConsole } from 'jsdom';

import { webviewBundle } from './webview-bundle.mjs';
const { html, mount: mountBundle } = await webviewBundle('dashboard');
const { version } = JSON.parse(await readFile(new URL('../../package.json', import.meta.url), 'utf8'));

function snapshot(profile, features) {
  const groupRoot = 'C:/工作區 with spaces';
  const repo = { name: 'service', path: `${groupRoot}/service`, matched: profile === 'group' };
  const root = profile === 'group' ? groupRoot : repo.path;
  const capabilities = features ?? ['merge-repo'];
  const installed = { status: 'installed', version, profile, capabilities, upstreamVersions: { 'merge-reviewer': '0.12.1' } };
  return {
    connected: profile === 'group', baseUrl: profile === 'group' ? 'https://gitlab.example.test' : undefined,
    currentUser: profile === 'group' ? { id: 1, name: 'Tester' } : undefined,
    group: profile === 'group' ? { id: 2, name: 'Team', full_path: 'team' } : undefined,
    groups: [], projects: [], issues: [], mergeRequests: [], groupMilestones: [], groupIssueBoards: [],
    groupRoot: profile === 'group' ? root : undefined,
    localRepositories: {}, projectLocalRepositories: {}, projectMembers: [], timers: [], tools: [],
    activeMode: 'sa', connectedScope: profile === 'group' ? 'group-scope' : undefined, instanceUserScope: 'tester',
    workflowKit: installed, workflowKitInstallTarget: { root, manual: false, profile, state: installed },
    workflowKitReleases: [], workflowKitSource: 'github', busy: false,
    skillsContext: { mode: profile, root, revision: `${profile}-revision`, installed, availableFeatures: capabilities,
      repositories: [repo], reviewerRepositories: [repo], groupMatch: { status: profile === 'group' ? 'matched' : 'unverified',
        root: profile === 'group' ? root : undefined, repositories: [repo] } }
  };
}

async function mount(t, profile, saved, features, initialSnapshot = snapshot(profile, features), autoReviewerCapabilities = true) {
  const errors = [];
  const virtualConsole = new VirtualConsole();
  virtualConsole.on('jsdomError', error => errors.push(error.stack ?? error.message));
  const dom = new JSDOM(html, { url: 'https://skills.example.test', runScripts: 'outside-only', pretendToBeVisual: true, virtualConsole });
  t.after(() => { dom.window.close(); assert.deepEqual(errors, []); });
  dom.window.addEventListener('error', event => errors.push(event.error?.stack ?? event.message));
  const requests = [];
  let state = saved ?? { mode: 'sa' };
  let holdOperations = false;
  dom.window.acquireVsCodeApi = () => ({ postMessage: request => {
    requests.push(request);
    if (request.type === 'loadReviewerCapabilities' && autoReviewerCapabilities) queueMicrotask(() => dom.window.dispatchEvent(new dom.window.MessageEvent('message', {
      data: { type: 'reviewerCapabilities', revision: request.revision, requestId: request.requestId, tool: request.tool,
        capabilities: initialSnapshot.skillsContext?.reviewerCapabilities?.[request.tool],
        launchV2: initialSnapshot.skillsContext?.launchV2,
        noFetchSupported: initialSnapshot.skillsContext?.reviewerNoFetchSupported }
    })));
    if (request.operationId && !holdOperations) queueMicrotask(() => dom.window.dispatchEvent(new dom.window.MessageEvent('message', {
      data: { type: 'operationChanged', operation: { requestId: request.operationId, scopeRevision: request.operationScope,
        resourceKey: request.type === 'copySkillGuidePrompt' ? `skill:${request.featureId}` : 'skills', action: request.type,
        label: '準備提示詞', phase: '已完成', status: 'succeeded', startedAt: Date.now() } }
    })));
  }, getState: () => state,
    setState: value => { state = JSON.parse(JSON.stringify(value)); } });
  await mountBundle(dom.window);
  const tick = async () => {
    await new Promise(resolve => dom.window.requestAnimationFrame(() => dom.window.requestAnimationFrame(resolve)));
    await new Promise(resolve => setTimeout(resolve, 0));
  };
  await tick();
  dom.window.dispatchEvent(new dom.window.MessageEvent('message', { data: { type: 'snapshot', snapshot: initialSnapshot } }));
  await tick();
  const document = dom.window.document;
  const change = async (id, value, event = 'change') => {
    const control = document.querySelector(id);
    assert.ok(control, `missing ${id}`);
    control.value = value; control.dispatchEvent(new dom.window.Event(event, { bubbles: true })); await tick();
  };
  const sendSnapshot = async value => {
    dom.window.dispatchEvent(new dom.window.MessageEvent('message', { data: { type: 'snapshot', snapshot: value } }));
    await tick();
  };
  const send = async message => {
    dom.window.dispatchEvent(new dom.window.MessageEvent('message', { data: message })); await tick();
  };
  const sendBranches = async (branches, error) => {
    const request = requests.findLast(request => request.type === 'loadSkillBranches');
    assert.ok(request, 'a branch read must be requested first');
    await send({ ...request, type: 'skillBranches', branches, error });
  };
  return { dom, document, requests, tick, change, sendSnapshot, send, sendBranches,
    holdOperations: () => { holdOperations = true; }, get savedState() { return state; } };
}

for (const profile of ['group', 'repository']) test(`${profile} SecurityReviewer gates scopes and sends the selected inputs`, async t => {
  const current = snapshot(profile, ['security-review']);
  current.skillsContext.launchV2 = true;
  current.skillsContext.reviewerNoFetchSupported = true;
  current.skillsContext.reviewerCapabilities = {
    'security-reviewer': { schema: 'SecurityReviewCapabilities/v1', tool: 'security-reviewer', features: { review_history: true } }
  };
  const view = await mount(t, profile, undefined, ['security-review'], current);
  view.document.getElementById('skill-tool-security-reviewer').click();
  await view.tick(); await view.tick();
  const button = view.document.querySelector('.wiki-copy-button');
  assert.equal(button.disabled, false, view.document.querySelector('.skills-guide').textContent);
  assert.match(view.document.querySelector('.wiki-prompt-preview').textContent, /HEAD 快照/);
  await view.change('[id="wiki-input-security-review.base"]', 'main', 'input');
  assert.equal(button.disabled, true);
  await view.change('[id="wiki-input-security-review.head"]', 'feature/policy', 'input');
  await view.change('[id="wiki-input-security-review.depth"]', '深入複核');
  await view.change('[id="wiki-input-security-review.network"]', '僅本機');
  assert.equal(button.disabled, false);
  button.click(); await view.tick();
  const request = view.requests.findLast(item => item.type === 'copySkillGuidePrompt');
  assert.equal(request.featureId, 'security-review');
  assert.equal(request.inputs['security-review.network'], '僅本機');
  assert.equal(request.inputs['security-review.depth'], '深入複核');
});

for (const profile of ['group', 'repository']) test(`${profile} Wiki choices copy a ready prompt`, async t => {
  const view = await mount(t, profile, undefined, ['query', 'ingest', 'functional-exploration', 'audit']);
  const { document, change } = view;
  document.getElementById('skill-feature-ingest').click(); await view.tick();
  await change('[id="wiki-input-ingest.scope"]', '全部專案');
  assert.match(document.querySelector('.wiki-prompt-preview').textContent, /預覽後等待我確認/);
  await change('[id="wiki-input-ingest.mode"]', '批次');
  assert.match(document.querySelector('.wiki-prompt-preview').textContent, /批次請求授權/);
  assert.ok(document.querySelector('.wiki-copy-button'));
  document.querySelector('.wiki-copy-button').click(); await view.tick();
  assert.equal(view.requests.findLast(item => item.type === 'copySkillGuidePrompt').featureId, 'ingest');

  document.getElementById('skill-feature-functional-exploration').click(); await view.tick();
  await change('[id="wiki-input-functional-exploration.destination"]', '保存 Wiki');
  assert.match(document.querySelector('.wiki-prompt-preview').textContent, /wiki\/synthesis\/functional-exploration/);
  document.querySelector('.skills-action-bar .primary').click(); await view.tick();
  assert.equal(view.requests.findLast(item => item.type === 'copySkillGuidePrompt').inputs['functional-exploration.destination'], '保存 Wiki');

  document.getElementById('skill-feature-audit').click(); await view.tick();
  await change('[id="wiki-input-audit.destination"]', '對話');
  assert.match(document.querySelector('.wiki-prompt-preview').textContent, /只在對話回報/);

});

for (const profile of ['group', 'repository']) test(`${profile} visualization requires its declared capability and a topic`, async t => {
  const current = snapshot(profile, ['query']);
  const view = await mount(t, profile, undefined, ['query'], current);
  view.document.getElementById('skill-feature-visualize').click(); await view.tick();
  assert.match(view.document.querySelector('.wiki-guide-card').textContent, /Node\.js 18\+/);
  await view.change('[id="wiki-input-visualize.topic"]', '付款流程', 'input');
  assert.equal(view.document.querySelector('.wiki-copy-button').disabled, true);
  const updated = JSON.parse(JSON.stringify(current));
  updated.workflowKit.capabilities.push('visualize');
  updated.skillsContext.availableFeatures.push('visualize');
  await view.sendSnapshot(updated);
  assert.equal(view.document.querySelector('.wiki-copy-button').disabled, false);
  assert.equal(view.document.querySelector('[id="wiki-input-visualize.type"]').options.length, 10);
  await view.change('[id="wiki-input-visualize.type"]', '循序圖');
  assert.match(view.document.querySelector('.wiki-prompt-preview').textContent, /sequence/);
  view.document.querySelector('.wiki-copy-button').click(); await view.tick();
  const request = view.requests.findLast(item => item.type === 'copySkillGuidePrompt');
  assert.equal(request.featureId, 'visualize');
  assert.equal(request.inputs['visualize.topic'], '付款流程');
});

for (const tool of ['merge-reviewer', 'release-reviewer']) for (const advertised of [true, false, undefined]) test(`${tool} always prompts for one agent when the retired capability flag is ${String(advertised)}`, async t => {
  const current = snapshot('group', ['merge-repo', 'release-review']);
  current.skillsContext.reviewerExecution = { mode: 'parallel', subagent_model: 'stale-workspace-model' };
  const view = await mount(t, 'group', undefined, ['merge-repo', 'release-review'], current);
  view.document.getElementById(`skill-tool-${tool}`).click(); await view.tick();
  const request = view.requests.findLast(item => item.type === 'loadReviewerCapabilities');
  assert.ok(request);
  await view.send({ type: 'reviewerCapabilities', revision: request.revision, requestId: request.requestId,
    tool: request.tool, capabilities: advertised === undefined ? undefined : { schema: 'ReviewCapabilities/v1',
      tool: request.tool, supports_parallel_agents: advertised } });
  const card = tool === 'merge-reviewer' ? 'merge-repo' : 'release-review';
  await view.change(`[id="wiki-input-${card}.base"]`, 'main', 'input');
  await view.change(`[id="wiki-input-${card}.head"]`, 'feature/review', 'input');
  assert.equal(view.document.querySelector('.reviewer-execution-controls'), null);
  assert.equal(view.document.querySelector('[aria-label="Reviewer 執行方式"]'), null);
  assert.equal(view.document.querySelector('[aria-label="Reviewer 子 Agent 模型"]'), null);
  assert.equal(view.document.querySelector('[aria-label="Reviewer 子 Agent 推理強度"]'), null);
  const preview = view.document.querySelector('.wiki-prompt-preview').textContent;
  assert.match(preview, /執行方式：單一 Agent/);
  assert.match(preview, /由目前 Agent 直接完成原生審查/);
  assert.doesNotMatch(preview, /stale-workspace-model|ReviewExecutionPolicy|subagent|平行/);
  assert.equal(view.document.querySelector('.wiki-copy-button').disabled, false);
  view.document.querySelector('.wiki-copy-button').click(); await view.tick();
  const copied = view.requests.findLast(item => item.type === 'copySkillGuidePrompt');
  assert.ok(copied);
  assert.deepEqual(Object.keys(copied.inputs).filter(key => /executionMode|subagent/i.test(key)), []);
});

test('review capability errors leave the single-agent prompt usable and expose retry', async t => {
  const current = snapshot('group', ['merge-repo', 'release-review']);
  const view = await mount(t, 'group', undefined, ['merge-repo', 'release-review'], current, false);
  view.document.getElementById('skill-tool-release-reviewer').click(); await view.tick();
  const request = view.requests.findLast(item => item.type === 'loadReviewerCapabilities');
  await view.send({ type: 'reviewerCapabilities', revision: request.revision, requestId: request.requestId,
    tool: request.tool, error: 'fixture error' });
  assert.match(view.document.querySelector('.reviewer-capabilities-error').textContent, /無法讀取 Reviewer 能力/);
  await view.change('[id="wiki-input-release-review.base"]', 'main', 'input');
  await view.change('[id="wiki-input-release-review.head"]', 'feature/retry', 'input');
  assert.equal(view.document.querySelector('.wiki-copy-button').disabled, false);
  assert.match(view.document.querySelector('.wiki-prompt-preview').textContent, /單一 Agent/);
  view.document.querySelector('.reviewer-capabilities-retry').click(); await view.tick();
  assert.ok(view.requests.filter(item => item.type === 'loadReviewerCapabilities').length >= 2);
});

for (const profile of ['group', 'repository']) test(`${profile} unknown saved selections restore Query and preserve current inputs`, async t => {
  const scope = profile === 'group' ? 'project:C:/工作區 with spaces:group' : 'project:C:/工作區 with spaces/service:repository';
  const saved = { mode: 'sa', skillsGuideByScope: { [scope]: { tool: 'unknown-tool',
    selections: { 'unknown-tool': 'unknown-card', 'codebase-wiki': 'synthesis' },
    inputs: { 'unknown-card.id': 'old value', 'query.question': 'saved question' } } } };
  const view = await mount(t, profile, saved, ['query']);
  const { document, dom } = view;
  assert.equal(document.querySelector('.wiki-guide-card h2').textContent, '查詢 Wiki');
  assert.equal(document.querySelector('[id="wiki-input-query.question"]').value, 'saved question');
  const tabs = [...document.querySelectorAll('.skills-tool-tabs [role="tab"]')];
  assert.deepEqual(tabs.map(tab => tab.id), ['skill-tool-codebase-wiki', 'skill-tool-merge-reviewer',
    'skill-tool-release-reviewer', 'skill-tool-security-reviewer']);
  const readsBeforeNavigation = view.requests.filter(request => ['loadSkillBranches', 'loadReviewSessions', 'loadReviewerCapabilities'].includes(request.type)).length;
  tabs[0].dispatchEvent(new dom.window.KeyboardEvent('keydown', { key: 'ArrowLeft', bubbles: true }));
  await view.tick();
  assert.equal(document.activeElement.id, 'skill-tool-security-reviewer');
  assert.equal(document.getElementById('skill-tool-codebase-wiki').getAttribute('aria-selected'), 'true');
  assert.equal(view.requests.filter(request => ['loadSkillBranches', 'loadReviewSessions', 'loadReviewerCapabilities'].includes(request.type)).length, readsBeforeNavigation);
  tabs.at(-1).dispatchEvent(new dom.window.KeyboardEvent('keydown', { key: 'ArrowRight', bubbles: true }));
  await view.tick();
  assert.equal(document.activeElement.id, 'skill-tool-codebase-wiki');
  assert.equal(document.getElementById('skill-tool-codebase-wiki').getAttribute('aria-selected'), 'true');
  document.querySelector('.wiki-copy-button').click(); await view.tick();
  assert.equal(view.requests.at(-1).featureId, 'query');
});

test('Skills prompt validation publishes one fixed notice per error transition and preserves its starting scope', async t => {
  const view = await mount(t, 'group', undefined, ['merge-repo', 'release-review']);
  view.document.getElementById('skill-tool-merge-reviewer').click(); await view.tick();
  for (const [field, value] of [['base', 'private-base'], ['head', 'private-head']]) {
    await view.change(`[id="wiki-input-merge-repo.${field}"]`, value, 'input');
  }
  const current = snapshot('group', ['merge-repo', 'release-review']);
  current.operationScope = 'skills-origin';
  current.skillsContext.workspaceRootAmbiguous = true;
  const notices = () => view.requests.filter(request => request.type === 'publishNotification' && request.title === 'Skills 提示詞');
  await view.sendSnapshot(current);
  assert.equal(notices().length, 1);
  assert.equal(notices()[0].operationScope, 'skills-origin');
  assert.equal(notices()[0].level, 'warn');
  assert.equal(notices()[0].message, '無法辨識唯一 VSCode 工作區根目錄；請先儲存 multi-root 工作區或開啟明確資料夾。');
  assert.doesNotMatch(JSON.stringify(notices()), /private-service|private-base|private-head|inputs/);
  assert.match(view.document.querySelector('.wiki-guide-card [role="alert"]').textContent, /無法辨識唯一 VSCode 工作區根目錄/);
  assert.equal(view.document.querySelector('.wiki-copy-button').disabled, true);
  for (let index = 0; index < 3; index++) await view.sendSnapshot({ ...current });
  assert.equal(notices().length, 1, 'unchanged snapshots do not republish a rendered validation error');
  await view.sendSnapshot({ ...current, skillsContext: { ...current.skillsContext, workspaceRootAmbiguous: false } });
  assert.equal(view.document.querySelector('.wiki-guide-card [role="alert"]'), null);
  await view.sendSnapshot(current);
  assert.equal(notices().length, 2, 'an error returning after correction is a new feedback transition');
  assert.equal(notices()[0].operationScope, 'skills-origin');
});

test('Skills prompt error deduplication resets for another card or operation context', async t => {
  const view = await mount(t, 'group', undefined, ['merge-repo', 'release-review']);
  const current = snapshot('group', ['merge-repo', 'release-review']);
  current.operationScope = 'skills-old'; current.skillsContext.workspaceRootAmbiguous = true;
  await view.sendSnapshot(current);
  view.document.getElementById('skill-tool-merge-reviewer').click(); await view.tick();
  const notices = () => view.requests.filter(request => request.type === 'publishNotification' && request.title === 'Skills 提示詞');
  assert.equal(notices().length, 1);
  view.document.getElementById('skill-tool-release-reviewer').click(); await view.tick();
  assert.equal(notices().length, 2, 'the same diagnostic on another card is recorded once for that card');
  await view.sendSnapshot({ ...current, operationScope: 'skills-new', skillsContext: { ...current.skillsContext, revision: 'next-context' } });
  assert.equal(notices().length, 3);
  assert.deepEqual(notices().map(notice => notice.operationScope), ['skills-old', 'skills-old', 'skills-new']);
  await view.tick(); assert.equal(notices().length, 3, 'feedback itself does not cause a publication render loop');
});

for (const profile of ['group', 'repository']) test(`${profile} branch review preserves copying and executes Codex only on request`, async t => {
  const view = await mount(t, profile); const { document, change } = view;
  document.getElementById('skill-tool-merge-reviewer').click(); await view.tick();
  const capabilityRequest = view.requests.findLast(request => request.type === 'loadReviewerCapabilities');
  assert.ok(capabilityRequest);
  await view.send({ type: 'reviewerCapabilities', revision: capabilityRequest.revision, requestId: capabilityRequest.requestId,
    tool: capabilityRequest.tool });
  assert.equal(document.querySelector('[id="wiki-input-merge-repo.target"]'), null);
  for (const field of ['mode','output','remote']) assert.equal(document.querySelector(`[id="wiki-input-merge-repo.${field}"]`),null);
  assert.equal(document.querySelector('[id="wiki-input-merge-repo.repo"]').tagName, 'SELECT');
  assert.equal(document.querySelector('[id="wiki-input-merge-repo.repo"]').value, 'C:/工作區 with spaces/service');
  await change('[id="wiki-input-merge-repo.base"]','main','input');
  await change('[id="wiki-input-merge-repo.head"]','feature/review','input');
  assert.equal(document.querySelector('.wiki-copy-button').disabled,false);
  assert.match(document.querySelector('.wiki-prompt-preview').textContent,/SKILL\.md 與 references\/session-workflow\.md/);
  assert.match(document.querySelector('.wiki-prompt-preview').textContent,/review_session\.py" start --workspace/);
  assert.match(document.querySelector('.wiki-prompt-preview').textContent,/必要 step → finish/);
  assert.match(document.querySelector('.wiki-prompt-preview').textContent,/執行方式：單一 Agent/);
  document.querySelector('.wiki-copy-button').click(); await view.tick();
  const copy=view.requests.findLast(request => request.type==='copySkillGuidePrompt');
  assert.equal(copy.featureId,'merge-repo'); assert.equal(copy.inputs['merge-repo.head'],'feature/review');
  assert.equal(document.querySelector('.skills-codex-button'),null);
  assert.equal(document.querySelector('.skills-action-bar .workflow-alternatives'), null);
  assert.equal(document.querySelector('.skills-action-bar .primary').textContent, '複製提示詞');
  assert.equal(view.requests.some(request => request.type==='openCodexTerminal'),false);
  const reopened=await mount(t,profile,view.savedState);
  assert.equal(reopened.document.querySelector('[id="wiki-input-merge-repo.head"]').value,'feature/review');
  assert.equal(reopened.document.querySelector('.skills-codex-button'),null);
  assert.equal(reopened.requests.some(request => request.type==='openCodexTerminal'),false);
  assert.equal(reopened.document.querySelector('.skills-action-bar .primary').textContent, '複製提示詞');
});

for (const profile of ['group', 'repository']) test(`${profile} local-only review requires verified support and requests local branches`, async t => {
  const unsupported = await mount(t, profile);
  unsupported.document.getElementById('skill-tool-merge-reviewer').click(); await unsupported.tick();
  await unsupported.change('[id="wiki-input-merge-repo.base"]', 'main', 'input');
  await unsupported.change('[id="wiki-input-merge-repo.head"]', 'feature', 'input');
  await unsupported.change('[id="wiki-input-merge-repo.network"]', '僅本機');
  assert.equal(unsupported.document.querySelector('.wiki-copy-button').disabled, true);
  assert.match(unsupported.document.querySelector('.skills-guide').textContent, /請更新工作流程包/);

  const supportedSnapshot = snapshot(profile);
  supportedSnapshot.skillsContext.reviewerNoFetchSupported = true;
  const supported = await mount(t, profile, undefined, undefined, supportedSnapshot);
  supported.document.getElementById('skill-tool-merge-reviewer').click(); await supported.tick();
  await supported.change('[id="wiki-input-merge-repo.base"]', 'main', 'input');
  await supported.change('[id="wiki-input-merge-repo.head"]', 'feature', 'input');
  await supported.change('[id="wiki-input-merge-repo.network"]', '僅本機');
  assert.equal(supported.document.querySelector('.wiki-copy-button').disabled, false);
  supported.document.getElementById('wiki-input-merge-repo.base').closest('.skills-branch-input').querySelector('button').click();
  await supported.tick();
  const picker = supported.requests.findLast(request => request.type === 'pickSkillBranch');
  assert.equal(picker.localOnly, true);
  await supported.send({ ...picker, type: 'skillBranchSelected', branch: 'refs/heads/main' });
  supported.document.querySelector('.wiki-copy-button').click(); await supported.tick();
  const copy = supported.requests.findLast(request => request.type === 'copySkillGuidePrompt');
  assert.equal(copy.inputs['merge-repo.network'], '僅本機');
  assert.equal(copy.inputs['merge-repo.base'], 'refs/heads/main');
  const reopened = await mount(t, profile, supported.savedState, undefined, supportedSnapshot);
  assert.equal(reopened.document.getElementById('wiki-input-merge-repo.network').value, '僅本機');
});

test('local review cards isolate request IDs, ignore stale snapshots and only request local controls', async t => {
  const view = await mount(t, 'group');
  view.document.getElementById('skill-tool-merge-reviewer').click(); await view.tick();
  assert.equal(view.requests.filter(request => request.type === 'loadReviewSessions').length, 1);
  const first = 'a'.repeat(32), second = 'b'.repeat(32);
  const rows = [first, second].map((id, index) => ({ tool: 'merge-reviewer', requestId: id, repository: 'service-' + index,
    repositoryPath: 'C:/service-' + index, base: 'main', head: 'topic-' + index,
    state: index ? 'published' : 'reviewing', phase: index ? 'complete' : 'review',
    reportPath: index ? 'C:/service-1/review-reports/report.md' : undefined,
    updatedAt: '2026-10-22T00:00:00Z', fetchCount: index ? 0 : 1, packCacheHits: index }));
  await view.send({ type: 'reviewSessions', tool: 'merge-reviewer', revision: 'obsolete', sessions: rows });
  assert.equal(view.document.querySelectorAll('.review-session-list article').length, 0);
  await view.send({ type: 'reviewSessions', tool: 'merge-reviewer', revision: 'group-revision', sessions: rows });
  assert.equal(view.document.querySelectorAll('.review-session-list article').length, 2);
  const button = text => [...view.document.querySelectorAll('.review-sessions button')].find(item => item.textContent === text);
  button('取消審查').click(); await view.tick();
  assert.equal(view.requests.findLast(request => request.type === 'cancelReviewSession').requestId, first);
  assert.equal(view.requests.findLast(request => request.type === 'cancelReviewSession').tool, 'merge-reviewer');
  button('複製恢復審查指令').click(); await view.tick();
  assert.equal(view.requests.findLast(request => request.type === 'copyReviewResume').requestId, first);
  button('開啟報告').click(); await view.tick();
  assert.equal(view.requests.findLast(request => request.type === 'openReviewReport').requestId, second);
  button('複製重新同步指令').click(); await view.tick();
  assert.equal(view.requests.findLast(request => request.type === 'copyReviewRefresh').requestId, first);
  button('更新審查狀態').click(); await view.tick();
  assert.equal(view.requests.filter(request => request.type === 'loadReviewSessions').length, 2);
  assert.equal(view.requests.some(request => ['refresh', 'refreshMergeRequest', 'gitAction', 'openCodexTerminal'].includes(request.type)), false);
});

test('Release local controls keep same-ID Merge sessions separate and resume the selected tool', async t => {
  const view = await mount(t, 'group', undefined, ['merge-repo', 'release-review']);
  view.document.getElementById('skill-tool-release-reviewer').click(); await view.tick();
  assert.equal(view.requests.findLast(request => request.type === 'loadReviewSessions').tool, 'release-reviewer');
  const id = 'a'.repeat(32), row = { tool: 'release-reviewer', requestId: id, repository: 'release-service',
    repositoryPath: 'C:/release-service', base: 'main', head: 'release-topic', state: 'reviewing', phase: 'review',
    updatedAt: '2026-10-22T00:00:00Z', fetchCount: 0, packCacheHits: 0 };
  await view.send({ type: 'reviewSessions', revision: 'group-revision', tool: 'release-reviewer', sessions: [row] });
  assert.equal(view.document.querySelectorAll('.review-session-list article').length, 1);
  const button = text => [...view.document.querySelectorAll('.review-sessions button')].find(item => item.textContent === text);
  button('複製恢復審查指令').click(); await view.tick();
  assert.equal(view.requests.findLast(request => request.type === 'copyReviewResume').tool, 'release-reviewer');
  button('取消審查').click(); await view.tick();
  assert.equal(view.requests.findLast(request => request.type === 'cancelReviewSession').tool, 'release-reviewer');
  await view.send({ type: 'reviewSessions', revision: 'group-revision', tool: 'merge-reviewer', sessions: [{ ...row, tool: 'merge-reviewer', repository: 'foreign-merge' }] });
  assert.equal(view.document.querySelectorAll('.review-session-list article').length, 1);
  assert.doesNotMatch(view.document.querySelector('.review-sessions').textContent, /foreign-merge/);
  await view.send({ type: 'reviewSessions', revision: 'group-revision', tool: 'release-reviewer', sessions: [{ ...row, state: 'published', phase: 'complete', cleanupPending: true }] });
  assert.match(view.document.querySelector('.review-sessions').textContent, /報告已保存，暫存清理待重試/);
  button('複製清理重試指令').click(); await view.tick();
  assert.equal(view.requests.findLast(request => request.type === 'copyReviewResume').tool, 'release-reviewer');
  assert.equal(button('取消審查'), undefined);
  assert.ok(button('複製清理重試指令'));
  await view.send({ type: 'reviewSessions', revision: 'group-revision', tool: 'release-reviewer', sessions: [{ ...row, state: 'failed', phase: 'terminal' }] });
  assert.equal(button('複製恢復審查指令'), undefined);
  assert.ok(button('複製重新同步指令'));
  await view.send({ type: 'reviewSessions', revision: 'group-revision', tool: 'release-reviewer', sessions: [{ ...row, state: 'cancelled', phase: 'terminal' }] });
  assert.equal(button('複製恢復審查指令'), undefined);
  await view.send({ type: 'reviewSessions', revision: 'group-revision', tool: 'release-reviewer', sessions: [{ ...row, state: 'published', phase: 'complete', reportPath: 'C:/report.md' }] });
  assert.equal(button('複製恢復審查指令'), undefined);
  assert.ok(button('開啟報告'));
  assert.ok(button('複製重新同步指令'));
  assert.equal(view.requests.some(request => ['refresh', 'refreshMergeRequest', 'gitAction', 'openCodexTerminal'].includes(request.type)), false);
});

test('Release session loads one progress summary on demand and distinguishes publication counts and errors', async t => {
  const view = await mount(t, 'group', undefined, ['release-review']);
  view.document.getElementById('skill-tool-release-reviewer').click(); await view.tick();
  const id = 'a'.repeat(32), revision = 'group-revision';
  const row = { tool: 'release-reviewer', requestId: id, repository: 'service', repositoryPath: 'C:/service',
    base: 'main', head: 'feature', state: 'reviewing', phase: 'publication-retry', updatedAt: '2026-12-12T00:00:00Z',
    fetchCount: 0, packCacheHits: 0, publicationDiagnostic: { code: 'publication.io', message: 'Access denied', stage: 'write' } };
  await view.send({ type: 'reviewSessions', revision, tool: 'release-reviewer', sessions: [row] });
  assert.match(view.document.body.textContent, /報告輸出失敗/);
  assert.equal(view.requests.some(request => request.type === 'loadReviewSessions' && request.requestId), false);
  const progressButton = [...view.document.querySelectorAll('button')].find(button => button.textContent === '更新進度');
  assert.ok(progressButton); progressButton.click(); await view.tick();
  assert.equal(view.requests.findLast(request => request.type === 'loadReviewSessions').requestId, id);
  await view.send({ type: 'reviewSessions', revision, tool: 'release-reviewer', sessions: [{ ...row,
    releaseProgress: { completed: 2, total: 4, remaining: { dependencies: 1 } } }] });
  assert.match(view.document.body.textContent, /固定工作清單 2\/4/);
  assert.match(view.document.body.textContent, /不代表語意審查已完成/);
  await view.send({ type: 'reviewSessions', revision, tool: 'release-reviewer', sessions: [row] });
  assert.match(view.document.body.textContent, /固定工作清單 2\/4/);
  await view.send({ type: 'reviewSessions', revision, tool: 'release-reviewer', sessions: [{ ...row,
    updatedAt: '2026-12-12T00:01:00Z', state: 'published', phase: 'complete', publicationDiagnostic: undefined,
    reviewOutcome: { reviewComplete: true, reviewStatus: 'complete', gaps: [],
      releaseCounts: { blockerCount: 0, gapCount: 1, pendingConfirmationCount: 2 } } }] });
  assert.match(view.document.body.textContent, /發布時：阻擋 0 項 · 缺口 1 項 · 人工核對 2 項/);
  assert.doesNotMatch(view.document.body.textContent, /固定工作清單 2\/4/);
});

test('the terminal Release row offers ref retry only with the installed helper capability', async t => {
  const view = await mount(t, 'group', undefined, ['release-review'], undefined, false);
  view.document.getElementById('skill-tool-release-reviewer').click(); await view.tick();
  const request = view.requests.findLast(item => item.type === 'loadReviewerCapabilities' && item.tool === 'release-reviewer');
  assert.ok(request);
  const row = { tool: 'release-reviewer', requestId: 'a'.repeat(32), repository: 'own', repositoryPath: 'C:/own',
    base: 'main', head: 'topic', state: 'cancelled', phase: 'terminal', updatedAt: '2026-11-25T00:00:00Z',
    retainedContext: false, privateRefCleanupPending: true, fetchCount: 0, packCacheHits: 0 };
  const sibling = { ...row, requestId: 'b'.repeat(32), repository: 'sibling', privateRefCleanupPending: false };
  const show = async own => view.send({ type: 'reviewSessions', revision: request.revision, tool: row.tool, sessions: [own, sibling] });
  const buttons = () => [...view.document.querySelectorAll('.review-sessions button')]
    .filter(item => item.textContent === '重試回收 Git 暫存 ref');
  await show(row);
  assert.equal(buttons().length, 0);
  await view.send({ type: 'reviewerCapabilities', revision: request.revision, requestId: request.requestId, tool: row.tool,
    capabilities: { schema: 'ReviewCapabilities/v1', tool: row.tool, features: { private_ref_cleanup_retry: true } } });
  assert.equal(buttons().length, 1);
  buttons()[0].click(); await view.tick();
  const retry = view.requests.findLast(item => item.type === 'cancelReviewSession');
  assert.equal(retry.tool, row.tool);
  assert.equal(retry.requestId, row.requestId);
  await show({ ...row, privateRefCleanupPending: false });
  assert.equal(buttons().length, 0);
  assert.equal(view.document.querySelectorAll('.review-session-list article').length, 2);
});

test('both reviewer cards keep input repair resumable and route controls to the same request', async t => {
  const view = await mount(t, 'group', undefined, ['merge-repo', 'release-review']);
  for (const tool of ['merge-reviewer', 'release-reviewer']) {
    view.document.getElementById('skill-tool-' + tool).click(); await view.tick();
    const id = 'e'.repeat(32);
    await view.send({ type: 'reviewSessions', revision: 'group-revision', tool, sessions: [{ tool, requestId: id,
      repository: 'repair-service', repositoryPath: 'C:/service', base: 'main', head: 'topic',
      state: 'reviewing', phase: 'input-repair', updatedAt: '2026-10-23T00:00:00Z', fetchCount: 0, packCacheHits: 0 }] });
    const card = view.document.querySelector('.review-session-list article');
    assert.match(card.textContent, /審查中 · 修正操作輸入後續跑/);
    assert.doesNotMatch(card.textContent, /已停止|已取消/);
    const button = text => [...card.querySelectorAll('button')].find(item => item.textContent === text);
    button('複製恢復審查指令').click(); await view.tick();
    const resume = view.requests.findLast(request => request.type === 'copyReviewResume');
    assert.equal(resume.tool, tool); assert.equal(resume.requestId, id);
    button('取消審查').click(); await view.tick();
    const cancel = view.requests.findLast(request => request.type === 'cancelReviewSession');
    assert.equal(cancel.tool, tool); assert.equal(cancel.requestId, id);
  }
  assert.equal(view.requests.some(request => ['refresh', 'gitAction', 'openCodexTerminal'].includes(request.type)), false);
});

test('review cards retire a completed operation while retaining checked semantic work and terminal diagnostics', async t => {
  const view = await mount(t, 'group', undefined, ['merge-repo']);
  view.document.getElementById('skill-tool-merge-reviewer').click(); await view.tick();
  const row = { tool: 'merge-reviewer', requestId: 'f'.repeat(32), repository: 'service', repositoryPath: 'C:/service',
    base: 'main', head: 'topic', state: 'reviewing', phase: 'review', updatedAt: '2026-11-10T00:00:00Z', fetchCount: 0, packCacheHits: 0,
    remaining: { changes: 1, boundaries: 2, repositories: 3 }, lastCheckAt: '2026-11-10T00:00:00Z' };
  const send = value => view.send({ type: 'reviewSessions', revision: 'group-revision', tool: 'merge-reviewer', sessions: [value] });
  await send({ ...row, progress: { completed: 1, total: 2, operationId: 'read-consumer' } });
  const card = () => view.document.querySelector('.review-session-list article');
  assert.match(card().textContent, /證據操作 1\/2 · read-consumer/);
  await send({ ...row, progress: { completed: 2, total: 2 } });
  assert.match(card().textContent, /證據操作 2\/2 · 目前沒有執行中的操作/);
  assert.doesNotMatch(card().textContent, /read-consumer/); assert.match(card().textContent, /變更 1 · 邊界 2 · Repo 3/);
  await send({ ...row, state: 'validating', phase: 'validation', progress: { stage: 'validation', completed: 0, total: 1 } });
  assert.match(card().textContent, /固定證據驗證 0\/1/);
  assert.doesNotMatch(card().textContent, /目前沒有執行中的操作/);
  await send({ ...row, state: 'validating', phase: 'validation', progress: { stage: 'validation', activity: 'search-prefetch',
    completed: 20, total: 163, validation: { repositories: { completed: 16, total: 16 },
      contracts: { completed: 4, total: 4 }, searches: { completed: 0, total: 143 } } } });
  assert.match(card().textContent, /固定證據驗證 20\/163 · Repo 16\/16 · 契約 4\/4 · 搜尋 0\/143 · 搜尋預讀/);
  assert.doesNotMatch(card().textContent, /目前沒有執行中的操作/);
  await send({ ...row, state: 'validating', phase: 'validation', progress: { stage: 'evidence-recheck', activity: 'searches',
    completed: 30, total: 30, validation: { repositories: { completed: 16, total: 16 },
      contracts: { completed: 4, total: 4 }, searches: { completed: 143, total: 143 } } } });
  assert.match(card().textContent, /固定證據重驗 30\/30 · Repo 16\/16 · 契約 4\/4 · 搜尋 143\/143 · 搜尋重驗/);
  await send({ ...row, state: 'failed', phase: 'terminal', retainedContext: true,
    recovery: { terminal: true, recoverable: false, nextAction: 'inspect-render-error' }, error: 'Report rendering failed.' });
  assert.match(card().textContent, /Report rendering failed/); assert.match(card().textContent, /清理診斷暫存/);
  assert.doesNotMatch(card().textContent, /在 Codex Chat/);
});

test('both published reviewer cards distinguish publication from incomplete, complete and unknown review coverage', async t => {
  const view = await mount(t, 'group', undefined, ['merge-repo', 'release-review']);
  for (const tool of ['merge-reviewer', 'release-reviewer']) {
    view.document.getElementById('skill-tool-' + tool).click(); await view.tick();
    const row = { tool, requestId: 'c'.repeat(32), repository: tool, repositoryPath: 'C:/service',
      base: 'main', head: 'topic', state: 'published', phase: 'complete', reportPath: 'C:/service/review-reports/report.md',
      updatedAt: '2026-10-22T00:00:00Z', fetchCount: 0, packCacheHits: 0 };
    const send = reviewOutcome => view.send({ type: 'reviewSessions', revision: 'group-revision', tool,
      sessions: [{ ...row, reviewOutcome }] });
    await send({ reviewComplete: false, reviewStatus: 'incomplete', gaps: ['未完成呼叫端追查。'] });
    let card = view.document.querySelector('.review-session-list article');
    assert.match(card.textContent, /報告已產生 · 發布完成/);
    assert.match(card.querySelector('.review-outcome').textContent, /審查覆蓋：未完整/);
    assert.match(card.querySelector('.review-outcome').textContent, /未完成呼叫端追查/);
    const open = [...card.querySelectorAll('button')].find(item => item.textContent === '開啟報告');
    open.click(); await view.tick();
    assert.equal(view.requests.findLast(request => request.type === 'openReviewReport').tool, tool);
    await send({ reviewComplete: true, reviewStatus: 'complete', gaps: [] });
    const outcome = view.document.querySelector('.review-outcome');
    assert.equal(outcome.querySelector('p').textContent, '審查覆蓋：完整');
    assert.equal(outcome.classList.contains('warning'), false);
    if (tool === 'release-reviewer') {
      assert.match(outcome.textContent, /發布時：阻擋 未知 項 · 缺口 未知 項 · 人工核對 未知 項/);
    } else {
      assert.doesNotMatch(outcome.textContent, /發布時：/);
    }
    await send({ reviewComplete: null, reviewStatus: 'unknown', gaps: ['舊發布紀錄無摘要。'] });
    assert.match(view.document.querySelector('.review-outcome').textContent, /審查覆蓋：未知/);
    assert.match(view.document.querySelector('.review-outcome').textContent, /舊發布紀錄無摘要/);
    await send(undefined);
    card = view.document.querySelector('.review-outcome');
    assert.match(card.textContent, /審查覆蓋：未知/);
    assert.match(card.textContent, /無法確認初次審查完整性/);
    assert.equal([...view.document.querySelectorAll('.review-session-list button')].some(item => item.textContent === '複製恢復審查指令'), false);
  }
  assert.equal(view.requests.some(request => ['refresh', 'refreshMergeRequest', 'gitAction', 'openCodexTerminal'].includes(request.type)), false);
});

test('review budget cards distinguish investigation, extension, wrap-up and authoritative final coverage locally', async t => {
  const view = await mount(t, 'group', undefined, ['merge-repo', 'release-review']);
  for (const tool of ['merge-reviewer', 'release-reviewer']) {
    view.document.getElementById('skill-tool-' + tool).click(); await view.tick();
    for (const [phase, label, complete] of [
      ['within-budget', '預算內審查', null], ['extended-investigation', '延長追查', null],
      ['wrap-up', '收尾', null], ['incomplete', '審查未完成', false], ['complete', '審查完成', true],
    ]) {
      await view.send({ type: 'reviewSessions', revision: 'group-revision', tool, sessions: [{ tool,
        requestId: 'd'.repeat(32), repository: 'budget-service', repositoryPath: 'C:/service', base: 'main', head: 'topic',
        state: complete === null ? 'reviewing' : 'published', phase: phase === 'wrap-up' ? 'wrap-up' : 'review',
        updatedAt: '2026-10-26T00:00:00Z', fetchCount: 0, packCacheHits: 0,
        budget: { profile: 'balanced', elapsedSeconds: 200, baseSeconds: 180, limitSeconds: 270,
          remainingSeconds: 70, extensionUsed: true, phase },
        ...(complete === null ? {} : { reviewOutcome: { reviewComplete: complete,
          reviewStatus: complete ? 'complete' : 'incomplete', gaps: complete ? [] : ['因時間預算未完成必要 caller。'] } }),
      }] });
      const card = view.document.querySelector('.review-session-list article');
      assert.match(card.textContent, new RegExp(label));
      assert.match(card.textContent, /已用 3:20／時間目標 4:30/);
      if (complete === false) assert.match(card.querySelector('.review-outcome').textContent, /未完整/);
      if (complete === true) assert.equal(card.querySelector('.review-outcome').classList.contains('warning'), false);
    }
  }
  assert.equal(view.requests.some(request => ['refresh', 'refreshMergeRequest', 'gitAction', 'openCodexTerminal'].includes(request.type)), false);
});

test('copy feedback blocks duplicate clicks, allows retry and ignores obsolete environment receipts', async t => {
  const view=await mount(t,'group'); view.document.getElementById('skill-tool-merge-reviewer').click(); await view.tick();
  for (const [field,value] of [['base','main'],['head','feature/review']]) await view.change(`[id="wiki-input-merge-repo.${field}"]`,value,'input');
  view.holdOperations(); const button=view.document.querySelector('.wiki-copy-button'); button.click(); button.click(); await view.tick();
  assert.equal(view.requests.filter(request => request.type==='copySkillGuidePrompt').length,1); assert.equal(button.disabled,true);
  assert.equal(view.document.querySelector('.skills-action-bar > button.primary').disabled, true, 'clipboard work blocks another copy');
  const request=view.requests.findLast(request => request.type==='copySkillGuidePrompt');
  view.dom.window.dispatchEvent(new view.dom.window.MessageEvent('message',{data:{type:'operationChanged',operation:{requestId:request.operationId,
    scopeRevision:request.operationScope,resourceKey:'skill:merge-repo',action:'copySkillGuidePrompt',label:'複製提示詞',phase:'處理失敗',status:'failed',error:'套件已變更',startedAt:Date.now()}}}));
  view.dom.window.dispatchEvent(new view.dom.window.MessageEvent('message',{data:{type:'notificationsChanged',snapshot:{
    sessionId:'skills-session',revision:1,unreadCount:1,items:[{id:`operation:${request.operationId}`,operationId:request.operationId,
      level:'error',title:'複製提示詞',messages:['套件已變更'],createdAt:Date.now(),updatedAt:Date.now(),read:false}]
  }}}));
  await view.tick(); assert.equal(button.disabled,false);
  assert.match(view.document.querySelector('.operation-feedback').textContent,/套件已變更/,'failure stays beside its operation until retry or dismissal');
  assert.match(view.document.querySelector('.notifications-trigger').getAttribute('aria-label'),/1 筆未讀/);
  view.document.querySelector('.notifications-trigger').click(); await view.tick();
  assert.match(view.document.querySelector('.notification-drawer').textContent,/套件已變更/);
  view.document.querySelector('.notification-drawer .drawer-heading button').click(); await view.tick();
  button.click(); await view.tick(); assert.equal(view.requests.filter(request => request.type==='copySkillGuidePrompt').length,2);
  view.dom.window.dispatchEvent(new view.dom.window.MessageEvent('message',{data:{type:'operationChanged',operation:{requestId:'obsolete',
    scopeRevision:'old-root',resourceKey:'skill:merge-repo',label:'Obsolete',phase:'STALE RESULT',status:'succeeded',startedAt:Date.now()}}}));
  await view.tick(); assert.doesNotMatch(view.document.body.textContent,/STALE RESULT/);
});

for (const profile of ['group', 'repository']) for (const [tool, card] of [['merge-reviewer', 'merge-repo'], ['release-reviewer', 'release-review']]) {
  test(profile + ' ' + tool + ' chooses native branch suggestions and accepts manual branches', async t => {
    const view = await mount(t, profile, undefined, ['merge-repo', 'release-review']);
    view.document.getElementById('skill-tool-' + tool).click(); await view.tick();
    const control = field => view.document.getElementById('wiki-input-' + card + '.' + field);
    assert.equal(view.requests.some(request => request.type === 'loadSkillBranches'), false);
    assert.equal(control('repo').tagName, 'SELECT'); assert.equal(control('base').getAttribute('role'), null);
    for (const [field, branch] of [['base', 'origin/main'], ['head', 'feature/current']]) {
      control(field).closest('.skills-branch-input').querySelector('button').click(); await view.tick();
      const request = view.requests.findLast(request => request.type === 'pickSkillBranch');
      assert.equal(request.repo, control('repo').value); assert.equal(request.field, card + '.' + field);
      assert.equal(request.revision, profile + '-revision'); assert.ok(request.requestId);
      assert.equal(view.document.querySelector('[role="listbox"]'), null, 'native choices do not allocate webview rows');
      await view.send({ ...request, type: 'skillBranchSelected', branch }); assert.equal(control(field).value, branch);
    }
    assert.equal(view.document.querySelector('.wiki-copy-button').disabled, false);
    await view.change('[id="' + control('head').id + '"]', 'feature/not-in-local-list', 'input');
    view.document.querySelector('.wiki-copy-button').click(); await view.tick();
    const copy = view.requests.findLast(request => request.type === 'copySkillGuidePrompt');
    assert.equal(copy.inputs[card + '.repo'], control('repo').value);
    assert.equal(copy.inputs[card + '.head'], 'feature/not-in-local-list');
    await view.change('[id="' + control('head').id + '"]', 'HEAD', 'input'); assert.equal(view.document.querySelector('.wiki-copy-button').disabled, true);
  });
}

test('native branch picker cancellation preserves manual fields and remains keyboard accessible', async t => {
  const view = await mount(t, 'group'); view.document.getElementById('skill-tool-merge-reviewer').click(); await view.tick();
  await view.change('[id="wiki-input-merge-repo.base"]', 'manual/base', 'input');
  await view.change('[id="wiki-input-merge-repo.head"]', 'manual/head', 'input');
  const input = view.document.getElementById('wiki-input-merge-repo.base'), toggle = input.closest('.skills-branch-input').querySelector('button');
  assert.notEqual(toggle.getAttribute('tabindex'), '-1'); toggle.click(); await view.tick();
  const request = view.requests.findLast(request => request.type === 'pickSkillBranch');
  await view.send({ ...request, type: 'skillBranchSelected' });
  assert.equal(input.value, 'manual/base'); assert.equal(view.document.activeElement, input);
  assert.equal(view.document.getElementById('wiki-input-merge-repo.head').value, 'manual/head');
  assert.equal(view.document.querySelector('.wiki-copy-button').disabled, false);
});

test('workspace Repo selector distinguishes duplicate names and resets only the changed reviewer', async t => {
  const current = snapshot('repository', ['merge-repo', 'release-review']);
  current.skillsContext.workspaceRoot = 'C:/workspace';
  current.skillsContext.workspaceFile = 'C:/workspace/review.code-workspace';
  current.skillsContext.reviewerRepositories = [
    { name: 'service', path: 'C:/workspace/team-a/service' },
    { name: 'service', path: 'D:/other-root/service' }
  ];
  const view = await mount(t, 'repository', undefined, ['merge-repo', 'release-review'], current);
  view.document.getElementById('skill-tool-merge-reviewer').click(); await view.tick();
  const repoSelect = view.document.getElementById('wiki-input-merge-repo.repo');
  assert.equal(repoSelect.value, '', 'multiple candidates need an explicit selection');
  assert.equal(view.requests.some(request => request.type === 'loadSkillBranches'), false);
  assert.equal(view.document.getElementById('wiki-input-merge-repo.base').disabled, true);
  assert.deepEqual([...repoSelect.options].slice(1).map(option => option.textContent), [
    'service — C:/workspace/team-a/service', 'service — D:/other-root/service'
  ]);
  await view.change('[id="wiki-input-merge-repo.repo"]', 'C:/workspace/team-a/service');
  await view.change('[id="wiki-input-merge-repo.base"]', 'base/a', 'input');
  await view.change('[id="wiki-input-merge-repo.head"]', 'head/a', 'input');
  view.document.getElementById('skill-tool-release-reviewer').click(); await view.tick();
  await view.change('[id="wiki-input-release-review.repo"]', 'C:/workspace/team-a/service');
  await view.change('[id="wiki-input-release-review.base"]', 'release/base', 'input');
  await view.change('[id="wiki-input-release-review.head"]', 'release/head', 'input');
  view.document.getElementById('skill-tool-merge-reviewer').click(); await view.tick();
  await view.change('[id="wiki-input-merge-repo.repo"]', 'D:/other-root/service');
  assert.equal(view.document.getElementById('wiki-input-merge-repo.base').value, '');
  assert.equal(view.document.getElementById('wiki-input-merge-repo.head').value, '');
  assert.equal(view.requests.some(request => request.type === 'loadSkillBranches'), false);
  assert.match(view.document.querySelector('.wiki-prompt-preview').textContent, /專案名稱："D:\/other-root\/service"/);
  view.document.getElementById('skill-tool-release-reviewer').click(); await view.tick();
  assert.equal(view.document.getElementById('wiki-input-release-review.base').value, 'release/base');
  assert.equal(view.document.getElementById('wiki-input-release-review.head').value, 'release/head');
});

test('legacy unique Repo names migrate without clearing drafts while removed Repo choices stay invalid', async t => {
  const scope = 'project:C:/工作區 with spaces:group';
  const saved = { mode: 'sa', skillsGuideByScope: { [scope]: { tool: 'merge-reviewer', selections: {},
    inputs: { 'merge-repo.repo': 'service', 'merge-repo.base': 'saved/base', 'merge-repo.head': 'saved/head' } } } };
  const view = await mount(t, 'group', saved);
  assert.equal(view.document.getElementById('wiki-input-merge-repo.repo').value, 'C:/工作區 with spaces/service');
  assert.equal(view.document.getElementById('wiki-input-merge-repo.base').value, 'saved/base');
  assert.equal(view.document.getElementById('wiki-input-merge-repo.head').value, 'saved/head');
  const next = snapshot('group');
  next.skillsContext.reviewerRepositories = [{ name: 'other', path: 'D:/other' }];
  await view.sendSnapshot(next);
  assert.equal(view.document.getElementById('wiki-input-merge-repo.repo').value, 'C:/工作區 with spaces/service');
  assert.match(view.document.getElementById('wiki-input-merge-repo.repo').selectedOptions[0].textContent, /不在目前工作區/);
  assert.equal(view.document.querySelector('.wiki-copy-button').disabled, true);
  assert.equal(view.document.getElementById('wiki-input-merge-repo.head').value, 'saved/head');
});

test('native branch browsing remains available without the installed review capability', async t => {
  const view = await mount(t, 'group', undefined, []); view.document.getElementById('skill-tool-merge-reviewer').click(); await view.tick();
  assert.equal(view.requests.some(request => request.type === 'loadSkillBranches'), false);
  view.document.querySelector('.skills-branch-toggle').click(); await view.tick();
  const request = view.requests.findLast(request => request.type === 'pickSkillBranch'); assert.ok(request);
  await view.send({ ...request, type: 'skillBranchSelected', branch: 'main' });
  assert.equal(view.document.getElementById('wiki-input-merge-repo.base').value, 'main');
  assert.equal(view.document.querySelector('.wiki-copy-button').disabled, true);
});

test('retired MR branch handoff events cannot replace a user-entered branch review', async t => {
  const view = await mount(t, 'group');
  view.document.getElementById('skill-tool-merge-reviewer').click(); await view.tick();
  await view.change('[id="wiki-input-merge-repo.base"]', 'origin/main', 'input');
  await view.change('[id="wiki-input-merge-repo.head"]', 'feature/user-selection', 'input');
  await view.send({ type: 'branchReviewReady', revision: 'group-revision', inputs: {
    'merge-repo.repo': 'C:/工作區 with spaces/service',
    'merge-repo.base': 'origin/obsolete', 'merge-repo.head': 'origin/feature/from-mr'
  } });
  assert.equal(view.document.getElementById('wiki-input-merge-repo.base').value, 'origin/main');
  assert.equal(view.document.getElementById('wiki-input-merge-repo.head').value, 'feature/user-selection');
  assert.equal(view.requests.some(request => request.type === 'loadSkillBranches'), false);
  assert.equal(view.document.querySelector('.skills-action-bar .primary').textContent, '複製提示詞');
});

test('Alt+Down opens a native branch picker while normal arrow keys preserve text editing', async t => {
  const view = await mount(t, 'group'); view.document.getElementById('skill-tool-merge-reviewer').click(); await view.tick();
  const input = view.document.getElementById('wiki-input-merge-repo.base');
  input.dispatchEvent(new view.dom.window.KeyboardEvent('keydown', { key: 'ArrowDown', bubbles: true })); await view.tick();
  assert.equal(view.requests.some(r => r.type === 'pickSkillBranch'), false);
  input.dispatchEvent(new view.dom.window.KeyboardEvent('keydown', { key: 'ArrowDown', altKey: true, bubbles: true })); await view.tick();
  const request = view.requests.findLast(r => r.type === 'pickSkillBranch'); assert.ok(request);
  await view.send({ ...request, type: 'skillBranchSelected', branch: 'origin/main' }); assert.equal(input.value, 'origin/main');
  const next = new view.dom.window.KeyboardEvent('keydown', { key: 'ArrowDown', altKey: true, bubbles: true });
  input.dispatchEvent(next); await view.tick();
  const stale = view.requests.findLast(r => r.type === 'pickSkillBranch');
  await view.change('[id="wiki-input-merge-repo.base"]', 'new/edit', 'input');
  await view.send({ ...stale, type: 'skillBranchSelected', branch: 'old/value' }); assert.equal(input.value, 'new/edit');
});

for (const profile of ['group', 'repository']) test(profile + ' Wiki Doctor uses a direct correlated request and v9 page types', async t => {
  const current = snapshot(profile, ['query', 'ingest', 'commit-draft', 'ba-verification']);
  Object.assign(current.skillsContext.installed, { wikiDoctor: true, wikiContractVersion: 9 });
  const view = await mount(t, profile, undefined, [], current);
  assert.equal(view.document.getElementById('skill-tool-commit-reviewer'), null);
  assert.equal(view.document.getElementById('skill-feature-ba-verification'), null);
  view.document.querySelector('.wiki-doctor button').click();
  await view.tick();
  const request = view.requests.findLast(r => r.type === 'runWikiDoctor');
  assert.ok(request);
  const result = { status: '有警告', checks: [{ name: 'index', status: 'warning', detail: 'index is missing', action: 'run lint' }] };
  await view.send({ ...request, type: 'wikiDoctor', requestId: 'stale', result });
  assert.doesNotMatch(view.document.querySelector('.wiki-doctor').textContent, /run lint/);
  await view.send({ ...request, type: 'wikiDoctor', result });
  assert.match(view.document.querySelector('.wiki-doctor').textContent, /run lint/);
  assert.equal(view.document.querySelector('.wiki-copy-button').textContent, '複製提示詞');
  view.document.getElementById('skill-feature-ingest').click();
  await view.tick();
  await view.change('[id="wiki-input-ingest.pageType"]', '業務需求');
  assert.match(view.document.querySelector('.wiki-prompt-preview').textContent, /wiki\/requirements\/.*AC-\*/);
});

test('Release advanced form binds only verified publications and distinct workspace peers', async t => {
  const current = snapshot('group', ['release-review']);
  const project = current.skillsContext.repositories[0].path;
  const peer = { name: 'peer', path: current.groupRoot + '/peer' };
  current.skillsContext.reviewerRepositories.push(peer);
  current.skillsContext.launchV2 = true;
  current.skillsContext.reviewerCapabilities = { 'release-reviewer': { schema: 'ReviewCapabilities/v1',
    skill_version: '0.14.0', tool: 'release-reviewer', features: { review_history: true, rollout_review: true, fsmonitor_control: true } } };
  const view = await mount(t, 'group', undefined, [], current);
  view.document.getElementById('skill-tool-release-reviewer').click();
  await view.tick();
  await view.change('[id="wiki-input-release-review.repo"]', project);
  await view.change('[id="wiki-input-release-review.base"]', 'main', 'input');
  await view.change('[id="wiki-input-release-review.head"]', 'feature', 'input');
  const row = { tool: 'release-reviewer', requestId: 'a'.repeat(32), repository: 'service', repositoryPath: project, base: 'main',
    head: 'feature', state: 'published', comparisonAvailable: true, phase: 'complete', updatedAt: '2026-12-01', fetchCount: 0, packCacheHits: 0 };
  await view.send({ type: 'reviewSessions', revision: 'group-revision', tool: 'release-reviewer',
    sessions: [row, { ...row, requestId: 'b'.repeat(32), comparisonAvailable: false }, { ...row, requestId: 'c'.repeat(32), repositoryPath: peer.path }] });
  const options = view.document.querySelector('.review-options');
  assert.equal(options.open, false);
  options.open = true;
  assert.equal(options.querySelector('select').options.length, 2);
  await view.change('.review-options select', row.requestId);
  await view.change('.review-options fieldset select', peer.path);
  options.querySelector('input[type=checkbox]').click();
  await view.tick();
  view.document.querySelector('.skills-action-bar .primary').click();
  await view.tick();
  const inputs = view.requests.findLast(r => r.type === 'copySkillGuidePrompt').inputs;
  assert.equal(inputs['release-review.previous'], row.requestId);
  assert.equal(inputs['release-review.noFsmonitor'], 'true');
  assert.deepEqual(JSON.parse(inputs['release-review.rollout']), [{ path: peer.path,
    rollout: { current: 'HEAD', planned: 'HEAD', deploy_first: 'either', rollback_first: 'either' } }]);
  await view.change('[id="wiki-input-release-review.repo"]', peer.path);
  assert.equal(options.querySelector('select').value, '');
  assert.equal(options.querySelector('fieldset fieldset'), null);
});
