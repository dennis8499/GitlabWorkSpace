import type { GitLabProject } from '../api/types';
import type { IssueRelationAction, IssueRelationsData } from '../issues/protocol';
import { lazyFeature } from './LazyFeature';

export interface IssueRelationsEditorProps {
  issue: { id: string | number; project_id: number; iid: number; title: string };
  data?: IssueRelationsData;
  projects: GitLabProject[];
  busy?: boolean;
  error?: string;
  mutationApplied?: boolean;
  onReload?: () => void;
  onAction: (action: IssueRelationAction) => void;
  onOpenLink: (url: string) => void;
  showRelations?: boolean;
  showLinks?: boolean;
  showTasks?: boolean;
  blockingRelationsAvailable?: boolean;
  blockingRelationsStatus?: 'supported' | 'unsupported' | 'unknown';
  blockingRelationsReason?: string;
}

export const IssueRelationsEditor = lazyFeature<IssueRelationsEditorProps>(
  '關聯與子工作', () => import('./IssueRelationsView').then(module => module.loadIssueRelationsView())
);
