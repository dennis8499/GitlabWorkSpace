import type { GroupWorkspaceMatch } from './workspaceEnvironmentProtocol';
import { skillGuideFeatureIds, type InstalledWorkflowKitState, type SkillsContext } from './workspaceProtocol';
import { workflowKitCapabilityAvailable, workflowKitInterfaceCompatible, workflowKitInstallationVerified } from './workflowKitCompatibility';

const workbenchFeatures = new Set([
  ...skillGuideFeatureIds, 'codebase-wiki', 'merge-reviewer', 'release-reviewer', 'security-reviewer', 'bmad-entrypoints', 'bmad-workflow'
]);

export function resolveSkillsContext(input: {
  match: GroupWorkspaceMatch;
  installed: InstalledWorkflowKitState;
  revision: string;
  preferGroup?: boolean;
  selectedRoot?: string;
}): SkillsContext {
  const { match, installed } = input;
  const mode = match.status === 'matched' && match.root ? match.profile ?? 'group' : 'unavailable';
  const root = match.root;
  const repositories = mode === 'repository' ? match.repositories.filter(repo => repo.path === root) : match.repositories;
  const compatible = workflowKitInterfaceCompatible(installed) && installed.profile === mode;
  const verified = workflowKitInstallationVerified(installed);
  const availableFeatures = root && compatible && verified
    ? [...new Set(installed.capabilities ?? [])].filter(capability => workflowKitCapabilityAvailable(installed, capability, mode) &&
      workbenchFeatures.has(capability)) : [];
  const reason = mode === 'unavailable' ? match.reason ?? '請選擇目前 VS Code 專案資料夾。'
    : installed.profile && installed.profile !== mode ? '安裝的 Skills 流程與目前專案不同，請安裝對應流程。'
    : installed.version && !compatible ? '目前工作流程包的整合介面尚未受此工作台支援，部分功能暫不可用。'
    : ['installed', 'update-available'].includes(installed.status) && installed.integrity && installed.integrity !== 'verified'
      ? '工作流程包完整性尚未確認，請重新檢查安裝。'
    : !verified ? installed.message ?? '請先安裝或更新目前專案的工作流程包。' : undefined;
  return { mode, root, revision: input.revision, groupMatch: match, repositories,
    installed, availableFeatures, reason };
}
