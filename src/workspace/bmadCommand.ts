import path from 'node:path';
import type { BmadCommandRequest, BmadStoryProgress, BmadWorkflowSnapshot } from './bmadProtocol';
import type { WorkflowKitRunnerBinding } from './reviewSessionProtocol';
import { BMAD_CAPABILITY_GUIDES } from './bmadGuide';
import { bmadAutoBuildIssue, bmadRequestSkill } from './bmadEntrypointPolicy';

/** Constructs text for the clipboard. Commands are never sent to a shell. */
export function buildBmadCommand(snapshot: BmadWorkflowSnapshot, request: BmadCommandRequest,
  runner?: WorkflowKitRunnerBinding, chatDraft = false): string {
  if (!request || typeof request !== 'object' || Array.isArray(request) || request.revision !== snapshot.revision) {
    throw new Error('BMAD 狀態已變更，請重新確認指令。');
  }
  const keys = new Set(['revision', 'command', 'skill', 'stepId', 'artifactId', 'storyId', 'requirement', 'entry', 'operation', 'nativeSkill']);
  if (Object.keys(request).some(key => !keys.has(key)) || Object.values(request).some(value => value !== undefined && (typeof value !== 'string' || value.length > 8000 || value.includes('\0')))) {
    throw new Error('BMAD 指令格式無效。');
  }
  const withRunner = (prompt: string): string => runner
    ? `${prompt}\n\n使用上述 WorkflowKit runner 執行 BMAD 或其他已安裝 Skill 的 Python、Node.js、uv helper；保留原工作目錄與 helper 參數。Runner 格式：python -X utf8 -B ${JSON.stringify(runner.script_path)} -- <原執行檔及參數>。`
    : prompt;
  const context = (): string[] => [
    `工作根目錄：${snapshot.root}`,
    `BMAD 產出目錄：${JSON.stringify(snapshot.outputRoot ?? path.join(snapshot.root!, '_bmad-output'))}`,
    snapshot.activeInitiative ? `目前計畫：${JSON.stringify(snapshot.activeInitiative)}` : '',
    '請使用繁體中文對話及撰寫成果。涉及既有程式庫時，先從 Codebase Wiki 與原始碼確認來源。'
  ];
  const relative = (filename: string): string => {
    if (!snapshot.root || !path.isAbsolute(filename)) throw new Error('工作路徑無效。');
    if (within(snapshot.root, filename)) return path.relative(snapshot.root, filename).split(path.sep).join('/') || '.';
    if (snapshot.persistedArtifactRoots?.some(root => within(root, filename))) return filename;
    throw new Error('工作路徑超出目前專案與已驗證成果。');
  };
  const ticket = (story: BmadStoryProgress, inspection = false): string => {
    const verifiedRef = story.mode === 'ticket' && story.ticketRef && !/[\r\n\0]/.test(story.ticketRef) && story.association === 'confirmed'
      ? story.ticketRef : undefined;
    if (!verifiedRef && !inspection) throw new Error('找不到正式 Ticket 識別，請使用 $bmad-agent-po 核對。');
    return [verifiedRef ? `ticket ${JSON.stringify(verifiedRef)}` : '請核對下列來源。等原生識別明確後再接續。',
      story.ticketScope ? `Ticket 範圍：${JSON.stringify(relative(story.ticketScope))}；用此範圍與 Ticket 識別解析，不使用其他計畫。` : '',
      story.planPath ? `Plan：${JSON.stringify(relative(story.planPath))}` : '',
      story.inventoryPath ? `Ticket 清單：${JSON.stringify(relative(story.inventoryPath))}` : '',
      `工作紀錄：${JSON.stringify(relative(story.path))}`].filter(Boolean).join('\n');
  };
  if (request.command === 'entry') {
    if (request.skill || request.stepId || !snapshot.root || !path.isAbsolute(snapshot.root) || snapshot.installation.state !== 'ready' ||
        snapshot.compatibility === 'unsupported' || snapshot.observation.state === 'error' || request.operation && !['start', 'resume', 'status'].includes(request.operation)) {
      throw new Error('BMAD 入口或專案狀態尚未準備完成，請重新偵測。');
    }
    const router = bmadRequestSkill(snapshot, request, chatDraft);
    if ((!request.operation || request.operation === 'start') && !request.requirement?.trim()) throw new Error('請填寫本次需求。');
    if (request.artifactId && request.storyId) throw new Error('請一次選擇一份工作紀錄。');
    const artifact = request.artifactId ? snapshot.steps.flatMap(step => step.artifacts).find(item => item.id === request.artifactId) : undefined;
    const story = request.storyId ? snapshot.stories.find(item => item.id === request.storyId) : undefined;
    if (request.artifactId && !artifact || request.storyId && !story) throw new Error('工作紀錄已不存在，請重新偵測。');
    const operation = request.operation ?? 'start';
    const autoArtifact = artifact && snapshot.steps.some(step => snapshot.nodes.find(node => node.id === step.id)?.skill === 'bmad-build-auto' && step.artifacts.some(item => item.id === artifact.id));
    if (operation !== 'status' && story && (story.status === 'conflict' || story.association === 'unconfirmed' || story.association === 'ambiguous')) {
      throw new Error('Ticket 對應尚未確認，請先核對原工作紀錄。');
    }
    const nativeStatus = artifact?.nativeStatus ?? story?.nativeStatus ?? story?.status;
    if (operation !== 'status' && (request.entry === 'build' || isBuildSkill(request.nativeSkill))) requireBuildOpen(nativeStatus);
    return withRunner([`$${router}`, ...context(),
      `入口：${request.entry}；操作：${operation}`,
      request.nativeSkill ? `本次明確選擇能力：$${request.nativeSkill}。只載入此能力與目前階段必要參考。` : '依本次需求只選目前需要的一項原生能力，不預先載入全部候選。',
      story ? ticket(story, operation === 'status') : artifact ? `已核對工作紀錄：${JSON.stringify(relative(artifact.path))}` : '',
      operation === 'status' ? '只讀取 Ticket、Plan 狀態與建議下一步；使用 tickets.py status 或已核對的工作紀錄。' :
        operation === 'resume' && !artifact && !story ? '先依已保存紀錄讓使用者選擇要接續的工作，保留其原生能力與精確識別。' : '',
      autoArtifact && artifact.nativeStatus === 'blocked' ? '此 Build Auto 記錄已 blocked；先核對阻擋原因，未解決前不重派或改用其他實作流程重跑。' :
        (autoArtifact || request.nativeSkill === 'bmad-build-auto') ? autoFollowUp(nativeStatus) : '',
      request.requirement?.trim() ?? '',
      '專案規則修改先產生差異，確認後才套回原 Group／Repo；Push、開 Issue、發布 Wiki／報告與建立 MR 由 Host 取得本次成果確認後執行。'].filter(Boolean).join('\n\n'));
  }
  if (request.entry || request.operation || request.nativeSkill) throw new Error('此指令不接受入口參數。');
  if (request.command === 'task') {
    if (request.skill || request.stepId || request.artifactId || request.storyId || !request.requirement?.trim()) throw new Error('請填寫本次需求。');
    if (!snapshot.root || !path.isAbsolute(snapshot.root) || snapshot.installation.state !== 'ready' ||
        snapshot.compatibility === 'unsupported' || snapshot.observation.state === 'error' || !snapshot.codex.skills.includes('bmad')) {
      throw new Error('BMAD 或 $bmad 尚未準備完成，請重新偵測。');
    }
    return withRunner([`$${bmadRequestSkill(snapshot, request)}`, ...context(),
      '請依以下需求與目前專案狀態，自行判斷適合的 BMAD 能力與流程，並在此工作根目錄處理：', request.requirement.trim()].join('\n\n'));
  }
  if (request.command === 'codex') {
    if (request.skill || request.stepId || request.artifactId || request.storyId || request.requirement) throw new Error('此指令不接受工作參數。');
    return 'codex';
  }
  if (request.requirement !== undefined) throw new Error('此指令不接受需求文字。');
  if (request.command !== 'skill') throw new Error('不支援此 BMAD 指令。');
  const autoBuildIssue = bmadAutoBuildIssue(snapshot, chatDraft);
  if (request.skill === 'bmad-build-auto' && autoBuildIssue) throw new Error(autoBuildIssue);
  const node = request.stepId ? snapshot.nodes.find(item => item.id === request.stepId)
    : snapshot.nodes.find(item => item.skill === request.skill);
  if (!node && !request.stepId && request.skill && Object.hasOwn(BMAD_CAPABILITY_GUIDES, request.skill) && !request.artifactId && !request.storyId) {
    return withRunner(`$${request.skill}`);
  }
  if (!node || request.skill && request.skill !== node.skill || !/^bmad(?:-[a-z0-9-]+)?$/.test(node.skill) ||
    node.action && !/^[a-zA-Z0-9_-]+$/.test(node.action)) throw new Error('找不到此 BMAD 能力，請重新選擇。');
  if (node.skill === 'bmad-build-auto' && autoBuildIssue) throw new Error(autoBuildIssue);
  if (request.artifactId && request.storyId) throw new Error('請一次選擇一份工作紀錄。');
  let command = `$${node.skill}${node.action ? ` ${node.action}` : ''}`;
  if (request.artifactId || request.storyId) {
    if (snapshot.observation.state === 'error' || snapshot.compatibility === 'unsupported') throw new Error('請先重新偵測目前的工作紀錄。');
    const inspection = bmadStatusRequest(snapshot, request);
    if (request.artifactId) {
      const artifact = (inspection ? snapshot.steps : snapshot.steps.filter(step => step.id === node.id))
        .flatMap(step => step.artifacts).find(item => item.id === request.artifactId);
      if (!artifact) throw new Error('工作紀錄已不存在或不屬於此能力。');
      if (isBuildSkill(node.skill)) requireBuildOpen(artifact.nativeStatus);
      command += ` ${JSON.stringify(relative(artifact.path))}`;
      if (node.skill === 'bmad-build-auto') command += autoFollowUp(artifact.nativeStatus);
    } else {
      const story = snapshot.stories.find(item => item.id === request.storyId);
      if (!story || !['bmad-build', 'bmad-build-auto', 'bmad-code-review', 'bmad', 'bmad-agent-po'].includes(node.skill)) throw new Error('Ticket 已不存在或不適用此能力。');
      if (!['bmad', 'bmad-agent-po'].includes(node.skill) && (story.status === 'conflict' || story.association === 'unconfirmed' || story.association === 'ambiguous')) {
        throw new Error('Ticket 對應尚未確認，請先使用 $bmad-agent-po 核對。');
      }
      const nativeStatus = story.nativeStatus ?? story.status;
      if (isBuildSkill(node.skill)) requireBuildOpen(nativeStatus);
      command += ` ${ticket(story, inspection)}`;
      if (node.skill === 'bmad-build-auto') command += autoFollowUp(nativeStatus);
    }
    if (inspection) command += '\n請唯讀核對這份工作紀錄與受阻原因。';
  }
  return withRunner(command);
}

