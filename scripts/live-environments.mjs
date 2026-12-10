import target from '../release-target.json' with { type: 'json' };

/** Configuration for the disposable instance used in release verification. */
export function liveEnvironments() {
  return { current: { url: target.gitlab.url, tokenName: 'GLW_CURRENT_TOKEN', version: target.gitlab.version } };
}
