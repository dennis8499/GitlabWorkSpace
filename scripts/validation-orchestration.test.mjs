import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtemp, mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { acquireValidationLock, preparationInputs } from './validation-runtime.mjs';

async function fixture(t) {
  const root = await mkdtemp(path.join(os.tmpdir(), 'glw-orchestration-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  const directories = new Set(['.github', 'src', 'test', 'scripts', 'docs', 'rust', 'resources/bmad', 'resources/codicons']);
  async function put(name, contents) {
    await mkdir(path.dirname(path.join(root, name)), { recursive: true });
    await writeFile(path.join(root, name), contents);
  }
  for (const name of preparationInputs()) {
    if (directories.has(name)) await mkdir(path.join(root, name), { recursive: true });
    else await put(name, '{}');
  }
  await put('package.json', JSON.stringify({ version: '1.2.3' }));
  await put('node_modules/eslint/bin/eslint.js', "if(process.env.FAKE_LINT_FAILURE==='1')process.exit(8);");
  await put('test/network-test-environment.cjs', await readFile(new URL('../test/network-test-environment.cjs', import.meta.url), 'utf8'));
  for (const name of ['run-validation.mjs', 'validation-runtime.mjs', 'browser-module-boundary.mjs', 'vsix-runtime-resources.json']) {
    await put(`scripts/${name}`, await readFile(new URL(name, import.meta.url), 'utf8'));
  }
  const write = `const put=(name,data='built')=>{fs.mkdirSync(path.dirname(name),{recursive:true});fs.writeFileSync(name,data);};`;
  const header = `import fs from 'node:fs';import path from 'node:path';${write}`;
  await put('scripts/clean-compiled.mjs', `${header}fs.rmSync('out',{recursive:true,force:true});`);
  await put('scripts/build-wasm.mjs', `${header}
    const mode=process.argv.at(-1);
    if(mode==='all'||mode==='host'){put('out/wasm/workspace_core.js');put('out/wasm/workspace_core_bg.wasm');}
    if(mode==='all'||mode==='web')put('.tmp/wasm/web/workspace_core.js');`);
  await put('node_modules/typescript/bin/tsc', `${header}
    if(process.argv.at(-1)==='.'){
      put('out/src/extension.js');put('out/test/unit/unit.test.js',"require('node:test')('unit',()=>{});");
    }`);
  await put('node_modules/vite/bin/vite.js', `${header}
    const name=process.argv.at(-1);if(name.includes('dashboard'))put('resources/issue-webview/dashboard.js');
    else put('resources/issue-webview/issue-test.js');`);
  await put('scripts/run-python.mjs', `${header}
    if(process.env.FAKE_PYTHON_FAILURE==='1' && process.argv[2]==='test/release/one_test.py')process.exit(7);`);
  await put('scripts/run-extension-tests.mjs', `${header}
    if(process.argv[2]==='--preflight')put(process.argv[3],'{}');
    else if(process.env.FAKE_HOST_FAILURE==='1')process.exit(9);`);
  await put('scripts/test-workspace-trust.mjs', '');
  await put('scripts/package-extension.mjs', `${header}
    import {assertPrepared} from './validation-runtime.mjs';
    await assertPrepared(process.cwd(),['compile','webview']);
    put('dist/gitlab-workspace-1.2.3.vsix');put('dist/SHA256SUMS');`);
  await put('scripts/tooling.test.mjs', "import test from 'node:test';test('tooling',()=>{});");
  await put('node_modules/@cucumber/cucumber/bin/cucumber.js', '');
  for (const name of ['dashboard.test.mjs', 'skills-guide.test.mjs']) {
    await put(`test/behavior/${name}`, "import test from 'node:test';test('behavior',()=>{if(process.env.FAKE_BEHAVIOR_FAILURE==='1')throw new Error('Behavior fixture failed');});");
  }
  await put('test/release/one_test.py', '# discovered Python suite');
  await put('test/release/two_test.py', '# second discovered Python suite');
  await put('test/release/workflowkit_131_integration_test.py', '# historical installer fixture');
  const evidenceDir = path.join(root, 'evidence');
  function run(environment = {}, mode = 'all', args = []) {
    const env = { ...process.env, GITLAB_WORKSPACE_VALIDATION_DIR: evidenceDir, ...environment };
    delete env.NODE_TEST_CONTEXT;
    return spawnSync(process.execPath, ['scripts/run-validation.mjs', mode, ...args], { cwd: root, encoding: 'utf8',
      env });
  }
  return { root, evidenceDir, run };
}

function assertExtensionHost(result, evidenceDir) {
  const ids = result.stages.map(stage => stage.id);
  for (const id of ['host-preflight', 'compile', 'build-dashboard', 'extension']) {
    assert.equal(ids.filter(value => value === id).length, 1, id);
  }
  const stage = result.stages.find(stage => stage.id === 'extension');
  assert.equal(stage.command[stage.command.indexOf('--preflight-file') + 1], path.join(evidenceDir, 'extension-host.json'));
  assert.equal(path.dirname(stage.log), evidenceDir);
  assert.ok(stage.command.includes('--forbid-only')); assert.ok(stage.command.includes('--fail-zero'));
  assert.ok(ids.indexOf('build-dashboard') < ids.indexOf('extension'));
  if (ids.includes('unit')) assert.ok(ids.indexOf('extension') < ids.indexOf('unit'));
  if (ids.includes('package')) assert.ok(ids.indexOf('extension') < ids.indexOf('package'));
}

test('full validation builds once, discovers suites, and packages only after every gate', async t => {
  const { root, evidenceDir, run } = await fixture(t);
  const child = run();
  assert.equal(child.status, 0, child.stderr || child.stdout);
  const result = JSON.parse(await readFile(path.join(evidenceDir, 'timings.json'), 'utf8'));
  assert.equal(result.status, 'success');
  assert.equal(result.success, true);
  const ids = result.stages.map(stage => stage.id);
  for (const id of ['lint', 'compile', 'build-dashboard', 'build-issue-tests', 'behavior-node', 'package', 'verify-package']) {
    assert.equal(ids.filter(value => value === id).length, 1, id);
  }
  assert.ok(ids.includes('workspace-trust'));
  assert.equal(ids.includes('build-sidebar'), false);
  assert.equal(ids.some(id => id.startsWith('legacy-')), false);
  assert.deepEqual(ids.filter(id => id.startsWith('release-') && id !== 'release-tooling').sort(), ['release-one', 'release-two']);
  assert.equal(ids.includes('build-kit'), false, 'Extension validation never builds a local installation package');
  assert.ok(ids.indexOf('extension') < ids.indexOf('unit'));
  assertExtensionHost(result, evidenceDir);
  assert.equal(ids.at(-2), 'package');
  assert.equal(ids.at(-1), 'verify-package');
  assert.ok(await readFile(path.join(root, 'dist/gitlab-workspace-1.2.3.vsix')));
});

test('quick validates types and current unit/tooling without bundles, editor or installers', async t => {
  const { evidenceDir, run } = await fixture(t);
  const child = run({}, 'quick');
  assert.equal(child.status, 0, child.stderr || child.stdout);
  const result = JSON.parse(await readFile(path.join(evidenceDir, 'timings.json'), 'utf8'));
  assert.deepEqual(result.stages.map(stage => stage.id), ['lint', 'clean-compiled', 'build-wasm', 'compile', 'typecheck-webview', 'test-rust', 'unit', 'release-tooling']);
  assert.ok(result.stages[0].command.includes('--cache-strategy'));
});

test('unit needs only lint and host compilation', async t => {
  const { evidenceDir, run } = await fixture(t);
  const child = run({}, 'unit');
  assert.equal(child.status, 0, child.stderr || child.stdout);
  const result = JSON.parse(await readFile(path.join(evidenceDir, 'timings.json'), 'utf8'));
  assert.deepEqual(result.stages.map(stage => stage.id), ['lint', 'clean-compiled', 'build-wasm', 'compile', 'test-rust', 'unit']);
});

test('UI validates current behavior and real host core once before packaging', async t => {
  const { evidenceDir, run } = await fixture(t);
  const child = run({}, 'ui');
  assert.equal(child.status, 0, child.stderr || child.stdout);
  const result = JSON.parse(await readFile(path.join(evidenceDir, 'timings.json'), 'utf8'));
  const ids = result.stages.map(stage => stage.id);
  for (const id of ['compile', 'build-dashboard', 'build-issue-tests', 'extension', 'workspace-trust', 'unit', 'behavior-node', 'release-tooling', 'package', 'verify-package']) {
    assert.equal(ids.filter(value => value === id).length, 1, id);
  }
  const host = result.stages.find(stage => stage.id === 'extension');
  assert.equal(host.command[host.command.indexOf('--grep') + 1], '^Pinned WorkflowKit installation ');
  assert.ok(host.command.includes('--invert'));
  assertExtensionHost(result, evidenceDir);
  assert.ok(!ids.includes('build-sidebar'));
  assert.deepEqual(ids.filter(id => id.startsWith('release-')), ['release-tooling']);
});

test('extension validation discovers the Host suites without a dedicated Codex workbench pass', async t => {
  const { evidenceDir, run } = await fixture(t);
  const child = run({}, 'extension');
  assert.equal(child.status, 0, child.stderr || child.stdout);
  const result = JSON.parse(await readFile(path.join(evidenceDir, 'timings.json'), 'utf8'));
  assertExtensionHost(result, evidenceDir);
  const host = result.stages.at(-1);
  assert.equal(host.id, 'extension');
  assert.equal(host.command.includes('--grep'), false);
});

test('UI behavior regressions fail before a package can be produced', async t => {
  const { root, evidenceDir, run } = await fixture(t);
  const child = run({ FAKE_BEHAVIOR_FAILURE: '1' }, 'ui');
  assert.equal(child.status, 1);
  const result = JSON.parse(await readFile(path.join(evidenceDir, 'timings.json'), 'utf8'));
  assert.equal(result.stages.at(-1).id, 'behavior-node');
  assert.equal(result.stages.at(-1).exitCode, 1);
  assert.equal(result.stages.some(stage => stage.id === 'package'), false);
  await assert.rejects(readFile(path.join(root, 'dist/gitlab-workspace-1.2.3.vsix')), { code: 'ENOENT' });
});

for (const workers of ['1', '2']) test(`compatibility records each current release suite in an isolated log with ${workers} worker(s)`, async t => {
  const { evidenceDir, run } = await fixture(t);
  const child = run({ GITLAB_WORKSPACE_TEST_WORKERS: workers, FAKE_PYTHON_FAILURE: '1' }, 'compatibility');
  assert.equal(child.status, 1, child.stderr || child.stdout);
  const result = JSON.parse(await readFile(path.join(evidenceDir, 'timings.json'), 'utf8'));
  assert.equal(result.status, 'failed');
  assert.equal(result.workers, Number(workers));
  const jobs = result.stages.filter(stage => stage.id.startsWith('release-'));
  assert.deepEqual(jobs.map(stage => [stage.id, stage.exitCode]).sort(), [['release-one', 7], ['release-two', 0]]);
  assert.equal(new Set(jobs.map(stage => stage.log)).size, 2);
  assert.ok(!result.stages.some(stage => ['unit', 'behavior-node', 'package', 'verify-package'].includes(stage.id)));
  const host = result.stages.find(stage => stage.id === 'extension');
  assert.equal(host.command[host.command.indexOf('--grep') + 1], '^Pinned WorkflowKit installation ');
  assert.ok(!host.command.includes('--invert'));
  assertExtensionHost(result, evidenceDir);
});

test('retired legacy profile is rejected before starting validation', async t => {
  const { root, evidenceDir, run } = await fixture(t);
  const child = run({}, 'legacy');
  assert.equal(child.status, 1, child.stderr || child.stdout);
  assert.match(child.stderr, /Usage: run-validation\.mjs/);
  await assert.rejects(readFile(path.join(evidenceDir, 'timings.json')), { code: 'ENOENT' });
  await assert.rejects(readFile(path.join(root, 'out', 'src', 'extension.js')), { code: 'ENOENT' });
});

test('prepared execution acquires the lock before checking or changing evidence', async t => {
  const { root, evidenceDir, run } = await fixture(t);
  const lease = await acquireValidationLock(root, { mode: 'another-builder' });
  try {
    const child = run({}, 'quick', ['--prepared']);
    assert.equal(child.status, 1);
    assert.match(child.stderr, /Another validation command owns/);
    assert.doesNotMatch(child.stderr, /Prepared build is missing/);
    await assert.rejects(readFile(path.join(evidenceDir, 'timings.json')), { code: 'ENOENT' });
  } finally { await lease.release(); }
});

test('nested prepublish can borrow only a live matching lease and still rejects stale outputs', async t => {
  const { root, run } = await fixture(t);
  const prepared = run({}, 'prepare');
  assert.equal(prepared.status, 0, prepared.stderr || prepared.stdout);
  const lease = await acquireValidationLock(root, { mode: 'package' });
  const env = { GITLAB_WORKSPACE_PREPARED: '1', GITLAB_WORKSPACE_VALIDATION_LOCK_TOKEN: lease.token };
  try {
    assert.equal(run(env, 'prepublish').status, 0);
    assert.match(run({ ...env, GITLAB_WORKSPACE_VALIDATION_LOCK_TOKEN: 'wrong-token' }, 'prepublish').stderr, /Another validation command owns/);
    await writeFile(path.join(root, 'out/src/extension.js'), 'changed');
    const stale = run(env, 'prepublish');
    assert.equal(stale.status, 1);
    assert.match(stale.stderr, /Prepared build is missing, changed, or incomplete/);
  } finally { await lease.release(); }
});

test('lint failure stops before compilation, editor launch and packaging', async t => {
  const { evidenceDir, run } = await fixture(t);
  const child = run({ FAKE_LINT_FAILURE: '1' });
  assert.equal(child.status, 1, child.stdout);
  const result = JSON.parse(await readFile(path.join(evidenceDir, 'timings.json'), 'utf8'));
  assert.deepEqual(result.stages.map(stage => stage.id), ['lint']);
  assert.equal(result.stages[0].exitCode, 8);
});

test('full validation records an Extension Host test failure and continues without packaging', async t => {
  const { root, evidenceDir, run } = await fixture(t);
  const child = run({ FAKE_HOST_FAILURE: '1' });
  assert.equal(child.status, 1, child.stdout);
  const result = JSON.parse(await readFile(path.join(evidenceDir, 'timings.json'), 'utf8'));
  assert.equal(result.status, 'failed');
  assert.equal(result.success, false);
  const host = result.stages.find(stage => stage.id === 'extension');
  assert.equal(host?.exitCode, 9);
  for (const id of ['unit', 'behavior-issues', 'release-tooling', 'release-one', 'release-two']) {
    assert.equal(result.stages.find(stage => stage.id === id)?.exitCode, 0, id);
  }
  assert.ok(!result.stages.some(stage => ['package', 'verify-package'].includes(stage.id)));
  await assert.rejects(readFile(path.join(root, 'dist/gitlab-workspace-1.2.3.vsix')), { code: 'ENOENT' });
});

test('an independent Extension checkout validates without the extracted Python bundle suites', async t => {
  const { root, evidenceDir, run } = await fixture(t);
  await rm(path.join(root, 'test/release'), { recursive: true });
  const child = run();
  assert.equal(child.status, 0, child.stderr || child.stdout);
  const result = JSON.parse(await readFile(path.join(evidenceDir, 'timings.json'), 'utf8'));
  assert.equal(result.status, 'success');
  assert.ok(result.stages.some(stage => stage.id === 'verify-package'));
});
