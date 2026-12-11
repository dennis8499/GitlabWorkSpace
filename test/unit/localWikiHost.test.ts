import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdir, mkdtemp, readdir, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import type { SkillsContext } from '../../src/workspace/workspaceProtocol';

const vscodeApi = { workspace: { getConfiguration: () => ({ get: (_key: string, fallback: unknown) => fallback }) } };
const loader = require('node:module'), original = loader._load;
loader._load = (name: string, ...args: unknown[]) => name === 'vscode' ? vscodeApi : original(name, ...args);
let WorkspacePanel: any;
try { ({ WorkspacePanel } = require('../../src/workspace/workspacePanel')); } finally { loader._load = original; }

async function fixture(t: test.TestContext, profile: 'group' | 'repository' = 'group') {
  const directory = await mkdtemp(path.join(os.tmpdir(), 'glw-local-wiki-host-'));
  t.after(() => rm(directory, { recursive: true, force: true }));
  const repository = profile === 'group' ? path.join(directory, '服務') : directory;
  await mkdir(repository, { recursive: true });
  const context = { root: directory, mode: profile, revision: 'skills-current', workspaceRoot: directory,
    installed: { status: 'installed', version: '1.14.0' },
    availableFeatures: ['query', 'ingest', 'lint', 'functional-exploration', 'audit', 'archaeology'],
    repositories: [{ name: '服務', path: repository }] } as SkillsContext;
  const panel = Object.assign(Object.create(WorkspacePanel.prototype), {
    operationPhase: () => undefined,
    context: { globalStorageUri: { fsPath: path.join(directory, 'storage') }, extensionUri: { fsPath: directory } },
    refreshWorkflowKit: async () => undefined,
    workflowKit: { verifyInstallation: async () => ({ marker: { version: context.installed.version, sha256: 'a'.repeat(64) } }), assertInstallationCurrent: async () => undefined },
    getSkillsContext: () => context,
    session: { getClient: async () => assert.fail('local Wiki cannot require a GitLab client') },
    workflowCliSpec: async (title: string, root: string, name: string, prompt: string, extraRoots: string[] = []) => ({
      title, root, prompt, skill: { name, path: path.join(root, '.agents', 'skills', name, 'SKILL.md') }, writableRoots: [root, ...extraRoots]
    })
  });
  return { directory, repository, context, panel };
}

for (const profile of ['group', 'repository'] as const) test(`Host pins ${profile} local Wiki permissions and overrides forged profile values`, async t => {
  const f = await fixture(t, profile), runtime = path.join(f.directory, '.gitlab-workspace', 'runtime');
  const operations: Record<string, Record<string, string>> = {
    query: { 'query.question': 'How?' },
    ingest: { 'ingest.path': profile === 'group' ? '服務' : '.', 'ingest.scope': '單一路徑', 'ingest.mode': '互動' },
    lint: { 'lint.operation': '品質檢查' },
    'functional-exploration': { 'functional-exploration.scope': '付款流程' },
    archaeology: { 'archaeology.target': 'src/payment.ts' }
  };
  for (const [operation, fields] of Object.entries(operations)) {
    await t.test(operation, async () => {
      const inputs = { 'wiki.sourceRepo': f.repository, 'wiki.profile': profile === 'group' ? 'repository' : 'group', ...fields };
      const spec = await f.panel.prepareSkillGuideTask({ featureId: operation, inputs, revision: f.context.revision });
      assert.equal(spec.executionRoot, runtime);
      assert.deepEqual(spec.writableRoots, operation === 'ingest' ? [path.join(f.directory, 'wiki'), runtime] : [runtime]);
      assert.equal(spec.writableRoots.includes(f.directory), false);
      assert.equal(spec.writableRoots.includes(f.repository), false);
      assert.ok(spec.prompt.includes(JSON.stringify(f.directory)));
      assert.match(spec.prompt, /不得由 cwd 推導另一份 Wiki/);
    });
  }
  assert.deepEqual(await readdir(f.repository), []);
});

