import assert from 'node:assert/strict';
import test from 'node:test';
import {
  buildWikiGuideContext, buildWikiGuidePrompt, canCopyWikiPrompt, createDefaultWikiGuideInputs, wikiGuideCards, WIKI_DIAGRAM_TYPES
} from '../../src/webview/codebaseWikiGuideData';

test('defines the complete offline Codebase LLM Wiki guide and working default selections', () => {
  assert.equal(wikiGuideCards.length, 10);
  assert.deepEqual(wikiGuideCards.map((card) => card.id), [
    'install', 'ingest', 'query', 'functional-exploration', 'lint', 'audit', 'adr', 'synthesis', 'visualize', 'archaeology'
  ]);

  const defaults = createDefaultWikiGuideInputs();
  assert.equal(defaults['install.operation'], undefined);
  assert.equal(defaults['ingest.mode'], '互動');
  assert.equal(defaults['lint.operation'], '品質檢查');
  assert.equal(wikiGuideCards.find((card) => card.id === 'install')!.fields.length, 0);
  assert.equal(canCopyWikiPrompt(wikiGuideCards.find((card) => card.id === 'install')!, defaults), false);
});

test('Wiki workspace context points helpers at the managed WorkflowKit runner', () => {
  const runner = { script_path: 'C:/工作區/.agents/gitlab-workspace-kit/run.py', script_sha256: 'a'.repeat(64) };
  const context = buildWikiGuideContext({ profile: 'group', root: 'C:/工作區', groupRoot: 'C:/工作區',
    repositories: [{ name: '服務 A', path: 'C:/工作區/服務 A' }], workflowKitVersion: '1.3.5', workflowKitRunner: runner });
  assert.match(context, /WorkflowKit helper runner/);
  assert.match(context, /python -X utf8 -B "C:\/工作區\/\.agents\/gitlab-workspace-kit\/run\.py" --/);
  assert.match(context, /保留原參數/);
});

test('visualization prompts cover the ten supported types and preserve evidence and publishing gates', () => {
  const card = wikiGuideCards.find(item => item.id === 'visualize')!;
  const defaults = createDefaultWikiGuideInputs();
  assert.equal(defaults['visualize.type'], '架構圖');
  assert.equal(canCopyWikiPrompt(card, defaults), false);
  assert.equal(WIKI_DIAGRAM_TYPES.length, 10);
  for (const type of WIKI_DIAGRAM_TYPES) {
    const inputs = { ...defaults, 'visualize.topic': '付款流程', 'visualize.type': type.label, 'visualize.scope': 'service/src' };
    assert.equal(canCopyWikiPrompt(card, inputs), true);
    const group = buildWikiGuidePrompt('visualize', inputs, { profile: 'group', repositories: [] });
    assert.ok(group.includes(type.value));
    assert.match(group, /Repo\/path/);
    assert.match(group, /validate、deliver、check 與 browser-check/);
    assert.match(group, /保留既有圖表/);
  }
  assert.equal(canCopyWikiPrompt(card, { ...defaults, 'visualize.topic': '付款', 'visualize.type': 'invalid' }), false);
  assert.match(buildWikiGuidePrompt('visualize', { ...defaults, 'visualize.topic': '付款' }, { profile: 'repository', root: '/project', repositories: [] }), /目前 Repo 的 Wiki/);
});

test('builds prompts from required values while retaining Unicode, spaced paths, and multiline questions', () => {
  const defaults = createDefaultWikiGuideInputs();
  const inputs = {
    ...defaults,
    'query.question': '退款 API 如何處理逾時？\n需要指出設定檔和呼叫路徑。',
    'audit.scope': 'src/payments'
  };

  assert.equal(canCopyWikiPrompt(wikiGuideCards.find((card) => card.id === 'install')!, inputs), false);
  assert.equal(canCopyWikiPrompt(wikiGuideCards.find((card) => card.id === 'query')!, inputs), true);
  assert.match(buildWikiGuidePrompt('install', inputs), /工具抽屜的一張套件卡/);
  assert.ok(buildWikiGuidePrompt('query', inputs).includes(inputs['query.question']));
  assert.match(buildWikiGuidePrompt('audit', inputs), /wiki\/synthesis\/code-audit\.md/);
});

