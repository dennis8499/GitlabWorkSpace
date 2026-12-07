/** Versioned guidance; installation is managed by WorkflowKit. */
export const BMAD_GUIDANCE_VERSION = '7.2.0';
export const BMAD_CODEX_COMMAND = 'codex';

const source = 'https://docs.bmad-method.org';
export const BMAD_DOCUMENTATION_LINKS = [
  { id: 'planning', title: '規劃工作', url: `${source}/plan/plan-the-work/` },
  { id: 'existing', title: '在既有程式庫開始', url: `${source}/existing-codebases/start-in-an-existing-codebase/` },
  { id: 'skills', title: 'Skills 與代理參考', url: `${source}/reference/skills-and-agents/` },
  { id: 'build', title: '使用 Build 完成變更', url: `${source}/build/build-a-change/` },
  { id: 'release', title: '7.2.0 Release', url: 'https://github.com/bmad-code-org/BMAD-METHOD/releases/tag/v7.2.0' },
  { id: 'latest', title: '查看最新 Release', url: 'https://github.com/bmad-code-org/BMAD-METHOD/releases/latest' },
  { id: 'uv', title: '安裝 uv', url: 'https://docs.astral.sh/uv/getting-started/installation/' }
] as const;

export interface BmadCapabilityGuide {
  title: string; purpose: string; input: string; output: string; nextStep: string;
}

export const BMAD_CAPABILITY_GUIDES: Record<string, BmadCapabilityGuide> = {
  bmad: { title: '取得下一步建議', purpose: '依目前計畫、專案產物與需求選擇能力。', input: '目前的目標或想釐清的流程。', output: '已安裝的能力、目前位置與下一步。', nextStep: '帶著相關文件開始建議的能力。' },
  'bmad-agent-analyst': { title: '探索與驗證產品構想', purpose: '從研究與使用情境判斷構想是否值得投入。', input: '產品構想、問題、使用者和可核對的資料。', output: '產品簡報、PRFAQ、商業分析或研究結果。', nextStep: '構想確定後用 $bmad-agent-pm 展開需求。' },
  'bmad-agent-pm': { title: '建立或檢查 PRD', purpose: '釐清產品目標、能力、需求與成效。', input: '產品構想、使用者、來源證據或既有 PRD。', output: '適合目前規模的 PRD，或既有文件的檢查結果。', nextStep: '用 $bmad-agent-po 整理 Ticket；介面與架構由對應的設計代理協助。' },
  'bmad-agent-ux-designer': { title: '設計使用者體驗', purpose: '梳理使用者流程、畫面、互動及各種狀態。', input: '需求、使用情境、畫面或參考設計。', output: '設計規範、體驗流程與適合階段的 UX 文件。', nextStep: '將 UX 決策提供給架構、Ticket 規劃與實作。' },
  'bmad-agent-architect': { title: '決定架構', purpose: '把需求和既有程式的限制整理為可驗證的技術設計。', input: '需求、UX 契約、現有程式與目標範圍。', output: '架構骨幹、Epic 技術設計或 ADR。', nextStep: '讓 $bmad-agent-po 將相關設計連結到要實作的 Ticket。' },
  'bmad-agent-po': { title: '規劃與追蹤 Ticket', purpose: '整理工作規格、拆分 Ticket、查閱進度或評估計畫變動。', input: '需求、來源文件、設計、現有 Ticket 或須處理的變更。', output: '計畫與 Ticket 規格、驗證條件、依賴關係及就緒狀態。', nextStep: '將可執行的 Ticket 交給 $bmad-build。' },
  'bmad-agent-dev': { title: '實作與驗證 Ticket', purpose: '依就緒程度選擇實作、審查或測試。', input: '一張 Ticket、現有 Plan 或明確變更。', output: '實作、測試、審查結果及本機工作記錄。', nextStep: '核對成果後決定是否接受這張 Ticket。' },
  'bmad-facilitate': { title: '引導撰寫文件', purpose: '依範本協作建立、更新或驗證文件。', input: '目標文件、要採用的範本和可核對的來源。', output: '文件、配套產物與範本提供的預覽。', nextStep: '將確認的文件連結到相關 Ticket 或下一階段。' },
  'bmad-build': { title: '實作變更', purpose: '釐清、規劃、實作與驗證一項變更。', input: '明確需求、Ticket 識別或既有 Plan。', output: '實作、測試、檢視結果與原生 Plan。', nextStep: '核對 Plan 與驗證結果，必要時使用 $bmad-code-review。' },
  'bmad-build-auto': { title: '自動完成一次迭代', purpose: '執行一張明確 Ticket 的實作、審查、驗證與本機 Commit。', input: '明確變更或 Ticket，以及乾淨工作樹、同步子代理與已驗證的沙箱 Git 能力。', output: 'Plan 與原生狀態。built 等待驗收，blocked 保留原因。', nextStep: '核對結果後決定是否接受。built 或 done 再派送會進入 follow-up review。' },
  'bmad-deep-recon': { title: '研究並支援決策', purpose: '蒐集技術、市場、競品或領域的可核對證據。', input: '研究問題、範圍與現有資料。', output: '有來源的研究成果。', nextStep: '將研究成果交給相關代理，作為規劃或實作依據。' },
  'bmad-code-review': { title: '審查程式變更', purpose: '獨立檢查程式變更與其驗收條件。', input: 'Ticket、Plan、分支、Commit 或 Diff。', output: '審查發現與後續處理建議。', nextStep: '確認修正與驗證結果，決定是否交付。' },
  'bmad-review': { title: '檢查文件與成果', purpose: '依內容檢查規格、PRD、架構、文字或程式變更。', input: '目標文件或變更。', output: '檢視發現與報告。', nextStep: '在原本的流程處理發現並核對結果。' },
  'bmad-qa-generate-e2e-tests': { title: '補上自動化測試', purpose: '為已實作的功能建立 API 或端到端測試。', input: '功能、測試環境與驗收重點。', output: '可執行的自動化測試。', nextStep: '執行測試並核對結果。' },
  'bmad-project-context': { title: '建立專案代理指引', purpose: '記錄已驗證的專案指令、規範與慣例。', input: '目前程式庫與要保留的規則。', output: 'AGENTS.md 的專案指引。', nextStep: '用 $bmad 選擇下一步，或把明確需求交給 $bmad-build。' },
  'bmad-brainstorming': { title: '發想與腦力激盪', purpose: '探索可行方向。', input: '主題、問題與限制。', output: '發想記錄與候選方向。', nextStep: '讓分析師驗證構想，或由 PO 整理成 Ticket。' },
  'bmad-forge-idea': { title: '淬鍊構想', purpose: '追問不同觀點，評估構想。', input: '希望檢驗的想法。', output: '構想摘要與後續方向。', nextStep: '決定採取行動後，用 $bmad-agent-po 規劃，或直接實作明確變更。' },
  'bmad-walkthrough': { title: '閱讀變更導覽', purpose: '從目的與背景理解實作細節。', input: 'Commit、分支、PR 或檔案。', output: '變更導覽與說明。', nextStep: '核對變更是否符合原意，記下需修正的項目。' },
  'bmad-retrospective': { title: '回顧與改善', purpose: '核對 Epic 的交付成果及證據。', input: 'Epic、Ticket、Plan、程式變更與驗證結果。', output: '回顧文件、改善事項與驗收結論。', nextStep: '將改善建議交給 PO，核對 Epic 是否能結案。' },
  'bmad-party-mode': { title: '多代理討論', purpose: '從不同角色的觀點共同評估問題。', input: '想討論的問題與背景。', output: '多觀點討論與結論。', nextStep: '將決策提供給目前的規劃或實作流程。' },
  'bmad-advanced-elicitation': { title: '深入釐清與推敲', purpose: '套用實際的推理方法檢查草稿或計畫。', input: '目前草稿、段落或計畫。', output: '可供確認的改善方案。', nextStep: '採用改善後，接續原本的工作。' },
  'bmad-customize': { title: '自訂 BMAD', purpose: '調整代理、流程、範本與規則。', input: '想調整的行為與適用範圍。', output: '_bmad/custom/ 下的團隊或個人設定。', nextStep: '在新的 Codex 對話試用設定。' }
};

