/** @jsxImportSource preact */
import { useLayoutEffect, useRef } from 'preact/hooks';
import init, { ReviewSessionsView } from 'gitlab-workspace-codex-runs';
import type { ReviewSessionSummary } from '../workspace/reviewSessionProtocol';
import type { ReviewSessionsProps } from './ReviewSessions';

type ReviewEvent = ['refresh-list'] | ['report' | 'resume' | 'refresh-run' | 'cancel' | 'copy-resume' | 'copy-refresh' | 'progress', string];
const localTime = (value: string) => new Date(value).toLocaleString();

function displaySession(session: ReviewSessionSummary) {
  return {
    ...session,
    updatedAt: localTime(session.updatedAt),
    capturedAt: session.capturedAt ? localTime(session.capturedAt) : undefined,
    lastCheckAt: session.lastCheckAt ? localTime(session.lastCheckAt) : undefined,
    syncObservations: session.syncObservations?.map(sync => ({ ...sync, at: localTime(sync.at) })) ?? [],
    remaining: session.remaining && Object.entries(session.remaining),
    releaseProgress: session.releaseProgress && { ...session.releaseProgress,
      remaining: session.releaseProgress.remaining && Object.entries(session.releaseProgress.remaining) },
    progress: session.progress && {
      ...session.progress,
      validation: session.progress.validation && Object.entries(session.progress.validation)
    }
  };
}

export async function loadReviewSessionsPanel() {
  await init();
  return ReviewSessionsPanel;
}

function ReviewSessionsPanel(props: ReviewSessionsProps) {
  const root = useRef<HTMLDivElement>(null);
  const view = useRef<ReviewSessionsView>();
  const callbacks = useRef(props);
  callbacks.current = props;

  useLayoutEffect(() => {
    const { tool, sessions, error, onRun, onLoadProgress, privateRefCleanupRetry = false } = props;
    const model = { tool, sessions: sessions.map(displaySession), error, canRun: !!onRun, canLoadProgress: !!onLoadProgress, privateRefCleanupRetry };
    if (view.current) view.current.update(model);
    else if (root.current) view.current = new ReviewSessionsView(root.current, model, (...[event, id]: ReviewEvent) => {
      const current = callbacks.current;
      switch (event) {
        case 'refresh-list': current.onRefresh(); break;
        case 'progress': current.onLoadProgress?.(id); break;
        case 'report': current.onOpenReport(id); break;
        case 'resume': current.onRun?.(id, 'resume'); break;
        case 'refresh-run': current.onRun?.(id, 'refresh'); break;
        case 'cancel': current.onCancel(id); break;
        case 'copy-resume': current.onCopyResume(id); break;
        case 'copy-refresh': current.onCopyRefresh(id); break;
      }
    });
  }, [props.tool, props.sessions, props.error, props.onRun, props.onLoadProgress, props.privateRefCleanupRetry]);
  useLayoutEffect(() => () => {
    view.current?.destroy();
    view.current = undefined;
  }, []);

  return <div ref={root} />;
}
