import { createHash } from 'node:crypto';
import * as fs from 'node:fs/promises';
import * as path from 'node:path';
import { TextDecoder } from 'node:util';
import { setImmediate as yieldToHost } from 'node:timers/promises';
import type {
  BmadArtifact, BmadCatalogNode, BmadDiagnostic,
  BmadStep, BmadStoryProgress, BmadWorkflowSnapshot
} from './bmadProtocol';
import { BMAD_GUIDANCE_VERSION } from './bmadGuide';
import { BMAD_ENTRIES } from './bmadEntrypoints';
import { BMAD_OUTPUT_DOCUMENT, BMAD_OUTPUT_FOLDER } from './bmadOutputPaths';

export interface ReadBmadWorkflowOptions {
  root?: string;
  /** CSV text shipped with the extension; never a path supplied by the webview. */
  bundledCatalog: string;
  maxArtifactBytes?: number;
  signal?: AbortSignal;
  cache?: BmadReadCache;
  autoBuild?: BmadWorkflowSnapshot['autoBuild'];
  /** Host-resolved immutable artifact roots, each preserving _bmad-output/. */
  persistedArtifactRoots?: string[];
  /** Saved captures use a fixed layout; proposed config changes are not active configuration. */
  fixedArtifactLayout?: boolean;
}
const CONFIG_PATHS = ['_bmad/config.toml', '_bmad/custom/config.toml', '_bmad/custom/config.user.toml'];
const MODULE_CODES = ['core-tools', 'method'];
const SKILLS_PATH = '.agents/skills';
const REQUIRED_RUNTIME = [
  '_bmad/config.toml', '_bmad/scripts/config_utils.py', '_bmad/scripts/resolve_config.py', '_bmad/scripts/render_skill.py',
  '_bmad/method/scripts/tickets.py', '_bmad/method/scripts/spec_lint.py', '_bmad/method/scripts/frontmatter.py'
];
const MAX_FILES = 2000;
const MAX_DEPTH = 12;
const hash = (value: string | Buffer): string => createHash('sha256').update(value).digest('hex');
const object = (value: unknown): Record<string, unknown> => value && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : {};
const inside = (root: string, target: string): boolean => { const relative = path.relative(root, target); return !path.isAbsolute(relative) && relative !== '..' && !relative.startsWith(`..${path.sep}`); };
const missing = (error: unknown): boolean => ['ENOENT', 'ENOTDIR'].includes((error as NodeJS.ErrnoException)?.code ?? '');
const splitRefs = (value: string): string[] => value.split(/[,;|]/).map(part => part.trim()).filter(Boolean);
// The native navigation and Git views do not need these parsers. Keep their
// dependency graphs out of activation; load when workflow observation starts.
let yamlParser: typeof import('yaml') | undefined;
let parseToml: (text: string) => Record<string, unknown>;
let parsers: Promise<void> | undefined;
function loadParsers(): Promise<void> {
  return parsers ??= Promise.all([import('yaml'), import('smol-toml')]).then(([yaml, toml]) => {
    yamlParser = yaml;
    parseToml = text => object(toml.parse(text, { integersAsBigInt: 'asNeeded' }));
  }).catch(error => { parsers = undefined; throw error; });
}

/** RFC 4180 quoting, including embedded commas, quotes, and newlines. */
export function parseBmadCatalog(csv: string): BmadCatalogNode[] {
  const rows: string[][] = []; let row: string[] = [], field = '', quoted = false;
  const source = csv.replace(/^\uFEFF/, '');
  for (let index = 0; index < source.length; index++) {
    const char = source[index];
    if (char === '"') {
      if (quoted && source[index + 1] === '"') { field += '"'; index++; }
      else if (quoted || !field) quoted = !quoted;
      else throw new Error('BMAD catalog 引號格式不正確。');
    } else if (char === ',' && !quoted) { row.push(field); field = ''; }
    else if ((char === '\n' || char === '\r') && !quoted) {
      if (char === '\r' && source[index + 1] === '\n') index++;
      row.push(field); if (row.some(value => value.trim())) rows.push(row); row = []; field = '';
    } else field += char;
  }
  if (quoted) throw new Error('BMAD catalog 尚未寫完（引號未結束）。');
  row.push(field); if (row.some(value => value.trim())) rows.push(row);
  const header = rows.shift()?.map(value => value.trim()) ?? [];
  if (new Set(header).size !== header.length) throw new Error('BMAD catalog 欄位名稱重複。');
  for (const required of ['module', 'skill', 'display-name', 'phase', 'output-location', 'outputs']) {
    if (!header.includes(required)) throw new Error(`BMAD catalog 缺少 ${required} 欄位。`);
  }
  const result: BmadCatalogNode[] = []; const seen = new Set<string>();
  for (const values of rows) {
    if (values.length !== header.length) throw new Error('BMAD catalog 欄位數不一致。');
    const entry = Object.fromEntries(header.map((name, index) => [name, values[index].trim()]));
    if (entry.skill === '_meta' || !entry.skill) continue;
    if (!/^[a-z][a-z0-9-]*$/.test(entry.skill) || (entry.action && !/^[a-zA-Z0-9_-]+$/.test(entry.action))) throw new Error('BMAD catalog 包含無效的 skill 或 action。');
    if (!['', 'true', 'false'].includes(entry.required ?? '')) throw new Error('BMAD catalog required 必須為 true 或 false。');
    const id = `${entry.module}:${entry.skill}:${entry.action ?? ''}`;
    if (seen.has(id)) throw new Error(`BMAD catalog 重複節點 ${id}。`); seen.add(id);
    result.push({ id, module: entry.module, skill: entry.skill, displayName: entry['display-name'] || entry.skill,
      menuCode: entry['menu-code'] ?? '', description: entry.description ?? '', action: entry.action ?? '', args: entry.args ?? '',
      phase: entry.phase || 'anytime', required: entry.required === 'true', precededBy: splitRefs(entry['preceded-by'] ?? ''),
      followedBy: splitRefs(entry['followed-by'] ?? ''), outputLocation: entry['output-location'] ?? '', outputs: splitRefs(entry.outputs ?? '') });
  }
  return result;
}

