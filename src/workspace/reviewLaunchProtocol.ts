import { reviewerDefinitions, type SecurityScope, type InstalledReviewerBinding, type ReviewerCapabilities, type ReviewerToolId } from './reviewSessionProtocol';

export type DeploymentOrder = 'entry' | 'peer' | 'either';
export interface RolloutPeer {
  path: string;
  rollout: { current?: string; planned?: string; deploy_first?: DeploymentOrder; rollback_first?: DeploymentOrder | 'none' };
}
export interface ReviewOptions {
  security?: SecurityScope;
  compare_with?: string;
  previous_request_id?: string;
  workspace_context?: { repositories: RolloutPeer[] };
  no_fsmonitor?: boolean;
}
export function advancedReviewFeatures(v2: boolean, capabilities?: ReviewerCapabilities) {
  const merge = capabilities?.schema === 'MergeReviewCapabilities/v1' ? capabilities.features : undefined;
  const release = capabilities?.schema === 'ReviewCapabilities/v1' && capabilities.tool === 'release-reviewer' ? capabilities.features : undefined;
  const security = capabilities?.schema === 'SecurityReviewCapabilities/v1' ? capabilities.features : undefined;
  return { compare: v2 && (merge?.compare_with === true || release?.review_history === true || security?.review_history === true),
    rollout: v2 && release?.rollout_review === true, fsmonitor: v2 && release?.fsmonitor_control === true };
}

export function reviewOptions(request: ReviewOptions): ReviewOptions {
  return { ...(request.security !== undefined ? { security: request.security } : {}),
    ...(request.compare_with !== undefined ? { compare_with: request.compare_with } : {}),
    ...(request.previous_request_id !== undefined ? { previous_request_id: request.previous_request_id } : {}),
    ...(request.workspace_context !== undefined ? { workspace_context: request.workspace_context } : {}),
    ...(request.no_fsmonitor !== undefined ? { no_fsmonitor: request.no_fsmonitor } : {}) };
}

export function parseReviewOptions(tool: ReviewerToolId, inputs: Record<string, string>): ReviewOptions {
  const previous = inputs[reviewerDefinitions[tool].card + '.previous'];
  if (tool === 'security-reviewer') {
    const get = (key: string) => (inputs['security-review.' + key] ?? '').trim();
    const base = get('base'), head = get('head'), commit = get('commit');
    if (!!base !== !!head || (commit && base)) throw new Error('請填妥兩個分支，或只指定一筆提交。');
    const path = get('path').replaceAll('\\', '/'), evidence = get('evidence').replaceAll('\\', '/');
    const security: SecurityScope = { mode: base ? 'diff' : commit ? 'commit' : 'snapshot',
      ...(commit ? { commit } : {}), ...(path ? { path } : {}), ...(evidence ? { evidence } : {}),
      ...(get('depth') === '深入複核' ? { deep: true } : {}) };
    return { security, ...(previous ? { previous_request_id: previous } : {}) };
  }
  if (tool === 'merge-reviewer') return previous ? { compare_with: previous } : {};
  const peers = inputs['release-review.rollout'];
  const monitor = inputs['release-review.noFsmonitor'];
  if (monitor && monitor !== 'true' && monitor !== 'false') throw new Error('檔案監控設定無效。');
  return { ...(previous ? { previous_request_id: previous } : {}),
    ...(peers ? { workspace_context: { repositories: JSON.parse(peers) } } : {}),
    ...(monitor === 'true' ? { no_fsmonitor: true } : {}) };
}

