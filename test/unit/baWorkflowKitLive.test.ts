import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { createHash } from 'node:crypto';
import { readFile, realpath, rename, writeFile } from 'node:fs/promises';
import path from 'node:path';
import test from 'node:test';
import { setTimeout as delay } from 'node:timers/promises';
import { promisify } from 'node:util';
import { startBaVerification } from '../../src/workspace/baVerificationTask';
import { resolveBaPythonRuntime } from '../../src/workspace/pythonRuntime';
import { readWorkflowKitManifest, workflowKitTransactions } from '../../src/workspace/workflowKitIntegration';
import { readWorkflowKitRunnerBinding, workflowKitBaHelper, workflowKitPythonCommand } from '../../src/workspace/workflowKitRunner';

const roots = (process.env.GITLAB_WORKSPACE_BA_TEST_ROOTS ?? '').split(path.delimiter).filter(Boolean);
const key = process.env.GITLAB_WORKSPACE_BA_TEST_KEY;
const executeFile = promisify(execFile);

test('installed WorkflowKit executes all BA engines and saves a Group report', { skip: !roots.length || !key, timeout: 180_000 }, async () => {
  for (const selected of roots) {
    const root = await realpath(selected);
    const source = await realpath(path.join(root, 'alpha')).catch(() => root);
    const group = source !== root;
    const marker = await readWorkflowKitManifest(root);
    const verified = { ...marker, transactions: await workflowKitTransactions(root) };
    const runner = await readWorkflowKitRunnerBinding(root, verified);
    const installation = { marker: verified, runner };
    const helper = await workflowKitBaHelper(installation);
    const python = await resolveBaPythonRuntime('python', root, process.cwd());
    const task = await startBaVerification({ root, source, document: 'requirements.md', save: group,
      requireEnhanced: true, autoSave: group, check() {}, notify() {},
      execute: async (operation, requestId, args) => {
        const command = await workflowKitPythonCommand(python, runner, [
          '-X', 'utf8', '-I', '-B', helper, operation, '--manifest-sha256', marker.sha256,
          '--request-id', requestId, ...args
        ], { installation: verified, isolated: true });
        const cwd = path.join(root, '.gitlab-workspace', 'runtime', 'ba-verification', 'jobs', requestId, 'host');
        const result = await executeFile(command.executable, command.args, { cwd,
          env: { ...python.env, GITLAB_WORKSPACE_BA_AUTH: key }, timeout: operation === 'prepare' ? 510_000 : 135_000,
          maxBuffer: 32 * 1024 * 1024, windowsHide: true });
        return JSON.parse(result.stdout.trim().split(/\r?\n/).at(-1)!);
      } });
    const waitFor = async (name: string): Promise<any> => {
      for (let i = 0; i < 1200; i++) {
        try { return JSON.parse(await readFile(path.join(task.agent, name), 'utf8')); }
        catch (error) { if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error; await delay(100); }
      }
      throw new Error(`Timed out waiting for ${name}`);
    };
    try {
      const model = { schema: 'codebase-wiki-ba-model/v1', document_sha256: task.documentSha,
        tables: [{ id: 'capacity', refs: ['L2'], inputs: { available: { type: 'boolean' } }, complete: true,
          rules: [{ id: 'accept', refs: ['L2'], when: ['var', 'available'], outcome: 'accept' },
            { id: 'reject', refs: ['L2'], when: ['not', ['var', 'available']], outcome: 'reject' }] }] };
      await writeFile(path.join(task.agent, 'model.tmp'), JSON.stringify(model));
      await rename(path.join(task.agent, 'model.tmp'), path.join(task.agent, 'model.json'));
      const result = await waitFor('result.json');
      assert.equal(result.status, 'complete', result.reason);
      for (const name of ['z3', 'hypothesis', 'crosshair']) {
        assert.ok(result.engines[name].version, `${name} did not report its version`);
        assert.ok(['complete', 'searched'].includes(result.engines[name].status));
      }
      assert.ok(result.engines.crosshair.results.some((row: { symbolic_cases?: number }) => (row.symbolic_cases ?? 0) > 0));
      if (group) {
        const evidence = 'alpha/requirements.md';
        const digest = createHash('sha256').update(await readFile(path.join(source, 'requirements.md'))).digest('hex');
        const date = new Date().toISOString().slice(0, 10);
        const report = `---\ntitle: BA smoke report\ntype: synthesis\nsummary: "BA validation smoke report"\nsources: ["${evidence}"]\nderived_from: []\nlast_updated: ${date}\ntags: [synthesis]\nstatus: active\n---\n\n# BA smoke report\n\n<!-- codebase-wiki:user-notes:start -->\n<!-- codebase-wiki:user-notes:end -->\n`;
        const save = { document_sha256: task.documentSha, model_sha256: result.model_sha256, report, sources: { [evidence]: digest } };
        await writeFile(path.join(task.agent, 'save.tmp'), JSON.stringify(save));
        await rename(path.join(task.agent, 'save.tmp'), path.join(task.agent, 'save.json'));
        const saved = await waitFor('saved.json');
        assert.equal(saved.status, 'saved', saved.reason);
        assert.equal(saved.report, task.reportPath);
        assert.match(await readFile(path.join(root, task.reportPath), 'utf8'), /BA smoke report/);
        assert.match(await readFile(path.join(root, 'wiki/index.md'), 'utf8'), /ba-verification-/);
      }
    } finally { await task.close(); }
  }
});
