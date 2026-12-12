import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdtemp, mkdir, readFile, realpath, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { parseReleaseReviewProgress, readReviewSessions } from '../../src/workspace/reviewSessions';

async function fixture(t: test.TestContext) {
  const temp = await mkdtemp(path.join(os.tmpdir(), 'release-review-ui-'));
  t.after(() => rm(temp, { recursive: true, force: true }));
  const workspace = await realpath(temp), runtime = path.join(workspace, '.release-review-runtime');
  const repository = path.join(workspace, 'service'), requestId = 'a'.repeat(32);
  await mkdir(path.join(runtime, 'jobs'), { recursive: true });
  await mkdir(path.join(repository, 'review-reports'), { recursive: true });
  await writeFile(path.join(runtime, '.release-reviewer-runtime.json'), JSON.stringify({ schema: 'ReleaseReviewRuntime/v1', directory: runtime }));
  const report = path.join(repository, 'review-reports', 'release.md');
  const metadata = { schema: 'ReleaseReviewReport/v3', base_sha: '1'.repeat(40), head_sha: '2'.repeat(40), review_complete: false,
    blocker_count: 2, gap_count: 1, pending_count: 3 };
  const marker = Buffer.from(JSON.stringify(metadata)).toString('base64');
  const before = '# Report\n', after = `\nFixed result\n\n<!-- release-review-report:${marker} -->\n`;
  const body = (human: string) => `${before}<!-- release-checklist:start -->\n${human}\n<!-- release-checklist:end -->${after}`;
  await writeFile(report, body('[ ] Pending'));
  const outcome = { schema: 'ReleaseReviewOutcome/v1', outcome_available: true, review_complete: false,
    review_status: 'incomplete', gaps: ['Needs evidence'], blocker_count: 2, gap_count: 1, pending_count: 3 };
  const job = { schema: 'ReleaseReviewSession/v1', request_id: requestId, runtime_root: runtime,
    state: 'published', phase: 'complete', updated_at: '2026-12-12T00:00:00Z',
    inputs: { workspace, project: repository, base: 'main', head: 'feature' }, report_path: report,
    fixed_identity: { base_sha: '1'.repeat(40), head_sha: '2'.repeat(40) }, review_outcome: outcome,
    report_static_sha256: createHash('sha256').update(before + after).digest('hex') };
  const jobFile = path.join(runtime, 'jobs', requestId + '.json');
  const save = async (value: unknown) => writeFile(jobFile, JSON.stringify(value));
  const read = async () => (await readReviewSessions(runtime, workspace, [repository], 'release-reviewer'))[0] as any;
  await save(job);
  return { workspace, runtime, repository, requestId, report, body, job, save, read };
}

test('release counts come from a verified fixed report and remain the publication snapshot after checklist edits', async t => {
  const f = await fixture(t);
  let row = await f.read();
  assert.deepEqual(row.reviewOutcome.releaseCounts, { blockerCount: 2, gapCount: 1, pendingConfirmationCount: 3 });
  await writeFile(f.report, f.body('[x] Confirmed by operator'));
  row = await f.read();
  assert.deepEqual(row.reviewOutcome.releaseCounts, { blockerCount: 2, gapCount: 1, pendingConfirmationCount: 3 });
  await writeFile(f.report, f.body('[x] Confirmed').replace('Fixed result', 'Changed result'));
  row = await f.read();
  assert.equal(row.reviewOutcome.reviewComplete, null);
  assert.deepEqual(row.reviewOutcome.releaseCounts, { blockerCount: null, gapCount: null, pendingConfirmationCount: null });
});

test('release publication rejects an outcome that conflicts with the verified report metadata', async t => {
  const f = await fixture(t);
  const budget = { schema: 'ReviewBudget/v1', id: 'b'.repeat(32), profile: 'balanced',
    started_at_epoch: 1, base_seconds: 180, repo_count: 1 };
  await f.save({ ...f.job, budget, finished_at_epoch: 2, review_outcome: { ...f.job.review_outcome,
    review_complete: true, review_status: 'complete', blocker_count: 0, gap_count: 0, pending_count: 0 } });
  const row = await f.read();
  assert.equal(row.reviewOutcome.reviewComplete, null);
  assert.deepEqual(row.reviewOutcome.releaseCounts, { blockerCount: null, gapCount: null, pendingConfirmationCount: null });
  assert.equal(row.budget.phase, 'unknown');
});

test('release publication does not use a fixed SHA pair that conflicts with the report metadata', async t => {
  const f = await fixture(t);
  await f.save({ ...f.job, fixed_identity: { base_sha: '3'.repeat(40), head_sha: '2'.repeat(40) } });
  const row = await f.read();
  assert.equal(row.baseSha, undefined);
  assert.equal(row.headSha, undefined);
  assert.equal(row.reviewOutcome.reviewComplete, null);
});

test('release missing or invalid counts stay unknown, and a publication failure exposes the persisted diagnostic', async t => {
  const f = await fixture(t);
  const original = await readFile(f.report, 'utf8');
  await f.save({ ...f.job, review_outcome: { ...f.job.review_outcome, blocker_count: -1, gap_count: undefined, pending_count: '3' } });
  const published = await f.read();
  assert.deepEqual(published.reviewOutcome.releaseCounts, { blockerCount: null, gapCount: null, pendingConfirmationCount: null });
  await f.save({ ...f.job, state: 'reviewing', phase: 'publication-retry', report_path: undefined,
    errors: [{ code: 'publication.io', message: 'report access denied', stage: 'write', path: f.repository }] });
  const row = await f.read();
  assert.deepEqual(row.publicationDiagnostic, { code: 'publication.io', message: 'report access denied', stage: 'write', path: f.repository });
  assert.equal(await readFile(f.report, 'utf8'), original);
});

test('release progress accepts only the selected bounded status and keeps worklist counts separate from coverage', () => {
  const id = 'a'.repeat(32);
  const summary = { schema: 'ReleaseReviewStatusSummary/v1', request_id: id, state: 'reviewing',
    counts: { worklist_completed: 2, worklist_operations: 4 },
    draft_remaining: { changes: 3, parents: 0, repositories: 1, dependencies: 2, ignored: 10 } };
  assert.deepEqual(parseReleaseReviewProgress(summary, id), { completed: 2, total: 4,
    remaining: { changes: 3, parents: 0, repositories: 1, dependencies: 2 } });
  assert.throws(() => parseReleaseReviewProgress(summary, 'b'.repeat(32)));
  assert.throws(() => parseReleaseReviewProgress({ ...summary, counts: { worklist_completed: 5, worklist_operations: 4 } }, id));
  assert.throws(() => parseReleaseReviewProgress({ ...summary, counts: { worklist_completed: null, worklist_operations: 4 } }, id));
});
