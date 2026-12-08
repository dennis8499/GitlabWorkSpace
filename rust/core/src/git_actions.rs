use serde::Deserialize;

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct RemoteAddress {
    pub name: String,
    pub fetch_url: Option<String>,
    pub push_url: Option<String>,
}

pub fn git_fetch_arguments(remote: &str, branch: Option<&str>, prune: bool) -> Vec<String> {
    let mut args = vec!["fetch", "--atomic", "--no-auto-maintenance", "--jobs=1"];
    if branch.is_some() {
        args.extend([
            "--no-tags",
            "--no-prune",
            "--no-recurse-submodules",
            "--no-write-fetch-head",
        ]);
    } else if prune {
        args.push("--prune");
    }
    args.push(remote);
    let mut args: Vec<_> = args.into_iter().map(str::to_owned).collect();
    if let Some(branch) = branch {
        args.push(format!(
            "+refs/heads/{branch}:refs/remotes/{remote}/{branch}"
        ));
    }
    args
}

const OPTIONS_WITH_VALUE: &[&str] = &[
    "-j",
    "--jobs",
    "--depth",
    "--shallow-since",
    "--shallow-exclude",
    "--upload-pack",
    "--receive-pack",
    "--exec",
    "-o",
    "--push-option",
    "--server-option",
    "--filter",
    "--negotiation-tip",
    "--refmap",
    "--sort",
    "--template",
    "--origin",
    "--branch",
    "-b",
];

pub fn git_network_remote_url<'a>(
    args: &'a [String],
    remotes: &'a [RemoteAddress],
) -> Option<&'a str> {
    let (command, args) = args.split_first()?;
    if !["fetch", "push", "ls-remote", "pull", "clone"].contains(&command.as_str()) {
        return None;
    }
    let mut remaining = args.iter();
    let selected = loop {
        let value = remaining.next()?;
        if value == "--" {
            break remaining.next()?;
        }
        if OPTIONS_WITH_VALUE.contains(&value.as_str()) {
            remaining.next();
        } else if !value.starts_with('-') {
            break value;
        }
    };
    if selected.is_empty() {
        return None;
    }
    let Some(remote) = remotes.iter().find(|remote| remote.name == *selected) else {
        return Some(selected);
    };
    if command == "push" {
        remote.push_url.as_deref().or(remote.fetch_url.as_deref())
    } else {
        remote.fetch_url.as_deref()
    }
}

#[derive(Deserialize)]
struct CommitIdentity {
    hash: String,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct RebasePlan {
    target: String,
    target_hash: String,
    commits: Vec<CommitIdentity>,
}

#[derive(Deserialize, PartialEq, Eq)]
#[serde(rename_all = "lowercase")]
enum RebaseAction {
    Pick,
    Squash,
    Fixup,
    Reword,
    Edit,
    Drop,
}

#[derive(Deserialize)]
pub struct RebaseEntry {
    hash: String,
    action: RebaseAction,
    message: Option<String>,
}

pub fn checked_git_ref(name: &str) -> Result<&str, &'static str> {
    if name.is_empty()
        || name.encode_utf16().count() > 240
        || name.starts_with('-')
        || name.ends_with(".lock")
        || name.ends_with('/')
        || name.contains(['~', '^', ':', '?', '*', '[', '\\', ']', '|'])
        || name.bytes().any(|byte| byte <= b' ')
        || ["..", "//", "@{", "/."]
            .iter()
            .any(|pattern| name.contains(pattern))
    {
        return Err("分支或 Git 參照名稱無效。");
    }
    Ok(name)
}

pub fn checked_git_text<'a>(value: &'a str, label: &str) -> Result<&'a str, String> {
    let text = crate::text::ecmascript_trim(value);
    if text.is_empty() {
        Err(format!("{label}不可為空。"))
    } else if text.encode_utf16().count() > 100_000 || text.contains('\0') {
        Err(format!("{label}長度無效。"))
    } else {
        Ok(text)
    }
}

pub fn validate_partial_patch(patch: &str, relative_path: &str) -> Result<(), &'static str> {
    if !patch.starts_with("diff --git ") || patch.len() > 1_000_000 || patch.contains('\0') {
        return Err("選取的差異 patch 無效，請重新開啟 Diff。");
    }
    let header = patch.lines().take(4).collect::<Vec<_>>().join("\n");
    let path = relative_path.replace('\\', "/");
    if !header.contains(&format!(" a/{path}")) || !header.contains(&format!(" b/{path}")) {
        return Err("部分暫存 patch 與目前選取的檔案不符。");
    }
    Ok(())
}

pub fn same_rebase_plan(first: &RebasePlan, second: &RebasePlan) -> bool {
    first.target == second.target
        && first.target_hash == second.target_hash
        && first
            .commits
            .iter()
            .map(|commit| &commit.hash)
            .eq(second.commits.iter().map(|commit| &commit.hash))
}

pub fn validate_rebase_todo(plan: &RebasePlan, todo: &[RebaseEntry]) -> Result<(), String> {
    if todo.is_empty() || todo.len() != plan.commits.len() {
        return Err("互動式 Rebase todo 必須包含預覽中的每筆提交。".to_owned());
    }
    let mut available: std::collections::HashSet<_> = plan
        .commits
        .iter()
        .map(|commit| commit.hash.to_ascii_lowercase())
        .collect();
    for item in todo {
        if !available.remove(&item.hash.to_ascii_lowercase()) {
            return Err("互動式 Rebase todo 含有重複或不屬於此範圍的提交。".to_owned());
        }
        let label = match item.action {
            RebaseAction::Reword => "Reword 提交訊息",
            RebaseAction::Squash => "Squash 後提交訊息",
            _ => continue,
        };
        checked_git_text(item.message.as_deref().unwrap_or_default(), label)?;
    }
    match todo.iter().find(|entry| entry.action != RebaseAction::Drop) {
        Some(entry) if matches!(entry.action, RebaseAction::Squash | RebaseAction::Fixup) => {
            Err("第一筆保留的提交需使用 Pick、Reword 或 Edit。".to_owned())
        }
        None => Err("todo 不能丟棄全部提交。".to_owned()),
        Some(_) => Ok(()),
    }
}
