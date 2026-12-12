import { createHash } from 'node:crypto';
import { lstat, readdir, readFile, realpath } from 'node:fs/promises';
import path from 'node:path';
import { insideStorage, missingFile, ownedStoragePath } from '../storage/ownedStorage';
import { sameLocalPath } from './workspacePaths';
import type { CommitReviewSessionSummary } from './commitReviewerProtocol';
import { commitInputList } from '../webview/commitGuideData';

const SESSION_ID = /^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/;
const SNAPSHOT_ID = /^[a-f0-9]{64}$/;
const HEAD = /^(?:[a-f0-9]{40}|[a-f0-9]{64})$/;
const MAX_JSON = 32 * 1024 * 1024;
const contains = (root: string, child: string): boolean => sameLocalPath(root, child) || insideStorage(root, child);
const rootId = (root: string): string => createHash('sha256').update(process.platform === 'win32' ? root.toLowerCase() : root).digest('hex');

async function canonicalFolders(folders: readonly string[]): Promise<string[]> {
  const results = await Promise.allSettled(folders.map(folder => realpath(folder)));
  return results.flatMap(result => result.status === 'fulfilled' ? [result.value] : []);
}

/** Choose an actual open folder, not merely the parent of a saved workspace file. */
export async function commitReviewWorkspace(repository: string, folders: readonly string[]): Promise<string> {
  const repo = await realpath(repository);
  const candidates = (await canonicalFolders(folders)).filter(folder => contains(folder, repo)).sort((a, b) => b.length - a.length);
  if (!candidates.length) throw new Error('請將所選 Repo 根目錄加入 VS Code 工作區，再使用 CommitReviewer。');
  return candidates[0];
}

async function roots(repository: string, folders: readonly string[], legacyWorkspace?: string): Promise<{ root: string; inWorkspace: boolean }[]> {
  const open = await canonicalFolders(folders);
  const primary = await commitReviewWorkspace(repository, open);
  const result = [{ root: primary, inWorkspace: true }];
  // An older saved workspace could have stored evidence outside the Repo's
  // folder. Search all open roots, then bind each snapshot to the selected Repo.
  for (const folder of open) {
    if (!result.some(item => sameLocalPath(item.root, folder))) {
      result.push({ root: folder, inWorkspace: true });
    }
  }
  if (legacyWorkspace) {
    const legacy = await realpath(legacyWorkspace).catch(error => { if (missingFile(error)) return undefined; throw error; });
    if (legacy && !result.some(item => sameLocalPath(item.root, legacy))) {
      result.push({ root: legacy, inWorkspace: open.some(folder => contains(folder, legacy)) });
    }
  }
  return result;
}

async function safeJson(root: string, file: string): Promise<unknown> {
  if (!await ownedStoragePath(root, file)) throw new Error('審查證據不完整。');
  const before = await lstat(file);
  if (!before.isFile() || before.isSymbolicLink() || before.size > MAX_JSON) throw new Error('審查證據格式無效。');
  const bytes = await readFile(file);
  const after = await lstat(file);
  if (before.dev !== after.dev || before.ino !== after.ino || before.size !== after.size || before.mtimeMs !== after.mtimeMs || bytes.length !== before.size) {
    throw new Error('審查證據已變更，請重新整理。');
  }
  return JSON.parse(bytes.toString('utf8').replace(/^\uFEFF/, ''));
}