function yamlValue(text: string): unknown {
  const { parseDocument } = yamlParser!;
  const document = parseDocument(text, { uniqueKeys: true });
  if (document.errors.length) throw new Error(document.errors[0].message);
  return document.toJS({ maxAliasCount: 20 });
}
function yaml(text: string): Record<string, unknown> { return object(yamlValue(text)); }
function frontmatter(content: string): Record<string, unknown> {
  content = content.replace(/^\uFEFF/, '');
  if (!content.startsWith('---\n') && !content.startsWith('---\r\n')) return {};
  const match = /^---\r?\n([\s\S]*?)\r?\n---(?:\r?\n|$)/.exec(content);
  if (!match) throw new Error('Markdown frontmatter 尚未寫完。');
  return yaml(match[1]);
}
interface ReadFile { content: string; fingerprint: string; observedAt: string }
/** Only bounded file contents are cached. Every hit still verifies path and file identity. */
export class BmadReadCache {
  private readonly values = new Map<string, { stamp: string; value: ReadFile; bytes: number }>();
  private bytes = 0;
  private readonly derived = new Map<string, { value: unknown; bytes: number }>();
  private derivedBytes = 0;
  constructor(private readonly maxBytes = 16 * 1024 * 1024) {}
  clear(): void { this.values.clear(); this.bytes = 0; this.derived.clear(); this.derivedBytes = 0; }
  derive<T>(key: string, sourceBytes: number, compute: () => T): T {
    const cached = this.derived.get(key);
    if (cached) { this.derived.delete(key); this.derived.set(key, cached); return cached.value as T; }
    const value = compute(), bytes = sourceBytes * 32 + 256;
    if (bytes > this.maxBytes) return value;
    this.derived.set(key, { value, bytes }); this.derivedBytes += bytes;
    while (this.derivedBytes > this.maxBytes || this.derived.size > 2048) {
      const oldest = this.derived.keys().next().value!; this.derivedBytes -= this.derived.get(oldest)!.bytes; this.derived.delete(oldest);
    }
    return value;
  }
  get(file: string, stamp: string): ReadFile | undefined {
    const cached = this.values.get(file);
    if (!cached || cached.stamp !== stamp) return undefined;
    this.values.delete(file); this.values.set(file, cached); return cached.value;
  }
  set(file: string, stamp: string, value: ReadFile): void {
    const old = this.values.get(file); if (old) { this.bytes -= old.bytes; this.values.delete(file); }
    const bytes = Buffer.byteLength(value.content) * 2;
    if (bytes > this.maxBytes) return;
    this.values.set(file, { stamp, value, bytes }); this.bytes += bytes;
    while (this.bytes > this.maxBytes || this.values.size > 2048) {
      const key = this.values.keys().next().value!; this.bytes -= this.values.get(key)!.bytes; this.values.delete(key);
    }
  }
}
interface Reader {
  read(file: string, optional?: boolean): Promise<ReadFile | undefined>;
  metadata(data: ReadFile): Record<string, unknown>;
  toml(data: ReadFile): Record<string, unknown>;
  value(data: ReadFile): unknown;
  diagnostic(code: string, message: string, file?: string): void;
}
function makeReader(root: string, diagnostics: BmadDiagnostic[], limit: number, signal?: AbortSignal, cache = new BmadReadCache()): Reader {
  const diagnostic = (code: string, message: string, file?: string): void => { diagnostics.push({ code, message, path: file }); };
  return { diagnostic,
    metadata: data => cache.derive('frontmatter:' + data.fingerprint, Buffer.byteLength(data.content), () => frontmatter(data.content)),
    toml: data => cache.derive('toml:' + data.fingerprint, Buffer.byteLength(data.content), () => parseToml(data.content)),
    value: data => cache.derive('yaml:' + data.fingerprint, Buffer.byteLength(data.content), () => yamlValue(data.content)),
    async read(file, optional = true) {
    signal?.throwIfAborted();
    try {
      if (!inside(root, file)) throw new Error('路徑超出目前專案根目錄。');
      const before = await fs.lstat(file);
      if (before.isSymbolicLink() || !before.isFile()) throw new Error('不讀取符號連結或非一般檔案。');
      if (path.relative(file, await fs.realpath(file)) !== '') throw new Error('不讀取經由符號連結解析的路徑。');
      if (before.size > limit) throw new Error(`檔案超過 ${limit} bytes，未讀取。`);
      signal?.throwIfAborted();
      const stamp = `${before.dev}:${before.ino}:${before.size}:${before.mtimeMs}:${before.ctimeMs}`;
      const cached = cache.get(file, stamp); if (cached) return cached;
      const handle = await fs.open(file, 'r');
      try {
        const opened = await handle.stat();
        if (opened.ino !== before.ino || opened.dev !== before.dev || !opened.isFile()) throw new Error('檔案身分已變更；請稍後重新整理。');
        if (opened.size > limit) throw new Error(`檔案超過 ${limit} bytes，未讀取。`);
        const buffer = Buffer.alloc(Math.min(limit + 1, before.size + 1)); let length = 0;
        while (length < buffer.length) { signal?.throwIfAborted(); const result = await handle.read(buffer, length, buffer.length - length, length); if (!result.bytesRead) break; length += result.bytesRead; }
        if (length > limit) throw new Error(`檔案超過 ${limit} bytes，未讀取。`);
        const after = await handle.stat(); const current = await fs.lstat(file);
        if (current.isSymbolicLink() || before.size !== after.size || before.mtimeMs !== after.mtimeMs || before.ino !== current.ino || before.dev !== current.dev) throw new Error('檔案寫入中；請稍後重新整理。');
        const content = new TextDecoder('utf-8', { fatal: true }).decode(buffer.subarray(0, length));
        signal?.throwIfAborted();
        const value = { content, fingerprint: hash(buffer.subarray(0, length)), observedAt: before.mtime.toISOString() }; cache.set(file, stamp, value); return value;
      } finally { await handle.close(); }
    } catch (error) { if (signal?.aborted) throw error; if (missing(error) && optional) return undefined; diagnostic('read-failed', (error as Error).message, file); return undefined; }
  } };
}

const PHASE_LABELS: Record<string, string> = {
  analyze: '探索與分析', plan: '規劃與設計', implement: '實作', validate: '驗證與回顧', anytime: '隨時可用'
};
const PHASE_ORDER = Object.keys(PHASE_LABELS);
const PLAN_STAGES: Record<string, string> = {
  draft: '規劃草稿', 'ready-for-dev': '待實作', 'in-progress': '實作中', 'in-review': '審查中',
  built: '已實作，待審查', blocked: '受阻', done: '已完成', dropped: '已取消', planned: '已規劃'
};
const LEAF_TYPES = new Set(['story', 'bug', 'spike']);
const CONTAINER_NAME = /^(?:program|initiative|epic)-[^/\\]+$/;
const PLAN_NAME = /^(?:plan-.+|(?:story|bug|spike)-.+-plan|bmad-build-auto-result-.+)\.md$/i;
const BUILD_TYPE = new Set(['feature', 'bugfix', 'refactor', 'chore']);
const SKILL_NAME = /^[a-z][a-z0-9-]*$/;

