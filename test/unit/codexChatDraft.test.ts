import assert from 'node:assert/strict';
import test from 'node:test';
import { fillCodexChatDraft, watchCodexChatTab } from '../../src/codex/chatDraft';

const prompt = '$codebase-wiki\n請核對這個 Repo 的行為。';
const editorCommand = (type: string) => `workbench.action.chat.openNewSessionEditor.${type}`;
const newGroupCommand = 'workbench.action.newGroupRight';

function fixture(options: { provider?: string; commands?: string[]; session?: string; extraInput?: boolean;
  transientInput?: boolean; wrongEditor?: boolean; switchTab?: boolean; busyDraft?: boolean; editApplied?: boolean } = {}) {
  const { provider = 'agent-host-codex', commands = [newGroupCommand, editorCommand(provider)], session = provider,
    extraInput = false, switchTab = false, busyDraft = false, editApplied = true } = options;
  function document(name: string, content: string, scheme = 'chatSessionInput') {
    return { uri: { scheme, toString: () => `${scheme}:${name}` }, content, isClosed: false, getText() { return this.content; } };
  }
  const original = document('original', 'User draft');
  const next = document('new', busyDraft ? 'Text typed while opening' : '');
  const repository = document('source.ts', 'source code', 'file');
  const documents = [original, repository];
  class TabInputChat { readonly type = 'chat'; }
  type Tab = { label: string; input: object };
  const oldTab = { label: 'Existing', input: {} };
  const newTab = { label: 'Codex', input: options.wrongEditor ? {} : new TabInputChat() };
  type Group = { tabs: Tab[]; activeTab: Tab | undefined };
  const existingGroup: Group = { tabs: [oldTab], activeTab: oldTab };
  const group: Group = { tabs: [], activeTab: undefined };
  const groups = [existingGroup];
  let active = existingGroup;
  const calls: unknown[][] = [];
  const edits: Array<{ uri: unknown; text: string }> = [];
  let onOpenDocument: ((item: ReturnType<typeof document>) => void) | undefined;
  const tabListeners = new Set<(event: { opened: Tab[]; closed: Tab[] }) => void>();
  const host = {
    commands: {
      getCommands: async () => commands,
      executeCommand: async (...args: unknown[]) => {
        calls.push(args);
        if (args[0] === newGroupCommand) {
          groups.push(group);
          active = group;
          return undefined;
        }
        group.tabs.push(newTab);
        group.activeTab = newTab;
        for (const listener of tabListeners) listener({ opened: [newTab], closed: [] });
        if (switchTab) active = existingGroup;
        if (options.transientInput) onOpenDocument?.(document('already-closed', ''));
        documents.push(next);
        if (extraInput) documents.push(document('other', ''));
        return { scheme: session };
      }
    },
    workspace: {
      textDocuments: documents,
      onDidOpenTextDocument(listener: typeof onOpenDocument) {
        onOpenDocument = listener;
        return { dispose() { onOpenDocument = undefined; } };
      },
      async applyEdit(edit: { entries: typeof edits }) {
        edits.push(...edit.entries);
        if (editApplied) for (const { uri, text } of edits) documents.find(item => item.uri === uri)!.content += text;
        return editApplied;
      }
    },
    window: { tabGroups: { all: groups, get activeTabGroup() { return active; }, onDidChangeTabs(listener: (event: { opened: Tab[]; closed: Tab[] }) => void) {
      tabListeners.add(listener);
      return { dispose() { tabListeners.delete(listener); } };
    } } },
    TabInputChat,
    WorkspaceEdit: class {
      readonly entries: typeof edits = [];
      insert(uri: unknown, _position: unknown, text: string) { this.entries.push({ uri, text }); }
    },
    Position: class { constructor(readonly line: number, readonly character: number) {} }
  };
  const closeTab = () => {
    group.tabs = group.tabs.filter(item => item !== newTab);
    for (const listener of tabListeners) listener({ opened: [], closed: [newTab] });
  };
  return { host: host as unknown as Parameters<typeof fillCodexChatDraft>[0], original, next, repository, calls, edits, closeTab, newTab };
}

test('new Codex editors receive multiline text without a command that submits a turn', async () => {
  for (const provider of ['openai-codex', 'agent-host-codex']) {
    const f = fixture({ provider });
    assert.equal(await fillCodexChatDraft(f.host, prompt, () => {}), undefined);
    assert.deepEqual(f.calls, [[newGroupCommand], [editorCommand(provider)]]);
    assert.deepEqual(f.edits, [{ uri: f.next.uri, text: prompt }]);
    assert.equal(f.next.getText(), prompt);
    assert.equal(f.original.getText(), 'User draft');
    assert.equal(f.repository.getText(), 'source code');
  }
});

test('clipboard fallback is indicated without opening an unrelated or external provider', async () => {
  const f = fixture({ commands: [editorCommand('copilot'), 'workbench.action.chat.openNewChatSessionExternal.openai-codex'] });
  assert.match(await fillCodexChatDraft(f.host, prompt, () => {}) ?? '', /未提供可預填/);
  assert.deepEqual(f.calls, []);
  assert.deepEqual(f.edits, []);
});

test('ambiguous, inactive, or already edited chat inputs are left alone', async () => {
  for (const options of [{ extraInput: true }, { transientInput: true }, { wrongEditor: true }, { switchTab: true }, { busyDraft: true }, { session: 'copilot' }]) {
    const f = fixture(options);
    assert.ok(await fillCodexChatDraft(f.host, prompt, () => {}));
    assert.deepEqual(f.edits, []);
    assert.equal(f.original.getText(), 'User draft');
    assert.equal(f.next.getText(), options.busyDraft ? 'Text typed while opening' : '');
  }
});

test('editor refusal and invalidated workspace scope leave the draft untouched', async () => {
  const denied = fixture({ editApplied: false });
  assert.match(await fillCodexChatDraft(denied.host, prompt, () => {}) ?? '', /無法確認/);
  assert.equal(denied.next.getText(), '');
  const changed = fixture();
  await assert.rejects(fillCodexChatDraft(changed.host, prompt, () => {
    if (changed.calls.length) throw new Error('Workspace changed');
  }), /Workspace changed/);
  assert.deepEqual(changed.edits, []);
  assert.deepEqual(changed.calls, [[newGroupCommand]]);
});

test('a managed task is bound to the new Chat tab and notified once when it closes', async () => {
  const f = fixture();
  let closed = 0;
  const failure = await fillCodexChatDraft(f.host, prompt, () => {}, tab => {
    assert.equal(tab, f.newTab);
    watchCodexChatTab(f.host, tab, () => { closed++; });
  });
  assert.equal(failure, undefined);
  assert.equal(closed, 0);
  f.closeTab();
  f.closeTab();
  assert.equal(closed, 1);
});
