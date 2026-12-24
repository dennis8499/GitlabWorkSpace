import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';

const entry = fileURLToPath(new URL('./verify-online-workflowkit.cjs', import.meta.url));

test('installed extension always exercises both profiles and only reuses the GitHub retry', t => {
  const root = mkdtempSync(path.join(os.tmpdir(), 'glw-proof-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const modules = path.join(root, 'out/src/workspace');
  mkdirSync(modules, { recursive: true });
  writeFileSync(path.join(root, 'package.json'), JSON.stringify({ version: '1.2.3' }));
  writeFileSync(path.join(modules, 'workflowKitReleases.js'), `
    if (process.env.RELEASE_EVIDENCE_TOKEN) throw new Error('Token reached installed code');
    exports.WorkflowKitReleaseManager = class {
      listReleases() { return []; }
      refresh() {
        return [{ id: 'kit', version: '3.0.3', descriptorSha256: 'descriptor',
          descriptor: { statusApi: 1, skills: ['sample'], assets: {
            package: { sha256: 'archive' }, installer: { sha256: 'installer' }
          } } }];
      }
      getRelease() { return { installerPath: 'install.py', archivePath: 'package.zip' }; }
      statusHelper() { return { version: '3.0.3' }; }
    };
  `);
  writeFileSync(path.join(modules, 'skillsContext.js'), `
    exports.resolveSkillsContext = () => ({ availableFeatures: ['merge-repo', 'release-review', 'query'] });
  `);

  // Exercise the CLI offline, including the environment passed to each child.
  const stub = path.join(root, 'offline.cjs');
  writeFileSync(stub, `
    const fs = require('node:fs');
    const path = require('node:path');
    const assert = require('node:assert/strict');
    const reply = data => ({ status: 0, stdout: JSON.stringify(data) });
    global.fetch = () => { throw new Error('Unexpected network'); };
    require('node:child_process').spawnSync = (cmd, args, options) => {
      if (cmd === 'git') return reply({});
      const [runner, script, ...params] = args;
      assert.equal(path.basename(runner), 'run-python.mjs');
      if (path.basename(script) === 'upstream_evidence.py') {
        assert.equal(options.env.RELEASE_EVIDENCE_TOKEN, 'fixture-only');
        assert.deepEqual(params, ['3.0.3', 'descriptor', 'archive', 'installer']);
        assert.notEqual(process.env.SCENARIO, 'gitea');
        return reply(process.env.SCENARIO === 'eligible' ? { check: 'kit.repeat-install/v1', run: 3 } : null);
      }
      assert.equal(options.env.RELEASE_EVIDENCE_TOKEN, undefined);
      assert.equal(script, 'install.py');
      const target = params[1];
      const profile = path.basename(target);
      const dir = path.join(target, '.agents/skills/sample');
      if (params[0] === 'status') {
        assert.ok(fs.existsSync(dir));
        return reply({ status: 'installed', profile, workspaceContract: 2, installerApi: 1 });
      }
      const first = !fs.existsSync(dir);
      if (first) {
        fs.mkdirSync(dir, { recursive: true });
        fs.writeFileSync(path.join(dir, 'SKILL.md'), 'fixture');
      }
      fs.appendFileSync(path.join(__dirname, process.env.SCENARIO + '.log'), profile + '\\n');
      return reply({ ok: true, applied: first, status: first ? 'installed' : 'unchanged' });
    };
  `);
  for (const scenario of ['eligible', 'expired', 'gitea', 'no-token']) {
    const evidence = path.join(root, scenario);
    const result = spawnSync(process.execPath, ['--require', stub, entry, '--extension-root', root,
      '--evidence-dir', evidence, '--source', scenario === 'gitea' ? 'gitea' : 'github'], {
      encoding: 'utf8', windowsHide: true, timeout: 15000,
      env: { ...process.env, SCENARIO: scenario, RELEASE_EVIDENCE_TOKEN: scenario === 'no-token' ? '' : 'fixture-only' }
    });
    assert.equal(result.status, 0, result.stderr || result.stdout);
    const report = JSON.parse(readFileSync(path.join(evidence, 'online-workflowkit.json'), 'utf8'));
    assert.equal(report.status, 'passed');
    assert.equal(report.reused?.[0].run, scenario === 'eligible' ? 3 : undefined);
    const calls = readFileSync(path.join(root, scenario + '.log'), 'utf8').trim().split('\n');
    assert.deepEqual(calls, scenario === 'eligible'
      ? ['group', 'repository'] : ['group', 'group', 'repository', 'repository']);
  }
});
