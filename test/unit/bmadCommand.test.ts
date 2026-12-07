import assert from 'node:assert/strict';
import test from 'node:test';
import path from 'node:path';
import { bmadStatusRequest, buildBmadCommand } from '../../src/workspace/bmadCommand';
import { bmadKitTaskIssue } from '../../src/workspace/bmadKit';
import type { BmadCatalogNode, BmadWorkflowSnapshot } from '../../src/workspace/bmadProtocol';

function fixture(): BmadWorkflowSnapshot {
  const node: BmadCatalogNode = { id: 'build', module: 'BMad Method', skill: 'bmad-build', displayName: 'Build', menuCode: 'BD',
    description: '', action: '', args: '', phase: 'implement', required: true, precededBy: [], followedBy: [], outputLocation: '', outputs: [] };
  const root = path.resolve('command-fixture');
  const outputRoot = path.join(root, 'work output');
  const ticketScope = path.join(outputRoot, 'epic-orders');
  const inventory = path.join(ticketScope, 'tickets', 'tickets.toml');
  return { root, outputRoot, activeInitiative: 'epic-orders', revision: 'one', version: '7.2.0',
    guidanceVersion: '7.2.0', compatibility: 'verified',
    installation: { state: 'ready', reason: '' }, codex: { state: 'ready', skills: ['bmad-build', 'bmad'], reason: '' },
    observation: { state: 'watching' }, catalogSource: 'installed', nodes: [node], phases: [], edges: [],
    steps: [{ id: node.id, status: 'draft', summary: '', artifacts: [{ id: 'work', path: path.join(outputRoot, 'plan-task.md'),
      relativePath: 'work output/plan-task.md', fingerprint: 'hash', status: 'draft', reason: '' }] }],
    stories: [{ id: inventory + '#1', label: 'Ticket one', mode: 'ticket', status: 'planned', ticketRef: '1',
      ticketScope, path: inventory, inventoryPath: inventory, association: 'confirmed', reason: '' }],
    currentCandidates: [], recommendations: [], watchDirectories: [], diagnostics: [] };
}

test('reference commands can be copied before installation, but task prompts require a ready BMAD', () => {
  const snapshot = fixture(); snapshot.installation = { state: 'missing', reason: '未安裝' }; snapshot.root = undefined;
  assert.throws(() => buildBmadCommand(snapshot, { revision: 'one', command: 'task', requirement: '修復問題' }), /尚未準備完成/);
  assert.equal(buildBmadCommand(snapshot, { revision: 'one', command: 'codex' }), 'codex');
  assert.equal(buildBmadCommand(snapshot, { revision: 'one', command: 'skill', skill: 'bmad-build' }), '$bmad-build');
  assert.equal(buildBmadCommand(snapshot, { revision: 'one', command: 'skill', skill: 'bmad-project-context' }), '$bmad-project-context', 'Teaching remains available when the module is not installed');
});

test('task prompts retain multiline requirements and the verified project root without advancing progress', () => {
  const snapshot = fixture(), before = JSON.stringify(snapshot);
  const requirement = '檢查付款流程\n完成畫面與測試';
  const prompt = buildBmadCommand(snapshot, { revision: 'one', command: 'task', requirement });
  assert.match(prompt, /^\$bmad\n/);
  assert.ok(prompt.includes(snapshot.root!));
  assert.ok(prompt.includes(JSON.stringify(snapshot.outputRoot)));
  assert.ok(prompt.includes(JSON.stringify(snapshot.activeInitiative)));
  assert.ok(prompt.includes(requirement));
  const managedPrompt = buildBmadCommand(snapshot, { revision: 'one', command: 'task', requirement },
    { script_path: 'C:/Group/.agents/gitlab-workspace-kit/run.py', script_sha256: 'a'.repeat(64) });
  assert.match(managedPrompt, /C:\/Group\/\.agents\/gitlab-workspace-kit\/run\.py/);
  assert.match(managedPrompt, /-- <原執行檔及參數>/);
  assert.equal(JSON.stringify(snapshot), before);
  assert.throws(() => buildBmadCommand(snapshot, { revision: 'one', command: 'task', requirement: '   ' }), /請填寫/);
  assert.throws(() => buildBmadCommand(snapshot, { revision: 'old', command: 'task', requirement }), /已變更/);
  assert.throws(() => buildBmadCommand(snapshot, { revision: 'one', command: 'task', requirement: 'x\0y' }), /格式無效/);
  snapshot.codex.skills = ['bmad-build'];
  assert.throws(() => buildBmadCommand(snapshot, { revision: 'one', command: 'task', requirement }), /尚未準備完成/);
});

test('bundled tasks require a verified kit while independently observed external installations remain usable', () => {
  const bundled = { status: 'installed', bmadMode: 'bundled', workspaceContract: 2, installerApi: 1,
    integrity: 'verified', interfaceCompatibility: 'compatible', capabilities: ['bmad-workflow'] } as const;
  assert.equal(bmadKitTaskIssue({ ...bundled, capabilities: [...bundled.capabilities] }), undefined);
  assert.match(bmadKitTaskIssue({ ...bundled, integrity: 'unverified', capabilities: [...bundled.capabilities] })!, /尚未通過驗證/);
  assert.match(bmadKitTaskIssue({ ...bundled, capabilities: [] })!, /尚未通過驗證/);
  assert.match(bmadKitTaskIssue({ status: 'error' })!, /尚未確認/);
  assert.equal(bmadKitTaskIssue({ status: 'installed', bmadMode: 'external', capabilities: [] }), undefined);
  assert.equal(bmadKitTaskIssue({ status: 'missing' }), undefined);
});

