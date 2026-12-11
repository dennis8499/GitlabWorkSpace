import type * as VSCode from 'vscode';

const codexSessionTypes = ['openai-codex', 'agent-host-codex'];
const openCodexEditor = (type: string) => `workbench.action.chat.openNewSessionEditor.${type}`;
const openEmptyGroup = 'workbench.action.newGroupRight';
const chatInputScheme = 'chatsessioninput';
const inputUnavailable = '無法確認新 Codex Chat 分頁的空白輸入框。';

type DraftHost = Pick<typeof VSCode, 'commands' | 'window' | 'workspace' | 'WorkspaceEdit' | 'Position'> & {
  readonly TabInputChat?: abstract new () => object;
};

/** Retain a managed task only while its newly created Chat tab remains open. */
export function watchCodexChatTab(host: Pick<DraftHost, 'window'>, tab: VSCode.Tab, onClosed: () => void): VSCode.Disposable {
  let active = true;
  let listener: VSCode.Disposable | undefined;
  const close = () => {
    if (!active) return;
    active = false;
    listener?.dispose();
    onClosed();
  };
  listener = host.window.tabGroups.onDidChangeTabs(event => { if (event.closed.includes(tab)) close(); });
  if (!active) listener.dispose();
  else if (!host.window.tabGroups.all.some(group => group.tabs.includes(tab))) queueMicrotask(close);
  return { dispose() { active = false; listener?.dispose(); } };
}

async function openEditorPart<T>(host: DraftHost, command: string): Promise<{ value: T } | undefined> {
  let timeout: ReturnType<typeof setTimeout> | undefined;
  try {
    return await Promise.race([host.commands.executeCommand<T>(command).then(value => ({ value })), new Promise<undefined>(resolve => {
      timeout = setTimeout(() => resolve(undefined), 15000);
    })]);
  } catch { return undefined; }
  finally { clearTimeout(timeout); }
}

/** Open a fresh native Codex editor and edit only its newly created text model. */
export async function fillCodexChatDraft(host: DraftHost, prompt: string, check: () => void,
  onOpened?: (tab: VSCode.Tab) => void): Promise<string | undefined> {
  const commands = new Set(await host.commands.getCommands(true));
  const sessionType = codexSessionTypes.find(type => commands.has(openCodexEditor(type)));
  if (!sessionType) return '目前 VS Code 原生 Chat 未提供可預填的 Codex 工作階段。';
  const ChatTab = host.TabInputChat;
  if (!commands.has(openEmptyGroup) || typeof ChatTab !== 'function') return inputUnavailable;
  check();
  const groups = host.window.tabGroups;
  const existingGroups = new Set(groups.all);
  // A new editor group forces VS Code to create a composer instead of reusing an existing Chat pane.
  if (!await openEditorPart(host, openEmptyGroup)) return inputUnavailable;
  const created = groups.all.filter(group => !existingGroups.has(group));
  if (created.length !== 1) return inputUnavailable;
  const [group] = created;
  if (groups.activeTabGroup !== group || group.tabs.length) return inputUnavailable;
  check();
  const existingDocuments = new Set(host.workspace.textDocuments.map(document => document.uri.toString()));
  const existingTabs = new Set(groups.all.flatMap(item => item.tabs));
  const seenInputs = new Set<string>();
  const seenTabs = new Set<VSCode.Tab>();
  const observeInput = (document: VSCode.TextDocument) => {
    if (document.uri.scheme.toLowerCase() === chatInputScheme && !existingDocuments.has(document.uri.toString())) {
      seenInputs.add(document.uri.toString());
    }
  };
  const observeTab = (tab: VSCode.Tab) => { if (!existingTabs.has(tab)) seenTabs.add(tab); };
  const documentChanges = host.workspace.onDidOpenTextDocument(observeInput);
  const tabChanges = groups.onDidChangeTabs(event => event.opened.forEach(observeTab));
  try {
    // Supplying a prompt to the new-session command would submit it immediately.
    const session = await openEditorPart<VSCode.Uri>(host, openCodexEditor(sessionType));
    if (session?.value?.scheme !== sessionType) return 'VS Code 無法開啟新的 Codex 工作階段。';
    // Count transient openings too. Late input models never qualify for a completed open command.
    groups.all.flatMap(item => item.tabs).forEach(observeTab);
    host.workspace.textDocuments.forEach(observeInput);
    const tab = group.activeTab;
    if (groups.activeTabGroup !== group || group.tabs.length !== 1 || !tab || !(tab.input instanceof ChatTab) ||
        seenTabs.size !== 1 || !seenTabs.has(tab) || seenInputs.size !== 1) return inputUnavailable;
    const input = host.workspace.textDocuments.find(document => seenInputs.has(document.uri.toString()));
    if (!input || input.isClosed || input.getText() !== '') return inputUnavailable;
    check();
    const edit = new host.WorkspaceEdit();
    edit.insert(input.uri, new host.Position(0, 0), prompt);
    if (!await host.workspace.applyEdit(edit).then(value => value, () => false)) return inputUnavailable;
    check();
    if (!group.tabs.includes(tab)) return inputUnavailable;
    onOpened?.(tab);
    return undefined;
  } finally {
    tabChanges.dispose();
    documentChanges.dispose();
  }
}
