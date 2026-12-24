// Run after compile against a disposable installed WorkflowKit with a two-commit document fixture.
// Only the supplied fixture and the temporary runtime receive review files.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const { execFileSync } = require('node:child_process');
const { randomUUID } = require('node:crypto');
// With a packaged extension, use its own JS and read-only installer catalog, including its integrity gate.
const extension = process.argv[6] ? path.resolve(process.argv[6]) : path.resolve(__dirname, '..');
const runtimeRequire = require('node:module').createRequire(path.join(extension, 'package.json'));
const { WorkflowKitService } = runtimeRequire('./out/src/workspace/workflowKitService');
const { readWorkflowKitManifest, workflowKitTransactions } = runtimeRequire('./out/src/workspace/workflowKitIntegration');
const { readWorkflowKitRunnerBinding } = runtimeRequire('./out/src/workspace/workflowKitRunner');
const { readInstalledReviewerBinding } = runtimeRequire('./out/src/workspace/installedReviewer');
const { readReviewerCapabilities } = runtimeRequire('./out/src/workspace/reviewerCapabilities');
const { parseReviewOptions } = runtimeRequire('./out/src/workspace/reviewLaunchProtocol');
const { verifyReviewOptions, saveReviewLaunchRequest, readSavedReviewLaunch } = runtimeRequire('./out/src/workspace/reviewLaunch');
const { readReviewSessions } = runtimeRequire('./out/src/workspace/reviewSessions');
const { getSkillGuideCard, canCopySkillPrompt, buildSkillGuidePrompt } = runtimeRequire('./out/src/webview/skillsGuideData');

async function installation(workspace, storagePath) {
  if (!process.argv[6]) {
    const marker = { ...await readWorkflowKitManifest(workspace), transactions: await workflowKitTransactions(workspace) };
    return { marker, runner: await readWorkflowKitRunnerBinding(workspace, marker) };
  }
  const service = new WorkflowKitService({
    storagePath, extensionDirectory: extension, extensionVersion: runtimeRequire('./package.json').version,
    pythonPath: () => process.env.PYTHON || 'python', readSource: () => 'github', reportPhase: () => {}
  });
  try {
    service.setContext({ revision: 'fixture', root: workspace, manual: true });
    const proof = await service.refreshStatus();
    const state = service.snapshot.state;
    assert.equal(state.status, 'installed', state.message);
    assert.equal(state.integrity, 'verified');
    assert.equal(state.interfaceCompatibility, 'compatible');
    assert.ok(state.capabilities.includes('security-review') && proof);
    return await service.verifyInstallation(workspace, { reviewer: true, requireCachedProof: true });
  } finally {
    service.dispose();
  }
}

async function verify(workspace, project, base, head) {
  const tool = 'security-reviewer', card = getSkillGuideCard(tool);
  const storage = fs.mkdtempSync(path.join(os.tmpdir(), 'security-integration-'));
  const runtime = path.join(storage, 'security-reviewer');
  const { marker, runner } = await installation(workspace, storage);
  const binding = await readInstalledReviewerBinding(workspace, tool, { marker, runner });
  const python = { executable: process.env.PYTHON || 'python', args: [], env: process.env };
  const caps = await readReviewerCapabilities(binding, python, workspace, marker);
  assert.equal(caps.schema, 'SecurityReviewCapabilities/v1');
  const repositories = [{ path: project, name: path.basename(project) }];
  const execute = args => JSON.parse(execFileSync(python.executable, ['-X', 'utf8', '-B', ...args], {
    encoding: 'utf8', windowsHide: true, timeout: 60000, stdio: ['ignore', 'pipe', 'pipe'] }));
  let previous;
  for (const mode of ['snapshot', 'diff', 'commit']) {
    const id = randomUUID().replaceAll('-', '');
    const inputs = { 'security-review.repo': project, 'security-review.depth': '深入複核',
      'security-review.network': '僅本機', 'security-review.path': 'SECURITY.md',
      ...(mode === 'diff' ? { 'security-review.base': base, 'security-review.head': head } :
        mode === 'commit' ? { 'security-review.commit': head } : {}),
      ...(previous ? { 'security-review.previous': previous } : {}) };
    assert.ok(canCopySkillPrompt(card, inputs));
    const options = await verifyReviewOptions(parseReviewOptions(tool, inputs), binding, caps, tool, runtime, workspace, project, repositories);
    if (mode === 'diff') Object.assign(options.security, { expected_base_sha: base, expected_head_sha: head });
    const launch = await saveReviewLaunchRequest({ ...options, tool, workspace, project, binding, request_id: id,
      draft_format: 'security-v1', runtime_root: runtime, no_fetch: true, base: inputs['security-review.base'] || '',
      head: inputs['security-review.head'] || '' });
    const prompt = buildSkillGuidePrompt(card, inputs, { workspaceRoot: workspace, repositories,
      reviewerRequestId: id, reviewLaunch: launch });
    assert.ok(prompt.includes(launch.sha256) && prompt.includes('僅本機'));
    const action = (name, ...extra) => execute([runner.script_path, '--review-request', launch.path,
      '--expected-request-sha256', launch.sha256, '--action', name, ...(extra.length ? ['--', ...extra] : [])]);
    const job = action('start');
    assert.equal(job.fixed_identity.head_sha, head);
    assert.equal(job.fixed_identity.base_sha, mode === 'snapshot' ? null : base);
    assert.deepEqual(await readSavedReviewLaunch(runtime, id), launch.request);
    assert.equal(action('status').request_id, id);
    assert.equal(action('start').manifest_sha256, job.manifest_sha256);
    const manifest = action('view', '--artifact', 'manifest');
    const coverage = {};
    for (const entry of manifest.items) {
      assert.ok(action('view', '--artifact', entry.id).items.length);
      coverage[entry.id] = { status: 'reviewed', reason: '複核政策文件', recheck: '複核靜態核准條件' };
    }
    const update = path.join(job.context_dir, 'fixture.json');
    fs.writeFileSync(update, JSON.stringify({ coverage, summary: '政策文件審查', policy: '保留核准紀錄',
      threat_model: '文件範例', hardening: '補齊核准日期', tests: '未執行受審專案', next_steps: '檢查文件' }));
    execute([binding.script_path, 'step', '--request-id', id, '--runtime-root', runtime, '--updates-file', update]);
    assert.equal(action('check').next_action, 'finish');
    const result = action('finish');
    assert.equal(result.report_sha256, action('finish').report_sha256);
    const row = (await readReviewSessions(runtime, workspace, [project], tool)).find(r => r.requestId === id);
    assert.equal(row.comparisonAvailable, true);
    assert.equal(row.reviewOutcome.securityCounts.pending, 0);
    assert.equal(row.reportPath, result.report_path);
    assert.equal(row.security.mode, mode);
    console.log(JSON.stringify({ mode, runtime, report: result.report_path, outcome: row.reviewOutcome }));
    previous = id;
  }
}

if (![6, 7].includes(process.argv.length)) throw new Error('Expected installation root, fixture repository, base SHA, head SHA and optional extracted VSIX extension root.');
verify(...process.argv.slice(2)).catch(error => {
  console.error(error.stdout || error.message, error.stderr || error.stack);
  process.exitCode = 1;
});
