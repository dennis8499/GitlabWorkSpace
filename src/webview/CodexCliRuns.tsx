/** @jsxImportSource preact */
import type { CodexCliRunSummary } from '../codex/cliProtocol';
import { lazyFeature } from './LazyFeature';

export interface CodexCliRunsProps {
  runs: readonly CodexCliRunSummary[];
  onReset: (id: string) => void;
  onShow: (id: string) => void;
}

const LazyCodexRuns = lazyFeature<CodexCliRunsProps>('Codex CLI 執行',
  () => import('./CodexCliRunView').then(module => module.loadCodexCliRunView()));

export function CodexCliRuns(props: CodexCliRunsProps) {
  return props.runs.length ? <LazyCodexRuns {...props} /> : null;
}
