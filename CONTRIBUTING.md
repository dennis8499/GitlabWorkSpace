# 貢獻指南

感謝你協助改善 GitLab Workspace for VS Code。提交程式碼前，請先閱讀本指南並確認變更沒有包含存取權杖或私人 GitLab 資訊。

## 開發環境

- Node.js 24 與 npm；開發編譯器使用 typescript-eslint 支援的 TypeScript 6.0 系列。
- Python 3（VSIX 打包驗證會呼叫 `python`）。
- Git。
- VS Code 1.150.0 或更新版本，驗證版本以 `release-target.json` 為準。

## 安裝與啟動

從專案根目錄安裝鎖定版本的 Node 依賴。

```sh
git clone https://github.com/dennis8499/GitlabWorkSpace.git
cd GitlabWorkSpace
npm ci
```

在 VS Code 開啟專案後按 `F5`，啟動擴充功能開發主機。前置工作會執行 `npm run build:dev`，編譯 TypeScript 並建置主畫面 Webview，成功後才在新的 Extension Development Host 視窗中載入擴充功能。側欄使用原生 TreeView。修改前端來源後，重新啟動偵錯即可載入新介面。

Windows PowerShell 若無法執行 `npm` 指令，可將指令中的 `npm` 改為 `npm.cmd`。

## 建置與測試

```sh
npm run build:dev
npm run test:quick
npm run test:ui
npm run test:compatibility
npm test
```

`test:quick` 執行 lint、Host 編譯、Webview 型別、現行單元與 Node 發行工具測試。`test:ui` 另驗證 Dashboard、Cucumber 行為、Host 與 Trust，並檢查封裝。`test:compatibility` 執行現行版本的 Host 安裝和 Python 發行整合案例，適合 WorkflowKit、Python 或 reviewer 橋接變更。

`npm test` 會檢查 Host 版本、編譯 TypeScript，並各建置一次 Dashboard 和 Issue 測試入口。接著跑 TypeScript 單元測試、Extension Host、Trust、行為及發行流程驗證。成功後產生 VSIX 與校驗檔，並從封裝中驗證核心模組與動態載入資源。

需要對照舊版行為時，先解開來源可信且已驗證雜湊的兩份 VSIX，執行 `node scripts/compare-workspace-core.cjs <舊版的 extension 目錄> <新版的 extension 目錄>`。省略第二個目錄時會使用本機編譯結果。比對涵蓋 Git、URL、工時、草稿、審查動作和工作台訊息格式。

Host 和 Webview 使用 TypeScript 共用資料型別與演算法。工作台以 Preact 按需載入帳號、Git、Issue 關聯、圖譜、Codex 執行與審查紀錄。圖譜超過 500 個節點時使用獨立 Worker，建立失敗則由同一份演算法在畫面端分幀運算。

各獨立測試與 `npm run package` 仍會自動準備必要建置；單獨 `test:unit` 只準備 lint 與 Host 編譯。要在同一份來源重複檢查，可先執行 `npm run prepare:validation`，再使用 `test:unit:prepared`、`test:behavior:prepared`、`test:release:prepared`、`test:extension:prepared` 或 `package:prepared`。這些命令先取得工作目錄鎖，再核對成功的階段、來源與產物 SHA-256；舊版收據、來源、設定、測試、腳本或產物改變後，都須重新準備。快檢查的 ESLint 使用內容快取並按 lockfile 隔離；完整驗證仍跑不使用快取的 lint。多個命令不可共用目錄同時建置。

發行流程的 Python 測試預設使用兩個獨立程序，可透過 `GITLAB_WORKSPACE_TEST_WORKERS=1` 改為串行（接受 1–16）。每次執行的命令、退出碼、耗時及日誌位置寫入 `.gitlab-workspace-validation/runs/<時間>-<PID>/timings.json`。`GITLAB_WORKSPACE_VALIDATION_DIR` 可指定本次尚未使用的證據目錄。新增發行測試使用 `test/release/*_test.py` 或 `scripts/*.test.mjs`。

現行 WorkflowKit Host 測試查詢 `release-target.json` 指定的版本標籤並核對發布索引的 SHA-256。若已備妥該版本正式發布的 `release.json`、ZIP 與安裝器，可將 `GITLAB_WORKSPACE_WORKFLOWKIT_TEST_ASSETS` 設為附件所在目錄。測試仍會透過同一個安裝流程驗證附件摘要。

