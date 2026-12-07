import assert from 'node:assert/strict';
import { mkdtemp, mkdir, readFile, realpath, rm, unlink, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { performance } from 'node:perf_hooks';
import * as vscode from 'vscode';
import { BmadWorkflowController } from '../../src/workspace/bmadWorkflowController';
import { parseBmadCatalog, readBmadWorkflow } from '../../src/workspace/bmadWorkflow';
import type { BmadArtifact, BmadStep, BmadWorkflowSnapshot } from '../../src/workspace/bmadProtocol';

const pause = (milliseconds: number) => new Promise<void>(resolve => setTimeout(resolve, milliseconds));
const prdStatus = (snapshot: BmadWorkflowSnapshot | undefined) => {
  const node = snapshot?.nodes.find(item => item.skill === 'bmad-agent-pm');
  return snapshot?.steps.find(step => step.id === node?.id)?.status;
};
const buildStep = (snapshot: BmadWorkflowSnapshot | undefined): BmadStep | undefined => {
  const node = snapshot?.nodes.find(item => item.skill === 'bmad-build');
  return snapshot?.steps.find(step => step.id === node?.id);
};

suite('BMAD dynamic artifact progress', () => {
  test('real filesystem events track installed modules, native ticket trees and plans across roots and visibility changes', async function () {
    this.timeout(30_000);
    const temporaryParent = await realpath(process.env.GITLAB_WORKSPACE_BMAD_TEST_ROOT ?? os.tmpdir());
    const temporary = await mkdtemp(path.join(temporaryParent, 'gw-bmad-flow-'));
    console.info('[BMAD native fixture parent]', temporaryParent);
    const extensionRoot = path.resolve(__dirname, '../../..');
    const catalog = await readFile(path.join(extensionRoot, 'resources/bmad/bmad-help.csv'), 'utf8');
    const activeWatchers = new Map<vscode.FileSystemWatcher, string>();
    const rawEvents: Array<{ path: string; time: number }> = [];
    const errors: string[] = [];
    const latencies: Record<string, number> = {};
    const phases: Record<string, { mutationMs: number; firstEventMs?: number; afterMutationMs: number; readsMs: number[] }> = {};
    const reads: Array<{ started: number; duration: number }> = [];
    let publications = 0, createdWatchers = 0, disposedWatchers = 0;
    let controller: BmadWorkflowController | undefined;
    const modules = [['core-tools', 'BMad Core Tools'], ['method', 'BMad Method']];
    const nodes = parseBmadCatalog(catalog);
    const moduleRecord = (code: string, module: string) => `[bmod]\ncode = "${code}"\nversion = "7.2.0"\nskills = ${JSON.stringify(nodes.filter(node => node.module === module).map(node => node.skill))}\n`;
    async function fixture(name: string, outputFolder = '_bmad-output'): Promise<string> {
      const directory = path.join(temporary, name);
      await mkdir(path.join(directory, '_bmad'), { recursive: true });
      await writeFile(path.join(directory, '_bmad', 'config.toml'), [
        '[core]', `output_folder = "${outputFolder}"`, ''
      ].join('\n'));
      for (const [code, module] of modules) {
        const record = path.join(directory, '.agents', 'skills', 'bmod-' + code, 'bmod.toml');
        await mkdir(path.dirname(record), { recursive: true });
        await writeFile(record, moduleRecord(code, module));
      }
      for (const file of [
        'scripts/config_utils.py', 'scripts/resolve_config.py', 'scripts/render_skill.py',
        'method/scripts/tickets.py', 'method/scripts/spec_lint.py', 'method/scripts/frontmatter.py'
      ]) {
        const target = path.join(directory, '_bmad', file);
        await mkdir(path.dirname(target), { recursive: true });
        await writeFile(target, '# External installer fixture');
      }
      for (const { skill } of nodes) {
        await mkdir(path.join(directory, '.agents', 'skills', skill), { recursive: true });
        await writeFile(path.join(directory, '.agents', 'skills', skill, 'SKILL.md'), `# ${skill}`);
      }
      return realpath(directory);
    }
    async function waitFor(check: () => boolean, label: string, timeout = 5000): Promise<void> {
      const started = performance.now();
      while (!check() && performance.now() - started < timeout) {
        assert.deepEqual(errors, [], 'Controller must not publish filesystem refresh errors');
        await pause(25);
      }
      assert.ok(check(), `${label}; observed=${JSON.stringify({ root: controller?.snapshot?.root, status: prdStatus(controller?.snapshot), events: rawEvents.slice(-8), watchers: [...activeWatchers.values()], latencies, errors })}`);
    }
    async function observedTransition(label: string, mutate: () => Promise<void>, check: () => boolean): Promise<void> {
      const started = performance.now();
      await mutate();
      const mutated = performance.now();
      await waitFor(check, label);
      latencies[label] = Math.round(performance.now() - started);
      const firstEvent = rawEvents.find(event => event.time >= started);
      phases[label] = { mutationMs: Math.round(mutated - started), firstEventMs: firstEvent ? Math.round(firstEvent.time - started) : undefined,
        afterMutationMs: Math.round(performance.now() - mutated), readsMs: reads.filter(read => read.started >= started).map(read => Math.round(read.duration)) };
      assert.ok(latencies[label] < 1000, `${label} must update within one second; observed ${latencies[label]} ms; phases=${JSON.stringify(phases[label])}`);
    }
    async function transition(label: string, mutate: () => Promise<void>, status: string): Promise<void> {
      await observedTransition(label, mutate, () => prdStatus(controller?.snapshot) === status);
    }
    try {
      const first = await fixture('第一個專案'), second = await fixture('第二個專案');
      controller = new BmadWorkflowController({
        bundledCatalog: async () => catalog,
        read: async options => {
          const started = performance.now();
          try { return await readBmadWorkflow(options); }
          finally { reads.push({ started, duration: performance.now() - started }); }
        },
        watch: (directory, changed) => {
          const watcher = vscode.workspace.createFileSystemWatcher(new vscode.RelativePattern(vscode.Uri.file(directory), '*'));
          createdWatchers++; activeWatchers.set(watcher, directory);
          const onEvent = (uri: vscode.Uri) => { rawEvents.push({ path: uri.fsPath, time: performance.now() }); changed(uri.fsPath); };
          const subscriptions = [watcher.onDidCreate(onEvent), watcher.onDidChange(onEvent), watcher.onDidDelete(onEvent)];
          return { dispose: () => {
            subscriptions.forEach(subscription => subscription.dispose()); watcher.dispose();
            if (activeWatchers.delete(watcher)) disposedWatchers++;
          } };
        },
        changed: () => { publications++; }, error: message => { errors.push(message); }
      });
      const external = path.join(temporary, '使用者CLI初始化');
      await mkdir(external);
      controller.setContext(external, 'external-root', true);
      await controller.refresh();
      assert.equal(controller.snapshot?.installation.state, 'missing');
      assert.equal(controller.snapshot?.observation.state, 'watching');
      await pause(200);
      await observedTransition('external-cli-install', async () => { await fixture('使用者CLI初始化'); },
        () => controller?.snapshot?.installation.state === 'ready' && controller.snapshot.codex.state === 'ready');
      const buildSkill = path.join(external, '.agents', 'skills', 'bmad-build', 'SKILL.md');
      await observedTransition('external-codex-skill-delete', () => unlink(buildSkill),
        () => controller?.snapshot?.codex.state === 'partial' && !controller.snapshot.codex.skills.includes('bmad-build'));
      await observedTransition('external-codex-skill-restore', () => writeFile(buildSkill, '# Restored by user CLI'),
        () => controller?.snapshot?.codex.state === 'ready');
      const renderer = path.join(external, '_bmad', 'scripts', 'render_skill.py');
      await observedTransition('external-runtime-delete', () => unlink(renderer),
        () => controller?.snapshot?.installation.state === 'partial');
      await observedTransition('external-runtime-restore', () => writeFile(renderer, '# Restored by user CLI'),
        () => controller?.snapshot?.installation.state === 'ready');
      const method = path.join(external, '.agents', 'skills', 'bmod-method', 'bmod.toml');
      await observedTransition('external-module-delete', () => unlink(method),
        () => controller?.snapshot?.installation.state === 'partial');
      await observedTransition('external-module-restore', () => writeFile(method, moduleRecord('method', 'BMad Method')),
        () => controller?.snapshot?.installation.state === 'ready');
      controller.setContext(first, 'first-root', true);
      await controller.refresh();
      assert.equal(prdStatus(controller.snapshot), 'not-observed');
      assert.ok(activeWatchers.size > 0);
      // Let VS Code attach its native watcher before creating a previously missing output tree.
      await pause(200);
      const firstArtifact = path.join(first, '_bmad-output', 'prd-checkout', 'prd-checkout.md');
      await transition('mkdir-and-draft', async () => {
        await mkdir(path.dirname(firstArtifact), { recursive: true });
        await writeFile(firstArtifact, '---\nstatus: draft\n---\nDraft PRD\n');
      }, 'draft');
      await transition('final-write', () => writeFile(firstArtifact, '---\nstatus: final\n---\nFinal PRD\n'), 'complete');
      await transition('artifact-delete', () => unlink(firstArtifact), 'not-observed');
      await transition('draft-recreate', () => writeFile(firstArtifact, '---\nstatus: draft\n---\nDraft again\n'), 'draft');

      // Queue an actual first-root event, then switch while its refresh is debouncing.
      const previousEvents = rawEvents.length;
      await writeFile(firstArtifact, '---\nstatus: final\n---\nOld-root final\n');
      await waitFor(() => rawEvents.length > previousEvents, 'old-root event must reach the real watcher');
      controller.setContext(second, 'second-root', true);
      await controller.refresh();
      assert.equal(controller.snapshot?.root, second);
      assert.equal(prdStatus(controller.snapshot), 'not-observed');
      const secondRevision = controller.snapshot!.revision;
      assert.ok([...activeWatchers.values()].every(directory => directory === second || directory.startsWith(`${second}${path.sep}`)), 'Old-root watchers must be disposed when context changes');
      await writeFile(firstArtifact, '---\nstatus: draft\n---\nA later old-root edit\n');
      await pause(400);
      assert.equal(controller.snapshot?.root, second);
      assert.equal(controller.snapshot?.revision, secondRevision, 'Old-root events must not overwrite the selected snapshot');
      const secondArtifact = path.join(second, '_bmad-output', 'prd-checkout', 'prd-checkout.md');
      await transition('new-root-draft', async () => {
        await mkdir(path.dirname(secondArtifact), { recursive: true });
        await writeFile(secondArtifact, '---\nstatus: draft\n---\nNew root draft\n');
      }, 'draft');

      controller.setContext(second, 'second-root', false);
      assert.equal(activeWatchers.size, 0, 'Hidden pages must release their native filesystem observers');
      const hiddenPublications = publications;
      await writeFile(secondArtifact, '---\nstatus: final\n---\nChanged while hidden\n');
      await pause(250);
      assert.equal(publications, hiddenPublications, 'Hidden edits must not trigger background reads');
      await observedTransition('hidden-write-show-catch-up', async () => {
        controller!.setContext(second, 'second-root', true);
        await controller!.refresh();
      }, () => prdStatus(controller?.snapshot) === 'complete');
      assert.ok(activeWatchers.size > 0);

      const custom = await fixture('自訂輸出', 'generated/custom');
      controller.setContext(custom, 'custom-root', true);
      await controller.refresh();
      await pause(200);
      const customPlanning = path.join(custom, 'generated', 'custom', 'prd-checkout');
      await transition('custom-output-first-create', async () => {
        await mkdir(customPlanning, { recursive: true });
        await writeFile(path.join(customPlanning, 'prd.md'), '---\nstatus: draft\n---\nCustom output PRD\n');
      }, 'draft');
      const customOutput = path.join(custom, 'generated', 'custom');
      const buildRecord = path.join(customOutput, 'plan-feature.md');
      for (const nativeStatus of ['draft', 'ready-for-dev', 'in-progress', 'in-review', 'blocked', 'built', 'done']) {
        await observedTransition(`build-${nativeStatus}`, async () => {
          await writeFile(buildRecord, `---\ntype: feature\nticket: ''\nstatus: ${nativeStatus}\n---\nBuild record\n`);
        }, () => buildStep(controller?.snapshot)?.artifacts.some(artifact => artifact.path === buildRecord && artifact.nativeStatus === nativeStatus) === true);
        const artifact: BmadArtifact = buildStep(controller.snapshot)!.artifacts.find(item => item.path === buildRecord)!;
        assert.ok(artifact.stage, 'Native Build state must expose its current phase');
        assert.ok(artifact.observedAt && !Number.isNaN(Date.parse(artifact.observedAt)), 'Build state must include its last observation time');
        assert.equal(artifact.status, nativeStatus === 'done' ? 'complete' : nativeStatus === 'blocked' ? 'blocked'
          : ['in-review', 'built'].includes(nativeStatus) ? 'review' : 'draft');
      }
      const ticketFolder = path.join(customOutput, 'epic-catalog', 'tickets');
      const inventory = path.join(ticketFolder, 'tickets.toml');
      await observedTransition('nested-ticket-tree-create', async () => {
        await mkdir(ticketFolder, { recursive: true });
        await writeFile(inventory, '[[entry]]\nid = 1\ntype = "story"\ntitle = "Checkout"\n');
      }, () => controller?.snapshot?.stories[0]?.status === 'planned');
      const ticketPlan = path.join(ticketFolder, 'story-checkout-plan.md');
      await observedTransition('ticket-plan-built', () => writeFile(ticketPlan, '---\ntype: feature\nticket: 1\nstatus: built\n---\n'),
        () => controller?.snapshot?.stories[0]?.nativeStatus === 'built');
      assert.equal(controller.snapshot!.stories[0].planPath, ticketPlan);
      assert.equal(buildStep(controller.snapshot)!.artifacts.find(item => item.path === buildRecord)?.status, 'complete');
      await observedTransition('ticket-inventory-expands', () => writeFile(inventory,
        '[[entry]]\nid = 1\ntype = "story"\ntitle = "Checkout"\n\n[[entry]]\nid = 2\ntype = "bug"\ntitle = "Cart state"\n'),
      () => controller?.snapshot?.stories.length === 2);

      const rootOutput = await fixture('根目錄輸出', '.');
      controller.setContext(rootOutput, 'root-output', true);
      await controller.refresh();
      assert.equal(controller.snapshot?.watchRootArtifacts, true);
      await pause(200);
      const rootArtifact = path.join(rootOutput, 'prd.md');
      await transition('root-output-first-create', () => writeFile(rootArtifact, '---\nstatus: draft\n---\nRoot PRD\n'), 'draft');
      await transition('root-output-modify', () => writeFile(rootArtifact, '---\nstatus: final\n---\nRoot PRD final\n'), 'complete');
      await observedTransition('root-output-ticket-create', async () => {
        const folder = path.join(rootOutput, 'epic-root', 'tickets');
        await mkdir(folder, { recursive: true });
        await writeFile(path.join(folder, 'tickets.toml'), '[[entry]]\nid = 1\ntype = "story"\ntitle = "Root ticket"\n');
      }, () => controller?.snapshot?.stories[0]?.label === 'Root ticket');
      await transition('root-output-delete', () => unlink(rootArtifact), 'not-observed');

      const finalPublications = publications;
      controller.dispose();
      const finalSnapshot = controller.snapshot;
      assert.equal(finalSnapshot?.observation.state, 'paused');
      assert.equal(activeWatchers.size, 0);
      assert.equal(disposedWatchers, createdWatchers);
      await writeFile(rootArtifact, '---\nstatus: final\n---\nAfter disposal\n');
      await pause(400);
      assert.equal(controller.snapshot, finalSnapshot);
      assert.equal(publications, finalPublications, 'Disposal must prevent subsequent refresh publications');
      assert.deepEqual(errors, []);
      console.log(`[BMAD native watcher latency ms] ${JSON.stringify(latencies)}`);
      console.log(`[BMAD native watcher phases] ${JSON.stringify(phases)}`);
    } finally {
      controller?.dispose();
      for (const watcher of activeWatchers.keys()) watcher.dispose();
      assert.equal(path.dirname(await realpath(temporary)), temporaryParent);
      assert.ok(path.basename(temporary).startsWith('gw-bmad-flow-'));
      await rm(temporary, { recursive: true, force: true });
    }
  });
});
