import assert from 'node:assert/strict';
import test from 'node:test';
import * as fs from 'node:fs/promises';
import * as os from 'node:os';
import * as path from 'node:path';
import { buildBmadCommand } from '../../src/workspace/bmadCommand';
import type { BmadWorkflowSnapshot } from '../../src/workspace/bmadProtocol';
import { readBmadWorkflow } from '../../src/workspace/bmadWorkflow';
import { WorkflowKitService } from '../../src/workspace/workflowKitService';

const uri = (fsPath: string) => ({ scheme: 'file', fsPath, toString: () => `file:${fsPath}` });
const configuredRoots = new Map<string, string>();
const opened: string[] = [], shown: string[] = [], copied: string[] = [], terminals: any[] = [];
const fixtureExecutable = { file: 'fixture-codex', version: '0.169.0' };
const watches: Array<{ base: string; pattern: string }> = [];
let _terminalAvailable = true;
const vscode = {
  Uri: { file: uri, joinPath: (base: ReturnType<typeof uri>, ...parts: string[]) => uri(path.join(base.fsPath, ...parts)) },
  RelativePattern: class { constructor(public baseUri: ReturnType<typeof uri>, public pattern: string) {} },
  workspace: {
    isTrusted: true, workspaceFolders: [] as Array<{ uri: ReturnType<typeof uri>; name: string }>,
    getConfiguration: (_section: string, resource?: ReturnType<typeof uri>) => ({ get: (key: string, fallback: unknown) => key === 'projectRoot' ? configuredRoots.get(resource?.toString() ?? '') ?? fallback : fallback }),
    createFileSystemWatcher: (pattern: any) => {
      watches.push({ base: pattern.baseUri.fsPath, pattern: pattern.pattern });
      const subscribe = (_changed: unknown) => ({ dispose: () => undefined });
      return { onDidCreate: subscribe, onDidChange: subscribe, onDidDelete: subscribe, dispose: () => undefined };
    },
    openTextDocument: async (target: ReturnType<typeof uri>) => { opened.push(target.fsPath); return { uri: target }; }
  },
  env: { clipboard: { writeText: async (text: string) => { copied.push(text); } } },
  window: { showTextDocument: async (document: any) => { if (document.fsPath) shown.push(document.fsPath); },
    createTerminal: (options: unknown) => { terminals.push(options); return { show: () => undefined,
      sendText: () => { throw new Error('BMAD terminal must remain empty'); } }; } }
};
const loader = require('node:module') as { _load(name: string, parent: unknown, main: boolean): unknown };
const originalLoad = loader._load;
loader._load = (name, parent, main) => name === 'vscode' ? vscode : originalLoad(name, parent, main);
let WorkspacePanel: typeof import('../../src/workspace/workspacePanel').WorkspacePanel;
try { ({ WorkspacePanel } = require('../../src/workspace/workspacePanel')); }
finally { loader._load = originalLoad; }

const CATALOG = ['module,skill,display-name,menu-code,description,action,args,phase,preceded-by,followed-by,required,output-location,outputs',
  'BMad Method,bmad-agent-pm,PRD,PRD,Requirements,,,plan,,,true,,prd',
  'BMad Method,bmad-build,Build,BD,Build,,,implement,,,true,,plan',
  'BMad Core Tools,bmad,Help,BH,Help,,,anytime,,,false,,'].join('\n');