export interface BmadTaskGuide {
  id: string; title: string; description: string; note: string;
  steps: Array<{ skill: string; action?: string }>;
}

export const BMAD_TASK_GUIDES: BmadTaskGuide[] = [
  { id: 'change', title: '修 Bug 或完成明確變更', description: '已有具體目標，想在程式庫完成一項功能或修正。',
    note: '直接向 Build 說明需求，或提供一張已就緒的 Ticket。', steps: [{ skill: 'bmad-build' }] },
  { id: 'product', title: '規劃新產品或大型功能', description: '需求跨多個功能，需一致的設計與可交付的工作拆分。',
    note: '先釐清產品目標與需求，再整理計畫和 Epic。依範圍加入 UX 與架構，將設計連結到 Ticket。',
    steps: [{ skill: 'bmad-agent-pm' }, { skill: 'bmad-agent-ux-designer' }, { skill: 'bmad-agent-architect' }, { skill: 'bmad-agent-po' }, { skill: 'bmad-build' }] },
  { id: 'spec', title: '把現有資料整理成規格', description: '已有筆記、討論、PRD 或參考資料，需要可交接的工作規格。',
    note: '將來源交給 PO，確認該工作需要一張 Ticket、Epic 或跨功能的計畫。', steps: [{ skill: 'bmad-agent-po' }, { skill: 'bmad-build' }] },
  { id: 'ux', title: '設計介面與使用者體驗', description: '畫面、互動或使用者流程是本次需求的重點。',
    note: '提供需求與使用情境，將確認的體驗決策交給架構與實作。', steps: [{ skill: 'bmad-agent-ux-designer' }] },
  { id: 'research', title: '先研究再做決定', description: '需要比較技術、理解市場、領域、競品或使用者。',
    note: '說明要回答的問題與研究範圍，保留來源作為後續決策依據。', steps: [{ skill: 'bmad-deep-recon' }] },
  { id: 'review', title: '檢查程式或文件', description: '交付前檢查程式變更、規格、架構或其他成果。',
    note: '程式變更選 Code Review，文件與其他成果選 Review。', steps: [{ skill: 'bmad-code-review' }, { skill: 'bmad-review' }] },
  { id: 'tests', title: '補上 API 與端到端測試', description: '功能已經實作，需要建立可執行的自動化驗證。',
    note: '提供現有功能、測試環境與驗收重點。', steps: [{ skill: 'bmad-qa-generate-e2e-tests' }] },
  { id: 'continue', title: '續作或調整進行中的工作', description: '接續既有 Ticket、查閱進度，或處理計畫變更。',
    note: '向 PO 查閱 Ticket 樹及阻擋原因。續作時提供準確的 Ticket 識別或 Plan 路徑。',
    steps: [{ skill: 'bmad-agent-po' }, { skill: 'bmad-build' }] }
];
