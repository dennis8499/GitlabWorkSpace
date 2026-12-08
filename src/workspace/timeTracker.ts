import type { Memento } from 'vscode';
import { createHash, randomUUID } from 'node:crypto';
import type { WorkspaceTimerEntry } from './workspaceProtocol';
import { timeEntryTimestamp } from '../api/timeEntry';
import { hostWorkspaceCore } from '../wasm/host';

const DATA_KEY = 'gitlabWorkspace.timeEntries.v1';
type Project = { id: number; path_with_namespace: string };
type Issue = { iid: number; title: string };

function checkedSpentDate(value?: string): string | undefined {
  if (!value) return undefined;
  timeEntryTimestamp(value);
  return value;
}

function newEntry(project: Project, issue: Issue, updatedAt: number) {
  return { id: randomUUID(), projectId: project.id, projectPath: project.path_with_namespace,
    issueIid: issue.iid, title: issue.title, updatedAt };
}

export function parseTimeEntryDuration(value: string): number {
  return hostWorkspaceCore().parseTimeEntryDuration(value);
}

export function gitLabDuration(seconds: number): string {
  return hostWorkspaceCore().gitLabDuration(seconds);
}

export class IssueTimeTracker {
  private readonly ledger = new (hostWorkspaceCore().IssueTimerState)();
  private scopeKey?: string;
  private persistTask: Promise<void> = Promise.resolve();

  constructor(private readonly state: Memento) {}

  async setScope(instance: string, userId: number): Promise<void> {
    const fingerprint = createHash('sha256').update(instance + '\0' + userId).digest('hex').slice(0, 24);
    const next = `${DATA_KEY}.${fingerprint}`;
    if (this.scopeKey === next) return;
    const changed = this.ledger.restore(this.state.get<WorkspaceTimerEntry[]>(next, []) ?? [], Date.now());
    this.scopeKey = next;
    if (changed) await this.persist();
  }

  list(): WorkspaceTimerEntry[] {
    return this.ledger.list();
  }

  async detachScope(): Promise<void> {
    for (const entry of this.list()) if (entry.phase === 'running') await this.pause(entry.id);
    await this.persistTask;
    this.ledger.clear();
    this.scopeKey = undefined;
  }

  async tick(now = Date.now()): Promise<boolean> {
    const result = this.ledger.tick(now);
    if (result === 'persist') await this.persist(now);
    return result !== 'unchanged';
  }

  async start(project: Project, issue: Issue, now = Date.now()): Promise<WorkspaceTimerEntry> {
    this.ledger.requireCapacity();
    await this.tick(now);
    const entry = this.ledger.add({ ...newEntry(project, issue, now), phase: 'running', elapsedSeconds: 0, summary: '' });
    await this.persist(now);
    return entry;
  }

  async pause(id: string, now = Date.now()): Promise<WorkspaceTimerEntry> {
    await this.tick(now);
    const entry = this.ledger.pause(id, now);
    await this.persist(now);
    return entry;
  }

  async resume(id: string, now = Date.now()): Promise<WorkspaceTimerEntry> {
    const entry = this.ledger.resume(id, now);
    await this.persist(now);
    return entry;
  }

  async stop(id: string, now = Date.now()): Promise<WorkspaceTimerEntry> {
    await this.tick(now);
    const entry = this.ledger.stop(id, now);
    await this.persist(now);
    return entry;
  }

  async addManual(project: Project, issue: Issue, duration: string, summary: string, spentAt?: string): Promise<WorkspaceTimerEntry> {
    const elapsedSeconds = parseTimeEntryDuration(duration);
    const date = checkedSpentDate(spentAt);
    const entry = this.ledger.add({ ...newEntry(project, issue, Date.now()), phase: 'ready', elapsedSeconds,
      summary: summary.trim().slice(0, 500), spentAt: date });
    await this.persist();
    return entry;
  }

  async updateEntry(id: string, duration: string, summary: string, spentAt: string): Promise<WorkspaceTimerEntry> {
    this.ledger.requireEditable(id);
    const elapsedSeconds = parseTimeEntryDuration(duration);
    const date = checkedSpentDate(spentAt);
    const entry = this.ledger.edit(id, elapsedSeconds, summary.trim().slice(0, 500), date, Date.now());
    await this.persist();
    return entry;
  }

  async beginSubmit(id: string): Promise<WorkspaceTimerEntry> {
    const scope = this.scopeKey;
    const entry = this.ledger.beginSubmission(id, Date.now());
    try { await this.persist(); }
    catch (error) {
      const message = '無法保存工時狀態，尚未送出。';
      if (scope === this.scopeKey) this.ledger.cancelUnsavedSubmission(id, message);
      throw Object.assign(new Error(message, { cause: error }), { effect: 'none' as const });
    }
    return entry;
  }

  async finishSubmit(id: string, outcome: 'applied' | 'none' | 'unknown', error?: string): Promise<WorkspaceTimerEntry> {
    const entry = this.ledger.finishSubmission(id, outcome, error, Date.now());
    await this.persist();
    return entry;
  }

  async acknowledge(id: string): Promise<void> {
    this.ledger.acknowledge(id, Date.now());
    await this.persist();
  }

  private async persist(now = Date.now()): Promise<void> {
    if (!this.scopeKey) throw new Error('請先連線並選擇 GitLab 使用者。');
    const key = this.scopeKey;
    const entries = this.list();
    this.ledger.markSaved(now);
    this.persistTask = this.persistTask.then(() => this.state.update(key, entries), () => this.state.update(key, entries));
    await this.persistTask;
  }
}
