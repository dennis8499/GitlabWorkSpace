import { hostWorkspaceCore } from '../wasm/host';

export interface GitRemoteAddress { name: string; fetchUrl?: string; pushUrl?: string; }

export function gitFetchArguments(remote: string, branch?: string, pruneOnFetch = false): string[] {
  return hostWorkspaceCore().gitFetchArguments(remote, branch, pruneOnFetch);
}

/** Parse the network command we are actually executing, never the first known Repo. */
export function gitNetworkRemoteUrl(args: readonly string[], remotes: readonly GitRemoteAddress[]): string | undefined {
  return hostWorkspaceCore().gitNetworkRemoteUrl(args, remotes);
}

/** A token for a subpath installation must not authorize a sibling application. */
export function isTrustedGitLabRemote(baseUrl: string | undefined, remoteUrl: string): boolean {
  return hostWorkspaceCore().isTrustedGitLabRemote(baseUrl, remoteUrl);
}
