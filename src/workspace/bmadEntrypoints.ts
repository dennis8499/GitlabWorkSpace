import type { BmadCommandRequest, BmadWorkflowSnapshot } from './bmadProtocol';

/** Generated mirror of WorkflowKit's common/bmad-entrypoints.json; parity is tested. */
export const BMAD_ENTRY_REGISTRY = {
  "schema": "workflowkit-bmad-entrypoints/v1",
  "bmadVersion": "7.2.0",
  "entries": [
    {
      "id": "goal",
      "label": "/goal",
      "title": "描述目標，讓 BMAD 選流程",
      "description": "分類任務、核對目前階段並協調下一步。",
      "skills": [
        "bmad"
      ]
    },
    {
      "id": "plan",
      "label": "/plan",
      "title": "規劃需求與工作項目",
      "description": "從構想、研究和需求推進到設計、架構與可執行的 ticket。",
      "skills": [
        "bmad-brainstorming",
        "bmad-forge-idea",
        "bmad-deep-recon",
        "bmad-agent-analyst",
        "bmad-agent-pm",
        "bmad-agent-ux-designer",
        "bmad-agent-architect",
        "bmad-agent-po",
        "bmad-advanced-elicitation"
      ]
    },
    {
      "id": "build",
      "label": "/build",
      "title": "實作與修改",
      "description": "完成明確變更、Bug 或已選 ticket，執行測試並展示成果。",
      "skills": [
        "bmad-build",
        "bmad-build-auto"
      ]
    },
    {
      "id": "verify",
      "label": "/verify",
      "title": "檢查、測試與驗收",
      "description": "審查程式或文件、建立測試、導覽變更與回顧。",
      "skills": [
        "bmad-review",
        "bmad-code-review",
        "bmad-qa-generate-e2e-tests",
        "bmad-walkthrough",
        "bmad-retrospective"
      ]
    },
    {
      "id": "project",
      "label": "/project",
      "title": "專案規則與進度",
      "description": "維護代理指引、自訂設定、討論及查看進度。",
      "skills": [
        "bmad-project-context",
        "bmad-customize",
        "bmad-party-mode",
        "bmad",
        "bmad-agent-po"
      ]
    }
  ],
  "operations": [
    {
      "id": "change",
      "title": "開始明確變更",
      "entry": "build",
      "action": "start"
    },
    {
      "id": "continue",
      "title": "繼續既有工作",
      "entry": "project",
      "action": "resume"
    },
    {
      "id": "progress",
      "title": "查看進度與下一步",
      "entry": "project",
      "action": "status"
    }
  ]
} as const;
export const BMAD_ENTRIES = BMAD_ENTRY_REGISTRY.entries;
export const BMAD_QUICK_OPERATIONS = BMAD_ENTRY_REGISTRY.operations;
export type BmadEntryId = typeof BMAD_ENTRIES[number]['id'];
export type BmadQuickOperation = typeof BMAD_QUICK_OPERATIONS[number]['id'];

export function bmadEntry(id: string) { return BMAD_ENTRIES.find(entry => entry.id === id); }

type AutoBuildState = BmadWorkflowSnapshot['autoBuild'];

export interface BmadEntrypointBindings {
  bmadAutoBuildIssue(state: AutoBuildState): string | undefined;
  bmadEntrySkills(installed: string[], candidates: readonly string[]): string[];
  bmadRequestSkill(installed: string[], entry: ReturnType<typeof bmadEntry>, request: BmadCommandRequest, autoBuild: AutoBuildState): string;
}

export function bmadEntrypointPolicy(bindings: BmadEntrypointBindings) {
  const bmadAutoBuildIssue = (snapshot: BmadWorkflowSnapshot, chatDraft = false) => chatDraft
    ? (snapshot.codex.skills.includes('bmad-build-auto') ? undefined : '此專案尚未安裝 Build Auto。')
    : bindings.bmadAutoBuildIssue(snapshot.autoBuild);
  return {
    bmadAutoBuildIssue,
    bmadEntrySkills: (snapshot: BmadWorkflowSnapshot, id: BmadEntryId) => bindings.bmadEntrySkills(snapshot.codex.skills, bmadEntry(id)?.skills ?? []),
    bmadRequestSkill: (snapshot: BmadWorkflowSnapshot, request: BmadCommandRequest, chatDraft = false) => {
      const entry = bmadEntry(request.entry ?? '');
      if (chatDraft && request.command === 'entry' && request.nativeSkill === 'bmad-build-auto') {
        const issue = bmadAutoBuildIssue(snapshot, true);
        if (entry?.id !== 'build' || issue) throw new Error(issue ?? 'Build Auto 只適用於 Build 入口。');
        // Validate the router here. Git and agent capabilities are checked in the receiving chat.
        return bindings.bmadRequestSkill(snapshot.codex.skills, entry, { ...request, nativeSkill: undefined }, snapshot.autoBuild);
      }
      return bindings.bmadRequestSkill(snapshot.codex.skills, entry, request, snapshot.autoBuild);
    }
  };
}
