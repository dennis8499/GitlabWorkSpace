import { spawnSync } from 'node:child_process';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('../', import.meta.url));
const target = 'wasm32-unknown-unknown';
const destinations = {
  host: ['nodejs', 'out/wasm'],
  web: ['web', '.tmp/wasm/web']
};

function run(command, args, capture = false) {
  const result = spawnSync(command, args, {
    cwd: root,
    encoding: 'utf8',
    stdio: capture ? ['ignore', 'pipe', 'inherit'] : 'inherit',
    windowsHide: true
  });
  if (result.error?.code === 'ENOENT') {
    throw new Error(`${command} was not found. See CONTRIBUTING.md for the Rust build prerequisites.`, { cause: result.error });
  }
  if (result.error) throw result.error;
  if (result.status !== 0) throw new Error(`${command} ${args.join(' ')} exited with status ${result.status}`);
  return result.stdout?.trim();
}

const [destination = 'all', ...extra] = process.argv.slice(2);
if (destination === 'test' && extra.length === 0) {
  run('cargo', ['test', '--locked', '-p', 'gitlab-workspace-core']);
  process.exit(0);
}
if (extra.length || (destination !== 'all' && !Object.hasOwn(destinations, destination))) {
  throw new Error('Usage: node scripts/build-wasm.mjs [host|web|all|test]');
}

const manifest = await readFile(path.join(root, 'Cargo.toml'), 'utf8');
const version = /^wasm-bindgen\s*=\s*"=([\d.]+)"$/m.exec(manifest)?.[1];
if (!version) throw new Error('Cargo.toml must pin the wasm-bindgen version.');
if (run('wasm-bindgen', ['--version'], true) !== `wasm-bindgen ${version}`) {
  throw new Error(`Install the matching CLI with cargo install wasm-bindgen-cli --locked --version ${version}`);
}

function build(platform) {
  const directory = path.join('target', platform);
  const release = path.join(directory, target, 'release');
  const [bindings, outDir] = destinations[platform];
  const cargo = ['build', '--locked', '--release', '--target', target, '--target-dir', directory, '--no-default-features'];
  const bind = ['--target', bindings, '--out-dir', outDir];
  run('cargo', [...cargo, '--features', platform, '-p', 'gitlab-workspace-wasm']);
  run('wasm-bindgen', [path.join(release, 'gitlab_workspace_wasm.wasm'), ...bind, '--out-name', 'workspace_core']);
  if (platform !== 'web') return;
  for (const [feature, name] of [
    ['git', 'git_graph_view'], ['accounts', 'account_panel_view'],
    ['issues', 'issue_panel_view'], ['issue-layout', 'issue_graph_layout'],
    ['codex', 'codex_runs_view']
  ]) {
    run('cargo', [...cargo, '--features', feature, '-p', 'gitlab-workspace-webview']);
    const modulePath = feature === 'issue-layout' ? ['--omit-default-module-path'] : [];
    run('wasm-bindgen', [path.join(release, 'gitlab_workspace_webview.wasm'), ...bind, '--out-name', name, ...modulePath]);
  }
}

if (destination !== 'web') build('host');
if (destination !== 'host') build('web');