function planStatus(file: string, metadata: Record<string, unknown>, reader: Reader): Pick<BmadArtifact, 'status' | 'reason' | 'marker' | 'nativeStatus' | 'stage'> {
  const nativeStatus = typeof metadata.status === 'string' ? metadata.status : undefined;
  const stage = nativeStatus && Object.hasOwn(PLAN_STAGES, nativeStatus) ? PLAN_STAGES[nativeStatus] : undefined;
  const base = { nativeStatus, stage, marker: nativeStatus ? `status: ${nativeStatus}` : undefined };
  switch (nativeStatus) {
    case 'draft':
    case 'ready-for-dev':
    case 'in-progress':
      return { ...base, status: 'draft', reason: `工作計畫原生狀態：${nativeStatus}。` };
    case 'in-review':
    case 'built':
      return { ...base, status: 'review', reason: nativeStatus === 'built' ? '實作已完成，等待審查或確認。' : '工作計畫正在審查中。' };
    case 'blocked':
      return { ...base, status: 'blocked', reason: typeof metadata.blocked_reason === 'string' && metadata.blocked_reason
        ? `工作計畫受阻：${metadata.blocked_reason}` : '工作計畫受阻，請查看檔案內容。' };
    case 'done':
      return { ...base, status: 'complete', reason: '工作計畫標示 done。' };
    case 'dropped':
      return { ...base, status: 'dropped', reason: '工作項目已取消。' };
    case undefined:
      if (metadata.status === undefined) return { ...base, status: 'needs-confirmation', reason: '工作計畫缺少原生狀態。' };
      break;
  }
  const reason = '工作計畫的原生狀態無法判讀。';
  reader.diagnostic('ticket-status-invalid', reason, file);
  return { ...base, status: 'error', reason };
}

function stepStatus(artifacts: BmadArtifact[]): Pick<BmadStep, 'status' | 'summary'> {
  if (!artifacts.length) return { status: 'not-observed', summary: '尚未觀察到此能力的產物。' };
  if (artifacts.some(artifact => artifact.status === 'error')) return { status: 'error', summary: '部分產物無法判讀，請查看診斷。' };
  if (artifacts.some(artifact => artifact.status === 'blocked')) return { status: 'blocked', summary: '有工作計畫受阻，請查看相關紀錄。' };
  if (artifacts.some(artifact => artifact.status === 'draft')) return { status: 'draft', summary: '有工作正在規劃或實作中。' };
  if (artifacts.some(artifact => artifact.status === 'review')) return { status: 'review', summary: '有工作正在審查或等待確認。' };
  if (artifacts.some(artifact => artifact.status === 'needs-confirmation')) return { status: 'needs-confirmation', summary: '有產物缺少明確的原生狀態。' };
  return artifacts.every(artifact => artifact.status === 'dropped')
    ? { status: 'dropped', summary: '工作項目已取消。' }
    : { status: 'complete', summary: '已觀察到完成的產物。' };
}

interface BmadModuleRecord { code: string; version: string; skills: string[] }

async function readModules(root: string, reader: Reader): Promise<BmadModuleRecord[]> {
  const result: BmadModuleRecord[] = [];
  for (const code of MODULE_CODES) {
    const file = path.join(root, SKILLS_PATH, 'bmod-' + code, 'bmod.toml');
    const data = await reader.read(file);
    if (!data) continue;
    try {
      const record = object(reader.toml(data).bmod);
      const skills: unknown[] = Array.isArray(record.skills) ? record.skills : [];
      if (record.code !== code || typeof record.version !== 'string' || !/^\d+\.\d+\.\d+(?:-[a-zA-Z0-9.-]+)?$/.test(record.version)
          || !skills.length || skills.some(skill => typeof skill !== 'string' || !SKILL_NAME.test(skill))
          || new Set(skills).size !== skills.length) throw new Error('模組代碼、版本或能力清單無效。');
      result.push({ code, version: record.version, skills: skills as string[] });
    } catch (error) {
      reader.diagnostic('module-invalid', (error as Error).message, file);
    }
  }
  return result;
}

async function readCodexSkills(root: string, records: BmadModuleRecord[], reader: Reader, snapshot: BmadWorkflowSnapshot): Promise<BmadWorkflowSnapshot['codex']> {
  const directory = path.join(root, SKILLS_PATH);
  const expected = new Set(['bmad', ...records.flatMap(record => record.skills)]);
  const candidates = new Set([...expected, ...BMAD_ENTRIES.map(entry => `wk-${entry.id}`)]);
  const skills: string[] = [];
  for (const skill of candidates) {
    const folder = path.join(directory, skill);
    const data = await reader.read(path.join(folder, 'SKILL.md'));
    snapshot.watchDirectories.push(folder);
    if (data?.content.trim()) skills.push(skill);
  }
  const absent = [...expected].filter(skill => !skills.includes(skill));
  return absent.length
    ? { state: skills.length || records.length ? 'partial' : 'missing', skills: skills.sort(),
      reason: skills.length || records.length ? `Codex 整合缺少 ${absent.join('、')}。` : '尚未偵測到此專案的 Codex BMAD Skills。' }
    : { state: 'ready', skills: skills.sort(), reason: '已偵測此專案的 Codex BMAD Skills。' };
}

async function readModuleCatalog(root: string, records: BmadModuleRecord[], snapshot: BmadWorkflowSnapshot, reader: Reader): Promise<BmadCatalogNode[]> {
  const nodes: BmadCatalogNode[] = [];
  for (const record of records) {
    for (const skill of record.skills) {
      if (!snapshot.codex.skills.includes(skill)) continue;
      const file = path.join(root, SKILLS_PATH, skill, 'bmod.toml');
      const data = await reader.read(file);
      const guide = snapshot.nodes.find(node => node.skill === skill && !node.action);
      let help: Record<string, unknown> = {};
      if (data) {
        try { help = object(object(reader.toml(data).skill).help); }
        catch (error) { reader.diagnostic('catalog-invalid', (error as Error).message, file); }
      }
      const module = guide?.module ?? (record.code === 'core-tools' ? 'BMad Core Tools' : 'BMad Method');
      const describe = (key: string, fallback = '') => typeof help[key] === 'string' ? help[key] as string : fallback;
      const refs = (key: string) => Array.isArray(help[key]) ? (help[key] as unknown[]).filter((value): value is string => typeof value === 'string') : [];
      nodes.push({
        id: guide?.id ?? `${module}:${skill}:`, module, skill, action: '', args: '', menuCode: '',
        displayName: describe('persona', guide?.displayName ?? skill), description: describe('when', guide?.description),
        phase: describe('phase', guide?.phase ?? 'anytime'), required: guide?.required ?? false,
        precededBy: refs('before'), followedBy: refs('after'), outputLocation: guide?.outputLocation ?? '',
        outputs: splitRefs(describe('writes', guide?.outputs.join(', ')))
      });
    }
  }
  return nodes;
}