test('preserves the selected Wiki authorization policy in generated prompts', () => {
  const inputs = {
    ...createDefaultWikiGuideInputs(),
    'ingest.path': 'src/payments',
    'query.question': 'PaymentService 如何處理退款？',
    'archaeology.target': 'discount_code',
    'adr.title': '改採事件佇列',
    'synthesis.topic': '付款重試',
    'ingest.mode': '互動'
  };

  assert.match(buildWikiGuidePrompt('ingest', inputs), /等待我確認/);
  assert.match(buildWikiGuidePrompt('query', inputs), /不修改任何檔案/);
  assert.match(buildWikiGuidePrompt('lint', inputs), /修復前等待我確認/);
  assert.match(buildWikiGuidePrompt('audit', inputs), /不得執行程式、測試或自動修正/);
  assert.match(buildWikiGuidePrompt('archaeology', inputs), /唯讀調查/);

  const batchInputs = { ...inputs, 'ingest.mode': '批次' };
  assert.match(buildWikiGuidePrompt('ingest', batchInputs), /Batch Ingest/);
  assert.equal(canCopyWikiPrompt(wikiGuideCards.find((card) => card.id === 'install')!, inputs), false);
  assert.match(buildWikiGuidePrompt('lint', { ...inputs, 'lint.operation': '重建索引' }), /重建 wiki\/index\.md/);
  assert.match(buildWikiGuidePrompt('adr', inputs), /改採事件佇列/);
  assert.match(buildWikiGuidePrompt('synthesis', inputs), /付款重試/);
});

test('adds the selected Group and actual local Repo names and paths to copied prompts', () => {
  const root = 'C:\\workspace with spaces\\皜祈岫 Group';
  const repositories = [
    { name: 'renamed-service', path: root + '\\renamed-service' },
    { name: 'unmapped-tools', path: root + '\\unmapped-tools' }
  ];
  const context = buildWikiGuideContext({
    groupRoot: root, workflowKitVersion: '0.9.0', repositories, repositoryScanStatus: 'ready'
  });
  assert.ok(context.includes(root));
  assert.ok(context.includes('0.9.0'));
  assert.ok(context.includes('renamed-service → ' + root + '\\renamed-service'));
  assert.ok(context.includes('unmapped-tools → ' + root + '\\unmapped-tools'));
  assert.equal(context.includes('team/renamed-service'), false);

  const inputs = { ...createDefaultWikiGuideInputs(), 'query.question': 'Retry failed requests' };
  const prompt = buildWikiGuidePrompt('query', inputs, { groupRoot: root, repositories, repositoryScanStatus: 'ready' });
  assert.match(prompt, /Wiki-first/);
  assert.ok(prompt.includes('Retry failed requests'));
});
test('rejects unknown guide cards instead of copying an empty prompt', () => {
  assert.throws(() => buildWikiGuidePrompt('missing', {}), /未知的 Codebase LLM Wiki 功能/);
});

test('functional exploration starts from current sources and remains read-only in both profiles', () => {
  const inputs = createDefaultWikiGuideInputs();
  const card = wikiGuideCards.find((item) => item.id === 'functional-exploration')!;
  assert.equal(canCopyWikiPrompt(card, inputs), true);
  const native = buildWikiGuidePrompt(card.id, inputs, {
    profile: 'repository', root: 'C:\\工作區 with spaces\\service', repositories: [], repositoryScanStatus: 'ready'
  });
  assert.match(native, /functional_exploration.*先從目前原始碼/s);
  assert.match(native, /只探索單一所選 Repo/);
  assert.match(native, /功能、來源、覆蓋、排除與缺口/);
  assert.match(native, /不執行目標程式或測試/);
  assert.match(native, /不保存文件/);
  assert.equal(native.includes('逐一探索所選 Group'), false);
  assert.match(buildWikiGuidePrompt(card.id, inputs), /有效直屬 Repo.*Repo\/path/);
  assert.match(buildWikiGuidePrompt('query', { 'query.question': '退款流程？' }), /Wiki-first.*先讀取 wiki\/index.md/s);
});



test('full ingest does not require a single path and keeps native scope within the Repo', () => {
  const inputs = { ...createDefaultWikiGuideInputs(), 'ingest.scope': '全部專案' };
  const card = wikiGuideCards.find((item) => item.id === 'ingest')!;
  assert.equal(canCopyWikiPrompt(card, inputs), true);
  const native = buildWikiGuidePrompt('ingest', inputs, { profile: 'repository', root: '/project', repositories: [] });
  assert.match(native, /只涵蓋目前所選 Repo/);
  assert.match(native, /逐檔 hash.*部分完成/s);
  assert.equal(native.includes('--scope group'), false);
  assert.match(buildWikiGuidePrompt('ingest', inputs), /全部合法直屬本機 Git Repo.*尚未對應 GitLab/s);
});

