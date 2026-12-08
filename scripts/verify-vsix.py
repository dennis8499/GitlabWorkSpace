from pathlib import Path
import hashlib
import io
import json
import subprocess
import sys
import tempfile
import zipfile

ROOT = Path(__file__).resolve().parents[1]
MANIFEST = json.loads((ROOT / 'package.json').read_text(encoding='utf-8'))
VSIX_PATH = ROOT / 'dist' / f"{MANIFEST['name']}-{MANIFEST['version']}.vsix"
RUNTIME_RESOURCES = tuple(json.loads(Path(__file__).with_name('vsix-runtime-resources.json').read_text(encoding='utf-8')))
HOST_WASM = ('out/wasm/workspace_core.js', 'out/wasm/workspace_core_bg.wasm')
WASM_HEADER = b'\x00asm\x01\x00\x00\x00'


def verify_webview_dependencies(archive: zipfile.ZipFile) -> None:
    """Validate every lazy module against the same build output as the entry."""
    prefix = 'resources/issue-webview/'
    manifest_name = prefix + 'asset-manifest.json'
    manifest_bytes = archive.read('extension/' + manifest_name)
    if manifest_bytes != (ROOT / manifest_name).read_bytes():
        raise ValueError('Missing or stale packaged Webview manifest')
    manifest = json.loads(manifest_bytes)
    if not isinstance(manifest, dict):
        raise ValueError('Invalid Webview manifest')
    entries = [key for key, chunk in manifest.items()
               if isinstance(chunk, dict) and chunk.get('isEntry') is True and chunk.get('file') == 'dashboard.js']
    if len(entries) != 1:
        raise ValueError('Webview manifest requires one dashboard entry')
    visited = set()
    wasm_assets = set()

    def asset(name):
        if not isinstance(name, str) or not name or any(char in name for char in '\\:?#\0') or any(part in ('', '.', '..') for part in name.split('/')):
            raise ValueError('Unsafe Webview asset path')
        relative = prefix + name
        packaged = archive.read('extension/' + relative)
        if packaged != (ROOT / relative).read_bytes():
            raise ValueError('Missing or stale packaged Webview dependency: ' + name)
        if name.endswith('.wasm'):
            if not packaged.startswith(WASM_HEADER):
                raise ValueError('Invalid packaged WebAssembly module: ' + name)
            wasm_assets.add(name)

    def visit(key):
        if key in visited:
            return
        chunk = manifest.get(key)
        if not isinstance(chunk, dict):
            raise ValueError('Missing Webview manifest dependency: ' + str(key))
        visited.add(key)
        asset(chunk.get('file'))
        for field in ('css', 'assets', 'imports', 'dynamicImports'):
            values = chunk.get(field, [])
            if not isinstance(values, list) or any(not isinstance(value, str) for value in values):
                raise ValueError('Invalid Webview manifest ' + field)
            for value in values:
                if field in ('imports', 'dynamicImports'):
                    visit(value)
                else:
                    asset(value)

    visit(entries[0])
    if not {'workspace_core_bg.wasm', 'git_graph_view_bg.wasm', 'account_panel_view_bg.wasm',
            'issue_panel_view_bg.wasm', 'issue_graph_layout_bg.wasm', 'codex_runs_view_bg.wasm'}.issubset(wasm_assets):
        raise ValueError('The packaged dashboard is missing a required WebAssembly dependency')


def verify_host_wasm(archive: zipfile.ZipFile) -> None:
    with tempfile.TemporaryDirectory(prefix='gitlab-workspace-host-wasm-') as temporary:
        root = Path(temporary)
        for name in HOST_WASM:
            data = archive.read('extension/' + name)
            if data != (ROOT / name).read_bytes():
                raise ValueError('Missing or stale packaged Host dependency: ' + name)
            (root / Path(name).name).write_bytes(data)
        script = """
const assert = require('node:assert/strict');
const core = require(process.argv[1]);
assert.equal(core.abiVersion(), 1);
assert.equal(core.normalizeWorkspaceMode('admin'), 'developer');
assert.deepEqual(core.layoutGitGraph([]), { rows: [], lanes: 1 });
assert.equal(core.parseTimeEntryDuration('1h30m'), 5400);
assert.equal(new core.IssueTimerState().list().length, 0);
"""
        result = subprocess.run(['node', '-e', script, str(root / Path(HOST_WASM[0]).name)],
                                cwd=root, capture_output=True, text=True, encoding='utf-8', timeout=30)
        if result.returncode:
            raise ValueError('Packaged Host WASM could not be loaded: ' + result.stderr[-4000:])

