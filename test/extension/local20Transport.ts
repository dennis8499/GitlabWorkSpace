import { selectedCapabilityData } from '../unit/graphqlFixture';

export interface Local20Manifest {
  group: { id: number; fullPath: string };
  resources: { projects: Array<{ id: number; name: string; path: string; path_with_namespace: string }> };
}

export function createLocal20Transport(baseUrl: string, manifest: Local20Manifest, expectedToken: string): typeof fetch {
  const origin = new URL(baseUrl).origin;
  const group = { id: manifest.group.id, name: manifest.group.fullPath.split('/').at(-1), full_path: manifest.group.fullPath,
    web_url: `${baseUrl}/groups/${manifest.group.fullPath}`, visibility: 'private' };
  const projects = manifest.resources.projects.map((item) => ({
    ...item, web_url: `${baseUrl}/${item.path_with_namespace}`, http_url_to_repo: `${baseUrl}/${item.path_with_namespace}.git`,
    ssh_url_to_repo: null, default_branch: 'main', empty_repo: false,
    namespace: { id: manifest.group.id, name: group.name, full_path: manifest.group.fullPath },
    permissions: { project_access: { access_level: 40 }, group_access: null }
  }));
  const json = (value: unknown, status = 200): Response => new Response(JSON.stringify(value), {
    status, headers: { 'content-type': 'application/json; charset=utf-8' }
  });
  return async (input, init) => {
    const url = new URL(typeof input === 'string' || input instanceof URL ? input.toString() : input.url);
    if (url.origin !== origin) throw new Error('The local20 transport blocked an external GitLab request.');
    const headers = new Headers(init?.headers ?? (input instanceof Request ? input.headers : undefined));
    if (headers.get('PRIVATE-TOKEN') !== expectedToken) return json({ message: 'Unauthorized' }, 401);
    const method = init?.method ?? (input instanceof Request ? input.method : 'GET');
    const route = url.pathname.replace(/^\/api\/(?:v\d+\/)?/, '');
    if (route === 'user' && method === 'GET') return json({ id: 8801, username: 'local20-fixture', name: 'Local 20 Repo Fixture' });
    if (route === 'metadata' && method === 'GET' || route === 'version' && method === 'GET') {
      return json({ version: process.env.GLW_LIVE_EXPECTED_GITLAB_VERSION, revision: 'local-fixture', enterprise: false });
    }
    if (route === 'graphql' && method === 'POST') {
      const body = init?.body ?? (input instanceof Request ? await input.text() : undefined);
      if (typeof body !== 'string') throw new Error('Expected a JSON GraphQL request in local20.');
      const { query } = JSON.parse(body) as { query?: unknown };
      if (typeof query !== 'string') throw new Error('Missing GraphQL query in local20.');
      // The fixture has no optional types. Return an explicit null for every requested alias.
      return json({ data: selectedCapabilityData(query, []) });
    }
    if (route === 'groups' && method === 'GET') return json([group]);
    if (route === `groups/${manifest.group.id}` && method === 'GET') return json(group);
    if (route.startsWith(`groups/${manifest.group.id}/projects`) && method === 'GET') return json(projects);
    if (route.startsWith(`groups/${manifest.group.id}/`) && method === 'GET') return json([]);
    if (method !== 'GET') throw new Error(`The local20 transport rejected unexpected write ${method} ${route}.`);
    return json([]);
  };
}