export async function readBmadWorkflow(options: ReadBmadWorkflowOptions): Promise<BmadWorkflowSnapshot> {
  options.signal?.throwIfAborted();
  const diagnostics: BmadDiagnostic[] = [];
  const sources: string[] = [];
  let nodes: BmadCatalogNode[] = [];
  try { nodes = parseBmadCatalog(options.bundledCatalog); }
  catch (error) { diagnostics.push({ code: 'guidance-catalog-invalid', message: (error as Error).message }); }
  const snapshot: BmadWorkflowSnapshot = {
    root: options.root ? path.resolve(options.root) : undefined, revision: '', guidanceVersion: BMAD_GUIDANCE_VERSION,
    compatibility: 'unknown', installation: { state: 'missing', reason: options.root ? '此專案尚未安裝 BMAD。' : '請先選擇專案根目錄。' },
    codex: { state: 'unknown', skills: [], reason: '選擇專案後核對 Codex 整合。' },
    observation: { state: 'paused' }, autoBuild: options.autoBuild,
    catalogSource: 'guidance', nodes, phases: [], edges: [], steps: [], stories: [], currentCandidates: [],
    recommendations: [], watchDirectories: [], diagnostics, persistedArtifactRoots: []
  };
  if (snapshot.root) {
    let readable = false;
    try {
      snapshot.root = await fs.realpath(snapshot.root);
      readable = (await fs.lstat(snapshot.root)).isDirectory();
      if (!readable) throw new Error('專案根目錄不是資料夾。');
    } catch (error) {
      diagnostics.push({ code: 'root-unavailable', message: (error as Error).message, path: snapshot.root });
      snapshot.installation = { state: 'error', reason: '專案根目錄無法讀取。' };
    }
    if (readable) {
      await loadParsers();
      options.signal?.throwIfAborted();
      const root = snapshot.root;
      const reader = makeReader(root, diagnostics, options.maxArtifactBytes ?? 1024 * 1024, options.signal, options.cache);
      await readInstallation(snapshot, reader);
      if (snapshot.installation.state === 'ready') {
        await readProgress(snapshot, options, reader, sources);
        await readCaptures(snapshot, options, sources);
      }
      await watchAncestors(snapshot);
    }
  }
  finishSnapshot(snapshot);
  options.signal?.throwIfAborted();
  // Refresh timestamps alone cannot invalidate a previously verified request.
  const revision = JSON.stringify([snapshot, sources], (key, value) => key === 'observedAt' || key === 'observation' ? undefined : value);
  snapshot.revision = hash(revision);
  snapshot.observedAt = new Date().toISOString();
  const failed = diagnostics.find(item => [
    'root-unavailable', 'read-failed', 'scan-failed', 'installation-unreadable', 'module-invalid', 'config-invalid',
    'manifest-invalid', 'catalog-invalid', 'guidance-catalog-invalid', 'ticket-inventory-invalid', 'ticket-file-invalid',
    'output-unresolved', 'output-outside-root', 'output-unsafe'
  ].includes(item.code));
  snapshot.observation = failed ? { state: 'error', error: failed.message } : { state: 'paused', lastSuccessfulAt: snapshot.observedAt };
  return snapshot;
}

async function readInstallation(snapshot: BmadWorkflowSnapshot, reader: Reader): Promise<void> {
  const root = snapshot.root!;
  const skillsRoot = path.join(root, SKILLS_PATH);
  const legacyManifest = path.join(root, '_bmad/_config/manifest.yaml');
  snapshot.watchDirectories.push(root, skillsRoot, path.join(root, '.agents'),
    ...[...CONFIG_PATHS, ...REQUIRED_RUNTIME, '_bmad/_config/manifest.yaml'].map(file => path.dirname(path.join(root, file))),
    ...MODULE_CODES.map(code => path.join(skillsRoot, 'bmod-' + code)));
  const records = await readModules(root, reader);
  snapshot.codex = await readCodexSkills(root, records, reader, snapshot);
  const method = records.find(record => record.code === 'method');
  const core = records.find(record => record.code === 'core-tools');
  if (!records.length) {
    if (snapshot.diagnostics.some(item => item.code === 'module-invalid' || item.code === 'read-failed')) {
      snapshot.installation = { state: 'error', reason: 'BMAD 模組資料無法判讀。' };
      return;
    }
    const legacy = await reader.read(legacyManifest);
    if (legacy) {
      try {
        const manifest = object(reader.value(legacy));
        const value = object(manifest.installation).version ?? manifest.version;
        snapshot.version = typeof value === 'string' ? value.replace(/^v/, '') : undefined;
        snapshot.compatibility = snapshot.version ? 'unsupported' : 'unknown';
        snapshot.installation = snapshot.version
          ? { state: 'unsupported', reason: `偵測到 BMAD ${snapshot.version} 舊版配置。此工作台使用 BMAD ${BMAD_GUIDANCE_VERSION}。` }
          : { state: 'partial', reason: '偵測到舊版 BMAD 配置，版本未確認。' };
      } catch (error) {
        snapshot.installation = { state: 'error', reason: '舊版 BMAD 安裝資料無法判讀。' };
        reader.diagnostic('manifest-invalid', (error as Error).message, legacyManifest);
      }
      return;
    }
    const runtime = await reader.read(path.join(root, '_bmad/config.toml'));
    if (runtime || snapshot.codex.skills.length) snapshot.installation = { state: 'partial', reason: '缺少 BMAD Core Tools 或 Method 模組資料。' };
    return;
  }
  snapshot.version = method?.version ?? core?.version;
  if (records.some(record => !record.version.startsWith('7.'))) {
    snapshot.compatibility = 'unsupported';
    snapshot.installation = { state: 'unsupported', reason: `偵測到 BMAD ${snapshot.version}，此工作台需要 BMAD 7。` };
    return;
  }
  snapshot.compatibility = records.length === MODULE_CODES.length && records.every(record => record.version === BMAD_GUIDANCE_VERSION)
    ? 'verified' : 'unverified';
  const installed = await readModuleCatalog(root, records, snapshot, reader);
  if (installed.length) {
    snapshot.nodes = installed;
    snapshot.catalogSource = 'installed';
  }
  const absent: string[] = [];
  for (const file of REQUIRED_RUNTIME) {
    const data = await reader.read(path.join(root, file));
    if (!data || !data.content.trim() && file !== '_bmad/config.toml') absent.push(file);
  }
  if (snapshot.diagnostics.some(item => ['module-invalid', 'catalog-invalid', 'read-failed'].includes(item.code))) {
    snapshot.installation = { state: 'error', reason: 'BMAD 安裝資料無法判讀。' };
  } else if (!method || !core || method.version !== core.version) {
    snapshot.installation = { state: 'partial', reason: 'BMAD Core Tools 與 Method 模組須完整且版本一致。' };
  } else if (absent.length) {
    snapshot.installation = { state: 'partial', reason: `BMAD 尚未完成初始化，缺少 ${absent.join('、')}。` };
  } else {
    snapshot.installation = { state: 'ready', reason: snapshot.compatibility === 'verified'
      ? `已偵測 BMAD ${snapshot.version}。` : `已偵測 BMAD ${snapshot.version}，此版本的相容性尚未核實。` };
  }
}

