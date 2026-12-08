/** @jsxImportSource preact */
import { useLayoutEffect, useRef, useState } from 'preact/hooks';
import init, { AccountPanelView } from 'gitlab-workspace-accounts';
import type { AccountPanelIntent } from '../connection/accountProtocol';
import type { WorkspaceRequest, WorkspaceSnapshot } from '../workspace/workspaceProtocol';
import type { ActionController } from '../workspace/actionController';
import { useDomainActions } from './domainActions';
import { dispatchWithFeedback } from './notificationFeedback';
import { useActionSelector } from './useActions';
import './account-ui.css';

type AccountCommand = 'addAccount' | 'switchAccount' | 'disconnect' | 'removeAccount' | 'selectGroup' | 'openWorkspaceFolder';

export async function loadAccountPanel() {
  await init();
  return AccountPanel;
}

/** Forward account metadata and typed action intents across the renderer boundary. */
export function AccountPanel({ snapshot, post: send, actions: sharedActions, active = true }: {
  snapshot: WorkspaceSnapshot; intent?: AccountPanelIntent; post: (request: WorkspaceRequest) => void; actions?: ActionController; active?: boolean;
}) {
  const root = useRef<HTMLDivElement>(null);
  const view = useRef<AccountPanelView>();
  const actions = useDomainActions(sharedActions, send, snapshot.operationScope ?? 'accounts');
  const [error, setError] = useState('');
  const dispatch = useRef<(command: AccountCommand, accountId?: string) => void>(() => undefined);
  dispatch.current = (type, accountId) => {
    const post = (request: WorkspaceRequest) => dispatchWithFeedback(actions, request, { title: '帳號與連線', onBlocked: setError });
    if (type === 'selectGroup' || type === 'openWorkspaceFolder') post({ type });
    else if (type === 'addAccount' || type === 'disconnect') post({ type, accountId });
    else if (accountId) post({ type, accountId });
  };
  const connectionBusy = useActionSelector(actions, () => actions.isPending('connection'));
  const busy = !active || !!snapshot.accountOperation || connectionBusy;

  useLayoutEffect(() => {
    const state = {
      accounts: (snapshot.accounts ?? []).map(({ id, name, username, baseUrl, needsLogin }) => ({
        id, name, username, baseUrl, needsLogin: !!needsLogin, avatar: (name || username).slice(0, 1).toLocaleUpperCase()
      })),
      activeAccountId: snapshot.activeAccountId,
      connection: snapshot.gitlabConnection?.status,
      operation: snapshot.accountOperation,
      userName: snapshot.currentUser?.name,
      group: snapshot.group?.full_path,
      workspaceRoot: snapshot.projectContext?.root ?? snapshot.skillsContext?.root ?? snapshot.groupRoot,
      connected: snapshot.connected,
      busy,
      error
    };
    if (view.current) view.current.update(state);
    else if (root.current) view.current = new AccountPanelView(root.current, state,
      (command: AccountCommand, accountId?: string) => dispatch.current(command, accountId));
  }, [snapshot, busy, error]);
  useLayoutEffect(() => () => {
    view.current?.destroy();
    view.current = undefined;
  }, []);

  return <div ref={root} />;
}