`npm test` 只在可取得前一個穩定 tag、完整歷史且 1.5.0 夾具、狀態讀取工具、測試程式、Python 執行器、桌面及 CI 設定均未變動時，省略已退役的 1.5.0 安裝案例。`timings.json` 的 `conditionalChecks` 會記錄基準和原因。`npm run test:legacy` 可單跑此案例，`npm run test:release` 與 `npm run test:compatibility` 都會強制執行。現行版安裝和 VSIX 驗證照常執行。

歷史 WorkflowKit 測試從本庫的固定 Git 提交讀取原始附件，驗證大小及 SHA-256 後才寫入單次測試的暫存目錄。使用淺層複製時，須先補齊錯誤訊息指定的提交及物件。要另跑 1.0.0 與 1.3.x 的安裝、升級及回滾案例，執行 `python -X utf8 -B test/release/workflowkit_131_integration_test.py`。

PR 會由受信任 base commit 的分類器選擇驗證流程。Webview／行為變更使用 `ui`，只有單元測試使用 `quick`，公開文件使用 `package`，其他程式、設定或未知變更使用完整驗證。重新命名會比對新舊路徑。main、版本標籤、手動執行和重用 workflow 依 `release-target.json` 的 `ci` 設定執行完整驗證。Branch protection 可要求穩定的 `Validation gate`。

Extension Host 每次建立全新的使用者、擴充功能與日誌目錄，移除繼承的 Electron／VS Code 宿主執行環境，並保留明確指定的 `VSCODE_EXECUTABLE_PATH` 與 `VSCODE_TEST_VERSION`。`extension-host.json` 記錄實際執行檔、版本及移除的環境變數名稱；缺少安裝或指定版本不符會在長時間回歸前失敗。

正式 Dashboard bundle 的 CSP 測試不需要 GitLab 憑證，驗證動態樣式、虛擬清單、原生 Worker、隱藏後重建及 Markdown 清理。`test:trust` 另用獨立設定檔及一般安裝的擴充功能驗證 Restricted Mode，透過原生 Trust 按鈕授予信任並重新載入測試視窗後，確認信任已保存且擴充能啟動；完整 `npm test` 也會執行此檢查。這些設定與信任紀錄只寫入測試暫存目錄。

Git GUI 的本機整合驗證使用獨立的工作目錄、VS Code 設定檔及產生的 bare remote，不需要 GitLab 帳號：

```powershell
npm.cmd run test:git-gui:local
```

本機 Git GUI 測試操作打包後的 Webview，涵蓋連點去重、Merge Parent Diff、空 Repo、Detached HEAD、Worktree、Submodule、切換 Repo 與草稿還原。各階段閒置 60 秒以觀察 Git 指令及原生 Git API 呼叫。結果和截圖各自寫入 `.gitlab-workspace-validation/runs/` 下的獨立目錄。加上 `--native-confirmation` 可另測 Commit 和 Push 的 VS Code 自訂確認視窗。

本機 Git GUI 測試接受已安裝的 VS Code 1.90 或更新版本，並在證據中記錄實際版本。若 VS Code 不在預設安裝位置，可明確指定執行檔；一般 Extension Host 測試也支援相同環境變數：

```powershell
$env:VSCODE_EXECUTABLE_PATH = 'C:\path\to\Microsoft VS Code\Code.exe'
npm.cmd test
npm.cmd run test:git-gui:local
```

實機測試以一份已驗證的候選 VSIX 為基準。驗收使用 `release-target.json` 固定的 GitLab CE 版本、`http://127.0.0.1:8930` 和專用測試帳號。由測試程序提供 `GLW_CURRENT_TOKEN`。`preflight` 核對版本與測試父群組權限。每次執行用新的 Run ID，產物寫入獨立目錄。

```powershell
$env:VSCODE_EXECUTABLE_PATH = "$env:LOCALAPPDATA\Programs\Microsoft VS Code\Code.exe"
$runId = [guid]::NewGuid().ToString('N').Substring(0, 12)
$vsix = (Resolve-Path 'dist/gitlab-workspace-0.63.0.vsix').Path
node scripts/live-validation.mjs preflight --environment current
node scripts/live-validation.mjs setup-acceptance --environment current --run-id $runId
node scripts/run-live-extension-tests.mjs --environment current --fixture acceptance --run-id $runId --vsix $vsix --vscode-version 1.150.0
node scripts/live-validation.mjs cleanup-acceptance --environment current --run-id $runId
```

