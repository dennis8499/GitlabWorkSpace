import { createHash, randomBytes, randomUUID } from 'node:crypto';
import { constants } from 'node:fs';
import { lstat, mkdir, open, realpath, rename, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { insideStorage, missingFile, ownedStoragePath } from '../storage/ownedStorage';
import { acquireStorageControl } from '../storage/controlLease';

const MODEL_LIMIT = 1024 * 1024;
const EVIDENCE_LIMIT = 4 * 1024 * 1024;
const RESULT_SCHEMA = 'workflowkit-ba-verification/v1';
const sha256 = (value: Buffer | string) => createHash('sha256').update(value).digest('hex');
const authorizationName = 'gitlabWorkspace.baEnvironmentKey';

export async function readBaEnvironmentKey(storage: string, secrets: {
  get(key: string): PromiseLike<string | undefined>;
  store(key: string, value: string): PromiseLike<void>;
}): Promise<string> {
  const cached = await secrets.get(authorizationName);
  if (cached && /^[a-f0-9]{64}$/.test(cached)) return cached;
  const control = path.join(storage, 'ba-environment-key.control');
  await ownedStoragePath(storage, control);
  await mkdir(storage, { recursive: true });
  await ownedStoragePath(storage, control);
  const lease = await acquireStorageControl(control, 'ba-environment-key', { recoverable: true });
  try {
    const stored = await secrets.get(authorizationName);
    if (stored && /^[a-f0-9]{64}$/.test(stored)) return stored;
    const created = randomBytes(32).toString('hex');
    await secrets.store(authorizationName, created);
    return created;
  } finally {
    await lease.release();
  }
}

export interface BaVerificationSelection {
  root: string;
  source: string;
  document: string;
  save: boolean;
}

type Command = 'snapshot' | 'prepare' | 'run' | 'save';
type RecordData = Record<string, unknown>;

interface LaunchOptions extends BaVerificationSelection {
  execute: (command: Command, requestId: string, args: readonly string[]) => Promise<RecordData>;
  check: () => void;
  notify: (message: string) => void;
  requireEnhanced?: boolean;
  autoSave?: boolean;
  onStop?: () => void;
}

/** Keep reads on one bounded file descriptor, including when an Agent replaces its draft. */
async function readOrdinary(file: string, limit: number): Promise<Buffer> {
  const info = await lstat(file, { bigint: true });
  if (!info.isFile() || info.isSymbolicLink() || info.size > BigInt(limit)) throw new Error('BA 文件或交接檔案無效或超出大小限制。');
  const flags = process.platform === 'win32' ? constants.O_RDONLY : constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK;
  const descriptor = await open(file, flags);
  try {
    const current = await descriptor.stat({ bigint: true });
    if (!current.isFile() || current.dev !== info.dev || current.ino !== info.ino) throw new Error('BA 交接檔案已變更。');
    const chunks: Buffer[] = [];
    let length = 0;
    for (;;) {
      const buffer = Buffer.allocUnsafe(Math.min(64 * 1024, limit - length + 1));
      const { bytesRead } = await descriptor.read(buffer, 0, buffer.length, null);
      if (bytesRead === 0) return Buffer.concat(chunks, length);
      length += bytesRead;
      if (length > limit) throw new Error('BA 交接檔案超出大小限制。');
      chunks.push(buffer.subarray(0, bytesRead));
    }
  } finally { await descriptor.close(); }
}

async function readDraft(directory: string, name: string, limit: number): Promise<Buffer | undefined> {
  const file = path.join(directory, name);
  if (!await ownedStoragePath(directory, file)) return undefined;
  try { return await readOrdinary(file, limit); }
  catch (error) { if (missingFile(error)) return undefined; throw error; }
}

function json(bytes: Buffer): RecordData {
  const value: unknown = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(bytes));
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error('BA 交接內容必須是 UTF-8 JSON 物件。');
  return value as RecordData;
}

function reportPath(root: string, source: string, document: string): string {
  const relative = (file: string) => path.relative(root, file).split(path.sep).join('/');
  const identity = insideStorage(source, document) ? relative(document) : JSON.stringify([relative(source), document]);
  return `wiki/synthesis/ba-verification-${sha256(identity).slice(0, 16)}.md`;
}

