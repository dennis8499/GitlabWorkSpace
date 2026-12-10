# 最新版發佈驗收

`release-target.json` 記錄本輪的 VS Code、Python、GitLab CE、WorkflowKit、Windows、PowerShell、Codex 與 NVDA 版本。版本更新後，用新的版本組合重跑驗收。

1. 取得目標 commit 在 `main` 通過完整 Windows 驗證的 CI 結果。下載該次執行產出的 VSIX，記錄 commit、CI run ID 和 VSIX SHA-256。
2. 在固定的 Windows 桌面安裝該 VSIX。執行信任狀態、Issue／MR 草稿關閉重開與跨視窗衝突、真實 GitLab 寫入及不確定結果核對、父子 Group 看板分頁與隔離、原生 MR Diff、Push 取消／核准／過期遠端拒絕，以及 2,000 節點 Worker。另驗證兩個 WorkflowKit 發佈來源的 Group／Repo 安裝、離線狀態與鍵盤、NVDA 操作。
3. 測量 20 Repo 的離線搜尋。GitLab 請求須為 0，P95 至多 100 ms，暖啟至多 1,000 ms。Codex 終端須以五個新 VS Code profile 量測冷啟，並於暖機後在同一 profile 量測五次。每次須在 30 秒內收到已驗證的啟動回覆，且按 Enter 前保持等待。
4. 留存每項證據並核對桌面驗收紀錄。驗證通過後，將該 JSON 登錄為 GitHub Actions 的 `GLW_DESKTOP_PROOF`，再建立指向同一 commit 的版本 tag。

桌面驗收紀錄使用 `gitlab-workspace/desktop-proof/v1`。包含 `sha`、`ciRunId`、`vsixSha256`，以及 `versions` 中的 `desktop`、`vscode`、`python`、`powerShell`、`codex`、`nvda`、`gitlab` 版號、`gitlabImage` 和 `workflowKit`。每個 `checks` 項目包含 `status` 與原始證據檔案的 `evidenceSha256`。完整項目見 `scripts/release_ci.py` 的 `DESKTOP_CHECKS`。效能欄位為 `local20.repositories`、`local20.gitlabRequests`、`local20.p95Ms`、`local20.warmMs`，以及各含五次量測的 `terminal.coldMs` 與 `terminal.warmMs`。

```powershell
python scripts/release_ci.py verify-desktop --repository dennis8499/GitlabWorkSpace --run-id $RunId --vsix $Vsix --desktop-proof $Proof
```