const METHOD_RECORD = '.agents/skills/bmod-method/bmod.toml';
const PRD = '_bmad-output/prd-payment/prd-payment.md';
function memory() {
  const values = new Map<string, unknown>();
  return { get: <T>(key: string, fallback?: T) => values.has(key) ? values.get(key) as T : fallback,
    update: async (key: string, value: unknown) => { values.set(key, value); } };
}
async function fixture(t: test.TestContext) {
  const base = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), 'bmad-host-test-')));
  const root = path.join(base, '專案'), second = path.join(base, 'second'), extensionRoot = path.join(base, 'extension');
  async function write(target: string, relative: string, content: string) {
    const file = path.join(target, relative); await fs.mkdir(path.dirname(file), { recursive: true }); await fs.writeFile(file, content);
  }
  await fs.mkdir(root); await fs.mkdir(second); await fs.mkdir(path.join(base, 'storage'));
  await write(extensionRoot, 'resources/bmad/bmad-help.csv', CATALOG);
  for (const target of [root, second]) {
    await write(target, '.agents/skills/bmod-core-tools/bmod.toml', '[bmod]\ncode = "core-tools"\nversion = "7.2.0"\nskills = ["bmad"]\n');
    await write(target, METHOD_RECORD, '[bmod]\ncode = "method"\nversion = "7.2.0"\nskills = ["bmad-agent-pm", "bmad-build"]\n');
    await write(target, '_bmad/config.toml', '[core]\noutput_folder = "_bmad-output"\n');
    for (const runtime of ['scripts/config_utils.py', 'scripts/resolve_config.py', 'scripts/render_skill.py',
      'method/scripts/tickets.py', 'method/scripts/spec_lint.py', 'method/scripts/frontmatter.py']) {
      await write(target, `_bmad/${runtime}`, '# installed runtime\n');
    }
    for (const skill of ['bmad', 'bmad-build', 'bmad-agent-pm']) {
      await write(target, `.agents/skills/${skill}/SKILL.md`, `---\nname: ${skill}\n---\n`);
    }
  }
  configuredRoots.clear(); opened.length = 0; shown.length = 0; copied.length = 0; terminals.length = 0; watches.length = 0; _terminalAvailable = true;
  vscode.workspace.isTrusted = true;
  vscode.workspace.workspaceFolders = [{ uri: uri(root), name: '專案' }];
  let features = ['bmad-workflow']; let runtimeReason: string | undefined; let runtimeChecks = 0, kitChecks = 0;
  let kitState: import('../../src/workspace/workspaceProtocol').InstalledWorkflowKitState = { status: 'missing' };
  const outcomes: unknown[] = [], errors: unknown[] = [];
  const host: any = Object.assign(Object.create(WorkspacePanel!.prototype), {
    disposed: false, activeMode: 'bmad', webviewReady: true, panel: { visible: true },
    context: { workspaceState: memory(), extensionUri: uri(extensionRoot), globalStorageUri: uri(path.join(base, 'storage')),
      extension: { packageJSON: { version: 'test' } } }, session: { connectionEpoch: 0 },
    bmadAutoBuildProofs: new Map(),
    bmadRuntimeReason: undefined, sendSnapshot: () => undefined, post: (message: unknown) => errors.push(message),
    refreshWorkflowKitInstallState: async () => {
      kitChecks++; host.projectContext = await host.resolveProjectContext();
      host.workflowKit.setContext({ revision: host.projectContext.revision, root: host.projectContext.root, manual: false,
        profile: kitState.profile });
      await host.workflowKit.refreshStatus();
    }, noteOutcome: (outcome: unknown) => outcomes.push(outcome),
    refreshBmadEnvironment: async () => undefined,
    getSkillsContext: () => ({ root: host.projectContext?.root, availableFeatures: features }),
    checkBmadRuntime: async () => { runtimeChecks++; host.bmadRuntimeReason = runtimeReason; }
  });
  host.workflowKit = new WorkflowKitService({
    storagePath: base, extensionDirectory: extensionRoot, extensionVersion: 'test',
    readSource: () => 'github', writeSource: async () => undefined, pythonPath: () => 'python', reportPhase: () => undefined,
    runWithInstallProgress: (_version, task) => task(), releaseManager: { listReleases: async () => [] } as any,
    runHelper: async () => ({ ...kitState } as Record<string, unknown>)
  });
  host.projectContext = await host.resolveProjectContext();
  t.after(async () => {
    host.workflowKit.dispose();
    host.bmad?.dispose();
    assert.ok(path.basename(base).startsWith('bmad-host-test-'));
    await fs.rm(base, { recursive: true, force: true });
  });
  const refresh = async (): Promise<BmadWorkflowSnapshot> => { await host.refreshBmadWorkflow(); assert.ok(host.bmad?.snapshot); return host.bmad.snapshot; };
  return { host, root, second, write, refresh, outcomes, errors,
    setFeatures: (value: string[]) => { features = value; }, setRuntimeReason: (value?: string) => { runtimeReason = value; },
    setKitState: (value: typeof kitState) => { kitState = value; },
    checks: () => ({ runtime: runtimeChecks, kit: kitChecks }) };
}

