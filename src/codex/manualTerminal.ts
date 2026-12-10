import { execFile } from 'node:child_process';
import { randomBytes, randomUUID } from 'node:crypto';
import type { Stats } from 'node:fs';
import { readlink, realpath, stat } from 'node:fs/promises';
import net from 'node:net';
import path from 'node:path';
import { promisify } from 'node:util';
import type * as VSCode from 'vscode';
import { insideStorage } from '../storage/ownedStorage';
import { GitLabReadCache } from '../api/gitLabReadCache';

interface ManualShellIntegration {
  executeCommand(commandLine: string): object;
}

interface ShellIntegrationEvents {
  onDidChangeTerminalShellIntegration?: VSCode.Event<{ terminal: VSCode.Terminal }>;
  onDidEndTerminalShellExecution?: VSCode.Event<{ terminal: VSCode.Terminal; execution: object; exitCode: number | undefined }>;
}

interface NativeLaunch {
  file: string;
  cwd: string;
  args: readonly string[];
  supervisedRequest?: string;
}

export type ManualCodexResult = { state: 'not-started' } | { state: 'exited'; code: number } | { state: 'unknown' };

export interface ManualCodexTerminal {
  terminal: VSCode.Terminal;
  signal: AbortSignal;
  requested: Promise<boolean>;
  completion: Promise<ManualCodexResult>;
  start(launch: NativeLaunch): void;
  reject(): void;
  close(): void;
}

const run = promisify(execFile);
const storePackageFamily = 'Microsoft.PowerShell_8wekyb3d8bbwe';
const storePackageName = /^Microsoft\.PowerShell_\d+\.\d+\.\d+\.\d+_[a-z0-9]+_[a-z0-9.-]*_8wekyb3d8bbwe$/i;
const versions = new GitLabReadCache(60_000, 16);

async function isSupportedPowerShell(file: string, signal?: AbortSignal): Promise<boolean> {
  const { stdout } = await run(file, ['--version'], { signal, windowsHide: true, timeout: 3_000, maxBuffer: 8_192 });
  const version = /\bPowerShell\s+(\d+)\.(\d+)\.\d+/.exec(stdout);
  return !!version && (+version[1] > 7 || +version[1] === 7 && +version[2] >= 3);
}

async function inaccessibleStoreAlias(candidate: string, root: string): Promise<string | undefined> {
  if (insideStorage(root, candidate)) return;
  try {
    const parent = path.dirname(candidate);
    if (path.relative(parent, await realpath(parent))) return;
    const target = await readlink(candidate);
    if (!/^[a-z]:[\\/]/i.test(target) || target.includes('\0') || insideStorage(root, target) ||
        path.basename(target).toLowerCase() !== 'pwsh.exe') return;
    const packageDirectory = path.dirname(target);
    if (!storePackageName.test(path.basename(packageDirectory))) return;
    const storeDirectory = path.dirname(packageDirectory);
    const roots = [process.env.ProgramW6432, process.env.ProgramFiles, process.env['ProgramFiles(x86)'], path.parse(target).root];
    if (!roots.some(directory => directory && path.isAbsolute(directory) &&
        !path.relative(path.join(directory, 'WindowsApps'), storeDirectory))) return;
    // Windows may deny metadata on the store payload but still allow the user alias to launch.
    if (await isSupportedPowerShell(candidate)) return candidate;
  } catch { /* Try another installation. */ }
}

async function installedPowerShell(candidate: string, root: string, storeAlias = false): Promise<string | undefined> {
  if (!path.isAbsolute(candidate) || path.basename(candidate).toLowerCase() !== 'pwsh.exe' || candidate.includes('\0')) return;
  let file: string, info: Stats;
  try {
    file = await realpath(candidate);
    if (insideStorage(root, file) || path.basename(file).toLowerCase() !== 'pwsh.exe') return;
    info = await stat(file);
  } catch (error) {
    if (storeAlias && process.platform === 'win32' && (error as NodeJS.ErrnoException).code === 'EACCES') {
      return inaccessibleStoreAlias(candidate, root);
    }
    return;
  }
  try {
    const supported = await versions.get(JSON.stringify([file, info.dev, info.ino, info.size, info.mtimeMs, info.ctimeMs]),
      signal => isSupportedPowerShell(file, signal));
    if (supported) return file;
  } catch { /* Try another installation. */ }
}