export async function startBaVerification(options: LaunchOptions) {
  const { root, source } = options;
  options.check();
  const resolved = path.resolve(source, options.document.trim());
  if (!/\.md$|\.markdown$/i.test(resolved)) throw new Error('請指定 UTF-8 Markdown BA 文件。');
  const document = await realpath(resolved);
  if (path.relative(document, resolved)) throw new Error('BA 文件路徑已重新導向，請指定實際檔案。');
  const raw = await readOrdinary(document, EVIDENCE_LIMIT);
  const text = new TextDecoder('utf-8', { fatal: true }).decode(raw);
  if (!text.trim() || text.includes('\0')) throw new Error('BA 文件須為非空 UTF-8 Markdown。');
  const documentSha = sha256(raw);
  const id = randomUUID().replaceAll('-', '');
  const job = path.join(root, '.gitlab-workspace', 'runtime', 'ba-verification', 'jobs', id);
  const agent = path.join(job, 'agent'), host = path.join(job, 'host');
  options.check();
  for (const directory of [agent, host]) {
    await ownedStoragePath(root, directory);
    await mkdir(directory, { recursive: true });
    await ownedStoragePath(root, directory);
  }

  let stopped = false;
  let claimed = false;
  let environment: string | undefined;
  let setupReason: string | undefined;
  let pending: Promise<void> | undefined;
  let receipt: RecordData | undefined;
  let saveClaimed = false;
  const target = reportPath(root, source, document);
  const cancelFile = path.join(host, 'cancel');
  let cancellation: Promise<void> | undefined;
  const stop = () => {
    if (cancellation) return cancellation;
    stopped = true;
    clearInterval(watch);
    cancellation = ownedStoragePath(root, host).then(exists => {
      if (exists) return writeFile(cancelFile, '', { flag: 'wx' });
    }).catch(() => undefined);
    options.onStop?.();
    return cancellation;
  };
  const checkedCommand = async (command: Command, args: readonly string[] = []) => {
    options.check();
    const result = await options.execute(command, id, args);
    if (command !== 'save') options.check();
    if (result.schema !== RESULT_SCHEMA || result.request_id !== id) throw new Error('BA 工具收據與本次任務不符。');
    return result;
  };
  const publish = async (value: RecordData, name: 'result' | 'saved' = 'result') => {
    if (stopped) return false;
    if (!await ownedStoragePath(root, agent)) throw new Error('BA 任務目錄已遺失。');
    options.check();
    const temporary = path.join(agent, `${name}-${id}.tmp`);
    await writeFile(temporary, JSON.stringify(value), { encoding: 'utf8', flag: 'wx' });
    if (stopped) return false;
    options.check();
    await rename(temporary, path.join(agent, `${name}.json`));
    return true;
  };
  const consume = async () => {
    const model = await readDraft(agent, 'model.json', MODEL_LIMIT);
    if (!model || stopped) return;
    claimed = true;
    const parsed = json(model);
    if (parsed.schema !== 'codebase-wiki-ba-model/v1' || parsed.document_sha256 !== documentSha ||
        sha256(await readOrdinary(document, EVIDENCE_LIMIT)) !== documentSha) {
      throw new Error('模型未對應到本次 BA 檔案快照。');
    }
    if (!await ownedStoragePath(root, host)) throw new Error('BA 任務目錄已遺失。');
    options.check();
    await writeFile(path.join(host, 'model.json'), model, { flag: 'wx' });
    const args = ['--document-sha256', documentSha, ...(environment ? ['--environment', environment] : [])];
    const result = await checkedCommand('run', args);
    if (result.model_sha256 !== sha256(model) || result.document_sha256 !== documentSha) {
      throw new Error(typeof result.reason === 'string' ? result.reason : 'BA 分析結果與本次模型不符。');
    }
    let verified = result;
    if (options.requireEnhanced) {
      const engines = result.engines && typeof result.engines === 'object' && !Array.isArray(result.engines)
        ? result.engines as RecordData : {};
      const rows = Object.fromEntries(['z3', 'hypothesis', 'crosshair'].map(name => {
        const item = engines[name];
        return [name, item && typeof item === 'object' && !Array.isArray(item)
          ? item : { status: 'unverified', reason: '驗證器未回報此引擎的結果。' }];
      }));
      const complete = result.status === 'complete' && Object.values(rows).every(value =>
        ['complete', 'searched'].includes(String((value as RecordData).status)));
      verified = { ...result, engines: rows, status: complete ? 'complete' : result.status === 'unverified' ? 'unverified' : 'partial' };
    }
    if (await publish({ ...verified, ...(setupReason ? { environment_issue: setupReason } : {}) })) receipt = verified;
  };
  const saveDraft = async (required: boolean) => {
    if (!receipt) throw new Error('本次 BA 沒有已核對的驗證收據。');
    if (!options.save || saveClaimed) return;
    const report = await readDraft(agent, 'save.json', EVIDENCE_LIMIT);
    if (!report) {
      if (required) throw new Error('本次 BA 尚未提交授權的 Wiki 報告。');
      return;
    }
    saveClaimed = true;
    const draft = json(report);
    if (options.requireEnhanced && receipt.status === 'unverified') throw new Error('本次 BA 驗證未完成，無法保存報告；請重新啟動驗證。');
    if (draft.model_sha256 !== receipt.model_sha256 || draft.document_sha256 !== documentSha) {
      throw new Error('報告未對應本次 BA 驗證。');
    }
    if (!await ownedStoragePath(root, host)) throw new Error('BA 任務目錄已遺失。');
    options.check();
    await writeFile(path.join(host, 'save.json'), report, { flag: 'wx' });
    const saved = await checkedCommand('save', ['--document-sha256', documentSha, '--document', document,
      '--source-root', source, '--report', target]);
    if (saved.status !== 'saved' || saved.report !== target) {
      throw new Error(typeof saved.reason === 'string' ? saved.reason : 'BA 報告保存未完成。');
    }
    try { options.check(); } catch { await stop(); }
    if (stopped) return;
    if (await publish(saved, 'saved')) options.notify(`已保存 BA 驗證報告 ${target}`);
  };
  const tick = () => {
    try { options.check(); } catch { void stop(); }
    if (stopped || pending) return;
    if (!claimed) {
      pending = consume().catch(async (error: unknown) => {
        claimed = true;
        const reason = error instanceof Error ? error.message : 'BA 模型驗證未完成。';
        if (await publish({ schema: RESULT_SCHEMA, request_id: id, status: 'unverified', reason }) &&
            options.autoSave && options.save && !stopped) {
          saveClaimed = true;
          await publish({ schema: RESULT_SCHEMA, request_id: id, status: 'unverified', reason }, 'saved');
        }
      }).catch(() => undefined).finally(() => { pending = undefined; });
    } else if (options.autoSave && options.save && receipt && !saveClaimed) {
      pending = saveDraft(false).catch(async (error: unknown) => {
        saveClaimed = true;
        const reason = error instanceof Error ? error.message : 'BA 報告保存未完成。';
        if (!stopped) await publish({ schema: RESULT_SCHEMA, request_id: id, status: 'unverified', reason }, 'saved');
        if (!stopped) options.notify(`BA 報告未保存：${reason}`);
      }).catch(() => undefined).finally(() => { pending = undefined; });
    }
  };

  // Scope cancellation remains active while the host prepares packages or waits for the terminal.
  let prepared = false;
  const watch = setInterval(() => {
    if (prepared) tick();
    else try { options.check(); } catch { void stop(); }
  }, 200);
  watch.unref();
  try {
    if (options.save) {
      const snapshot = await checkedCommand('snapshot');
      if (snapshot.status !== 'captured') throw new Error('無法擷取本次 BA 的 Wiki 快照。');
    }
    const preparation = await checkedCommand('prepare');
    const versions = preparation.versions && typeof preparation.versions === 'object' && !Array.isArray(preparation.versions)
      ? preparation.versions as RecordData : {};
    const enhancedReady = ['z3', 'hypothesis', 'crosshair'].every(name => typeof versions[name] === 'string' && !!versions[name]);
    if (preparation.status === 'ready' && typeof preparation.environment === 'string' && (!options.requireEnhanced || enhancedReady)) {
      environment = preparation.environment;
    } else {
      setupReason = typeof preparation.reason === 'string' ? preparation.reason : '三套 BA 工具環境尚未就緒。';
      if (options.requireEnhanced) throw new Error(`無法啟動進階 BA 驗證：${setupReason} 請在工作台修復或重新安裝 WorkflowKit。`);
      options.notify(`BA 仍可執行標準庫驗證。增強工具待驗證：${setupReason} 可在工作台重裝同一版 WorkflowKit。`);
    }
    prepared = true;
    return {
      id, agent, document, source, documentSha, reportPath: target,
      async finish() {
        tick();
        await pending;
        if (stopped) return;
        if (!receipt) throw new Error('本次 BA 沒有已核對的驗證收據。');
        await saveDraft(true);
      },
      async close() {
        await stop();
        await pending;
      }
    };
  } catch (error) { await stop(); throw error; }
}