async function watchAncestors(snapshot: BmadWorkflowSnapshot): Promise<void> {
  const root = snapshot.root!;
  for (const directory of new Set(snapshot.watchDirectories)) {
    let ancestor = directory;
    while (inside(root, ancestor)) {
      try {
        const stat = await fs.lstat(ancestor);
        if (stat.isDirectory() && !stat.isSymbolicLink() && path.relative(ancestor, await fs.realpath(ancestor)) === '') {
          snapshot.watchDirectories.push(ancestor);
          break;
        }
        if (stat.isSymbolicLink()) break;
      } catch (error) { if (!missing(error)) break; }
      if (ancestor === root) break;
      ancestor = path.dirname(ancestor);
    }
  }
  snapshot.watchDirectories = [...new Set(snapshot.watchDirectories)].sort();
}

async function readCaptures(snapshot: BmadWorkflowSnapshot, options: ReadBmadWorkflowOptions, sources: string[]): Promise<void> {
  const occupied = new Set(snapshot.steps.flatMap(step => step.artifacts.map(artifact => artifact.path))
    .map(file => outputKey(snapshot.outputRoot, file)).filter(Boolean));
  const occupiedStories = new Set(snapshot.stories.map(story => storyOutputKey(snapshot.outputRoot, story)).filter(Boolean));
  const merged = new Map(snapshot.steps.map(step => [step.id, step]));
  for (const supplied of options.persistedArtifactRoots ?? []) {
    options.signal?.throwIfAborted();
    try {
      const root = await fs.realpath(supplied), info = await fs.lstat(supplied);
      if (!path.isAbsolute(supplied) || !info.isDirectory() || info.isSymbolicLink() || snapshot.persistedArtifactRoots!.includes(root)) throw new Error('成果目錄無法驗證。');
      const saved: BmadWorkflowSnapshot = { ...snapshot, root, outputRoot: undefined, activeInitiative: undefined, steps: [], stories: [], watchDirectories: [], diagnostics: [] };
      const reader = makeReader(root, saved.diagnostics, options.maxArtifactBytes ?? 1024 * 1024, options.signal, options.cache);
      await readProgress(saved, { ...options, fixedArtifactLayout: true }, reader, sources);
      const included = new Set<string>();
      for (const step of saved.steps) {
        const artifacts = step.artifacts.flatMap(artifact => {
          const key = outputKey(saved.outputRoot, artifact.path);
          if (key && occupied.has(key)) return [];
          if (key) included.add(key);
          return [{ ...artifact, id: hash(`${root}\0${artifact.id}`), relativePath: `任務成果/${path.basename(root)}/${artifact.relativePath}` }];
        });
        if (!artifacts.length) continue;
        const current = merged.get(step.id);
        if (current) current.artifacts.push(...artifacts);
        else merged.set(step.id, { ...step, artifacts });
      }
      for (const story of saved.stories) {
        const key = storyOutputKey(saved.outputRoot, story);
        if (key && occupiedStories.has(key)) continue;
        if (key) occupiedStories.add(key);
        snapshot.stories.push(story);
      }
      included.forEach(key => occupied.add(key));
      snapshot.diagnostics.push(...saved.diagnostics.map(item => ({ ...item, code: 'capture-' + item.code })));
      snapshot.persistedArtifactRoots!.push(root);
    } catch (error) {
      if (options.signal?.aborted) throw error;
      snapshot.diagnostics.push({ code: 'persisted-artifact-invalid', message: (error as Error).message, path: supplied });
    }
  }
  snapshot.steps = [...merged.values()];
}

function outputKey(root: string | undefined, file: string): string {
  if (!root || !inside(root, file)) return '';
  const relative = path.relative(root, file);
  return process.platform === 'win32' ? relative.toLowerCase() : relative;
}

function storyOutputKey(root: string | undefined, story: BmadStoryProgress): string {
  const directory = outputKey(root, path.dirname(story.inventoryPath ?? story.path));
  return directory && story.ticketKey ? `${directory}\0${story.ticketKey}` : '';
}

function finishSnapshot(snapshot: BmadWorkflowSnapshot): void {
  const phaseIds = [...new Set(snapshot.nodes.map(node => node.phase))];
  phaseIds.sort((a, b) => (PHASE_ORDER.includes(a) ? PHASE_ORDER.indexOf(a) : PHASE_ORDER.length)
    - (PHASE_ORDER.includes(b) ? PHASE_ORDER.indexOf(b) : PHASE_ORDER.length));
  snapshot.phases = phaseIds.map(id => ({
    id, label: PHASE_LABELS[id] ?? id, nodeIds: snapshot.nodes.filter(node => node.phase === id).map(node => node.id)
  }));
  const steps = new Map(snapshot.steps.map(step => [step.id, step.artifacts]));
  snapshot.steps = snapshot.nodes.map(node => {
    const artifacts = steps.get(node.id) ?? [];
    return { id: node.id, artifacts, ...stepStatus(artifacts) };
  });
  const edgeKeys = new Set<string>();
  const addEdge = (from: string, to: string): void => {
    if (from === to || edgeKeys.has(`${from}|${to}`)) return;
    edgeKeys.add(`${from}|${to}`);
    snapshot.edges.push({ from, to });
  };
  for (const node of snapshot.nodes) {
    const find = (reference: string) => snapshot.nodes.find(other => `${other.skill}${other.action ? ':' + other.action : ''}` === reference);
    for (const reference of node.precededBy) {
      const previous = find(reference);
      if (previous) addEdge(previous.id, node.id);
    }
    for (const reference of node.followedBy) {
      const next = find(reference);
      if (next) addEdge(node.id, next.id);
    }
  }
  const bySkill = (skill: string) => snapshot.nodes.find(node => node.skill === skill && !node.action);
  const help = bySkill('bmad'), owner = bySkill('bmad-agent-po'), build = bySkill('bmad-build'), review = bySkill('bmad-code-review');
  const ticketPlans = new Set(snapshot.stories.map(story => story.planPath).filter(Boolean));
  const recommended = new Map<string, string>();
  for (const story of snapshot.stories) {
    if (['done', 'dropped'].includes(story.status)) continue;
    const pendingReview = ['in-review', 'built'].includes(story.status) && !!story.planPath;
    const needsOwner = ['planned', 'conflict', 'error', 'blocked', 'needs-confirmation'].includes(story.status)
      || story.association !== 'confirmed' || !story.planPath && !story.ticketRef;
    const step = needsOwner ? owner ?? help : pendingReview ? review ?? help : build ?? help;
    if (step) {
      snapshot.currentCandidates.push({ stepId: step.id, storyId: story.id, label: story.label, reason: story.reason });
      recommended.set(step.id, story.reason);
    }
  }
  for (const step of snapshot.steps) {
    for (const artifact of step.artifacts) {
      const ticketArtifact = PLAN_NAME.test(path.basename(artifact.path))
        && ['tickets', 'backlog'].includes(path.basename(path.dirname(artifact.path)));
      if (ticketPlans.has(artifact.path) || ticketArtifact || ['complete', 'dropped', 'error'].includes(artifact.status)) continue;
      if (artifact.status === 'review') {
        if (review) recommended.set(review.id, artifact.reason);
        continue;
      }
      if (artifact.status === 'blocked' && help) {
        snapshot.currentCandidates.push({ stepId: help.id, blockedArtifactId: artifact.id, label: artifact.relativePath, reason: artifact.reason });
        recommended.set(help.id, artifact.reason);
        continue;
      }
      snapshot.currentCandidates.push({ stepId: step.id, artifactId: artifact.id, label: artifact.relativePath, reason: artifact.reason });
      recommended.set(step.id, artifact.reason);
    }
  }
  if (!recommended.size && help) recommended.set(help.id, '請用 BMAD 核對目前進度與適合的下一步。');
  snapshot.recommendations = [...recommended].map(([stepId, reason]) => ({ stepId, reason }));
}

