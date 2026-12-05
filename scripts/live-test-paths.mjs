import { lstatSync, mkdirSync, mkdtempSync, realpathSync } from 'node:fs';
import path from 'node:path';

export const evidenceRuns = path.join('.gitlab-workspace-validation', 'runs');

export function reserveEvidenceDirectory(repository, requested, prefix) {
  const root = realpathSync(repository);
  const runs = path.join(root, evidenceRuns);
  const target = requested && path.resolve(requested);
  const relative = target && path.relative(runs, target);
  if (target && (!relative || relative.split(path.sep)[0] === '..' || path.isAbsolute(relative))) {
    throw new Error('Choose a new evidence directory under .gitlab-workspace-validation/runs. Historical docs/work paths are archived.');
  }

  // Create only within ordinary directories so an existing junction cannot redirect evidence.
  const parent = relative ? path.dirname(relative) : '.';
  let directory = root;
  for (const component of [...evidenceRuns.split(path.sep), ...parent.split(path.sep).filter(part => part !== '.')]) {
    directory = path.join(directory, component);
    try { mkdirSync(directory); }
    catch (error) { if (error.code !== 'EEXIST') throw error; }
    if (!lstatSync(directory).isDirectory() || !sameFilesystemPath(realpathSync(directory), directory)) {
      throw new Error('Evidence directories must stay within the validation root.');
    }
  }
  if (!relative) return mkdtempSync(path.join(runs, prefix + '-'));
  try { mkdirSync(target); }
  catch (error) {
    if (error.code !== 'EEXIST') throw error;
    throw new Error('The evidence directory already exists. Choose a new run directory.', { cause: error });
  }
  return target;
}

export function sameFilesystemPath(left, right, platform = process.platform) {
  const pathApi = platform === 'win32' ? path.win32 : path.posix;
  const normalizedLeft = pathApi.resolve(left);
  const normalizedRight = pathApi.resolve(right);
  return platform === 'win32'
    ? normalizedLeft.toLocaleLowerCase('en-US') === normalizedRight.toLocaleLowerCase('en-US')
    : normalizedLeft === normalizedRight;
}

/** Portable mode overrides the CLI path; every cold run needs its own portable root. */
export function createLiveTestProfile(testRoot, profileId, portable) {
  if (!/^[a-z0-9-]+$/i.test(profileId)) throw new Error("Invalid isolated profile ID.");
  const profileRoot = path.resolve(testRoot, "live-" + profileId);
  const portableRoot = path.join(profileRoot, "portable");
  const userData = portable ? path.join(portableRoot, "user-data") : profileRoot;
  const extensions = portable ? path.join(portableRoot, "extensions") : path.resolve(testRoot, "extensions-" + profileId);
  return { userData, extensions, environment: portable ? { VSCODE_PORTABLE: portableRoot } : {},
    cleanupPaths: portable ? [profileRoot] : [profileRoot, extensions] };
}
