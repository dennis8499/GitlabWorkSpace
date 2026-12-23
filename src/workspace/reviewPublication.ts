import { isDeepStrictEqual } from 'node:util';
import type { ReviewerCapabilities } from './reviewSessionProtocol';

type Row = Record<string, unknown>;
const row = (item: unknown): item is Row => !!item && typeof item === 'object' && !Array.isArray(item);
const count = (n: unknown) => typeof n === 'number' && Number.isSafeInteger(n) && n >= 0 ? n : '未知';
const label = (value: unknown) => typeof value === 'string' ? value.slice(0, 160) : '未知';

export function mergeSummary(outcome: Row): string[] {
  const details: string[] = [];
  const { priority_counts: p, coverage_summary: c, dependency_summary: d, comparison_summary: comparison,
    affected_repositories: affected } = outcome;
  if (row(p)) details.push(['P0', 'P1', 'P2', 'P3'].map(k => k + ' ' + count(p[k])).join(' · '));
  if (row(c)) details.push(`已審查 ${count(c.reviewed)}/${count(c.total)}，行為檢查 ${count(c.behavior_checks)}，缺口 ${count(c.gaps)}`);
  if (row(d)) details.push(`依賴 ${count(d.total)}，已審查 ${count(d.reviewed)}，未變動 ${count(d.unchanged)}，待查 ${count(d.pending)}`);
  if (row(d)) {
    const web = d.web_search;
    if (!row(web)) details.push('套件 Web Search　未提供驗證紀錄');
    else if (web.offline === true) details.push('套件 Web Search　僅本機，未執行');
    else if (web.required === 0) details.push('套件 Web Search　沒有可查詢的公開版本');
    else details.push(`套件 Web Search　已驗證 ${count(web.verified)}/${count(web.required)} 個版本，待查 ${count(web.pending)}`);
  }
  const items = row(affected) ? affected.items : affected;
  if (Array.isArray(items)) {
    const names = items.slice(0, 3).filter(row).map(item => label(item.name) + '（' + label(item.effect) + '）');
    details.push(`受影響 Repo ${row(affected) ? count(affected.total) : items.length}　${names.join('、')}`);
  }
  if (row(comparison) && row(comparison.counts)) {
    const n = comparison.counts;
    details.push(comparison.available === false ? '前次比較索引不可用' :
      `歷次比較　新增 ${count(n.added)}，仍存在 ${count(n.still_present)}，已修正 ${count(n.confirmed_fixed)}，待確認 ${count(n.uncertain)}`);
  }
  return details;
}

type Inspect = (args: string[]) => Promise<unknown>;
function invalid(): never { throw new Error('發布摘要或分頁游標不完整、已過期或與原審查不符，請重新讀取。'); }

/** The two streams use independent opaque digests and Python Unicode character offsets. */
export async function readPublicationDetails(capabilities: ReviewerCapabilities, requestId: string, inspect: Inspect,
  expected: { review_outcome?: unknown; network_log?: unknown; report_path?: string; runtime_root: string }): Promise<string[]> {
  const merge = capabilities.schema === 'MergeReviewCapabilities/v1';
  const first = await inspect([]);
  if (!row(first) || first.request_id !== requestId || first.state !== 'published') invalid();
  if (merge) {
    if (first.schema !== 'MergeReviewStatusSummary/v1' || first.runtime_root !== expected.runtime_root ||
        first.report_path !== expected.report_path || !row(first.review_outcome) || !row(expected.review_outcome)) invalid();
    const outcome = first.review_outcome;
    for (const key of ['review_complete', 'review_status', 'priority_counts', 'coverage_summary', 'dependency_summary']) {
      if (!isDeepStrictEqual(outcome[key], expected.review_outcome[key])) invalid();
    }
    const details = mergeSummary(outcome);
    if (!isDeepStrictEqual(details, mergeSummary(expected.review_outcome))) invalid();
    return details.length ? details : ['此報告沒有進階審查摘要。'];
  }
  const validSummary = (value: Row) => value.schema === 'ReleaseReviewStatusSummary/v1' && row(value.publication) &&
    value.publication.complete === true && value.publication.report_path === expected.report_path;
  if (!validSummary(first) || !row(first.publication)) invalid();
  const features = capabilities.features;
  let pages = 1, bytes = 0;
  async function stream(kind: 'outcome' | 'network_log', initial: Row): Promise<unknown> {
    const network = kind === 'network_log';
    if (!(network ? features?.published_network_log_paging : features?.published_outcome_paging)) invalid();
    let page = initial, token: string | undefined, offset = 0;
    const parts: string[] = [];
    while (true) {
      if (!network || page !== initial) {
        const part = page[kind + '_json_chunk'];
        if (typeof part !== 'string' || !part.length) invalid();
        bytes += Buffer.byteLength(part);
        if (bytes > 16 * 1024 * 1024) invalid();
        parts.push(part);
        offset += Array.from(part).length;
      }
      const cursor = page['next_' + kind + '_cursor'];
      if (cursor === null && parts.length) break;
      if (typeof cursor !== 'string' || !/^[a-f0-9]{64}\.(0|[1-9]\d{0,15})$/.test(cursor) ||
          cursor.slice(65) !== String(offset) || token && token !== cursor.slice(0, 64) || ++pages > 1024) invalid();
      token = cursor.slice(0, 64);
      const next = await inspect([network ? '--network-log-cursor' : '--outcome-cursor', cursor]);
      if (!row(next) || next.request_id !== requestId || next.state !== 'published' || next[kind + '_paged'] !== true ||
        (network ? next.schema !== 'ReleaseReviewNetworkLogPage/v1' || next.publication_complete !== true : !validSummary(next))) invalid();
      page = next;
    }
    return JSON.parse(parts.join(''));
  }
  const outcome = first.outcome_paged === true ? await stream('outcome', first) : first.publication.review_outcome;
  const log = first.network_log_paged === true ? await stream('network_log', first) : first.network_log;
  if (!row(outcome) || outcome.schema !== 'ReleaseReviewOutcome/v1' || !isDeepStrictEqual(outcome, expected.review_outcome) ||
      !isDeepStrictEqual(log, expected.network_log) || log != null && !row(log)) invalid();
  const lines = [`上版評估　${label(outcome.release_assessment)}，環境 ${label(outcome.environment_status)}`];
  if (row(outcome.remaining)) {
    const pending = Object.entries(outcome.remaining).filter(([, items]) => Array.isArray(items));
    const labels: Record<string, string> = { changes: '變更', parents: '父提交', repositories: 'Repo',
      dependencies: '依賴', rollout: '部署', candidates: '候選項目' };
    if (pending.length) lines.push('待處理　' + pending.map(([key, items]) => `${labels[key] ?? key} ${(items as unknown[]).length}`).join(' · '));
  }
  if (Array.isArray(outcome.risk_index)) lines.push(`風險索引 ${outcome.risk_index.length} 項`);
  lines.push(`已核對 ${pages} 頁，${!log ? '無網路紀錄' : log.private_ref_cleanup_pending || log.repository_private_ref_cleanup_pending
    ? '網路紀錄顯示有待清理的私有參照' : '已核對網路紀錄'}。`);
  return lines;
}
