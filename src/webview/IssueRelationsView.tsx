/** @jsxImportSource preact */
import { useLayoutEffect, useRef } from 'preact/hooks';
import init, { IssueRelationsView } from 'gitlab-workspace-issues';
import type { IssueRelationAction } from '../issues/protocol';
import type { IssueRelationsEditorProps } from './issue-relations';
import './feature-notice.css';

type RelationEvent = ['action', IssueRelationAction] | ['open', string] | ['reload'];

export async function loadIssueRelationsView() {
  await init();
  return IssueRelationsEditorView;
}

function IssueRelationsEditorView(props: IssueRelationsEditorProps) {
  const root = useRef<HTMLDivElement>(null);
  const view = useRef<IssueRelationsView>();
  const callbacks = useRef(props);
  callbacks.current = props;

  useLayoutEffect(() => {
    const { issue, data, projects, busy = false, error, mutationApplied = false, onReload,
      showRelations = false, showLinks = showRelations, showTasks = showRelations,
      blockingRelationsAvailable = false, blockingRelationsStatus = 'unknown', blockingRelationsReason } = props;
    const model = {
      issue: { id: String(issue.id), project_id: issue.project_id, iid: issue.iid },
      data, projects, busy, error, mutationApplied, canReload: !!onReload,
      showLinks, showTasks, blockingRelationsAvailable, blockingRelationsStatus, blockingRelationsReason
    };
    if (view.current) view.current.update(model);
    else if (root.current) {
      view.current = new IssueRelationsView(root.current, model, (...[type, value]: RelationEvent) => {
        if (type === 'action') callbacks.current.onAction(value);
        if (type === 'open') callbacks.current.onOpenLink(value);
        if (type === 'reload') callbacks.current.onReload?.();
      });
    }
  });
  useLayoutEffect(() => () => {
    view.current?.destroy();
    view.current = undefined;
  }, []);

  return <div ref={root} />;
}
