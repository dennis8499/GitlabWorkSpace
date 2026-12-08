/** @jsxImportSource preact */
import { useLayoutEffect, useRef } from 'preact/hooks';
import { GitGraphView } from 'gitlab-workspace-git-graph';
import type { GitGraphRow } from '../git/gitGraphProtocol';

export function GraphCell({ row, width, head, working }: { row: GitGraphRow; width: number; head: boolean; working: boolean }) {
  const root = useRef<HTMLSpanElement>(null);
  const view = useRef<GitGraphView>();

  useLayoutEffect(() => {
    if (view.current) view.current.update(row, width, head, working);
    else if (root.current) view.current = new GitGraphView(root.current, row, width, head, working);
  }, [row, width, head, working]);

  useLayoutEffect(() => () => {
    view.current?.destroy();
    view.current = undefined;
  }, []);

  return <span ref={root} aria-hidden="true" />;
}
