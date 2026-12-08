import { hostWorkspaceCore } from '../wasm/host';
import { bmadEntrypointPolicy } from './bmadEntrypoints';

const policy = bmadEntrypointPolicy({
  bmadAutoBuildIssue: state => hostWorkspaceCore().bmadAutoBuildIssue(state),
  bmadEntrySkills: (skills, candidates) => hostWorkspaceCore().bmadEntrySkills(skills, candidates),
  bmadRequestSkill: (skills, entry, request, autoBuild) => hostWorkspaceCore().bmadRequestSkill(skills, entry, request, autoBuild)
});

export const { bmadAutoBuildIssue, bmadRequestSkill } = policy;
