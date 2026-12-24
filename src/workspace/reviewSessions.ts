import { execFile } from 'node:child_process';
import { createHash, randomUUID } from 'node:crypto';
import { lstat, mkdir, readdir, readFile, realpath } from 'node:fs/promises';
import path from 'node:path';
import { isDeepStrictEqual, promisify } from 'node:util';
import { atomicNetworkJson, networkRuntimeRoot } from '../api/localNetworkLease';
import type { PythonRuntime } from './pythonRuntime';
import { reviewSessionActions } from './reviewSessionPolicy';
import { isReviewerTool, type SecurityScope, type ReviewerToolId, type ReviewOutcomeSummary, type ReviewSessionSummary, type ReviewBudgetSummary,
  type ReviewProgressSummary, type ReleaseReviewProgress, type ReleasePublicationDiagnostic,
  type WorkflowKitRunnerBinding } from './reviewSessionProtocol';
import { workflowKitPythonCommand } from './workflowKitRunner';
import type { VerifiedWorkflowKitManifest } from './workflowKitIntegration';
import type { ReviewLaunchRequest } from './reviewLaunchProtocol';

const exec = promisify(execFile);
const REQUEST_ID = /^[a-f0-9]{32}$/;
const STATES = new Set(['running', 'ready', 'reviewing', 'validating', 'published', 'failed', 'cancelled']);
const canonical = (value: string): string => process.platform === 'win32' ? value.toLowerCase() : value;
const samePath = (first: string, second: string): boolean => canonical(path.resolve(first)) === canonical(path.resolve(second));

/** Case-only aliases must resolve to the same object on case-sensitive Windows directories. */
export async function sameReviewPath(first: unknown, second: unknown): Promise<boolean> {
  if (typeof first !== 'string' || typeof second !== 'string' || !path.isAbsolute(first) || !path.isAbsolute(second)) return false;
  const one = path.resolve(first), two = path.resolve(second);
  if (one === two) return true;
  if (process.platform !== 'win32' || one.toLowerCase() !== two.toLowerCase()) return false;
  try { return (await realpath(one)) === (await realpath(two)); }
  catch { return false; }
}

const DEFINITIONS = {
  'security-reviewer': { marker: '.security-reviewer-runtime.json', runtimeSchema: 'SecurityReviewRuntime/v1', jobSchema: 'SecurityReviewSession/v1' },
  'merge-reviewer': { marker: '.merge-reviewer-runtime.json', runtimeSchema: 'MergeReviewRuntime/v1', jobSchema: 'MergeReviewSession/v1' },
  'release-reviewer': { marker: '.release-reviewer-runtime.json', runtimeSchema: 'ReleaseReviewRuntime/v1', jobSchema: 'ReleaseReviewSession/v1' },
} as const;

export function reviewSessionScript(skillsDirectory: string, tool: ReviewerToolId): string {
  if (!isReviewerTool(tool)) throw new Error('無效的審查工具。');
  return path.join(skillsDirectory, tool, 'scripts', 'review_session.py');
}

interface ReviewJob {
  schema: 'MergeReviewSession/v1' | 'ReleaseReviewSession/v1' | 'SecurityReviewSession/v1';
  request_id: string;
  runtime_root: string;
  state: string;
  phase: string;
  updated_at: string;
  inputs: { workspace: string; workspace_file?: string | null; project: string; base: string; head: string;
    security?: SecurityScope; no_fetch?: boolean; refresh?: boolean; compare_with?: string; previous_request_id?: string; no_fsmonitor?: boolean;
    workspace_context?: ReviewLaunchRequest['workspace_context'] | null };
  input_digest?: string;
  context_dir?: string;
  selected_repo?: string;
  evidence_receipt?: { schema?: string; manifest_sha256?: string };
  report_path?: string;
  report_sha256?: string;
  report_static_sha256?: string;
  error?: string;
  errors?: unknown;
  git_coordination?: { phase?: string; code?: string; lock_path?: string; native_code?: number };
  network_activity?: { fetch_attempt_count?: number };
  network_log?: { private_ref_cleanup_pending?: boolean };
  pack_cache_hits?: number;
  fixed_identity?: { base_sha?: string | null; head_sha?: string; capture_completed_at?: string };
  sync_activity?: Array<{ mode?: string; synced_at?: number }>;
  cleanup_pending?: boolean;
  review_outcome?: unknown;
  report_receipt?: { policy?: string; sha256?: string; fixed_byte_counts?: unknown; static_body_sha256?: string; review_outcome?: unknown };
  finished_at_epoch?: number;
  budget?: unknown;
  progress?: unknown;
  remaining_counts?: unknown;
  last_check_at?: unknown;
  recoverable?: boolean;
  terminal?: boolean;
  next_action?: string;
  context_retained?: boolean;
}

function inspectionSummary(job: ReviewJob): Pick<ReviewSessionSummary, 'progress' | 'remaining' | 'recovery' | 'lastCheckAt' | 'retainedContext'> {
  const progress = job.progress as Record<string, unknown> | undefined;
  const count = (value: unknown): value is number => typeof value === 'number' && Number.isSafeInteger(value) && value >= 0;
  const validationSource = progress?.validation;
  const validation: ReviewProgressSummary['validation'] = validationSource && typeof validationSource === 'object' && !Array.isArray(validationSource)
    ? Object.fromEntries(['repositories', 'contracts', 'searches'].flatMap(key => {
      const value = (validationSource as Record<string, unknown>)[key];
      if (!value || typeof value !== 'object' || Array.isArray(value)) return [];
      const pair = value as Record<string, unknown>;
      if (!count(pair.completed) || !count(pair.total) || pair.completed > pair.total) return [];
      return [[key, { completed: pair.completed, total: pair.total }]];
    })) as ReviewProgressSummary['validation']
    : undefined;
  const current = progress && count(progress.completed) && count(progress.total) && progress.completed <= progress.total ? {
    completed: progress.completed, total: progress.total,
    ...(typeof progress.operation_id === 'string' && progress.completed < progress.total ? { operationId: progress.operation_id } : {}),
    ...(typeof progress.at === 'string' ? { updatedAt: progress.at } : {}),
    ...(typeof progress.stage === 'string' ? { stage: progress.stage } : {}),
    ...(typeof progress.activity === 'string' ? { activity: progress.activity } : {}),
    ...(validation && Object.keys(validation).length ? { validation } : {})
  } : undefined;
  const raw = job.remaining_counts as Record<string, unknown> | undefined;
  const remaining = raw && typeof raw === 'object' && !Array.isArray(raw) ? Object.fromEntries(
    ['changes', 'boundaries', 'parents', 'impacts', 'repositories'].filter(key => count(raw[key])).map(key => [key, raw[key] as number])) : undefined;
  return { progress: current, remaining, lastCheckAt: typeof job.last_check_at === 'string' ? job.last_check_at : undefined,
    retainedContext: job.context_retained === true,
    recovery: { terminal: ['failed', 'cancelled'].includes(job.state) || job.terminal === true,
      recoverable: job.recoverable === true, ...(typeof job.next_action === 'string' ? { nextAction: job.next_action } : {}) } };
}

