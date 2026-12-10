import assert from 'node:assert/strict';
import test from 'node:test';
import { liveEnvironments } from './live-environments.mjs';
import target from '../release-target.json' with { type: 'json' };

test('live acceptance uses the pinned disposable CE instance', () => {
  assert.deepEqual(liveEnvironments(), {
    current: { url: target.gitlab.url, tokenName: 'GLW_CURRENT_TOKEN', version: target.gitlab.version }
  });
  assert.equal(new URL(target.gitlab.url).hostname, '127.0.0.1');
  assert.match(target.gitlab.image, /^gitlab\/gitlab-ce@sha256:[a-f0-9]{64}$/);
});