async function waitForBmadRegistration(host: any) {
  // Registration schedules a delayed reconciliation even when the fixture's
  // watchers do not emit events. Wait for it before using a snapshot in a test.
  const deadline = Date.now() + 10_000;
  while ((host.bmad.registrationTimer || host.bmad.refreshTimer || host.bmad.pending) && Date.now() < deadline) await new Promise(resolve => setTimeout(resolve, 25));
  assert.ok(Date.now() < deadline, 'BMAD watcher registration must settle');
}

test('BMAD loads installed progress offline from the selected root and resolves configured roots canonically', async t => {
  const f = await fixture(t);
  // There is deliberately no GitLab account or selected Group.
  delete f.host.projectContext;
  const first = await f.refresh();
  assert.equal(first.root, await fs.realpath(f.root));
  assert.equal(f.host.projectContext.root, first.root);
  assert.equal(first.installation.state, 'ready');
  assert.equal(watches.find(watch => watch.base === first.root)?.pattern, '*', 'Root discovery must not subsume the narrower native directory registrations');
  configuredRoots.set(uri(f.root).toString(), '../second');
  const next = await f.refresh();
  assert.equal(next.root, await fs.realpath(f.second));
  assert.equal(f.host.projectContext.root, next.root);
  assert.notEqual(next.revision, first.revision);
});

test('BMAD CLI sends Codex and the clipboard to the same native output root', async t => {
  const f = await fixture(t);
  f.setKitState({ status: 'installed', version: '1.3.5', integrity: 'verified', workspaceContract: 2,
    installerApi: 1, capabilities: ['bmad-workflow'] } as any);
  await f.refresh(); await waitForBmadRegistration(f.host);
  const snapshot = await f.refresh();
  const request = { revision: snapshot.revision, command: 'task', requirement: '建立付款流程規格' };
  const prepared = await f.host.prepareBmadCli(request, fixtureExecutable, () => undefined);
  await f.host.copyBmadCommand(request);
  assert.ok(prepared.prompt.startsWith(copied.at(-1)!));
  assert.equal(prepared.root, await fs.realpath(f.root));
  assert.equal(prepared.skill.name, 'bmad');
  const [project, output, runtime] = prepared.writableRoots;
  assert.equal(project, prepared.root);
  assert.equal(path.dirname(output), path.join(f.host.context.globalStorageUri.fsPath, 'codex-bmad-artifacts'));
  assert.ok(prepared.prompt.includes(JSON.stringify(snapshot.outputRoot)));
  assert.equal(runtime, path.join(prepared.root, '.gitlab-workspace', 'runtime'));
  for (const current of [output, runtime]) assert.equal((await fs.lstat(current)).isDirectory(), true);
  assert.equal(terminals.length, 0, 'preparation alone does not create a terminal');
});

test('BMAD CLI project rules remain staged outside the original project writable scope', async t => {
  const f = await fixture(t);
  await f.write(f.root, '.agents/skills/wk-project/SKILL.md', '---\nname: wk-project\n---\nReview and propose project rules.\n');
  await f.write(f.root, 'AGENTS.md', 'Original project rules');
  f.setKitState({ status: 'installed', bmadMode: 'bundled', workspaceContract: 2, installerApi: 1,
    integrity: 'verified', interfaceCompatibility: 'compatible', capabilities: ['bmad-workflow', 'bmad-entrypoints'] });
  await f.refresh(); await waitForBmadRegistration(f.host);
  const snapshot = await f.refresh();
  const prepared = await f.host.prepareBmadCli({ revision: snapshot.revision, command: 'entry', entry: 'project', requirement: '整理代理規則' }, fixtureExecutable, () => undefined);
  assert.equal(prepared.executionRoot, path.join(prepared.writableRoots[0], 'project'));
  assert.ok(prepared.executionRoot.startsWith(f.host.context.globalStorageUri.fsPath));
  assert.ok(!prepared.writableRoots.includes(f.root));
  assert.equal(await fs.readFile(path.join(prepared.executionRoot, 'AGENTS.md'), 'utf8'), 'Original project rules');
  assert.equal(await fs.readFile(path.join(f.root, 'AGENTS.md'), 'utf8'), 'Original project rules');
});

