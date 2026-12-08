import { hostWorkspaceCore } from '../wasm/host';
import { skillGuideCommands } from '../webview/skillsGuideData';

export const { resolveReviewerRepository, buildSkillGuidePrompt } = skillGuideCommands((input, repositories) =>
  hostWorkspaceCore().reviewerRepositoryIndex(input, repositories));