依序執行並確認各步結果。Setup 建立 manifest 後，遇到失敗也使用相同 Run ID 執行清理。使用 `--evidence-dir .gitlab-workspace-validation/runs/<new-directory>` 指定一個新目錄。效能比較使用 `--compare-with` 指向先前執行的 benchmark 報告。

`release-target.json` 固定 WorkflowKit 3.0.2 的版本及正式描述檔 SHA-256。使用其他本機候選包時，將 `GITLAB_WORKSPACE_WORKFLOWKIT_TEST_ASSETS` 指向附件目錄，並以候選版本與 `release.json` 的小寫 SHA-256 分別設定 `GITLAB_WORKSPACE_WORKFLOWKIT_TEST_VERSION` 和 `GITLAB_WORKSPACE_WORKFLOWKIT_TEST_DESCRIPTOR_SHA256`，再執行 `npm run test:compatibility`。正式驗證須清除候選版本與摘要設定。`GITLAB_WORKSPACE_WIKI_TEST_ROOTS` 可指定已安裝的 Wiki 根目錄以執行本地探索測試。使用 WorkflowKit 3.0.2 的 `scripts/export-status-helper.py` 產生 `resources/workflow-kit-status.py` 及支援清單。

工作台使用 VS Code 的 `getState/setState` 保存 Issue、MR、Commit 草稿與選取狀態。隱藏時取消畫面讀取並釋放 Webview；已送出的寫入與工時計時仍繼續。恢復時使用 Host 快取並回傳完成回執，前端不重送寫入。側欄只接收 Repo 摘要，不接收 Diff 或提交歷史。

針對摘要大小與非同步指紋的前後基準，可先解開前版 VSIX，再執行：

```sh
node scripts/native-optimization-benchmark.cjs --baseline-root <前版 extension 目錄>
```

報告分別列出呼叫時的事件迴圈阻塞、原生 callback 延遲與完成時間；分段讓出事件迴圈可能增加總完成時間，不能把可回應性改善當成所有操作都更快。

打包本機安裝檔：

```sh
npm run package
```

輸出位於 `dist/gitlab-workspace-<版本>.vsix`。此指令也會執行 `scripts/verify-vsix.py`，檢查安裝檔的基本內容與版本。

## 專案結構

- `src/extension.ts`：VS Code 檢視、命令與擴充功能啟用流程。
- `src/api/`、`src/connection/`、`src/git/`、`src/issues/`：GitLab API、連線、複製及議題功能。
- `src/webview/`：議題建立與詳細資料介面。
- `test/`：單元、行為及 Extension Host 測試。
- `scripts/`：VSIX 打包與發行檢查。

## 提交變更

小型修正可直接透過 Pull Request 說明問題、修改內容及驗證結果。較大的功能或介面調整，建議先在 GitHub Issues 說明使用情境，再開始實作。測試時請使用假資料；請勿提交個人存取權杖、真實憑證或私人專案資訊。

## 發行流程

GitHub Actions 在 PR、main 更新及手動觸發時執行驗證，只有推送 `v` 開頭的版本標籤會發布 Release。標籤版本必須與 `package.json`、`package-lock.json` 相同，且標籤所指提交必須已包含在 `main`。

以 `0.4.0` 為例：

1. 更新套件版本及鎖定檔：`npm version 0.4.0 --no-git-tag-version`。
2. 提交並合併版本更新至 `main`。
3. 在已合併的提交建立標籤並推送：

   ```sh
   git tag v0.4.0
   git push origin v0.4.0
   ```

工作流程會檢查標籤、版本、`main` 分支關係，執行測試並打包 VSIX，最後建立附有安裝檔與自動產生版本說明的 GitHub Release。初版 `v0.1.0` 與含有語意化版本預發布字尾（例如 `-beta.1`）的標籤會建立為預發布版本。擴充功能目前透過 GitHub Releases 發布，未發布至 Visual Studio Marketplace。

## WorkflowKit 維護

整合包來源、固定上游附件、完整安裝器及升級測試由獨立 WorkflowKit Repo 維護。Extension checkout 可獨立測試及產生 VSIX；線上安裝測試使用固定且帶摘要的 Release fixture，不依賴同機的 WorkflowKit checkout。VSIX 只包含狀態檢查及線上安裝橋接。
