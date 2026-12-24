export type ReviewerToolId = 'merge-reviewer' | 'release-reviewer' | 'security-reviewer';

export const reviewerDefinitions = {
  'merge-reviewer': { card: 'merge-repo', label: 'MergeReviewer', draft: 'compact', runtime: 'reviewRuntimeRoot' },
  'release-reviewer': { card: 'release-review', label: 'ReleaseReviewer', draft: 'v3', runtime: 'releaseReviewRuntimeRoot' },
  'security-reviewer': { card: 'security-review', label: 'SecurityReviewer', draft: 'security-v1', runtime: 'securityReviewRuntimeRoot' }
} as const;

export interface SecurityScope {
  mode: 'snapshot' | 'diff' | 'commit';
  commit?: string;
  path?: string;
  evidence?: string;
  deep?: true;
  expected_base_sha?: string;
  expected_head_sha?: string;
}
export function isReviewerTool(value: unknown): value is ReviewerToolId {
  return value === 'merge-reviewer' || value === 'release-reviewer' || value === 'security-reviewer';
}

export interface WorkflowKitRunnerBinding {
  script_path: string;
  script_sha256: string;
  review_launch_request?: 1;
  review_launch_versions?: readonly number[];
  wiki_doctor?: 1;
  security_review_launch?: 1;
  review_launch_no_fetch?: true;
  review_launch_sha256?: string;
  read_only_inspection?: true;
  read_only_manifest_sha256?: true;
  review_launch_tools?: readonly ReviewerToolId[];
}

/** Project saved runner data onto the capabilities supported by current tasks. */
export function workflowKitRunnerIdentity(binding: WorkflowKitRunnerBinding): WorkflowKitRunnerBinding {
  return {
    script_path: binding.script_path, script_sha256: binding.script_sha256,
    ...(binding.security_review_launch === 1 ? { security_review_launch: 1 } : {}),
    ...(binding.review_launch_versions ? { review_launch_versions: binding.review_launch_versions } : {}),
    ...(binding.review_launch_request !== undefined ? { review_launch_request: binding.review_launch_request } : {}),
    ...(binding.review_launch_no_fetch !== undefined ? { review_launch_no_fetch: binding.review_launch_no_fetch } : {}),
    ...(binding.review_launch_sha256 !== undefined ? { review_launch_sha256: binding.review_launch_sha256 } : {}),
    ...(binding.read_only_inspection !== undefined ? { read_only_inspection: binding.read_only_inspection } : {}),
    ...(binding.review_launch_tools !== undefined ? { review_launch_tools: binding.review_launch_tools } : {})
  };
}

/** Identity and local integrity measurements for an installed Reviewer payload. */
export interface InstalledReviewerBinding {
  schema: 'InstalledReviewerBinding/v1';
  tool: ReviewerToolId;
  version: string;
  script_path: string;
  script_sha256: string;
  skill_sha256: string;
  payload_sha256: string;
  payload_files: number;
  workflow_kit_runner?: WorkflowKitRunnerBinding;
}

export function installedReviewerIdentity(binding: InstalledReviewerBinding): InstalledReviewerBinding {
  return { ...binding, ...(binding.workflow_kit_runner
    ? { workflow_kit_runner: workflowKitRunnerIdentity(binding.workflow_kit_runner) } : {}) };
}

/** The helper's persisted initial review decision, independent of publication or cleanup. */
export interface ReviewOutcomeSummary {
  reviewComplete: boolean | null;
  reviewStatus: string;
  gaps: string[];
  securityCounts?: { levels: Record<string, number>; pending: number };
  releaseCounts?: { blockerCount: number | null; gapCount: number | null; pendingConfirmationCount: number | null };
}

export interface ReleaseReviewProgress {
  pendingUpdate?: boolean;
  readEvidence?: number;
  unread?: boolean;
  nextAction?: string;
  completed: number;
  total: number;
  remaining?: Partial<Record<'changes' | 'parents' | 'repositories' | 'dependencies', number>>;
}

export interface ReleasePublicationDiagnostic {
  code: 'publication.io';
  message: string;
  stage?: string;
  path?: string;
}

