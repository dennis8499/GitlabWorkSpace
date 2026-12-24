# 將 GitLab Workspace 提示詞交給 Codex

Skills、Wiki Ingest、BMAD、MR Reviewer 與審查紀錄都直接提供提示詞複製操作。填妥表單或選取審查紀錄後，複製提示詞，再貼到相同專案根目錄的 Codex 對話。工作台不會自動開啟或填入 Chat 草稿。

MR Reviewer 提示詞會固定目前 MR 的來源與目標 SHA，並帶入所選 Reviewer。準備好提示詞後，依照內容核對本機 Repo 與固定提交；如果 MR 的來源或目標提交已變更，重新複製提示詞。

審查紀錄提供 **複製恢復審查指令** 與 **複製重新同步指令**。恢復會沿用固定證據；重新同步會建立新審查。BMAD 預設一般 Build，Build Auto 需要本機能力檢查通過。

如需使用終端，從 **工具與環境 → Codex CLI** 檢查執行檔與登入狀態。可在 VS Code 使用者設定以 `gitlabWorkspace.codex.executablePath` 指定 CLI 路徑。BMAD 的 **其他方式 → 檢查 CLI Build Auto** 可檢查本機提交能力。

## 安全審查

安裝含 SecurityReviewer 的 WorkflowKit 後，在 Skills 選取 SecurityReviewer。只選 Repo 會審查當下已提交的 HEAD，也可同時填基礎與比較分支，或只提供一筆提交 SHA。可選填 Repo 內相對路徑、既有 Markdown 或 SARIF 告警、深入複核、僅本機及歷史報告。僅本機模式不查詢網路，模型服務仍須可用。

在 MR 選擇「複製 SecurityReviewer 提示詞」可鎖定來源及目標 SHA。Git 物件須存在於本機。歷史面板可接續原請求、取消、以新請求重新審查或開啟已驗證的報告。安全審查只發布一份繁中 Markdown，列出風險等級、證據與缺口，不會自動修改程式或 GitLab 狀態。

## 復原本機工作流程鎖

安裝或更新 WorkflowKit、啟動 Codex 時若遇到工作流程鎖錯誤，先開啟 GitLab Workspace Log，查看 `leaseKind`、`coordinationCode` 和 `leasePath`。Windows 會在能確認原擁有者及其程序樹都已結束時，自動復原新版鎖。`queue-timeout` 表示等候釋放逾時，可等目前工作結束後重試。`process-tree-unconfirmed`、`owner-unconfirmed` 或持續出現的 `metadata-missing`，可使用擴充功能隨附的 `resources/repair-workflow-lease.ps1` 檢查單一鎖。

在獨立 PowerShell 中執行下列命令。`$rootPath` 填入 Log 的 `runtimePath` 或對應的本機根目錄，`$leasePath` 填入該筆 `leasePath`。Codex 工作區、Git 和 API 控制鎖使用 `RuntimeRoot`。WorkflowKit 附件及快取、Codex 管理 Repo 和 BMAD 使用 `StorageRoot`。將 `$scriptPath` 設為擴充功能目錄內腳本的完整路徑，並選擇 `$rootPath` 外一個尚未存在的本機 JSON 路徑作為 `$snapshotPath`。

```powershell
$repair = @('-RuntimeRoot', $rootPath, '-LeasePath', $leasePath, '-SnapshotPath', $snapshotPath)
# WorkflowKit 鎖請將 -RuntimeRoot 改為 -StorageRoot。
powershell.exe -NoProfile -ExecutionPolicy Bypass -File $scriptPath @repair
```

看到 `Captured` 後儲存工作，從 Windows 選單執行**重新啟動**。重啟後，先確認使用這把鎖的 VS Code、Codex、MergeReviewer、ReleaseReviewer 和相關客戶端都已關閉，再開啟獨立 PowerShell 並以相同參數套用。

```powershell
powershell.exe -NoProfile -ExecutionPolicy Bypass -File $scriptPath @repair -Apply -ClientsStopped
```

看到 `Retired` 或 `Missing` 後，重新開啟 VS Code，先核對先前安裝或工作的結果，再手動重試。`RetiredPath` 指向完整保留的舊鎖目錄。若工具指出擁有者仍在執行、目錄已變更、無法取得開機證據或含未知內容，請保留現況及該筆 Log 供診斷。