interface ObservedMarkdown { path: string; data: ReadFile; metadata: Record<string, unknown> }
interface TicketFolder {
  directory: string;
  inventory?: ReadFile;
  entries: Record<string, unknown>[];
  epics: Map<string, string>;
  documents: ObservedMarkdown[];
}
interface TicketRow {
  key: string;
  reference?: string;
  title?: string;
  leaves: ObservedMarkdown[];
  plans: ObservedMarkdown[];
}

async function readProgress(snapshot: BmadWorkflowSnapshot, options: ReadBmadWorkflowOptions, reader: Reader, sources: string[]): Promise<void> {
  const root = snapshot.root!;
  const core: Record<string, unknown> = Object.create(null);
  try {
    if (!options.fixedArtifactLayout) for (const name of CONFIG_PATHS) {
      const file = path.join(root, name);
      const data = await reader.read(file);
      if (!data) continue;
      try {
        const parsed = reader.toml(data);
        const layer = object(parsed.core);
        if (Object.hasOwn(parsed, 'core') && parsed.core !== layer) throw new Error('core 設定須為 TOML table。');
        Object.assign(core, layer);
        sources.push(data.fingerprint);
      } catch (error) {
        reader.diagnostic('config-invalid', (error as Error).message, file);
        throw error;
      }
    }
    if (snapshot.diagnostics.some(item => item.code === 'read-failed')) throw new Error('BMAD 設定無法安全讀取。');
    if (core.output_folder !== undefined && typeof core.output_folder !== 'string' || core.active_initiative !== undefined && typeof core.active_initiative !== 'string') {
      reader.diagnostic('config-invalid', 'core.output_folder 與 core.active_initiative 須為字串。');
      throw new Error('BMAD 輸出設定無法判讀。');
    }
  } catch (error) {
    if (options.signal?.aborted) throw error;
    snapshot.installation = { state: 'error', reason: 'BMAD TOML 設定無法判讀。' };
    return;
  }
  const rawOutput = (core.output_folder as string | undefined) || '_bmad-output';
  if (/(?:^|[\\/])\{[^}]+\}(?=[\\/]|$)/.test(rawOutput.replaceAll('{project-root}', ''))) {
    reader.diagnostic('output-unresolved', 'BMAD 的輸出路徑含未解析的變數。');
    return;
  }
  const output = path.resolve(root, rawOutput.replaceAll('{project-root}', root));
  if (!inside(root, output)) {
    reader.diagnostic('output-outside-root', 'BMAD 的輸出目錄超出目前專案。', output);
    return;
  }
  if (!(await safeOutputPath(root, output))) {
    reader.diagnostic('output-unsafe', 'BMAD 的輸出路徑不是可驗證的專案目錄。', output);
    return;
  }
  snapshot.outputRoot = output;
  snapshot.watchRootArtifacts = output === root;
  snapshot.watchDirectories.push(output, path.join(output, 'backlog'));
  const initiative = (core.active_initiative as string | undefined)?.replaceAll('\\', '/');
  let active: string | undefined;
  if (initiative) {
    const parts = initiative.split('/');
    const valid = parts.length % 2 === 1 && parts.every((part, index) => index % 2 ? part === 'tickets' : CONTAINER_NAME.test(part));
    if (!valid || !(await safeOutputPath(root, path.join(output, ...parts)))) {
      reader.diagnostic('config-invalid', 'active_initiative 須指向輸出目錄內的原生 program、initiative 或 epic。');
      snapshot.installation = { state: 'error', reason: 'BMAD active_initiative 無法判讀。' };
      return;
    }
    snapshot.activeInitiative = initiative;
    active = path.join(output, ...parts);
    snapshot.watchDirectories.push(active, path.join(active, 'tickets'));
  }
  const { folders, documents } = await scanOutput(root, output, snapshot, reader, options.signal);
  for (const folder of folders.values()) if (folder.inventory) sources.push(folder.inventory.fingerprint);
  for (const folder of folders.values()) {
    const scope = path.basename(folder.directory) === 'tickets' ? path.dirname(folder.directory) : undefined;
    if (active && scope && !inside(active, scope) && !inside(scope, active)) continue;
    for (const ticket of readTickets(folder, folders, active, reader)) snapshot.stories.push(ticket);
  }
  const steps = new Map<string, BmadStep>();
  const nodeBySkill = new Map(snapshot.nodes.filter(node => !node.action).map(node => [node.skill, node]));
  for (const document of documents) {
    const { path: file, data, metadata } = document;
    const skill = documentSkill(file, root, metadata);
    const node = skill && nodeBySkill.get(skill);
    if (!node) continue;
    const state = skill === 'bmad-build' || skill === 'bmad-build-auto'
      ? planStatus(file, metadata, reader) : documentStatus(skill, metadata);
    const step = steps.get(node.id) ?? { id: node.id, artifacts: [], status: 'not-observed', summary: '' };
    step.artifacts.push({
      id: hash(`${node.id}\0${path.relative(root, file)}`), path: file, relativePath: path.relative(root, file).split(path.sep).join('/'),
      fingerprint: data.fingerprint, observedAt: data.observedAt, ...state
    });
    steps.set(node.id, step);
  }
  snapshot.steps = [...steps.values()];
}

