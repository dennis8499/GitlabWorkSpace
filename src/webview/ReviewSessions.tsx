/** @jsxImportSource preact */
import type { ReviewerToolId, ReviewSessionSummary } from '../workspace/reviewSessionProtocol';
import { lazyFeature } from './LazyFeature';

export interface ReviewSessionsProps {
  tool: ReviewerToolId;
  sessions: ReviewSessionSummary[];
  error?: string;
  privateRefCleanupRetry?: boolean;
  onRun?: (id: string, action: 'resume' | 'refresh') => void;
  onRefresh: () => void;
  onLoadProgress?: (id: string) => void;
  onCancel: (id: string) => void;
  onCopyRefresh: (id: string) => void;
  onCopyResume: (id: string) => void;
  onOpenReport: (id: string) => void;
}

export const ReviewSessions = lazyFeature<ReviewSessionsProps>('本機審查紀錄',
  () => import('./ReviewSessionsPanel').then(module => module.loadReviewSessionsPanel()));
