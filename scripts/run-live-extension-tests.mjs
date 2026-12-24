import { execFileSync, spawn } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync, existsSync, rmSync } from 'node:fs';
import { createHash } from 'node:crypto';
import net from 'node:net';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { runTests } from '@vscode/test-electron';
import { fileURLToPath } from 'node:url';
import { compareLiveBenchmarks } from './live-benchmark-comparison.mjs';
import { sameFilesystemPath, createLiveTestProfile, reserveEvidenceDirectory, evidenceRuns } from './live-test-paths.mjs';
import { liveEnvironments } from './live-environments.mjs';
import acceptanceFixture from './live-acceptance-fixture.cjs';
import { setupLocal20 } from './live-validation.mjs';
import RELEASE_TARGET from '../release-target.json' with { type: 'json' };

const { acceptancePaths, assertAcceptanceTarget, readAcceptanceManifest, assertAcceptanceReport } = acceptanceFixture;

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const STATE = path.join(ROOT, '.gitlab-workspace-validation');
let EVIDENCE;
const TEST_PROFILE_ROOT = path.join(tmpdir(), 'gitlab-workspace-vscode-test');
const PACKAGE = JSON.parse(readFileSync(path.join(ROOT, 'package.json'), 'utf8'));
let validatedVSCodeVersion;
const configuredEnvironments = liveEnvironments();
const ENVS = {
  current: { ...configuredEnvironments.current, group: 'grp-sn-maint/gitlab-workspace-live-validation/demo', port: 9342 }
};

function option(name, fallback) {
  const index = process.argv.indexOf(name);
  return index < 0 ? fallback : process.argv[index + 1];
}

function environmentKeys() {
  const selection = option('--environment', 'current');
  if (selection !== 'current') throw new Error('Use --environment current.');
  const keys = [selection];
  return keys;
}

function verifyVsCodeExecutable() {
  const configuredPath = process.env.VSCODE_EXECUTABLE_PATH || path.join(process.env.LOCALAPPDATA ?? '', 'Programs', 'Microsoft VS Code', 'Code.exe');
  const executable = configuredPath.toLocaleLowerCase('en-US').endsWith('.cmd')
    ? path.resolve(path.dirname(configuredPath), '..', 'Code.exe') : configuredPath;
  const actual = execFileSync('powershell.exe', [
    '-NoLogo', '-NoProfile', '-NonInteractive', '-Command',
    '(Get-Item -LiteralPath $env:GLW_VSCODE_VERSION_PATH).VersionInfo.ProductVersion'
  ], {
    encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'], windowsHide: true,
    env: { ...process.env, GLW_VSCODE_VERSION_PATH: executable }
  }).trim().split(/\r?\n/)[0];
  if (process.argv.includes('--local-git-gui')) {
    const version = /^(\d+)\.(\d+)\.\d+$/.exec(actual);
    if (!version || Number(version[1]) < 1 || Number(version[1]) === 1 && Number(version[2]) < 90) throw new Error(`Local Git GUI tests require VS Code 1.90 or newer; found ${actual || 'no readable installation'}. Set VSCODE_EXECUTABLE_PATH to Code.exe.`);
  } else {
    const expected = option('--vscode-version', RELEASE_TARGET.vscode);
    if (!/^1\.(\d+)\.\d+$/.test(expected) || Number(expected.split('.')[1]) < 90) throw new Error('--vscode-version must be an explicit supported VS Code version.');
    if (actual !== expected) throw new Error(`Live Extension Host tests require VS Code ${expected}; found ${actual}.`);
  }
  validatedVSCodeVersion = actual;
  return executable;
}

async function freePort(preferred) {
  for (let port = preferred; port < preferred + 50; port++) {
    const server = net.createServer();
    const available = await new Promise((resolve) => server.once('error', () => resolve(false)).listen(port, '127.0.0.1', () => server.close(() => resolve(true))));
    if (available) return port;
  }
  throw new Error('Could not allocate an isolated local CDP port.');
}

async function waitForCdp(port, timeoutMs = 30_000) {
  const started = performance.now();
  while (performance.now() - started < timeoutMs) {
    try {
      const response = await fetch(`http://127.0.0.1:${port}/json/version`);
      if (response.ok) return { startedMs: Number((performance.now() - started).toFixed(2)), details: await response.json() };
    } catch { /* the isolated Extension Host has not opened its CDP port yet */ }
    await new Promise((resolve) => setTimeout(resolve, 50));
  }
  throw new Error(`VS Code did not open its local CDP endpoint on port ${port} within ${timeoutMs} ms.`);
}

