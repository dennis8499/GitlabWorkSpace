import assert from 'node:assert/strict';
import test from 'node:test';
import { mkdtemp, mkdir, readFile, rm, symlink, writeFile, lstat } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { removeOwnedStorage } from '../../src/storage/ownedStorage';
import { cleanupLegacyLogs } from '../../src/storage/legacyLogs';
import { acquireStorageControl } from '../../src/storage/controlLease';
import { LEASE_SCHEMA } from '../../src/api/localNetworkLease';

async function fixture(t: test.TestContext) {
  const root = await mkdtemp(path.join(os.tmpdir(), 'glw-storage-cleanup-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  const storage = path.join(root, 'storage'), project = path.join(root, 'project');
  await mkdir(storage); await mkdir(project);
  await writeFile(path.join(project, 'keep.txt'), 'User work');
  return { storage, project };
}

test('cleanup refuses redirected parents and nested junctions without touching their targets', async t => {
  const f = await fixture(t), owned = path.join(f.storage, 'owned'); await mkdir(owned);
  await symlink(f.project, path.join(owned, 'redirect'), process.platform === 'win32' ? 'junction' : 'dir');
  await assert.rejects(removeOwnedStorage(f.storage, owned), /重新導向/);
  await assert.rejects(removeOwnedStorage(f.storage, f.project), /超出/);
  assert.equal(await readFile(path.join(f.project, 'keep.txt'), 'utf8'), 'User work');
});
test('only recognized legacy log records are removed', async t => {
  const f = await fixture(t), logs = path.join(f.storage, 'logs'); await mkdir(logs);
  const old = path.join(logs, '1791883431569-50ecade6-0e39-43c2-be2d-9954dfd7c84c.jsonl');
  await writeFile(old, JSON.stringify({ id: 'one', timestamp: '2026-01-01', operationId: 'operation', feature: 'workspace', action: 'activate', level: 'info', result: 'success' }) + '\n');
  await writeFile(path.join(logs, 'user-notes.jsonl'), 'retain');
  assert.equal(await cleanupLegacyLogs(f.storage), true); await assert.rejects(lstat(old), { code: 'ENOENT' });
  assert.equal(await readFile(path.join(logs, 'user-notes.jsonl'), 'utf8'), 'retain');
});
test('legacy log validation streams large CRLF records and retains invalid tails', async t => {
  const f = await fixture(t), logs = path.join(f.storage, 'logs'); await mkdir(logs);
  const valid = path.join(logs, '1791883431569-50ecade6-0e39-43c2-be2d-9954dfd7c84c.jsonl');
  const corrupt = path.join(logs, '1791883431570-50ecade6-0e39-43c2-be2d-9954dfd7c84c.jsonl');
  const blank = path.join(logs, '1791883431571-50ecade6-0e39-43c2-be2d-9954dfd7c84c.jsonl');
  const record = JSON.stringify({ id: 'one', timestamp: '2026-01-01', operationId: 'operation', feature: 'workspace',
    action: '測試'.repeat(16_384), level: 'info', result: 'success' });
  const large = (record + '\r\n').repeat(160);
  assert.ok(Buffer.byteLength(large) > 15 * 1024 * 1024);
  await writeFile(valid, '\ufeff\r\n' + large + ' \r\n');
  await writeFile(corrupt, record + '\r\n{"id":');
  await writeFile(blank, record + '\r\n\r\n' + record);
  assert.equal(await cleanupLegacyLogs(f.storage), true);
  await assert.rejects(lstat(valid), { code: 'ENOENT' });
  assert.equal(await readFile(corrupt, 'utf8'), record + '\r\n{"id":');
  assert.equal(await readFile(blank, 'utf8'), record + '\r\n\r\n' + record);
});

test('legacy log cleanup retains a file that is extended during validation', async t => {
  const f = await fixture(t), logs = path.join(f.storage, 'logs'); await mkdir(logs);
  const file = path.join(logs, '1791883431569-50ecade6-0e39-43c2-be2d-9954dfd7c84c.jsonl');
  const record = JSON.stringify({ id: 'one', timestamp: '2026-01-01', operationId: 'operation', feature: 'workspace',
    action: 'activate', level: 'info', result: 'success' }) + '\n';
  await writeFile(file, record);
  const fs = require('node:fs') as typeof import('node:fs');
  const { createReadStream } = fs;
  t.mock.method(fs, 'createReadStream', (...args: Parameters<typeof createReadStream>) => {
    const stream = createReadStream(...args);
    if (args[0] === file) stream.once('end', () => fs.appendFileSync(file, record));
    return stream;
  });
  assert.equal(await cleanupLegacyLogs(f.storage), true);
  assert.equal(await readFile(file, 'utf8'), record.repeat(2));
});

test('a known crashed JS control gate can recover without reclaiming quarantined resource owners', async t => {
  const f = await fixture(t), directory = path.join(f.storage, 'test.control'); await mkdir(directory);
  await writeFile(path.join(directory, 'owner.json'), JSON.stringify({ schema: LEASE_SCHEMA, nonce: 'a'.repeat(36), pid: 2147483647, kind: 'test-control', state: 'reserved', childPid: null }));
  const lease = await acquireStorageControl(directory, 'test-control'); await lease.release();
  await assert.rejects(lstat(directory), { code: 'ENOENT' });
});
