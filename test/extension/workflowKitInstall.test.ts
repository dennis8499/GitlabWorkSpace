import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { createHash, randomUUID } from 'node:crypto';
import { cp, mkdtemp, mkdir, readFile, readdir, realpath, rename, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import * as vscode from 'vscode';
import { WorkflowKitReleaseManager, WORKFLOW_KIT_RELEASES } from '../../src/workspace/workflowKitReleases';
import { WorkflowKitService } from '../../src/workspace/workflowKitService';
import { WorkspacePanel } from '../../src/workspace/workspacePanel';
import { readBmadWorkflow } from '../../src/workspace/bmadWorkflow';
import { buildBmadCommand } from '../../src/workspace/bmadCommand';
import { readInstalledCommitReviewer } from '../../src/workspace/commitReviewer';
import { readInstalledReviewerBinding } from '../../src/workspace/installedReviewer';
import { readReviewerCapabilities } from '../../src/workspace/reviewerCapabilities';
import { resolvePythonRuntime } from '../../src/workspace/pythonRuntime';
import { LEASE_SCHEMA, networkRuntimeRoot } from '../../src/api/localNetworkLease';
import { OperationLog } from '../../src/logging/operationLog';
import type { CodexCliSource } from '../../src/codex/cliProtocol';
import type { ManualCodexResult, ManualCodexTerminal } from '../../src/codex/manualTerminal';
import type { CodexTerminalLaunch } from '../../src/codex/terminal';

const baCandidate = process.env.GITLAB_WORKSPACE_BA_CANDIDATE;
const bmadCandidate = process.env.GITLAB_WORKSPACE_BMAD_CANDIDATE;
const baDigest = (content: Buffer) => createHash('sha256').update(content).digest('hex');

async function baReceipt(file: string) {
  const deadline = Date.now() + 145_000;
  while (Date.now() < deadline) {
    try { return JSON.parse(await readFile(file, 'utf8')); }
    catch (error) { if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error; }
    await delay(150);
  }
  throw new Error(`BA 工作台沒有回傳 ${path.basename(file)}`);
}

async function seedBaInstall(root: string, pythonVersion: '3.11' | '3.14') {
  const runtime = path.join(root, '.gitlab-workspace', 'runtime', 'ba-verification');
  const wheelhouse = process.env.GITLAB_WORKSPACE_BA_WHEELHOUSE;
  const python = pythonVersion === '3.11' ? process.env.GITLAB_WORKSPACE_BA_PY311 : 'python';
  assert.ok(wheelhouse && python, 'Use the locked BA wheelhouse and Python interpreter for installer API 2');
  await mkdir(runtime, { recursive: true });
  await cp(wheelhouse, path.join(runtime, 'wheelhouse'), { recursive: true });
  await vscode.workspace.getConfiguration('gitlabWorkspace').update('pythonPath', python, vscode.ConfigurationTarget.Workspace);
}

async function verifyBaWorkbench(host: any, root: string, profile: 'group' | 'repository', source: string,
  extensionRoot: string) {
  const runtime = path.join(root, '.gitlab-workspace', 'runtime', 'ba-verification');
  const venv = path.join(runtime, '.venv');
  const installed = await baReceipt(path.join(root, '.gitlab-workspace', 'tool-manifests', 'workflow-kit.json'));
  const environments = await readdir(venv);
  assert.deepEqual(environments, [installed.baRuntime.environment]);
  const ready = path.join(venv, installed.baRuntime.environment, 'Scripts', 'python.exe');
  const smoke = 'import sys,z3,hypothesis,crosshair; print(".".join(map(str,sys.version_info[:2])))';
  assert.equal(execFileSync(ready, ['-I', '-B', '-c', smoke], { encoding: 'utf8' }).trim(),
    profile === 'group' ? '3.11' : '3.14');
  await rename(path.join(runtime, 'wheelhouse'), path.join(runtime, 'offline-install-wheels'));
  const wikiSource = path.resolve(extensionRoot, '..', 'code-base-llm-wiki');
  await cp(path.join(wikiSource, 'samples', 'task-tracker'), source, { recursive: true });
  const model = await readFile(process.env.GITLAB_WORKSPACE_BA_MODEL
    ?? path.join(wikiSource, 'tests', 'fixtures', 'ba-verification', 'task-tracker.json'));
  const expectedBaseline = process.env.GITLAB_WORKSPACE_BA_BASELINE;
  const document = 'docs/ba-create-task.md';
  const documentSha = baDigest(await readFile(path.join(source, document)));
  const modelSha = baDigest(model);
  const evidence = path.join(source, 'src/task_tracker/service.py');
  const evidenceSha = baDigest(await readFile(evidence));
  const relativeEvidence = path.relative(root, evidence).split(path.sep).join('/');
  const log = path.join(root, 'wiki', 'log.md');
  const initialLog = await readFile(log, 'utf8');
  const proxies = ['HTTP_PROXY', 'HTTPS_PROXY', 'ALL_PROXY', 'NO_PROXY'];
  const priorProxies = proxies.map(name => process.env[name]);
  const messages: Array<{ type: string; message?: string }> = [];
  const launcher = Object.assign(Object.create(WorkspacePanel.prototype), host, {
    resolveProjectContext: async () => host.projectContext, cliRuns: new Map(), cliTerminals: new Map(),
    cliSettlements: new Set(), cliInputQueue: Promise.resolve(), operationPhase: () => undefined, noteOutcome: () => undefined,
    prepareCodexPowerShell: async () => '', codexManualStartSetting: () => ({ powerShell: '' }),
    post: (message: { type: string; message?: string }) => messages.push(message)
  });
  const request = (save: boolean): Extract<CodexCliSource, { kind: 'skill' }> => ({
    kind: 'skill', featureId: 'ba-verification', revision: launcher.getSkillsContext().revision,
    inputs: { 'ba-verification.document': document, 'ba-verification.repo': source,
      'ba-verification.destination': save ? '保存 Wiki' : '對話' }
  });
  const begin = async (save: boolean) => {
    let show!: () => void;
    let confirm!: (value: boolean) => void;
    let exit!: (result: ManualCodexResult) => void;
    let launched!: (options: CodexTerminalLaunch) => void;
    const shown = new Promise<void>(resolve => { show = resolve; });
    const handoff = new Promise<CodexTerminalLaunch>(resolve => { launched = resolve; });
    const controller = new AbortController();
    const cancel = () => { controller.abort(); confirm(false); exit({ state: 'not-started' }); };
    const manual = {
      signal: controller.signal, terminal: { show },
      requested: new Promise<boolean>(resolve => { confirm = resolve; }),
      completion: new Promise<ManualCodexResult>(resolve => { exit = resolve; }),
      start() {}, close: cancel, reject: cancel
    } as unknown as ManualCodexTerminal;
    launcher.openManualCodexTerminal = async () => manual;
    launcher.getCodexTerminal = () => ({
      choose: async () => ({ executable: { file: 'fixture-codex.exe', version: '0.170.0' }, model: 'fixture', effort: 'high' }),
      launch: async (_selection: unknown, options: CodexTerminalLaunch, controls: { beforeCreate: () => Promise<void> }) => {
        await controls.beforeCreate(); launched(options); return manual.terminal;
      }
    });
    const started: Promise<void> = launcher.runCodexCli(request(save));
    const failure = started.then(() => { throw new Error('工作台在交接前已停止。'); });
    await Promise.race([shown, failure]);
    return {
      async cancel() { cancel(); await started; },
      async enter() { confirm(true); const options = await Promise.race([handoff, failure]); await started; return options; },
      async finish() {
        controller.abort(); // The production terminal also aborts its startup signal upon normal exit.
        exit({ state: 'exited', code: 0 });
        await delay(0);
        await Promise.all([...launcher.cliSettlements]);
      }
    };
  };
  const run = async (save: boolean) => {
    const terminal = await begin(save);
    const options = await terminal.enter();
    assert.ok(options.cwd.startsWith(path.join(runtime, 'jobs') + path.sep));
    assert.deepEqual(options.writableRoots, [options.cwd]);
    assert.match(options.prompt, /model\.json/);
    await writeFile(path.join(options.cwd, 'model.tmp'), model);
    await rename(path.join(options.cwd, 'model.tmp'), path.join(options.cwd, 'model.json'));
    const receipt = await baReceipt(path.join(options.cwd, 'result.json'));
    assert.equal(receipt.baseline?.status, 'complete', JSON.stringify(receipt));
    assert.ok(['complete', 'partial'].includes(receipt.status), JSON.stringify(receipt));
    assert.equal(receipt.document_sha256, documentSha);
    assert.equal(receipt.model_sha256, modelSha);
    if (expectedBaseline) assert.deepEqual(receipt.baseline, JSON.parse(await readFile(expectedBaseline, 'utf8')));
    for (const key of ['z3', 'hypothesis', 'crosshair']) {
      const engine = receipt.engines[key];
      assert.equal(engine.model_sha256, modelSha, JSON.stringify({ engine, preparation: receipt.environment_issue }));
      assert.ok(engine.version && engine.targets > 0, JSON.stringify(engine));
    }
    assert.ok(receipt.engines.crosshair.results.some((row: { symbolic_cases: number }) => row.symbolic_cases > 0));
    return { terminal, directory: options.cwd, receipt };
  };
  try {
    for (const name of proxies) process.env[name] = name === 'NO_PROXY' ? '' : 'http://127.0.0.1:9';
    assert.ok(launcher.getSkillsContext().availableFeatures.includes('ba-verification'));
    const copied = await launcher.prepareSkillGuideTask(request(false), undefined, undefined, true);
    assert.equal(copied.ba, undefined);
    assert.doesNotMatch(copied.prompt, /agent[\\/]model\.json/);
    const waiting = await begin(false);
    assert.deepEqual(await readdir(venv), environments);
    await waiting.cancel();
    assert.deepEqual(await readdir(venv), environments);

    const chat = await run(false);
    await chat.terminal.finish();
    assert.deepEqual(await readdir(venv), environments);
    assert.equal(await readFile(log, 'utf8'), initialLog);
    assert.deepEqual(await readdir(path.join(root, 'wiki', 'synthesis')), ['.gitkeep']);

    const saved = await run(true);
    const draft = {
      document_sha256: documentSha, model_sha256: modelSha, sources: { [relativeEvidence]: evidenceSha },
      report: ['---', 'title: BA validation', 'type: synthesis', 'summary: Task Tracker BA findings',
        'sources:', `  - ${JSON.stringify(relativeEvidence)}`, 'last_updated: 2026-11-30', 'tags: [ba]', 'status: active',
        '---', '', '# BA validation', '', 'Both requests read the same count.', '',
        '<!-- codebase-wiki:user-notes:start -->', '', '<!-- codebase-wiki:user-notes:end -->', ''].join('\n')
    };
    await writeFile(path.join(saved.directory, 'save.json'), JSON.stringify(draft));
    await saved.terminal.finish();
    assert.ok(!messages.some(message => message.type === 'error'), JSON.stringify(messages));
    const published = await baReceipt(path.join(saved.directory, 'saved.json'));
    const hostReceipt = await baReceipt(path.join(path.dirname(saved.directory), 'host', 'saved.json'));
    assert.equal(hostReceipt.report, published.report);
    const report = await readFile(path.join(root, published.report), 'utf8');
    assert.match(report, /source_digest: "sha256:[0-9a-f]{64}"/);
    assert.ok((await readFile(path.join(root, 'wiki/index.md'), 'utf8')).includes(path.basename(published.report, '.md')));
    assert.equal((await readFile(log, 'utf8')).slice(initialLog.length).match(/\] synthesis \|/g)?.length, 1);
    assert.equal(baDigest(await readFile(evidence)), evidenceSha);
    assert.deepEqual(await readdir(venv), environments);
    const resultDirectory = process.env.GITLAB_WORKSPACE_BA_RESULT_DIR;
    if (resultDirectory) await writeFile(path.join(resultDirectory, `workbench-ba-${profile}.json`),
      JSON.stringify({ profile, chat: chat.receipt, verification: saved.receipt, publication: hostReceipt }, null, 2));
    console.log(`BA workbench ${profile}: SDK ${execFileSync(ready, ['--version']).toString().trim()}; ` +
      `model ${modelSha}; ${JSON.stringify(Object.fromEntries(Object.entries(saved.receipt.engines).map(([id, value]) =>
        [id, { version: (value as { version: string }).version, status: (value as { status: string }).status }])))}; published ${published.report}`);
  } finally {
    await launcher.shutdownCliTerminals();
    proxies.forEach((name, index) => {
      const previous = priorProxies[index];
      if (previous === undefined) delete process.env[name];
      else process.env[name] = previous;
    });
  }
}