test('BMAD status starts in the live project without staging a writable proposal', async t => {
  const f = await fixture(t);
  await f.write(f.root, '.agents/skills/wk-project/SKILL.md', '---\nname: wk-project\n---\nReview the ticket board.\n');
  await f.refresh(); await waitForBmadRegistration(f.host);
  const snapshot = await f.refresh();
  const prepared = await f.host.prepareBmadCli({ revision: snapshot.revision, command: 'entry', entry: 'project',
    operation: 'status' }, fixtureExecutable, () => undefined);
  const helperRuntime = path.join(snapshot.root!, '.gitlab-workspace', 'runtime');
  assert.equal(prepared.executionRoot, helperRuntime);
  assert.equal(prepared.root, snapshot.root);
  assert.deepEqual(prepared.writableRoots, [helperRuntime]);
  assert.match(prepared.prompt, /tickets\.py status/);
  assert.ok(prepared.prompt.includes(JSON.stringify(snapshot.outputRoot)));
  assert.deepEqual(await fs.readdir(f.host.context.globalStorageUri.fsPath), []);
});

test('copy works offline without launching and stale artifact revisions are rejected', async t => {
  const f = await fixture(t); const snapshot = await f.refresh(); const node = snapshot.nodes.find(item => item.skill === 'bmad-agent-pm')!;
  f.setFeatures([]); vscode.workspace.isTrusted = false;
  const request = { revision: snapshot.revision, command: 'skill' as const, stepId: node.id };
  await f.host.copyBmadCommand(request);
  assert.equal(copied.length, 1); assert.match(copied[0], /\$bmad-agent-pm/); assert.equal(terminals.length, 0);
  assert.equal(copied[0], buildBmadCommand(snapshot, request), 'Clipboard matches the native command generator');
  assert.equal(f.checks().runtime, 0);
  assert.ok(f.checks().kit > 0, 'Copying rechecks the selected WorkflowKit state');
  await f.write(f.root, PRD, '---\nstatus: final\n---\n');
  await assert.rejects(f.host.copyBmadCommand(request), /已變更/);
  await assert.rejects(f.host.copyBmadCommand({ ...request, revision: (await f.refresh()).revision, stepId: 'invalid-step' }), /找不到/);
});

test('copy validates observed work and rejects the retired installation command', async t => {
  const f = await fixture(t); await f.refresh(); await waitForBmadRegistration(f.host);
  const snapshot = await f.refresh(); const node = snapshot.nodes.find(item => item.skill === 'bmad-build')!;
  await assert.rejects(f.host.copyBmadCommand({ revision: snapshot.revision, command: 'skill', stepId: node.id, storyId: 'removed' }), /Ticket/);
  await assert.rejects(f.host.copyBmadCommand({ revision: snapshot.revision, command: 'skill', stepId: node.id, artifactId: 'removed' }), /紀錄/);
  await assert.rejects(f.host.copyBmadCommand({ revision: snapshot.revision, command: 'shell' }), /不支援/);
  assert.equal(copied.length, 0);
  await fs.unlink(path.join(f.root, METHOD_RECORD));
  const missing = await f.refresh();
  await assert.rejects(f.host.copyBmadCommand({ revision: missing.revision, command: 'install' }), /不支援/);
  assert.equal(copied.length, 0);
  assert.equal(f.checks().runtime, 0);
});

test('BMAD action validation prepares its context and reads the final workflow only once', async t => {
  const f = await fixture(t); await f.refresh(); await waitForBmadRegistration(f.host);
  const snapshot = await f.refresh();
  let reads = 0;
  f.host.bmad.options.read = async (options: Parameters<typeof readBmadWorkflow>[0]) => {
    reads++; return readBmadWorkflow(options);
  };
  const before = f.checks().kit;
  assert.equal((await f.host.requireBmadSnapshot(snapshot.revision)).revision, snapshot.revision);
  assert.equal(reads, 1, 'Validation must not perform a cached refresh before its uncached final read');
  assert.equal(f.checks().kit, before + 1, 'The selected WorkflowKit is still rechecked');
  reads = 0;
  assert.equal((await f.host.requireBmadSnapshot(snapshot.revision, true)).revision, snapshot.revision);
  assert.equal(reads, 1, 'Guidance also refreshes its snapshot once');
});

