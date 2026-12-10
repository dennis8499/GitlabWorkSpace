# 在 VS Code 開啟 Codex Chat 草稿

準備受信任的本機 VS Code 工作區及專案所需的 WorkflowKit。自動預填需要 VS Code 原生 Chat 提供可建立編輯器分頁的 Codex 工作階段。VS Code 的 Codex Agent Host 設定與登入方式見 [VS Code 的 Codex 說明](https://code.visualstudio.com/docs/agents/run/agent-harnesses#_codex)。

1. 從 **工作流程 → Skills 或 BMAD** 填寫表單後按 **在 Codex Chat 開啟**，或從 MR 詳情選擇 MergeReviewer 或 ReleaseReviewer。
2. 在新開啟的 Chat 分頁核對代理為 Codex，確認工作目錄和草稿，再自行選擇模型及送出。
3. 如果目前的 Chat 無法預填，選擇 **複製提示詞**，貼到所用的 Codex 對話。

MR 草稿會帶入固定的來源與目標 SHA。依草稿備妥指定 Repo 和提交，再執行 Reviewer。若 MR 更新，請重新開啟草稿。報告保存於 Reviewer 使用的 Repo `review-reports/`。可在工作流程頁查看報告，或從既有紀錄開啟接續與重新同步草稿。

BMAD 預設一般 Build。Build Auto 草稿會要求在接收任務的 Codex 工作階段先確認 Git 與同步子代理能力，再開始實作。

## 手動貼上提示詞

在工作流程頁使用 **複製提示詞** 或 **複製指令**，可貼到相同專案的 Codex 對話。若使用終端，從 **工具與環境 → Codex CLI** 檢查執行檔與登入狀態。可在 VS Code 使用者設定以 `gitlabWorkspace.codex.executablePath` 指定 CLI 路徑。

BMAD 的 **其他方式 → 檢查 CLI Build Auto** 可檢查手動 CLI 工作需要的本機提交能力。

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
