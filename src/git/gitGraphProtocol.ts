export interface GitGraphSegment { from: number; to: number; start: 'top' | 'node'; end: 'node' | 'bottom'; color: number; }
export interface GitGraphRow { lane: number; color: number; segments: GitGraphSegment[]; }
export interface GitGraphLayout { rows: Map<string, GitGraphRow>; lanes: number; }
export interface GitGraphWireLayout { rows: Array<[string, GitGraphRow]>; lanes: number; }
