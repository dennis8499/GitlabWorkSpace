use serde::{Deserialize, Serialize};

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AutoBuild {
    state: String,
    synchronous_subagents: bool,
    git_sandbox: String,
    reason: Option<String>,
}

pub fn auto_build_issue(state: Option<&AutoBuild>) -> Option<&str> {
    if state.is_some_and(|state| {
        state.state == "ready" && state.synchronous_subagents && state.git_sandbox == "verified"
    }) {
        return None;
    }
    Some(state.and_then(|state| state.reason.as_deref())
        .map(crate::text::ecmascript_trim).filter(|reason| !reason.is_empty())
        .unwrap_or("Build Auto 需要已驗證的同步子代理與 sandbox 本機 Git 提交能力；目前請使用一般 Build。"))
}

#[derive(Deserialize)]
pub struct Entry {
    id: String,
    skills: Vec<String>,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct EntryRequest {
    command: String,
    skill: Option<String>,
    native_skill: Option<String>,
}

pub fn entry_skills<'a>(available: &[String], candidates: &'a [String]) -> Vec<&'a str> {
    candidates
        .iter()
        .filter(|skill| available.contains(skill))
        .map(String::as_str)
        .collect()
}

pub fn request_skill(
    available: &[String],
    entry: Option<Entry>,
    request: EntryRequest,
    auto_build: Option<&AutoBuild>,
) -> Result<String, String> {
    match request.command.as_str() {
        "task" => {
            return Ok(if available.iter().any(|skill| skill == "wk-goal") {
                "wk-goal"
            } else {
                "bmad"
            }
            .to_owned());
        }
        "entry" => {}
        _ => return Ok(request.skill.unwrap_or_default()),
    }
    let entry = entry.ok_or("找不到此 BMAD 入口，請重新選擇。")?;
    let router = format!("wk-{}", entry.id);
    if !available.contains(&router) {
        return Err("此專案尚未安裝 BMAD 簡化入口，請更新 WorkflowKit。".to_owned());
    }
    let candidates = entry_skills(available, &entry.skills);
    if candidates.is_empty() {
        return Err("外部 BMAD 尚未提供此入口所需的能力。".to_owned());
    }
    if let Some(native) = request
        .native_skill
        .as_deref()
        .filter(|value| !value.is_empty())
    {
        if native == "bmad-build-auto" {
            if let Some(issue) = auto_build_issue(auto_build) {
                return Err(issue.to_owned());
            }
            if !candidates.contains(&native) {
                return Err("Build Auto 尚未準備完成。".to_owned());
            }
        } else if !candidates.contains(&native) {
            return Err("所選能力不屬於此入口或尚未安裝。".to_owned());
        }
    }
    Ok(router)
}

#[derive(Deserialize, PartialEq)]
pub struct ReviewRecovery {
    pub terminal: bool,
}

#[derive(Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct ReviewState {
    pub state: String,
    tool: Option<String>,
    report_path: Option<String>,
    pub cleanup_pending: Option<bool>,
    pub retained_context: Option<bool>,
    pub private_ref_cleanup_pending: Option<bool>,
    pub recovery: Option<ReviewRecovery>,
}

#[derive(Serialize)]
pub struct ReviewActions {
    pub resume: bool,
    pub cancel: bool,
    pub report: bool,
    refresh: bool,
}

pub fn retry_private_refs(state: &ReviewState, supported: bool) -> bool {
    supported
        && state.tool.as_deref() == Some("release-reviewer")
        && state.private_ref_cleanup_pending == Some(true)
        && matches!(state.state.as_str(), "failed" | "cancelled" | "published")
}

pub fn can_reset_codex_run(state: &str) -> bool {
    matches!(state, "failed" | "unconfirmed")
}

pub fn review_actions(state: &ReviewState, cleanup_retry: bool) -> ReviewActions {
    let terminal = matches!(state.state.as_str(), "failed" | "cancelled")
        || state
            .recovery
            .as_ref()
            .is_some_and(|recovery| recovery.terminal);
    let active = matches!(
        state.state.as_str(),
        "running" | "ready" | "reviewing" | "validating"
    ) && !terminal;
    ReviewActions {
        resume: active || (state.state == "published" && state.cleanup_pending == Some(true)),
        cancel: active
            || (terminal && state.retained_context == Some(true))
            || retry_private_refs(state, cleanup_retry),
        report: state
            .report_path
            .as_ref()
            .is_some_and(|path| !path.is_empty()),
        refresh: true,
    }
}