export function bmadStatusRequest(snapshot: BmadWorkflowSnapshot, request: BmadCommandRequest): boolean {
  if (request.operation === 'status') return true;
  if (request.command !== 'skill') return false;
  const skill = request.skill ?? snapshot.nodes.find(node => node.id === request.stepId)?.skill;
  if (skill !== 'bmad' && skill !== 'bmad-agent-po') return false;
  if (request.storyId) {
    const ticket = snapshot.stories.find(story => story.id === request.storyId);
    return !!ticket && (ticket.association !== 'confirmed' || !ticket.ticketRef ||
      ['blocked', 'conflict', 'error', 'needs-confirmation'].includes(ticket.status));
  }
  return !!request.artifactId && snapshot.steps.some(step =>
    step.artifacts.some(artifact => artifact.id === request.artifactId && artifact.nativeStatus === 'blocked'));
}

const isBuildSkill = (skill?: string): boolean => skill === 'bmad-build' || skill === 'bmad-build-auto';

function requireBuildOpen(status?: string): void {
  if (status === 'blocked') throw new Error('此工作已受阻，請先使用 $bmad-agent-po 或智慧入口核對原因。');
  if (status === 'dropped') throw new Error('此 Ticket 已取消，請先使用 $bmad-agent-po 核對。');
}

function autoFollowUp(status?: string): string {
  return status === 'built' || status === 'done' ? `\n此 Plan 已 ${status}，再次派送只執行原生 follow-up review。` : '';
}

function within(root: string, target: string): boolean {
  if (!path.isAbsolute(root) || !path.isAbsolute(target)) return false;
  const relative = path.relative(root, target);
  return !path.isAbsolute(relative) && relative !== '..' && !relative.startsWith(`..${path.sep}`);
}
