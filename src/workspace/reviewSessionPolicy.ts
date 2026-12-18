import type { ReviewActionState, ReviewSessionActions } from './reviewSessionProtocol';

export function canRetryPrivateRefs(session: ReviewActionState, supported: boolean): boolean {
  return supported && session.tool === 'release-reviewer' && session.privateRefCleanupPending === true &&
    ['failed', 'cancelled', 'published'].includes(session.state);
}

/** The same policy drives the buttons and the Host; UI state never authorizes a dispatch. */
export function reviewSessionActions(session: ReviewActionState, privateRefCleanupRetry = false): ReviewSessionActions {
  const terminal = ['failed', 'cancelled'].includes(session.state) || session.recovery?.terminal === true;
  const active = ['running', 'ready', 'reviewing', 'validating'].includes(session.state) && !terminal;
  return { resume: active || session.state === 'published' && session.cleanupPending === true,
    cancel: active || terminal && session.retainedContext === true || canRetryPrivateRefs(session, privateRefCleanupRetry),
    report: !!session.reportPath, refresh: true };
}