def verify_bmad_parsers(archive: zipfile.ZipFile) -> None:
    """Resolve parsers from the delivered extension, independently of this checkout."""
    prefixes = ('extension/node_modules/yaml/', 'extension/node_modules/smol-toml/')
    reader = 'extension/out/src/workspace/bmadWorkflow.js'
    guide = 'extension/out/src/workspace/bmadGuide.js'
    entrypoints = 'extension/out/src/workspace/bmadEntrypoints.js'
    output_paths = 'extension/out/src/workspace/bmadOutputPaths.js'
    catalog = 'extension/resources/bmad/bmad-help.csv'
    with tempfile.TemporaryDirectory(prefix='gitlab-workspace-bmad-vsix-') as temporary:
        root = Path(temporary)
        for name in archive.namelist():
            if name.endswith('/') or not (name.startswith(prefixes) or name in (reader, guide, entrypoints, output_paths, catalog)):
                continue
            parts = name.split('/')
            if any(part in ('', '.', '..') or '\\' in part for part in parts):
                raise ValueError('Unsafe packaged BMAD runtime path')
            target = root.joinpath(*parts)
            target.parent.mkdir(parents=True, exist_ok=True)
            target.write_bytes(archive.read(name))
        script = """
const fs = require('node:fs'), path = require('node:path');
const root = path.resolve(process.argv[1], 'extension');
const filename = path.join(root, 'out/src/workspace/bmadWorkflow.js');
const local = require('node:module').createRequire(filename);
for (const name of ['yaml', 'smol-toml']) {
  const resolved = local.resolve(name);
  if (!resolved.startsWith(root + path.sep)) throw new Error('Parser resolved outside delivered VSIX: ' + name);
}
const fixture = path.join(process.argv[1], 'parser-fixture');
function write(relative, body) {
  const file = path.join(fixture, relative);
  fs.mkdirSync(path.dirname(file), {recursive:true});
  fs.writeFileSync(file, body);
}
write('_bmad/config.toml', '[core]\\noutput_folder = "_bmad-output"\\nactive_initiative = "epic-parser"\\n');
for (const [code, skill] of [['core-tools', 'bmad'], ['method', 'bmad-build']]) {
  write('.agents/skills/bmod-' + code + '/bmod.toml', '[bmod]\\ncode = "' + code + '"\\nversion = "7.2.0"\\nskills = ["' + skill + '"]\\n');
  write('.agents/skills/' + skill + '/SKILL.md', '# Fixture');
}
for (const name of [
  'scripts/config_utils.py', 'scripts/resolve_config.py', 'scripts/render_skill.py',
  'method/scripts/tickets.py', 'method/scripts/spec_lint.py', 'method/scripts/frontmatter.py'
]) write('_bmad/' + name, '# Fixture');
write('.agents/skills/bmad-build/bmod.toml', '[skill]\\nrecommended_skills = ["bmad", { skill = "bmad-agent-po" }]\\n');
write('_bmad-output/epic-parser/tickets/tickets.toml', '[[entry]]\\nid = 1\\ntype = "story"\\ntitle = "Parse both formats"\\nafter = [2, "3.4"]\\n');
write('_bmad-output/epic-parser/tickets/story-parser-plan.md', '---\\ntype: feature\\nticket: 1\\nstatus: built\\n---\\n');
const bundledCatalog = fs.readFileSync(path.join(root, 'resources/bmad/bmad-help.csv'), 'utf8');
Promise.all([local(filename).readBmadWorkflow({bundledCatalog}),
  local(filename).readBmadWorkflow({root:fixture, bundledCatalog})])
  .then(([catalog, parsed]) => {
    if (catalog.nodes.length !== 24) throw new Error('Packaged BMAD catalog is incomplete');
    if (parsed.version !== '7.2.0' || parsed.installation.state !== 'ready' || parsed.compatibility !== 'verified' ||
        parsed.stories[0]?.nativeStatus !== 'built' || parsed.observation.state === 'error') {
      throw new Error('Packaged lazy YAML/TOML parsers did not read the fixture');
    }
  })
  .catch(error => { console.error(error); process.exitCode = 1; });
"""
        result = subprocess.run(['node', '-e', script, str(root)], cwd=root,
                                capture_output=True, text=True, encoding='utf-8', timeout=30)
        if result.returncode:
            raise ValueError('Packaged BMAD runtime could not load its parsers: ' + result.stderr[-4000:])


