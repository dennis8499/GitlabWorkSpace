# 發行

GitLab Workspace 版本記錄於 `package.json` 與鎖定檔；WorkflowKit 使用其獨立 Repo 的 `VERSION`。Extension Release 只提供 VSIX 與 `SHA256SUMS`，整合包、獨立安裝器和 `release.json` 由 WorkflowKit Release 提供。

## 單一 Repo

1. 提交一致的 `package.json`、`package-lock.json` 與 `release-target.json`，核對固定的 WorkflowKit 版本與描述檔 SHA-256。僅更新 Extension 可保留現有整合包。
2. 合併至 `main` 後取得該提交通過完整 CI 的 VSIX，按[桌面驗收流程](release-validation.md)記錄版本、CI run ID、VSIX SHA-256、桌面驗測和效能結果。
3. 登錄 `GLW_DESKTOP_PROOF` 後才建立同一提交的 `vX.Y.Z` tag。發布後核對 VSIX 和 `SHA256SUMS`。重跑遇到不同內容的既有附件會停止。

Extension 執行 `npm test`，WorkflowKit 執行 `python -X utf8 -B scripts/test.py`。兩個 checkout 都可獨立建置。

在 GitlabWorkSpace Repo 執行 `python -X utf8 -B scripts/release.py`，即可核對版本、執行完整測試並準備 VSIX 與 `SHA256SUMS`。加 `--check-only` 可單獨檢查版本、鎖檔與 WorkflowKit 固定值的格式。

正式發布後，可在 Windows 以隔離的 VS Code CLI 安裝該 VSIX，再從安裝目錄執行線上下載、兩種安裝模式及 Skills 驗收。

```powershell
$version = (Get-Content -Raw package.json | ConvertFrom-Json).version
python -X utf8 -B scripts/verify-installed-reviewers.py --vsix "dist/gitlab-workspace-$version.vsix" --evidence-dir .verification/formal-release
```

命令會連線查詢正式 WorkflowKit Release。設定可讀取上游 Actions 和 Contents 的 `RELEASE_EVIDENCE_TOKEN` 後，GitHub 來源可沿用七天內、同一提交及同一組描述檔、ZIP、安裝器摘要的 `kit.repeat-install/v1`。只省去兩種模式的第二次安裝，仍驗證下載、首次安裝、狀態、Skills 和重新啟動。沿用結果寫入 `online-workflowkit.json`。缺證、過期或設 `RELEASE_REUSE=0` 時重跑。正式附件與固定內容衝突會停止。

內網來源使用 `--source gitea`。Gitea 與本機候選一律實跑第二次安裝。上述命令未涵蓋原生 UI，桌面驗收仍須獨立完成。

## 跨 Repo 協調

從平層工作區根目錄執行。若使用分組目錄，把協調器路徑改為 `Skills/WorkflowKit/scripts/release_manager.py`。先依實際版本改寫範例，兩個 `plan` 擇一使用。

```powershell
$manager = 'WorkflowKit/scripts/release_manager.py'
python -X utf8 -B $manager --workspace . assess GitlabWorkSpace
python -X utf8 -B $manager --workspace . plan --version GitlabWorkSpace=0.64.5
python -X utf8 -B $manager --workspace . plan --version GitlabWorkSpace=0.64.5 --use WorkflowKit=3.0.3
```

僅 `--version` 選中的 Repo 發版。`--use` 核對同一 GitHub 擁有者的既有正式附件，固定描述檔摘要，不會發布 WorkflowKit。`plan` 只讀取 Git 和 GitHub 並在本機保存計畫。`run <run_id>` 和 `resume <run_id>` 有推送行為。

若計畫包含 Extension，先提交一致的 `package.json`、鎖檔和 `release-target.json` 版本，並在同一候選提交固定所需的 WorkflowKit 版本與狀態檢查工具。協調器在完整 main CI 通過後回報等待桌面驗收。依[桌面驗收流程](release-validation.md)使用該次 CI 的 VSIX，登錄驗收憑證並建立指向候選提交的 tag，然後執行 `resume`。

## Gitea 備援

在可連線內網的環境執行 WorkflowKit 的 `scripts/mirror-release.py --tag vX.Y.Z`。發布者提供 `GITEA_TOKEN`，工具核對 GitHub 正式附件、按相同 tag 上傳並重新下載比對；不同內容的既有附件會阻擋覆寫。下載者不需要 Token。
