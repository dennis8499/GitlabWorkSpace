import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { cp, mkdtemp, mkdir, readFile, readdir, realpath, writeFile } from 'node:fs/promises';
import path from 'node:path';
import * as vscode from 'vscode';
import { parseDescriptor, WORKFLOW_KIT_RELEASES, WorkflowKitReleaseManager } from '../../src/workspace/workflowKitReleases';
import { WorkflowKitService } from '../../src/workspace/workflowKitService';
import { WorkspacePanel } from '../../src/workspace/workspacePanel';
import { readInstalledCommitReviewer } from '../../src/workspace/commitReviewer';
import { readBmadWorkflow } from '../../src/workspace/bmadWorkflow';
import { buildBmadCommand } from '../../src/workspace/bmadCommand';
import { OperationLog } from '../../src/logging/operationLog';

async function seedOfflineWheels(root: string): Promise<void> {
  const source = process.env.GITLAB_WORKSPACE_WORKFLOWKIT_TEST_WHEELHOUSE;
  if (!source) return;
  const destination = path.join(root, '.gitlab-workspace', 'runtime', 'ba-verification', 'wheelhouse');
  await mkdir(path.dirname(destination), { recursive: true });
  await cp(source, destination, { recursive: true, force: false, errorOnExist: true });
}

