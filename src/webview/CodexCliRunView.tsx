/** @jsxImportSource preact */
import { useLayoutEffect, useRef } from 'preact/hooks';
import init, { CodexRunsView } from 'gitlab-workspace-codex-runs';
import type { CodexCliRunsProps } from './CodexCliRuns';

export async function loadCodexCliRunView() {
  await init();
  return CodexCliRunView;
}

function CodexCliRunView(props: CodexCliRunsProps) {
  const root = useRef<HTMLDivElement>(null);
  const view = useRef<CodexRunsView>();
  const callbacks = useRef(props);
  callbacks.current = props;

  useLayoutEffect(() => {
    if (view.current) view.current.update(props.runs);
    else if (root.current) view.current = new CodexRunsView(root.current, props.runs, (action: 'show' | 'reset', id: string) => {
      if (action === 'show') callbacks.current.onShow(id);
      else callbacks.current.onReset(id);
    });
  }, [props.runs]);
  useLayoutEffect(() => () => {
    view.current?.destroy();
    view.current = undefined;
  }, []);

  return <div ref={root} />;
}