test('an ambiguous or orphan ticket cannot invent a native ticket reference', () => {
  const snapshot = fixture(), story = snapshot.stories[0];
  const request = { revision: 'one', command: 'skill' as const, skill: 'bmad-build', storyId: story.id };
  story.association = 'ambiguous';
  assert.throws(() => buildBmadCommand(snapshot, request), /尚未確認/);
  story.association = 'confirmed'; delete story.ticketRef;
  assert.throws(() => buildBmadCommand(snapshot, request), /正式 Ticket 識別/);
  snapshot.nodes.push({ ...snapshot.nodes[0], id: 'po', skill: 'bmad-agent-po' });
  const inspection = { ...request, skill: 'bmad-agent-po' };
  assert.equal(bmadStatusRequest(snapshot, inspection), true);
  const prompt = buildBmadCommand(snapshot, inspection);
  assert.match(prompt, /^\$bmad-agent-po/);
  assert.match(prompt, /唯讀核對/);
  assert.ok(prompt.includes(JSON.stringify('work output/epic-orders/tickets/tickets.toml')));
  assert.doesNotMatch(prompt, /ticket "[^"]+"/);
});

test('parallel tickets keep their exact references even when they share one tracking file', () => {
  const snapshot = fixture(), first = snapshot.stories[0];
  snapshot.stories = ['1.1', '1.10'].map(ref => ({ ...first, id: `${first.path}#${ref}`, ticketRef: ref }));
  const commands = snapshot.stories.map(story => buildBmadCommand(snapshot, { revision: 'one', command: 'skill', skill: 'bmad-build', storyId: story.id }));
  assert.notEqual(commands[0], commands[1]);
  assert.match(commands[0], /^\$bmad-build ticket "1\.1"\n/);
  assert.match(commands[1], /^\$bmad-build ticket "1\.10"\n/);
  assert.ok(commands.every(cmd => cmd.includes(JSON.stringify('work output/epic-orders/tickets/tickets.toml'))));
});

test('native commands carry the exact observed plan or ticket identity', () => {
  const snapshot = fixture(), before = JSON.stringify(snapshot);
  assert.equal(buildBmadCommand(snapshot, { revision: 'one', command: 'skill', stepId: 'build', artifactId: 'work' }), '$bmad-build "work output/plan-task.md"');
  const selected = buildBmadCommand(snapshot, { revision: 'one', command: 'skill', skill: 'bmad-build', storyId: snapshot.stories[0].id });
  assert.match(selected, /^\$bmad-build ticket "1"\n/);
  assert.ok(selected.includes(JSON.stringify('work output/epic-orders')));
  assert.equal(JSON.stringify(snapshot), before, 'Copying cannot advance progress');
  const status = { ...snapshot.nodes[0], id: 'status', skill: 'bmad', action: 'status' };
  snapshot.nodes.push(status);
  assert.equal(buildBmadCommand(snapshot, { revision: 'one', command: 'skill', stepId: status.id }), '$bmad status');
});

test('a blocked ticket cannot dispatch Build and accepted Auto plans enter follow-up review', () => {
  const snapshot = fixture(), story = snapshot.stories[0];
  snapshot.codex.skills.push('wk-build', 'bmad-build-auto');
  snapshot.autoBuild = { state: 'ready', synchronousSubagents: true, gitSandbox: 'verified', reason: '' };
  const request = { revision: 'one', command: 'entry' as const, entry: 'build' as const,
    operation: 'resume' as const, storyId: story.id };
  story.status = story.nativeStatus = 'blocked';
  assert.throws(() => buildBmadCommand(snapshot, request), /受阻/);
  assert.throws(() => buildBmadCommand(snapshot, { revision: 'one', command: 'skill', skill: 'bmad-build', storyId: story.id }), /受阻/);
  for (const status of ['built', 'done']) {
    story.nativeStatus = status;
    assert.match(buildBmadCommand(snapshot, { ...request, nativeSkill: 'bmad-build-auto' }), /follow-up review/);
  }
});

test('stale, removed, forged and out-of-root work cannot produce a resume command', () => {
  const snapshot = fixture();
  for (const request of [null, [], { revision: 'old', command: 'install' }, { revision: 'one', command: 'shell' },
    { revision: 'one', command: 'skill', skill: 'bmad-build & calc' },
    { revision: 'one', command: 'skill', stepId: 'build', skill: 'bmad' },
    { revision: 'one', command: 'skill', stepId: 'build', artifactId: 'deleted' },
    { revision: 'one', command: 'skill', stepId: 'build', storyId: 'deleted' },
    { revision: 'one', command: 'install', script: 'bad' }]) assert.throws(() => buildBmadCommand(snapshot, request as any));
  snapshot.steps[0].artifacts[0].path = path.resolve(snapshot.root!, '..', 'outside.md');
  assert.throws(() => buildBmadCommand(snapshot, { revision: 'one', command: 'skill', stepId: 'build', artifactId: 'work' }), /超出/);
  snapshot.observation.state = 'error';
  assert.throws(() => buildBmadCommand(snapshot, { revision: 'one', command: 'skill', stepId: 'build', storyId: snapshot.stories[0].id }), /重新偵測/);
});