async function waitForCdpClosed(port, timeoutMs = 10_000) {
  const started = Date.now();
  while (Date.now() - started < timeoutMs) {
    try {
      const response = await fetch(`http://127.0.0.1:${port}/json/version`);
      if (!response.ok) return true;
    } catch { return true; }
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
  return false;
}

function preparePackagedExtension(overridePath, expectedVersion = PACKAGE.version) {
  const vsix = overridePath ? path.resolve(overridePath) : path.join(ROOT, 'dist', `${PACKAGE.name}-${PACKAGE.version}.vsix`);
  if (!existsSync(vsix)) throw new Error(`Build ${path.relative(ROOT, vsix)} before running live Extension Host tests.`);
  const bytes = readFileSync(vsix);
  const digest = createHash('sha256').update(bytes).digest('hex');
  mkdirSync(TEST_PROFILE_ROOT, { recursive: true });
  const unpackRoot = mkdtempSync(path.join(TEST_PROFILE_ROOT, 'live-vsix-' + expectedVersion + '-' + digest.slice(0, 12) + '-'));
  const extractedRoot = path.join(unpackRoot, 'extracted');
  const extensionPath = path.join(extractedRoot, 'extension');
  const isolatedVsix = path.join(unpackRoot, 'package.vsix');
  try {
    writeFileSync(isolatedVsix, bytes, { flag: 'wx' });
    execFileSync(process.execPath, [path.join(ROOT, 'scripts', 'run-python.mjs'), path.join(ROOT, 'scripts', 'verify-vsix.py'),
      '--extract', isolatedVsix, extractedRoot, digest], { encoding: 'utf8', windowsHide: true });
    const extracted = JSON.parse(readFileSync(path.join(extensionPath, 'package.json'), 'utf8'));
    if (extracted.publisher !== PACKAGE.publisher || extracted.name !== PACKAGE.name || extracted.version !== expectedVersion) {
      throw new Error(`The packaged VSIX does not match ${PACKAGE.publisher}.${PACKAGE.name} version ${expectedVersion}.`);
    }
    return { extensionPath, unpackRoot, isolatedVsix, version: extracted.version, vsix: path.relative(ROOT, vsix).replaceAll(path.sep, '/'), sha256: digest };
  } catch (error) {
    removeOwnedTestDirectory(unpackRoot);
    throw error;
  }
}

function readTestReport(reportFile) {
  try { return JSON.parse(readFileSync(reportFile, 'utf8')); }
  catch { throw new Error('The live Extension Host did not write a validation report.'); }
}

function safeError(error) {
  const names = [...Object.values(ENVS).map(config => config.tokenName), 'GLW_ACCEPTANCE_SANDBOX_TOKEN'];
  return names.reduce((message, name) => {
    const token = process.env[name];
    return token ? message.split(token).join('[redacted]') : message;
  }, error instanceof Error ? error.message : 'Live Extension Host validation failed.');
}

function classifyLiveStatus(error) {
  const message = error instanceof Error ? error.message : String(error);
  return /timed out|fetch failed|ECONNREFUSED|network error|set GLW_(?:CURRENT|ACCEPTANCE_SANDBOX)_TOKEN|no (?:demo|load|local20) fixture manifest|fixture manifest.*does not match/i.test(message)
    ? 'BLOCKED' : 'FAIL';
}

function percentile(values, fraction) {
  const sorted = [...values].sort((left, right) => left - right);
  return sorted.length ? sorted[Math.min(sorted.length - 1, Math.ceil(sorted.length * fraction) - 1)] : null;
}

function removeOwnedTestDirectory(target) {
  const resolved = path.resolve(target);
  const relative = path.relative(TEST_PROFILE_ROOT, resolved);
  const name = path.basename(resolved);
  if (!relative || relative.startsWith(`..${path.sep}`) || path.isAbsolute(relative) || !/^(live-|extensions-)/.test(name)) {
    throw new Error('Refusing to remove a path outside this run’s isolated VS Code test directories.');
  }
  try {
    rmSync(resolved, { recursive: true, force: true, maxRetries: 4, retryDelay: 500 });
  } catch (error) {
    if (process.platform !== 'win32' || !['EPERM', 'EACCES'].includes(error?.code)) throw error;
    const principal = execFileSync('whoami', [], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'], windowsHide: true }).trim();
    if (!/^[\w.-]+\\[\w.$-]+$/.test(principal)) throw error;
    execFileSync('icacls', [resolved, '/grant', `${principal}:(OI)(CI)F`, '/T', '/C'], { stdio: 'ignore', windowsHide: true });
    rmSync(resolved, { recursive: true, force: true, maxRetries: 3, retryDelay: 500 });
  }
}

function readLiveFixture(key, args) {
  const config = ENVS[key];
  if (args.fixture === 'acceptance') {
    assertAcceptanceTarget(key, config.url, config.version);
    const locations = acceptancePaths(ROOT, args.runId);
    const manifest = readAcceptanceManifest(ROOT, args.runId);
    return { fixtureManifest: locations.manifest, checkoutRoot: manifest.checkoutRoot, groupPath: manifest.group.fullPath };
  }
  if (args.fixture === 'local20') {
    const fixtureManifest = path.join(STATE, 'runs', args.runId, `${key}-local20.json`);
    let manifest;
    if (!existsSync(fixtureManifest)) setupLocal20(args.runId);
    try { manifest = JSON.parse(readFileSync(fixtureManifest, 'utf8')); }
    catch { throw new Error(`No local20 fixture manifest exists for ${key}; prepare it with scripts/live-validation.mjs setup-local20 --run-id ${args.runId}.`); }
    const expectedGroupPath = `local-validation/local20-${args.runId}`;
    const expectedWorkspace = path.resolve(STATE, 'workspaces', key, args.runId, 'local20');
    const checkoutRoot = path.resolve(manifest.checkoutRoot ?? '');
    if (manifest.schema !== 'GitLabWorkspaceLocal20Fixture/v1' || manifest.phase !== 'ready' || manifest.environment !== key || manifest.runId !== args.runId ||
        manifest.group?.fullPath !== expectedGroupPath || !sameFilesystemPath(checkoutRoot, expectedWorkspace) ||
        manifest.resources?.projects?.length !== 20 || JSON.stringify(manifest.targetCounts) !== JSON.stringify({ projects: 20 })) {
      throw new Error('The local20 manifest does not match this exact run and repository inventory.');
    }
    const marker = path.join(checkoutRoot, '.gitlab-workspace-local20-owner.json');
    if (!existsSync(marker) || readFileSync(marker, 'utf8') !== manifest.ownerMarker) throw new Error('The local20 workspace ownership differs from its manifest.');
    return { fixtureManifest, checkoutRoot, groupPath: manifest.group.fullPath };
  }
  const demo = args.fixture === 'demo';
  const fixtureManifest = path.join(STATE, 'runs', demo ? 'demo' : args.runId, `${key}-${demo ? 'retained' : 'load'}.json`);
  let manifest;
  try { manifest = JSON.parse(readFileSync(fixtureManifest, 'utf8')); }
  catch { throw new Error(`No ${args.fixture} fixture manifest exists for ${key}; prepare it with scripts/live-validation.mjs first.`); }
  if (manifest.environment !== key || (args.fixture === 'load' && (manifest.runId !== args.runId || manifest.schema !== 'GitLabWorkspaceLiveFixture/v2'))) {
    throw new Error(`The ${args.fixture} fixture manifest for ${key} does not match this run.`);
  }
  const expectedGroupPath = demo ? config.group : `grp-sn-maint/performance-${args.runId}`;
  const expectedWorkspace = path.resolve(STATE, 'workspaces', key, ...(demo ? ['demo'] : [args.runId, 'performance']));
  const checkoutRoot = path.resolve(manifest.checkoutRoot ?? path.join(STATE, 'workspaces', key, 'demo'));
  if (!sameFilesystemPath(checkoutRoot, expectedWorkspace) || manifest.group?.fullPath !== expectedGroupPath) {
    throw new Error('The fixture Group path or workspace does not match this exact environment and run.');
  }
  const expectedProjectCount = demo ? 3 : 20;
  if (manifest.resources?.projects?.length !== expectedProjectCount || (args.fixture === 'load' &&
    JSON.stringify(manifest.targetCounts) !== JSON.stringify({ projects: 20, issues: 500, mergeRequests: 50, graphNodes: 200 }))) {
    throw new Error(`The ${args.fixture} manifest does not contain its exact expected fixture inventory.`);
  }
  return { fixtureManifest, checkoutRoot, groupPath: manifest.group.fullPath };
}

function launchStartupDiagnostic(executable, packageInfo, { userData, extensions }, checkoutRoot, port, env) {
  const driver = path.join(userData, 'startup-diagnostic-extension');
  mkdirSync(driver, { recursive: true });
  writeFileSync(path.join(driver, 'package.json'), JSON.stringify({
    name: 'gitlab-workspace-startup-diagnostic', publisher: 'local-test', version: '0.0.0', engines: { vscode: '^1.90.0' },
    main: './extension.cjs', activationEvents: ['onStartupFinished']
  }));
  const entry = path.join(ROOT, 'out', 'test', 'extension', 'liveStartupDiagnostic.js');
  writeFileSync(path.join(driver, 'extension.cjs'),
    `exports.activate = () => require(${JSON.stringify(entry)}).runStartupDiagnostic(require('vscode'));\n`);
  // VS Code's --extensionTestsPath uses in-memory storage. A normal desktop profile persists SecretStorage and workspace state.
  return new Promise((resolve, reject) => {
    const child = spawn(executable, [checkoutRoot, '--new-window', `--user-data-dir=${userData}`, `--extensions-dir=${extensions}`,
      `--extensionDevelopmentPath=${packageInfo.extensionPath}`, `--extensionDevelopmentPath=${driver}`, `--remote-debugging-port=${port}`,
      `--shared-data-dir=${path.join(userData, 'shared-data')}`, '--skip-welcome', '--skip-release-notes', '--disable-updates', '--disable-workspace-trust'],
    { env: { ...process.env, ...env }, stdio: 'inherit', timeout: 210_000 });
    child.once('error', reject);
    child.once('exit', (code, signal) => code === 0 ? resolve() : reject(new Error(`VS Code startup diagnostic exited with ${code ?? signal}.`)));
  });
}

async function runOne(key, round, args, executable, packageInfo) {
  const config = ENVS[key];
  const tokenName = args.fixture === 'acceptance' ? 'GLW_ACCEPTANCE_SANDBOX_TOKEN' : config.tokenName;
  const token = args.fixture === 'local20' ? `local20-synthetic-${args.runId}` : process.env[tokenName];
  if (!token) throw new Error(`Set ${tokenName} in the parent process environment before running live tests.`);
  const { fixtureManifest, checkoutRoot, groupPath } = readLiveFixture(key, args);
  const profileId = `${key}-${round}-${process.pid}-${Date.now()}`;
  const profile = createLiveTestProfile(TEST_PROFILE_ROOT, profileId, !!process.env.VSCODE_PORTABLE);
  const { userData, extensions } = profile;
  mkdirSync(userData, { recursive: true });
  mkdirSync(extensions, { recursive: true });
  const settingsDirectory = path.join(userData, 'User');
  mkdirSync(settingsDirectory, { recursive: true });
  writeFileSync(path.join(settingsDirectory, 'settings.json'), JSON.stringify({
    'git.enabled': true,
    'git.autoRepositoryDetection': true,
    'git.openRepositoryInParentFolders': 'never',
    'git.useIntegratedAskPass': false,
    'extensions.autoCheckUpdates': false,
    'update.mode': 'none',
    'workbench.startupEditor': 'none'
  }, null, 2));
  const port = await freePort(config.port);
  const reportStem = `${key}-extension-${args.label ? args.label + '-' : ''}${String(round).padStart(2, '0')}`;
  const reportFile = path.join(EVIDENCE, `${reportStem}.json`);
  const env = {
    ...profile.environment,
    // The fixture is under the development checkout, but its Git commands must only see fixture repositories.
    ...(['acceptance', 'local20'].includes(args.fixture) ? { GIT_CEILING_DIRECTORIES: path.dirname(checkoutRoot) } : {}),
    ...(args.fixture === 'load' ? { GITLAB_WORKSPACE_RUNTIME_DIR: path.join(userData, 'gitlab-runtime') } : {}),
    ELECTRON_RUN_AS_NODE: undefined,
    GLW_CURRENT_TOKEN: undefined,
    GLW_LIVE_ENVIRONMENT: key,
    GLW_LIVE_BASE_URL: config.url,
    GLW_LIVE_EXPECTED_GITLAB_VERSION: config.version,
    GLW_LIVE_TOKEN: args.startupDiagnostic === 'resume' ? undefined : token,
    GLW_LIVE_MANIFEST: fixtureManifest,
    GLW_LIVE_GROUP_PATH: groupPath,
    GLW_LIVE_FIXTURE: args.fixture,
    GLW_LIVE_LOCAL_FIXTURE: args.fixture === 'local20' ? '1' : undefined,
    GLW_LIVE_RUN_ID: args.runId,
    GLW_LIVE_COLD_STARTED_AT: String(Date.now()),
    GLW_LIVE_WORKSPACE_ROOT: checkoutRoot,
    GLW_LIVE_CDP_PORT: String(port),
    GLW_LIVE_REPORT: reportFile,
    GLW_LIVE_VSCODE_VERSION: validatedVSCodeVersion,
    GLW_LIVE_GIT_GUI: args.gitGui ? '1' : '0',
    GLW_LIVE_BENCHMARK: args.benchmark ? '1' : '0',
    GLW_LIVE_BENCHMARK_BASELINE: args.baseline && !args.paired ? '1' : '0',
    GLW_LIVE_HEAP_DIAGNOSTIC: args.heapDiagnostic ? '1' : '0',
    GLW_LIVE_STARTUP_DIAGNOSTIC: args.startupDiagnostic,
    GLW_LIVE_PRIME_PROFILE: undefined,
    GLW_LIVE_ROUND: String(round),
    GLW_LIVE_EXPECTED_VERSION: packageInfo.version,
    GLW_LIVE_VSIX: packageInfo.vsix,
    GLW_LIVE_VSIX_SHA256: packageInfo.sha256,
    GLW_RUN_ID: args.runId
  };
  const launch = (extensionTestsEnv) => args.startupDiagnostic
    ? launchStartupDiagnostic(executable, packageInfo, profile, checkoutRoot, port, extensionTestsEnv)
    : runTests({
    vscodeExecutablePath: executable,
    extensionDevelopmentPath: packageInfo.extensionPath,
    extensionTestsPath: path.join(ROOT, 'scripts', 'live-extension-test-entry.cjs'),
    launchArgs: [checkoutRoot, `--user-data-dir=${userData}`, `--extensions-dir=${extensions}`, `--shared-data-dir=${path.join(userData, 'shared-data')}`,
      `--remote-debugging-port=${port}`, '--skip-welcome', '--skip-release-notes'],
    extensionTestsEnv
  });
  try {
    if (args.startupDiagnostic === 'resume') {
      const primeReportFile = reportFile.replace(/\.json$/, '-primed.json');
      await launch({ ...env, GLW_LIVE_TOKEN: token, GLW_LIVE_PRIME_PROFILE: '1', GLW_LIVE_REPORT: primeReportFile });
      const primed = readTestReport(primeReportFile);
      if (primed.status !== 'PASS' || primed.priming !== true) throw new Error(primed.error ?? 'The startup profile was not prepared.');
      if (!await waitForCdpClosed(port, 15_000)) throw new Error('The login preparation profile did not close before measurement.');
    }
    const cold = waitForCdp(port);
    const [coldResult] = await Promise.all([cold, launch({ ...env, GLW_LIVE_COLD_STARTED_AT: String(Date.now()) })]);
    const report = readTestReport(reportFile);
    if (args.startupDiagnostic && report.status !== 'PASS') throw new Error(report.error ?? 'The startup diagnostic did not pass.');
    if (args.fixture === 'acceptance') assertAcceptanceReport(report);
    const sample = { ...report, coldStartToCdpMs: coldResult.startedMs, cdpBrowser: coldResult.details.Browser };
    // Persist the browser identity before deleting the profile, even if Windows delays cleanup.
    writeFileSync(reportFile, `${JSON.stringify(sample, null, 2)}\n`, 'utf8');
    return sample;
  } catch (error) {
    let recorded;
    try { recorded = JSON.parse(readFileSync(reportFile, 'utf8')); } catch { recorded = undefined; }
    const message = recorded?.error ?? safeError(error);
    const failure = {
      ...recorded,
      schema: 'GitLabWorkspaceLiveExtensionEvidence/v1', generatedAt: new Date().toISOString(),
      environment: key, baseUrl: config.url, expectedGitLabVersion: config.version,
      vscodeVersion: validatedVSCodeVersion, testedArtifact: { vsix: packageInfo.vsix, sha256: packageInfo.sha256 },
      status: recorded?.status === 'FAIL' || recorded?.status === 'BLOCKED' ? recorded.status : classifyLiveStatus(error), error: message
    };
    writeFileSync(path.join(EVIDENCE, `${reportStem}-failure.json`), `${JSON.stringify(failure, null, 2)}\n`, 'utf8');
    throw new Error(message, { cause: error });
  } finally {
    const cdpClosed = await waitForCdpClosed(port, 15_000);
    // eslint-disable-next-line no-unsafe-finally -- Cleanup failures must surface before unsafe recovery or deletion.
    if (!cdpClosed) throw new Error(`VS Code is still serving CDP on port ${port}; preserving its isolated test profile.`);
    for (const target of profile.cleanupPaths) removeOwnedTestDirectory(target);
  }
}

function createLocalGitGuiFixture() {
  const fixtureRoot = mkdtempSync(path.join(TEST_PROFILE_ROOT, 'live-git-fixture-'));
  const source = path.join(fixtureRoot, 'seed', 'service');
  const workspaceRoot = path.join(fixtureRoot, 'demo');
  const repository = path.join(workspaceRoot, 'service');
  const workspaceFile = path.join(fixtureRoot, 'local-git-gui.code-workspace');
  const bareRemote = path.join(fixtureRoot, 'remote', 'service.git');
  mkdirSync(source, { recursive: true });
  execFileSync('git', ['init', '-b', 'main'], { cwd: source, stdio: 'ignore', windowsHide: true });
  execFileSync('git', ['config', 'user.name', 'GitLab Workspace Validation'], { cwd: source, stdio: 'ignore', windowsHide: true });
  execFileSync('git', ['config', 'user.email', 'gitlab-workspace-validation@localhost'], { cwd: source, stdio: 'ignore', windowsHide: true });
  execFileSync('git', ['config', 'commit.gpgSign', 'false'], { cwd: source, stdio: 'ignore', windowsHide: true });
  writeFileSync(path.join(source, 'README.md'), '# Isolated Git GUI validation fixture\n', 'utf8');
  writeFileSync(path.join(source, 'service.ts'), 'export const health = () => ({ ok: true });\n', 'utf8');
  execFileSync('git', ['add', 'README.md', 'service.ts'], { cwd: source, stdio: 'ignore', windowsHide: true });
  execFileSync('git', ['commit', '-m', 'Add minimal validation fixture'], { cwd: source, stdio: 'ignore', windowsHide: true });
  mkdirSync(path.dirname(repository), { recursive: true });
  mkdirSync(path.dirname(bareRemote), { recursive: true });
  execFileSync('git', ['clone', '--bare', '--no-hardlinks', source, bareRemote], { stdio: 'ignore', windowsHide: true });
  execFileSync('git', ['clone', '--branch', 'main', bareRemote, repository], { stdio: 'ignore', windowsHide: true });
  execFileSync('git', ['config', 'user.name', 'GitLab Workspace Validation'], { cwd: repository, stdio: 'ignore', windowsHide: true });
  execFileSync('git', ['config', 'user.email', 'gitlab-workspace-validation@localhost'], { cwd: repository, stdio: 'ignore', windowsHide: true });
  execFileSync('git', ['config', 'commit.gpgSign', 'false'], { cwd: repository, stdio: 'ignore', windowsHide: true });
  // updateWorkspaceFolders may restart the Extension Host when a single-folder
  // window becomes a multi-folder workspace. Start inside a workspace container
  // so the native Diff suite can add and restore its isolated repository safely.
  writeFileSync(workspaceFile, JSON.stringify({ folders: [{ path: repository }] }, null, 2), 'utf8');
  return { fixtureRoot, workspaceRoot, workspaceFile, repository, source };
}

async function runLocalGitGui(executable, packageInfo, nativeConfirmation = false) {
  const fixture = createLocalGitGuiFixture();
  const profileId = `local-git-gui-${process.pid}-${Date.now()}`;
  const profile = createLiveTestProfile(TEST_PROFILE_ROOT, profileId, !!process.env.VSCODE_PORTABLE);
  const networkRuntime = mkdtempSync(path.join(TEST_PROFILE_ROOT, 'live-git-runtime-'));
  const { userData, extensions } = profile;
  const logs = path.join(userData, 'logs');
  const port = await freePort(9343);
  const reportFile = path.join(EVIDENCE, nativeConfirmation ? 'git-gui-local-native.json' : 'git-gui-local.json');
  rmSync(reportFile, { force: true });
  mkdirSync(userData, { recursive: true });
  mkdirSync(extensions, { recursive: true });
  const settingsDirectory = path.join(userData, 'User');
  mkdirSync(settingsDirectory, { recursive: true });
  writeFileSync(path.join(settingsDirectory, 'settings.json'), JSON.stringify({
    'git.enabled': true,
    'git.autoRepositoryDetection': true,
    'git.openRepositoryInParentFolders': 'never',
    'git.useIntegratedAskPass': false,
    'git.autofetch': false,
    'window.dialogStyle': 'custom',
    'extensions.autoCheckUpdates': false,
    'update.mode': 'none'
  }, null, 2));
  mkdirSync(path.join(EVIDENCE, 'screenshots'), { recursive: true });
  const env = {
    ...profile.environment,
    ELECTRON_RUN_AS_NODE: undefined,
    GITLAB_WORKSPACE_RUNTIME_DIR: networkRuntime,
    GLW_LOCAL_GIT_GUI: '1',
    GLW_LOCAL_GIT_GUI_NATIVE_CONFIRM: nativeConfirmation ? '1' : undefined,
    GLW_LOCAL_GIT_GUI_REPORT: reportFile,
    GLW_LOCAL_GIT_GUI_LOG_ROOT: logs,
    GLW_LOCAL_VSCODE_EXPECTED_VERSION: validatedVSCodeVersion,
    GLW_LIVE_WORKSPACE_ROOT: fixture.repository,
    GLW_LIVE_CDP_PORT: String(port),
    GLW_LIVE_EXPECTED_VERSION: PACKAGE.version,
    GLW_LIVE_VSIX: packageInfo.vsix,
    GLW_LIVE_VSIX_SHA256: packageInfo.sha256,
    GLW_RUN_ID: `local-git-gui-${Date.now()}`
  };
  const launch = runTests({
    vscodeExecutablePath: executable,
    extensionDevelopmentPath: packageInfo.extensionPath,
    extensionTestsPath: path.join(ROOT, 'scripts', 'live-extension-test-entry.cjs'),
    launchArgs: [fixture.workspaceFile, `--user-data-dir=${userData}`, `--extensions-dir=${extensions}`, `--logsPath=${logs}`, `--remote-debugging-port=${port}`, '--skip-welcome', '--skip-release-notes'],
    extensionTestsEnv: env
  });
  let result;
  try {
    const [cold] = await Promise.all([waitForCdp(port), launch]);
    const focusedNativeDiff = process.env.GLW_NATIVE_DIFF_ONLY === '1';
    const report = focusedNativeDiff
      ? { schema: 'GitLabWorkspaceLocalGitGuiEvidence/v1', mode: 'local-only', status: 'PASS',
        testedArtifact: { vsix: packageInfo.vsix, sha256: packageInfo.sha256, version: packageInfo.version },
        focusedSuite: 'Native readonly Git Diff snapshots' }
      : readTestReport(reportFile);
    result = { ...report, vscodeVersion: validatedVSCodeVersion, sourceRepository: 'isolated generated Git seed', isolatedRemote: 'local bare Repo', coldStartMs: cold.startedMs };
  } catch (error) {
    let recorded;
    try { recorded = JSON.parse(readFileSync(reportFile, 'utf8')); } catch { recorded = undefined; }
    const message = recorded?.error ?? (error instanceof Error ? error.message : 'Local Git GUI validation failed.');
    const failure = {
      ...recorded, schema: 'GitLabWorkspaceLocalGitGuiEvidence/v1', generatedAt: new Date().toISOString(),
      mode: 'local-only', status: 'FAIL', sourceRepository: 'isolated generated Git seed',
      testedArtifact: { vsix: packageInfo.vsix, sha256: packageInfo.sha256 }, error: message
    };
    result = failure;
    writeFileSync(reportFile, `${JSON.stringify(failure, null, 2)}\n`, 'utf8');
  } finally {
    await waitForCdpClosed(port, 15_000);
    const cleanupErrors = [];
    for (const target of [...profile.cleanupPaths, networkRuntime, fixture.fixtureRoot]) {
      try { removeOwnedTestDirectory(target); } catch (error) { cleanupErrors.push(error instanceof Error ? error.message : String(error)); }
    }
    if (cleanupErrors.length) {
      result = { ...result, cleanup: { status: 'BLOCKED', errors: cleanupErrors } };
      writeFileSync(reportFile, `${JSON.stringify(result, null, 2)}\n`, 'utf8');
    }
  }
  return result;
}

async function runNativeGitGuiStandalone(executable, packageInfo) {
  const fixture = createLocalGitGuiFixture();
  let preparedPush;
  if (process.env.GLW_NATIVE_PUSH_ONLY === '1') {
    const branch = `validation/native-push/${Date.now().toString(36)}`;
    const commitMessage = 'Seed an isolated commit for the native Push confirmation';
    const git = (args) => execFileSync('git', args, { cwd: fixture.repository, stdio: 'ignore', windowsHide: true });
    git(['switch', '--create', branch, '--no-track']);
    git(['commit', '--allow-empty', '-m', commitMessage]);
    preparedPush = { branch, commitMessage };
  }
  const profileId = `native-git-gui-${process.pid}-${Date.now()}`;
  const profile = createLiveTestProfile(TEST_PROFILE_ROOT, profileId, !!process.env.VSCODE_PORTABLE);
  const { userData, extensions } = profile;
  const systemProfile = path.join(userData, 'system-profile');
  const appData = path.join(systemProfile, 'AppData', 'Roaming');
  const localAppData = path.join(systemProfile, 'AppData', 'Local');
  const tempData = path.join(systemProfile, 'Temp');
  // Keep the Windows PowerShell supervisor's compiler-cache paths short.
  const networkRuntime = mkdtempSync(path.join(TEST_PROFILE_ROOT, 'live-git-runtime-'));
  const port = await freePort(9393);
  const reportFile = path.join(EVIDENCE, 'git-gui-local-native.json');
  const screenshotDir = path.join(EVIDENCE, 'screenshots');
  const gitTraceFile = path.join(EVIDENCE, 'native-vscode-git-trace2.jsonl');
  mkdirSync(path.join(userData, 'User'), { recursive: true });
  mkdirSync(extensions, { recursive: true });
  mkdirSync(path.join(systemProfile, '.vscode'), { recursive: true });
  for (const directory of [appData, localAppData, tempData, path.join(systemProfile, '.vscode-shared')]) mkdirSync(directory, { recursive: true });
  mkdirSync(screenshotDir, { recursive: true });
  writeFileSync(path.join(userData, 'User', 'settings.json'), JSON.stringify({
    'git.enabled': true,
    'git.autoRepositoryDetection': true,
    'git.openRepositoryInParentFolders': 'never',
    'git.useIntegratedAskPass': false,
    'git.autofetch': false,
    'security.workspace.trust.enabled': false,
    'extensions.autoCheckUpdates': false,
    'update.mode': 'none',
    'workbench.startupEditor': 'none',
    'window.dialogStyle': 'custom'
  }, null, 2));
  let child;
  let cdpConnection;
  let result;
  let extensionInstallOutput = '';
  const processOutput = [];
  const started = performance.now();
  const systemDrive = path.parse(systemProfile).root;
  const nativeEnvironment = {
    ...process.env,
    ...profile.environment,
    GITLAB_WORKSPACE_RUNTIME_DIR: networkRuntime,
    USERPROFILE: systemProfile,
    HOME: systemProfile,
    HOMEDRIVE: systemDrive.slice(0, 2),
    HOMEPATH: systemProfile.slice(systemDrive.length - 1),
    APPDATA: appData,
    LOCALAPPDATA: localAppData,
    TEMP: tempData,
    TMP: tempData
  };
  try {
    const cli = path.join(path.dirname(executable), 'bin', 'code.cmd');
    extensionInstallOutput = execFileSync('powershell.exe', [
      '-NoLogo', '-NoProfile', '-NonInteractive', '-Command',
      '$cli = $env:GLW_VSCODE_CLI; & $cli "--user-data-dir=$env:GLW_NATIVE_USER_DATA" "--extensions-dir=$env:GLW_NATIVE_EXTENSIONS" --install-extension $env:GLW_NATIVE_VSIX --force; if ($LASTEXITCODE -ne 0) { exit $LASTEXITCODE }; & $cli "--user-data-dir=$env:GLW_NATIVE_USER_DATA" "--extensions-dir=$env:GLW_NATIVE_EXTENSIONS" --list-extensions --show-versions; if ($LASTEXITCODE -ne 0) { exit $LASTEXITCODE }'
    ], {
      encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true,
      env: { ...nativeEnvironment, GLW_VSCODE_CLI: cli, GLW_NATIVE_USER_DATA: userData, GLW_NATIVE_EXTENSIONS: extensions,
        GLW_NATIVE_VSIX: packageInfo.isolatedVsix }
    });
    const extensionIdentifier = `${PACKAGE.publisher}.${PACKAGE.name}@${PACKAGE.version}`;
    if (!extensionInstallOutput.includes(extensionIdentifier)) {
      throw new Error(`The isolated VS Code CLI did not register the packaged extension ${extensionIdentifier}.`);
    }
    // Only the installed VS Code process and its Git children write this trace;
    // fixture mutations in the external driver are deliberately excluded.
    writeFileSync(gitTraceFile, '', 'utf8');
    const codeEnvironment = { ...nativeEnvironment, GIT_TRACE2_EVENT: gitTraceFile };
    delete codeEnvironment.ELECTRON_RUN_AS_NODE;
    child = spawn(executable, [fixture.repository, `--user-data-dir=${userData}`, `--extensions-dir=${extensions}`,
      `--remote-debugging-port=${port}`, '--disable-gpu', '--disable-hardware-acceleration', '--disable-gpu-sandbox', '--no-sandbox', '--skip-welcome', '--skip-release-notes'], {
      cwd: ROOT, stdio: ['ignore', 'pipe', 'pipe'], windowsHide: false,
      env: codeEnvironment
    });
    child.once('error', (error) => { result ??= { status: 'FAIL', error: error.message }; });
    for (const stream of [child.stdout, child.stderr]) stream.on('data', (chunk) => {
      processOutput.push(String(chunk).slice(-4000));
      if (processOutput.join('').length > 12_000) processOutput.splice(0, processOutput.length - 3);
    });
    const exited = new Promise((_, reject) => child.once('exit', (code, signal) => {
      reject(new Error(`Standalone VS Code exited before CDP opened (code=${code}, signal=${signal}). ${processOutput.join('').slice(-9000)}`));
    }));
    const cdp = await Promise.race([waitForCdp(port, 45_000), exited]);
    if (!cdp.details.webSocketDebuggerUrl) throw new Error('Standalone VS Code did not publish its CDP WebSocket URL.');
    cdpConnection = await StandaloneCdpConnection.connect(cdp.details.webSocketDebuggerUrl);
    const page = await waitForStandaloneWorkbench(cdpConnection);
    await page.bringToFront();
    await page.locator('.command-center-quick-pick').waitFor({ state: 'visible', timeout: 20_000 });
    await page.locator('.command-center-quick-pick').click();
    await page.locator('.quick-input-widget').waitFor({ state: 'visible', timeout: 5_000 });
    const gitCommand = PACKAGE.contributes.commands.find((command) => command.command === 'gitlabWorkspace.openGitMode');
    if (!gitCommand) throw new Error('The packaged extension does not contribute its Git GUI command.');
    const gitCommandLabel = `${gitCommand.category}: ${gitCommand.title}`;
    const gitCommandChoice = page.locator('.quick-input-list-entry .monaco-highlighted-label').filter({ hasText: gitCommandLabel, exact: true });
    // Opening Quick Access during startup can capture only the built-in commands.
    // Reopen the palette once after extension registration and require the same exact label.
    await page.keyboard.type(`>${gitCommand.title}`);
    try {
      try { await gitCommandChoice.waitFor({ state: 'visible', timeout: 5_000 }); }
      catch {
        await page.keyboard.press('Escape');
        await page.locator('.quick-input-widget').waitFor({ state: 'hidden', timeout: 5_000 });
        await page.keyboard.press('Control+Shift+P');
        await page.locator('.quick-input-widget').waitFor({ state: 'visible', timeout: 5_000 });
        await page.keyboard.type(gitCommand.title);
        await gitCommandChoice.waitFor({ state: 'visible', timeout: 10_000 });
      }
    } catch {
      const workbench = await page.evaluate(`(() => ({ title: document.title, url: location.href, bodyText: document.body?.innerText?.slice(0, 1800), activeElement: document.activeElement?.outerHTML?.slice(0, 600), quickInputs: [...document.querySelectorAll('.quick-input-widget')].map((element) => ({ text: element.textContent, visible: element.checkVisibility?.({ checkOpacity: true, checkVisibilityCSS: true }) ?? element.getClientRects().length > 0, inputs: [...element.querySelectorAll('input')].map((input) => ({ value: input.value, placeholder: input.placeholder, aria: input.getAttribute('aria-label') })) })) }))()`);
      await page.screenshot({ path: path.join(screenshotDir, 'native-workbench-command-palette.png') }).catch(() => undefined);
      throw new Error(`The standalone extension command was not available in the command picker (${JSON.stringify(workbench)}).`);
    }
    await page.screenshot({ path: path.join(screenshotDir, 'native-workbench-command-palette.png') });
    await gitCommandChoice.click();
    const frame = await waitForStandaloneGitWebview(cdpConnection, page, screenshotDir);
    await frame.locator('.git-workbench').waitFor({ state: 'visible', timeout: 20_000 });
    const gitGui = await exerciseNativeGitGui(frame, page, fixture.repository, `native-${Date.now()}`, screenshotDir, gitTraceFile, preparedPush);
    result = {
      schema: 'GitLabWorkspaceLocalNativeGitGuiEvidence/v1', generatedAt: new Date().toISOString(),
      mode: 'local-only-native-confirmation', dialogStyle: 'custom', vscodeVersion: validatedVSCodeVersion, status: 'PASS',
      testedArtifact: { vsix: packageInfo.vsix, sha256: packageInfo.sha256 },
      repository: fixture.repository, remoteKind: 'isolated-local-bare-repository',
      coldStartMs: Number(cdp.startedMs.toFixed(2)), elapsedMs: Number((performance.now() - started).toFixed(2)),
      extensionInstallOutput: extensionInstallOutput.trim(),
      interactiveConfirmationUI: 'PASS', gitGui,
      gitTrace: { file: path.relative(EVIDENCE, gitTraceFile).replaceAll(path.sep, '/'), scope: 'spawned-vscode-only' },
      screenshots: ['screenshots/native-commit-confirmation.png', 'screenshots/native-push-cancel-confirmation.png', 'screenshots/native-push-confirmation.png', 'screenshots/local-git-gui-native.png',
        'screenshots/native-force-push-confirmation.png', 'screenshots/native-force-push-unknown.png',
        'screenshots/native-unknown-after-refresh.png', 'screenshots/native-unknown-result-confirmation.png',
        'screenshots/native-unknown-result-resolved.png']
    };
  } catch (error) {
    const message = error instanceof Error ? error.message : 'Standalone native Git GUI validation failed.';
    const status = /confirmation was not exposed as a visible Workbench dialog/i.test(message) ? 'BLOCKED' : 'FAIL';
    result = {
      schema: 'GitLabWorkspaceLocalNativeGitGuiEvidence/v1', generatedAt: new Date().toISOString(),
      mode: 'local-only-native-confirmation', dialogStyle: 'custom', vscodeVersion: validatedVSCodeVersion, status,
      testedArtifact: { vsix: packageInfo.vsix, sha256: packageInfo.sha256 },
      repository: fixture.repository, remoteKind: 'isolated-local-bare-repository',
      gitTrace: { file: path.relative(EVIDENCE, gitTraceFile).replaceAll(path.sep, '/'), scope: 'spawned-vscode-only' },
      error: message,
      extensionInstallOutput: extensionInstallOutput.trim(),
      processOutput: processOutput.join('').slice(-9000)
    };
  } finally {
    if (cdpConnection) {
      await cdpConnection.send('Browser.close').catch(() => undefined);
      cdpConnection.close();
      await waitForCdpClosed(port, 10_000);
    }
    if (child && child.exitCode === null) {
      try { execFileSync('taskkill', ['/PID', String(child.pid), '/T', '/F'], { stdio: 'ignore', windowsHide: true, timeout: 10_000 }); }
      catch { child.kill(); }
    }
    const cleanupErrors = [];
    for (const target of [...profile.cleanupPaths, networkRuntime, fixture.fixtureRoot]) {
      try { removeOwnedTestDirectory(target); } catch (error) { cleanupErrors.push(error instanceof Error ? error.message : String(error)); }
    }
    if (cleanupErrors.length) result = { ...result, cleanup: { status: 'BLOCKED', errors: cleanupErrors } };
    if (result) writeFileSync(reportFile, `${JSON.stringify(result, null, 2)}\n`, 'utf8');
  }
  return result;
}

async function waitForStandaloneWorkbench(connection) {
  const deadline = Date.now() + 45_000;
  while (Date.now() < deadline) {
    const targets = await connection.send('Target.getTargets');
    const info = (targets.targetInfos ?? []).find((target) => target.type === 'page' && /workbench\.html|vscode-file:/.test(target.url));
    if (info) {
      const attached = await connection.send('Target.attachToTarget', { targetId: info.targetId, flatten: true });
      if (typeof attached.sessionId !== 'string') throw new Error('CDP did not create a Workbench target session.');
      const page = new StandaloneCdpTarget(connection, attached.sessionId);
      await page.send('Runtime.enable');
      await page.send('Page.enable');
      return page;
    }
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
  const targets = await connection.send('Target.getTargets');
  throw new Error(`No standalone VS Code Workbench target appeared (${JSON.stringify(targets.targetInfos ?? [])}).`);
}

async function waitForStandaloneGitWebview(connection, workbench, screenshotDir) {
  const deadline = Date.now() + 60_000;
  const observations = [];
  while (Date.now() < deadline) {
    const targets = await connection.send('Target.getTargets');
    for (const info of targets.targetInfos ?? []) {
      if (!info.url.startsWith('vscode-webview://')) continue;
      try {
        const attached = await connection.send('Target.attachToTarget', { targetId: info.targetId, flatten: true });
        if (typeof attached.sessionId !== 'string') continue;
        const frame = new StandaloneCdpTarget(connection, attached.sessionId, true);
        await frame.send('Runtime.enable');
        await frame.send('Page.enable').catch(() => undefined);
        const snapshot = await frame.evaluate(`(() => { const find = (doc, depth = 0) => { if (!doc || depth > 6) return null; if (doc.querySelector('.app-shell, .git-workbench')) return doc; for (const iframe of doc.querySelectorAll('iframe')) { try { const nested = find(iframe.contentDocument, depth + 1); if (nested) return nested; } catch {} } return null; }; const root = find(document) ?? document; return { title: root.title, url: root.location?.href, readyState: root.readyState, gitWorkbenchCount: root.querySelectorAll('.git-workbench').length, bodyText: root.body?.innerText?.slice(0, 1200), htmlStart: root.documentElement?.outerHTML?.slice(0, 800), nestedFrames: [...document.querySelectorAll('iframe')].map((element) => ({ src: element.src, title: element.title, className: element.className, rect: (() => { const rect = element.getBoundingClientRect(); return { x: rect.x, y: rect.y, width: rect.width, height: rect.height }; })() })), roots: [...root.querySelectorAll('main, [role=main], .app-shell, .git-workbench')].slice(0, 8).map((element) => ({ tag: element.tagName, className: String(element.className ?? ''), text: element.innerText?.slice(0, 180) })) }; })()`);
        observations.push({ target: { type: info.type, title: info.title, url: info.url }, snapshot });
        if (snapshot.gitWorkbenchCount) return frame;
        if (info.url.includes('extensionId=local-dev.gitlab-workspace') && !existsSync(path.join(screenshotDir, 'native-git-webview-probe.png'))) {
          await frame.screenshot({ path: path.join(screenshotDir, 'native-git-webview-probe.png') }).catch(() => undefined);
        }
        await frame.detach();
      } catch { /* Webview targets can appear before their document is ready */ }
    }
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
  const targets = await connection.send('Target.getTargets');
  const diagnostics = await workbench.evaluate(`(() => ({ title: document.title, url: location.href, bodyText: document.body?.innerText?.slice(0, 1800), quickInputs: [...document.querySelectorAll('.quick-input-widget')].map((element) => ({ text: element.innerText, visible: element.checkVisibility?.({ checkOpacity: true, checkVisibilityCSS: true }) ?? element.getClientRects().length > 0 })), dialogs: [...document.querySelectorAll('.monaco-dialog-box, .notification-toast')].map((element) => element.innerText?.slice(0, 500)) }))()`);
  await workbench.screenshot({ path: path.join(screenshotDir, 'native-workbench-after-git-command.png') }).catch(() => undefined);
  throw new Error(`The standalone GitLab Workspace Git GUI Webview did not render. Workbench=${JSON.stringify(diagnostics)} Observations=${JSON.stringify(observations.slice(-6))} Targets=${JSON.stringify(targets.targetInfos ?? [])}`);
}

class StandaloneCdpConnection {
  sequence = 0;
  pending = new Map();

  constructor(socket) {
    this.socket = socket;
    socket.addEventListener('message', (event) => {
      let message;
      try { message = JSON.parse(String(event.data)); } catch { return; }
      if (message.id === undefined) return;
      const pending = this.pending.get(message.id);
      if (!pending) return;
      this.pending.delete(message.id);
      if (message.error) pending.reject(new Error(message.error.message ?? 'CDP command failed.'));
      else pending.resolve(message.result ?? {});
    });
    socket.addEventListener('close', () => {
      for (const request of this.pending.values()) request.reject(new Error('Standalone VS Code CDP connection closed.'));
      this.pending.clear();
    });
  }

  static async connect(address) {
    const socket = new WebSocket(address);
    await new Promise((resolve, reject) => {
      socket.addEventListener('open', resolve, { once: true });
      socket.addEventListener('error', () => reject(new Error('Could not connect to standalone VS Code CDP.')), { once: true });
    });
    return new StandaloneCdpConnection(socket);
  }

  async send(method, params = {}, sessionId) {
    const id = ++this.sequence;
    const response = new Promise((resolve, reject) => this.pending.set(id, { resolve, reject }));
    const deadline = setTimeout(() => this.pending.get(id)?.reject(new Error(`Standalone VS Code did not respond to ${method}.`)), 12_000);
    try {
      this.socket.send(JSON.stringify({ id, method, params, ...(sessionId ? { sessionId } : {}) }));
      return await response;
    } finally {
      clearTimeout(deadline);
      this.pending.delete(id);
    }
  }

  close() { this.socket.close(); }
}

class StandaloneCdpTarget {
  constructor(connection, sessionId, searchNestedFrames = false) {
    this.connection = connection;
    this.sessionId = sessionId;
    this.searchNestedFrames = searchNestedFrames;
    this.mouse = {
      click: async (x, y) => {
        await this.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x, y });
        await this.send('Input.dispatchMouseEvent', { type: 'mousePressed', x, y, button: 'left', clickCount: 1 });
        await this.send('Input.dispatchMouseEvent', { type: 'mouseReleased', x, y, button: 'left', clickCount: 1 });
      }
    };
    this.keyboard = {
      press: async (key) => {
        if (key === 'Control+Shift+P') {
          const keyEvent = (type, name, code, virtualKey, modifiers) => this.send('Input.dispatchKeyEvent', {
            type, key: name, code, windowsVirtualKeyCode: virtualKey, nativeVirtualKeyCode: virtualKey, modifiers
          });
          await keyEvent('rawKeyDown', 'Control', 'ControlLeft', 17, 0);
          await keyEvent('rawKeyDown', 'Shift', 'ShiftLeft', 16, 2);
          await keyEvent('keyDown', 'P', 'KeyP', 80, 10);
          await keyEvent('keyUp', 'P', 'KeyP', 80, 10);
          await keyEvent('keyUp', 'Shift', 'ShiftLeft', 16, 2);
          await keyEvent('keyUp', 'Control', 'ControlLeft', 17, 0);
          return;
        }
        if (key === 'Enter' || key === 'Escape') {
          const windowsVirtualKeyCode = key === 'Enter' ? 13 : 27;
          await this.send('Input.dispatchKeyEvent', { type: 'rawKeyDown', key, code: key, windowsVirtualKeyCode });
          await this.send('Input.dispatchKeyEvent', { type: 'keyUp', key, code: key, windowsVirtualKeyCode });
          return;
        }
        throw new Error(`Unsupported standalone UI key: ${key}`);
      },
      type: async (text) => { await this.send('Input.insertText', { text }); }
    };
  }

  send(method, params = {}) { return this.connection.send(method, params, this.sessionId); }

  async evaluate(expression) {
    const scopedExpression = this.searchNestedFrames
      ? `((document) => (${expression}))((() => { const find = (doc, depth = 0) => { if (!doc || depth > 6) return null; if (doc.querySelector('.app-shell, .git-workbench')) return doc; for (const iframe of doc.querySelectorAll('iframe')) { try { const nested = find(iframe.contentDocument, depth + 1); if (nested) return nested; } catch {} } return null; }; return find(globalThis.document) ?? globalThis.document; })())`
      : expression;
    const response = await this.send('Runtime.evaluate', { expression: scopedExpression, awaitPromise: true, returnByValue: true, userGesture: true });
    if (response.exceptionDetails) throw new Error(response.exceptionDetails.exception?.description ?? response.exceptionDetails.text ?? 'Standalone UI evaluation failed.');
    return response.result?.value;
  }

  locator(selector, options = {}) { return new StandaloneCdpLocator(this, selector, options); }
  getByText(text, options = {}) { return this.locator('*').filter({ hasText: text, exact: options.exact }); }
  getByRole(role, options = {}) { return this.locator(role === 'button' ? ':is(button, [role="button"])' : `[role="${role}"]`).filter({ hasText: options.name ?? '', exact: options.exact }); }

  async waitForFunction(callback, argument, options = {}) {
    const expression = `(${callback.toString()})(${JSON.stringify(argument)})`;
    await this.waitUntil(expression, options.timeout ?? 10_000, 'Standalone Webview condition was not met.');
  }

  async waitUntil(expression, timeout, message) {
    const deadline = Date.now() + timeout;
    while (Date.now() < deadline) {
      if (await this.evaluate(expression).catch(() => false)) return;
      await new Promise((resolve) => setTimeout(resolve, 50));
    }
    throw new Error(message);
  }

  async bringToFront() { await this.send('Page.bringToFront'); }

  async screenshot({ path: outputPath }) {
    const result = await this.send('Page.captureScreenshot', { format: 'png', captureBeyondViewport: false });
    writeFileSync(outputPath, Buffer.from(result.data, 'base64'));
  }

  async detach() { await this.connection.send('Target.detachFromTarget', { sessionId: this.sessionId }).catch(() => undefined); }
}

class StandaloneCdpLocator {
  constructor(target, selector, options = {}) { this.target = target; this.selector = selector; this.options = options; this.index = undefined; }

  locator(selector) { return new StandaloneCdpLocator(this.target, `${this.selector} ${selector}`, this.options); }
  filter(options) { return new StandaloneCdpLocator(this.target, this.selector, { ...this.options, ...options }); }
  first() { const locator = new StandaloneCdpLocator(this.target, this.selector, this.options); locator.index = 0; return locator; }
  nth(index) { const locator = new StandaloneCdpLocator(this.target, this.selector, this.options); locator.index = index; return locator; }

  async _query(operation) {
    const expression = `(() => {
      const find = (doc, depth = 0) => { if (!doc || depth > 6) return null; if (doc.querySelector('.app-shell, .git-workbench')) return doc; for (const iframe of doc.querySelectorAll('iframe')) { try { const nested = find(iframe.contentDocument, depth + 1); if (nested) return nested; } catch {} } return null; };
      const root = ${this.target.searchNestedFrames ? '(find(document) ?? document)' : 'document'};
      const matches = [...root.querySelectorAll(${JSON.stringify(this.selector)})].filter((element) => {
        const text = (element.innerText ?? element.textContent ?? '').trim();
        ${this.options.hasText === undefined ? '' : `return ${this.options.exact ? `text === ${JSON.stringify(String(this.options.hasText))}` : `text.toLocaleLowerCase('en-US').includes(${JSON.stringify(String(this.options.hasText).toLocaleLowerCase('en-US'))})`};`}
        return true;
      });
      ${operation}
    })()`;
    return this.target.evaluate(expression);
  }

  async waitFor(options = {}) {
    const state = options.state ?? 'visible';
    const deadline = Date.now() + (options.timeout ?? 10_000);
    while (Date.now() < deadline) {
      const visible = await this._query(`const item = matches[${this.index ?? 0}]; return !!item && (item.checkVisibility?.({ checkOpacity: true, checkVisibilityCSS: true }) ?? (item.getClientRects().length > 0 && getComputedStyle(item).visibility !== 'hidden' && getComputedStyle(item).display !== 'none'));`).catch(() => false);
      if (state === 'visible' && visible || state === 'hidden' && !visible || state === 'attached' && await this.count()) return;
      await new Promise((resolve) => setTimeout(resolve, 50));
    }
    throw new Error(`Timed out waiting for ${state} selector ${this.selector}.`);
  }

  async count() { return this._query(`return matches.length;`); }

  async click() {
    if (this.target.searchNestedFrames) {
      const deadline = Date.now() + 15_000;
      while (Date.now() < deadline) {
        const clicked = await this._query(`const item = matches[${this.index ?? 0}]; if (!item?.getClientRects().length || item.matches(':disabled') || item.closest('[inert]')) return false; item.click(); return true;`);
        if (clicked) return;
        await new Promise(resolve => setTimeout(resolve, 50));
      }
      throw new Error(`Standalone Webview selector ${this.selector} did not become actionable.`);
    }
    const point = await this._query(`const item = matches[${this.index ?? 0}]; if (!item) return null; item.scrollIntoView({ block: 'center', inline: 'nearest' }); const rect = item.getBoundingClientRect(); return rect.width && rect.height ? { x: rect.left + rect.width / 2, y: rect.top + rect.height / 2 } : null;`);
    if (!point) {
      const candidates = await this._query(`return matches.slice(0, 8).map((item) => ({ tag: item.tagName, text: (item.innerText ?? item.textContent ?? '').trim().slice(0, 120), className: String(item.className ?? ''), rect: (() => { const rect = item.getBoundingClientRect(); return { x: rect.x, y: rect.y, width: rect.width, height: rect.height }; })() }));`).catch(() => []);
      throw new Error(`Could not click standalone UI selector ${this.selector} (text=${JSON.stringify(this.options.hasText)}, candidates=${JSON.stringify(candidates)}).`);
    }
    await this.target.mouse.click(point.x, point.y);
  }

  async fill(value) {
    const filled = await this._query(`const item = matches[${this.index ?? 0}]; if (!item) return false; item.focus(); const setter = Object.getOwnPropertyDescriptor(Object.getPrototypeOf(item), 'value')?.set; if (setter) setter.call(item, ${JSON.stringify(value)}); else item.value = ${JSON.stringify(value)}; item.dispatchEvent(new Event('input', { bubbles: true })); item.dispatchEvent(new Event('change', { bubbles: true })); return true;`);
    if (!filled) throw new Error(`Could not fill standalone UI selector ${this.selector}.`);
  }

  async check() {
    const checked = await this._query(`const item = matches[${this.index ?? 0}]; if (!item) return false; if (!item.checked) item.click(); return true;`);
    if (!checked) throw new Error(`Could not check standalone UI selector ${this.selector}.`);
  }

  async selectOption(value) {
    const selected = await this._query(`const item = matches[${this.index ?? 0}]; if (!item) return false; Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, 'value')?.set?.call(item, ${JSON.stringify(value)}); item.dispatchEvent(new Event('change', { bubbles: true })); return item.value === ${JSON.stringify(value)};`);
    if (!selected) throw new Error(`Could not select ${value} from standalone UI selector ${this.selector}.`);
  }

  async evaluateAll(callback) {
    return this._query(`return (${callback.toString()})(matches);`);
  }

  async innerText() { return this._query(`return matches[${this.index ?? 0}]?.innerText ?? '';`); }
  getByRole(role, options = {}) { return this.locator(role === 'button' ? ':is(button, [role="button"])' : role).filter({ hasText: options.name ?? '', exact: options.exact }); }
  getByText(text, options = {}) { return this.locator('*').filter({ hasText: text, exact: options.exact }); }
}

async function exerciseNativeGitGui(frame, page, repositoryPath, runId, screenshotDir, gitTraceFile, preparedPush) {
  const fixtureGitEnvironment = { ...process.env };
  delete fixtureGitEnvironment.GIT_TRACE2_EVENT;
  const runGit = (args) => execFileSync('git', args, { cwd: repositoryPath, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'],
    windowsHide: true, env: fixtureGitEnvironment }).trim();
  const readGitTrace = () => {
    const contents = readFileSync(gitTraceFile, 'utf8');
    const lines = contents.split(/\r?\n/);
    return lines.flatMap((line, index) => {
      if (!line.trim()) return [];
      try { return [JSON.parse(line)]; }
      catch (error) {
        // A concurrently running Git process may not have finished its last line.
        if (index === lines.length - 1 && !contents.endsWith('\n')) return [];
        throw error;
      }
    });
  };
  const gitStarts = (events, command) => events.filter(event => event.event === 'start' && Array.isArray(event.argv) && event.argv.includes(command));
  const pushCount = () => gitStarts(readGitTrace(), 'push').length;
  const waitGit = async (args, predicate, message, timeoutMs = 20_000) => {
    const deadline = Date.now() + timeoutMs;
    let latest = '';
    while (Date.now() < deadline) {
      try { latest = runGit(args); } catch (error) { latest = error instanceof Error ? error.message : String(error); }
      if (predicate(latest)) return latest;
      await new Promise((resolve) => setTimeout(resolve, 100));
    }
    throw new Error(`${message}; last Git output: ${latest}`);
  };
  const waitGuiAction = async () => {
    await frame.locator('.git-progress').waitFor({ state: 'visible', timeout: 10_000 });
    await frame.locator('.git-progress').waitFor({ state: 'hidden', timeout: 30_000 });
  };
  const confirm = async (label, { beforeClick, cancel = false, screenshotName = label.toLocaleLowerCase('en-US').replace(/\s+/g, '-') } = {}) => {
    const selectors = ['.monaco-dialog-box', '[role="dialog"]', 'dialog[open]', '[aria-modal="true"]', '.quick-input-widget', '.notifications-toasts .notification-list-item', '.notification-toast'];
    const deadline = Date.now() + 15_000;
    let matched;
    let cancelLabel;
    let observed = [];
    while (Date.now() < deadline && !matched) {
      observed = await page.evaluate(`(() => {
        const visible = (element) => element.checkVisibility?.({ checkOpacity: true, checkVisibilityCSS: true }) ?? (element.getClientRects().length > 0 && getComputedStyle(element).visibility !== 'hidden' && getComputedStyle(element).display !== 'none');
        const selectors = ${JSON.stringify(selectors)};
        return [...new Set(selectors.flatMap((selector) => [...document.querySelectorAll(selector)]))]
          .filter(visible)
          .map((element) => ({ selector: selectors.find((selector) => element.matches(selector)), text: (element.innerText ?? element.textContent ?? '').trim().slice(0, 1200), buttons: [...element.querySelectorAll('button, [role="button"]')].map((button) => ({ text: (button.innerText ?? button.textContent ?? '').trim(), aria: button.getAttribute('aria-label') })) }));
      })()`);
      const matchingDialog = observed.find((candidate) => candidate.text.toLocaleLowerCase('en-US').includes(label.toLocaleLowerCase('en-US')) &&
        candidate.buttons.some((button) => button.text === label || button.aria === label));
      if (matchingDialog) {
        matched = page.locator(matchingDialog.selector);
        cancelLabel = matchingDialog.buttons.find((button) => /^(?:Cancel|取消)$/.test(button.text))?.text;
      } else await new Promise((resolve) => setTimeout(resolve, 100));
    }
    if (!matched) {
      const diagnostic = await page.evaluate(`(() => ({
        title: document.title,
        visibleLayers: [...document.querySelectorAll('[role="dialog"], dialog[open], [aria-modal="true"], .monaco-dialog, .monaco-dialog-box, .quick-input-widget, .notifications-toasts, .notification-toast')]
          .filter((element) => element.checkVisibility?.({ checkOpacity: true, checkVisibilityCSS: true }) ?? element.getClientRects().length > 0)
          .map((element) => ({ tag: element.tagName, role: element.getAttribute('role'), className: String(element.className ?? ''), text: (element.innerText ?? element.textContent ?? '').trim().slice(0, 1000) })),
        bodyTextEnd: document.body?.innerText?.slice(-1800) ?? ''
      }))()`);
      await page.screenshot({ path: path.join(screenshotDir, `native-${screenshotName}-confirmation.png`) }).catch(() => undefined);
      const gitError = await frame.evaluate(`document.querySelector('.git-error')?.innerText?.trim() ?? ''`).catch(() => '');
      writeFileSync(path.join(path.dirname(screenshotDir), `native-${screenshotName}-confirmation-debug.json`), `${JSON.stringify({ diagnostic, observed, gitError }, null, 2)}\n`, 'utf8');
      if (gitError) throw new Error(`${label} failed before confirmation. ${gitError}`);
      throw new Error(`${label} confirmation was not exposed as a visible Workbench dialog with its action button. Diagnostics=${JSON.stringify(diagnostic)}`);
    }
    const text = await matched.innerText();
    await page.screenshot({ path: path.join(screenshotDir, `native-${screenshotName}-confirmation.png`) });
    if (beforeClick) await beforeClick(text);
    if (cancel && !cancelLabel) throw new Error(`${label} confirmation has no Cancel button.`);
    await matched.getByRole('button', { name: cancel ? cancelLabel : label, exact: true }).click();
    return text;
  };

  const repoPicker = frame.locator('button.git-repo-picker');
  await repoPicker.waitFor({ state: 'visible', timeout: 20_000 });
  await repoPicker.click();
  const serviceChoice = page.locator('.quick-input-widget .quick-input-list-entry').filter({ hasText: 'service' }).first();
  try {
    await serviceChoice.waitFor({ state: 'visible', timeout: 20_000 });
  } catch {
    const repositoryState = await page.locator('.quick-input-widget .quick-input-list-entry').evaluateAll((options) => options.map(option => option.textContent ?? ''));
    const bodyText = await frame.evaluate('document.body?.innerText?.slice(0, 800) ?? ""');
    throw new Error(`The native Git GUI did not discover the service Repo after waiting for Git discovery. Options=${JSON.stringify(repositoryState)} Webview=${JSON.stringify(bodyText)}`);
  }
  await serviceChoice.click();
  await page.locator('.quick-input-widget').waitFor({ state: 'hidden' });
  await frame.waitForFunction(() => document.querySelector('.git-repo-heading strong')?.textContent?.toLocaleLowerCase('en-US') === 'service' && document.querySelector('.git-toolbar > button.secondary')?.disabled === false, undefined, { timeout: 20_000 });
  const branch = preparedPush?.branch ?? `validation/native-gui/${Date.now().toString(36)}`;
  const commitMessage = preparedPush?.commitMessage ?? `GUI direct staged commit ${runId}`;
  const prepareCommit = async () => {
    const previousBranch = runGit(['branch', '--show-current']);
    await frame.locator('.git-toolbar > button.secondary').click();
    const branchInput = page.locator('.quick-input-widget input[placeholder="新分支名稱"]');
    await branchInput.waitFor({ state: 'visible' });
    await branchInput.fill(branch);
    await page.keyboard.press('Enter');
    await page.locator('.quick-input-widget').waitFor({ state: 'hidden' });
    await waitGit(['branch', '--show-current'], (value) => value === branch, 'The Git GUI did not check out the created branch.');
    await frame.locator('.git-refresh:not(:disabled)').waitFor({ state: 'visible', timeout: 30_000 });
    await frame.locator('.git-refresh').click();
    await frame.locator('button.git-branch-picker').filter({ hasText: branch }).waitFor({ state: 'visible', timeout: 30_000 });

    const serviceFile = path.join(repositoryPath, 'service.ts');
    const original = readFileSync(serviceFile, 'utf8');
    writeFileSync(serviceFile, `${original.trimEnd()}\n// native GUI partial-stage ${runId}\n// native GUI whole-file stage ${runId}\n`, 'utf8');
    await frame.locator('.git-refresh').click();
    await frame.locator('.git-change-name').filter({ hasText: 'service.ts' }).first().waitFor({ state: 'visible', timeout: 15_000 });
    await frame.locator('[aria-label="部分暫存預覽 service.ts"]').first().click();
    const addedLines = frame.locator('.git-diff-line.add input[type="checkbox"]');
    await addedLines.first().waitFor({ state: 'visible' });
    if (await addedLines.count() !== 2) throw new Error('The native UI fixture should expose two added lines.');
    await addedLines.nth(0).check();
    await frame.locator('.git-diff-actions button').first().click();
    await waitGuiAction();
    const partial = await waitGit(['diff', '--cached', '--numstat'], (value) => /^1\s+0\s+service\.ts$/.test(value), 'Partial staging did not stage exactly one line.');
    await frame.locator('.git-change-row button[title="取消暫存整檔"]').first().click();
    await waitGuiAction();
    await waitGit(['diff', '--cached', '--numstat'], (value) => !value, 'Unstage did not clear the index.');
    await frame.locator('.git-change-row button[title="暫存整檔"]').first().click();
    await waitGuiAction();
    const whole = await waitGit(['diff', '--cached', '--numstat'], (value) => /^2\s+0\s+service\.ts$/.test(value), 'Whole-file staging did not stage both lines.');

    await frame.locator('.git-commit-composer textarea[name="message"]').fill(commitMessage);
    await frame.waitForFunction(() => document.querySelector('.git-commit-launch')?.disabled === false, undefined, { timeout: 10_000 });
    await frame.locator('.git-commit-launch').click();
    await frame.locator('.git-progress').waitFor({ state: 'visible', timeout: 10_000 });
    await frame.locator('.git-progress').waitFor({ state: 'hidden', timeout: 30_000 });
    await waitGit(['log', '-1', '--format=%s'], (value) => value === commitMessage, 'The staged commit did not appear in local Git history.');
    return { previousBranch, stagedPartial: partial, stagedWholeFile: whole, commitConfirmation: 'not-required-staged-commit' };
  };
  const preparation = preparedPush ? { commitConfirmation: 'preseeded-disposable-commit' } : await prepareCommit();
  await frame.locator('button.git-branch-picker').filter({ hasText: branch }).waitFor({ state: 'visible', timeout: 30_000 });

  const branchRef = `refs/heads/${branch}`;
  const localHead = runGit(['rev-parse', 'HEAD']);
  const beforeCancel = runGit(['ls-remote', 'origin', branchRef]);
  const pushesBeforeCancel = pushCount();
  await frame.locator('.git-push').click();
  await frame.locator('.git-dialog').waitFor({ state: 'visible' });
  await frame.locator('.git-dialog button[type="submit"]').click();
  await confirm('Push', { cancel: true, screenshotName: 'push-cancel' });
  await frame.locator('.git-progress').waitFor({ state: 'hidden', timeout: 30_000 });
  if (runGit(['ls-remote', 'origin', branchRef]) !== beforeCancel || pushCount() !== pushesBeforeCancel) {
    throw new Error('Cancelling the real Push confirmation changed the remote or started a Git push.');
  }

  await frame.locator('.git-push').click();
  await frame.locator('.git-dialog').waitFor({ state: 'visible' });
  await frame.locator('.git-dialog button[type="submit"]').click();
  await frame.locator('.git-progress').waitFor({ state: 'visible', timeout: 10_000 });
  const _pushConfirmation = await confirm('Push');
  await frame.locator('.git-progress').waitFor({ state: 'hidden', timeout: 30_000 });
  const upstream = await waitGit(['rev-parse', '--abbrev-ref', '@{upstream}'], (value) => value === `origin/${branch}`, 'Push did not set the upstream branch.');
  const remoteBranch = await waitGit(['ls-remote', 'origin', branchRef], (value) => value.split(/\s+/)[0] === localHead, 'Push did not update the isolated bare remote to local HEAD.');
  writeFileSync(path.join(path.dirname(screenshotDir), 'native-push-result.json'), JSON.stringify({
    cancelled: { before: beforeCancel, after: beforeCancel, pushStarts: 0 },
    approved: { localHead, remoteHead: remoteBranch.split(/\s+/)[0], pushStarts: pushCount() - pushesBeforeCancel }
  }, null, 2) + '\n', 'utf8');
  await frame.evaluate("(() => { document.querySelector('.git-back-graph')?.click(); })()");
  await frame.locator('.git-commit-list').waitFor({ state: 'visible' });
  await frame.locator('.git-commit-list').getByText(commitMessage, { exact: true }).waitFor({ state: 'visible' });
  const historyRows = await frame.locator('.git-commit-row').count();
  await page.screenshot({ path: path.join(screenshotDir, 'local-git-gui-native.png') });

  const unknownEvidenceFile = path.join(path.dirname(screenshotDir), 'native-unknown-write.json');
  const unknownWrite = { status: 'RUNNING', stage: 'before-force-push', pushCounts: {} };
  const recordUnknown = (values) => {
    Object.assign(unknownWrite, values);
    writeFileSync(unknownEvidenceFile, `${JSON.stringify(unknownWrite, null, 2)}\n`, 'utf8');
  };
  const verify = (condition, message) => { if (!condition) throw new Error(message); };
  const uncertainLeaseExpression = `(() => {
    const operation = [...document.querySelectorAll('.operation-status.failed')].find(item => item.textContent?.includes('SHA')
      && [...item.querySelectorAll('button')].some(button => button.textContent?.trim() === '核對寫入結果'));
    return !!operation && !!document.querySelector('.git-progress')?.textContent?.includes('結果待確認')
      && document.querySelector('.git-push')?.disabled === true && document.querySelector('.git-refresh')?.disabled === false;
  })()`;
  const readUnknownState = () => frame.evaluate(`({ progress: document.querySelector('.git-progress')?.textContent ?? '',
    writeBlocked: document.querySelector('.git-push')?.disabled === true,
    readAllowed: document.querySelector('.git-refresh')?.disabled === false,
    failedOperations: [...document.querySelectorAll('.operation-status.failed')].map(item => item.textContent?.trim()) })`);
  try {
    const localBefore = runGit(['rev-parse', 'HEAD']);
    const remoteBefore = runGit(['ls-remote', 'origin', `refs/heads/${branch}`]).split(/\s+/)[0];
    verify(remoteBefore === localBefore, 'The standalone race must begin with matching local and remote heads.');
    const raceTree = runGit(['rev-parse', 'HEAD^{tree}']);
    const raceCommit = runGit(['commit-tree', raceTree, '-p', localBefore, '-m', `Concurrent standalone remote update ${runId}`]);
    const beforeRace = pushCount();
    verify(beforeRace >= 1, 'The VS Code-only Git trace must contain the preceding confirmed Push.');
    unknownWrite.pushCounts.beforeRace = beforeRace;
    recordUnknown({ localBefore, remoteBefore, raceCommit });

    await frame.locator('.git-push').click();
    await frame.locator('.git-dialog').waitFor({ state: 'visible' });
    await frame.locator('.git-dialog input[name="force"]').check();
    await frame.locator('.git-dialog button[type="submit"]').click();
    await frame.locator('.git-progress').waitFor({ state: 'visible', timeout: 10_000 });
    const forceConfirmation = await confirm('Force Push', { beforeClick: (text) => {
      verify(text.includes(localBefore.slice(0, 12)), 'The real Force Push confirmation must identify the preflight HEAD.');
      // This owned local bare remote changes only after the real modal appears,
      // so the packaged extension must reject its now-stale force-with-lease.
      runGit(['push', '--force', 'origin', `${raceCommit}:refs/heads/${branch}`]);
      const remoteAtConfirmation = runGit(['ls-remote', 'origin', `refs/heads/${branch}`]).split(/\s+/)[0];
      verify(remoteAtConfirmation === raceCommit, 'The fixture must change the remote while the original Force Push modal is pending.');
      recordUnknown({ stage: 'remote-changed-before-confirmation', remoteAtConfirmation });
    } });
    await frame.waitUntil(uncertainLeaseExpression, 30_000,
      'A rejected standalone Force Push must retain an uncertain result, block writes and allow read refresh.');
    const rejectedLocalSha = runGit(['rev-parse', 'HEAD']);
    const rejectedRemoteSha = runGit(['ls-remote', 'origin', `refs/heads/${branch}`]).split(/\s+/)[0];
    verify(rejectedLocalSha === localBefore && rejectedRemoteSha === raceCommit, 'The rejected Force Push must preserve both actual Git heads.');
    const afterUnknown = pushCount();
    verify(afterUnknown === beforeRace + 1, 'The uncertain Force Push must issue exactly one additional VS Code Git Push.');
    unknownWrite.pushCounts.afterUnknown = afterUnknown;
    recordUnknown({ stage: 'unknown-write-protected', forcePushConfirmation: 'workbench-dom', forceConfirmation,
      rejectedLocalSha, rejectedRemoteSha, unknownState: await readUnknownState() });
    await page.screenshot({ path: path.join(screenshotDir, 'native-force-push-unknown.png') });

    const statusBeforeRefresh = new Set(gitStarts(readGitTrace(), 'status').map(event => event.sid));
    await frame.locator('.git-refresh').click();
    let refreshCommand;
    const refreshDeadline = Date.now() + 15_000;
    while (Date.now() < refreshDeadline && !refreshCommand) {
      const events = readGitTrace();
      refreshCommand = gitStarts(events, 'status').find(event => !statusBeforeRefresh.has(event.sid)
        && events.some(exit => exit.event === 'exit' && exit.sid === event.sid && exit.code === 0));
      if (!refreshCommand) await new Promise(resolve => setTimeout(resolve, 50));
    }
    verify(refreshCommand, 'The read refresh must execute and complete a real Git status while the write remains uncertain.');
    await frame.waitUntil(uncertainLeaseExpression, 15_000, 'Read refresh must preserve the uncertain write and its write lock.');
    const afterRefresh = pushCount();
    verify(afterRefresh === afterUnknown, 'Read refresh must not resend the uncertain Force Push.');
    unknownWrite.pushCounts.afterRefresh = afterRefresh;
    recordUnknown({ stage: 'read-refresh-complete-still-unknown', refreshCommand: { sid: refreshCommand.sid, argv: refreshCommand.argv },
      refreshedState: await readUnknownState() });
    await page.screenshot({ path: path.join(screenshotDir, 'native-unknown-after-refresh.png') });

    await frame.locator('.operation-status.failed button').filter({ hasText: '核對寫入結果', exact: true }).first().click();
    const resultConfirmation = await confirm('已確認未執行', { screenshotName: 'unknown-result' });
    await frame.waitUntil(`!document.querySelector('.git-progress') && document.querySelector('.git-push')?.disabled === false`, 15_000,
      'Explicit confirmed-not-executed must release the standalone write lock.');
    const confirmedLocalSha = runGit(['rev-parse', 'HEAD']);
    const confirmedRemoteSha = runGit(['ls-remote', 'origin', `refs/heads/${branch}`]).split(/\s+/)[0];
    verify(confirmedLocalSha === localBefore && confirmedRemoteSha === raceCommit, 'Manual result confirmation must leave both Git heads unchanged.');
    const afterManualConfirmation = pushCount();
    verify(afterManualConfirmation === afterUnknown, 'Manual result confirmation must update only the receipt and never resend Push.');
    unknownWrite.pushCounts.afterManualConfirmation = afterManualConfirmation;
    recordUnknown({ status: 'PASS', stage: 'manual-result-confirmed', manualConfirmation: 'workbench-dom', resultConfirmation,
      confirmedOutcome: 'none', confirmedLocalSha, confirmedRemoteSha, resolvedState: await readUnknownState(),
      noAutomaticResend: true, pushInvocations: gitStarts(readGitTrace(), 'push').map(event => ({ sid: event.sid, argv: event.argv })) });
    await page.screenshot({ path: path.join(screenshotDir, 'native-unknown-result-resolved.png') });
  } catch (error) {
    recordUnknown({ status: 'FAIL', error: error instanceof Error ? error.message : String(error) });
    await page.screenshot({ path: path.join(screenshotDir, 'native-unknown-failure.png') }).catch(() => undefined);
    throw error;
  }
  return {
    branch, ...preparation, cancelledPushPreservedRemote: true,
    commitMessage, pushUpstream: upstream, remoteBranch: remoteBranch.split(/\s+/)[0],
    pushConfirmation: 'workbench-dom', historyRows, unknownWrite
  };
}

async function main() {
  const localGitGui = process.argv.includes('--local-git-gui');
  const nativeConfirmation = process.argv.includes('--native-confirmation');
  if (nativeConfirmation && !localGitGui) throw new Error('--native-confirmation requires --local-git-gui.');
  const keys = localGitGui ? [] : environmentKeys();
  const startupDiagnostic = option('--startup-diagnostic', undefined);
  if (process.argv.includes('--startup-diagnostic') && !['resume', 'fresh-login'].includes(startupDiagnostic)) {
    throw new Error('--startup-diagnostic requires resume or fresh-login.');
  }
  const benchmark = !!startupDiagnostic || process.argv.includes('--benchmark') || process.env.GLW_LIVE_BENCHMARK === '1';
  const baseline = process.argv.includes('--baseline');
  if (baseline && !benchmark) throw new Error('--baseline is only supported in benchmark mode.');
  const benchmarkFixture = baseline || process.argv.includes('--baseline-vsix') || process.argv.includes('--baseline-version') ? 'load' : 'local20';
  const fixture = option('--fixture', benchmark ? benchmarkFixture : 'demo');
  if (!['demo', 'load', 'acceptance', 'local20'].includes(fixture)) throw new Error('Use --fixture demo, --fixture load, --fixture acceptance, or --fixture local20.');
  const label = option('--label', '');
  if (label && !/^[a-z0-9][a-z0-9-]{0,31}$/.test(label)) throw new Error('--label may contain only 1–32 lowercase letters, digits, and hyphens.');
  const defaultRunId = fixture === 'demo' ? 'demo' : fixture === 'local20' ? `local20-${Date.now().toString(36)}` : '';
  const runId = option('--run-id', process.env.GLW_RUN_ID ?? defaultRunId);
  if (!/^[a-z0-9][a-z0-9-]{3,39}$/.test(runId)) throw new Error('Provide --run-id with 4–40 lowercase letters, digits, and hyphens for the selected fixture.');
  const rounds = option('--rounds', startupDiagnostic ? '3' : benchmark ? '10' : '1');
  const roundCount = Number(rounds);
  if (!Number.isInteger(roundCount) || roundCount < 1 || roundCount > 10) throw new Error('Cold-start rounds must be 1–10.');
  const paired = process.argv.includes('--baseline-vsix') || process.argv.includes('--baseline-version');
  const baselineVsix = option('--baseline-vsix', undefined);
  const baselineVersion = option('--baseline-version', undefined);
  const heapDiagnostic = process.argv.includes('--heap-diagnostic');
  const gitGui = process.argv.includes('--git-gui') || process.env.GLW_LIVE_GIT_GUI === '1';
  const args = { gitGui, benchmark, baseline, fixture, runId, label, paired, heapDiagnostic, startupDiagnostic };
  if (fixture === 'local20' && (!benchmark || paired || baseline || heapDiagnostic || startupDiagnostic || gitGui || localGitGui || process.argv.includes('--compare-with'))) {
    throw new Error('--fixture local20 requires a standalone --benchmark run with no baseline or Git GUI mode.');
  }
  if (paired && (!baselineVsix || !/^\d+\.\d+\.\d+$/.test(baselineVersion ?? '') ||
    !benchmark || fixture !== 'load' || baseline || localGitGui || gitGui || process.argv.includes('--compare-with'))) {
    throw new Error('Paired load benchmarks require --benchmark, --baseline-vsix <file> and --baseline-version <version>.');
  }
  if (heapDiagnostic && (!paired || roundCount !== 1)) {
    throw new Error('--heap-diagnostic requires a paired load benchmark and --rounds 1.');
  }
  if (startupDiagnostic && (!paired || heapDiagnostic || roundCount !== 3)) {
    throw new Error('--startup-diagnostic requires a paired load fixture and three cold rounds per artifact.');
  }
  if (paired && !heapDiagnostic && !startupDiagnostic && roundCount !== 10) throw new Error('A paired benchmark requires 10 cold rounds per artifact.');
  if (fixture === 'acceptance' && (benchmark || args.gitGui)) {
    throw new Error('--fixture acceptance runs its own acceptance checks.');
  }
  const comparisonPath = option('--compare-with', undefined);
  let baselineReport;
  if (comparisonPath) {
    if (!benchmark) throw new Error('--compare-with is only supported in benchmark mode.');
    const baselinePath = path.resolve(comparisonPath);
    const baselineRelative = path.relative(path.join(ROOT, evidenceRuns), baselinePath);
    if (!baselineRelative || baselineRelative.split(path.sep)[0] === '..' || path.isAbsolute(baselineRelative)) {
      throw new Error('--compare-with must point to an existing report under .gitlab-workspace-validation/runs.');
    }
    baselineReport = JSON.parse(readFileSync(baselinePath, 'utf8'));
    if (baselineReport.schema !== 'GitLabWorkspaceLiveVerification/v1' || baselineReport.mode !== 'benchmark') {
      throw new Error('--compare-with must reference a completed live benchmark report.');
    }
  }
  const executable = verifyVsCodeExecutable();
  EVIDENCE = reserveEvidenceDirectory(ROOT, option('--evidence-dir'), startupDiagnostic ? 'startup-diagnostic' :
    heapDiagnostic ? 'heap-diagnostic' : localGitGui ? 'git-gui' : benchmark ? 'benchmark' : 'live');
  const packageInfo = preparePackagedExtension(option('--vsix', undefined));
  const artifactEvidence = { vsix: packageInfo.vsix, sha256: packageInfo.sha256 };
  if (localGitGui) {
    try {
      const result = nativeConfirmation
        ? await runNativeGitGuiStandalone(executable, packageInfo)
        : await runLocalGitGui(executable, packageInfo, false);
      const reportName = nativeConfirmation ? 'git-gui-local-native.json' : 'git-gui-local.json';
      writeFileSync(path.join(EVIDENCE, reportName), `${JSON.stringify(result, null, 2)}\n`, 'utf8');
      process.stdout.write(`${JSON.stringify({ mode: nativeConfirmation ? 'local-git-gui-native-confirmation' : 'local-git-gui', testedArtifact: artifactEvidence, result }, null, 2)}\n`);
      if (result.status !== 'PASS') process.exitCode = 1;
    } finally {
      removeOwnedTestDirectory(packageInfo.unpackRoot);
    }
    return;
  }
  let baselinePackage;
  try {
    const revision = { args: { ...args, label: paired ? label || 'release' : label }, packageInfo, results: [], failures: [] };
    const variants = [revision];
    if (paired) {
      baselinePackage = preparePackagedExtension(baselineVsix, baselineVersion);
      if (baselinePackage.sha256 === packageInfo.sha256) throw new Error('Paired benchmarks require distinct VSIX hashes.');
      variants.unshift({
        args: { ...args, baseline: true, label: label ? `${label}-baseline` : 'baseline' },
        packageInfo: baselinePackage, results: [], failures: []
      });
    }
    for (const key of keys) {
      let blocked = false;
      for (let round = 1; !blocked && round <= (benchmark ? roundCount : 1); round++) {
        const order = paired && round % 2 === 0 ? [revision, variants[0]] : variants;
        for (const [index, variant] of order.entries()) {
          const pairPosition = index + 1;
          if (paired) process.stderr.write(`[${key}] Pair ${round}/${roundCount}, position ${pairPosition}: ${variant.packageInfo.version}\n`);
          try {
            const result = await runOne(key, round, variant.args, executable, variant.packageInfo);
            variant.results.push({ ...result, round, ...(paired ? { pairPosition } : {}) });
          } catch (error) {
            const message = safeError(error);
            const status = classifyLiveStatus(error);
            variant.failures.push({ environment: key, baseUrl: ENVS[key].url, expectedGitLabVersion: ENVS[key].version,
              round, ...(paired ? { pairPosition } : {}), status, error: message });
            if (status === 'BLOCKED') {
              blocked = true;
              break;
            }
          }
        }
      }
    }
    if (paired) baselineReport = writeLiveSummary(keys, roundCount, variants[0]);
    const summary = writeLiveSummary(keys, roundCount, revision, baselineReport);
    if (summary.status !== 'PASS') process.exitCode = 1;
  } finally {
    removeOwnedTestDirectory(packageInfo.unpackRoot);
    if (baselinePackage) removeOwnedTestDirectory(baselinePackage.unpackRoot);
  }
}

function writeLiveSummary(keys, roundCount, { args, packageInfo, results, failures }, baselineReport) {
  const { label, fixture, runId } = args;
  const diagnostic = args.heapDiagnostic || args.startupDiagnostic;
  const artifactEvidence = { vsix: packageInfo.vsix, sha256: packageInfo.sha256, version: packageInfo.version };
  const summary = {
    schema: 'GitLabWorkspaceLiveVerification/v1', generatedAt: new Date().toISOString(),
    targets: keys.map(key => ({ environment: key, baseUrl: ENVS[key].url, expectedGitLabVersion: ENVS[key].version })),
    vscodeVersion: validatedVSCodeVersion, testedArtifact: artifactEvidence,
    mode: args.startupDiagnostic ? 'startup-diagnostic' : args.heapDiagnostic ? 'heap-diagnostic' :
      args.benchmark ? 'benchmark' : args.gitGui ? 'git-gui' : fixture === 'acceptance' ? 'live-acceptance' : 'live-smoke',
    ...(args.startupDiagnostic ? { startupScenario: args.startupDiagnostic } : {}),
    fixture, runId, ...(fixture === 'local20' ? { transport: 'synthetic-local-only' } : {}), ...(args.paired ? { paired: true } : {}),
    ...(label ? { label } : {}),
    environments: results, failures,
    ...(args.benchmark && !diagnostic ? { performance: keys.map((environment) => {
      const samples = results.filter((result) => result.environment === environment);
      const warmNavigation = samples.flatMap((sample) => sample.warmNavigationMs?.samples ?? []);
      const localSearch = samples.flatMap((sample) => sample.localRepoSearchMs?.samples ?? []);
      const localSearchApiRequests = samples.reduce((sum, sample) => sum + (Number(sample.localSearchApiRequests) || 0), 0);
      const navigationApiRequests = samples.reduce((sum, sample) => sum + (Number(sample.navigationApiRequests) || 0), 0);
      const coldReady = samples.map((sample) => sample.coldInteractiveReadyMs).filter(Number.isFinite);
      const warmP95Ms = percentile(warmNavigation, 0.95);
      const localSearchP95Ms = percentile(localSearch, 0.95);
      const narrowLayoutFailure = (!args.baseline || args.paired) &&
        samples.some((sample) => sample.narrowLayout && sample.narrowLayout.content > sample.narrowLayout.viewport + 1);
      const apiMetrics = samples.flatMap((sample) => sample.api ?? []);
      const operationCounts = samples.map((sample) => sample.operationCounts ?? { available: false });
      const operationMetricsAvailable = operationCounts.every((counts) => counts.available !== false &&
        Number.isFinite(Number(counts.gitCommands)) && Number.isFinite(Number(counts.webviewMessages?.sent)) && Number.isFinite(Number(counts.webviewMessages?.received)));
      const status = failures.some((failure) => failure.environment === environment && failure.status === 'FAIL') ? 'FAIL' :
        failures.some((failure) => failure.environment === environment) || samples.length !== roundCount ? 'BLOCKED' :
          warmP95Ms > 1_000 || localSearchP95Ms > 100 || localSearchApiRequests > 0 || narrowLayoutFailure ? 'FAIL' : 'PASS';
      return { environment, status, coldSessions: samples.length, coldInteractiveReadyMs: coldReady,
        warmOperations: warmNavigation.length, warmNavigationP95Ms: warmP95Ms, warmNavigationLimitMs: 1_000,
        localSearchSamples: localSearch.length, localSearchP95Ms, localSearchLimitMs: 100, localSearchApiRequests,
        navigationApiRequests,
        narrowLayoutFailure,
        apiRequests: apiMetrics.length,
        apiResponseBytes: apiMetrics.reduce((sum, metric) => sum + (metric.bytes ?? 0), 0),
        apiResponseSizeUnknownRequests: apiMetrics.filter((metric) => metric.bytes == null).length,
        operationMetricsStatus: operationMetricsAvailable ? 'PASS' : 'UNSUPPORTED',
        gitCommands: operationMetricsAvailable ? operationCounts.reduce((sum, counts) => sum + Number(counts.gitCommands), 0) : null,
        webviewMessagesSent: operationMetricsAvailable ? operationCounts.reduce((sum, counts) => sum + Number(counts.webviewMessages.sent), 0) : null,
        webviewMessagesReceived: operationMetricsAvailable ? operationCounts.reduce((sum, counts) => sum + Number(counts.webviewMessages.received), 0) : null };
    }) } : {})
  };
  if (baselineReport && !diagnostic) summary.baselineComparison = compareLiveBenchmarks(summary, baselineReport);
  const summaryStatuses = [
    ...failures.map((failure) => failure.status),
    ...(summary.performance?.map((result) => result.status) ?? []),
    ...(diagnostic && baselineReport ? [baselineReport.status] : []),
    ...(summary.baselineComparison ? [summary.baselineComparison.status] : [])
  ];
  summary.status = summaryStatuses.includes('FAIL') ? 'FAIL' : summaryStatuses.includes('BLOCKED') ? 'BLOCKED' : 'PASS';
  const modeName = summary.mode;
  const file = path.join(EVIDENCE, `${modeName}${label ? `-${label}` : ''}.json`);
  writeFileSync(file, `${JSON.stringify(summary, null, 2)}\n`, 'utf8');
  const overview = { evidence: path.relative(ROOT, file), mode: summary.mode, testedArtifact: artifactEvidence,
    status: summary.status, performance: summary.performance, baselineComparison: summary.baselineComparison, failures };
  const environments = results.map(({ environment, version, selectedGroup, projects, schemaBytes, coldStartToCdpMs,
    coldInteractiveReadyMs, warmNavigationMs, localRepoSearchMs, memory, gitGui }) => ({ environment, version,
    selectedGroup, projects, schemaBytes, coldStartToCdpMs, coldInteractiveReadyMs, warmNavigationMs,
    localRepoSearchMs, memory, gitGui }));
  process.stdout.write(`${JSON.stringify(args.paired ? overview : { ...overview, environments }, null, 2)}\n`);
  return summary;
}

main().catch((error) => {
  const message = error instanceof Error ? error.message : 'Live Extension Host validation failed.';
  const redacted = ['GLW_CURRENT_TOKEN', 'GLW_LIVE_TOKEN', 'GLW_ACCEPTANCE_SANDBOX_TOKEN'].reduce((value, name) => {
    const token = process.env[name];
    return token ? value.split(token).join('[redacted]') : value;
  }, message);
  process.stderr.write(`${redacted}\n`);
  process.exitCode = 1;
}).finally(() => {
  process.env.GLW_CURRENT_TOKEN = '';
  process.env.GLW_LIVE_TOKEN = '';
  process.env.GLW_ACCEPTANCE_SANDBOX_TOKEN = '';
});
