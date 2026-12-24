import { randomUUID } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, readdirSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { buildLoadGraphEdges, buildLoadIssueWork, buildLoadMergeRequestBranches } from './live-fixture-plan.mjs';
import { sameFilesystemPath, reserveEvidenceDirectory } from './live-test-paths.mjs';
import { liveEnvironments } from './live-environments.mjs';
import acceptanceFixture from './live-acceptance-fixture.cjs';

const { acceptanceTarget, acceptanceSchema, ownershipFile, acceptancePaths, assertAcceptanceTarget, assertAcceptanceRemote, assertFixturePath,
  assertFixtureOwnership, readAcceptanceManifest } = acceptanceFixture;

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const STATE_ROOT = path.join(ROOT, '.gitlab-workspace-validation');
const ENVIRONMENTS = liveEnvironments();
const MARKER = 'GitLab Workspace isolated live-validation fixture';
const RUN_ID = process.env.GLW_RUN_ID || `${new Date().toISOString().slice(0, 10).replaceAll('-', '')}-${randomUUID().slice(0, 8)}`;
const MAX_REQUESTS = 6;
const ASK_PASS_NAME = 'gitlab-workspace-askpass.cmd';
const askPassBody = '@echo off\r\n@echo(%~1|%SystemRoot%\\System32\\findstr.exe /I "Username" >nul && (echo oauth2) || (echo %GLW_GITLAB_WORKSPACE_TEST_TOKEN%)\r\n';