async function safeOutputPath(root: string, directory: string): Promise<boolean> {
  if (!inside(root, directory)) return false;
  for (let current = directory; inside(root, current); current = path.dirname(current)) {
    try {
      const info = await fs.lstat(current);
      return info.isDirectory() && !info.isSymbolicLink() && path.relative(current, await fs.realpath(current)) === '';
    } catch (error) { if (!missing(error) || current === root) return false; }
  }
  return false;
}

function nativeTicketFolder(output: string, directory: string): boolean {
  if (path.relative(output, directory) === 'backlog') return true;
  const parts = path.relative(output, directory).split(path.sep);
  return parts.length >= 2 && parts.length % 2 === 0
    && parts.every((part, index) => index % 2 ? part === 'tickets' : CONTAINER_NAME.test(part));
}

async function scanOutput(root: string, output: string, snapshot: BmadWorkflowSnapshot, reader: Reader, signal?: AbortSignal): Promise<{
  folders: Map<string, TicketFolder>; documents: ObservedMarkdown[];
}> {
  const folders = new Map<string, TicketFolder>();
  const documents: ObservedMarkdown[] = [];
  let scannedFiles = 0, scannedDirectories = 0;
  async function readDocument(file: string): Promise<ObservedMarkdown | undefined> {
    const data = await reader.read(file);
    if (!data) return undefined;
    try { return { path: file, data, metadata: reader.metadata(data) }; }
    catch (error) { reader.diagnostic('ticket-file-invalid', (error as Error).message, file); return undefined; }
  }
  async function visit(directory: string, depth: number): Promise<void> {
    signal?.throwIfAborted();
    if (scannedDirectories >= 256 || depth > MAX_DEPTH) {
      reader.diagnostic('scan-limit', 'BMAD 輸出目錄超過掃描上限。', directory);
      return;
    }
    try {
      if (!(await safeOutputPath(output, directory))) return;
      const entries = (await fs.readdir(directory, { withFileTypes: true })).sort((a, b) => a.name.localeCompare(b.name));
      scannedDirectories++;
      snapshot.watchDirectories.push(directory);
      const folder: TicketFolder | undefined = nativeTicketFolder(output, directory)
        ? { directory, entries: [], epics: new Map(), documents: [] } : undefined;
      if (folder) folders.set(directory, folder);
      for (const entry of entries) {
        signal?.throwIfAborted();
        const target = path.join(directory, entry.name);
        const rootFolder = directory === root;
        if (entry.isSymbolicLink()) {
          if (!rootFolder || BMAD_OUTPUT_FOLDER.test(entry.name)) reader.diagnostic('unsafe-symlink', '略過輸出中的符號連結。', target);
          continue;
        }
        if (entry.isDirectory()) {
          if (entry.name.startsWith('.') || ['_bmad', 'node_modules'].includes(entry.name) || rootFolder && !BMAD_OUTPUT_FOLDER.test(entry.name)) continue;
          await visit(target, depth + 1);
          continue;
        }
        if (!entry.isFile() || !/\.md$|^(?:brainstorm.*|party-.*)\.html$|^tickets\.toml$/i.test(entry.name)
            || rootFolder && !BMAD_OUTPUT_DOCUMENT.test(entry.name)) continue;
        if (++scannedFiles > MAX_FILES) { reader.diagnostic('scan-limit', 'BMAD 輸出檔案超過掃描上限。', target); return; }
        if (scannedFiles % 64 === 0) await yieldToHost();
        if (entry.name === 'tickets.toml') {
          if (folder) await readTicketInventory(folder, target, reader);
          continue;
        }
        const document = await readDocument(target);
        if (document) { documents.push(document); folder?.documents.push(document); }
      }
    } catch (error) {
      if (signal?.aborted) throw error;
      if (!missing(error)) reader.diagnostic('scan-failed', (error as Error).message, directory);
    }
  }
  await visit(output, 0);
  const agents = await readDocument(path.join(root, 'AGENTS.md'));
  if (agents) documents.push(agents);
  return { folders, documents };
}

function normalizedTicketId(value: unknown): string | undefined {
  if (typeof value === 'number') return Number.isSafeInteger(value) ? String(value) : undefined;
  if (typeof value === 'bigint') return String(value);
  if (typeof value !== 'string' || !/^[0-9A-Za-z]+$/.test(value) || value === 'true' || value === 'false') return undefined;
  return /^\d+$/.test(value) ? value.replace(/^0+(?=\d)/, '') : value;
}

async function readTicketInventory(folder: TicketFolder, file: string, reader: Reader): Promise<void> {
  const data = await reader.read(file);
  if (!data) return;
  try {
    const parsed = reader.toml(data);
    const tables = ['entry', 'epic', 'initiative'].filter(key => Object.hasOwn(parsed, key));
    if (tables.length > 1 || tables.some(key => !Array.isArray(parsed[key]))) throw new Error('tickets.toml 須使用單一類型的原生 ticket table。');
    const rows = (parsed.entry ?? parsed.epic ?? parsed.initiative ?? []) as unknown[];
    const ids = new Set<string>();
    const entries: Record<string, unknown>[] = [];
    const epics = new Map<string, string>();
    for (const raw of rows) {
      const row = object(raw);
      const id = normalizedTicketId(row.id);
      if (!id || ids.has(id)) throw new Error('tickets.toml 包含無效或重複的 ID。');
      ids.add(id);
      if (tables[0] === 'entry') {
        if (!LEAF_TYPES.has(String(row.type)) || typeof row.title !== 'string' || !row.title.trim()) throw new Error('ticket 需要原生類型及標題。');
        entries.push(row);
      } else {
        if (typeof row.slug !== 'string' || !CONTAINER_NAME.test(row.slug)) throw new Error('子容器的 slug 無效。');
        if (tables[0] === 'epic') {
          if (!row.slug.startsWith('epic-') || epics.has(row.slug)) throw new Error('epic slug 無效或重複。');
          epics.set(row.slug, id);
        } else if (!row.slug.startsWith('initiative-')) throw new Error('initiative slug 無效。');
      }
    }
    folder.inventory = data;
    folder.entries = entries;
    folder.epics = epics;
  } catch (error) {
    reader.diagnostic('ticket-inventory-invalid', (error as Error).message, file);
  }
}

