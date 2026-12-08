export interface GitDiffLine {
  text: string;
  kind: 'meta' | 'context' | 'add' | 'remove' | 'hunk';
  hunk: number;
}