async function pinnedReleaseTransport(source: 'github' | 'gitea', pin: { version: string; descriptorSha256: string }): Promise<typeof fetch> {
  const tag = `v${pin.version}`;
  const directory = process.env.GITLAB_WORKSPACE_WORKFLOWKIT_TEST_ASSETS;
  if (!directory) {
    return async (input, init) => {
      const url = new URL(String(input));
      if (!url.pathname.endsWith('/releases')) return fetch(input, init);
      url.pathname += `/tags/${encodeURIComponent(tag)}`;
      url.search = '';
      const response = await fetch(url, { ...init, redirect: 'follow' });
      return response.ok ? Response.json([await response.json()]) : response;
    };
  }

  const metadata = await readFile(path.join(directory, 'release.json'));
  assert.equal(createHash('sha256').update(metadata).digest('hex'), pin.descriptorSha256);
  const descriptor = parseDescriptor(JSON.parse(metadata.toString('utf8')));
  assert.equal(descriptor.version, pin.version);
  const assets = [{ name: 'release.json', size: metadata.length, sha256: pin.descriptorSha256 }, ...Object.values(descriptor.assets)]
    .map(({ name, size, sha256 }) => ({ name, size, digest: `sha256:${sha256}`,
      browser_download_url: `${WORKFLOW_KIT_RELEASES[source]}/download/${tag}/${encodeURIComponent(name)}` }));
  return async input => {
    const url = new URL(String(input));
    if (url.pathname.endsWith('/releases')) return Response.json([{ tag_name: tag, draft: false, prerelease: false, assets }]);
    const asset = assets.find(item => item.browser_download_url === url.href);
    assert.ok(asset, `Unexpected pinned WorkflowKit asset request ${url.href}`);
    return new Response(Uint8Array.from(await readFile(path.join(directory, asset.name))).buffer);
  };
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

suite('Pinned WorkflowKit installation', () => {
  const externalProfiles = ['group', 'repository'] as const;
  const perProfileTimeout = 4 * 60_000;

  test('installs the current WorkflowKit and follows shared root changes', async function () {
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
      await seedOfflineWheels(root);
      // The native Git extension applies its parent-repository policy outside the workspace.
      // Register the fixture as a workspace folder, as a user selecting this Repo would.
      const added = new Promise<void>(resolve => {
        const listener = vscode.workspace.onDidChangeWorkspaceFolders(() => { listener.dispose(); resolve(); });
      });
      assert.equal(vscode.workspace.updateWorkspaceFolders(originalWorkspace.length, 0, { uri: vscode.Uri.file(root), name: 'Current WorkflowKit fixture' }), true);
      fixtureAdded = true;
      await added;
      nativeRepository = await nativeGit.openRepository(vscode.Uri.file(root));
      assert.ok(nativeRepository, 'VS Code Git must register the actual Repo');
      const extensionRoot = path.resolve(__dirname, '../../..');
      const packageJSON = JSON.parse(await readFile(path.join(extensionRoot, 'package.json'), 'utf8'));
      const pinned = JSON.parse(await readFile(path.join(extensionRoot, 'release-target.json'), 'utf8'));
      const candidateSha = process.env.GITLAB_WORKSPACE_WORKFLOWKIT_TEST_DESCRIPTOR_SHA256;
      const candidateVersion = process.env.GITLAB_WORKSPACE_WORKFLOWKIT_TEST_VERSION;
      if (candidateSha) {
        assert.ok(process.env.GITLAB_WORKSPACE_WORKFLOWKIT_TEST_ASSETS, 'candidate descriptor requires isolated local assets');
        assert.match(candidateSha, /^[a-f0-9]{64}$/);
      }
      if (candidateVersion) {
        assert.ok(candidateSha, 'candidate version requires isolated, checksum-pinned local assets');
        assert.match(candidateVersion, /^\d+\.\d+\.\d+$/);
      }
      const pinnedKit = candidateSha ? { ...pinned.workflowKit, version: candidateVersion ?? pinned.workflowKit.version, descriptorSha256: candidateSha } : pinned.workflowKit;
      const source = process.env.GITLAB_WORKSPACE_WORKFLOWKIT_TEST_SOURCE ?? 'github';
      assert.ok(source === 'github' || source === 'gitea');
      assert.equal(execFileSync('python', ['--version'], { encoding: 'utf8' }).trim(), 'Python ' + pinned.python);
      const transport = await pinnedReleaseTransport(source, pinnedKit);
      let online = true, requests = 0;
      const manager = new WorkflowKitReleaseManager(path.join(temporary, 'storage'), async (input, init) => {
        requests++;
        assert.ok(online, 'offline inspection requested a WorkflowKit network resource');
        return transport(input, init);
      });
      const [selected] = await manager.refresh(source);
      assert.ok(selected, 'the pinned WorkflowKit release is available from ' + source);
      assert.equal(selected.version, pinnedKit.version);
      assert.equal(selected.descriptorSha256, pinnedKit.descriptorSha256);
      const expectedSkills = [...selected.descriptor.skills].sort();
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
        readSource: () => host.context.globalState.get('gitlabWorkspace.workflowKit.source') ?? source,
        writeSource: async source => { await host.context.globalState.update('gitlabWorkspace.workflowKit.source', source); },
        pythonPath: () => 'python', reportPhase: () => undefined, onMessage: () => undefined,
        runWithInstallProgress: (_version, task) => task(), releaseManager: manager,
        baInstallRuntime: root => host.baInstallRuntime(root),
        runHelper: (args, timeout, installerPath, beforeLaunch, ba) => host.runWorkflowKitHelper([...args], timeout, beforeLaunch, installerPath, ba),
        onDidChange: () => host.sendSnapshot()
      });
      await host.refreshWorkflowKitInstallState(false);
      assert.equal(host.workflowKit.snapshot.installTarget.state.status, 'missing');
      await host.handleMessage({ type: 'installWorkflowKit', releaseId: selected.id });
      assert.equal(host.workflowKit.snapshot.installTarget.root, root);
      assert.equal(host.workflowKit.snapshot.installTarget.state.status, 'installed');
      assert.equal(host.workflowKit.snapshot.installTarget.state.profile, 'repository');
      assert.equal(host.workflowKit.snapshot.state.status, 'installed');
      assert.equal(host.cloneRoot, root);
      assert.equal(host.groupRoot, root);
      assert.deepEqual((await readdir(path.join(root, '.agents/skills'))).sort(), expectedSkills);
      assert.ok((await readdir(root)).includes('_bmad'));
      {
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
      assert.equal(host.getSkillsContext().mode, 'unavailable', 'settings classification does not fabricate full Skills discovery');
      await host.refreshWorkflowKit(false);
      const skills = host.getSkillsContext();
      assert.equal(skills.root, root); assert.equal(skills.installed.status, 'installed');
      if (candidateVersion === '1.15.0') {
        assert.ok(skills.availableFeatures.includes('commit-draft'));
        assert.ok(skills.availableFeatures.includes('mr-precheck'));
        const binding = await readInstalledCommitReviewer(root, await host.workflowKit.verifyInstallation(root));
        assert.equal(binding.version, '0.2.0');
      }
      for (const profile of externalProfiles) {
        const external = path.join(temporary, `外部 ${profile}`); await mkdir(external);
        if (profile === 'repository') execFileSync('git', ['init', '--quiet', external]);
        const externalRoot = await realpath(external);
        await seedOfflineWheels(externalRoot);
        await mkdir(path.join(externalRoot, '_bmad'), { recursive: true });
        await writeFile(path.join(externalRoot, '_bmad', 'config.toml'), '# user BMAD\n');
        await configuration.update(setting, externalRoot, configurationTarget);
        await host.refreshWorkflowKit(false);
        assert.equal(host.workflowKit.snapshot.installTarget.profile, profile);
        await host.handleMessage({ type: 'installWorkflowKit', releaseId: selected.id });
        assert.equal(host.workflowKit.snapshot.installTarget.root, externalRoot);
        assert.equal(host.workflowKit.snapshot.installTarget.state.status, 'installed');
        assert.equal(host.workflowKit.snapshot.installTarget.state.profile, profile);
        assert.deepEqual((await readdir(path.join(externalRoot, '.agents/skills'))).sort(),
          expectedSkills.filter((name: string) => name !== 'bmad' && !/^(bmad|bmod)-/.test(name)));
        assert.equal(host.workflowKit.snapshot.state.bmadMode, 'external');
        assert.equal(await readFile(path.join(externalRoot, '_bmad', 'config.toml'), 'utf8'), '# user BMAD\n');
        online = false;
        const before = requests;
        await host.refreshWorkflowKit(false);
        assert.equal(host.workflowKit.snapshot.state.status, 'installed');
        assert.equal(host.workflowKit.snapshot.state.version, selected.version);
        assert.equal(requests, before);
        online = true;
        assert.equal(host.getSkillsContext().root, externalRoot);
        assert.equal(host.getSkillsContext().installed.profile, profile);
        assert.notEqual(host.getSkillsContext().revision, skills.revision);
        assert.equal(vscode.workspace.workspaceFolders?.some(folder => folder.uri.fsPath === externalRoot), false);
      }
    } finally {
      if (host) {
        host.disposed = true;
        host.workflowKit?.dispose();
        host.remoteWatchers.forEach((watcher: vscode.Disposable) => watcher.dispose());
        if (host.remoteRefreshTimer) clearTimeout(host.remoteRefreshTimer);
      }
      if (configuration) await configuration.update(setting, configurationTarget === vscode.ConfigurationTarget.WorkspaceFolder ? previous?.workspaceFolderValue : previous?.workspaceValue, configurationTarget);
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
