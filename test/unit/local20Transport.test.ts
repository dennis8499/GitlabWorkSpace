import assert from 'node:assert/strict';
import test from 'node:test';
import { GitLabClient } from '../../src/api/gitLabClient';
import { createLocal20Transport } from '../extension/local20Transport';

const origin = 'http://127.0.0.1:8930';
const token = 'local20-synthetic-probe';
const manifest = { group: { id: 1, fullPath: 'local/fixture' }, resources: { projects: [] } };

test('local20 decodes the JSON capability probe sent by the GitLab client', async () => {
  const transport = createLocal20Transport(origin, manifest, token);
  const client = new GitLabClient(origin, token, transport);
  const capabilities = await client.getIssueCapabilities();
  assert.equal(capabilities.hierarchy, false);
  assert.equal(capabilities.childMutations, false);
});

test('local20 only answers authenticated requests for its own instance', async () => {
  const transport = createLocal20Transport(origin, manifest, token);
  const path = '/api/v4/user';
  assert.equal((await transport(origin + path)).status, 401);
  const headers = { 'PRIVATE-TOKEN': token };
  await assert.rejects(transport('https://other.invalid' + path, { headers }), /blocked an external/);
  await assert.rejects(transport(origin + path, { method: 'POST', headers }), /unexpected write/);
});