/** Local display projection only; the native helper enforces the actual checkpoints. */
function budgetSummary(job: ReviewJob, outcome: ReviewOutcomeSummary | undefined): ReviewBudgetSummary | undefined {
  const value = job.budget as Record<string, unknown> | undefined;
  if (!value || value.schema !== 'ReviewBudget/v1' || !['balanced', 'unlimited'].includes(String(value.profile)) ||
    typeof value.started_at_epoch !== 'number' || !Number.isFinite(value.started_at_epoch) ||
    typeof value.repo_count !== 'number' || !Number.isInteger(value.repo_count) || value.repo_count < 1 ||
    value.base_seconds !== (value.repo_count === 1 ? 180 : 360) || typeof value.id !== 'string') return undefined;
  const extension = value.extension as Record<string, unknown> | undefined;
  if (extension && (extension.budget_id !== value.id || extension.additional_seconds !== Number(value.base_seconds) / 2 ||
    typeof extension.update_id !== 'string')) return undefined;
  const terminal = ['published', 'failed', 'cancelled'].includes(job.state);
  const ended = terminal && typeof job.finished_at_epoch === 'number' && Number.isFinite(job.finished_at_epoch)
    ? job.finished_at_epoch : Date.now() / 1000;
  const elapsed = ended - value.started_at_epoch;
  const balanced = value.profile === 'balanced';
  const limit = balanced ? Number(value.base_seconds) + (extension ? Number(extension.additional_seconds) : 0) : undefined;
  // An extension-only update can retain the prior step's wrap-up phase.
  // Project the granted window here; native checkpoints enforce the actual limit.
  let phase: ReviewBudgetSummary['phase'] = elapsed < 0 || (job.phase === 'wrap-up' && !extension) || limit !== undefined && elapsed >= limit
    ? 'wrap-up' : extension ? 'extended-investigation' : 'within-budget';
  if (job.state === 'published') phase = outcome?.reviewComplete === true ? 'complete'
    : outcome?.reviewComplete === false ? 'incomplete' : 'unknown';
  else if (terminal) phase = 'stopped';
  return { profile: value.profile as ReviewBudgetSummary['profile'], elapsedSeconds: Math.max(0, elapsed),
    ...(balanced ? { baseSeconds: Number(value.base_seconds), limitSeconds: limit,
      remainingSeconds: Math.max(0, limit! - Math.max(0, elapsed)) } : {}), extensionUsed: !!extension, phase };
}

function reviewOutcome(job: ReviewJob, tool: ReviewerToolId, verifiedPublication = true): ReviewOutcomeSummary | undefined {
  if (job.state !== 'published') return undefined;
  const releaseCounts = tool === 'release-reviewer'
    ? { blockerCount: null, gapCount: null, pendingConfirmationCount: null } : undefined;
  const receiptOutcome = job.report_receipt?.review_outcome;
  const outcome = (job.review_outcome ?? receiptOutcome) as Record<string, unknown> | undefined;
  const schema = tool === 'security-reviewer' ? 'SecurityReviewOutcome/v1' : tool === 'merge-reviewer' ? 'MergeReviewOutcome/v1' : 'ReleaseReviewOutcome/v1';
  if (verifiedPublication && outcome && outcome.schema === schema && outcome.outcome_available === true && typeof outcome.review_complete === 'boolean' &&
      typeof outcome.review_status === 'string' && outcome.review_status.trim() &&
      Array.isArray(outcome.gaps) && outcome.gaps.every(gap => typeof gap === 'string') &&
      (receiptOutcome === undefined || isDeepStrictEqual(outcome, receiptOutcome))) {
    const count = (value: unknown): number | null => typeof value === 'number' && Number.isSafeInteger(value) && value >= 0 ? value : null;
    const pending = count(outcome.pending_count), confirmation = count(outcome.pending_confirmation_count);
    const pendingCount = pending !== null && confirmation !== null && pending !== confirmation ? null : pending ?? confirmation;
    const levels = outcome.severity_counts as Record<string, number> | undefined;
    const securityCounts = tool === 'security-reviewer' && levels && pendingCount !== null &&
      ['Critical', 'High', 'Medium', 'Low', 'Informational'].every(level => count(levels[level]) !== null)
      ? { levels, pending: pendingCount } : undefined;
    return { ...(securityCounts ? { securityCounts } : {}), reviewComplete: outcome.review_complete, reviewStatus: outcome.review_status.slice(0, 256),
      gaps: [...outcome.gaps.slice(0, 50).map(gap => gap.slice(0, 512)), ...(outcome.gaps.length > 50 ? [`另有 ${outcome.gaps.length - 50} 項，請開啟報告。`] : [])],
      ...(releaseCounts ? { releaseCounts: { blockerCount: count(outcome.blocker_count), gapCount: count(outcome.gap_count),
        pendingConfirmationCount: pendingCount } } : {}) };
  }
  return { reviewComplete: null, reviewStatus: 'unknown',
    gaps: ['發布紀錄未保存有效的審查結果摘要，無法確認初次審查完整性。'], ...(releaseCounts ? { releaseCounts } : {}) };
}

function publicationDiagnostic(job: ReviewJob, tool: ReviewerToolId): ReleasePublicationDiagnostic | undefined {
  if (tool !== 'release-reviewer' || job.state !== 'reviewing' || job.phase !== 'publication-retry' || !Array.isArray(job.errors)) return;
  const value = job.errors.find(item => item && typeof item === 'object' && item.code === 'publication.io') as Record<string, unknown> | undefined;
  if (!value) return;
  const safe = (item: unknown, maximum: number): string | undefined => typeof item === 'string' && item.length > 0
    ? Array.from(item, char => char.charCodeAt(0) < 32 || char.charCodeAt(0) === 127 ? ' ' : char).join('').slice(0, maximum) : undefined;
  return { code: 'publication.io', message: safe(value.message, 2048) ?? '報告輸出失敗。',
    ...(safe(value.stage, 128) ? { stage: safe(value.stage, 128) } : {}),
    ...(safe(value.path, 4096) ? { path: safe(value.path, 4096) } : {}) };
}

