import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { lstat, mkdir, mkdtemp, readFile, realpath, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { setTimeout as delay } from 'node:timers/promises';
import { removeOwnedStorage } from '../../src/storage/ownedStorage';
import { readBaEnvironmentKey, startBaVerification } from '../../src/workspace/baVerificationTask';

const digest = (contents: string) => createHash('sha256').update(contents).digest('hex');
const schema = 'workflowkit-ba-verification/v1';

test('concurrent hosts initialize one persistent BA environment key', async t => {
  const f = await fixture(t);
  let value: string | undefined;
  let writes = 0;
  const connection = () => ({
    get: async () => value,
    store: async (_name: string, next: string) => { writes++; await delay(20); value = next; }
  });
  const [first, second] = await Promise.all([readBaEnvironmentKey(f.root, connection()), readBaEnvironmentKey(f.root, connection())]);
  assert.match(first, /^[a-f0-9]{64}$/);
  assert.equal(first, second);
  assert.equal(writes, 1);
});

async function fixture(t: test.TestContext) {
  const parent = await realpath(os.tmpdir());
  const root = await realpath(await mkdtemp(path.join(parent, 'ba-job-')));
  t.after(() => removeOwnedStorage(parent, root));
  const contents = '# Task Tracker BA\nCheck the capacity.';
  const document = 'requirements.md';
  await writeFile(path.join(root, document), contents);
  const model = JSON.stringify({ schema: 'codebase-wiki-ba-model/v1', document_sha256: digest(contents) });
  return { root, document, model, contents };
}

test('chat requires a bound receipt and consumes a model only once after fallback', async t => {
  const f = await fixture(t);
  const calls: string[] = [];
  const task = await startBaVerification({ ...f, source: f.root, save: false, check() {}, notify() {},
    execute: async (command, id, args) => {
      calls.push(command);
      const binding = { schema, request_id: id };
      if (command === 'prepare') return { ...binding, status: 'unverified', reason: 'offline wheel missing' };
      assert.deepEqual(args, ['--document-sha256', digest(f.contents)]);
      return { ...binding, status: 'partial', model_sha256: digest(f.model), document_sha256: digest(f.contents) };
    } });
  try {
    await assert.rejects(task.finish(), /沒有已核對的驗證收據/);
    const draft = path.join(task.agent, 'model.json');
    await writeFile(draft, f.model);
    await task.finish();
    await writeFile(draft, '{}');
    await task.finish();
    assert.deepEqual(calls, ['prepare', 'run']);
    const receipt = JSON.parse(await readFile(path.join(task.agent, 'result.json'), 'utf8'));
    assert.equal(receipt.status, 'partial');
    assert.equal(receipt.environment_issue, 'offline wheel missing');
  } finally { await task.close(); }
});

test('scope change cancels active preparation without opening an analysis task', async t => {
  const f = await fixture(t);
  let allowed = true;
  let started!: () => void;
  const preparing = new Promise<void>(resolve => { started = resolve; });
  let cancelled = false;
  const task = startBaVerification({ ...f, source: f.root, save: false,
    check() { if (!allowed) throw new Error('scope changed'); }, notify() {},
    execute: async (command, requestId) => {
      assert.equal(command, 'prepare');
      started();
      const flag = path.join(f.root, '.gitlab-workspace/runtime/ba-verification/jobs', requestId, 'host/cancel');
      for (let i = 0; i < 100; i++) {
        try { cancelled = (await lstat(flag)).isFile(); break; }
        catch (error) { if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error; }
        await delay(20);
      }
      return { schema, request_id: requestId, status: 'unverified' };
    } });
  void task.catch(() => undefined);
  await preparing;
  allowed = false;
  await assert.rejects(task, /scope changed/);
  assert.equal(cancelled, true);
});

test('a blocked result publication does not count as a completed BA check', async t => {
  const f = await fixture(t);
  const task = await startBaVerification({ ...f, source: f.root, save: false, check() {}, notify() {},
    execute: async (command, id) => command === 'prepare' ? { schema, request_id: id, status: 'unverified' }
      : { schema, request_id: id, status: 'partial', model_sha256: digest(f.model), document_sha256: digest(f.contents) } });
  try {
    await mkdir(path.join(task.agent, 'result.json'));
    await writeFile(path.join(task.agent, 'model.json'), f.model);
    await assert.rejects(task.finish(), /沒有已核對的驗證收據/);
  } finally { await task.close(); }
});

test('same-name BA reports remain distinct across direct repos in one Group Wiki', async t => {
  const f = await fixture(t);
  const tasks = [];
  try {
    for (const repo of ['first', 'second']) {
      const source = path.join(f.root, repo);
      await mkdir(source);
      await writeFile(path.join(source, f.document), f.contents);
      const task = await startBaVerification({ ...f, source, save: false, check() {}, notify() {},
        execute: async (_command, id) => ({ schema, request_id: id, status: 'unverified' }) });
      tasks.push(task);
      assert.equal(task.reportPath, `wiki/synthesis/ba-verification-${digest(`${repo}/${f.document}`).slice(0, 16)}.md`);
    }
    assert.notEqual(tasks[0].reportPath, tasks[1].reportPath);
  } finally { await Promise.all(tasks.map(task => task.close())); }
});