function readTickets(folder: TicketFolder, folders: Map<string, TicketFolder>, active: string | undefined, reader: Reader): BmadStoryProgress[] {
  const scope = path.basename(folder.directory) === 'tickets' ? path.dirname(folder.directory) : undefined;
  const parent = scope && path.basename(path.dirname(scope)) === 'tickets' ? path.dirname(path.dirname(scope)) : undefined;
  const parentInventory = parent ? folders.get(path.join(parent, 'tickets')) : undefined;
  const epicId = scope && parentInventory?.epics.get(path.basename(scope));
  const chooseParent = Boolean(epicId && parent && active === parent);
  const rows = new Map<string, TicketRow>();
  const rowFor = (key: string): TicketRow => {
    const row = rows.get(key) ?? { key, leaves: [], plans: [] };
    rows.set(key, row);
    return row;
  };
  for (const entry of folder.entries) {
    const id = normalizedTicketId(entry.id)!;
    const row = rowFor(`id:${id}`);
    row.title = entry.title as string;
    row.reference = chooseParent ? `${epicId}.${id}` : id;
  }
  for (const document of folder.documents) {
    if (!LEAF_TYPES.has(String(document.metadata.type))) continue;
    const id = scope ? normalizedTicketId(document.metadata.id) : undefined;
    const file = path.basename(document.path, '.md');
    const row = rowFor(id ? `id:${id}` : `file:${file}`);
    row.leaves.push(document);
    if (typeof document.metadata.title === 'string' && document.metadata.title) row.title = document.metadata.title;
    row.reference ??= id ? chooseParent ? `${epicId}.${id}` : id : file;
  }
  for (const document of folder.documents) {
    const ticket = document.metadata.ticket;
    if (ticket === undefined || ticket === '' || LEAF_TYPES.has(String(document.metadata.type))) continue;
    const id = normalizedTicketId(ticket);
    const row = (id ? rows.get(`id:${id}`) : undefined) ?? (typeof ticket === 'string' ? rows.get(`file:${ticket}`)
      ?? [...rows.values()].find(candidate => candidate.leaves.some(leaf => path.basename(leaf.path, '.md') === ticket)) : undefined);
    if (row) row.plans.push(document);
    else reader.diagnostic('ticket-plan-unmatched', '工作計畫引用的 ticket 不在同一個原生 ticket 目錄。', document.path);
  }
  const inventoryPath = folder.inventory ? path.join(folder.directory, 'tickets.toml') : undefined;
  return [...rows.values()].map(row => {
    const source = row.plans[0] ?? row.leaves[0];
    const file = source?.path ?? inventoryPath!;
    const conflict = row.leaves.length > 1 || row.plans.length > 1;
    const state = source && planStatus(file, source.metadata, reader);
    if (conflict) reader.diagnostic('ticket-association-conflict', '多份文件宣告同一個 ticket ID。', file);
    const nativeStatus = state && state.status !== 'error' ? state.nativeStatus : undefined;
    const status = conflict ? 'conflict' : state?.status === 'error' ? 'error'
      : nativeStatus ?? (row.plans.length ? 'needs-confirmation' : 'planned');
    const reason = conflict ? '多份原生文件宣告同一個 ticket，請核對原始檔案。'
      : status === 'planned' ? '已觀察到 ticket，尚未有明確的實作狀態。' : state!.reason;
    return {
      id: hash(`${folder.directory}\0${row.key}`), label: row.title ?? path.basename(file, '.md'), mode: 'ticket',
      path: file, inventoryPath, ticketRef: conflict || status === 'error' ? undefined : row.reference,
      ticketScope: chooseParent ? parent : scope, planPath: !conflict ? row.plans[0]?.path : undefined,
      ticketKey: row.key, fingerprint: hash(JSON.stringify([
        folder.inventory?.fingerprint, parentInventory?.inventory?.fingerprint,
        row.leaves.map(leaf => leaf.data.fingerprint), row.plans.map(plan => plan.data.fingerprint)
      ])),
      status, nativeStatus, stage: PLAN_STAGES[status], reason, observedAt: source?.data.observedAt ?? folder.inventory?.observedAt,
      association: conflict ? 'ambiguous' : status === 'error' ? 'unconfirmed' : 'confirmed'
    };
  });
}

function documentSkill(file: string, root: string, metadata: Record<string, unknown>): string | undefined {
  const name = path.basename(file);
  if (file === path.join(root, 'AGENTS.md')) return 'bmad-project-context';
  if (/^bmad-build-auto-result-.*\.md$/i.test(name) || Object.hasOwn(metadata, 'followup_review_recommended')) return 'bmad-build-auto';
  if (PLAN_NAME.test(name) && (BUILD_TYPE.has(String(metadata.type)) || Object.hasOwn(metadata, 'ticket'))) return 'bmad-build';
  if (CONTAINER_NAME.test(path.basename(file, '.md')) && path.basename(file, '.md') === path.basename(path.dirname(file))) return 'bmad-agent-po';
  if (/^epic-.+-retrospective\.md$/i.test(name)) return 'bmad-retrospective';
  const template = typeof metadata.template === 'string' ? metadata.template : path.parse(file).name;
  if (/^(?:brief|prfaq|opportunity)(?:-|$)|^(?:business-case|charter)$/.test(template)) return 'bmad-agent-analyst';
  if (/^prd(?:-|$)|^(?:brd|srs)$/.test(template)) return 'bmad-agent-pm';
  if (/^arch-|^(?:api-design|adr|decision-record|solution-design)$/.test(template)) return 'bmad-agent-architect';
  if (/^ux-|^(?:DESIGN|EXPERIENCE|brand-identity|design-direction)$/.test(template)) return 'bmad-agent-ux-designer';
  if (/^brainstorm/.test(template)) return 'bmad-brainstorming';
  if (/^party-/.test(template)) return 'bmad-party-mode';
  if (/^forge-/.test(template)) return 'bmad-forge-idea';
  if (/^research-/.test(template)) return 'bmad-deep-recon';
  if (/^walkthrough-/.test(template)) return 'bmad-walkthrough';
  return undefined;
}

function documentStatus(skill: string, metadata: Record<string, unknown>): Pick<BmadArtifact, 'status' | 'reason' | 'marker' | 'nativeStatus'> {
  const nativeStatus = typeof metadata.status === 'string' ? metadata.status : undefined;
  const marker = nativeStatus ? `status: ${nativeStatus}` : skill === 'bmad-retrospective' && typeof metadata.verdict === 'string' ? `verdict: ${metadata.verdict}` : undefined;
  if (nativeStatus === 'draft' || nativeStatus === 'in-progress') return { status: 'draft', nativeStatus, marker, reason: '原生文件仍在撰寫。' };
  if (nativeStatus === 'final' || skill === 'bmad-brainstorming' && nativeStatus === 'complete'
      || skill === 'bmad-agent-po' && nativeStatus === 'done') return { status: 'complete', nativeStatus, marker, reason: '原生文件已記錄完成。' };
  if (nativeStatus === 'dropped') return { status: 'dropped', nativeStatus, marker, reason: '原生文件已取消。' };
  return { status: 'needs-confirmation', nativeStatus, marker, reason: '原生文件缺少明確的完成狀態。' };
}