suite('Online workflow kit installation', () => {
  test('the shared root setting defaults to the opened folder and supports workspace overrides', async () => {
    const folder = vscode.workspace.workspaceFolders?.[0];
    const configuration = vscode.workspace.getConfiguration('gitlabWorkspace', folder?.uri);
    const setting = 'projectRoot'; const previous = configuration.inspect<string>(setting);
    const currentValue = () => vscode.workspace.getConfiguration('gitlabWorkspace', folder?.uri).get<string>(setting);
    assert.equal(previous?.defaultValue, '');
    const target = folder && (vscode.workspace.workspaceFile || (vscode.workspace.workspaceFolders?.length ?? 0) > 1)
      ? vscode.ConfigurationTarget.WorkspaceFolder : vscode.ConfigurationTarget.Workspace;
    try {
      await configuration.update(setting, '', target); assert.equal(currentValue(), '');
      await configuration.update(setting, 'custom', target); assert.equal(currentValue(), 'custom');
    } finally {
      await configuration.update(setting, target === vscode.ConfigurationTarget.WorkspaceFolder ? previous?.workspaceFolderValue : previous?.workspaceValue, target);
    }
  });

});

suite('WorkflowKit compatibility installation', () => {
  const externalProfiles = ['group', 'repository'] as const;
  const perProfileTimeout = 4 * 60_000;

  const versions = ['1.0.0', '1.3.1', '1.3.4', '1.3.5', '1.5.0'];
  if (baCandidate && process.platform === 'win32') versions.push('1.13.0');
  if (bmadCandidate) versions.push('1.14.0');
  for (const kitVersion of versions) test(`installs WorkflowKit ${kitVersion} and follows shared root changes`, async function () {
    // Each case runs one install in the opened Repo and one in each external profile.
    this.timeout((1 + externalProfiles.length) * perProfileTimeout);
    const temporaryParent = process.env.GITLAB_WORKSPACE_KIT_TEST_TMP;
    assert.ok(temporaryParent, 'Use the isolated Extension Host test runner');
    // Wiki's native installer adds its own staging tree; avoid Windows MAX_PATH in the fixture.
    const tempBase = await realpath(temporaryParent);
    const temporary = await mkdtemp(path.join(tempBase, 'k-'));
    let configuration: vscode.WorkspaceConfiguration | undefined;
    let previous: ReturnType<vscode.WorkspaceConfiguration['inspect']>;
    const setting = 'projectRoot';
    const userPython = vscode.workspace.getConfiguration('gitlabWorkspace').inspect<string>('pythonPath')?.workspaceValue;
    let configurationTarget = vscode.ConfigurationTarget.WorkspaceFolder;
    let host: any;
    let nativeRepository: { rootUri: vscode.Uri } | undefined;
    const originalWorkspace = vscode.workspace.workspaceFolders?.map(folder => ({ uri: folder.uri, name: folder.name })) ?? [];
    const originalCwd = process.cwd();
    let fixtureAdded = false;
    const gitExtension = vscode.extensions.getExtension('vscode.git');
    assert.ok(gitExtension);
    const gitExports = await gitExtension.activate();
    const nativeGit = gitExports.getAPI(1);
    try {
      const target = path.join(temporary, 'Repo 中文');
      await mkdir(target); execFileSync('git', ['init', '--quiet', target]);
      const root = await realpath(target);
      // VS Code 1.90 applies its parent-repository policy to roots outside the workspace.
      // Register the fixture as a workspace folder, as a user selecting this Repo would.
      const added = new Promise<void>(resolve => {
        const listener = vscode.workspace.onDidChangeWorkspaceFolders(() => { listener.dispose(); resolve(); });
      });
      assert.equal(vscode.workspace.updateWorkspaceFolders(originalWorkspace.length, 0, { uri: vscode.Uri.file(root), name: 'Offline kit fixture' }), true);
      fixtureAdded = true;
      await added;
      nativeRepository = await nativeGit.openRepository(vscode.Uri.file(root));
      assert.ok(nativeRepository, 'VS Code Git must register the actual Repo');
      const extensionRoot = path.resolve(__dirname, '../../..');
      const packageJSON = JSON.parse(await readFile(path.join(extensionRoot, 'package.json'), 'utf8'));
      const testBa = kitVersion === '1.13.0';
      const testBmad = kitVersion === '1.14.0';
      const fixture = testBmad ? bmadCandidate! : testBa ? baCandidate! : path.join(extensionRoot, `test/fixtures/workflowkit-release-${kitVersion}`);
      const kitIndex = JSON.parse(await readFile(path.join(fixture, 'release.json'), 'utf8'));
      const expectedSkills = [...kitIndex.skills].sort();
      assert.notEqual(kitIndex.version, packageJSON.version);
      const files = new Map<string, Buffer>();
      for (const name of ['release.json', ...Object.values(kitIndex.assets).map((asset: any) => asset.name)]) files.set(name, await readFile(path.join(fixture, name)));
      const base = `${WORKFLOW_KIT_RELEASES.github}/download/v${kitIndex.version}/`;
      const release = { tag_name: `v${kitIndex.version}`, draft: false, prerelease: false, assets: [...files].map(([name, bytes]) => ({
        name, size: bytes.length, digest: `sha256:${createHash('sha256').update(bytes).digest('hex')}`, browser_download_url: base + name
      })) };
      const manager = new WorkflowKitReleaseManager(path.join(temporary, 'storage'), (async (input: string | URL | Request) => {
        const url = String(input);
        if (url.startsWith('https://api.github.com/repos/dennis8499/WorkflowKit/releases?')) return new Response(JSON.stringify([release]));
        const bytes = files.get(url.slice(base.length));
        return url.startsWith(base) && bytes ? new Response(Uint8Array.from(bytes).buffer) : new Response('', { status: 404 });
      }) as typeof fetch);
      const [selected] = await manager.refresh('github');
      configuration = vscode.workspace.getConfiguration('gitlabWorkspace', vscode.Uri.file(root));
      previous = configuration.inspect<string>(setting);
      configurationTarget = (vscode.workspace.workspaceFolders?.length ?? 0) > 1 ? vscode.ConfigurationTarget.WorkspaceFolder : vscode.ConfigurationTarget.Workspace;
      await configuration.update(setting, '', configurationTarget);
      const values = new Map<string, unknown>([['gitlabWorkspace.projectFolder', vscode.Uri.file(root).toString()]]);
      const secrets = new Map<string, string>();
      const coordinationLog: string[] = [];
      const log = new OperationLog({ info: () => undefined, warn: () => undefined, error: line => coordinationLog.push(line) });
      host = Object.assign(Object.create(WorkspacePanel.prototype), {
        disposed: false, busy: false, writesInFlight: 0, webviewMessagesReceived: 0,
        workspaceFoldersGeneration: 0, skillsEnvironmentGeneration: 0, workflowKitRefreshGeneration: 0,
        workspaceMatch: { status: 'checking', repositories: [] }, projects: [], workspaceSections: {},
        remoteWatchers: [], remoteWatchSignature: '',
        gitRepositories: { getInventory: async () => [{ path: nativeRepository!.rootUri.fsPath }] },
        projectRootSelecting: false,
        session: { log, getClient: () => { throw new Error('Offline installation must not request a GitLab client'); } },
        context: { extensionUri: vscode.Uri.file(extensionRoot), extension: { packageJSON }, globalStorageUri: vscode.Uri.file(path.join(temporary, 'storage')), secrets: {
          get: async (key: string) => secrets.get(key), store: async (key: string, value: string) => { secrets.set(key, value); }
        }, globalState: {
          get: (key: string) => values.get(key),
          update: async (key: string, value: unknown) => { values.set(key, value); }
        }, workspaceState: {
          get: (key: string) => values.get(key),
          update: async (key: string, value: unknown) => { values.set(key, value); }
        } },
        packages: manager,
        // This focused fixture skips the constructor's workspace-refresh lifecycle.
        // Keep real environment checks, status reads and installs, but do not start
        // filesystem watchers that can refresh this partially initialized controller.
        watchRepositoryRemotes: async () => undefined,
        sendSnapshot: () => undefined, post: () => undefined
      });
      host.workflowKit = new WorkflowKitService({
        storagePath: path.join(temporary, 'storage'), extensionDirectory: extensionRoot, extensionVersion: packageJSON.version,
        readSource: () => host.context.globalState.get('gitlabWorkspace.workflowKit.source') ?? 'github',
        writeSource: async source => { await host.context.globalState.update('gitlabWorkspace.workflowKit.source', source); },
        pythonPath: () => 'python', reportPhase: () => undefined, onMessage: () => undefined,
        runWithInstallProgress: (_version, task) => task(), releaseManager: manager,
        baInstallRuntime: root => host.baInstallRuntime(root),
        runHelper: (args, timeout, installerPath, beforeLaunch, ba) => host.runWorkflowKitHelper([...args], timeout, beforeLaunch, installerPath, ba),
        onDidChange: () => host.sendSnapshot()
      });
      await host.refreshWorkflowKitInstallState(false);
      assert.equal(host.workflowKit.snapshot.installTarget.state.status, 'missing');
      if (kitVersion === '1.0.0') {
        const key = createHash('sha256').update(process.platform === 'win32' ? root.toLowerCase() : root).digest('hex');
        const stale = path.join(networkRuntimeRoot(), 'codex-workspaces', key + '.lock');
        await mkdir(stale, { recursive: true });
        const owner = JSON.stringify({ schema: LEASE_SCHEMA, nonce: randomUUID(), kind: 'codex', pid: 2_147_483_647,
          createdAt: new Date().toISOString(), state: 'reserved', childPid: null, processTreeConfirmed: false });
        await writeFile(path.join(stale, 'owner.json'), owner);
        await assert.rejects(host.handleMessage({ type: 'installWorkflowKit', releaseId: selected.id }), {
          coordinationCode: 'owner-unconfirmed', leasePath: stale, effect: 'none'
        });
        const entry = coordinationLog.find(line => line.includes('[workflow-coordination] installWorkflowKit error'));
        assert.ok(entry, 'the Host identifies a stopped Codex owner before invoking the installer');
        const data = JSON.parse(entry.slice(entry.indexOf('{')));
        assert.equal(data.leaseKind, 'codex');
        assert.equal(data.leasePath, stale);
        assert.equal(data.coordinationCode, 'owner-unconfirmed');
        assert.equal(await readFile(path.join(stale, 'owner.json'), 'utf8'), owner);
        assert.ok(!(await readdir(root)).includes('.agents'));
        // The Windows repair command has its own tests. Move only this fixture to simulate completed repair.
        await rename(stale, stale + '.fixture-retired');
      }
      if (testBa || testBmad) await seedBaInstall(root, '3.14');
      await host.handleMessage({ type: 'installWorkflowKit', releaseId: selected.id });
      assert.equal(host.workflowKit.snapshot.installTarget.root, root);
      assert.equal(host.workflowKit.snapshot.installTarget.state.status, 'installed');
      assert.equal(host.workflowKit.snapshot.installTarget.state.profile, 'repository');
      assert.equal(host.workflowKit.snapshot.state.status, 'installed');
      assert.equal(host.cloneRoot, root);
      assert.equal(host.groupRoot, root);
      assert.deepEqual((await readdir(path.join(root, '.agents/skills'))).sort(), expectedSkills);
      if (kitVersion === '1.5.0') console.log('WorkflowKit 1.5.0: repository installation verified');
      assert.equal((await readdir(root)).includes('_bmad'), testBmad || testBa || ['1.3.1', '1.3.4', '1.3.5', '1.5.0'].includes(kitVersion));
      if (testBmad) {
        const catalog = await readFile(path.join(extensionRoot, 'resources/bmad/bmad-help.csv'), 'utf8');
        const readBmad = () => readBmadWorkflow({ root, bundledCatalog: catalog });
        const bmad = await readBmad();
        assert.equal(host.workflowKit.snapshot.state.upstreamVersions['bmad-method'], '7.2.0');
        assert.equal(bmad.version, '7.2.0');
        assert.equal(bmad.installation.state, 'ready', JSON.stringify(bmad.diagnostics));
        assert.ok(bmad.codex.skills.includes('bmad'));
        assert.ok(bmad.codex.skills.includes('bmad-agent-po'));
        const epic = path.join(bmad.outputRoot!, 'epic-checkout'), tickets = path.join(epic, 'tickets');
        await mkdir(tickets, { recursive: true });
        await writeFile(path.join(epic, 'epic-checkout.md'), '---\ntype: epic\n---\n# Checkout\n');
        await writeFile(path.join(tickets, 'tickets.toml'), '[[entry]]\nid = 1\ntype = "story"\ntitle = "Checkout"\n');
        const plan = path.join(tickets, 'story-checkout-plan.md');
        await writeFile(plan, '---\nticket: 1\nstatus: built\ntype: feature\n---\n');
        const progress = await readBmad(), ticket = progress.stories[0];
        assert.equal(ticket.nativeStatus, 'built');
        const selected = buildBmadCommand(progress, { revision: progress.revision, command: 'skill', skill: 'bmad-code-review', storyId: ticket.id });
        assert.match(selected, /^\$bmad-code-review ticket "1"\n/);
        assert.match(selected, /story-checkout-plan\.md/);
        await writeFile(plan, '---\nticket: 1\nstatus: done\ntype: feature\n---\n');
        const accepted = await readBmad();
        assert.equal(accepted.stories[0].nativeStatus, 'done');
        assert.ok(!accepted.currentCandidates.some(candidate => candidate.storyId === ticket.id));
      }
      if (['1.3.1', '1.3.4', '1.3.5', '1.5.0'].includes(kitVersion)) {
        assert.equal(host.workflowKit.snapshot.state.bmadMode, 'bundled');
        assert.ok(host.workflowKit.snapshot.state.capabilities.includes('visualize'));
        const catalog = await readFile(path.join(extensionRoot, 'resources/bmad/bmad-help.csv'), 'utf8');
        const bmad = await readBmadWorkflow({ root, bundledCatalog: catalog });
        assert.equal(bmad.installation.state, 'unsupported');
        const python = await resolvePythonRuntime('python');
        const hasManagedRunner = await readdir(path.join(root, '.agents/gitlab-workspace-kit')).then(names => names.includes('run.py'), () => false);
        assert.equal(hasManagedRunner, ['1.3.5', '1.5.0'].includes(kitVersion));
        for (const tool of ['merge-reviewer', 'release-reviewer'] as const) {
          const binding = await readInstalledReviewerBinding(root, tool);
          assert.equal(binding.workflow_kit_runner !== undefined, ['1.3.5', '1.5.0'].includes(kitVersion));
          if (binding.workflow_kit_runner) {
            assert.equal(createHash('sha256').update(await readFile(binding.workflow_kit_runner.script_path)).digest('hex'),
              binding.workflow_kit_runner.script_sha256);
          }
          assert.equal(binding.version, kitVersion === '1.5.0' ? tool === 'merge-reviewer' ? '0.20.6' : '0.12.0' : kitVersion === '1.3.4'
            || ['1.3.5', '1.5.0'].includes(kitVersion)
            ? tool === 'merge-reviewer' ? '0.20.4' : '0.11.1'
            : tool === 'merge-reviewer' ? '0.20.3' : '0.10.1');
          const capabilities = await readReviewerCapabilities(binding, python, root);
          if (['1.3.4', '1.3.5', '1.5.0'].includes(kitVersion) && tool === 'merge-reviewer') {
            assert.equal(capabilities?.schema, 'MergeReviewCapabilities/v1');
            if (capabilities?.schema === 'MergeReviewCapabilities/v1') {
              assert.equal(capabilities.protocol_version, 1);
              assert.equal(capabilities.features.read_only_artifact_view, true);
            }
          } else if (['1.3.4', '1.3.5', '1.5.0'].includes(kitVersion) && tool === 'release-reviewer') {
            assert.equal(capabilities?.schema, 'ReviewCapabilities/v1');
            if (capabilities?.schema === 'ReviewCapabilities/v1') {
              assert.equal(capabilities.updates_schema, 'ReleaseReviewUpdates/v1');
              assert.equal(capabilities.payload_sha256, binding.payload_sha256);
              assert.equal(capabilities.features?.read_window, true);
              assert.equal(capabilities.features?.updates_file, true);
            }
          } else assert.equal(capabilities, undefined);
        }
      }
      if (kitVersion === '1.5.0') {
        const commit = await readInstalledCommitReviewer(root);
        assert.equal(commit.version, '0.1.0');
        assert.ok(host.workflowKit.snapshot.state.capabilities.includes('commit-draft'));
        assert.ok(host.workflowKit.snapshot.state.capabilities.includes('mr-precheck'));
        console.log('WorkflowKit 1.5.0: native CommitReviewer binding verified');
      }
      assert.equal(host.getSkillsContext().mode, 'unavailable', 'settings classification does not fabricate full Skills discovery');
      await host.refreshWorkflowKit(false);
      const skills = host.getSkillsContext();
      assert.equal(skills.root, root); assert.equal(skills.installed.status, 'installed');
      if (testBa) await verifyBaWorkbench(host, root, 'repository', root, extensionRoot);
      for (const profile of externalProfiles) {
        const external = path.join(temporary, `外部 ${profile}`); await mkdir(external);
        if (profile === 'repository') execFileSync('git', ['init', '--quiet', external]);
        const externalRoot = await realpath(external);
        const source = path.join(externalRoot, 'Task Tracker');
        if (testBa && profile === 'group') {
          await mkdir(source);
          execFileSync('git', ['init', '--quiet', source]);
        }
        const existingBmad = testBmad || kitVersion === '1.3.1' && profile === 'group' || kitVersion === '1.3.4' || ['1.3.5', '1.5.0'].includes(kitVersion);
        if (existingBmad) {
          await mkdir(path.join(externalRoot, '_bmad'), { recursive: true });
          await writeFile(path.join(externalRoot, '_bmad', 'config.toml'), '# user BMAD\n');
        }
        await configuration.update(setting, externalRoot, configurationTarget);
        await host.refreshWorkflowKit(false);
        assert.equal(host.workflowKit.snapshot.installTarget.profile, profile);
        if (testBa || testBmad) await seedBaInstall(externalRoot, testBa && profile === 'group' ? '3.11' : '3.14');
        await host.handleMessage({ type: 'installWorkflowKit', releaseId: selected.id });
        assert.equal(host.workflowKit.snapshot.installTarget.root, externalRoot);
        assert.equal(host.workflowKit.snapshot.installTarget.state.status, 'installed');
        assert.equal(host.workflowKit.snapshot.installTarget.state.profile, profile);
        if (kitVersion === '1.5.0') console.log(`WorkflowKit 1.5.0: external ${profile} installation verified`);
        assert.deepEqual((await readdir(path.join(externalRoot, '.agents/skills'))).sort(),
          existingBmad ? expectedSkills.filter((name: string) => name !== 'bmad' && !/^(bmad|bmod)-/.test(name)) : expectedSkills);
        assert.equal((await readdir(externalRoot)).includes('_bmad'), testBa || existingBmad || kitVersion === '1.3.1');
        if (existingBmad) {
          assert.equal(host.workflowKit.snapshot.state.bmadMode, 'external');
          assert.ok(!host.workflowKit.snapshot.state.capabilities.includes('bmad-workflow'));
          assert.ok(host.workflowKit.snapshot.state.capabilities.includes('visualize'));
          assert.equal(await readFile(path.join(externalRoot, '_bmad', 'config.toml'), 'utf8'), '# user BMAD\n');
        }
        assert.equal(host.getSkillsContext().root, externalRoot);
        assert.equal(host.getSkillsContext().installed.profile, profile);
        assert.notEqual(host.getSkillsContext().revision, skills.revision);
        assert.equal(vscode.workspace.workspaceFolders?.some(folder => folder.uri.fsPath === externalRoot), false);
        if (testBa && profile === 'group') await verifyBaWorkbench(host, externalRoot, profile, source, extensionRoot);
      }
    } catch (error) {
      console.error(`WorkflowKit ${kitVersion} installation assertion failed:`, error);
      throw error;
    } finally {
      if (host) {
        host.disposed = true;
        host.workflowKit?.dispose();
        host.remoteWatchers.forEach((watcher: vscode.Disposable) => watcher.dispose());
        if (host.remoteRefreshTimer) clearTimeout(host.remoteRefreshTimer);
      }
      if (configuration) await configuration.update(setting, configurationTarget === vscode.ConfigurationTarget.WorkspaceFolder ? previous?.workspaceFolderValue : previous?.workspaceValue, configurationTarget);
      if (kitVersion === '1.13.0' || kitVersion === '1.14.0') {
        await vscode.workspace.getConfiguration('gitlabWorkspace').update('pythonPath', userPython, vscode.ConfigurationTarget.Workspace);
      }
      if (nativeRepository) await vscode.commands.executeCommand('git.close', nativeRepository.rootUri);
      if (fixtureAdded) {
        const restored = new Promise<void>(resolve => {
          const listener = vscode.workspace.onDidChangeWorkspaceFolders(() => { listener.dispose(); resolve(); });
        });
        assert.equal(vscode.workspace.updateWorkspaceFolders(0, vscode.workspace.workspaceFolders?.length ?? 0, ...originalWorkspace), true);
        await restored;
      }
      if (process.cwd().toLocaleLowerCase().startsWith(temporary.toLocaleLowerCase() + path.sep)) process.chdir(originalCwd);
      assert.equal(path.dirname(await realpath(temporary)), tempBase);
      // The isolated runner removes this owned root once Windows Git watchers exit.
    }
  });
});
