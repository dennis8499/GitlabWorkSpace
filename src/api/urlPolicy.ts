import { hostWorkspaceCore } from '../wasm/host';

export function normalizeGitLabBaseUrl(input: string): string {
  return hostWorkspaceCore().normalizeGitLabBaseUrl(input);
}

export function gitLabApiRoot(baseUrl: string): URL {
  return new URL(`${baseUrl.replace(/\/+$/, '')}/api/v4/`);
}

export function isAllowedGitRemote(baseUrl: string, remoteUrl: string): boolean {
  return hostWorkspaceCore().isAllowedGitRemote(baseUrl, remoteUrl);
}
