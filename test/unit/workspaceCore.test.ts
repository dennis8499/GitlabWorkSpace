import assert from 'node:assert/strict';
import test from 'node:test';
import { GitLabBudgetExceededError, GitLabRequestBudget } from '../../src/api/gitLabRequestBudget';
import { layoutGitGraph } from '../../src/git/gitGraphLayout';
import type { GitCommitSummary } from '../../src/git/gitProtocol';
import { IssueGraphLayout, initialPositions } from '../../src/webview/issueGraphPhysics';
import { SnapshotReceiver } from '../../src/webview/snapshotReceiver';
import { normalizeWorkspaceMode, type WorkspaceSnapshot } from '../../src/workspace/workspaceProtocol';

test('persisted modes restore including the legacy admin name', () => {
  for (const mode of ['dashboard', 'clone', 'sa', 'bmad', 'developer', 'reviewer', 'git']) assert.equal(normalizeWorkspaceMode(mode), mode);
  assert.equal(normalizeWorkspaceMode('admin'), 'developer');
  for (const value of ['Admin', null, undefined, {}]) assert.equal(normalizeWorkspaceMode(value), 'dashboard');
});

test('a budget counts only reserved requests and checks the deadline before byte limits', t => {
  t.mock.method(Date, 'now', () => 50);
  const budget = new GitLabRequestBudget({ requests: 2, bytes: 8, timeoutMs: 100 });
  try {
    budget.reserve();
    budget.consume(8);
    assert.throws(() => budget.reserve(), (e: unknown) => e instanceof GitLabBudgetExceededError && e.budget === 'bytes');
    assert.throws(() => budget.consume(1), GitLabBudgetExceededError);
    t.mock.method(Date, 'now', () => 150);
    assert.throws(() => budget.reserve(), (e: unknown) => e instanceof GitLabBudgetExceededError && e.budget === 'time');
    assert.equal(budget.usedRequests, 1);
    assert.equal(budget.receivedBytes, 9);
  } finally { budget.dispose(); }
});

test('merge graph keeps lanes stable as older commits are loaded', () => {
  const commit = (hash: string, ...parents: string[]) => ({ hash, parents }) as GitCommitSummary;
  const commits = [commit('merge', 'a', 'b'), commit('a', 'root'), commit('b', 'root'), commit('root')];
  const first = layoutGitGraph(commits.slice(0, 2)), full = layoutGitGraph(commits);
  assert.deepEqual([...first.rows], [...full.rows].slice(0, 2));
  assert.equal(full.lanes, 2);
  assert.equal(full.rows.get('b')?.lane, 1);
  assert.equal(full.rows.get('root')?.lane, 0);
});

test('graph layout separates overlapping nodes, honors pinned positions and settles after release', () => {
  const nodes = Array.from({ length: 32 }, (_, i) => ({ id: String(i), isRoot: i === 0, x: 120, y: 90 }));
  const layout = new IssueGraphLayout(nodes, nodes.slice(1).map(n => ({ source: '0', target: n.id })), 320, 300);
  layout.pin('0', 120, 90, false);
  for (let i = 0; i < 20; i++) assert.equal(layout.tick(), true);
  const positions = layout.positions();
  assert.deepEqual([...positions.slice(0, 2)], [120, 90]);
  assert.ok(positions.every(Number.isFinite));
  for (let i = 2; i < positions.length; i += 2) assert.ok(positions[i] !== 120 || positions[i + 1] !== 90);
  structuredClone(positions, { transfer: [positions.buffer] });
  layout.pin('0', 120, 90, true);
  let ticks = 0;
  while (ticks < 340 && layout.tick()) ticks++;
  assert.ok(ticks < 340);
  layout.reset();
  assert.deepEqual(layout.positions(), initialPositions(320, 300, nodes.length));
  assert.deepEqual([...layout.positions().slice(0, 2)], [188, 150]);
  assert.ok(layout.tick());
});

test('snapshot gaps request one resync and retired streams cannot replace a newer scope', () => {
  const receiver = new SnapshotReceiver();
  const snapshot = { connected: true } as WorkspaceSnapshot;
  const first = { type: 'snapshot', snapshot, streamId: 'a', scope: 'one', version: 1 } as const;
  const patch = { type: 'snapshotPatch' as const, streamId: 'a', scope: 'one', baseVersion: 2, version: 3, changes: { connected: false }, cleared: [] };
  receiver.receive(first);
  assert.deepEqual(receiver.receive(patch), { type: 'resyncWorkspace' });
  assert.equal(receiver.receive(patch), undefined);
  receiver.receive({ ...first, version: 2 });
  assert.deepEqual(receiver.receive(patch), { ...first, version: 3, snapshot: { connected: false } });
  receiver.receive({ ...first, streamId: 'b', scope: 'two' });
  assert.equal(receiver.receive(first), undefined);
  assert.equal(receiver.receive(patch), undefined);
});