/** Browser-safe projection of a local review job. */
export interface ReviewSessionSummary {
  tool: ReviewerToolId;
  requestId: string;
  repository: string;
  repositoryPath: string;
  base: string;
  head: string;
  state: string;
  phase: string;
  updatedAt: string;
  security?: SecurityScope;
  reportPath?: string;
  error?: string;
  fetchCount: number;
  gitCoordination?: { phase?: string; code: string; lockPath: string; nativeCode?: number };
  packCacheHits: number;
  cleanupPending?: boolean;
  privateRefCleanupPending?: boolean;
  comparisonAvailable?: boolean;
  reviewOutcome?: ReviewOutcomeSummary;
  releaseProgress?: ReleaseReviewProgress;
  releaseProgressError?: string;
  publicationDetails?: string[];
  publicationDiagnostic?: ReleasePublicationDiagnostic;
  baseSha?: string;
  headSha?: string;
  capturedAt?: string;
  syncObservations?: Array<{ mode: string; at: string }>;
  budget?: ReviewBudgetSummary;
  progress?: ReviewProgressSummary;
  remaining?: Partial<Record<'changes' | 'boundaries' | 'parents' | 'impacts' | 'repositories', number>>;
  recovery?: { recoverable: boolean; terminal: boolean; nextAction?: string };
  lastCheckAt?: string;
  retainedContext?: boolean;
}
export interface ReviewProgressSummary {
  completed: number;
  total: number;
  operationId?: string;
  updatedAt?: string;
  stage?: string;
  activity?: string;
  validation?: Partial<Record<'repositories' | 'contracts' | 'searches', { completed: number; total: number }>>;
}

export interface ReviewActionState {
  tool?: ReviewerToolId;
  state: string;
  cleanupPending?: boolean;
  reportPath?: string;
  retainedContext?: boolean;
  privateRefCleanupPending?: boolean;
  recovery?: { terminal: boolean; recoverable: boolean };
}

export interface ReviewSessionActions { resume: boolean; cancel: boolean; report: boolean; refresh: boolean; }
export interface ReviewBudgetSummary {
  profile: 'balanced' | 'unlimited';
  elapsedSeconds: number;
  baseSeconds?: number;
  limitSeconds?: number;
  remainingSeconds?: number;
  extensionUsed: boolean;
  phase: 'within-budget' | 'extended-investigation' | 'wrap-up' | 'complete' | 'incomplete' | 'unknown' | 'stopped';
}
export type ReviewerCapabilityFeature =
  | 'request_id' | 'read_only_view' | 'status_summary' | 'read_window' | 'updates_file'
  | 'durable_review_progress' | 'phase_metrics' | 'literal_search_batch' | 'patch_encoding'
  | 'operation_diagnostics' | 'launch_preflight' | 'read_only_inspection' | 'managed_paging' | 'private_ref_cleanup_retry'
  | 'rollout_review' | 'review_history' | 'fsmonitor_control' | 'published_outcome_paging'
  | 'published_network_log_paging' | 'evidence_completion_guard' | 'release_candidates';
export interface ReviewerSessionCapabilities {
  schema: 'ReviewCapabilities/v1';
  tool: ReviewerToolId;
  skill_version: string;
  prepare_evidence: boolean;
  updates_schema: 'ReviewUpdates/v1' | 'ReleaseReviewUpdates/v1';
  shared_cache_schema: 'ReviewerSharedCache/v2';
  payload_sha256: string;
  payload_files?: number;
  runtime_root: string;
  git_commands: 0;
  network_commands: 0;
  features?: Partial<Record<ReviewerCapabilityFeature, boolean>>;
  observability?: { agent_tool_round_trips: number | null; model_tokens: number | null; http_requests: number | null; ssh_requests: number | null };
  budget_schema?: 'ReviewBudget/v1';
  budget_profiles?: readonly ('balanced' | 'unlimited')[];
}

/** Native capability response exposed by MergeReviewer 0.20.4 and newer. */
export interface NativeMergeReviewerCapabilities {
  schema: 'MergeReviewCapabilities/v1';
  protocol_version: 1;
  draft_formats: readonly ('compact' | 'v3')[];
  features: {
    artifact_scopes: readonly ('context' | 'runtime')[];
    read_only_artifact_view: boolean;
    request_preflight: boolean;
    incremental_resume: boolean;
    phase_metrics: boolean;
    launch_preflight?: boolean;
    read_only_inspection?: boolean;
    completion_preview?: boolean;
    scope_notes?: boolean;
    no_fetch?: boolean;
    summary_status?: boolean;
    compare_with?: boolean;
    outcome_summaries?: boolean;
    verified_coverage_v5?: boolean;
    verified_dependency_web_search?: boolean;
    publication_receipt_v2?: boolean;
  };
}

export interface SecurityReviewerCapabilities {
  schema: 'SecurityReviewCapabilities/v1';
  tool: 'security-reviewer';
  skill_version: string;
  payload_sha256: string;
  payload_files: number;
  git_commands: 0;
  network_commands: 0;
  features: Partial<Record<ReviewerCapabilityFeature | 'security_scope' | 'no_fetch', boolean>>;
}

export type ReviewerCapabilities = ReviewerSessionCapabilities | NativeMergeReviewerCapabilities | SecurityReviewerCapabilities;

export function supportsPrivateRefCleanup(capabilities?: ReviewerCapabilities): boolean {
  return capabilities?.schema === 'ReviewCapabilities/v1' && capabilities.tool === 'release-reviewer' &&
    capabilities.features?.private_ref_cleanup_retry === true;
}