test('task copy rechecks bundled integrity and writes a root-bound prompt', async t => {
  const f = await fixture(t);
  f.setKitState({ status: 'installed', bmadMode: 'bundled', workspaceContract: 2, installerApi: 1,
    integrity: 'verified', interfaceCompatibility: 'compatible', capabilities: ['bmad-workflow'] });
  await f.refresh(); await waitForBmadRegistration(f.host);
  const snapshot = await f.refresh();
  await f.host.copyBmadCommand({ revision: snapshot.revision, command: 'task', requirement: '完成付款功能' });
  assert.match(copied[0], /^\$bmad\n/);
  assert.ok(copied[0].includes(f.root));
  assert.ok(copied[0].includes('完成付款功能'));
  f.setKitState({ status: 'installed', bmadMode: 'bundled', workspaceContract: 2, installerApi: 1,
    integrity: 'unverified', interfaceCompatibility: 'compatible', capabilities: ['bmad-workflow'] });
  await assert.rejects(f.host.copyBmadCommand({ revision: snapshot.revision, command: 'task', requirement: '再檢查' }), /尚未通過驗證/);
  assert.equal(copied.length, 1);
});

test('openArtifact accepts only the selected snapshot step artifact path', async t => {
  const f = await fixture(t);
  await f.write(f.root, PRD, '---\nstatus: final\n---\n');
  await f.refresh();
  await waitForBmadRegistration(f.host);
  const snapshot = await f.refresh(); const node = snapshot.nodes.find(item => item.skill === 'bmad-agent-pm')!;
  const artifact = snapshot.steps.find(step => step.id === node.id)!.artifacts[0];
  await assert.rejects(f.host.openBmadArtifact(snapshot.revision, node.id, path.join(f.second, 'foreign.md')), /找不到/);
  await assert.rejects(f.host.openBmadArtifact(snapshot.revision, snapshot.nodes.find(item => item.skill === 'bmad-build')!.id, artifact.path), /找不到/);
  await f.host.openBmadArtifact(snapshot.revision, node.id, artifact.path);
  assert.deepEqual(opened, [artifact.path]);
});

test('root changes during snapshot verification block copy and artifact actions', async t => {
  const f = await fixture(t);
  await f.write(f.root, PRD, '---\nstatus: final\n---\n');
  const snapshot = await f.refresh(); const node = snapshot.nodes.find(item => item.skill === 'bmad-agent-pm')!;
  const artifactId = snapshot.steps.find(item => item.id === node.id)!.artifacts[0].id;
  f.host.bmad.requireSnapshot = async () => { configuredRoots.set(uri(f.root).toString(), '../second'); f.host.projectContext = await f.host.resolveProjectContext(); return snapshot; };
  await assert.rejects(f.host.copyBmadCommand({ revision: snapshot.revision, command: 'skill', stepId: node.id, artifactId }), /已變更/);
  assert.equal(copied.length, 0); assert.equal(opened.length, 0);
});

test('Codex guidance and the project terminal remain available after a config read error', async t => {
  const f = await fixture(t); await f.refresh();
  await waitForBmadRegistration(f.host);
  await f.write(f.root, '_bmad/config.toml', '[unfinished');
  const snapshot = await f.refresh();
  assert.equal(snapshot.observation.state, 'error');
  await f.host.copyBmadCommand({ revision: snapshot.revision, command: 'codex' });
  await f.host.openBmadTerminal(snapshot.revision);
  assert.equal(copied[0], 'codex'); assert.equal(terminals[0].cwd, f.root);
});

test('the BMAD terminal opens at the selected root without installing a kit or sending commands', async t => {
  const f = await fixture(t);
  await fs.unlink(path.join(f.root, METHOD_RECORD));
  const snapshot = await f.refresh(); f.setFeatures([]);
  await f.host.openBmadTerminal(snapshot.revision);
  assert.deepEqual(terminals, [{ name: 'BMAD 專案終端', cwd: snapshot.root }]);
  assert.equal(f.checks().runtime, 0); assert.ok(f.checks().kit > 0);
  configuredRoots.set(uri(f.root).toString(), '../second');
  await assert.rejects(f.host.openBmadTerminal(snapshot.revision), /已變更/);
  assert.equal(terminals.length, 1);
});
