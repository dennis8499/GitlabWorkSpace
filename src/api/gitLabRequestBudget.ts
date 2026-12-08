import { hostWorkspaceCore, type RequestBudgetLimit } from '../wasm/host';

export interface GitLabRequestBudgetOptions { requests?: number; bytes?: number; timeoutMs?: number; }
export class GitLabBudgetExceededError extends Error {
  readonly complete = false;
  readonly effect = 'none';
  constructor(readonly budget: RequestBudgetLimit) {
    super('本批 GitLab 載入已達' + ({ requests: '請求數', bytes: '資料量', time: '時間' }[budget]) + '上限；已取得內容保留，可繼續載入。');
    this.name = 'GitLabBudgetExceededError';
  }
}
/** Shared by all scoped client clones, including GraphQL pagination, fallback and retries. */
export class GitLabRequestBudget {
  readonly requests: number;
  readonly bytes: number;
  private readonly state: InstanceType<ReturnType<typeof hostWorkspaceCore>['GitLabRequestBudgetState']>;
  private readonly controller = new AbortController();
  private readonly timer: ReturnType<typeof setTimeout>;
  constructor(options: GitLabRequestBudgetOptions = {}) {
    this.requests = options.requests ?? 20; this.bytes = options.bytes ?? 16 * 1024 * 1024;
    const timeoutMs = options.timeoutMs ?? 30_000;
    const { GitLabRequestBudgetState } = hostWorkspaceCore();
    this.state = new GitLabRequestBudgetState(this.requests, this.bytes, timeoutMs, Date.now());
    this.timer = setTimeout(() => this.controller.abort(new GitLabBudgetExceededError('time')), timeoutMs);
    this.timer.unref?.();
  }
  get deadline(): number { return this.state.deadline; }
  get signal(): AbortSignal { return this.controller.signal; }
  get usedRequests(): number { return this.state.sent; }
  get receivedBytes(): number { return this.state.received; }
  reserve(): void {
    const limit = this.state.reserve(Date.now(), this.signal.aborted);
    if (limit) throw new GitLabBudgetExceededError(limit);
  }
  consume(bytes: number): void {
    const limit = this.state.consume(bytes);
    if (limit) throw new GitLabBudgetExceededError(limit);
  }
  dispose(): void { clearTimeout(this.timer); }
}
