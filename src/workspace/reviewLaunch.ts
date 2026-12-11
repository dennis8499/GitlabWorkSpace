import { createHash } from 'node:crypto';
import { lstat, mkdir, readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import type { ReviewLaunchBinding, ReviewLaunchRequest } from './reviewLaunchProtocol';
import { installedReviewerIdentity, isReviewerTool, type WorkflowKitRunnerBinding } from './reviewSessionProtocol';
import { readReviewJob, sameReviewPath } from './reviewSessions';

export function reviewRunnerRuntime(nativeRuntime: string): string {
  const root = path.resolve(nativeRuntime);
  return path.join(path.dirname(root), path.basename(root) + '-workflow-kit');
}
export function reviewRunnerWritableRoots(nativeRuntime: string, runner?: WorkflowKitRunnerBinding): string[] {
  return runner ? [reviewRunnerRuntime(nativeRuntime)] : [];
}
async function plainPath(file: string): Promise<void> {
  for (let probe = path.resolve(file);;) {
    try { if ((await lstat(probe)).isSymbolicLink()) throw new Error('審查啟動檔路徑不可使用連結。'); }
    catch (error) { if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error; }
    const parent = path.dirname(probe); if (parent === probe) break; probe = parent;
  }
}

/** Read a prior launch only from its request-owned, non-linked location. */
export async function readSavedReviewLaunch(nativeRuntime: string, requestId: string): Promise<ReviewLaunchRequest | undefined> {
  if (!/^[a-f0-9]{32}$/.test(requestId)) throw new Error('審查啟動紀錄無效。');
  const file = path.join(reviewRunnerRuntime(nativeRuntime), 'launch', requestId + '.json');
  await plainPath(file);
  let bytes: Buffer;
  try { bytes = await readFile(file); }
  catch (error) { if ((error as NodeJS.ErrnoException).code === 'ENOENT') return undefined; throw error; }
  if (bytes.length > 256 * 1024) throw new Error('審查啟動紀錄無效。');
  const value: unknown = JSON.parse(bytes.toString('utf8'));
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error('審查啟動紀錄無效。');
  const request = value as ReviewLaunchRequest;
  if (request.schema !== 'ReviewLaunchRequest/v1' || request.request_id !== requestId || !isReviewerTool(request.tool) ||
      ![request.workspace, request.project, request.runtime_root].every(item => typeof item === 'string' && path.isAbsolute(item)) ||
      typeof request.base !== 'string' || typeof request.head !== 'string' ||
      request.no_fetch !== undefined && typeof request.no_fetch !== 'boolean' ||
      request.refresh !== undefined && typeof request.refresh !== 'boolean') throw new Error('審查啟動紀錄無效。');
  return request;
}

/** Persist the complete argv input outside the native ownership directory, before dispatch. */
export async function saveReviewLaunchRequest(request: ReviewLaunchRequest, action: ReviewLaunchBinding['action'] = 'start', reuseExisting = false): Promise<ReviewLaunchBinding> {
  request = { ...request, binding: installedReviewerIdentity(request.binding) };
  if (!/^[a-f0-9]{32}$/.test(request.request_id) || !isReviewerTool(request.tool) || request.binding.tool !== request.tool ||
      (request.tool === 'merge-reviewer' ? request.draft_format !== 'compact' : request.draft_format !== 'v3' || request.no_fetch !== undefined) ||
      (request.no_fetch !== undefined && typeof request.no_fetch !== 'boolean') ||
      (request.refresh !== undefined && typeof request.refresh !== 'boolean') ||
      ![request.workspace, request.project, request.runtime_root].every(value => path.isAbsolute(value)) ||
      [request.base, request.head].some(value => !value || /[\r\n\0]/.test(value))) throw new Error('審查啟動輸入無效。');
  const directory = path.join(reviewRunnerRuntime(request.runtime_root), 'launch');
  const file = path.join(directory, request.request_id + '.json');
  await plainPath(file);
  await mkdir(directory, { recursive: true });
  let bytes = Buffer.from(JSON.stringify(request), 'utf8');
  try { await writeFile(file, bytes, { flag: 'wx', mode: 0o600 }); }
  catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'EEXIST') throw error;
    const existing = await readFile(file);
    if (!existing.equals(bytes)) {
      const previous = reuseExisting ? JSON.parse(existing.toString('utf8')) as ReviewLaunchRequest : undefined;
      const absent = (value: unknown) => value === undefined || value === null;
      const sameIdentity = async (value: ReviewLaunchRequest) => value.schema === request.schema && value.tool === request.tool &&
        value.request_id === request.request_id && await sameReviewPath(value.workspace, request.workspace) && await sameReviewPath(value.project, request.project) &&
        value.base === request.base && value.head === request.head && await sameReviewPath(value.runtime_root, request.runtime_root) &&
        (absent(value.workspace_file) && absent(request.workspace_file) || await sameReviewPath(value.workspace_file, request.workspace_file)) &&
        value.draft_format === request.draft_format;
      if (!previous || previous.no_fetch !== undefined && typeof previous.no_fetch !== 'boolean' ||
          previous.refresh !== undefined && typeof previous.refresh !== 'boolean' || !await sameIdentity(previous)) {
        throw new Error('同一 request 的啟動輸入已變更；請保留原紀錄並建立新的審查。', { cause: error });
      }
      // Inspection can omit saved start options; a start or an explicitly
      // supplied option must never silently reuse a different network mode.
      if ((action === 'start' || request.no_fetch !== undefined) && (previous.no_fetch === true) !== (request.no_fetch === true) ||
          (action === 'start' || request.refresh !== undefined) && (previous.refresh === true) !== (request.refresh === true)) {
        throw new Error('同一 request 的啟動輸入已變更；請保留原紀錄並建立新的審查。', { cause: error });
      }
      if (JSON.stringify(previous.binding) !== JSON.stringify(request.binding)) {
        if (request.tool === 'release-reviewer') throw new Error('請使用原綁定的 Release Reviewer 與 WorkflowKit 套件恢復審查。', { cause: error });
        const job = await readReviewJob(request.runtime_root, request.request_id, request.workspace, [request.project], request.tool);
        if (!['ready', 'reviewing', 'validating', 'published'].includes(job.state) || job.inputs.base !== request.base || job.inputs.head !== request.head ||
            previous.binding.tool !== request.binding.tool || previous.binding.script_path !== request.binding.script_path) throw new Error('舊審查無法安全更新啟動綁定。', { cause: error });
        // Keep the original launch immutable; only a verified existing native job
        // can get a new installed binding, at a new content-addressed path.
        const updated = { ...previous, binding: request.binding };
        const upgradedBytes = Buffer.from(JSON.stringify(updated), 'utf8');
        const upgradedHash = createHash('sha256').update(upgradedBytes).digest('hex');
        const upgradedPath = path.join(directory, request.request_id + '-' + upgradedHash.slice(0, 16) + '.json');
        await plainPath(upgradedPath);
        try { await writeFile(upgradedPath, upgradedBytes, { flag: 'wx', mode: 0o600 }); }
        catch (writeError) { if ((writeError as NodeJS.ErrnoException).code !== 'EEXIST' || !(await readFile(upgradedPath)).equals(upgradedBytes)) throw writeError; }
        return { path: upgradedPath, sha256: upgradedHash, request: updated, action, shell: process.platform === 'win32' ? 'powershell' : 'posix' };
      }
      bytes = existing; request = previous;
    }
  }
  return { path: file, sha256: createHash('sha256').update(bytes).digest('hex'), request, action,
    shell: process.platform === 'win32' ? 'powershell' : 'posix' };
}