export function baWorkbenchHandoff(task: Awaited<ReturnType<typeof startBaVerification>>, save: boolean, interactive = false): string {
  const at = (name: string) => JSON.stringify(path.join(task.agent, name));
  return [
    '這是工作台正式啟動的 BA 驗證。以本段指定的檔案和交接步驟為準。',
    `BA ${JSON.stringify(task.document)}，來源 Repo ${JSON.stringify(task.source)}，BA SHA-256 ${task.documentSha}。`,
    `依共用 BA 工作流完成來源比對及模型。把 UTF-8 JSON 先寫到 ${at('model.tmp')}，完成後重新命名為 ${at('model.json')}。由擴充套件受管執行，等候並讀取 ${at('result.json')} 再回報。列出 Z3、Hypothesis、CrossHair 的實際版本、狀態及缺口；不得把未執行或部分完成的引擎稱為完成。若狀態是 unverified 或缺少本次文件與模型雜湊，回報原因並停止，不建立保存交接檔；若要重試，請從工作台重新啟動。`,
    save
      ? `${interactive ? `先在對話展示報告與目標 ${JSON.stringify(task.reportPath)}，等待使用者確認後才建立保存交接檔；若拒絕或尚未確認，不建立交接檔，也不自行寫入 Wiki。` : `保存已授權至 ${JSON.stringify(task.reportPath)}。`}保留既有人工註記，用 Markdown 報告與來源雜湊建 JSON（document_sha256、model_sha256、report、sources）。sources 為相對安裝根的檔案到 SHA-256 對照。Markdown 使用 Synthesis frontmatter、同一組 sources、無表格分隔符的 summary；擴充套件會填入 source_digest。先寫 ${at('save.tmp')} 再重新命名為 ${at('save.json')}。${interactive ? `等待並讀取 ${at('saved.json')}，依實際狀態回報；不要自行寫入 Wiki。` : '結束後由擴充套件提交交易。'}`
      : '此任務在對話交付報告。'
  ].join('\n');
}