/** Project only the selected Release helper's bounded, read-only status response. */
export function parseReleaseReviewProgress(value: unknown, requestId: string): ReleaseReviewProgress {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error('無法讀取這份上版審查的進度。');
  const summary = value as Record<string, unknown>, counts = summary.counts as Record<string, unknown> | undefined;
  const count = (item: unknown): item is number => typeof item === 'number' && Number.isSafeInteger(item) && item >= 0;
  if (summary.schema !== 'ReleaseReviewStatusSummary/v1' || summary.request_id !== requestId ||
      !['ready', 'reviewing', 'validating'].includes(String(summary.state)) ||
      !counts || !count(counts.worklist_completed) || !count(counts.worklist_operations) ||
      counts.worklist_completed > counts.worklist_operations) throw new Error('這份上版審查的進度尚不可用。');
  const raw = summary.draft_remaining;
  const remaining = raw && typeof raw === 'object' && !Array.isArray(raw) ? Object.fromEntries(
    ['changes', 'parents', 'repositories', 'dependencies'].filter(key => count((raw as Record<string, unknown>)[key]))
      .map(key => [key, (raw as Record<string, number>)[key]])) : undefined;
  const progress = summary.review_progress as Record<string, unknown> | undefined;
  return { completed: counts.worklist_completed, total: counts.worklist_operations,
    ...(typeof progress?.pending_update === 'boolean' ? { pendingUpdate: progress.pending_update } : {}),
    ...(count(progress?.read_evidence_count) ? { readEvidence: progress.read_evidence_count } : {}),
    ...(progress && Object.hasOwn(progress, 'unread_cursor') ? { unread: progress.unread_cursor != null } : {}),
    ...(typeof progress?.next_action === 'string' && progress.next_action ? { nextAction: progress.next_action.slice(0, 512) } : {}),
    ...(remaining && Object.keys(remaining).length ? { remaining } : {}) };
}

async function plain(file: string): Promise<void> {
  for (let probe = path.resolve(file);;) {
    try { if ((await lstat(probe)).isSymbolicLink()) throw new Error('審查 runtime 不能使用連結或 Junction。'); }
    catch (error) { if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error; }
    const parent = path.dirname(probe);
    if (parent === probe) return;
    probe = parent;
  }
}
async function plainBytes(file: string, maxBytes = 512 * 1024): Promise<Buffer> {
  await plain(file);
  const info = await lstat(file);
  if (!info.isFile() || info.size > maxBytes) throw new Error('審查紀錄格式或大小無效。');
  const bytes = await readFile(file);
  if (bytes.length > maxBytes) throw new Error('審查紀錄格式或大小無效。');
  return bytes;
}
async function json(file: string, maxBytes = 512 * 1024): Promise<any> { return JSON.parse((await plainBytes(file, maxBytes)).toString('utf8')); }
interface FixedReviewIdentity { baseSha: string; headSha: string; capturedAt?: string; releaseOutcomeConsistent?: boolean; }
const fullSha = (value: unknown): value is string => typeof value === 'string' && /^(?:[a-f0-9]{40}|[a-f0-9]{64})$/.test(value);
const digest = (value: string | Buffer): string => createHash('sha256').update(value).digest('hex');
function fixedPair(value: unknown): FixedReviewIdentity | undefined {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return;
  const identity = value as Record<string, unknown>;
  if (fullSha(identity.base_sha) && fullSha(identity.head_sha)) return { baseSha: identity.base_sha, headSha: identity.head_sha,
    ...(typeof identity.capture_completed_at === 'string' ? { capturedAt: identity.capture_completed_at } : {}) };
}
function samePair(first: FixedReviewIdentity, second: FixedReviewIdentity): boolean { return first.baseSha === second.baseSha && first.headSha === second.headSha; }

// Match the native helpers' UTF-8, compact, key-sorted JSON for publication indexes.
function canonicalIndex(value: unknown): string {
  if (Array.isArray(value)) return '[' + value.map(canonicalIndex).join(',') + ']';
  if (value && typeof value === 'object') return '{' + Object.entries(value)
    .sort(([a], [b]) => Buffer.compare(Buffer.from(a), Buffer.from(b)))
    .map(([key, item]) => JSON.stringify(key) + ':' + canonicalIndex(item)).join(',') + '}';
  return JSON.stringify(value);
}

function validMergeReceipt(job: ReviewJob, raw: Buffer, staticBody: string, start: string, end: string) {
  const receipt = job.report_receipt!;
  const outcome = receipt.review_outcome as Record<string, unknown> | undefined;
  if (job.review_outcome && outcome && !isDeepStrictEqual(job.review_outcome, outcome)) return false;
  if (receipt.policy === 'merge-report-static-body/v1') return digest(staticBody) === receipt.static_body_sha256;
  if (receipt.policy !== 'merge-report-static-body/v2' || !outcome || outcome.schema !== 'MergeReviewOutcome/v1' ||
      outcome.outcome_available !== true || typeof outcome.review_complete !== 'boolean' || !Array.isArray(outcome.gaps) ||
      typeof outcome.review_status !== 'string' || !outcome.remaining || typeof outcome.remaining !== 'object' ||
      typeof outcome.pending_confirmation_count !== 'number' || !Number.isSafeInteger(outcome.pending_confirmation_count) ||
      outcome.pending_confirmation_count < 0) return false;
  if (('comparison_index' in outcome || 'comparison_sha256' in outcome) &&
      (!outcome.comparison_index || typeof outcome.comparison_index !== 'object' || Array.isArray(outcome.comparison_index) ||
        digest(canonicalIndex(outcome.comparison_index)) !== outcome.comparison_sha256)) return false;
  const counts = receipt.fixed_byte_counts;
  if (outcome.pending_confirmation_count === 0) return counts == null && digest(raw) === receipt.static_body_sha256;
  if (!Array.isArray(counts) || counts.length !== 2 || !counts.every(n => Number.isSafeInteger(n) && n > 0) ||
      counts[0] + counts[1] > raw.length + 1) return false;
  const left = raw.subarray(0, counts[0]), right = raw.subarray(-counts[1]);
  const opening = Buffer.from('\n' + start + '\n'), closing = Buffer.from('\n' + end + '\n');
  return left.subarray(-opening.length).equals(opening) && right.subarray(0, closing.length).equals(closing) &&
    digest(Buffer.concat([left, Buffer.from('<editable-human-confirmations>'), right])) === receipt.static_body_sha256;
}