export function validateReviewOptions(tool: ReviewerToolId, options: ReviewOptions, project: string, id?: string) {
  const invalid = new Error('進階審查參數無效，請檢查歷次審查、關聯 Repo、版本及部署順序。');
  if (tool === 'security-reviewer') {
    const scope = options.security;
    if (options.no_fsmonitor !== undefined || options.workspace_context !== undefined || !scope ||
        !['snapshot', 'diff', 'commit'].includes(scope.mode) || (scope.mode === 'commit') !== (scope.commit !== undefined) ||
        (scope.commit !== undefined && (typeof scope.commit !== 'string' || !/^[a-f0-9]{7,64}$/i.test(scope.commit))) ||
        (scope.deep !== undefined && scope.deep !== true) ||
        Object.keys(scope).some(k => !['mode', 'commit', 'deep', 'path', 'evidence', 'expected_base_sha', 'expected_head_sha'].includes(k))) throw invalid;
    for (const file of [scope.path, scope.evidence]) {
      if (file !== undefined && (typeof file !== 'string' || !file || /^[/-]|[\\:*?\p{Cc}]/u.test(file) ||
          file.split('/').some(part => !part || ['.', '..', '.git'].includes(part)))) throw invalid;
    }
    if (scope.evidence && !/\.(md|sarif)$/i.test(scope.evidence)) throw invalid;
    if (scope.expected_base_sha !== undefined || scope.expected_head_sha !== undefined) {
      if (scope.mode !== 'diff' || [scope.expected_base_sha, scope.expected_head_sha].some(v =>
        typeof v !== 'string' || !/^[a-f0-9]{40}(?:[a-f0-9]{24})?$/.test(v))) throw invalid;
    }
  } else if (options.security !== undefined) throw invalid;
  if (tool === 'merge-reviewer' ? options.previous_request_id !== undefined || options.workspace_context !== undefined ||
    options.no_fsmonitor !== undefined : options.compare_with !== undefined) throw invalid;
  if (options.no_fsmonitor !== undefined && typeof options.no_fsmonitor !== 'boolean') throw invalid;
  for (const previous of [options.previous_request_id, options.compare_with]) {
    if (previous !== undefined && (typeof previous !== 'string' || !/^[a-f0-9]{32}$/.test(previous) || previous === id)) throw invalid;
  }
  const context = options.workspace_context;
  if (context === undefined) return;
  if (!context || Object.keys(context).length !== 1 || !Array.isArray(context.repositories) || !context.repositories.length) throw invalid;
  const paths = new Set([project]);
  for (const peer of context.repositories) {
    if (!peer || Object.keys(peer).length !== 2 || typeof peer.path !== 'string' || !peer.path || paths.has(peer.path)) throw invalid;
    paths.add(peer.path);
    const plan = peer.rollout;
    if (!plan || typeof plan !== 'object' || Array.isArray(plan) ||
      Object.keys(plan).some(k => !['current', 'planned', 'deploy_first', 'rollback_first'].includes(k)) ||
      plan.deploy_first !== undefined && !['entry', 'peer', 'either'].includes(plan.deploy_first) ||
      plan.rollback_first !== undefined && !['entry', 'peer', 'either', 'none'].includes(plan.rollback_first)) throw invalid;
    for (const ref of [plan.current, plan.planned]) {
      if (ref !== undefined && (typeof ref !== 'string' || !ref || /^-|[\s\p{Cc}]|^refs\/(?!heads\/|remotes\/)/u.test(ref))) throw invalid;
    }
  }
}

export interface ReviewLaunchRequest extends ReviewOptions {
  schema: 'ReviewLaunchRequest/v1' | 'ReviewLaunchRequest/v2';
  tool: ReviewerToolId;
  request_id: string;
  workspace: string;
  project: string;
  base: string;
  head: string;
  runtime_root: string;
  workspace_file?: string;
  auth_scope?: string;
  binding: InstalledReviewerBinding;
  draft_format: 'compact' | 'v3' | 'security-v1';
  refresh?: boolean;
  no_fetch?: boolean;
}
export interface ReviewLaunchBinding {
  path: string;
  sha256: string;
  request: ReviewLaunchRequest;
  action: 'start' | 'status' | 'finish';
  shell?: 'powershell' | 'posix';
}
export function supportsReviewLaunch(binding: InstalledReviewerBinding | undefined, capabilities: ReviewerCapabilities | undefined): boolean {
  const runner = binding?.workflow_kit_runner;
  if (runner?.review_launch_request !== 1 || runner.read_only_inspection !== true || !runner.review_launch_sha256) return false;
  if (binding?.tool === 'security-reviewer') {
    return runner.security_review_launch === 1 && runner.review_launch_versions?.includes(2) === true &&
      capabilities?.schema === 'SecurityReviewCapabilities/v1' && capabilities.tool === binding.tool &&
      capabilities.features.security_scope === true && capabilities.features.launch_preflight === true &&
      capabilities.features.read_only_inspection === true;
  }
  if (binding?.tool === 'release-reviewer') {
    return runner.review_launch_tools?.includes(binding.tool) === true && capabilities?.schema === 'ReviewCapabilities/v1' &&
      capabilities.tool === binding.tool && capabilities.prepare_evidence === true &&
      capabilities.features?.launch_preflight === true && capabilities.features.read_only_inspection === true;
  }
  return binding?.tool === 'merge-reviewer' && capabilities?.schema === 'MergeReviewCapabilities/v1' &&
    capabilities.features.launch_preflight === true && capabilities.features.read_only_inspection === true &&
    capabilities.draft_formats.includes('compact');
}

/** Preserve literal paths in the Host's shell instead of treating JSON escaping as shell quoting. */
export function reviewLaunchCommand(launch: ReviewLaunchBinding): string {
  const literal = (value: string): string => "'" + value.replaceAll("'", launch.shell === 'posix' ? "'\"'\"'" : "''") + "'";
  return `python -X utf8 -B ${literal(launch.request.binding.workflow_kit_runner!.script_path)} --review-request ${literal(launch.path)} --expected-request-sha256 ${launch.sha256} --action ${launch.action}`;
}
