# Windows acceptance

Supported architecture: x64. Required Windows baselines: Windows 10 22H2 and Windows 11 24H2/25H2. Automated Windows jobs use Windows Server 2022 as the runner image, so those results are compatibility regression evidence and do not replace desktop Windows acceptance.

On each supported desktop Windows version, run `powershell -NoProfile -ExecutionPolicy Bypass -File scripts/windows-acceptance.ps1` from the repository. The script runs the full test and package suite, checks Node, Python, Git, VS Code and operating system versions, exercises a temporary Group workspace with Chinese characters and spaces, mixed line endings and a Windows junction, installs the resulting VSIX into disposable VS Code user data and extension directories, and writes its JSON evidence and VSIX SHA-256 under `dist/`.

Use a dedicated GitLab test project for authenticated acceptance. Keep the tests inside that project and record its permissions and GitLab version without recording tokens.

| Feature | Acceptance check |
| --- | --- |
| Connection and group selection | Connect with a test account; select and refresh a group with nested projects. Confirm invalid credentials and HTTP failures leave the previous saved connection intact. |
| Account UI | Verify native URL and masked PAT Input Boxes, cancellation at either step, invalid credentials, retry, expired identities, relogin identity checks, switching, logout and removal. Credentials must never appear in Webview DOM, state, messages or logs. Metadata management and login/Group/workspace readiness remain distinct. |
| Native navigation | Verify Repository and My Work Tree Views, Folder grouping, same-named Repo full paths, searchable Issue/MR items and toolbar/context actions. Reject stale account/Group choices; keep navigation updating while the Dashboard is closed. Rendering and expansion must not add polling. Check 240/320px widths, four themes, keyboard operation and actual 125%/200% zoom; record untested cases explicitly. |
| Codex CLI terminal | Start Skills, BMAD and both MR Reviewer actions. Verify model and effort selection, cancellation, executable resolution, workspace trust, the terminal cwd, long Unicode prompts and the permissions for allowed and blocked paths. Confirm older task data remains available to v0.55.1. |
| Skills project root | Confirm downloads, Skills installation/execution and Codex use the same selected project root. A Git root uses the repository profile; a regular directory uses the Group profile. Login, selected remote Group and mixed or missing origins do not select the local profile. Multiple workspace folders require an explicit folder choice; a Repo subdirectory is rejected without climbing to its parent. Verify setting races, worktrees and remote changes; no separate Skills Repo selector or Group-mode toggle appears. Opening settings reads local status only. Release checks and downloads require an explicit user action and network access; verified cached installations remain usable offline. |
| Projects and Git | Clone, update and sync a same-named child-group repo. Check HTTP and SSH remotes, dirty worktrees, case-only path differences, Unicode folder names, a path containing spaces, and preflight behavior for existing folders. |
| Issues and discussions | Create an unassigned Issue, open its detail, edit it, attach a file, add and reply to a discussion, and exercise permission-dependent lifecycle and relationship controls. Confirm failed writes preserve the entered draft. |
| Skills guide | Verify the installed tools in both Group and repository profiles. Recheck context before copy and launch. Confirm the selected Skill is read from the installation root and local Wiki writes are limited to the selected workflow's output directories. |
| Removed integration | Verify three tool tabs and Query as the default. Restore old development selections to Query and old Issue development tabs to Content. Upgrade removes only verified unchanged managed files; preserve work records, locks, exports and independent Skills. Verify interrupted deletion recovery and rollback. |
| Issue Board and graph | Filter assigned Issues by Group Issue Board, switch between list and relationship graph, filter by Board, open a graph node, and check partial-load states, related Issue preservation, and retry controls on desktop layouts. |
| Time tracking | Start, pause and resume a timer; create, edit, submit and reconcile a manual entry. Confirm an uncertain submission is not retried automatically. |
| MR review | Run MergeReviewer and ReleaseReviewer from same-project and fork MRs. Verify the native report receipt against both SHAs, including when the cache starts empty. A changed SHA during model selection must prevent launch. Confirm manual comments, approvals and merge use existing GitLab permissions and head SHA rules. |
| Release tools | Download the latest compatible formal WorkflowKit Release from GitHub or the selected Gitea mirror for both profiles. Verify that VSIX contains no offline package and offers no local ZIP import. Check stable version selection, pagination, interrupted downloads, incorrect digests, source switching and project changes during an operation. Run the ZIP standalone installer separately after extraction. Native installs require an actual workspace Git root (including worktrees), never arbitrary folders or subdirectories. Verify profile conversion in both directions, supported historical and pre-removal baselines, transaction rollback and interrupted recovery, and local modification rejection. Unfinished development records do not block upgrades. Preserve Wiki, personal Skills, work records and reports. UI navigation never installs. Another root’s installation must not enable features or supply its version. Validate source pins, both payload hashes, malformed archives, capacities, managed conflicts and deterministic rebuilds. |

Authenticated GitLab acceptance uses a pre-provisioned sandbox namespace with one dedicated project and an unprotected `main` branch. Supply `GLW_ACCEPTANCE_PROJECT_PATH` and `GLW_ACCEPTANCE_SANDBOX_TOKEN`; use a Group Access Token scoped to that sandbox namespace with Developer or Maintainer access and `api` plus `write_repository`. The Extension Host needs the namespace for Group selection and project listing, so the sandbox namespace must contain only this acceptance project. The runner rejects Owner access, creates only a run-specific review branch, Issue and Merge Request, and never creates or deletes a Group or project. Cleanup closes an unfinished run-owned MR, removes its exact Issue and review branch, and keeps the project and MR receipt for audit. Use a fresh run ID each time. Do not use an Owner PAT.

With a Developer or Maintainer token, the UI must block the Owner-only Issue delete action and send no `DELETE` request. Acceptance cleanup removes the run-owned Issue and review branch through its dedicated fixture cleanup path.

GitLab requires the namespace Owner role to provision a Group Access Token. That role is only needed for one-time token setup; acceptance uses the lower-role sandbox token and never receives the Owner credential.

```powershell
$RunId = 'acceptance-20261223-01'
$env:GLW_ACCEPTANCE_PROJECT_PATH = 'grp-sn-maint/gitlab-workspace-acceptance/service'
node scripts/live-validation.mjs setup-acceptance --run-id $RunId --project-path $env:GLW_ACCEPTANCE_PROJECT_PATH
node scripts/run-live-extension-tests.mjs --fixture acceptance --run-id $RunId
node scripts/live-validation.mjs cleanup-acceptance --run-id $RunId --project-path $env:GLW_ACCEPTANCE_PROJECT_PATH
```

Measure local Repo search with the offline fixture. It creates 20 independent local Git repositories and supplies synthetic GitLab reads inside the Extension Host; no GitLab credential is read and no GitLab network transport is used.

```powershell
$RunId = 'local20-20261223-01'
node scripts/live-validation.mjs setup-local20 --run-id $RunId
node scripts/run-live-extension-tests.mjs --benchmark --fixture local20 --run-id $RunId
node scripts/live-validation.mjs cleanup-local20 --run-id $RunId
```

Windows 10 22H2 and a live Gitea connection remain explicitly pending until those environments are available.
