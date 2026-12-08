import type { ActionConcurrency, ActionKind } from './actionPolicy';

export interface WorkspaceOperationState {
  requestId: string;
  scopeRevision: string;
  resourceKey: string;
  action: string;
  label: string;
  phase: string;
  transportStage?: 'waiting' | 'sending' | 'cooldown';
  retryAt?: number;
  status: 'queued' | 'running' | 'succeeded' | 'failed' | 'cancelled';
  startedAt: number;
  finishedAt?: number;
  completed?: number;
  total?: number;
  error?: string;
  correlationId?: string;
  hostSessionId?: string;
  revision?: number;
  kind?: ActionKind;
  concurrency?: ActionConcurrency;
  lockKey?: string;
  retryable?: boolean;
  cancellable?: boolean;
  notify?: boolean;
  effect?: 'none' | 'applied' | 'partial' | 'unknown';
  refreshError?: string;
}
export interface OperationSnapshot { sessionId: string; revision: number; operations: WorkspaceOperationState[]; requestedIds?: string[]; missingIds?: string[]; }
export interface OperationOutcome {
  status?: 'succeeded' | 'failed' | 'cancelled';
  effect?: WorkspaceOperationState['effect'];
  error?: string;
  refreshError?: string;
  phase?: string;
}
export type CompactOperationReceipt = Pick<WorkspaceOperationState, 'requestId' | 'scopeRevision' | 'resourceKey' | 'action' | 'label' | 'phase' | 'status' | 'startedAt'> &
  Partial<Pick<WorkspaceOperationState, 'correlationId' | 'effect' | 'finishedAt' | 'kind' | 'notify'>>;
export interface OperationReceiptStore {
  initialize?(): Promise<void>;
  get(id: string): Promise<CompactOperationReceipt | undefined>;
  save(receipt: CompactOperationReceipt): Promise<void>;
  flush?(): Promise<void>;
}

export type OperationProgress = Partial<Pick<WorkspaceOperationState, 'phase' | 'completed' | 'total' | 'transportStage' | 'retryAt'>>;

export const isActiveOperation = (state: WorkspaceOperationState): boolean => state.status === 'queued' || state.status === 'running';
export function operationConcurrencyKey(operation: Pick<WorkspaceOperationState, 'action' | 'scopeRevision' | 'resourceKey' | 'lockKey'>): string {
  return operation.lockKey ?? (operation.action.startsWith('copy') ? 'clipboard' : `${operation.scopeRevision}:${operation.resourceKey}`);
}
