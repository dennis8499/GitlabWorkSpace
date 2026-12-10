import type { IssueAction } from '../issues/protocol';
import type { ChildTaskDraftState } from '../webview/childTaskDrafts';

export interface IssueDraftForm {
  title: string;
  description: string;
  assigneeId: string;
  labels: string[];
  milestoneId: string;
  dueDate: string;
  startDate: string;
  confidential: boolean;
  discussionLocked: boolean;
}

export interface IssueDraftSubmission {
  issueId: number | null;
  projectId: number;
  action: IssueAction | null;
  replyId: string | null;
  issueIid?: number;
  operationId?: string;
  resourceKey?: string;
  scopeRevision?: string;
  lockKey?: string;
  draftVersion?: string;
  submission: { body?: string; taskId?: string; taskTitle: string; taskDescription: string } | null;
  form: IssueDraftForm | null;
  creating: boolean;
}

export interface IssueEditorDraftState {
  create: Record<string, IssueDraftForm>;
  issues: Record<string, IssueDraftForm>;
  conversations: Record<string, { comment: string; reply: Record<string, string>; internal?: boolean }>;
  childTasks?: ChildTaskDraftState;
  tabs?: Record<string, { tab: 'content' | 'relations' | 'time'; revision: number }>;
  uncertain?: Record<string, IssueDraftSubmission>;
  pending?: Record<string, IssueDraftSubmission>;
  versions?: Record<string, string>;
}

export interface MergeRequestEditorDraft {
  note: string;
  replies: Record<string, string>;
  versions: Record<string, string>;
  pending: Record<string, { field: string; version: string }>;
}

export type EditorDraftData =
  | { kind: 'issue'; value: IssueEditorDraftState }
  | { kind: 'mr'; value: MergeRequestEditorDraft };

export type EditorDraftAddress = {
  connectedScope: string;
  epoch: number;
  editor: string;
};

export type EditorDraftRequest = EditorDraftAddress & (
  | { type: 'loadEditorDraft'; draftId: string }
  | { type: 'saveEditorDraft'; draftId: string; draftSessionId: string; data: EditorDraftData; submittingOperationId?: string }
);

export type EditorDraftOutcome = { status: 'loaded'; data?: EditorDraftData } | { status: 'saved'; revision: number } | { status: 'error'; message: string };
export type EditorDraftResult = EditorDraftAddress & {
  type: 'editorDraftResult';
  draftId: string;
} & EditorDraftOutcome;
