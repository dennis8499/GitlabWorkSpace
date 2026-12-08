use serde::Serialize;

#[derive(Serialize)]
#[serde(tag = "status", content = "reason", rename_all = "lowercase")]
pub enum Availability {
    Allowed,
    Denied(&'static str),
    Unknown(&'static str),
}

pub fn namespace_in_group(namespace: &str, group: &str) -> bool {
    !group.is_empty()
        && namespace
            .strip_prefix(group)
            .is_some_and(|suffix| suffix.starts_with('/'))
}

pub fn delete_issue(
    owner_id: Option<f64>,
    user_id: Option<f64>,
    access_levels: [Option<f64>; 2],
    is_admin: Option<bool>,
) -> Availability {
    let levels = access_levels
        .into_iter()
        .flatten()
        .filter(|level| level.is_finite());
    if (user_id.is_some_and(|id| id > 0.0) && user_id == owner_id)
        || levels.clone().any(|level| level >= 50.0)
    {
        return Availability::Allowed;
    }
    if is_admin == Some(false) && levels.count() > 0 {
        Availability::Denied("刪除 Issue 需要專案 Owner 權限。")
    } else {
        Availability::Unknown("無法確認此帳號是否有刪除 Issue 的權限。")
    }
}

#[derive(PartialEq, Eq)]
pub enum MergeRequestState {
    Unspecified,
    Opened,
    Other,
}

pub struct MergeFacts<'a> {
    pub state: MergeRequestState,
    pub merged: bool,
    pub can_merge: Option<bool>,
    pub draft: Option<bool>,
    pub work_in_progress: Option<bool>,
    pub conflicts: Option<bool>,
    pub rebasing: Option<bool>,
    pub detailed_status: Option<&'a str>,
    pub reviewed_head: bool,
}

const NOT_OPEN: &str = "此 MR 目前不是開啟狀態。";
const DRAFT: &str = "草稿 MR 尚不能合併。";
const CONFLICT: &str = "MR 有衝突，請先解決。";

pub fn merge_request(facts: MergeFacts) -> Availability {
    let blocked = [
        (facts.state == MergeRequestState::Other, NOT_OPEN),
        (facts.merged, "此 MR 已有合併提交，請重新確認狀態。"),
        (
            facts.can_merge == Some(false),
            "GitLab 回報目前帳號沒有合併權限。",
        ),
        (
            facts.draft == Some(true) || facts.work_in_progress == Some(true),
            DRAFT,
        ),
        (facts.conflicts == Some(true), CONFLICT),
        (facts.rebasing == Some(true), "MR 正在 rebase。"),
    ];
    if let Some((_, reason)) = blocked.into_iter().find(|(blocked, _)| *blocked) {
        return Availability::Denied(reason);
    }

    match facts.detailed_status {
        Some("blocked_status") => Availability::Denied("此 MR 受到其他 MR 阻擋。"),
        Some("ci_must_pass") => Availability::Denied("Pipeline 必須成功後才能合併。"),
        Some("discussions_not_resolved") => Availability::Denied("請先解決尚未完成的討論。"),
        Some("draft_status") => Availability::Denied(DRAFT),
        Some("external_status_checks") => Availability::Denied("外部狀態檢查尚未通過。"),
        Some("not_approved") => Availability::Denied("MR 尚未取得必要核准。"),
        Some("not_open") => Availability::Denied(NOT_OPEN),
        Some("jira_association_missing") => Availability::Denied("MR 缺少必要的 Jira 關聯。"),
        Some("need_rebase") => Availability::Denied("MR 必須先 rebase。"),
        Some("conflict") => Availability::Denied(CONFLICT),
        Some("requested_changes") => Availability::Denied("審查者要求修改。"),
        Some("checking" | "unchecked") => Availability::Unknown("GitLab 尚在檢查合併條件。"),
        Some("ci_still_running") => Availability::Unknown("Pipeline 尚在執行。"),
        Some("mergeable")
            if facts.state == MergeRequestState::Opened
                && facts.can_merge == Some(true)
                && facts.draft == Some(false)
                && facts.conflicts == Some(false)
                && facts.rebasing == Some(false)
                && facts.reviewed_head =>
        {
            Availability::Allowed
        }
        _ => Availability::Unknown("合併權限、條件或審查版本尚未確認，請重新檢查。"),
    }
}