async function registeredPowerShell(): Promise<string | undefined> {
  const systemPowerShell = path.join(process.env.SystemRoot ?? 'C:\\Windows', 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe');
  const command = [
    '[Console]::OutputEncoding = [Text.UTF8Encoding]::new($false)',
    "$package = Get-AppxPackage -Name Microsoft.PowerShell -ErrorAction Stop | Where-Object PackageFamilyName -eq '" +
      storePackageFamily + "' | Select-Object -First 1",
    "if ($package.InstallLocation) { [Console]::WriteLine((Join-Path $package.InstallLocation 'pwsh.exe')) }"
  ].join('\n');
  try {
    const { stdout } = await promisify(execFile)(systemPowerShell, ['-NoLogo', '-NoProfile', '-NonInteractive', '-Command', command],
      { windowsHide: true, timeout: 5_000, maxBuffer: 8_192 });
    return stdout.trim() || undefined;
  } catch { return undefined; }
}

export async function resolveCodexPowerShell(configured: string, root: string): Promise<string> {
  const aliases = process.env.LOCALAPPDATA && path.join(process.env.LOCALAPPDATA, 'Microsoft', 'WindowsApps').toLowerCase();
  const storeAliases = aliases ? new Set([path.join(aliases, 'pwsh.exe'), path.join(aliases, storePackageFamily.toLowerCase(), 'pwsh.exe')]) : new Set<string>();
  const isStoreAlias = (file: string): boolean => path.isAbsolute(file) && storeAliases.has(path.normalize(file).toLowerCase());
  const search = (process.env.PATH ?? '').split(path.delimiter).map(value => value.replace(/^"|"$/g, '')).filter(value => path.isAbsolute(value));
  const programFiles = process.env.ProgramW6432 ?? process.env.ProgramFiles;
  if (programFiles && path.isAbsolute(programFiles)) search.push(path.join(programFiles, 'PowerShell', '7'));
  const candidates = configured ? [configured] : search.map(directory => path.join(directory, 'pwsh.exe'));
  const aliasCandidates: string[] = [];
  for (const candidate of new Set(candidates)) {
    if (isStoreAlias(candidate)) { aliasCandidates.push(candidate); continue; }
    const file = await installedPowerShell(candidate, root);
    if (file) return file;
  }
  // A Store alias can still resolve to an old executable during a registration update.
  if (!configured || aliasCandidates.length) {
    const registered = await registeredPowerShell();
    if (registered) {
      const file = await installedPowerShell(registered, root);
      if (file) return file;
    }
    for (const alias of aliasCandidates) {
      const file = await installedPowerShell(alias, root, true);
      if (file) return file;
    }
  }
  throw new Error('找不到可執行的 PowerShell 7.3 以上版本。請在使用者設定指定 gitlabWorkspace.codex.pwshPath。');
}

function initializeShell(onIntegration: NonNullable<ShellIntegrationEvents['onDidChangeTerminalShellIntegration']>,
  onExecutionEnd: NonNullable<ShellIntegrationEvents['onDidEndTerminalShellExecution']>,
  terminal: VSCode.Terminal & { shellIntegration?: ManualShellIntegration }, ready: Promise<void>, signal: AbortSignal,
  report?: (phase: string) => void): Promise<void> {
  return new Promise((resolve, reject) => {
    let sent = false;
    let finished = false;
    let execution: object | undefined;
    const finish = (error?: unknown) => {
      if (finished) return;
      finished = true;
      clearTimeout(timeout);
      integration.dispose();
      executionEnd.dispose();
      signal.removeEventListener('abort', cancelled);
      if (error) reject(error); else resolve();
    };
    const cancelled = () => finish(new Error('Codex CLI 工作終端已關閉。'));
    const start = () => {
      const shell = terminal.shellIntegration;
      if (finished || sent || !shell) return;
      sent = true;
      report?.('PowerShell 已連線，正在等候 Codex 啟動腳本回應…');
      try { execution = shell.executeCommand('& $env:GITLAB_WORKSPACE_CODEX_SCRIPT'); }
      catch (error) { finish(new Error('PowerShell 終端無法透過 Shell Integration 執行 Codex 啟動腳本。', { cause: error })); }
    };
    const timeout = setTimeout(() => finish(new Error(sent
      ? 'Codex 啟動腳本在 30 秒內未回應，請重新開啟工作終端。'
      : 'PowerShell 在 30 秒內未連接 VS Code Shell Integration，請檢查終端設定後重試。')), 30_000);
    const integration = onIntegration(event => { if (event.terminal === terminal) start(); });
    const executionEnd = onExecutionEnd(event => {
      if (event.terminal === terminal && execution === event.execution && event.exitCode) {
        finish(new Error(`Codex 啟動腳本結束（${event.exitCode}），請重新開啟工作終端。`));
      }
    });
    signal.addEventListener('abort', cancelled, { once: true });
    void ready.then(() => finish());
    if (signal.aborted) cancelled();
    else {
      report?.('正在等候 PowerShell Shell Integration…');
      terminal.show(true);
      start();
    }
  });
}

export async function openManualCodexTerminal(vscode: typeof VSCode, options: {
  cwd: string;
  powerShell: string;
  script: string;
  title?: string;
  beforeCreate?: () => void;
  report?: (phase: string) => void;
}): Promise<ManualCodexTerminal> {
  const window: typeof VSCode.window & ShellIntegrationEvents = vscode.window;
  if (process.platform !== 'win32' || vscode.env.remoteName) {
    throw new Error('等待 Enter 啟動 Codex CLI 需要本機 Windows 的 VS Code 視窗。');
  }
  const [major, minor] = vscode.version.split('.').map(Number);
  // Older hosts expose these event names as proposed APIs and throw on subscription.
  if (!(major > 1 || major === 1 && minor >= 93) || typeof window.onDidChangeTerminalShellIntegration !== 'function' ||
    typeof window.onDidEndTerminalShellExecution !== 'function') {
    throw new Error('等待 Enter 啟動 Codex CLI 需要支援 Terminal Shell Integration API 的 VS Code 1.93 以上版本。');
  }
  const shellPath = await resolveCodexPowerShell(options.powerShell, options.cwd);
  const pipe = 'glw-codex-' + randomUUID();
  // Windows pipe addresses can be enumerated. Authenticate with a separate secret.
  const nonce = randomBytes(24).toString('hex');
  const controller = new AbortController();
  let accept!: (value: boolean) => void;
  let complete!: (value: ManualCodexResult) => void;
  let acknowledge!: () => void;
  const requested = new Promise<boolean>(resolve => { accept = resolve; });
  const completion = new Promise<ManualCodexResult>(resolve => { complete = resolve; });
  const ready = new Promise<void>(resolve => { acknowledge = resolve; });
  let terminal: VSCode.Terminal | undefined;
  let closed: VSCode.Disposable | undefined;
  let client: net.Socket | undefined;
  let armed = false, launchSent = false, finished = false;
  let closeTimer: ReturnType<typeof setTimeout> | undefined;
  const connections = new Set<net.Socket>();

  const finish = (result: ManualCodexResult): void => {
    if (finished) return;
    finished = true;
    controller.abort();
    clearTimeout(closeTimer);
    closed?.dispose();
    if (server.listening) server.close();
    for (const socket of connections) socket.destroy();
    accept(false);
    complete(result);
  };
  const disconnected = () => finish({ state: launchSent ? 'unknown' : 'not-started' });
  const terminalClosed = () => {
    if (launchSent && !finished) {
      // A final child receipt can already be in transit when VS Code reports closure.
      closeTimer ??= setTimeout(disconnected, 1_000);
    } else disconnected();
  };

  const server = net.createServer(socket => {
    if (finished || client || connections.size >= 8) { socket.destroy(); return; }
    connections.add(socket);
    socket.on('error', () => socket.destroy());
    socket.setTimeout(5_000, () => socket.destroy());
    socket.once('close', () => {
      connections.delete(socket);
      if (client === socket) disconnected();
    });
    let input = '';
    socket.on('data', (chunk: Buffer) => {
      input += chunk.toString('ascii');
      if (input.length > 128) { socket.destroy(); return; }
      if (!input.includes('\n')) return;
      const line = input.replace(/\r?\n$/, '');
      input = '';
      if (!armed && line === 'ready ' + nonce) {
        socket.end();
        acknowledge();
      } else if (!client && armed && line === 'start ' + nonce && !terminal?.exitStatus) {
        client = socket;
        socket.setTimeout(0);
        server.close();
        for (const other of connections) if (other !== socket) other.destroy();
        accept(true);
      } else if (client === socket && launchSent) {
        const code = /^exit (-?\d{1,10})$/.exec(line);
        if (code) finish({ state: 'exited', code: Number(code[1]) });
        else if (line === 'not-started') finish({ state: 'not-started' });
        else socket.destroy();
      } else socket.destroy();
    });
  });
  server.on('error', disconnected);
  try {
    await new Promise<void>((resolve, reject) => {
      server.once('error', reject);
      server.listen('\\\\.\\pipe\\' + pipe, () => { server.removeListener('error', reject); resolve(); });
    });
    options.beforeCreate?.();
    terminal = window.createTerminal({
      name: options.title || 'Codex CLI 工作終端', cwd: options.cwd, shellPath, isTransient: true,
      env: { GITLAB_WORKSPACE_CODEX_SCRIPT: options.script, GITLAB_WORKSPACE_CODEX_PIPE: pipe, GITLAB_WORKSPACE_CODEX_NONCE: nonce },
      message: '請先在此終端開啟 Auto-Accept，再按 Enter 啟動 Codex。'
    });
    closed = window.onDidCloseTerminal(ended => { if (terminal === ended) terminalClosed(); });
    await initializeShell(window.onDidChangeTerminalShellIntegration, window.onDidEndTerminalShellExecution,
      terminal, ready, controller.signal, options.report);
    options.beforeCreate?.();
    controller.signal.throwIfAborted();
    armed = true;
    terminal.sendText('codex', false);
    const prepared = terminal;
    return {
      terminal: prepared, signal: controller.signal, requested, completion,
      start: launch => {
        if (!client?.writable || finished || launchSent || prepared.exitStatus) throw new Error('Codex CLI 工作終端已關閉。');
        client.write(JSON.stringify(launch) + '\n');
        launchSent = true;
      },
      reject: disconnected,
      close: () => {
        try { if (!prepared.exitStatus) prepared.dispose(); }
        finally { terminalClosed(); }
      }
    };
  } catch (error) {
    disconnected();
    try { terminal?.dispose(); } catch { /* Preserve the startup diagnostic. */ }
    throw error;
  }
}
