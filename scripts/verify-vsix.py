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
    verified_assets = set()

    def asset(name):
        if not isinstance(name, str) or not name or any(char in name for char in '\\:?#\0') or any(part in ('', '.', '..') for part in name.split('/')):
            raise ValueError('Unsafe Webview asset path')
        if name in verified_assets:
            return
        relative = prefix + name
        if archive.read('extension/' + relative) != (ROOT / relative).read_bytes():
            raise ValueError('Missing or stale packaged Webview dependency: ' + name)
        verified_assets.add(name)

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
    for name in ('dashboard.html', 'dashboard.css', 'codicon.ttf'):
        asset(name)

def verify_core(archive: zipfile.ZipFile) -> None:
    # Resolve from the packaged TypeScript build alone, including transitive modules.
    with tempfile.TemporaryDirectory(prefix='gitlab-workspace-core-') as directory:
        root = Path(directory)
        for name in archive.namelist():
            if name.startswith('extension/out/src/') and name.endswith('.js'):
                if '..' in name.split('/') or '\\' in name or ':' in name:
                    raise ValueError('Invalid packaged Host dependency')
                if archive.read(name) != (ROOT / name.removeprefix('extension/')).read_bytes():
                    raise ValueError('Stale packaged Host dependency: ' + name)
                archive.extract(name, root)
        script = '''
const assert = require('node:assert/strict');
const { normalizeWorkspaceMode } = require('./workspace/workspaceProtocol');
const { layoutGitGraph } = require('./git/gitGraphLayout');
const { parseTimeEntryDuration } = require('./workspace/timeTracker');
assert.equal(normalizeWorkspaceMode('admin'), 'developer');
assert.deepEqual(layoutGitGraph([]), { rows: new Map(), lanes: 1 });
assert.equal(parseTimeEntryDuration('1h30m'), 5400);
'''
        subprocess.run(['node', '-e', script], cwd=root / 'extension/out/src', check=True, timeout=30)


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
  write('.agents/skills/bmod-' + code + '/bmod.toml', '[bmod]\\ncode = "' + code + '"\\nversion = "7.2.1"\\nskills = ["' + skill + '"]\\n');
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
    if (parsed.version !== '7.2.1' || parsed.installation.state !== 'ready' || parsed.compatibility !== 'verified' ||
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
        for name in RUNTIME_RESOURCES:
            if archive.read('extension/' + name) != (ROOT / name).read_bytes():
                raise ValueError('Missing or stale packaged resource: ' + name)
        for name in ('out/src/navigationViews.js', 'out/src/workspace/workspacePanel.js',
                     'out/src/workspace/bmadEntrypoints.js',
                     'out/src/workspace/bmadArtifactStore.js', 'out/src/workspace/bmadContinuation.js',
                     'out/src/codex/terminal.js', 'out/src/codex/manualTerminal.js', 'out/src/codex/buildAutoCli.js',
                     'out/src/workspace/workflowKitReleases.js'):
            if 'extension/' + name not in members:
                raise ValueError('Missing packaged Host dependency: ' + name)
        verify_webview_dependencies(archive)
        if any(name.startswith('extension/resources/issue-webview/issue-test.') for name in members):
            raise ValueError('VSIX contains a test Webview module')
        if any(name.endswith('.wasm') or name.startswith('extension/out/wasm/') for name in members):
            raise ValueError('VSIX contains a retired WebAssembly module')
        verify_core(archive)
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
