import assert from 'node:assert/strict';
import test from 'node:test';
import { observeGitLabApi } from '../extension/liveApiMetrics';

const origin = 'http://127.0.0.1:8930';

test('live API counts a failed transport when the request starts', async () => {
  const offline = new TypeError('Fixture transport unavailable');
  const observer = observeGitLabApi(origin, async () => { throw offline; });
  const request = observer.fetch(`${origin}/api/v4/projects`);
  assert.equal(observer.requestCount(), 1);
  await assert.rejects(request, error => error === offline);
  assert.equal(observer.requestCount(), 1);
  assert.deepEqual(observer.metrics, []);
});

test('a background response does not count as a new request during local search', async () => {
  let complete: (response: Response) => void = () => assert.fail('Transport was not started');
  const observer = observeGitLabApi(origin, () => new Promise(resolve => { complete = resolve; }));
  const request = observer.fetch(new URL(`${origin}/api/v4/projects`));
  const beforeSearch = observer.requestCount();
  const response = new Response('[]', { headers: { 'Content-Length': '2' } });
  assert.equal(beforeSearch, 1);
  assert.deepEqual(observer.metrics, []);
  complete(response);
  assert.equal(await request, response);
  assert.equal(response.bodyUsed, false);
  assert.equal(observer.requestCount() - beforeSearch, 0);
  assert.deepEqual(observer.metrics.map(({ path, bytes }) => ({ path, bytes })), [{ path: 'projects', bytes: 2 }]);
});

test('live API telemetry stays scoped to the selected GitLab origin', async () => {
  const response = new Response('not authorized', { status: 401 });
  const observer = observeGitLabApi(origin, async () => response);
  assert.equal(await observer.fetch('http://127.0.0.1:8929/api/v4/user'), response);
  assert.equal(observer.requestCount(), 0);
  assert.deepEqual(observer.metrics, []);
  assert.equal(await observer.fetch(new Request(`${origin}/api/v4/user`)), response);
  assert.equal(observer.requestCount(), 1);
  assert.deepEqual(observer.metrics.map(({ path, status, bytes }) => ({ path, status, bytes })), [{ path: 'user', status: 401, bytes: null }]);
});
