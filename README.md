# GitLab Workspace for VS Code

在 VS Code 管理本機 Git 倉庫與 GitLab 群組的專案、Issue 和 Merge Request。工作台也提供 Skills、Codebase Wiki、BMAD 及 Reviewer 流程。

## 工作流程包相容性

0.64.1 將 WorkflowKit 3.0.2 設為目前整合基準，並同步 BMAD 7.2.1 的教學目錄與入口。工作台仍依套件介面及能力啟用 WorkflowKit 功能。詳見[版本說明](docs/releases/v0.64.1.md)及[安裝與審查操作](docs/user-guide.md#skillswiki-與審查)。

支援安裝具備 `security-review` 能力的 WorkflowKit 候選套件。在 Skills 或 MR 入口使用 SecurityReviewer 進行安全審查，從審查紀錄開啟報告。詳見[使用方式](docs/codex-cli.md#安全審查)。

## 快速開始

1. 在 VS Code 選擇 **Extensions → Install from VSIX…**，安裝 [正式發布的 VSIX](https://github.com/dennis8499/GitlabWorkSpace/releases)。
2. 開啟專案資料夾，從命令面板執行 **開啟工作台**。側欄的 **儲存庫** 和 **一鍵掃描工作區 Repo** 可直接使用。
3. 要瀏覽遠端工作時，執行 **連線 GitLab**，輸入站台及個人存取權杖，再選擇 Group。多帳號可從 **管理 GitLab 帳號** 切換。
4. 要執行 Skills、Wiki 或 BMAD，從 **工具與環境** 安裝 WorkflowKit，再開啟 **工作流程**。填妥表單後複製提示詞，貼到 Codex 對話或終端執行。

VS Code 的相容版本範圍以套件的 [`engines.vscode`](package.json) 為準，GitLab CE 最低版本為 16.11.10。版本、權限與可用能力會影響個別遠端操作。本機 Git、已安裝的 Skills 與 BMAD 可在 GitLab 離線時使用。完整環境、帳號及安全設定見 [使用指南](docs/user-guide.md)及[本機工作流程](docs/gitlab-independent-workflows.md)。

## 工作台

| 入口 | 可執行的工作 |
| --- | --- |
| 專案 | 掃描本機 Repo、瀏覽 Group 專案、下載或更新選取專案、同步預設分支 |
| 我的工作 | 查看指派的 Issue、看板及關係圖，編輯需求、討論、附件、子工作與工時 |
| 待審查 | 查閱 MR 與固定版本的 diff，執行 Reviewer，留言及依伺服器能力執行核准或合併 |
| 版控 | 使用原生 Diff、暫存與提交、操作分支、遠端及 Stash |
| 工作流程 | 查詢與維護 Wiki、整理業務流程、規則及需求，複製提示詞交給 Codex 執行 |
| 工具與環境 | 管理帳號及 WorkflowKit、查看診斷和 VS Code 原生 Log |

側欄、工作台與鍵盤操作見 [介面操作說明](docs/ui-navigation.md)。安全寫入、快取及連線復原見 [本機網路負載控制](docs/network-policy.md)。

## 操作與維護文件

- WorkflowKit 的專案根目錄、安裝、更新及回復方式見 [Group 工作流程](docs/group-workflow.md)。
- 依工作流程閱讀 [Wiki 操作](docs/wiki-workflows.md)或 [Codex 提示詞與 Reviewer 操作](docs/codex-cli.md)。
- 建置、測試、VSIX 封裝及本機驗收指令見 [貢獻指南](CONTRIBUTING.md)。
- 正式版本與來源見 [發行流程](docs/releasing.md)及[版本說明](docs/releases)。舊需求、驗證及效能證據見 [固定版本歷史索引](https://github.com/dennis8499/GitlabWorkSpace/blob/76882a65c9c102f73d0669574f84347697c16fa9/docs/work/README.md)。

套件授權標示為 `UNLICENSED`。