test('Wiki index rebuilding can update only the Wiki and helper runtime', async t => {
  const f = await fixture(t), runtime = path.join(f.directory, '.gitlab-workspace', 'runtime');
  const spec = await f.panel.prepareSkillGuideTask({ featureId: 'lint', revision: f.context.revision,
    inputs: { 'lint.operation': '重建索引' } });
  assert.equal(spec.executionRoot, runtime);
  assert.deepEqual(spec.writableRoots, [path.join(f.directory, 'wiki'), runtime]);
  assert.equal(spec.writableRoots.includes(f.directory), false);
  assert.equal(spec.writableRoots.includes(f.repository), false);
  assert.match(spec.prompt, /重建 wiki\/index\.md/);
});

test('NotebookLM export grants its explicit generated output without granting raw source writes', async t => {
  const f = await fixture(t), runtime = path.join(f.directory, '.gitlab-workspace', 'runtime');
  f.context.availableFeatures.push('notebooklm-export');
  const spec = await f.panel.prepareSkillGuideTask({ featureId: 'notebooklm-export', revision: f.context.revision,
    inputs: { 'notebooklm-export.root': '.' } });
  assert.equal(spec.executionRoot, runtime);
  assert.deepEqual(spec.writableRoots, [path.join(f.directory, 'wiki'), runtime, path.join(f.directory, '.notebooklm')]);
  assert.equal(spec.writableRoots.includes(f.directory), false);
  assert.equal(spec.writableRoots.includes(f.repository), false);
});

for (const profile of ['group', 'repository'] as const) test(`${profile} report destinations grant only the selected Wiki write surface`, async t => {
  const f = await fixture(t, profile), runtime = path.join(f.directory, '.gitlab-workspace', 'runtime');
  const prepare = (featureId: string, inputs: Record<string, string>) => f.panel.prepareSkillGuideTask({
    featureId, revision: f.context.revision, inputs
  });
  const exploration = await prepare('functional-exploration', { 'functional-exploration.destination': '保存 Wiki' });
  assert.deepEqual(exploration.writableRoots, [path.join(f.directory, 'wiki'), runtime]);
  assert.match(exploration.prompt, /explore-functions\.py validate/);
  assert.match(exploration.prompt, /wiki-exploration-write\.py/);
  const audit = await prepare('audit', { 'audit.destination': '對話' });
  assert.deepEqual(audit.writableRoots, [runtime]);
  assert.match(audit.prompt, /不得修改 Wiki、index 或 log/);
  const savedAudit = await prepare('audit', { 'audit.destination': '保存 Wiki' });
  assert.deepEqual(savedAudit.writableRoots, [path.join(f.directory, 'wiki'), runtime]);
  assert.equal(exploration.writableRoots.includes(f.repository), false);
  assert.equal(savedAudit.writableRoots.includes(f.repository), false);
});

test('functional exploration binds the selected Group Repo and user scope to the save helper', async t => {
  const f = await fixture(t);
  const spec = await f.panel.prepareSkillGuideTask({ featureId: 'functional-exploration', revision: f.context.revision,
    inputs: { 'wiki.sourceRepo': f.repository, 'functional-exploration.scope': '  付款流程  ',
      'functional-exploration.destination': '保存 Wiki' } });
  const binding = createHash('sha256').update(JSON.stringify(['group', 'repo:服務', '付款流程'])).digest('hex');
  assert.match(spec.prompt, new RegExp(binding));
  assert.match(spec.prompt, /repo:服務/);
});

test('older WorkflowKit can report exploration in Chat but requires an update to save', async t => {
  const f = await fixture(t);
  f.context.installed = { status: 'installed', version: '1.5.0' };
  const prepare = (destination: string) => f.panel.prepareSkillGuideTask({ featureId: 'functional-exploration', revision: f.context.revision,
    inputs: { 'functional-exploration.destination': destination } });
  await prepare('對話');
  await assert.rejects(prepare('保存 Wiki'), /WorkflowKit 1\.14\.0 或更新版本/);
});