/** Only the fixed body may supply legacy identity; editable human prose never does. */
async function mergeReportIdentity(job: ReviewJob): Promise<{ identity?: FixedReviewIdentity; hasFixedTable: boolean } | undefined> {
  if (job.state !== 'published' || !job.report_path) return;
  await plain(job.report_path);
  const info = await lstat(job.report_path), actual = await realpath(job.report_path);
  if (!info.isFile() || info.isSymbolicLink() || info.size > 8 * 1024 * 1024 ||
      !await sameReviewPath(path.dirname(actual), await realpath(path.join(job.inputs.project, 'review-reports')))) return;
  const bytes = await plainBytes(actual, 8 * 1024 * 1024), body = bytes.toString('utf8'); if (!Buffer.from(body, 'utf8').equals(bytes)) return;
  const start = '<!-- merge-confirmations:start -->', end = '<!-- merge-confirmations:end -->';
  const first = body.indexOf(start), last = body.indexOf(end);
  let staticBody = body, fixedBody = body;
  if (first >= 0 || last >= 0) {
    if (first < 0 || last <= first || body.indexOf(start, first + 1) >= 0 || body.indexOf(end, last + 1) >= 0 ||
        first > 0 && body[first - 1] !== '\n' || body[last - 1] !== '\n') return;
    staticBody = body.slice(0, first + start.length) + '\n<editable-human-confirmations>\n' + body.slice(last);
    fixedBody = body.slice(0, first) + body.slice(last + end.length);
  }
  if (job.report_receipt != null) {
    if (!validMergeReceipt(job, bytes, staticBody, start, end)) return;
  } else if (digest(bytes) !== job.report_sha256) return;
  const lines = fixedBody.split(/\r?\n/), headings = lines.flatMap((line, index) => line === '### 固定版本' ? [index] : []);
  if (headings.length === 0) return { hasFixedTable: false };
  if (headings.length !== 1) return;
  const marked = (value: string): string | undefined => { const fence = /^`+/.exec(value)?.[0];
    if (!fence || !value.endsWith(fence) || value.length < fence.length * 2) return;
    const content = value.slice(fence.length, -fence.length); return content.startsWith(' ') && content.endsWith(' ') ? content.slice(1, -1) : content; };
  const locations = lines.filter(line => line.startsWith('- 本機路徑：')).map(line => marked(line.slice('- 本機路徑：'.length)));
  if (locations.length !== 1 || !locations[0] || !await sameReviewPath(locations[0], job.inputs.project)) return;
  let index = headings[0] + 1; while (lines[index] === '') index++;
  if (lines[index++] !== '| Repo | 角色 | 來源 | 完整 SHA |' || lines[index++] !== '| --- | --- | --- | --- |') return;
  const selectedName = path.basename(job.inputs.project).replace(/\|/g, '\\|'), sources: Record<string, string> = {};
  for (; lines[index]?.startsWith('|'); index++) {
    const cells = lines[index].split(/(?<!\\)\|/).slice(1, -1).map(cell => cell.trim()); if (cells.length !== 4) return;
    if (cells[1] !== 'seed') continue;
    if (cells[0] !== selectedName) return; // A second selected Repo cannot be mixed into this pair.
    if (!['base', 'head'].includes(cells[2])) continue;
    const reference = marked(cells[3]); if (!fullSha(reference) || Object.hasOwn(sources, cells[2])) return;
    sources[cells[2]] = reference;
  }
  const identity = fixedPair({ base_sha: sources.base, head_sha: sources.head });
  return identity ? { identity, hasFixedTable: true } : undefined;
}

/** Merge v1 keeps refs in its captured manifest, then removes that context on finish. */
export async function readReviewFixedIdentity(job: ReviewJob, root: string, tool: ReviewerToolId): Promise<FixedReviewIdentity | undefined> {
  if (tool === 'security-reviewer') {
    const fixed = job.fixed_identity;
    if (!fixed || !fullSha(fixed.head_sha) || !job.inputs.security ||
        (job.inputs.security.mode === 'snapshot' && fixed.base_sha !== null) ||
        (job.inputs.security.mode === 'diff' && !fullSha(fixed.base_sha)) ||
        (fixed.base_sha !== null && !fullSha(fixed.base_sha))) return;
    return { baseSha: fixed.base_sha ?? '', headSha: fixed.head_sha, capturedAt: fixed.capture_completed_at };
  }
  const provided = Object.hasOwn(job, 'fixed_identity'), fixed = fixedPair(job.fixed_identity);
  if (provided && !fixed) return; // Invalid metadata must not silently fall back to another source.
  if (tool !== 'merge-reviewer') return fixed;
  try {
    const report = job.state === 'published' ? await mergeReportIdentity(job) : undefined;
    if (job.state === 'published' && !report) return;
    // Existing native fixed metadata remains usable with older, receipt-valid
    // renderers. A present version table must agree; it cannot be ignored.
    if (provided) return !report?.hasFixedTable || report.identity && samePair(fixed!, report.identity) ? fixed : undefined;
    if (job.state === 'published' && !report?.identity) return;
    const context = path.join(root, 'sessions', job.request_id);
    if (!job.context_dir || !await sameReviewPath(job.context_dir, context)) return;
    await plain(context);
    let contextExists = true;
    try { if (!(await lstat(context)).isDirectory()) return; }
    catch (error) { if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error; contextExists = false; }
    if (!contextExists) return report?.identity; // Only a verified published report survives normal native cleanup.
    const owner = await json(path.join(context, '.merge-reviewer-owned.json'));
    if (owner.schema !== 'merge-reviewer-session/v2' || !await sameReviewPath(owner.directory, context) || !await sameReviewPath(owner.runtime, root) ||
        owner.request_id !== job.request_id || !/^[a-f0-9]{32}$/.test(owner.token ?? '')) return;
    const manifestBytes = await plainBytes(path.join(context, 'manifest.json'), 64 * 1024 * 1024), manifest = JSON.parse(manifestBytes.toString('utf8'));
    if (job.evidence_receipt?.schema !== 'MergeReviewEvidenceReceipt/v1' || digest(manifestBytes) !== job.evidence_receipt.manifest_sha256 ||
        manifest.schema !== 'merge-reviewer-workspace-context/v3' || manifest.request_id !== job.request_id || !await sameReviewPath(manifest.runtime_root, root) ||
        !await sameReviewPath(manifest.context_dir, context) || !await sameReviewPath(manifest.workspace, job.inputs.workspace) || !Array.isArray(manifest.repositories) ||
        typeof manifest.selected_repo !== 'string' || job.selected_repo !== undefined && manifest.selected_repo !== job.selected_repo) return;
    const selected = manifest.repositories.filter((repo: any) => repo.id === manifest.selected_repo);
    if (selected.length !== 1 || selected[0].role !== 'seed' || selected[0].state !== 'captured' || !await sameReviewPath(selected[0].path, job.inputs.project)) return;
    const repo = selected[0], identity = fixedPair(repo.native);
    if (!identity || repo.native.base_input !== job.inputs.base || repo.native.head_input !== job.inputs.head ||
        repo.sources?.base?.ref !== identity.baseSha || repo.sources?.head?.ref !== identity.headSha || report?.identity && !samePair(identity, report.identity)) return;
    return { ...identity, ...(typeof manifest.capture_completed_at === 'string' ? { capturedAt: manifest.capture_completed_at } : {}) };
  } catch { return; } // Missing or conflicting evidence is unknown, never an authorization to bypass the MR SHA gate.
}

/** Compare independent published metadata when present; old reports can lack the marker. */
function releaseOutcomeConsistent(body: string, job: ReviewJob, fixed: FixedReviewIdentity): boolean | undefined {
  const prefix = '<!-- release-review-report:';
  const first = body.indexOf(prefix);
  if (first < 0) return !(job.review_outcome && typeof job.review_outcome === 'object' && 'risk_index' in job.review_outcome);
  if (body.indexOf(prefix, first + prefix.length) >= 0) return;
  const marker = /^<!-- release-review-report:([A-Za-z0-9+/]+={0,2}) -->/.exec(body.slice(first));
  if (!marker) return;
  try {
    const bytes = Buffer.from(marker[1], 'base64');
    if (bytes.toString('base64') !== marker[1]) return;
    const text = bytes.toString('utf8');
    if (!Buffer.from(text, 'utf8').equals(bytes)) return;
    const metadata = JSON.parse(text) as Record<string, unknown>;
    const count = (value: unknown): value is number => typeof value === 'number' && Number.isSafeInteger(value) && value >= 0;
    if (!metadata || Array.isArray(metadata) || metadata.schema !== 'ReleaseReviewReport/v3' ||
        typeof metadata.review_complete !== 'boolean' || !count(metadata.blocker_count) || !count(metadata.gap_count) ||
        !count(metadata.pending_count)) return;
    const reported = fixedPair(metadata);
    if (!reported || !samePair(reported, fixed)) return;
    const outcome = (job.review_outcome ?? job.report_receipt?.review_outcome) as Record<string, unknown> | undefined;
    if (!outcome || typeof outcome !== 'object' || Array.isArray(outcome)) return !('risk_index_sha256' in metadata);
    if (('risk_index_sha256' in metadata || 'risk_index' in outcome) &&
        (!Array.isArray(outcome.risk_index) || metadata.risk_index_sha256 !== digest(canonicalIndex(outcome.risk_index)) ||
          metadata.review_complete !== outcome.review_complete)) return false;
    if (Object.hasOwn(outcome, 'review_complete') && metadata.review_complete !== outcome.review_complete) return false;
    for (const [source, target] of [['blocker_count', 'blocker_count'], ['gap_count', 'gap_count'],
      ['pending_count', 'pending_count'], ['pending_confirmation_count', 'pending_count']]) {
      if (Object.hasOwn(outcome, source) && (!count(outcome[source]) || outcome[source] !== metadata[target])) return false;
    }
    if (Object.hasOwn(outcome, 'release_assessment') && outcome.release_assessment !== metadata.release_assessment) return false;
    return true;
  } catch { return; }
}

/** Verify the native report receipt before acting on a published request. */
export async function readVerifiedReviewPublication(job: ReviewJob, runtime: string, tool: ReviewerToolId): Promise<FixedReviewIdentity | undefined> {
  if (job.state !== 'published' || !job.report_path) return;
  if (tool === 'security-reviewer') {
    const fixed = await readReviewFixedIdentity(job, runtime, tool);
    const receipt = job.report_receipt;
    if (!fixed || receipt?.policy !== 'security-report/v1' || !job.report_sha256 ||
        receipt.sha256 !== job.report_sha256 || !isDeepStrictEqual(receipt.review_outcome, job.review_outcome) ||
        !await sameReviewPath(path.dirname(job.report_path), path.join(job.inputs.project, 'review-reports')) ||
        !/^security-review-[\w-]+\.md$/.test(path.basename(job.report_path))) return;
    await plain(job.report_path);
    const bytes = await plainBytes(job.report_path, 8 * 1024 * 1024);
    if (digest(bytes) !== job.report_sha256) return;
    const marker = /^<!-- security-review-report:([A-Za-z0-9+/]+={0,2}) -->$/m.exec(bytes.toString('utf8'));
    if (!marker) return;
    try {
      const meta = JSON.parse(Buffer.from(marker[1], 'base64').toString('utf8'));
      if (meta.schema !== 'SecurityReviewReport/v1' || meta.request_id !== job.request_id ||
          meta.input_digest !== job.input_digest || !isDeepStrictEqual(meta.fixed_identity, job.fixed_identity) ||
          !isDeepStrictEqual(meta.review_outcome, job.review_outcome)) return;
      return fixed;
    } catch { return; }
  }
  if (tool === 'release-reviewer') {
    const report = await realpath(job.report_path);
    const reports = path.join(job.inputs.project, 'review-reports');
    await plain(job.report_path);
    if (!await sameReviewPath(path.dirname(report), await realpath(reports))) return;
    const bytes = await plainBytes(report, 8 * 1024 * 1024), utf8 = bytes.toString('utf8');
    if (!Buffer.from(utf8, 'utf8').equals(bytes)) return;
    const body = utf8;
    const start = '<!-- release-checklist:start -->', end = '<!-- release-checklist:end -->';
    const first = body.indexOf(start), last = body.indexOf(end);
    if (first < 0 || last <= first || body.indexOf(start, first + 1) >= 0 || body.indexOf(end, last + 1) >= 0) return;
    const immutable = body.slice(0, first) + body.slice(last + end.length);
    if (digest(immutable) !== job.report_static_sha256 && digest(immutable.replace(/\r\n/g, '\n')) !== job.report_static_sha256) return;
    const fixed = await readReviewFixedIdentity(job, runtime, tool);
    if (!fixed) return;
    const consistent = releaseOutcomeConsistent(body.slice(0, first) + body.slice(last + end.length), job, fixed);
    return consistent === undefined ? undefined : { ...fixed, releaseOutcomeConsistent: consistent };
  }
  return readReviewFixedIdentity(job, runtime, tool);
}
async function ownedRuntime(root: string, tool: ReviewerToolId = 'merge-reviewer'): Promise<boolean> {
  if (!isReviewerTool(tool)) throw new Error('無效的審查工具。');
  try {
    await plain(root);
    const definition = DEFINITIONS[tool];
    const marker = await json(path.join(root, definition.marker));
    if (marker.schema !== definition.runtimeSchema || typeof marker.directory !== 'string' ||
        !await sameReviewPath(marker.directory, await realpath(root))) throw new Error('審查 runtime 所有權無效。');
    return true;
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return false;
    throw error;
  }
}
export async function readReviewJob(root: string, id: string, workspace: string, repositories: readonly string[],
  tool: ReviewerToolId = 'merge-reviewer'): Promise<ReviewJob> {
  if (!REQUEST_ID.test(id) || !await ownedRuntime(root, tool)) throw new Error('找不到這份本機審查。');
  const job = await json(path.join(root, 'jobs', id + '.json'), 16 * 1024 * 1024) as ReviewJob;
  if (job.schema !== DEFINITIONS[tool].jobSchema || job.request_id !== id || !await sameReviewPath(job.runtime_root, root) ||
      !STATES.has(job.state) || !job.inputs || !await sameReviewPath(job.inputs.workspace, workspace) ||
      !(await Promise.all(repositories.map(repo => sameReviewPath(repo, job.inputs.project)))).some(Boolean) ||
      typeof job.updated_at !== 'string' || typeof job.phase !== 'string' ||
      typeof job.inputs.base !== 'string' || typeof job.inputs.head !== 'string' ||
      job.inputs.no_fetch !== undefined && typeof job.inputs.no_fetch !== 'boolean' ||
      job.inputs.refresh !== undefined && typeof job.inputs.refresh !== 'boolean') throw new Error('審查紀錄不屬於目前工作區。');
  if (job.report_path && (typeof job.report_path !== 'string' ||
      !await sameReviewPath(path.dirname(job.report_path), path.join(job.inputs.project, 'review-reports')))) throw new Error('審查報告路徑無效。');
  return job;
}

/** Check the saved network mode against the native input receipt and retained context. */
export async function assertMergeNetworkMode(root: string, job: ReviewJob, launch?: ReviewLaunchRequest, cleanupOnly = false): Promise<void> {
  const invalid = () => new Error('原審查的資料來源模式紀錄不一致；請保留證據並使用原 helper 檢查。');
  let proven = !!launch;
  let inputDiffers = false, contextProven = false;
  const stable = (value: unknown): string => {
    if (value === null || typeof value === 'string' || typeof value === 'boolean') return JSON.stringify(value);
    if (typeof value === 'number' && Number.isSafeInteger(value)) return JSON.stringify(value);
    if (Array.isArray(value)) return '[' + value.map(stable).join(',') + ']';
    if (value && typeof value === 'object') return '{' + Object.entries(value).sort(([a], [b]) => a < b ? -1 : a > b ? 1 : 0)
      .map(([key, item]) => JSON.stringify(key) + ':' + stable(item)).join(',') + '}';
    throw invalid();
  };
  if (job.input_digest !== undefined) {
    const inputs = Object.entries(job.inputs);
    if (!/^[a-f0-9]{64}$/.test(job.input_digest) || inputs.some(([, value]) =>
      value !== null && typeof value !== 'string' && typeof value !== 'boolean')) throw invalid();
    const ordered = Object.fromEntries(inputs.sort(([first], [second]) => first < second ? -1 : first > second ? 1 : 0));
    inputDiffers = digest(JSON.stringify(ordered)) !== job.input_digest;
    // The launch stores the original project spelling while the native job
    // stores its resolved path after fingerprinting (notably on Windows).
    if (inputDiffers && launch) {
      const original = Object.fromEntries(Object.entries({ ...job.inputs, project: launch.project })
        .sort(([first], [second]) => first < second ? -1 : first > second ? 1 : 0));
      inputDiffers = digest(JSON.stringify(original)) !== job.input_digest;
    }
    if (!inputDiffers) proven = true;
  }
  const context = path.join(root, 'sessions', job.request_id);
  await plain(context);
  let exists = false;
  try { const info = await lstat(context); if (!info.isDirectory()) throw invalid(); exists = true; }
  catch (error) { if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error; }
  if (exists) {
    if (job.context_dir && !await sameReviewPath(job.context_dir, context)) throw invalid();
    try {
      const owner = await json(path.join(context, '.merge-reviewer-owned.json'));
      if (owner.schema !== 'merge-reviewer-session/v2' || typeof owner.directory !== 'string' ||
          typeof owner.runtime !== 'string' || !await sameReviewPath(owner.directory, context) || !await sameReviewPath(owner.runtime, root) ||
          owner.request_id !== job.request_id || !/^[a-f0-9]{32}$/.test(owner.token ?? '')) throw invalid();
      const manifest = await json(path.join(context, 'manifest.json'), 64 * 1024 * 1024);
      if (!manifest || manifest.schema !== 'merge-reviewer-workspace-context/v3' || manifest.request_id !== job.request_id) throw invalid();
      if (manifest.dependency_no_fetch !== undefined) {
        if (typeof manifest.dependency_no_fetch !== 'boolean' || manifest.dependency_no_fetch !== job.inputs.no_fetch) throw invalid();
        const fields = { review_policy: manifest.review_policy, dependency_candidates: manifest.dependency_candidates,
          dependency_no_fetch: manifest.dependency_no_fetch };
        if (typeof owner.review_inputs_sha256 !== 'string' || digest(stable(fields)) !== owner.review_inputs_sha256 ||
            typeof manifest.workspace !== 'string' || !await sameReviewPath(manifest.workspace, job.inputs.workspace) ||
            typeof manifest.runtime_root !== 'string' || !await sameReviewPath(manifest.runtime_root, root) ||
            typeof manifest.context_dir !== 'string' || !await sameReviewPath(manifest.context_dir, context) || !Array.isArray(manifest.repositories)) throw invalid();
        const selected = manifest.repositories.filter((repo: any) => repo.id === manifest.selected_repo);
        if (selected.length !== 1 || selected[0].role !== 'seed' || selected[0].state !== 'captured' ||
            typeof selected[0].path !== 'string' || !await sameReviewPath(selected[0].path, job.inputs.project) ||
            selected[0].native?.base_input !== job.inputs.base || selected[0].native?.head_input !== job.inputs.head) throw invalid();
        proven = true;
        contextProven = true;
      }
    } catch (error) {
      // A published cleanup can have already removed its manifest; native finish
      // independently checks the retained evidence or exact original helper.
      if (!cleanupOnly || (error as NodeJS.ErrnoException).code !== 'ENOENT') throw error;
    }
  }
  // Native start fingerprints the originally supplied project, then replaces it
  // with the resolved path. A verified context can prove that normalization.
  if (inputDiffers && !contextProven && !cleanupOnly) throw invalid();
  if (!proven && !cleanupOnly) throw new Error('無法確認原審查的資料來源模式；請使用原 helper 恢復，或從表單建立新的審查。');
}
/** A local-only read: never starts capture, Git, API refresh, or directory creation. */
export async function readReviewSessions(root: string, workspace: string, repositories: readonly string[],
  tool: ReviewerToolId = 'merge-reviewer'): Promise<ReviewSessionSummary[]> {
  if (!await ownedRuntime(root, tool)) return [];
  let files: string[];
  try { files = await readdir(path.join(root, 'jobs')); }
  catch (error) { if ((error as NodeJS.ErrnoException).code === 'ENOENT') return []; throw error; }
  const jobs: Pick<ReviewJob, 'request_id' | 'updated_at'>[] = [];
  for (const name of files.filter(file => REQUEST_ID.test(file.replace(/\.json$/, '')) && file.endsWith('.json')).slice(-1000)) {
    let job: ReviewJob;
    try { job = await readReviewJob(root, name.slice(0, -5), workspace, repositories, tool); }
    catch { continue; } // Another declared workspace may share an explicit runtime.
    jobs.push({ request_id: job.request_id, updated_at: job.updated_at });
  }
  const results: ReviewSessionSummary[] = [];
  for (const listing of jobs.sort((a, b) => b.updated_at.localeCompare(a.updated_at)).slice(0, 100)) {
    const job = await readReviewJob(root, listing.request_id, workspace, repositories, tool).catch(() => undefined);
    if (!job) continue;
    const fixed = job.state === 'published' ? await readVerifiedReviewPublication(job, root, tool).catch(() => undefined)
      : await readReviewFixedIdentity(job, root, tool);
    const verifiedPublication = job.state === 'published' && !!fixed &&
      (tool !== 'release-reviewer' || fixed.releaseOutcomeConsistent === true);
    const outcome = reviewOutcome(job, tool, verifiedPublication);
    const detail = job.git_coordination;
    results.push({ tool, requestId: job.request_id, repository: path.basename(job.inputs.project), repositoryPath: job.inputs.project,
      base: job.inputs.base, head: job.inputs.head, state: job.state, phase: job.phase, updatedAt: job.updated_at,
      ...(tool === 'security-reviewer' ? { security: job.inputs.security } : {}),
      reportPath: tool === 'security-reviewer' && !verifiedPublication ? undefined : job.report_path, error: job.error, fetchCount: job.network_activity?.fetch_attempt_count ?? 0,
      ...(typeof detail?.code === 'string' && typeof detail.lock_path === 'string' ? { gitCoordination: {
        code: detail.code, lockPath: detail.lock_path, phase: typeof detail.phase === 'string' ? detail.phase : undefined,
        nativeCode: Number.isInteger(detail.native_code) ? detail.native_code : undefined
      } } : {}),
      packCacheHits: job.pack_cache_hits ?? 0, cleanupPending: job.cleanup_pending === true,
      ...(job.network_log?.private_ref_cleanup_pending === true ? { privateRefCleanupPending: true } : {}),
      comparisonAvailable: verifiedPublication, reviewOutcome: outcome, publicationDiagnostic: publicationDiagnostic(job, tool),
      budget: budgetSummary(job, outcome),
      ...inspectionSummary(job),
      baseSha: fixed?.baseSha || undefined, headSha: fixed?.headSha, capturedAt: fixed?.capturedAt,
      syncObservations: (job.sync_activity ?? []).slice(-50).filter(row => ['owner', 'joined', 'cached'].includes(row.mode ?? '') &&
        typeof row.synced_at === 'number' && Number.isFinite(row.synced_at)).map(row => ({ mode: row.mode!, at: new Date(row.synced_at! * 1000).toISOString() })) });
  }
  return results;
}
export async function cancelReviewSession(root: string, id: string, workspace: string, repositories: readonly string[],
  python: PythonRuntime, skillsDirectory: string, tool: ReviewerToolId = 'merge-reviewer',
  runner?: WorkflowKitRunnerBinding, options: { installation?: VerifiedWorkflowKitManifest; privateRefCleanupRetry?: boolean } = {}): Promise<void> {
  const job = await readReviewJob(root, id, workspace, repositories, tool);
  if (!reviewSessionActions({ tool, state: job.state, retainedContext: job.context_retained,
    privateRefCleanupPending: job.network_log?.private_ref_cleanup_pending,
    recovery: { terminal: job.terminal === true, recoverable: job.recoverable === true } }, options.privateRefCleanupRetry).cancel) throw new Error('這份審查已結束，沒有可取消的工作。');
  const script = reviewSessionScript(skillsDirectory, tool);
  await plain(script);
  const command = await workflowKitPythonCommand(python, runner, ['-B', script, 'cancel', '--runtime-root', root, '--request-id', id], { installation: options.installation });
  await exec(command.executable, command.args,
    { env: python.env, encoding: 'utf8', windowsHide: true, timeout: 15_000, maxBuffer: 64 * 1024 });
}
/** A known Git write invalidates observations, never restarts an existing review. */
export async function invalidateReviewSync(root: string, commonDirectory: string): Promise<void> {
  const common = path.resolve(commonDirectory);
  const key = createHash('sha256').update(JSON.stringify(common)).digest('hex');
  if (await ownedRuntime(root, 'merge-reviewer') || await ownedRuntime(root, 'release-reviewer')) {
    const directory = path.join(root, 'invalidations');
    await plain(directory); await mkdir(directory, { recursive: true });
    await atomicNetworkJson(path.join(directory, key + '.json'), {
      schema: 'MergeReviewInvalidation/v1', at: new Date().toISOString(), nonce: randomUUID(),
    });
  }
  const caches = new Map([[await sharedReviewCacheRoot(root), 'ReviewerSharedCache/v1'],
    [sharedReviewCacheV2Root(), 'ReviewerSharedCache/v2']]);
  for (const [shared, _schema] of caches) {
    try {
      await plain(shared);
      const marker = await json(path.join(shared, '.review-shared-cache.json'));
      if (!['ReviewerSharedCache/v1', 'ReviewerSharedCache/v2'].includes(marker.schema) || typeof marker.directory !== 'string' || !samePath(marker.directory, await realpath(shared)))
        throw new Error('審查共享快取所有權無效。');
      const directory = path.join(shared, 'invalidations');
      await plain(directory); await mkdir(directory, { recursive: true });
      await atomicNetworkJson(path.join(directory, key + '.json'), {
        schema: 'ReviewerSharedInvalidation/v1', at: new Date().toISOString(), nonce: randomUUID(),
      });
    } catch (error) { if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error; }
  }
}

export function sharedReviewCacheV2Root(): string {
  return path.resolve(process.env.REVIEW_SHARED_CACHE_DIR || path.join(networkRuntimeRoot(), 'reviewer-cache-v2'));
}
export function defaultReviewRuntime(workspace: string, tool: ReviewerToolId): string {
  const identity = createHash('sha256').update(JSON.stringify(path.resolve(workspace))).digest('hex').slice(0, 12);
  return path.join(networkRuntimeRoot(), 'r2', identity + (tool === 'security-reviewer' ? '-s' : tool === 'merge-reviewer' ? '-m' : '-r'));
}

export function reviewRuntimeCandidates(preferred: string, workspace: string, tool: ReviewerToolId): string[] {
  const legacyCaseRoots = process.platform === 'win32' && /^[a-z]:/i.test(workspace)
    ? [workspace[0].toLowerCase() + workspace.slice(1), workspace[0].toUpperCase() + workspace.slice(1)].map(value => defaultReviewRuntime(value, tool)) : [];
  return [...new Set([preferred, ...legacyCaseRoots, path.join(workspace,
    tool === 'security-reviewer' ? '.security-review-runtime' : tool === 'merge-reviewer' ? '.review-runtime' : '.release-review-runtime')].map(root => path.resolve(root)))];
}

/** Old sessions stay at their original root; no migration, capture or network. */
export async function resolveReviewRuntime(preferred: string, id: string, workspace: string,
  repositories: readonly string[], tool: ReviewerToolId): Promise<string> {
  const matches: string[] = [];
  for (const root of reviewRuntimeCandidates(preferred, workspace, tool)) {
    if (!await ownedRuntime(root, tool)) continue;
    try { await readReviewJob(root, id, workspace, repositories, tool); matches.push(root); }
    catch (error) { if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error; }
  }
  if (matches.length !== 1) throw new Error('審查紀錄不存在或有重複身分，請使用原 runtime 確認。');
  return matches[0];
}

export async function sharedReviewCacheRoot(root: string, override = process.env.REVIEW_SHARED_CACHE_DIR): Promise<string> {
  if (override) return path.resolve(override);
  const resolved = path.resolve(root), name = path.basename(resolved);
  if (name === '.review-runtime' || name === '.release-review-runtime') return path.join(path.dirname(resolved), '.review-shared-cache');
  if (name === 'release-reviewer') {
    return path.join(path.dirname(resolved), '.review-shared-cache');
  }
  if (path.basename(path.dirname(resolved)) === 'r2' && /^[a-f0-9]{12}-[mr]$/.test(name)) {
    return path.join(path.dirname(resolved), '.review-shared-cache');
  }
  return path.join(resolved, '.review-shared-cache');
}

/** A host nonce prevents a new Extension Host from reviving an earlier epoch. */
export function reviewerAuthScope(hostNonce: string, baseUrl: string | undefined,
  accountId: string | undefined, userId: number | undefined, connectionEpoch: number): string {
  return createHash('sha256').update(JSON.stringify([hostNonce, baseUrl, accountId, userId, connectionEpoch])).digest('hex');
}

/** Known credential transitions invalidate observations locally, without Git or API reads. */
export async function invalidateReviewAuth(roots: readonly string[]): Promise<number> {
  const candidates = new Map<string, string>();
  candidates.set(sharedReviewCacheV2Root(), 'ReviewerSharedCache/v2');
  for (const root of new Set(roots)) candidates.set(await sharedReviewCacheRoot(root), 'ReviewerSharedCache/v1');
  let updated = 0;
  for (const [shared, _schema] of candidates) {
    try {
      await plain(shared);
      const marker = await json(path.join(shared, '.review-shared-cache.json'));
      if (!['ReviewerSharedCache/v1', 'ReviewerSharedCache/v2'].includes(marker.schema) || typeof marker.directory !== 'string' || !samePath(marker.directory, await realpath(shared)))
        throw new Error('審查共享快取所有權無效。');
      const directory = path.join(shared, 'invalidations');
      await plain(directory); await mkdir(directory, { recursive: true });
      await atomicNetworkJson(path.join(directory, 'auth.json'), {
        schema: 'ReviewerAuthInvalidation/v1', at: new Date().toISOString(), nonce: randomUUID(),
      });
      updated++;
    } catch (error) { if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error; }
  }
  return updated;
}

/** A read that wins admission just before a push must not stay cached after it. */
export async function withReviewSyncInvalidation<T>(roots: readonly string[], commonDirectory: string,
  operation: () => Promise<T>): Promise<T> {
  const invalidate = async (): Promise<void> => {
    for (const root of new Set(roots)) await invalidateReviewSync(root, commonDirectory);
  };
  await invalidate();
  try { return await operation(); }
  finally { await invalidate(); }
}
