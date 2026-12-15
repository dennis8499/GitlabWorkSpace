import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { createHash } from 'node:crypto';
import { cp, mkdir, mkdtemp, readFile, realpath, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { promisify } from 'node:util';

const execute = promisify(execFile);
const installed = (process.env.GITLAB_WORKSPACE_WIKI_TEST_ROOTS ?? '').split(path.delimiter).filter(Boolean)[0];
const helper = path.resolve('resources/wiki-exploration-write.py');
const hash = (value: string | Buffer) => createHash('sha256').update(value).digest('hex');
const env = { ...process.env, PYTHONUTF8: '1' };

async function fixture(t: test.TestContext, profile: 'group' | 'repository', groupSource: 'selected' | 'all' = 'selected',
  ignoredDirectory = false) {
  const temporary = await realpath(await mkdtemp(path.join(os.tmpdir(), 'glw-exploration-')));
  t.after(() => rm(temporary, { recursive: true, force: true }));
  const root = path.join(temporary, 'workspace');
  const source = profile === 'group' ? path.join(root, 'alpha') : root;
  const scriptDirectory = path.join(root, '.agents', 'skills', 'codebase-wiki', 'scripts');
  await mkdir(source, { recursive: true });
  await mkdir(path.dirname(scriptDirectory), { recursive: true });
  await cp(path.join(installed!, '.agents', 'skills', 'codebase-wiki', 'scripts'), scriptDirectory, { recursive: true });
  await mkdir(path.join(root, '.gitlab-workspace', 'tool-manifests'), { recursive: true });
  const markerFile = path.join(root, '.gitlab-workspace', 'tool-manifests', 'workflow-kit.json');
  await cp(path.join(installed!, '.gitlab-workspace', 'tool-manifests', 'workflow-kit.json'), markerFile);
  await cp(path.join(installed!, 'wiki'), path.join(root, 'wiki'), { recursive: true });
  await execute('git', ['init', '--quiet', source], { env });
  const evidence = path.join(source, 'README.md');
  await writeFile(evidence, '# Workflow\n\nA documented operation.\n');
  if (ignoredDirectory) {
    await mkdir(path.join(source, 'src'));
    await writeFile(path.join(source, '.gitignore'), 'src/ignored.md\n');
    await writeFile(path.join(source, 'src', 'visible.md'), 'visible source\n');
    await writeFile(path.join(source, 'src', 'ignored.md'), 'ignored source\n');
  }
  const name = profile === 'group' ? 'alpha' : '.';
  const selected = profile === 'group' ? groupSource === 'all' ? 'all' : 'repo:alpha' : '.';
  const scope = '功能探索';
  const binding = hash(JSON.stringify([profile, selected, scope]));
  const reportPath = `wiki/synthesis/functional-exploration-${binding.slice(0, 16)}.md`;
  const coveragePath = `wiki/coverage/functional-exploration-${binding.slice(0, 16)}-${hash(name).slice(0, 16)}.json`;
  const scan = async () => {
    const args = ['-B', path.join(scriptDirectory, 'explore-functions.py'), 'scan', '--root', source];
    if (profile === 'repository') args.push('--exclude-path', reportPath, '--exclude-path', coveragePath);
    return JSON.parse((await execute('python', args, { env, maxBuffer: 16 * 1024 * 1024 })).stdout);
  };
  const snapshot = async () => JSON.parse((await execute('python', ['-B', path.join(scriptDirectory, 'wiki-write.py'),
    'snapshot', '--root', root], { env })).stdout).snapshot;
  const inventory = await scan();
  const disposition = { status: 'not-checked', reason: 'Test records an explicit coverage gap.', function_ids: [] };
  const coverage = { schema: 'codebase-functional-exploration/v1', snapshot_id: inventory.snapshot_id, functions: [],
    coverage: inventory.included.map((row: { path: string; sha256: string }) => ({ path: row.path, sha256: row.sha256, ...disposition })),
    entrypoints: inventory.entrypoint_candidates.map((row: { entrypoint_id: string }) => ({ entrypoint_id: row.entrypoint_id, ...disposition })),
    gaps: ['Exploration was intentionally partial.'] };
  const today = new Date().toISOString().slice(0, 10);
  const report = `---\ntitle: Functional exploration\ntype: synthesis\nsummary: "Exploration test"\nsources: ["${name === '.' ? '' : `${name}/`}README.md"]\nlast_updated: ${today}\ntags: [synthesis]\nstatus: active\n---\n\n# Functional exploration\n\n<!-- codebase-wiki:user-notes:start -->\nkeep this note\n<!-- codebase-wiki:user-notes:end -->\n`;
  const planPath = path.join(temporary, 'plan.json');
  const marker = hash(await readFile(markerFile));
  const plan = { schema: 'gitlab-workspace-functional-exploration/v1', profile, source: selected, scope,
    snapshot: await snapshot(), report, coverage: { [name]: coverage } };
  const savePlan = () => writeFile(planPath, JSON.stringify(plan));
  await savePlan();
  const args = ['--root', root, '--manifest-sha256', marker, '--binding', binding, '--plan', planPath];
  const run = () => execute('python', ['-X', 'utf8', '-I', '-B', helper, ...args], { env, timeout: 90_000 });
  return { root, evidence, plan, savePlan, run, snapshot, args, reportPath, coveragePath };
}

for (const profile of ['group', 'repository'] as const) test(`functional exploration saves current ${profile} sources and rejects drift`,
  { skip: !installed, timeout: 120_000 }, async t => {
    const f = await fixture(t, profile);
    const before = await f.snapshot();
    await writeFile(f.evidence, '# Changed after scanning\n');
    await assert.rejects(f.run(), /snapshot changed/);
    assert.deepEqual(await f.snapshot(), before);
    await writeFile(f.evidence, '# Workflow\n\nA documented operation.\n');
    const originalReport = f.plan.report;
    f.plan.report = originalReport.replace('README.md', 'missing.md');
    await f.savePlan();
    await assert.rejects(f.run(), /absent from verified coverage/);
    assert.deepEqual(await f.snapshot(), before);
    f.plan.report = originalReport;
    await f.savePlan();
    const receipt = JSON.parse((await f.run()).stdout);
    assert.equal(receipt.ok, true);
    assert.equal(receipt.complete, false);
    const report = await readFile(path.join(f.root, f.reportPath), 'utf8');
    assert.match(report, /keep this note/);
    assert.match(report, /部分完成/);
    assert.match(report, /Exploration was intentionally partial/);
    const relative = `${profile === 'group' ? 'alpha/' : ''}README.md`;
    const expected = hash(`${relative}\0${hash(await readFile(f.evidence))}\n`);
    assert.ok(report.includes(`source_digest: "sha256:${expected}"`));
    assert.equal(JSON.parse(await readFile(path.join(f.root, f.coveragePath), 'utf8')).gaps.length, 1);
    assert.match(await readFile(path.join(f.root, 'wiki', 'index.md'), 'utf8'), /functional-exploration-/);
    f.plan.snapshot = await f.snapshot();
    f.plan.report = f.plan.report.replace('keep this note', 'changed note');
    await f.savePlan();
    await assert.rejects(f.run(), /preserve existing user notes/);
    assert.deepEqual(await f.snapshot(), f.plan.snapshot);
  });

test('functional exploration checks sources inside the Wiki transaction', { skip: !installed, timeout: 120_000 }, async t => {
  const f = await fixture(t, 'group');
  const code = `import importlib.util, pathlib, sys\n` +
    `spec = importlib.util.spec_from_file_location('exploration', sys.argv[1])\n` +
    `module = importlib.util.module_from_spec(spec); spec.loader.exec_module(module)\n` +
    `load = module.load_kit\n` +
    `def injected(root, marker):\n` +
    `    modules, check = load(root, marker)\n` +
    `    original = modules['wiki_transaction'].commit\n` +
    `    def commit(root, writes, expected, *, log_append, check_inputs):\n` +
    `        def mutate_then_check():\n` +
    `            pathlib.Path(sys.argv[6]).write_text('changed while staged', encoding='utf8')\n` +
    `            check_inputs()\n` +
    `        return original(root, writes, expected, log_append=log_append, check_inputs=mutate_then_check)\n` +
    `    modules['wiki_transaction'].commit = commit\n` +
    `    return modules, check\n` +
    `module.load_kit = injected\n` +
    `module.commit_exploration(pathlib.Path(sys.argv[2]), sys.argv[3], sys.argv[4], pathlib.Path(sys.argv[5]))\n`;
  const before = await f.snapshot();
  await assert.rejects(execute('python', ['-I', '-B', '-c', code, helper, f.args[1], f.args[3], f.args[5], f.args[7], f.evidence],
    { env, timeout: 90_000 }), /snapshot changed/);
  assert.deepEqual(await f.snapshot(), before);
});

test('whole-Group exploration rejects a newly added Repo before saving', { skip: !installed, timeout: 120_000 }, async t => {
  const f = await fixture(t, 'group', 'all');
  const before = await f.snapshot();
  const added = path.join(f.root, 'beta');
  await mkdir(added);
  await execute('git', ['init', '--quiet', added], { env });
  await assert.rejects(f.run(), /coverage for every selected repository/);
  assert.deepEqual(await f.snapshot(), before);
});

test('directory source digests use the same Git filtering as Wiki freshness checks',
  { skip: !installed, timeout: 120_000 }, async t => {
    const f = await fixture(t, 'repository', 'selected', true);
    f.plan.report = f.plan.report.replace('README.md', 'src');
    await f.savePlan();
    await f.run();
    const report = await readFile(path.join(f.root, f.reportPath), 'utf8');
    const visible = await readFile(path.join(f.root, 'src', 'visible.md'));
    const expected = hash(`src/visible.md\0${hash(visible)}\n`);
    assert.ok(report.includes(`source_digest: "sha256:${expected}"`));
  });
