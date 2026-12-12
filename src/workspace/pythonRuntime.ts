import { execFile } from 'node:child_process';
import { AsyncLocalStorage } from 'node:async_hooks';
import { createHash } from 'node:crypto';
import { realpath, stat } from 'node:fs/promises';
import path from 'node:path';
import { promisify } from 'node:util';
import { insideStorage } from '../storage/ownedStorage';

const execFileAsync = promisify(execFile);

export interface PythonCommand {
  executable: string;
  args: string[];
}

export interface PythonRuntime extends PythonCommand {
  env: NodeJS.ProcessEnv;
  version: string;
}

export type PythonVersionProbe = (command: PythonCommand, env: NodeJS.ProcessEnv) => Promise<string>;

type PythonSelection = PythonCommand & { version: string };
type PythonResolutions = WeakMap<PythonVersionProbe, Map<string, Promise<PythonSelection>>>;
const inFlightResolutions: PythonResolutions = new WeakMap();
const resolutionScope = new AsyncLocalStorage<{ active: boolean; resolutions: PythonResolutions }>();

/** Share interpreter discovery only while one host action is still executing. */
export function withPythonRuntimeScope<T>(task: () => Promise<T>): Promise<T> {
  const scope = { active: true, resolutions: new WeakMap() as PythonResolutions };
  return resolutionScope.run(scope, async () => {
    try { return await task(); }
    finally {
      scope.active = false;
      scope.resolutions = new WeakMap();
    }
  });
}

function resolutionsFor(cache: PythonResolutions, probe: PythonVersionProbe): Map<string, Promise<PythonSelection>> {
  let values = cache.get(probe);
  if (!values) { values = new Map(); cache.set(probe, values); }
  return values;
}

