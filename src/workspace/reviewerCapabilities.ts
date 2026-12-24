import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import type { PythonRuntime } from './pythonRuntime';
import type { InstalledReviewerBinding, NativeMergeReviewerCapabilities, ReviewerCapabilities, ReviewerSessionCapabilities } from './reviewSessionProtocol';
import { workflowKitPythonCommand } from './workflowKitRunner';
import { supportsReviewLaunch } from './reviewLaunchProtocol';
import type { VerifiedWorkflowKitManifest } from './workflowKitIntegration';
export type { ReviewerCapabilities } from './reviewSessionProtocol';
const exec = promisify(execFile);
const cache = new Map<string, Promise<ReviewerCapabilities | undefined>>();

function versionAtLeast(version: string, minimum: string): boolean {
  const actual = version.split('.').map(part => Number.parseInt(part, 10));
  const required = minimum.split('.').map(part => Number.parseInt(part, 10));
  for (let index = 0; index < Math.max(actual.length, required.length); index++) {
    const difference = (actual[index] ?? 0) - (required[index] ?? 0);
    if (difference) return difference > 0;
  }
  return true;
}

/** Probe only the bound local helper. Its capabilities command never starts capture. */
export function readReviewerCapabilities(binding: InstalledReviewerBinding, python: PythonRuntime,
  workspace: string, installation?: VerifiedWorkflowKitManifest): Promise<ReviewerCapabilities | undefined> {
  const key = JSON.stringify([binding.script_path, binding.payload_sha256, python.executable, python.args,
    workspace, python.env.GITLAB_WORKSPACE_RUNTIME_DIR, python.env.REVIEW_SHARED_CACHE_DIR,
    binding.workflow_kit_runner?.security_review_launch, binding.workflow_kit_runner?.script_sha256,
    binding.workflow_kit_runner?.review_launch_sha256, binding.workflow_kit_runner?.read_only_inspection,
    binding.workflow_kit_runner?.review_launch_no_fetch, binding.workflow_kit_runner?.review_launch_versions,
    binding.workflow_kit_runner?.review_launch_tools, installation?.sha256]);
  const existing = cache.get(key);
  if (existing) return existing;
  const task = (async () => {
    const options = { env: python.env, encoding: 'utf8' as const,
      windowsHide: true, timeout: 15_000, maxBuffer: 64 * 1024 };
    const run = async (helperArgs: readonly string[]) => {
      const readOnly = binding.tool === 'security-reviewer' || binding.tool === 'merge-reviewer' || binding.workflow_kit_runner?.review_launch_tools?.includes(binding.tool) === true;
      const command = await workflowKitPythonCommand(python, binding.workflow_kit_runner, helperArgs, { readOnly, installation });
      return exec(command.executable, command.args, options);
    };
    let result;
    try {
      const capabilityArgs = ['-X', 'utf8', '-B', binding.script_path, 'capabilities', '--workspace', workspace];
      if (binding.tool === 'release-reviewer' && versionAtLeast(binding.version, '0.11.0')) {
        capabilityArgs.push('--expected-payload-sha256', binding.payload_sha256);
      }
      result = await run(capabilityArgs);
    } catch (error) {
      if (binding.tool === 'security-reviewer') throw error;
      const failure = error as { code?: unknown; stderr?: unknown };
      if (failure.code !== 2 || typeof failure.stderr !== 'string'
        || !/invalid choice:\s*['"]capabilities['"]/i.test(failure.stderr)) throw error;
      // Earlier MergeReviewer and ReleaseReviewer sessions have no capabilities command. Verify
      // their actual start interface before emitting any of its options.
      const label = binding.tool === 'merge-reviewer' ? 'MergeReviewer' : 'ReleaseReviewer';
      const help = await run(['-X', 'utf8', '-B', binding.script_path, 'start', '--help'])
        .catch(() => { throw new Error(`已安裝 ${label} 不支援可恢復的審查流程，請更新工作流程包。`); });
      const commands = /\{start,step,check,finish,status,cancel\}/.test(help.stdout);
      const required = ['--workspace', '--workspace-file', '--project', '--base', '--head', '--runtime-root',
        '--request-id', '--requests-file', '--auth-scope', '--refresh'];
      if (!commands || required.some(flag => !help.stdout.includes(flag))) {
        throw new Error(`已安裝 ${label} 的 session 介面不相容，請更新工作流程包。`, { cause: error });
      }
      return undefined;
    }
    const value: unknown = JSON.parse(result.stdout);
    if (!value || typeof value !== 'object' || Array.isArray(value)) {
      throw new Error('已安裝 Reviewer 功能或來源身分不相容，請重新安裝相同來源的工作流程包。');
    }
    const capabilities = value as Record<string, unknown>;
    if (binding.tool === 'security-reviewer') {
      const security = capabilities as unknown as import('./reviewSessionProtocol').SecurityReviewerCapabilities;
      if (security.schema !== 'SecurityReviewCapabilities/v1' || security.tool !== binding.tool ||
        security.skill_version !== binding.version || security.payload_sha256 !== binding.payload_sha256 ||
        security.payload_files !== binding.payload_files || security.git_commands !== 0 || security.network_commands !== 0 ||
        !security.features || (['launch_preflight', 'read_only_inspection', 'security_scope', 'status_summary',
          'review_history', 'no_fetch'] as const).some(key => security.features[key] !== true)) {
        throw new Error('SecurityReviewer 安裝身分或能力不符，請更新工作流程包。');
      }
      return security;
    }
    if (capabilities.schema === 'MergeReviewCapabilities/v1') {
      const native = capabilities as unknown as NativeMergeReviewerCapabilities;
      const features = native.features;
      if (binding.tool !== 'merge-reviewer' || !versionAtLeast(binding.version, '0.20.4') || native.protocol_version !== 1 ||
        !Array.isArray(native.draft_formats) || !native.draft_formats.includes('compact') || !native.draft_formats.includes('v3') ||
        !features || typeof features !== 'object' ||
        !Array.isArray(features.artifact_scopes) || !features.artifact_scopes.includes('context') ||
        !features.artifact_scopes.includes('runtime') ||
        ['read_only_artifact_view', 'request_preflight', 'incremental_resume', 'phase_metrics']
          .some(name => typeof features[name as keyof typeof features] !== 'boolean')) {
        throw new Error('已安裝 Reviewer 功能或來源身分不相容，請重新安裝相同來源的工作流程包。');
      }
      if ((['no_fetch', 'compare_with', 'summary_status', 'outcome_summaries', 'verified_coverage_v5',
        'verified_dependency_web_search', 'publication_receipt_v2'] as const)
        .some(key => features[key] !== undefined && typeof features[key] !== 'boolean')) {
        throw new Error('已安裝 Reviewer 的能力格式不相容。');
      }
      return native;
    }

    const legacy = capabilities as unknown as ReviewerSessionCapabilities;
    const updatesSchemaValid = binding.tool === 'release-reviewer'
      ? legacy.updates_schema === 'ReviewUpdates/v1' || legacy.updates_schema === 'ReleaseReviewUpdates/v1'
      : legacy.updates_schema === 'ReviewUpdates/v1';
    const featureNames = ['request_id', 'read_only_view', 'status_summary', 'read_window', 'updates_file',
      'durable_review_progress', 'phase_metrics', 'literal_search_batch', 'patch_encoding', 'operation_diagnostics',
      'launch_preflight', 'read_only_inspection', 'managed_paging', 'private_ref_cleanup_retry',
      'rollout_review', 'review_history', 'fsmonitor_control', 'published_outcome_paging', 'published_network_log_paging',
      'evidence_completion_guard', 'release_candidates'];
    const rawFeatures = legacy.features as unknown;
    const featuresValid = rawFeatures === undefined || (typeof rawFeatures === 'object' && rawFeatures !== null && !Array.isArray(rawFeatures)
      && featureNames.every(name => { const flag = (rawFeatures as Record<string, unknown>)[name]; return flag === undefined || typeof flag === 'boolean'; }));
    if (legacy.schema !== 'ReviewCapabilities/v1' || legacy.tool !== binding.tool ||
      legacy.skill_version !== binding.version || legacy.payload_sha256 !== binding.payload_sha256 ||
      legacy.prepare_evidence !== true || !updatesSchemaValid || !featuresValid ||
      legacy.shared_cache_schema !== 'ReviewerSharedCache/v2' || legacy.git_commands !== 0 ||
      legacy.network_commands !== 0 || typeof legacy.runtime_root !== 'string' ||
      legacy.payload_files !== undefined && (!Number.isInteger(legacy.payload_files) || legacy.payload_files < 0)) {
      throw new Error('已安裝 Reviewer 功能或來源身分不相容，請重新安裝相同來源的工作流程包。');
    }
    if (legacy.budget_profiles !== undefined && (legacy.budget_schema !== 'ReviewBudget/v1' ||
      !Array.isArray(legacy.budget_profiles) || !legacy.budget_profiles.includes('balanced') ||
      !legacy.budget_profiles.includes('unlimited') || legacy.budget_profiles.some(profile => !['balanced', 'unlimited'].includes(profile)))) {
      throw new Error('已安裝 Reviewer 的時間預算功能不相容。');
    }
    delete (legacy as unknown as Record<string, unknown>).supports_parallel_agents;
    return legacy;
  })();
  cache.set(key, task);
  if (cache.size > 64) cache.delete(cache.keys().next().value!);
  task.catch(() => cache.delete(key));
  return task;
}

// These are the authenticated MergeReviewer payload and launcher in both
// profiles of the formally pinned WorkflowKit 1.14.0 release. That release
// predates the capability flags but already forwards --no-fetch.
const LEGACY_MERGE_PAYLOAD = '55248fef418075223cd9b3c968ea434b26713794dd719848173a6588c089c226';
const LEGACY_LAUNCHER = '4dcf155d0fb819e1a1f26185094980765420dcc1f9b010f87e883972e3f740fa';
const LEGACY_RUNNER = 'c5b138f850e748b6742e0bb0bf15f06d8e4cc7189af78352b3a4e55a4235280c';

/** Require a bound launcher and a verified helper; unknown older packages fail closed. */
export async function readMergeNoFetchSupport(binding: InstalledReviewerBinding, capabilities: ReviewerCapabilities | undefined,
  python: PythonRuntime, installation?: VerifiedWorkflowKitManifest): Promise<boolean> {
  if (!supportsReviewLaunch(binding, capabilities) || capabilities?.schema !== 'MergeReviewCapabilities/v1') return false;
  const runner = binding.workflow_kit_runner!;
  if (capabilities.features.no_fetch === true && runner.review_launch_no_fetch === true) return true;
  if (capabilities.features.no_fetch === false) return false;
  if (installation?.version !== '1.14.0' || binding.version !== '0.27.2' || binding.payload_files !== 53 || binding.payload_sha256 !== LEGACY_MERGE_PAYLOAD ||
      runner.review_launch_sha256 !== LEGACY_LAUNCHER || runner.script_sha256 !== LEGACY_RUNNER) return false;
  try {
    const command = await workflowKitPythonCommand(python, runner,
      ['-X', 'utf8', '-B', binding.script_path, 'start', '--help'], { readOnly: true, installation });
    const result = await exec(command.executable, command.args, { env: python.env, encoding: 'utf8',
      windowsHide: true, timeout: 15_000, maxBuffer: 64 * 1024 });
    return /(?:^|[\s[(,])--no-fetch(?=[\s,)\]]|$)/m.test(result.stdout);
  } catch {
    return false;
  }
}
