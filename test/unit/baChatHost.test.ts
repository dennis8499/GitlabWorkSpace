import assert from 'node:assert/strict';
import { mkdtemp, realpath, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';

class TabInputChat {}
type Tab = { input: object };
type TabEvent = { opened: Tab[]; closed: Tab[] };
const tabListeners = new Set<(event: TabEvent) => void>();
const groups: Array<{ tabs: Tab[]; activeTab?: Tab }> = [];
let active: { tabs: Tab[]; activeTab?: Tab };
let available = true;
let clipboardWrites = 0;
const documents: Array<{ uri: { scheme: string; toString(): string }; content: string; isClosed: boolean; getText(): string }> = [];
const vscode = {
  TabInputChat,
  Position: class { constructor(readonly line: number, readonly character: number) {} },
  WorkspaceEdit: class {
    entries: Array<{ uri: unknown; text: string }> = [];
    insert(uri: unknown, _position: unknown, text: string) { this.entries.push({ uri, text }); }
  },
  commands: {
    getCommands: async () => available ? ['workbench.action.newGroupRight', 'workbench.action.chat.openNewSessionEditor.openai-codex'] : [],
    executeCommand: async (command: string) => {
      if (command === 'workbench.action.newGroupRight') {
        active = { tabs: [] }; groups.push(active); return;
      }
      const tab = { input: new TabInputChat() };
      active.tabs.push(tab); active.activeTab = tab;
      for (const listener of tabListeners) listener({ opened: [tab], closed: [] });
      const uri = { scheme: 'chatSessionInput', toString: () => 'chatSessionInput:new' };
      documents.push({ uri, content: '', isClosed: false, getText() { return this.content; } });
      return { scheme: 'openai-codex' };
    }
  },
  workspace: {
    isTrusted: true,
    textDocuments: documents,
    onDidOpenTextDocument: () => ({ dispose() {} }),
    applyEdit: async (edit: { entries: Array<{ uri: unknown; text: string }> }) => {
      for (const item of edit.entries) documents.find(document => document.uri === item.uri)!.content += item.text;
      return true;
    }
  },
  window: {
    tabGroups: { all: groups, get activeTabGroup() { return active; }, onDidChangeTabs(listener: (event: TabEvent) => void) {
      tabListeners.add(listener); return { dispose() { tabListeners.delete(listener); } };
    } },
    showWarningMessage: async () => { throw new Error('unexpected clipboard fallback'); }
  },
  env: { clipboard: { writeText: async () => { clipboardWrites++; } } }
};
const loader = require('node:module'), original = loader._load;
loader._load = (name: string, ...args: unknown[]) => name === 'vscode' ? vscode : original(name, ...args);
let WorkspacePanel: any;
try { ({ WorkspacePanel } = require('../../src/workspace/workspacePanel')); } finally { loader._load = original; }

async function fixture(t: test.TestContext) {
  const root = await realpath(await mkdtemp(path.join(os.tmpdir(), 'ba-chat-host-')));
  t.after(() => rm(root, { recursive: true, force: true }));
  groups.length = 0; documents.length = 0; tabListeners.clear(); available = true; clipboardWrites = 0;
  active = { tabs: [{ input: {} }] }; groups.push(active);
  const messages: string[] = [];
  let closed = 0, stop: (() => void) | undefined;
  const task = { id: 'a'.repeat(32), agent: path.join(root, 'agent'), document: path.join(root, 'ba.md'),
    source: root, documentSha: 'b'.repeat(64), reportPath: 'wiki/synthesis/ba-verification.md',
    async close() { if (!closed++) stop?.(); }, async finish() {} };
  let taskOptions: { requireEnhanced?: boolean; autoSave?: boolean; onStop?: () => void } | undefined;
  const panel = Object.assign(Object.create(WorkspacePanel.prototype), {
    cliInputQueue: Promise.resolve(), baChatClosers: new Set(), disposed: false,
    captureProjectAccess: () => () => {}, resolveProjectContext: async () => ({ root }),
    getSkillsContext: () => ({ revision: 'current' }), operationPhase() {},
    prepareSkillGuideTask: async () => ({ root, skill: { path: path.join(root, 'SKILL.md') }, prompt: 'BA prompt',
      ba: { save: false }, verifyHandoff: async () => {} }),
    startManagedBaTask: async (_spec: unknown, _check: unknown, _action: unknown, options: typeof taskOptions) => {
      taskOptions = options; stop = options?.onStop; return task;
    },
    post: (message: { message: string }) => messages.push(message.message)
  });
  return { root, panel, messages, task, get closed() { return closed; }, get taskOptions() { return taskOptions; } };
}

test('BA Chat prepares a managed three-engine task and cancels it when its tab closes', async t => {
  const f = await fixture(t);
  await f.panel.openCodexChatDraft({ kind: 'skill', featureId: 'ba-verification', revision: 'current', inputs: {} });
  assert.equal(f.taskOptions?.requireEnhanced, true);
  assert.equal(f.taskOptions?.autoSave, true);
  assert.match(documents[0].content, /受管的進階驗證/);
  assert.match(documents[0].content, /model\.json.*result\.json/s);
  assert.match(documents[0].content, /Z3、Hypothesis、CrossHair/);
  assert.equal(f.panel.baChatClosers.size, 1);
  const tab = active.activeTab!;
  active.tabs = [];
  for (const listener of tabListeners) listener({ opened: [], closed: [tab] });
  assert.equal(f.closed, 1);
  assert.equal(f.panel.baChatClosers.size, 0);
});

test('BA Chat failure cancels its task instead of silently copying an advanced handoff', async t => {
  const f = await fixture(t); available = false;
  await assert.rejects(f.panel.openCodexChatDraft({ kind: 'skill', featureId: 'ba-verification', revision: 'current', inputs: {} }),
    /進階 BA 任務已取消/);
  assert.ok(f.closed >= 1);
  assert.equal(clipboardWrites, 0);
  assert.equal(f.panel.baChatClosers.size, 0);
});