class Semaphore {
  #active = 0;
  #queue = [];
  async run(operation) {
    if (this.#active >= MAX_REQUESTS) await new Promise((resolve) => this.#queue.push(resolve));
    this.#active++;
    try { return await operation(); }
    finally { this.#active--; this.#queue.shift()?.(); }
  }
}

export class GitLab {
  constructor(key, token) {
    const config = ENVIRONMENTS[key];
    if (!config || !token) throw new Error('A named local GitLab environment and process token are required.');
    this.key = key;
    this.url = new URL(config.url);
    this.token = token;
    this.gate = new Semaphore();
    this.metrics = { requests: 0, responseBytes: 0, failures: 0, apiMs: [] };
  }

  async request(route, { method = 'GET', body, tolerate404 = false } = {}) {
    if (route.startsWith('/') || route.includes('..')) throw new Error('A safe API-relative route is required.');
    return this.gate.run(async () => {
      let response;
      let attemptStarted;
      let retryWindowStarted;
      for (let attempt = 0; ; attempt++) {
        attemptStarted = performance.now();
        try {
          response = await fetch(new URL(`api/v4/${route}`, this.url.href.replace(/\/$/, '') + '/'), {
            method,
            headers: { 'PRIVATE-TOKEN': this.token, Accept: 'application/json', ...(body ? { 'Content-Type': 'application/json' } : {}) },
            ...(body ? { body: JSON.stringify(body) } : {}),
            redirect: 'manual', signal: AbortSignal.timeout(30_000)
          });
        } catch (error) {
          if (method === 'GET' && attempt < 2) {
            await new Promise((resolve) => setTimeout(resolve, 250 * (2 ** attempt)));
            continue;
          }
          const causeCode = error?.cause?.code ?? (error?.name === 'TimeoutError' ? 'timeout' : 'network error');
          throw new Error(`GitLab ${this.key} API ${method} ${route} failed before a response (${causeCode}).`, { cause: error });
        }
        if (response.status !== 429 || attempt >= 12) break;
        retryWindowStarted ??= performance.now();
        const rejectedBytes = Buffer.from(await response.arrayBuffer());
        this.metrics.requests++;
        this.metrics.responseBytes += rejectedBytes.byteLength;
        this.metrics.failures++;
        this.metrics.apiMs.push(performance.now() - attemptStarted);
        const retryDelay = retryAfterMilliseconds(response.headers.get('retry-after'), attempt);
        const elapsedRetryMs = performance.now() - retryWindowStarted;
        if (retryDelay > 5 * 60_000 || elapsedRetryMs + retryDelay > 5 * 60_000) {
          throw new Error(`GitLab ${this.key} API ${method} ${route} is rate limited beyond the five-minute retry window.`);
        }
        await new Promise((resolve) => setTimeout(resolve, retryDelay));
      }
      const bytes = Buffer.from(await response.arrayBuffer());
      this.metrics.requests++;
      this.metrics.responseBytes += bytes.byteLength;
      this.metrics.apiMs.push(performance.now() - attemptStarted);
      if (response.status === 404 && tolerate404) return undefined;
      if (response.status < 200 || response.status >= 300) {
        this.metrics.failures++;
        throw new Error(`GitLab ${this.key} API ${method} ${route} returned HTTP ${response.status}.`);
      }
      if (!bytes.length) return undefined;
      try { return JSON.parse(bytes.toString('utf8')); }
      catch { throw new Error(`GitLab ${this.key} API ${method} ${route} returned invalid JSON.`); }
    });
  }

  async pages(route) {
    const result = [];
    for (let page = 1; page <= 100; page++) {
      const next = await this.request(`${route}${route.includes('?') ? '&' : '?'}per_page=100&page=${page}`);
      if (!Array.isArray(next)) throw new Error(`GitLab ${this.key} returned an unexpected paged response.`);
      result.push(...next);
      if (next.length < 100) return result;
    }
    throw new Error(`GitLab ${this.key} pagination exceeded the safety limit.`);
  }

  async group(fullPath) {
    return this.request(`groups/${encodeURIComponent(fullPath)}`);
  }

  async createSubgroup(parentId, name, slug, marker) {
    const children = await this.pages(`groups/${parentId}/subgroups`);
    const found = children.find((group) => group.path === slug);
    if (found) {
      if (!String(found.description ?? '').includes(`${MARKER}; owner=${marker}`)) {
        throw new Error(`Refusing to adopt existing subgroup ${found.full_path}; its validation ownership marker does not match.`);
      }
      return { id: found.id, fullPath: found.full_path, created: false };
    }
    const group = await this.request('groups', { method: 'POST', body: {
      name, path: slug, parent_id: parentId, visibility: 'private', project_creation_level: 'maintainer',
      description: `${MARKER}; owner=${marker}`
    } });
    return { id: group.id, fullPath: group.full_path, created: true };
  }

  async createProject(groupId, name, marker) {
    const projects = await this.pages(`groups/${groupId}/projects?include_subgroups=false`);
    const found = projects.find((project) => project.path === name.toLowerCase());
    if (found) {
      if (!String(found.description ?? '').includes(`${MARKER}; owner=${marker}`)) {
        throw new Error(`Refusing to adopt existing project ${found.path_with_namespace}; its validation ownership marker does not match.`);
      }
      return { project: found, created: false };
    }
    const project = await this.request('projects', { method: 'POST', body: {
      name, path: name.toLowerCase(), namespace_id: groupId, visibility: 'private', initialize_with_readme: false,
      default_branch: 'main', description: `${MARKER}; owner=${marker}`
    } });
    return { project, created: true };
  }
}

function retryAfterMilliseconds(value, attempt) {
  const fallback = Math.min(30_000, 1_000 * (2 ** attempt));
  if (!value) return fallback;
  const seconds = Number(value);
  const delay = Number.isFinite(seconds) && seconds >= 0 ? seconds * 1_000 : Date.parse(value) - Date.now();
  return Number.isFinite(delay) && delay > 0 ? delay : fallback;
}

function getEnvironmentNames(selection) {
  if (selection !== 'current') throw new Error('Choose --environment current.');
  const names = [selection];
  return names;
}

function manifestPath(key, runId = RUN_ID, kind = 'load') {
  return path.join(STATE_ROOT, 'runs', runId, `${key}-${kind}.json`);
}

function readManifest(file) {
  try { return JSON.parse(readFileSync(file, 'utf8')); }
  catch { throw new Error(`No readable validation manifest exists at ${path.relative(ROOT, file)}.`); }
}

function writeManifest(file, value) {
  mkdirSync(path.dirname(file), { recursive: true });
  const temp = `${file}.${process.pid}.tmp`;
  writeFileSync(temp, `${JSON.stringify(value, null, 2)}\n`, 'utf8');
  renameSync(temp, file);
}

function sortedPercentile(values, percent) {
  if (!values.length) return 0;
  const sorted = [...values].sort((a, b) => a - b);
  return Number(sorted[Math.min(sorted.length - 1, Math.ceil(sorted.length * percent) - 1)].toFixed(2));
}

async function verifyFixtureOwner(client) {
  const [version, metadata, user, parent] = await Promise.all([
    client.request('version'), client.request('metadata'), client.request('user'), client.group('grp-sn-maint')
  ]);
  const expectedVersion = ENVIRONMENTS[client.key].version;
  if (metadata.version !== expectedVersion || metadata.enterprise !== false) {
    throw new Error(`Expected GitLab CE ${expectedVersion}; received version=${metadata.version ?? version.version ?? 'unknown'}, enterprise=${metadata.enterprise ?? 'unverified'}.`);
  }
  const membership = parent?.id ? await client.request(`groups/${parent.id}/members/all/${user.id}`, { tolerate404: true }) : undefined;
  const accessLevel = membership?.access_level ?? parent?.permissions?.group_access?.access_level ?? parent?.group_access?.access_level;
  const ownsGroup = parent?.owner?.id === user.id || parent?.owner === true || accessLevel === 50;
  if (!parent?.id || !ownsGroup) {
    throw new Error(`Could not verify owner access to grp-sn-maint on ${client.key} (user=${user.id}, accessLevel=${accessLevel ?? 'none'}, memberStatus=${membership ? 'found' : 'not-found'}, groupFields=${Object.keys(parent ?? {}).slice(0, 32).join(',')}); no live fixtures were written.`);
  }
  return { version, metadata, expectedVersion, user, parent };
}

async function preflight(client) {
  const { version, metadata, expectedVersion, user, parent } = await verifyFixtureOwner(client);
  const [projects, children, issues, mergeRequests] = await Promise.all([
    client.pages(`groups/${parent.id}/projects?include_subgroups=true`),
    client.pages(`groups/${parent.id}/subgroups`),
    client.pages(`groups/${parent.id}/issues`),
    client.pages(`groups/${parent.id}/merge_requests`)
  ]);
  return {
    environment: client.key, baseUrl: ENVIRONMENTS[client.key].url, expectedGitLabVersion: expectedVersion, version: metadata.version,
    revision: metadata.revision ?? version.revision ?? null, enterprise: metadata.enterprise, userId: user.id, group: parent.full_path,
    groupId: parent.id, projectCount: projects.length, childGroupCount: children.length,
    issueCount: issues.length, mergeRequestCount: mergeRequests.length,
    metrics: summarizeMetrics(client.metrics)
  };
}

async function verifyAcceptanceProject(client, projectPath) {
  if (typeof projectPath !== 'string' || !/^[a-z0-9_.-]+(?:\/[a-z0-9_.-]+)+$/i.test(projectPath)) {
    throw new Error('Provide --project-path for the pre-provisioned dedicated acceptance project.');
  }
  const [version, metadata, user, project] = await Promise.all([
    client.request('version'), client.request('metadata'), client.request('user'),
    client.request(`projects/${encodeURIComponent(projectPath)}`)
  ]);
  const expectedVersion = ENVIRONMENTS[client.key].version;
  if (metadata.version !== expectedVersion || metadata.enterprise !== false) {
    throw new Error(`Expected GitLab CE ${expectedVersion}; received version=${metadata.version ?? version.version ?? 'unknown'}, enterprise=${metadata.enterprise ?? 'unverified'}.`);
  }
  if (!project?.id || project.path_with_namespace !== projectPath || !project.namespace?.id || !project.namespace?.full_path ||
      project.path_with_namespace !== `${project.namespace.full_path}/${project.path}`) {
    throw new Error(`The configured acceptance project ${projectPath} is not a valid project in the pinned GitLab instance.`);
  }
  if (project.default_branch && project.default_branch !== 'main') {
    throw new Error(`The dedicated acceptance project must use main as its default branch (found ${project.default_branch}).`);
  }
  const group = await client.request(`groups/${project.namespace.id}`);
  if (group?.full_path !== project.namespace.full_path) throw new Error('The dedicated acceptance namespace is not visible to the sandbox credential.');
  const [namespaceProjects, subgroups] = await Promise.all([
    client.pages(`groups/${group.id}/projects?include_subgroups=false&with_shared=false`),
    client.pages(`groups/${group.id}/subgroups`)
  ]);
  if (subgroups.length || namespaceProjects.length !== 1 || namespaceProjects[0]?.id !== project.id ||
      namespaceProjects[0]?.path_with_namespace !== projectPath) {
    throw new Error('The sandbox namespace must contain only the configured acceptance project and no subgroups.');
  }
  const accessLevel = group.permissions?.group_access?.access_level ?? project.permissions?.group_access?.access_level ??
    project.permissions?.project_access?.access_level;
  if (!Number.isSafeInteger(accessLevel) || accessLevel < 30 || accessLevel > 40) {
    throw new Error(`The acceptance credential must have Developer or Maintainer access in the dedicated sandbox namespace (access level=${accessLevel ?? 'unverified'}); Owner access is rejected.`);
  }
  return { version, metadata, expectedVersion, user, project, accessLevel,
    group: { id: project.namespace.id, fullPath: project.namespace.full_path } };
}

function summarizeMetrics(metrics) {
  return {
    requests: metrics.requests, responseBytes: metrics.responseBytes, failures: metrics.failures,
    apiLatencyMs: { median: sortedPercentile(metrics.apiMs, 0.5), p95: sortedPercentile(metrics.apiMs, 0.95) }
  };
}

const LOCAL20_SCHEMA = 'GitLabWorkspaceLocal20Fixture/v1';
const LOCAL20_OWNER_FILE = '.gitlab-workspace-local20-owner.json';

function local20Paths(runId, repository = ROOT) {
  const root = path.resolve(repository);
  const workspaceRoot = path.join(root, '.gitlab-workspace-validation', 'workspaces', 'current', runId, 'local20');
  const manifest = path.join(root, '.gitlab-workspace-validation', 'runs', runId, 'current-local20.json');
  return { root, workspaceRoot, manifest };
}

export function setupLocal20(runId, repository = ROOT) {
  if (!/^[a-z0-9][a-z0-9-]{3,39}$/.test(runId)) throw new Error('Run IDs may contain only 4–40 lowercase letters, digits, and hyphens.');
  const locations = local20Paths(runId, repository);
  const groupPath = `local-validation/local20-${runId}`;
  const reused = existsSync(locations.manifest);
  let manifest;
  if (reused) {
    manifest = readManifest(locations.manifest);
    if (manifest.schema !== LOCAL20_SCHEMA || manifest.runId !== runId || manifest.group?.fullPath !== groupPath ||
        !['preparing', 'ready'].includes(manifest.phase) || !sameFilesystemPath(path.resolve(manifest.checkoutRoot), locations.workspaceRoot)) {
      throw new Error('The existing local20 manifest does not match this run and workspace.');
    }
    const marker = path.join(locations.workspaceRoot, LOCAL20_OWNER_FILE);
    if (!existsSync(marker) || readFileSync(marker, 'utf8') !== manifest.ownerMarker ||
        !Array.isArray(manifest.resources?.projects) || manifest.resources.projects.some(project =>
          !existsSync(path.join(locations.workspaceRoot, path.posix.basename(project.path), '.git')))) {
      throw new Error('The existing local20 fixture ownership differs or a recorded Repo is missing.');
    }
  } else {
    if (existsSync(locations.workspaceRoot)) throw new Error('The local20 workspace already exists without its manifest; refusing to adopt it.');
    mkdirSync(locations.workspaceRoot, { recursive: true });
    const ownerMarker = `local20-${runId}-${randomUUID()}`;
    writeFileSync(path.join(locations.workspaceRoot, LOCAL20_OWNER_FILE), ownerMarker, { encoding: 'utf8', flag: 'wx' });
    manifest = {
      schema: LOCAL20_SCHEMA, environment: 'current', runId, ownerMarker, createdAt: new Date().toISOString(), phase: 'preparing',
      group: { id: 8001, fullPath: groupPath }, checkoutRoot: locations.workspaceRoot,
      targetCounts: { projects: 20 }, resources: { projects: [] }
    };
    writeManifest(locations.manifest, manifest);
  }
  const environment = Object.fromEntries(Object.entries(process.env).filter(([name]) => !/^(GIT_|GLW_(?:CURRENT|LIVE|ACCEPTANCE))/i.test(name)));
  for (let index = 1; index <= 20; index++) {
    const ordinal = String(index).padStart(2, '0');
    const name = `repo-${ordinal}`;
    const fullPath = `${groupPath}/${name}`;
    const repositoryPath = path.join(locations.workspaceRoot, name);
    if (!existsSync(path.join(repositoryPath, '.git'))) {
      if (existsSync(repositoryPath)) throw new Error(`The local20 Repo directory ${name} exists without a Git repository; refusing to adopt it.`);
      mkdirSync(repositoryPath);
      git(['init', '-b', 'main'], repositoryPath, environment);
      git(['config', 'user.name', 'GitLab Workspace Local Fixture'], repositoryPath, environment);
      git(['config', 'user.email', 'local-fixture@example.invalid'], repositoryPath, environment);
      writeFileSync(path.join(repositoryPath, 'README.md'), `# ${name}\n\n${LOCAL20_SCHEMA}\n\nRun: ${runId}\n`, 'utf8');
      git(['add', 'README.md'], repositoryPath, environment);
      git(['commit', '-m', `Add local Repo fixture ${ordinal}`], repositoryPath,
        { ...environment, GIT_AUTHOR_DATE: '2024-01-01T00:00:00+00:00', GIT_COMMITTER_DATE: '2024-01-01T00:00:00+00:00' });
    }
    const recorded = manifest.resources.projects.find(project => project.path === fullPath);
    const readme = path.join(repositoryPath, 'README.md');
    if (!existsSync(readme) || !readFileSync(readme, 'utf8').includes(`${LOCAL20_SCHEMA}\n\nRun: ${runId}`)) {
      throw new Error(`The local20 Repo ${name} does not contain this run's ownership marker.`);
    }
    if (!recorded) {
      manifest.resources.projects.push({ id: 9000 + index, name, path: name, path_with_namespace: fullPath });
      writeManifest(locations.manifest, manifest);
    }
  }
  manifest.phase = 'ready';
  writeManifest(locations.manifest, manifest);
  return { file: locations.manifest, checkoutRoot: locations.workspaceRoot, group: groupPath, projects: manifest.resources.projects.length, reused };
}

export function cleanupLocal20(runId, repository = ROOT) {
  if (!/^[a-z0-9][a-z0-9-]{3,39}$/.test(runId)) throw new Error('Run IDs may contain only 4–40 lowercase letters, digits, and hyphens.');
  const locations = local20Paths(runId, repository);
  const manifest = readManifest(locations.manifest);
  const expectedGroup = `local-validation/local20-${runId}`;
  if (manifest.schema !== LOCAL20_SCHEMA || manifest.runId !== runId || !['preparing', 'ready'].includes(manifest.phase) || manifest.group?.fullPath !== expectedGroup ||
      !sameFilesystemPath(path.resolve(manifest.checkoutRoot), locations.workspaceRoot)) {
    throw new Error('The local20 manifest failed run ownership checks; nothing was removed.');
  }
  const owner = path.join(locations.workspaceRoot, LOCAL20_OWNER_FILE);
  if (!existsSync(owner) || readFileSync(owner, 'utf8') !== manifest.ownerMarker) {
    throw new Error('The local20 workspace ownership differs from its manifest; nothing was removed.');
  }
  rmSync(locations.workspaceRoot, { recursive: true });
  rmSync(locations.manifest, { force: true });
  return { removed: true, projects: 20, runId, checkoutRoot: locations.workspaceRoot, file: locations.manifest };
}

function git(args, cwd, env) {
  try {
    return execFileSync('git', args, { cwd, env, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true, timeout: 120_000 });
  } catch (error) {
    const code = error?.status ?? 'unknown';
    throw new Error(`Git ${args[0] ?? 'operation'} failed in an isolated validation Repo (exit ${code}).`, { cause: error });
  }
}

function createRepository(client, project, root, role, askPass, token, branches = [], runId = RUN_ID, onProgress = () => undefined,
  environment = process.env) {
  mkdirSync(root, { recursive: true });
  const gitDirectory = path.join(root, '.git');
  const readmePath = path.join(root, 'README.md');
  const trackedFile = path.join(root, role === 'contracts' ? 'contract.md' : role === 'service' ? 'service.ts' : 'client.tsx');
  if (!existsSync(gitDirectory)) {
    const localFiles = readdirSync(root).sort();
    const allowedFiles = ['README.md', path.basename(trackedFile)].sort();
    if (localFiles.length > 0) {
      const readme = existsSync(readmePath) ? readFileSync(readmePath, 'utf8') : '';
      if (!readme.includes(MARKER) || !readme.includes(`Run: ${runId}`) || localFiles.some((name, index) => name !== allowedFiles[index]) || localFiles.length !== allowedFiles.length) {
        throw new Error('Refusing to seed an existing validation workspace whose contents do not match this run ID.');
      }
    }
  }
  writeFileSync(readmePath, `# ${role}\n\n${MARKER}\n\nRun: ${runId}\n`, 'utf8');
  const roleFile = role === 'contracts' ? 'contract.md' : role === 'service' ? 'service.ts' : 'client.tsx';
  const body = role === 'contracts' ? '# Contract\n\nexport interface Health { ok: boolean }\n' : role === 'service' ? "export const health = () => ({ ok: true });\n" : "export function HealthView() { return <output>ok</output>; }\n";
  writeFileSync(path.join(root, roleFile), body, 'utf8');
  if (!existsSync(gitDirectory)) git(['init', '-b', 'main'], root, environment);
  git(['config', 'user.name', 'GitLab Workspace Validation'], root, environment);
  git(['config', 'user.email', 'gitlab-workspace-validation@example.invalid'], root, environment);
  const fixedDate = '2024-01-01T00:00:00+00:00';
  const baseEnv = { ...environment, GIT_AUTHOR_DATE: fixedDate, GIT_COMMITTER_DATE: fixedDate };
  const remote = project.http_url_to_repo;
  if (!remote || new URL(remote).origin !== client.url.origin) throw new Error('GitLab returned a Repo URL outside the selected localhost environment.');
  const gitEnv = { ...environment, GIT_ASKPASS: askPass, GIT_ASKPASS_REQUIRE: 'force', GIT_TERMINAL_PROMPT: '0', GCM_INTERACTIVE: 'never', GLW_GITLAB_WORKSPACE_TEST_TOKEN: token };
  if (git(['remote'], root, environment).split(/\s+/).filter(Boolean).includes('origin')) {
    if (git(['remote', 'get-url', 'origin'], root, environment).trim() !== remote) throw new Error(`The existing isolated ${role} workspace points to another GitLab Repo.`);
  } else {
    git(['remote', 'add', 'origin', remote], root, environment);
  }
  git(['fetch', 'origin'], root, gitEnv);
  const remoteMain = git(['ls-remote', '--heads', 'origin', 'refs/heads/main'], root, gitEnv).trim().split(/\s+/)[0];
  let initialSha;
  if (remoteMain) {
    const remoteReadme = git(['show', `${remoteMain}:README.md`], root, environment);
    const remoteRoleFile = git(['show', `${remoteMain}:${roleFile}`], root, environment);
    if (!remoteReadme.includes(MARKER) || !remoteReadme.includes(`Run: ${runId}`) || !remoteRoleFile.includes('ok')) {
      throw new Error(`Refusing to resume ${role}; the remote main branch does not match this run's marked fixture.`);
    }
    git(['checkout', '-B', 'main', remoteMain], root, environment);
    initialSha = remoteMain;
  } else {
    git(['checkout', '-B', 'main'], root, environment);
    try { git(['rev-parse', '--verify', 'HEAD'], root, environment); }
    catch {
      git(['add', '--all'], root, environment);
      git(['commit', '-m', 'Add minimal validation fixture'], root, baseEnv);
    }
    initialSha = git(['rev-parse', 'HEAD'], root, environment).trim();
    git(['push', '--set-upstream', 'origin', 'main'], root, gitEnv);
  }
  onProgress({ initialSha, branchShas: [] });
  const branchShas = [];
  for (const branch of branches) {
    const localBranch = `validation/${runId}/${branch}`;
    const remoteBranch = git(['ls-remote', '--heads', 'origin', `refs/heads/${localBranch}`], root, gitEnv).trim().split(/\s+/)[0];
    let sha;
    if (remoteBranch) {
      const summary = git(['show', '-s', '--format=%s', remoteBranch], root, environment).trim();
      if (summary !== `Add ${branch} validation change`) throw new Error(`Refusing to adopt validation branch ${localBranch}; its commit does not match this fixture.`);
      sha = remoteBranch;
      git(['branch', '-f', localBranch, sha], root, environment);
    } else {
      git(['checkout', 'main'], root, environment);
      git(['checkout', '-B', localBranch, 'main'], root, environment);
      const file = `validation/${branch}.md`;
      mkdirSync(path.dirname(path.join(root, file)), { recursive: true });
      writeFileSync(path.join(root, file), `# ${branch}\n\nFixture ${runId}\n`, 'utf8');
      git(['add', file], root, environment);
      git(['commit', '-m', `Add ${branch} validation change`], root, baseEnv);
      sha = git(['rev-parse', 'HEAD'], root, environment).trim();
      git(['push', 'origin', `${localBranch}:${localBranch}`], root, gitEnv);
    }
    branchShas.push({ branch: localBranch, sha });
    onProgress({ initialSha, branchShas: [...branchShas] });
    git(['switch', 'main'], root, environment);
  }
  return { initialSha, branchShas };
}

function createAcceptanceRepository(client, project, root, askPass, runId, manifest, onProgress = () => undefined, environment = process.env) {
  mkdirSync(root, { recursive: true });
  const remote = project.http_url_to_repo;
  if (!remote || new URL(remote).origin !== client.url.origin) throw new Error('GitLab returned a Repo URL outside the selected localhost environment.');
  const gitEnv = { ...environment, GIT_ASKPASS: askPass, GIT_ASKPASS_REQUIRE: 'force', GIT_TERMINAL_PROMPT: '0', GCM_INTERACTIVE: 'never', GLW_GITLAB_WORKSPACE_TEST_TOKEN: client.token };
  const baseEnv = { ...environment, GIT_AUTHOR_DATE: '2024-01-01T00:00:00+00:00', GIT_COMMITTER_DATE: '2024-01-01T00:00:00+00:00' };
  if (!existsSync(path.join(root, '.git'))) {
    git(['init', '-b', 'main'], root, environment);
    git(['config', 'user.name', 'GitLab Workspace Validation'], root, environment);
    git(['config', 'user.email', 'gitlab-workspace-validation@example.invalid'], root, environment);
    git(['remote', 'add', 'origin', remote], root, environment);
  } else if (git(['remote', 'get-url', 'origin'], root, environment).trim() !== remote) {
    throw new Error('The acceptance checkout points to a different GitLab project.');
  }
  git(['fetch', 'origin'], root, gitEnv);
  const initialSha = git(['ls-remote', '--heads', 'origin', 'refs/heads/main'], root, gitEnv).trim().split(/\s+/)[0];
  let baseSha = initialSha;
  if (baseSha) {
    if (manifest.project?.baseSha && manifest.project.baseSha !== baseSha) {
      throw new Error('The dedicated acceptance project main branch changed while this run was being prepared.');
    }
    git(['checkout', '-B', 'main', baseSha], root, environment);
  } else {
    if (project.empty_repo === false) throw new Error('The dedicated acceptance project has no main branch but is not empty.');
    writeFileSync(path.join(root, 'README.md'), `# Acceptance project\n\n${MARKER}\n\nRun: ${runId}\n`, 'utf8');
    writeFileSync(path.join(root, 'service.ts'), 'export const health = () => ({ ok: true });\n', 'utf8');
    git(['add', '--all'], root, environment);
    git(['commit', '-m', `Initialize acceptance project ${runId}`], root, baseEnv);
    baseSha = git(['rev-parse', 'HEAD'], root, environment).trim();
    git(['push', '--set-upstream', 'origin', 'main'], root, gitEnv);
  }
  onProgress({ baseBranch: 'main', targetBranch: 'main', baseSha });
  const sourceBranch = `validation/${runId}/review`;
  const remoteBranch = git(['ls-remote', '--heads', 'origin', `refs/heads/${sourceBranch}`], root, gitEnv).trim().split(/\s+/)[0];
  let headSha;
  if (remoteBranch) {
    const summary = git(['show', '-s', '--format=%s', remoteBranch], root, environment).trim();
    const parents = git(['show', '-s', '--format=%P', remoteBranch], root, environment).trim().split(/\s+/).filter(Boolean);
    const reviewFile = `validation/review-${runId}.md`;
    const content = git(['show', `${remoteBranch}:${reviewFile}`], root, environment);
    if (summary !== `Add review validation change ${runId}` || parents.length !== 1 || parents[0] !== baseSha || !content.includes(`Run: ${runId}`)) {
      throw new Error(`Refusing to adopt validation branch ${sourceBranch}; its commit does not match this run.`);
    }
    headSha = remoteBranch;
    git(['branch', '-f', sourceBranch, headSha], root, environment);
  } else {
    git(['checkout', '-B', sourceBranch, 'main'], root, environment);
    mkdirSync(path.join(root, 'validation'), { recursive: true });
    const reviewFile = `validation/review-${runId}.md`;
    writeFileSync(path.join(root, reviewFile), `# Review\n\nFixture ${runId}\nRun: ${runId}\n`, 'utf8');
    git(['add', reviewFile], root, environment);
    git(['commit', '-m', `Add review validation change ${runId}`], root, baseEnv);
    headSha = git(['rev-parse', 'HEAD'], root, environment).trim();
    git(['push', 'origin', `${sourceBranch}:${sourceBranch}`], root, gitEnv);
  }
  onProgress({ sourceBranch, headSha });
  git(['switch', 'main'], root, environment);
  return { initialSha: baseSha, sourceBranch, headSha };
}

async function ensureValidationGroup(client, parent, type, slug, label, manifest) {
  const group = await client.createSubgroup(parent.id, label, slug, manifest.ownerMarker);
  if (group.created) manifest.resources.createdGroups.push({ id: group.id, fullPath: group.fullPath, slug, purpose: type });
  return group;
}

async function setupAcceptance(client, runId, projectPath) {
  assertAcceptanceTarget(client.key, client.url.href.replace(/\/$/, ''), ENVIRONMENTS[client.key].version);
  const locations = acceptancePaths(ROOT, runId);
  const { user, project, group, accessLevel } = await verifyAcceptanceProject(client, projectPath);
  let manifest;
  if (existsSync(locations.manifest)) {
    manifest = readAcceptanceManifest(ROOT, runId, { allowIncomplete: true, projectPath });
    if (manifest.project?.path && manifest.project.path !== projectPath || manifest.project?.id && manifest.project.id !== project.id) {
      throw new Error('The acceptance run ID is already bound to a different dedicated project.');
    }
  } else {
    reserveEvidenceDirectory(ROOT, locations.runDirectory, 'acceptance');
    manifest = { ...acceptanceTarget, schema: acceptanceSchema, runId, phase: 'preparing',
      userId: user.id, ownerMarker: `${locations.slug}-${randomUUID()}`, checkoutRoot: locations.checkout };
  }
  const save = () => writeManifest(locations.manifest, manifest);
  save();
  manifest.group = group;
  manifest.project = { ...manifest.project, id: project.id, path: project.path_with_namespace, baseBranch: 'main', targetBranch: 'main' };
  save();
  assertAcceptanceRemote(project.http_url_to_repo, manifest.project.path);

  const workspaces = path.dirname(path.dirname(locations.checkout));
  for (const directory of [workspaces, path.dirname(locations.checkout), locations.checkout]) {
    try { mkdirSync(directory); }
    catch (error) { if (directory === locations.checkout || error.code !== 'EEXIST') throw error; }
    assertFixturePath(directory, directory, true);
  }
  const askPass = path.join(locations.runDirectory, ASK_PASS_NAME);
  const seed = path.join(locations.runDirectory, 'seed');
  try { mkdirSync(seed); } catch (error) { if (error.code !== 'EEXIST') throw error; }
  for (const directory of [locations.checkout, seed]) {
    const ownerFile = path.join(directory, ownershipFile);
    if (existsSync(ownerFile)) assertFixtureOwnership(directory, manifest.ownerMarker);
    else writeFileSync(ownerFile, manifest.ownerMarker, { encoding: 'utf8', flag: 'wx' });
  }
  if (!existsSync(askPass)) writeFileSync(askPass, askPassBody, { encoding: 'utf8', flag: 'wx' });
  const gitEnvironment = Object.fromEntries(Object.entries(process.env).filter(([name]) => !/^(GIT_|GLW_(?:CURRENT|LIVE|ACCEPTANCE))/i.test(name)));
  Object.assign(gitEnvironment, {
    GIT_CONFIG_GLOBAL: process.platform === 'win32' ? 'NUL' : '/dev/null', GIT_CONFIG_NOSYSTEM: '1',
    GIT_CONFIG_COUNT: '1', GIT_CONFIG_KEY_0: 'http.followRedirects', GIT_CONFIG_VALUE_0: 'false'
  });
  const { initialSha, sourceBranch, headSha } = createAcceptanceRepository(client, project, path.join(seed, 'service'), askPass,
    runId, manifest, progress => { Object.assign(manifest.project, progress); save(); }, gitEnvironment);
  const branches = [{ branch: 'main', sha: initialSha }, { branch: sourceBranch, sha: headSha }];
  const deadline = Date.now() + 45_000;
  for (;;) {
    const visible = await Promise.all(branches.map(async ({ branch, sha }) => {
      const ref = await client.request(`projects/${project.id}/repository/branches/${encodeURIComponent(branch)}`, { tolerate404: true });
      return ref?.commit?.id === sha;
    }));
    if (visible.every(Boolean)) break;
    if (Date.now() >= deadline) throw new Error('GitLab did not expose both pushed branch heads before MR setup.');
    await new Promise(resolve => setTimeout(resolve, 350));
  }
  const knownMergeRequests = await client.pages(`projects/${project.id}/merge_requests?state=all&source_branch=${encodeURIComponent(sourceBranch)}`);
  const existingMergeRequest = knownMergeRequests.find(item => item.source_branch === sourceBranch && item.target_branch === 'main');
  if (['merged', 'closed'].includes(existingMergeRequest?.state) || existingMergeRequest?.merged_at) {
    throw new Error('This acceptance run ID already has a closed or merged MR; start a new run with a fresh ID.');
  }
  const mergeRequest = existingMergeRequest ?? await client.request(`projects/${project.id}/merge_requests`, { method: 'POST', body: {
    title: `Acceptance review ${runId}`, source_branch: sourceBranch, target_branch: 'main',
    reviewer_ids: [user.id], description: `${MARKER}\n\nRun: ${runId}`, remove_source_branch: false
  } });
  Object.assign(manifest.project, { baseBranch: 'main', targetBranch: 'main', sourceBranch, headSha, baseSha: initialSha, mergeRequestIid: mergeRequest.iid });
  manifest.phase = 'ready';
  save();
  readAcceptanceManifest(ROOT, runId, { projectPath });
  return { group: group.fullPath, project: project.path_with_namespace, accessLevel, runId, file: locations.manifest };
}

export async function cleanupAcceptance(client, runId, repository = ROOT, projectPath = process.env.GLW_ACCEPTANCE_PROJECT_PATH) {
  assertAcceptanceTarget(client.key, client.url.href.replace(/\/$/, ''), ENVIRONMENTS[client.key].version);
  const locations = acceptancePaths(repository, runId);
  const manifest = readAcceptanceManifest(repository, runId, { allowIncomplete: true, ...(projectPath ? { projectPath } : {}) });
  const seed = path.join(locations.runDirectory, 'seed');
  const { user, project } = await verifyAcceptanceProject(client, projectPath ?? manifest.project?.path);
  if (user.id !== manifest.userId || project.id !== manifest.project?.id || project.path_with_namespace !== manifest.project?.path) {
    throw new Error('The acceptance cleanup credential or dedicated project differs from its manifest.');
  }
  let branchDeleted = false;
  let retainedMergeRequest = false;
  let mergeRequestClosed = false;
  let issueDeleted = false;
  let mergeRequest;
  const issueTitle = `Acceptance Issue ${runId}`;
  const issueIid = manifest.project?.acceptanceIssueIid;
  let issue;
  if (issueIid) {
    issue = await client.request(`projects/${project.id}/issues/${issueIid}`, { tolerate404: true });
    if (issue && (issue.iid !== issueIid || issue.project_id !== project.id || issue.title !== issueTitle || issue.author?.id !== manifest.userId)) {
      throw new Error('Refusing to delete an Issue whose recorded identity, title or author changed.');
    }
  } else if (manifest.project?.path) {
    const possibleIssues = await client.pages(`projects/${project.id}/issues?scope=all&state=all&search=${encodeURIComponent(issueTitle)}`);
    if (possibleIssues.some(item => item.title === issueTitle && item.author?.id === manifest.userId)) {
      throw new Error('Refusing cleanup because the acceptance Issue IID is not recorded in its manifest.');
    }
  }
  if (manifest.project?.mergeRequestIid) {
    mergeRequest = await client.request(`projects/${project.id}/merge_requests/${manifest.project.mergeRequestIid}`);
  } else if (manifest.project?.sourceBranch) {
    const candidates = await client.pages(`projects/${project.id}/merge_requests?state=all&source_branch=${encodeURIComponent(manifest.project.sourceBranch)}`);
    mergeRequest = candidates.find(item => item.source_branch === manifest.project.sourceBranch &&
      item.target_branch === manifest.project.targetBranch && String(item.description ?? '').includes(`Run: ${runId}`));
  }
  if (mergeRequest) {
    if (mergeRequest.source_branch !== manifest.project.sourceBranch || mergeRequest.target_branch !== manifest.project.targetBranch ||
        !String(mergeRequest.description ?? '').includes(`Run: ${runId}`)) {
      throw new Error('Refusing cleanup while the recorded Merge Request is not a finished run-owned request.');
    }
    if (mergeRequest.state === 'opened') {
      await client.request(`projects/${project.id}/merge_requests/${mergeRequest.iid}`, { method: 'PUT', body: { state_event: 'close' } });
      mergeRequestClosed = true;
      mergeRequest.state = 'closed';
    }
    if (!['merged', 'closed'].includes(mergeRequest.state)) throw new Error('Refusing cleanup while the recorded Merge Request is not a finished run-owned request.');
    retainedMergeRequest = true;
  }
  if (issue) {
    await client.request(`projects/${project.id}/issues/${issueIid}`, { method: 'DELETE' });
    issueDeleted = true;
  }
  if (manifest.project?.sourceBranch && manifest.project?.headSha) {
    const branchRoute = `projects/${project.id}/repository/branches/${encodeURIComponent(manifest.project.sourceBranch)}`;
    const branch = await client.request(branchRoute, { tolerate404: true });
    if (branch) {
      if (branch.commit?.id !== manifest.project.headSha) throw new Error('Refusing to delete a validation branch whose head changed after setup.');
      await client.request(branchRoute, { method: 'DELETE' });
      if (await client.request(branchRoute, { tolerate404: true })) throw new Error('GitLab has not completed validation branch deletion.');
      branchDeleted = true;
    }
  }
  const preserved = [];
  for (const directory of [locations.checkout, seed].filter(target => existsSync(target))) {
    try { assertFixtureOwnership(directory, manifest.ownerMarker); }
    catch { preserved.push(directory); continue; }
    rmSync(directory, { recursive: true });
  }
  manifest.phase = 'cleaned';
  manifest.cleanup = { branchDeleted: branchDeleted || manifest.cleanup?.branchDeleted === true,
    issueDeleted: issueDeleted || manifest.cleanup?.issueDeleted === true,
    mergeRequestClosed: mergeRequestClosed || manifest.cleanup?.mergeRequestClosed === true,
    mergeRequestRetained: retainedMergeRequest || manifest.cleanup?.mergeRequestRetained === true,
    projectRetained: true, at: new Date().toISOString(), preserved };
  writeManifest(locations.manifest, manifest);
  return { ...manifest.cleanup, project: manifest.project.path, runId, file: locations.manifest };
}

async function ensureDemo(client) {
  const file = manifestPath(client.key, 'demo', 'retained');
  let manifest;
  try { manifest = readManifest(file); }
  catch { manifest = undefined; }
  if (manifest && manifest.environment !== client.key) throw new Error('Retained demo manifest does not match the selected environment.');
  if (!manifest) manifest = {
    schema: 'GitLabWorkspaceLiveFixture/v1', environment: client.key, createdAt: new Date().toISOString(),
    ownerMarker: `demo-${client.key}`, resources: { createdGroups: [], projects: [], issues: [], mergeRequests: [], graphLinks: [] }, versions: {}
  };
  const parent = await client.group('grp-sn-maint');
  if (!parent?.id) throw new Error(`Could not resolve grp-sn-maint on ${client.key}.`);
  const validationGroup = await ensureValidationGroup(client, parent, 'demo-root', 'gitlab-workspace-live-validation', 'GitLab Workspace Live Validation', manifest);
  writeManifest(file, manifest);
  const demo = await ensureValidationGroup(client, { id: validationGroup.id }, 'demo', 'demo', 'Retained GitLab Workspace Demo', manifest);
  writeManifest(file, manifest);
  const checkoutRoot = path.join(STATE_ROOT, 'workspaces', client.key, 'demo');
  const askPass = path.join(STATE_ROOT, ASK_PASS_NAME);
  mkdirSync(path.dirname(askPass), { recursive: true });
  writeFileSync(askPass, askPassBody, 'utf8');
  for (const role of ['contracts', 'service', 'client']) {
    const { project, created } = await client.createProject(demo.id, role, manifest.ownerMarker);
    let fixture = manifest.resources.projects.find((item) => item.id === project.id);
    if (!fixture) {
      fixture = { id: project.id, path: project.path_with_namespace, role, created };
      manifest.resources.projects.push(fixture);
      writeManifest(file, manifest);
    }
    const localPath = path.join(checkoutRoot, role);
    const branch = role === 'service' ? `demo/${role}/work` : undefined;
    if (created || project.empty_repo && !existsSync(path.join(localPath, '.git'))) {
      const result = createRepository(client, project, localPath, role, askPass, client.token, branch ? [branch] : []);
      manifest.versions[role] = result.initialSha;
      fixture.initialSha = result.initialSha;
      fixture.branchShas = result.branchShas;
      writeManifest(file, manifest);
    } else {
      if (existsSync(path.join(localPath, '.git'))) {
        const oldOrigin = git(['remote', 'get-url', 'origin'], localPath, process.env).trim();
        if (oldOrigin !== project.http_url_to_repo) throw new Error(`The existing isolated ${role} workspace points to another GitLab Repo.`);
      }
      if (fixture.initialSha) manifest.versions[role] = fixture.initialSha;
      else {
        const refs = await client.request(`projects/${project.id}/repository/branches/main`);
        manifest.versions[role] = refs?.commit?.id ?? null;
      }
    }
  }
  const [contractsProject, serviceProject] = ['contracts', 'service'].map((role) => manifest.resources.projects.find((item) => item.role === role));
  if (!contractsProject || !serviceProject) throw new Error('The three retained demo Repos were not all recorded in the manifest.');
  for (const [projectFixture, title] of [[contractsProject, `Workspace demo ${client.key} contract review`], [serviceProject, `Workspace demo ${client.key} service handoff`]]) {
    if (manifest.resources.issues.some((item) => item.projectId === projectFixture.id && item.title === title)) continue;
    const existing = await client.pages(`projects/${projectFixture.id}/issues?state=all&search=${encodeURIComponent(title)}`);
    const issue = existing.find((item) => item.title === title) ?? await client.request(`projects/${projectFixture.id}/issues`, { method: 'POST', body: {
      title, description: `${MARKER}\n\nRun: retained-${client.key}\nA small cross-Repo GitLab Workspace demonstration Issue.`
    } });
    manifest.resources.issues.push({ projectId: projectFixture.id, iid: issue.iid, id: issue.id, title, webUrl: issue.web_url });
    writeManifest(file, manifest);
  }
  if (!manifest.resources.graphLinks.length) {
    const contractIssue = manifest.resources.issues.find((item) => item.projectId === contractsProject.id);
    const serviceIssue = manifest.resources.issues.find((item) => item.projectId === serviceProject.id);
    await ensureIssueLink(client, contractsProject.id, contractIssue.iid, serviceProject.id, serviceIssue.iid, manifest);
    writeManifest(file, manifest);
  }
  let serviceBranch = serviceProject.branchShas?.[0]?.branch;
  if (!serviceBranch) {
    const branches = await client.pages(`projects/${serviceProject.id}/repository/branches?per_page=100`);
    const existingDemoBranch = branches.find((branch) => branch.name.startsWith('validation/') && branch.name.endsWith('/demo/service/work'));
    if (!existingDemoBranch) throw new Error(`The isolated service Repo ${serviceProject.path} has no recorded demo branch for its merge request.`);
    serviceBranch = existingDemoBranch.name;
    serviceProject.branchShas = [{ branch: serviceBranch, sha: existingDemoBranch.commit?.id ?? null }];
    writeManifest(file, manifest);
  }
  if (!manifest.resources.mergeRequests.length) {
    const existing = await client.pages(`projects/${serviceProject.id}/merge_requests?state=all&source_branch=${encodeURIComponent(serviceBranch)}`);
    const mergeRequest = existing.find((item) => item.source_branch === serviceBranch && item.target_branch === 'main') ?? await client.request(`projects/${serviceProject.id}/merge_requests`, { method: 'POST', body: {
      title: `Workspace demo ${client.key} handoff`, description: `${MARKER}\n\nRun: retained-${client.key}\nReview the small service handoff change.`,
      source_branch: serviceBranch, target_branch: 'main', remove_source_branch: false
    } });
    manifest.resources.mergeRequests.push({ projectId: serviceProject.id, iid: mergeRequest.iid, id: mergeRequest.id, title: mergeRequest.title, webUrl: mergeRequest.web_url });
    writeManifest(file, manifest);
  }
  manifest.group = demo;
  manifest.checkoutRoot = checkoutRoot;
  manifest.updatedAt = new Date().toISOString();
  writeManifest(file, manifest);
  return { path: file, manifest };
}

export async function createIssue(client, projectId, title, description, manifest, bucket, options = {}) {
  const recorded = manifest.resources[bucket].find((item) => item.projectId === projectId && item.title === title);
  let issue = recorded ? await client.request(`projects/${projectId}/issues/${recorded.iid}`) : undefined;
  if (!issue) {
    const existing = await client.pages(`projects/${projectId}/issues?state=all&search=${encodeURIComponent(title)}`);
    issue = existing.find((item) => item.title === title);
  }
  if (!issue) issue = await client.request(`projects/${projectId}/issues`, { method: 'POST', body: {
    title, description, ...(options.assigneeId !== undefined ? { assignee_id: options.assigneeId } : {})
  } });
  else if (options.assigneeId !== undefined && !(issue.assignees ?? []).some((assignee) => assignee.id === options.assigneeId)) {
    issue = await client.request(`projects/${projectId}/issues/${issue.iid}`, { method: 'PUT', body: { assignee_id: options.assigneeId } });
  }
  if (!manifest.resources[bucket].some((item) => item.projectId === projectId && item.iid === issue.iid)) {
    manifest.resources[bucket].push({ projectId, iid: issue.iid, id: issue.id, title: issue.title, webUrl: issue.web_url, graph: options.graph === true });
  } else if (options.graph === true) {
    const recordedIssue = manifest.resources[bucket].find((item) => item.projectId === projectId && item.iid === issue.iid);
    if (recordedIssue) recordedIssue.graph = true;
  }
  return issue;
}

export async function ensureIssueLink(client, projectId, sourceIid, targetProjectId, targetIid, manifest) {
  const recorded = manifest.resources.graphLinks.find((item) => item.projectId === projectId && item.sourceIid === sourceIid &&
    (item.targetProjectId ?? projectId) === targetProjectId && item.targetIid === targetIid);
  if (recorded) return recorded;
  const links = await client.pages(`projects/${projectId}/issues/${sourceIid}/links`);
  const existing = links.find((item) => Number(item.target_project_id ?? item.project_id) === Number(targetProjectId) &&
    Number(item.target_issue_iid ?? item.iid) === Number(targetIid));
  const link = existing ?? await client.request(`projects/${projectId}/issues/${sourceIid}/links`, { method: 'POST', body: {
    target_project_id: targetProjectId, target_issue_iid: targetIid, link_type: 'relates_to'
  } });
  const entry = { projectId, sourceIid, targetProjectId, targetIid, id: link?.id ?? link?.issue_link_id ?? null };
  manifest.resources.graphLinks.push(entry);
  return entry;
}

async function setupLoad(client, runId) {
  const file = manifestPath(client.key, runId, 'load');
  let manifest;
  try { manifest = readManifest(file); }
  catch { manifest = undefined; }
  if (manifest && !manifest.cleanedAt && manifest.schema !== 'GitLabWorkspaceLiveFixture/v2') {
    throw new Error('This run uses the old 21-project fixture. Verify and clean it with cleanup-load, then choose a new run ID.');
  }
  if (manifest?.cleanedAt) {
    manifest.schema = 'GitLabWorkspaceLiveFixture/v2';
    manifest.targetCounts = { projects: 20, issues: 500, mergeRequests: 50, graphNodes: 200 };
    manifest.ownerMarker = `load-${runId}-${client.key}`;
    manifest.createdAt = new Date().toISOString();
    manifest.resources = { createdGroups: [], projects: [], issues: [], mergeRequests: [], graphLinks: [] };
    delete manifest.group;
    delete manifest.graph;
    delete manifest.cleanedAt;
  }
  if (!manifest) manifest = {
    schema: 'GitLabWorkspaceLiveFixture/v2', environment: client.key, runId, createdAt: new Date().toISOString(),
    ownerMarker: `load-${runId}-${client.key}`, resources: { createdGroups: [], projects: [], issues: [], mergeRequests: [], graphLinks: [] },
    targetCounts: { projects: 20, issues: 500, mergeRequests: 50, graphNodes: 200 }
  };
  if (manifest.environment !== client.key || manifest.runId !== runId) throw new Error('Load manifest identity does not match the selected environment and run ID.');
  const parent = await client.group('grp-sn-maint');
  const load = await ensureValidationGroup(client, parent, 'performance', `performance-${runId}`, `GitLab Workspace Performance ${runId}`, manifest);
  const currentUser = await client.request('user');
  manifest.group = load;
  manifest.updatedAt = new Date().toISOString();
  writeManifest(file, manifest);
  const askPass = path.join(STATE_ROOT, ASK_PASS_NAME);
  mkdirSync(path.dirname(askPass), { recursive: true });
  writeFileSync(askPass, askPassBody, 'utf8');
  const workRoot = path.join(STATE_ROOT, 'workspaces', client.key, runId, 'performance');
  mkdirSync(workRoot, { recursive: true });
  const projects = [];
  for (let i = 1; i <= 20; i++) {
    const name = `load-${runId}-${String(i).padStart(2, '0')}`;
    const { project, created } = await client.createProject(load.id, name, manifest.ownerMarker);
    projects.push(project);
    if (!manifest.resources.projects.some((item) => item.id === project.id)) {
      manifest.resources.projects.push({ id: project.id, path: project.path_with_namespace, created });
      writeManifest(file, manifest);
    }
    const fixture = manifest.resources.projects.find((item) => item.id === project.id);
    const mrBranches = buildLoadMergeRequestBranches()[i - 1].branches;
    if (created || project.empty_repo || !fixture.initialSha || !Array.isArray(fixture.branchShas) ||
      mrBranches.some((branch) => !fixture.branchShas.some((recorded) => recorded.branch === `validation/${runId}/${branch}`))) {
      createRepository(client, project, path.join(workRoot, name), 'service', askPass, client.token, mrBranches, runId, (progress) => {
        Object.assign(fixture, progress);
        writeManifest(file, manifest);
      });
    }
    for (const branch of fixture.branchShas ?? []) {
      const recorded = manifest.resources.mergeRequests.find((item) => item.projectId === project.id && item.sourceBranch === branch.branch);
      if (recorded) continue;
      const existing = await client.pages(`projects/${project.id}/merge_requests?state=all&source_branch=${encodeURIComponent(branch.branch)}`);
      const mr = existing.find((item) => item.source_branch === branch.branch && item.target_branch === 'main') ?? await client.request(`projects/${project.id}/merge_requests`, { method: 'POST', body: {
        title: `Validation ${branch.branch}`, description: `${MARKER}\n\nRun: ${runId}`, source_branch: branch.branch,
        target_branch: 'main', remove_source_branch: false
      } });
      if (!manifest.resources.mergeRequests.some((item) => item.projectId === project.id && item.iid === mr.iid)) {
        manifest.resources.mergeRequests.push({ projectId: project.id, iid: mr.iid, id: mr.id, sourceBranch: branch.branch, webUrl: mr.web_url });
      }
      writeManifest(file, manifest);
    }
  }
  const issueWork = buildLoadIssueWork(projects.map((project) => project.id));
  const graphIssues = [];
  for (let offset = 0; offset < issueWork.length; offset += MAX_REQUESTS) {
    await Promise.all(issueWork.slice(offset, offset + MAX_REQUESTS).map(async (item) => {
      const title = item.graph
        ? `Graph ${runId} node ${String(item.graphOrdinal).padStart(3, '0')}`
        : `Validation ${runId} issue ${String(item.ordinal).padStart(3, '0')}`;
      const issue = await createIssue(client, item.projectId, title,
        `${MARKER}\n\nRun: ${runId}\nFixture issue ${item.ordinal}.${item.graph ? ` Graph node ${item.graphOrdinal}.` : ''}`,
        manifest, 'issues', { graph: item.graph, assigneeId: item.graph ? currentUser.id : undefined });
      if (item.graph) graphIssues[item.graphOrdinal - 1] = { projectId: item.projectId, iid: issue.iid, ordinal: item.graphOrdinal };
    }));
    writeManifest(file, manifest);
  }
  const graphEdges = buildLoadGraphEdges(graphIssues);
  for (let offset = 0; offset < graphEdges.length; offset += MAX_REQUESTS) {
    const edges = graphEdges.slice(offset, offset + MAX_REQUESTS).map(({ source, target }) =>
      ensureIssueLink(client, source.projectId, source.iid, target.projectId, target.iid, manifest));
    await Promise.all(edges);
    writeManifest(file, manifest);
  }
  manifest.group = load;
  manifest.checkoutRoot = workRoot;
  manifest.graph = { nodeCount: graphIssues.length, edgeCount: graphEdges.length, assignedUserId: currentUser.id };
  manifest.updatedAt = new Date().toISOString();
  manifest.metrics = summarizeMetrics(client.metrics);
  writeManifest(file, manifest);
  return { file, manifest };
}

export async function cleanupLoad(client, runId) {
  const file = manifestPath(client.key, runId, 'load');
  const manifest = readManifest(file);
  const recordedGroup = manifest.group?.id ? manifest.group : manifest.resources?.createdGroups?.find((item) =>
    item.purpose === 'performance' && item.slug === `performance-${runId}` && item.fullPath === `grp-sn-maint/performance-${runId}`);
  if (!['GitLabWorkspaceLiveFixture/v1', 'GitLabWorkspaceLiveFixture/v2'].includes(manifest.schema) || manifest.environment !== client.key || manifest.runId !== runId || !recordedGroup?.id) {
    throw new Error('The load manifest failed environment, run ID, or ownership validation; nothing was deleted.');
  }
  const expectedWorkspace = path.resolve(STATE_ROOT, 'workspaces', client.key, runId, 'performance');
  const workspace = path.resolve(manifest.checkoutRoot ?? expectedWorkspace);
  if (!sameFilesystemPath(workspace, expectedWorkspace) || !path.relative(path.join(STATE_ROOT, 'workspaces'), workspace).startsWith(`${client.key}${path.sep}`)) {
    throw new Error('The manifest workspace does not match this environment and run ID; nothing was deleted.');
  }
  const group = await client.request(`groups/${recordedGroup.id}`, { tolerate404: true });
  if (!group) {
    rmSync(workspace, { recursive: true, force: true });
    rmSync(file, { force: true });
    return { deleted: false, alreadyGone: true, workspaceRemoved: true, file };
  }
  if (group.full_path !== recordedGroup.fullPath || !String(group.description ?? '').includes(`${MARKER}; owner=${manifest.ownerMarker}`)) {
    throw new Error('The live load group no longer matches its exact manifest identity and ownership marker; nothing was deleted.');
  }
  const [projects, subgroups] = await Promise.all([
    client.pages(`groups/${group.id}/projects?include_subgroups=false`),
    client.pages(`groups/${group.id}/subgroups`)
  ]);
  const recordedProjectIds = new Set((manifest.resources.projects ?? []).map((project) => project.id));
  if (subgroups.length || projects.length !== recordedProjectIds.size || projects.some((project) => !recordedProjectIds.has(project.id) ||
    !String(project.description ?? '').includes(`${MARKER}; owner=${manifest.ownerMarker}`))) {
    throw new Error('The load Group contains unrecorded or unowned projects; refusing to delete it.');
  }
  await client.request(`groups/${group.id}`, { method: 'DELETE' });
  rmSync(workspace, { recursive: true, force: true });
  manifest.group = recordedGroup;
  manifest.cleanedAt = new Date().toISOString();
  writeManifest(file, manifest);
  return { deleted: true, group: group.full_path, file };
}

async function verify(client, kind, runId) {
  const file = manifestPath(client.key, kind === 'demo' ? 'demo' : runId, kind === 'demo' ? 'retained' : 'load');
  const manifest = readManifest(file);
  if (manifest.environment !== client.key) throw new Error('Manifest environment does not match the selected server.');
  const projects = [];
  for (const fixture of manifest.resources.projects) {
    const project = await client.request(`projects/${fixture.id}`);
    if (project.path_with_namespace !== fixture.path) throw new Error(`Fixture Repo identity changed for project ${fixture.id}.`);
    projects.push({ id: project.id, path: project.path_with_namespace, empty: project.empty_repo, defaultBranch: project.default_branch ?? null });
  }
  const issues = [];
  for (const fixture of manifest.resources.issues.slice(0, 10)) {
    const issue = await client.request(`projects/${fixture.projectId}/issues/${fixture.iid}`);
    issues.push({ id: issue.id, iid: issue.iid, state: issue.state });
  }
  if (kind === 'load') {
    if (manifest.schema !== 'GitLabWorkspaceLiveFixture/v2') throw new Error('The load manifest predates the exact-count fixture; create a new load run.');
    const group = await client.request(`groups/${manifest.group?.id}`);
    if (group.full_path !== manifest.group?.fullPath || !String(group.description ?? '').includes(`${MARKER}; owner=${manifest.ownerMarker}`)) {
      throw new Error('The live load Group does not match its recorded path and owner marker.');
    }
    const [serverProjects, serverIssues, serverMergeRequests] = await Promise.all([
      client.pages(`groups/${group.id}/projects?include_subgroups=false`),
      client.pages(`groups/${group.id}/issues?state=all`),
      client.pages(`groups/${group.id}/merge_requests?scope=all&state=all`)
    ]);
    const projectIds = new Set(manifest.resources.projects.map((project) => project.id));
    const graphIssues = manifest.resources.issues.filter((issue) => issue.graph === true);
    const mergeRequests = manifest.resources.mergeRequests ?? [];
    const target = manifest.targetCounts;
    const graphIssueIds = new Set(graphIssues.map((issue) => issue.id));
    const assignedGraphIssues = serverIssues.filter((issue) => graphIssueIds.has(issue.id) &&
      (issue.assignee?.id === manifest.graph?.assignedUserId || issue.assignees?.some((assignee) => assignee.id === manifest.graph?.assignedUserId)));
    const graphCrossings = manifest.resources.graphLinks.some((edge) => edge.projectId !== (edge.targetProjectId ?? edge.projectId));
    const incorrectCount = projects.length !== target?.projects || serverProjects.length !== target?.projects ||
      manifest.resources.issues.length !== target?.issues || serverIssues.length !== target?.issues ||
      mergeRequests.length !== target?.mergeRequests || serverMergeRequests.length !== target?.mergeRequests ||
      assignedGraphIssues.length !== target?.graphNodes || graphIssues.length !== target?.graphNodes ||
      manifest.resources.graphLinks.length !== target?.graphNodes - 1 || graphIssues.some((issue) => !projectIds.has(issue.projectId));
    if (incorrectCount) throw new Error(`Live load fixture counts do not match the manifest targets: ${JSON.stringify({ projects: serverProjects.length, issues: serverIssues.length, mergeRequests: serverMergeRequests.length, graphNodes: assignedGraphIssues.length, graphEdges: manifest.resources.graphLinks.length, target })}.`);
    return {
      environment: client.key, version: manifest.version ?? ENVIRONMENTS[client.key].version,
      group: manifest.group?.fullPath, projectCount: serverProjects.length, issueCount: serverIssues.length,
      assignedGraphIssueCount: assignedGraphIssues.length, graphEdgeCount: manifest.resources.graphLinks.length, mergeRequestCount: serverMergeRequests.length,
      graphCrossesProjects: graphCrossings, verifiedIssueCount: issues.length, projects,
      metrics: summarizeMetrics(client.metrics)
    };
  }
  return {
    environment: client.key, version: manifest.version ?? ENVIRONMENTS[client.key].version,
    group: manifest.group?.fullPath, projects, verifiedIssueCount: issues.length, issueCount: manifest.resources.issues.length,
    mergeRequestCount: manifest.resources.mergeRequests?.length ?? 0, graph: manifest.graph ?? null,
    metrics: summarizeMetrics(client.metrics)
  };
}

async function main() {
  const [command = 'preflight', ...args] = process.argv.slice(2);
  const option = (name, fallback) => { const index = args.indexOf(name); return index >= 0 ? args[index + 1] : fallback; };
  if (['setup-local20', 'cleanup-local20'].includes(command)) {
    const localRunId = option('--run-id', '');
    if (!localRunId) throw new Error(`${command} requires --run-id <id>.`);
    const result = command === 'setup-local20' ? setupLocal20(localRunId) : cleanupLocal20(localRunId);
    process.stdout.write(`${JSON.stringify({ ...result, command }, null, 2)}\n`);
    return;
  }
  const environments = getEnvironmentNames(option('--environment', 'current'));
  if (['setup-acceptance', 'cleanup-acceptance'].includes(command)) {
    if (!args.includes('--run-id')) {
      throw new Error(`${command} requires an explicit --run-id.`);
    }
    assertAcceptanceTarget('current', ENVIRONMENTS.current.url, ENVIRONMENTS.current.version);
  }
  const projectPath = option('--project-path', process.env.GLW_ACCEPTANCE_PROJECT_PATH);
  if (['setup-acceptance', 'cleanup-acceptance'].includes(command) && !projectPath) {
    throw new Error(`${command} requires --project-path <dedicated-project> (or GLW_ACCEPTANCE_PROJECT_PATH).`);
  }
  const runId = option('--run-id', RUN_ID);
  if (!/^[a-z0-9][a-z0-9-]{3,39}$/.test(runId)) throw new Error('Run IDs may contain only 4–40 lowercase letters, digits, and hyphens.');
  const output = [];
  for (const key of environments) {
    const tokenName = ['setup-acceptance', 'cleanup-acceptance'].includes(command) ? 'GLW_ACCEPTANCE_SANDBOX_TOKEN' : ENVIRONMENTS[key].tokenName;
    const token = process.env[tokenName];
    if (!token) throw new Error(`Set ${tokenName} in the test process environment to use ${key}.`);
    const client = new GitLab(key, token);
    if (command !== 'preflight' && command !== 'setup-acceptance') {
      const metadata = await client.request('metadata');
      const expectedVersion = ENVIRONMENTS[key].version;
      if (metadata.version !== expectedVersion || metadata.enterprise !== false) {
        throw new Error(`Expected GitLab CE ${expectedVersion}; received version=${metadata.version ?? 'unknown'}, enterprise=${metadata.enterprise ?? 'unverified'}.`);
      }
    }
    let result;
    if (command === 'preflight') result = await preflight(client);
    else if (command === 'setup-acceptance') result = await setupAcceptance(client, runId, projectPath);
    else if (command === 'cleanup-acceptance') result = await cleanupAcceptance(client, runId, ROOT, projectPath);
    else if (command === 'setup-demo') result = await ensureDemo(client);
    else if (command === 'setup-load') result = await setupLoad(client, runId);
    else if (command === 'cleanup-load') result = await cleanupLoad(client, runId);
    else if (command === 'verify-demo') result = await verify(client, 'demo', runId);
    else if (command === 'verify-load') result = await verify(client, 'load', runId);
    else throw new Error('Use preflight, setup-acceptance, cleanup-acceptance, setup-demo, setup-load, cleanup-load, setup-local20, cleanup-local20, verify-demo, or verify-load.');
    output.push({ ...result, command });
    client.token = '';
  }
  process.stdout.write(`${JSON.stringify(output, null, 2)}\n`);
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) main().catch((error) => {
  const message = error instanceof Error ? error.message : 'Live validation failed.';
  const redacted = [...Object.values(ENVIRONMENTS).map(config => config.tokenName), 'GLW_ACCEPTANCE_SANDBOX_TOKEN']
    .reduce((value, name) => process.env[name] ? value.split(process.env[name]).join('[redacted]') : value, message);
  process.stderr.write(`${redacted}\n`);
  process.exitCode = 1;
}).finally(() => {
  process.env.GLW_CURRENT_TOKEN = '';
  process.env.GLW_ACCEPTANCE_SANDBOX_TOKEN = '';
});
