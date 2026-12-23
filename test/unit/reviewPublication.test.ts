import assert from 'node:assert/strict';
import test from 'node:test';
import { mergeSummary, readPublicationDetails } from '../../src/workspace/reviewPublication';
import { parseReleaseReviewProgress } from '../../src/workspace/reviewSessions';
import { parseWikiDoctor } from '../../src/workspace/wikiDoctor';
import type { ReviewerSessionCapabilities } from '../../src/workspace/reviewSessionProtocol';

const requestId = 'a'.repeat(32);
test('merge publication distinguishes verified searches, missing records and offline mode', () => {
  const summary = (web_search?: object) => mergeSummary({ dependency_summary: { web_search } }).join(' ');
  assert.match(summary(), /未提供驗證紀錄/);
  assert.match(summary({ offline: true, required: 0 }), /僅本機，未執行/);
  assert.match(summary({ required: 0 }), /沒有可查詢/);
  assert.match(summary({ required: 2, verified: 1, pending: 1 }), /Web Search.*已驗證 1\/2 個版本，待查 1/);
});
const status = { schema: 'ReleaseReviewStatusSummary/v1', state: 'published', request_id: requestId,
  publication: { complete: true, report_path: 'report.md', review_outcome: { outcome_paged: true } } };
const features = { published_network_log_paging: true, published_outcome_paging: true };
const caps = { schema: 'ReviewCapabilities/v1', features } as ReviewerSessionCapabilities;
const outcome = { schema: 'ReleaseReviewOutcome/v1', review_complete: false, gaps: ['未讀 📚'],
  release_assessment: 'blocked', remaining: { rollout: ['peer'], candidates: ['api'] } };
const log = { private_ref_cleanup_pending: true, records: ['private details'] };
const expected = { review_outcome: outcome, network_log: log, report_path: 'report.md', runtime_root: 'runtime' };
const encoded = Array.from(JSON.stringify(outcome)), boundary = encoded.length - 15;
const cursor = 'b'.repeat(64) + '.' + boundary;
const network = 'c'.repeat(64) + '.0';
const first = { ...status, outcome_paged: true, outcome_json_chunk: encoded.slice(0, boundary).join(''),
  next_outcome_cursor: cursor, network_log_paged: true, next_network_log_cursor: network };
const last = { ...status, outcome_paged: true, outcome_json_chunk: encoded.slice(boundary).join(''), next_outcome_cursor: null };

test('published outcome and network streams use separate cursors, preserve Unicode offsets and keep raw logs private', async () => {
  const calls: string[][] = [];
  const details = await readPublicationDetails(caps, requestId, async args => {
    calls.push(args);
    return calls.length === 1 ? first : calls.length === 2 ? last :
      { ...status, schema: 'ReleaseReviewNetworkLogPage/v1', publication_complete: true,
        network_log_paged: true, network_log_json_chunk: JSON.stringify(log), next_network_log_cursor: null };
  }, expected);
  assert.deepEqual(calls, [[], ['--outcome-cursor', cursor], ['--network-log-cursor', network]]);
  assert.match(details.join(' '), /部署 1.*候選項目 1.*核對 3 頁.*待清理/);
  assert.doesNotMatch(details.join(' '), /private details/);
});

test('malformed, stale, repeated and cross-request cursors cannot yield a partial result', async () => {
  for (const change of [{ request_id: 'b'.repeat(32) }, { state: 'ready' }, { next_outcome_cursor: cursor },
    { next_outcome_cursor: 'invalid' }, { next_outcome_cursor: 'e'.repeat(64) + '.' + encoded.length }]) {
    await assert.rejects(readPublicationDetails(caps, requestId, async args => args.length ? { ...last, ...change } : first, expected));
  }
  await assert.rejects(readPublicationDetails({ ...caps, features: {} }, requestId, async () => first, expected));
  await assert.rejects(readPublicationDetails(caps, requestId, async args => args.length === 0 ? first :
    args[0] === '--outcome-cursor' ? last : { ...last, request_id: 'e'.repeat(32) }, expected));
});

test('active evidence progress preserves pending updates and presence of unread evidence without exposing the cursor', () => {
  const progress = parseReleaseReviewProgress({ ...status, state: 'reviewing',
    counts: { worklist_completed: 3, worklist_operations: 6 },
    review_progress: { pending_update: true, read_evidence_count: 5, unread_cursor: { token: 'private' }, next_action: 'read' } }, requestId);
  assert.deepEqual(progress, { completed: 3, total: 6, pendingUpdate: true, readEvidence: 5, unread: true, nextAction: 'read' });
});

test('Wiki Doctor maps warning and error exits and rejects results from another installation', () => {
  for (const [i, severity] of ['pass', 'warning', 'error'].entries()) {
    const root = process.cwd();
    const value = JSON.stringify({ schema: 'codebase-wiki-doctor/v1', root, exit_code: i, ok: i === 0,
      checks: [{ check: 'wiki', status: severity, detail: { count: 3 }, action: 'check' }] });
    assert.equal(parseWikiDoctor(value, i, root).checks[0].status, severity);
    assert.throws(() => parseWikiDoctor(value, i, root + '-other'));
    assert.throws(() => parseWikiDoctor(value, i + 1, root));
  }
});