def main():
    with zipfile.ZipFile(VSIX_PATH) as archive:
        if archive.testzip():
            raise ValueError('VSIX CRC failed')
        members = set(archive.namelist())
        manifest = json.loads(archive.read('extension/package.json'))
        if manifest['version'] != MANIFEST['version'] or manifest['name'] != MANIFEST['name']:
            raise ValueError('Packaged Extension identity differs')
        for name in (*RUNTIME_RESOURCES, 'resources/issue-webview/dashboard.html', 'resources/issue-webview/dashboard.js',
                     'resources/issue-webview/dashboard.css', 'resources/issue-webview/codicon.ttf',
                     'out/src/navigationViews.js', 'out/src/workspace/workspacePanel.js',
                     'out/src/workspace/bmadEntrypoints.js',
                     'out/src/workspace/bmadArtifactStore.js', 'out/src/workspace/bmadContinuation.js',
                     'out/src/codex/terminal.js', 'out/src/codex/manualTerminal.js', 'out/src/codex/buildAutoCli.js',
                     'out/src/workspace/workflowKitReleases.js'):
            if archive.read('extension/' + name) != (ROOT / name).read_bytes():
                raise ValueError('Missing or stale packaged resource: ' + name)
        verify_webview_dependencies(archive)
        verify_host_wasm(archive)
        forbidden = ('extension/.agents/', 'extension/.codex/', 'extension/.aws/',
                     'extension/resources/sidebar-webview/', 'extension/resources/offline-tools/', 'extension/resources/workflow-kit/',
                     'extension/.github/', 'extension/scripts/', 'extension/test/', 'extension/.npm-cache/')
        if any(name.startswith(forbidden) or name.endswith('.log') or name in (
            'extension/resources/workflow-kit-installer.py', 'extension/resources/tool-installer.py',
            'extension/out/src/quickActionsView.js') for name in members):
            raise ValueError('VSIX contains a local installation package, installer, test or development resource')
        retired_codex = ('appServer', 'adapter', 'bridge', 'buildAutoProbe', 'processHost', 'rpcError', 'taskWorkspace')
        codex_prefix = 'extension/out/src/codex/'
        if any(name.startswith(codex_prefix + 'generated/') or name in (
            codex_prefix + module + '.js' for module in retired_codex) for name in members):
            raise ValueError('VSIX contains a retired Codex runtime module')
        for entry in archive.infolist():
            if entry.compress_type not in (zipfile.ZIP_STORED, zipfile.ZIP_DEFLATED) or entry.compress_type == zipfile.ZIP_DEFLATED and entry.compress_size >= entry.file_size:
                raise ValueError('VSIX compression contract differs')
        verify_bmad_parsers(archive)
    expected = hashlib.sha256(VSIX_PATH.read_bytes()).hexdigest() + '  ' + VSIX_PATH.name + '\n'
    if (ROOT / 'dist/SHA256SUMS').read_text(encoding='ascii') != expected:
        raise ValueError('Extension checksums must contain exactly the VSIX')
    print(f'Verified {VSIX_PATH.name}: online installation bridge, no bundled package')
    return 0

def extract_verified(vsix: Path, destination: Path, sha256: str) -> None:
    data = vsix.read_bytes()
    if hashlib.sha256(data).hexdigest() != sha256:
        raise ValueError('VSIX bytes differ from the requested SHA-256')
    with zipfile.ZipFile(io.BytesIO(data)) as archive:
        archive.extractall(destination)


if __name__ == '__main__':
    if len(sys.argv) == 5 and sys.argv[1] == '--extract':
        extract_verified(Path(sys.argv[2]), Path(sys.argv[3]), sys.argv[4])
    else:
        raise SystemExit(main())
