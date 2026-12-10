import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { EditorDraftConflict, EditorDraftStore } from '../../src/workspace/editorDraftStore';
import type { EditorDraftAddress, EditorDraftData } from '../../src/workspace/editorDraftProtocol';

test('editor drafts survive reconstruction and isolate site/user/Group and MR identity', async t => {
  const root = await mkdtemp(path.join(os.tmpdir(), 'glw-editor-draft-'));
  t.after(() => rm(root, { recursive: true, force: true, maxRetries: 3 }));
  const first = new EditorDraftStore(root);
  const address: EditorDraftAddress = { connectedScope: 'site-user-group-a', epoch: 1, editor: 'mr:11:2' };
  const data: EditorDraftData = { kind: 'mr', value: {
    note: '本機草稿', replies: { thread: '回覆草稿' }, versions: { note: 'revision-a' },
    pending: { 'operation-1': { field: 'note', version: 'revision-a' } }
  } };
  assert.deepEqual(await first.load(address), { revision: 0 });
  assert.equal(await first.save(address, 0, data), 1);
  const reopened = new EditorDraftStore(root);
  assert.deepEqual(await reopened.load({ ...address, epoch: 2 }), { revision: 1, data });
  assert.deepEqual(await reopened.load({ ...address, editor: 'mr:11:3' }), { revision: 0 });
  assert.deepEqual(await reopened.load({ ...address, connectedScope: 'site-user-group-b' }), { revision: 0 });
});

test('concurrent editors cannot overwrite a committed draft or resurrect its cleared content', async t => {
  const root = await mkdtemp(path.join(os.tmpdir(), 'glw-editor-conflict-'));
  t.after(() => rm(root, { recursive: true, force: true, maxRetries: 3 }));
  const a = new EditorDraftStore(root), b = new EditorDraftStore(root);
  const address: EditorDraftAddress = { connectedScope: 'scope', epoch: 1, editor: 'issue' };
  const data: EditorDraftData = { kind: 'issue', value: { create: {}, issues: {}, conversations: { 12: { comment: 'Keep', reply: {} } } } };
  const cleared: EditorDraftData = { kind: 'issue', value: { create: {}, issues: {}, conversations: {} } };
  assert.equal(await a.save(address, 0, data), 1);
  const writes = await Promise.allSettled([a.save(address, 1, cleared), b.save(address, 1, data)]);
  assert.equal(writes.filter(result => result.status === 'fulfilled').length, 1);
  assert.ok(writes.some(result => result.status === 'rejected' && result.reason instanceof EditorDraftConflict));
  const next = await b.load(address);
  assert.equal(next.revision, 2);
  assert.equal(await b.save(address, next.revision, cleared), 3);
  await assert.rejects(a.save(address, 2, data), EditorDraftConflict);
  assert.deepEqual(await a.load(address), { revision: 3, data: cleared });
});
