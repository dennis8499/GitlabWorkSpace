import { hostWorkspaceCore } from '../wasm/host';
import type { GitDiffLine } from './gitDiffProtocol';

export function makeDiffLines(diff: string): GitDiffLine[] {
  return hostWorkspaceCore().makeDiffLines(diff);
}

export function makeSelectedPatch(diff: string, file: string, selectedLines: number[]): string {
  return hostWorkspaceCore().makeSelectedPatch(diff, file, selectedLines);
}
