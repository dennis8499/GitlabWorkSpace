const { lstatSync, readFileSync, realpathSync } = require('node:fs');
const { createHash } = require('node:crypto');
const { tmpdir } = require('node:os');
const path = require('node:path');

const { gitlab } = require('../release-target.json');
const acceptanceTarget = Object.freeze({ environment: 'current', version: gitlab.version, url: gitlab.url });
const acceptanceSchema = 'GitLabWorkspaceAcceptanceFixture/v1';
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
    checkout: path.join(realpathSync(tmpdir()), 'gitlab-workspace-acceptance', repositoryKey, slug),
    group: `grp-sn-maint/gitlab-workspace-live-validation/${slug}`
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
      typeof value.ownerMarker !== 'string' || !value.ownerMarker.startsWith(`${locations.slug}-`) || !gitLabId(value.parentId) || !gitLabId(value.userId)) {
    throw new Error('The acceptance manifest does not match this run.');
  }
  assertAcceptanceTarget(value.environment, value.url, value.version);
  if (value.group && (!gitLabId(value.group.id) || value.group.fullPath !== locations.group)) {
    throw new Error('The acceptance group does not match this run.');
  }
  const project = value.project;
  if (project && (!gitLabId(project.id) || project.path !== `${locations.group}/service`)) {
    throw new Error('The acceptance project does not match this run.');
  }
  if (!options.allowIncomplete) {
    if (value.phase !== 'ready' || !value.group || !project || !commitSha(project.baseSha) || !commitSha(project.headSha) ||
        project.sourceBranch !== `validation/${runId}/review` || !gitLabId(project.mergeRequestIid)) {
      throw new Error('The acceptance fixture is incomplete.');
    }
    assertFixtureOwnership(value.checkoutRoot, value.ownerMarker);
  }
  return value;
}

function assertAcceptanceReport(report) {
  if (report?.status !== 'PASS' || !acceptanceChecks.every(check => report.acceptance?.[check] === 'PASS')) {
    throw new Error('The Extension Host report does not prove all required live acceptance checks.');
  }
}

module.exports = { acceptanceTarget, acceptanceSchema, ownershipFile, acceptancePaths, assertAcceptanceTarget, assertAcceptanceRemote, assertFixturePath,
  assertFixtureOwnership, readAcceptanceManifest, assertAcceptanceReport };