export function pythonCommandCandidates(configuredPath: string, platform = process.platform): PythonCommand[] {
  const requested = configuredPath.trim() || 'python';
  const windows = platform === 'win32';
  const basename = windows ? path.win32.basename(requested) : path.basename(requested);
  const args = windows && /^py(?:\.exe)?$/i.test(basename) ? ['-3'] : [];
  const candidates: PythonCommand[] = [{ executable: requested, args }];
  if (windows && requested.toLocaleLowerCase('en-US') === 'python') {
    candidates.push({ executable: 'python3', args: [] }, { executable: 'py', args: ['-3'] });
  }
  const seen = new Set<string>();
  return candidates.filter((candidate) => {
    const key = candidate.executable.toLocaleLowerCase('en-US');
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}

export function pythonUtf8Environment(environment: NodeJS.ProcessEnv = process.env): NodeJS.ProcessEnv {
  return { ...environment, PYTHONUTF8: '1', PYTHONIOENCODING: 'utf-8' };
}

async function probePythonVersion(command: PythonCommand, env: NodeJS.ProcessEnv): Promise<string> {
  const result = await execFileAsync(command.executable, [...command.args, '--version'], {
    encoding: 'utf8',
    env,
    timeout: 10_000,
    windowsHide: true
  });
  return `${result.stdout} ${result.stderr}`;
}

export async function resolvePythonRuntime(
  configuredPath: string,
  platform = process.platform,
  environment: NodeJS.ProcessEnv = process.env,
  versionProbe: PythonVersionProbe = probePythonVersion
): Promise<PythonRuntime> {
  const env = pythonUtf8Environment(environment);
  const key = createHash('sha256').update(JSON.stringify([configuredPath.trim(), platform,
    Object.entries(env).sort(([first], [second]) => first.localeCompare(second))])).digest('hex');
  const scope = resolutionScope.getStore();
  const scoped = scope?.active ? resolutionsFor(scope.resolutions, versionProbe) : undefined;
  const pending = resolutionsFor(inFlightResolutions, versionProbe);
  let task = scoped?.get(key) ?? pending.get(key);
  if (!task) {
    task = discoverPythonRuntime(configuredPath, platform, env, versionProbe);
    pending.set(key, task);
    const current = task;
    const remove = () => { if (pending.get(key) === current) pending.delete(key); };
    void task.then(remove, remove);
  }
  if (scoped && !scoped.has(key)) {
    scoped.set(key, task);
    const current = task;
    void task.catch(() => { if (scoped.get(key) === current) scoped.delete(key); });
  }
  const selected = await task;
  return { ...selected, args: [...selected.args], env };
}

async function discoverPythonRuntime(configuredPath: string, platform: NodeJS.Platform,
  env: NodeJS.ProcessEnv, versionProbe: PythonVersionProbe): Promise<PythonSelection> {
  for (const command of pythonCommandCandidates(configuredPath, platform)) {
    try {
      const version = await versionProbe(command, env);
      const parsed = /Python\s+(\d+)\.(\d+)/.exec(version);
      if (!parsed || Number(parsed[1]) < 3 || (Number(parsed[1]) === 3 && Number(parsed[2]) < 11)) continue;
      return { ...command, version: `Python ${parsed[1]}.${parsed[2]}` };
    } catch {
      // Try the next supported Windows launcher only when the default command is unavailable.
    }
  }
  throw new Error('需要 Python 3.11+ 才能安裝工具 Release。請確認 gitlabWorkspace.pythonPath，並確認 Windows 已安裝 Python 或 Python launcher。');
}

/** Resolve launchers such as py -3 to the interpreter the Chat should execute. */
export async function resolvePythonExecutable(configuredPath: string): Promise<PythonCommand> {
  const runtime = await resolvePythonRuntime(configuredPath);
  try {
    const result = await execFileAsync(runtime.executable, [...runtime.args, '-X', 'utf8', '-I', '-B', '-c',
      'import json, sys; print(json.dumps([sys.executable, sys.version_info[:2]]))'],
    { env: runtime.env, encoding: 'utf8', timeout: 10_000, windowsHide: true });
    const value: unknown = JSON.parse(result.stdout);
    if (!Array.isArray(value) || typeof value[0] !== 'string' || !path.isAbsolute(value[0]) ||
        !Array.isArray(value[1]) || !Number.isInteger(value[1][0]) || !Number.isInteger(value[1][1]) ||
        value[1][0] < 3 || value[1][0] === 3 && value[1][1] < 11 || !(await stat(value[0])).isFile()) throw new Error();
    return { executable: value[0], args: [] };
  } catch {
    throw new Error('無法解析 Python 3.11+ 的實際執行檔；請檢查 gitlabWorkspace.pythonPath。');
  }
}

/** Choose a concrete interpreter before any process is started with the source as its working directory. */
export async function resolveBaPythonRuntime(configuredPath: string, root: string, trustedCwd: string): Promise<PythonRuntime> {
  const resolved = new Map<string, string>();
  const outsideSource = async (file: string): Promise<string> => {
    if (!path.isAbsolute(file)) throw new Error('Python 路徑須為絕對路徑。');
    const physical = await realpath(file);
    if (insideStorage(root, physical) || !(await stat(physical)).isFile()) throw new Error('Python 執行檔須位於 BA 來源外。');
    return physical;
  };
  const python = await resolvePythonRuntime(configuredPath, process.platform, process.env, async (command, env) => {
    const program = command.executable;
    const searchPath = Object.entries(env).find(([key]) => key.toLowerCase() === 'path')?.[1] ?? '';
    const suffix = process.platform === 'win32' && !path.extname(program) ? '.exe' : '';
    const candidates = path.isAbsolute(program) ? [program] : path.basename(program) === program
      ? searchPath.split(path.delimiter).map(folder => folder.replace(/^"(.*)"$/, '$1')).filter(path.isAbsolute)
        .map(folder => path.join(folder, program + suffix)) : [];
    for (const file of candidates) {
      try {
        const launcher = await outsideSource(file);
        const result = await execFileAsync(launcher, [...command.args, '-X', 'utf8', '-I', '-B', '-c',
          'import json, sys; print(json.dumps([sys.executable, sys.version.split()[0]]))'],
        { cwd: trustedCwd, env, encoding: 'utf8', timeout: 10_000, windowsHide: true });
        const [executable, version] = JSON.parse(result.stdout) as [string, string];
        resolved.set(program, await outsideSource(executable));
        return `Python ${version}`;
      } catch { /* Try the next absolute interpreter outside the source. */ }
    }
    return '';
  });
  return { ...python, executable: resolved.get(python.executable)!, args: [] };
}