async function readSession(root: string, inWorkspace: boolean, id: string, repository: string): Promise<CommitReviewSessionSummary> {
  if (!SESSION_ID.test(id)) throw new Error('審查紀錄識別碼無效。');
  const directory = path.join(root, '.commit-reviewer-runtime', id);
  if (!await ownedStoragePath(root, directory)) throw new Error('找不到審查紀錄。');
  const snapshot = await safeJson(root, path.join(directory, 'snapshot.json')) as Record<string, unknown>;
  const analysis = await safeJson(root, path.join(directory, 'analysis.json')) as Record<string, unknown>;
  const patch = path.join(directory, 'changes.patch');
  if (!await ownedStoragePath(root, patch) || !(await lstat(patch)).isFile()) throw new Error('審查差異證據不完整。');
  if (!snapshot || !analysis || !['commit-reviewer-facts/v1', 'commit-reviewer-facts/v2'].includes(String(snapshot.schema)) ||
      typeof snapshot.snapshot_id !== 'string' || !SNAPSHOT_ID.test(snapshot.snapshot_id) || analysis.snapshot_id !== snapshot.snapshot_id ||
      typeof snapshot.repo !== 'string' || !sameLocalPath(snapshot.repo, repository) ||
      !['commit', 'mr'].includes(String(snapshot.mode)) || typeof snapshot.captured_at !== 'string' ||
      !Number.isFinite(Date.parse(snapshot.captured_at)) || !(snapshot.branch === null || typeof snapshot.branch === 'string') ||
      !(snapshot.head_sha === null || typeof snapshot.head_sha === 'string' && HEAD.test(snapshot.head_sha))) {
    throw new Error('審查紀錄與所選 Repo 不符或格式無效。');
  }
  const identity = snapshot.identity_evidence as Record<string, unknown> | undefined;
  const aliases = identity && Array.isArray(identity.aliases) && identity.aliases.every(item => typeof item === 'string')
    ? identity.aliases as string[] : null;
  return { rootId: rootId(root), sessionId: id, snapshotId: snapshot.snapshot_id, repository,
    mode: snapshot.mode as 'commit' | 'mr', capturedAt: snapshot.captured_at,
    branch: snapshot.branch as string | null, headSha: snapshot.head_sha as string | null,
    schema: snapshot.schema as CommitReviewSessionSummary['schema'], aliases, inWorkspace };
}

export async function listCommitReviewSessions(repository: string, folders: readonly string[], legacyWorkspace?: string): Promise<CommitReviewSessionSummary[]> {
  const repo = await realpath(repository);
  const result: CommitReviewSessionSummary[] = [];
  for (const entry of await roots(repo, folders, legacyWorkspace)) {
    const parent = path.join(entry.root, '.commit-reviewer-runtime');
    if (!await ownedStoragePath(entry.root, parent)) continue;
    const info = await lstat(parent);
    if (!info.isDirectory() || info.isSymbolicLink()) throw new Error('審查證據目錄不可重新導向。');
    for (const item of await readdir(parent, { withFileTypes: true })) {
      if (!item.isDirectory() || !SESSION_ID.test(item.name)) continue;
      try { result.push(await readSession(entry.root, entry.inWorkspace, item.name, repo)); }
      catch { /* Incomplete or unrelated evidence must not appear as resumable. */ }
    }
  }
  return result.sort((a, b) => b.capturedAt.localeCompare(a.capturedAt));
}

export async function resolveCommitReviewSession(repository: string, folders: readonly string[], legacyWorkspace: string | undefined,
  selected: { rootId: string; sessionId: string; snapshotId: string; selfEmails?: string }): Promise<{ summary: CommitReviewSessionSummary; runtime: string }> {
  const repo = await realpath(repository);
  const root = (await roots(repo, folders, legacyWorkspace)).find(item => rootId(item.root) === selected.rootId);
  if (!root) throw new Error('審查紀錄不屬於目前工作區。');
  const summary = await readSession(root.root, root.inWorkspace, selected.sessionId, repo);
  if (summary.snapshotId !== selected.snapshotId) throw new Error('審查證據已變更，請重新整理。');
  if (!summary.inWorkspace) throw new Error('請先將原審查證據目錄加入 VS Code 工作區。');
  if (summary.schema !== 'commit-reviewer-facts/v2') throw new Error('舊版審查缺少身分證據；請重新檢查。');
  if (!summary.aliases) throw new Error('審查紀錄缺少身分證據，請重新檢查。');
  if (selected.selfEmails !== undefined) {
    const aliases = commitInputList(selected.selfEmails);
    if (aliases.some(email => !/^[^\s@<>]+@[^\s@<>]+$/.test(email))) throw new Error('本人 email 別名格式無效。');
    const normalized = (items: string[]): string => JSON.stringify([...new Set(items.map(item => item.toLowerCase()))].sort());
    if (normalized(aliases) !== normalized(summary.aliases)) throw new Error('目前明示的本人 email 別名與審查紀錄不同，請重新檢查。');
  }
  return { summary, runtime: path.join(root.root, '.commit-reviewer-runtime', summary.sessionId) };
}