test('full ingest respects interactive confirmation and preserves batch authorization in both profiles', () => {
  const defaults = { ...createDefaultWikiGuideInputs(), 'ingest.scope': '全部專案' };
  for (const profile of ['group', 'repository'] as const) {
    const context = { profile, root: 'C:/workspace', repositories: [] };
    const interactive = buildWikiGuidePrompt('ingest', { ...defaults, 'ingest.mode': '互動' }, context);
    assert.match(interactive, /預覽後等待我確認/);
    assert.match(interactive, /確認前不得寫入 Wiki、index、log 或 coverage ledger/);
    assert.match(interactive, /來源或範圍變動.*重新預覽/s);
    assert.match(interactive, /相同 scope 重新 validate/);
    const batch = buildWikiGuidePrompt('ingest', { ...defaults, 'ingest.mode': '批次' }, context);
    assert.match(batch, /批次請求授權依 Batch Ingest/);
    assert.doesNotMatch(batch, /預覽後等待我確認/);
  }
});

test('functional exploration and audit offer report destinations without changing legacy defaults', () => {
  const defaults = createDefaultWikiGuideInputs();
  for (const profile of ['group', 'repository'] as const) {
    const context = { profile, root: 'C:/workspace', repositories: [] };
    const exploration = buildWikiGuidePrompt('functional-exploration', defaults, context);
    assert.match(exploration, /不保存文件.*不修改 Wiki/s);
    const saved = buildWikiGuidePrompt('functional-exploration', {
      ...defaults, 'functional-exploration.scope': '付款流程', 'functional-exploration.destination': '保存 Wiki'
    }, context);
    assert.match(saved, /wiki\/synthesis\/functional-exploration/);
    assert.match(saved, /wiki\/coverage\/functional-exploration/);
    assert.match(saved, /個別 scan.*validate/s);
    assert.match(saved, /來源漂移或報告無效時停止保存/);
    assert.match(saved, /Wiki 交易內再次驗證.*人工 notes/s);
    assert.doesNotMatch(saved, /本次只在回覆中輸出/);
    assert.match(buildWikiGuidePrompt('audit', defaults, context), /保存至 wiki\/synthesis\/code-audit-all\.md/);
    const audit = buildWikiGuidePrompt('audit', { ...defaults, 'audit.destination': '對話' }, context);
    assert.match(audit, /只在對話回報/);
    assert.match(audit, /不得修改 Wiki、index 或 log/);
    assert.doesNotMatch(audit, /保存至 wiki/);
  }
});

test('selected Group Repo remains the source for full ingest and exploration', () => {
  const root = 'C:/workspace', repository = `${root}/service`;
  const context = { profile: 'group' as const, root, repositories: [{ name: 'service', path: repository }] };
  const inputs = { ...createDefaultWikiGuideInputs(), 'wiki.sourceRepo': repository, 'wiki.scope': 'repository',
    'ingest.scope': '全部專案', 'ingest.mode': '互動', 'functional-exploration.destination': '保存 Wiki' };
  const ingest = buildWikiGuidePrompt('ingest', inputs, context);
  assert.match(ingest, /只涵蓋所選 Repo/);
  assert.doesNotMatch(ingest, /涵蓋全部合法直屬本機 Git Repo/);
  const exploration = buildWikiGuidePrompt('functional-exploration', inputs, context);
  assert.match(exploration, /只探索所選 Repo/);
  assert.doesNotMatch(exploration, /逐一探索所選 Group/);
  assert.doesNotMatch(exploration, /品質檢查只讀檔/);
});

test('v9 business page types preserve the Group source, preview and whole-scope coverage', () => {
  const context = { profile: 'group' as const, root: 'C:/group', wikiContractVersion: 9, repositories: [{ name: 'alpha', path: 'C:/group/alpha' }] };
  for (const [pageType, directory] of [['業務流程', 'processes'], ['業務規則', 'rules'], ['業務需求', 'requirements']]) {
    const inputs = { 'wiki.sourceRepo': 'C:/group/alpha', 'wiki.scope': 'repository', 'ingest.scope': '全部專案', 'ingest.pageType': pageType };
    const prompt = buildWikiGuidePrompt('ingest', inputs, context);
    assert.ok(prompt.includes('wiki/' + directory + '/'));
    assert.match(prompt, /預覽/);
    assert.match(prompt, /alpha/);
    assert.match(prompt, /ingest-coverage/);
    if (pageType === '業務需求') assert.match(prompt, /AC-\*/);
    assert.throws(() => buildWikiGuidePrompt('ingest', inputs, { ...context, wikiContractVersion: 8 }), /v9/);
    assert.match(buildWikiGuidePrompt('ingest', { ...inputs, 'ingest.mode': '批次' }, context), /批次/);
  }
});
