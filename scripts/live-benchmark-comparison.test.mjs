import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import test from 'node:test';
import { compareLiveBenchmarks } from './live-benchmark-comparison.mjs';

function makeReport(label, ratio = 1, sessions = 10) {
  const testedArtifact = { sha256: createHash('sha256').update(label).digest('hex') };
  const environments = Array.from({ length: sessions }, (_, index) => ({
    environment: 'ce16', version: '16.11.10', selectedGroup: 'grp-sn-maint/performance-same-run', status: 'PASS',
    expectedGitLabVersion: '16.11.10', vscodeVersion: '1.140.0', cdpBrowser: 'Chrome/142.0.0.0', testedArtifact,
    fixture: { kind: 'load', runId: 'same-run', expectedRepoCount: 20, renderedGraphNodes: 200 },
    coldInteractiveReadyMs: 500 * ratio + index,
    warmNavigationMs: { samples: Array(30).fill(100 * ratio) },
    localRepoSearchMs: { samples: Array(30).fill(20 * ratio) },
    localSearchApiRequests: 0,
    memory: { samples: Array.from({ length: 32 }, () => ({
      extensionHostRssBytes: Math.round(1_000_000 * ratio), extensionHostHeapUsedBytes: Math.round(500_000 * ratio),
      rendererHeapUsedBytes: Math.round(300_000 * ratio), rendererHeapTotalBytes: Math.round(600_000 * ratio)
    })) }
  }));
  return {
    schema: 'GitLabWorkspaceLiveVerification/v1', mode: 'benchmark', fixture: 'load', runId: 'same-run', vscodeVersion: '1.140.0',
    testedArtifact, environments
  };
}

test('compares 10 cold sessions and 300 warm/search samples within the 10 percent budget', () => {
  const comparison = compareLiveBenchmarks(makeReport('revision'), makeReport('baseline'));
  assert.equal(comparison.status, 'PASS');
  assert.equal(comparison.environments[0].metrics.warmNavigationP95.status, 'PASS');
  assert.equal(comparison.environments[0].metrics.rendererPeakHeap.status, 'PASS');
});

test('fails when a latency or memory sample regresses by more than 10 percent', () => {
  const comparison = compareLiveBenchmarks(makeReport('revision', 1.11), makeReport('baseline'));
  assert.equal(comparison.status, 'FAIL');
  assert.equal(comparison.environments[0].metrics.localSearchP95.status, 'FAIL');
  assert.equal(comparison.environments[0].metrics.extensionHostPeakRss.status, 'FAIL');
});

test('compares complete baseline samples even when the baseline misses an absolute performance threshold', () => {
  const baseline = makeReport('baseline');
  baseline.environments.forEach((run) => { run.status = 'FAIL'; });
  const comparison = compareLiveBenchmarks(makeReport('revision'), baseline);
  assert.equal(comparison.status, 'PASS');
  assert.equal(comparison.environments[0].metrics.warmNavigationP95.status, 'PASS');
});

test('blocks a baseline with Extension Host test failures even when it has complete samples', () => {
  const baseline = makeReport('baseline');
  baseline.environments.forEach((run) => { run.status = 'FAIL'; });
  baseline.failures = [{ environment: 'ce16', status: 'FAIL', error: 'baseline feature check failed' }];
  assert.equal(compareLiveBenchmarks(makeReport('revision'), baseline).status, 'BLOCKED');
});

test('blocks incomplete, mismatched or identical-artifact comparisons', () => {
  assert.equal(compareLiveBenchmarks(makeReport('revision', 1, 1), makeReport('baseline')).status, 'BLOCKED');
  assert.equal(compareLiveBenchmarks(makeReport('same'), makeReport('same')).status, 'BLOCKED');
  const differentRun = makeReport('baseline');
  differentRun.runId = 'another-run';
  assert.equal(compareLiveBenchmarks(makeReport('revision'), differentRun).status, 'BLOCKED');
  assert.equal(compareLiveBenchmarks(makeReport('revision', 1, 0), makeReport('baseline', 1, 0)).status, 'BLOCKED');
});

test('uses the unrounded ten percent heap threshold', () => {
  const baseline = makeReport('baseline');
  const revision = makeReport('revision');
  const sample = revision.environments[0].memory.samples.at(-1);
  sample.rendererHeapUsedBytes = 330_000;
  assert.equal(compareLiveBenchmarks(revision, baseline).status, 'PASS');

  sample.rendererHeapUsedBytes++;
  const comparison = compareLiveBenchmarks(revision, baseline);
  assert.equal(comparison.status, 'FAIL');
  assert.equal(comparison.environments[0].metrics.rendererPeakHeap.status, 'FAIL');
});

test('blocks missing and invalid measurements in any session', () => {
  const baseline = makeReport('baseline');
  const revision = makeReport('revision');
  const lastRun = revision.environments.at(-1);
  const point = lastRun.memory.samples.pop();
  assert.equal(compareLiveBenchmarks(revision, baseline).status, 'BLOCKED', 'a missing heap sample');

  lastRun.memory.samples.push(point);
  lastRun.warmNavigationMs.samples[29] = Number.NaN;
  assert.equal(compareLiveBenchmarks(revision, baseline).status, 'BLOCKED', 'an invalid warm navigation sample');
});

test('blocks inconsistent GitLab versions and graph fixtures in later sessions', () => {
  const baseline = makeReport('baseline');
  const revision = makeReport('revision');
  const lastRun = revision.environments.at(-1);
  lastRun.version = '19.4.1';
  assert.equal(compareLiveBenchmarks(revision, baseline).status, 'BLOCKED', 'a mismatched GitLab version');

  lastRun.version = '16.11.10';
  lastRun.fixture.renderedGraphNodes = 199;
  assert.equal(compareLiveBenchmarks(revision, baseline).status, 'BLOCKED', 'an incomplete graph');
});

test('applies the relative budgets to warm navigation and local search', () => {
  const revision = makeReport('revision');
  revision.environments.forEach((run) => {
    run.warmNavigationMs.samples.fill(111);
    run.localRepoSearchMs.samples.fill(22.2);
  });
  const comparison = compareLiveBenchmarks(revision, makeReport('baseline'));
  assert.equal(comparison.status, 'FAIL');
  assert.equal(comparison.environments[0].metrics.warmNavigationP95.status, 'FAIL');
  assert.equal(comparison.environments[0].metrics.localSearchP95.status, 'FAIL');
});

test('requires counterbalanced order and graph-ready samples in paired reports', () => {
  const baseline = makeReport('baseline');
  const revision = makeReport('revision');
  for (const [position, report] of [baseline, revision].entries()) {
    report.paired = true;
    report.environments.forEach((run, index) => {
      run.round = index + 1;
      run.pairPosition = index % 2 === 0 ? position + 1 : 2 - position;
      run.webview = { targetId: `${position}-${index}` };
      run.memory.samples.forEach((sample, point) => {
        sample.stage = point === 0 ? 'interactive' : point === 31 ? 'graph-rendered' : 'warm-navigation';
        if (sample.stage === 'warm-navigation') sample.operation = point;
      });
    });
  }
  assert.equal(compareLiveBenchmarks(revision, baseline).status, 'PASS');

  const laterRound = revision.environments[1];
  laterRound.pairPosition = 2;
  assert.equal(compareLiveBenchmarks(revision, baseline).status, 'BLOCKED');

  laterRound.pairPosition = 1;
  laterRound.memory.samples.at(-1).stage = 'warm-navigation';
  assert.equal(compareLiveBenchmarks(revision, baseline).status, 'BLOCKED');
});
