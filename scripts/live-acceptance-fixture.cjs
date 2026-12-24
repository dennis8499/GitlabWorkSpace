const { lstatSync, readFileSync, realpathSync, renameSync, unlinkSync, writeFileSync } = require('node:fs');
const { createHash, randomUUID } = require('node:crypto');
const { tmpdir } = require('node:os');
const path = require('node:path');

const { gitlab } = require('../release-target.json');
const acceptanceTarget = Object.freeze({ environment: 'current', version: gitlab.version, url: gitlab.url });
const acceptanceSchema = 'GitLabWorkspaceAcceptanceFixture/v2';
const ownershipFile = '.gitlab-workspace-acceptance-owner';
const acceptanceChecks = Object.freeze(['account-and-group', 'http-clone-and-sync', 'issue-lifecycle', 'issue-discussion-and-time', 'merge-request']);
const gitLabId = value => Number.isSafeInteger(value) && value > 0;
const commitSha = value => typeof value === 'string' && /^[0-9a-f]{40}$/.test(value);

function acceptancePaths(repository, runId) {
  if (typeof runId !== 'string' || !/^[a-z0-9][a-z0-9-]{3,39}$/.test(runId)) throw new Error('Invalid acceptance run ID.');
  const root = realpathSync(repository);
  const validationRoot = path.join(root, '.gitlab-workspace-validation');
  const runDirectory = path.join(validationRoot, 'runs', runId);
  const slug = `acceptance-${runId}`;
  const repositoryKey = createHash('sha256').update(process.platform === 'win32' ? root.toLowerCase() : root).digest('hex').slice(0, 16);
  return {
    root, runDirectory, slug,
    manifest: path.join(runDirectory, 'current-acceptance.json'),
    checkout: path.join(realpathSync(tmpdir()), 'gitlab-workspace-acceptance', repositoryKey, slug)
  };
}

function assertAcceptanceTarget(environment, url, version) {
  if (environment !== acceptanceTarget.environment || url !== acceptanceTarget.url || version !== acceptanceTarget.version) {
    throw new Error(`Live acceptance requires the isolated CE ${acceptanceTarget.version} instance at ${acceptanceTarget.url}.`);
  }
}

function assertAcceptanceRemote(remote, projectPath) {
  if (remote !== `${acceptanceTarget.url}/${projectPath}.git`) {
    throw new Error('The acceptance Git URL does not match the dedicated project.');
  }
}

function assertFixturePath(actual, expected, directory) {
  if (typeof actual !== 'string' || !path.isAbsolute(actual) || path.relative(expected, actual) !== '') {
    throw new Error('The acceptance fixture path does not belong to this run.');
  }
  const info = lstatSync(actual);
  if ((directory ? !info.isDirectory() : !info.isFile()) || path.relative(expected, realpathSync(actual)) !== '') {
    throw new Error('The acceptance fixture path resolves outside its assigned location.');
  }
}

function assertFixtureOwnership(directory, marker) {
  assertFixturePath(directory, directory, true);
  const owner = path.join(directory, ownershipFile);
  assertFixturePath(owner, owner, false);
  if (readFileSync(owner, 'utf8') !== marker) throw new Error('The acceptance workspace ownership differs from its manifest.');
}

function readAcceptanceManifest(repository, runId, options = {}) {
  const locations = acceptancePaths(repository, runId);
  const file = options.file ?? locations.manifest;
  assertFixturePath(file, locations.manifest, false);
  const value = JSON.parse(readFileSync(file, 'utf8'));
  if (value.schema !== acceptanceSchema || value.runId !== runId ||
      typeof value.checkoutRoot !== 'string' || !path.isAbsolute(value.checkoutRoot) || path.relative(locations.checkout, value.checkoutRoot) !== '' ||
      !['preparing', 'ready', 'cleaned'].includes(value.phase) ||
      typeof value.ownerMarker !== 'string' || !value.ownerMarker.startsWith(`${locations.slug}-`) || !gitLabId(value.userId)) {
    throw new Error('The acceptance manifest does not match this run.');
  }
  assertAcceptanceTarget(value.environment, value.url, value.version);
  const project = value.project;
  if (value.group && (!gitLabId(value.group.id) || typeof value.group.fullPath !== 'string' || !value.group.fullPath)) {
    throw new Error('The acceptance project namespace does not match its manifest.');
  }
  if (project && (!gitLabId(project.id) || typeof project.path !== 'string' || !project.path ||
      !value.group || project.path !== `${value.group.fullPath}/${project.path.split('/').at(-1)}` ||
      options.projectPath !== undefined && project.path !== options.projectPath)) {
    throw new Error('The acceptance project does not match this run.');
  }
  if (project?.acceptanceIssueIid !== undefined && !gitLabId(project.acceptanceIssueIid)) {
    throw new Error('The acceptance Issue identity does not match this run.');
  }
  if (!options.allowIncomplete) {
    if (value.phase !== 'ready' || !value.group || !project || !commitSha(project.baseSha) || !commitSha(project.headSha) ||
        project.baseBranch !== 'main' || project.targetBranch !== 'main' ||
        project.sourceBranch !== `validation/${runId}/review` || !gitLabId(project.mergeRequestIid)) {
      throw new Error('The acceptance fixture is incomplete.');
    }
    assertFixtureOwnership(value.checkoutRoot, value.ownerMarker);
  }
  return value;
}

function recordAcceptanceIssue(repository, runId, issue, options = {}) {
  const locations = acceptancePaths(repository, runId);
  const file = options.file ?? locations.manifest;
  const value = readAcceptanceManifest(repository, runId, { ...options, file });
  const project = value.project;
  if (value.phase !== 'ready' || !project || !gitLabId(issue?.iid) || issue.project_id !== project.id ||
      issue.title !== `Acceptance Issue ${runId}` || issue.author?.id !== value.userId) {
    throw new Error('The Issue does not belong to this acceptance run.');
  }
  if (project.acceptanceIssueIid !== undefined && project.acceptanceIssueIid !== issue.iid) {
    throw new Error('This acceptance run already records a different Issue.');
  }
  if (project.acceptanceIssueIid === issue.iid) return value;

  project.acceptanceIssueIid = issue.iid;
  assertFixturePath(file, locations.manifest, false);
  const temporary = `${file}.${process.pid}.${randomUUID()}.tmp`;
  writeFileSync(temporary, `${JSON.stringify(value, null, 2)}\n`, { encoding: 'utf8', flag: 'wx' });
  try {
    renameSync(temporary, file);
  } catch (error) {
    try { unlinkSync(temporary); } catch { /* Keep the original rename error. */ }
    throw error;
  }
  return value;
}

function assertAcceptanceReport(report) {
  if (report?.status !== 'PASS' || !acceptanceChecks.every(check => report.acceptance?.[check] === 'PASS')) {
    throw new Error('The Extension Host report does not prove all required live acceptance checks.');
  }
}

module.exports = { acceptanceTarget, acceptanceSchema, ownershipFile, acceptancePaths, assertAcceptanceTarget, assertAcceptanceRemote, assertFixturePath,
  assertFixtureOwnership, readAcceptanceManifest, recordAcceptanceIssue, assertAcceptanceReport };
