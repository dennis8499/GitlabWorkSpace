use serde::Deserialize;

use crate::text::ecmascript_trim;

const DRAFT_SCOPE: &str = "project-root:";

fn ansi_drive_prefix(bytes: &[u8]) -> bool {
    matches!(bytes, [letter, b':', ..] if letter.is_ascii_alphabetic())
}

pub fn normalize_root(value: &str) -> String {
    let root = ecmascript_trim(value);
    let bytes = root.as_bytes();
    let is_slash = |byte| matches!(byte, b'/' | b'\\');
    let drive_path = ansi_drive_prefix(bytes) && bytes.get(2).copied().is_some_and(is_slash);
    let unc_path = matches!(bytes, [first, second, ..] if is_slash(*first) && is_slash(*second));
    if drive_path || unc_path {
        let mut normalized = root.replace('\\', "/").trim_end_matches('/').to_lowercase();
        if normalized.len() == 2 && ansi_drive_prefix(normalized.as_bytes()) {
            normalized.push('/');
        }
        return normalized;
    }
    if root == "/" {
        "/".to_owned()
    } else {
        root.trim_end_matches('/').to_owned()
    }
}

pub fn project_scope(root: &str) -> String {
    format!("{DRAFT_SCOPE}{}", normalize_root(root))
}

pub fn scope_root(scope: &str) -> Option<String> {
    if let Some(root) = scope
        .strip_prefix(DRAFT_SCOPE)
        .or_else(|| scope.strip_prefix("repository:"))
    {
        return Some(normalize_root(root));
    }
    let (root, profile) = scope.strip_prefix("project:")?.rsplit_once(':')?;
    (matches!(profile, "group" | "repository" | "local")
        && !root.contains(['\n', '\r', '\u{2028}', '\u{2029}']))
    .then(|| normalize_root(root))
}

pub fn saved_project_scope(
    root: &str,
    keys: &[String],
    current: Option<&str>,
    profile: Option<&str>,
) -> Option<String> {
    let identity = normalize_root(root);
    let canonical = format!("{DRAFT_SCOPE}{identity}");
    if keys.contains(&canonical) {
        return Some(canonical);
    }
    let matches = |key: &str| scope_root(key).as_deref() == Some(identity.as_str());
    if let Some(current) = current
        .filter(|key| !key.is_empty() && matches(key) && keys.iter().any(|saved| saved == *key))
    {
        return Some(current.to_owned());
    }
    let aliases: Vec<_> = keys.iter().filter(|key| matches(key)).collect();
    let preferred = format!(":{}", profile.unwrap_or("undefined"));
    for ending in [preferred.as_str(), ":local", ":group", ":repository"] {
        if let Some(&key) = aliases.iter().find(|key| key.ends_with(ending)) {
            return Some(key.clone());
        }
    }
    aliases
        .iter()
        .find(|key| key.starts_with("repository:"))
        .copied()
        .or_else(|| {
            aliases
                .into_iter()
                .min_by(|a, b| a.encode_utf16().cmp(b.encode_utf16()))
        })
        .cloned()
}

pub fn saved_root_key(root: &str, keys: &[String]) -> Option<String> {
    let identity = normalize_root(root);
    let canonical = format!("{DRAFT_SCOPE}{identity}");
    keys.iter()
        .find(|key| **key == canonical)
        .or_else(|| keys.iter().find(|key| *key == root))
        .or_else(|| {
            keys.iter()
                .find(|key| !key.starts_with(DRAFT_SCOPE) && normalize_root(key) == identity)
        })
        .cloned()
}

#[derive(Deserialize)]
pub struct Repository {
    name: String,
    path: String,
}

pub fn reviewer_repository_index(input: &str, repositories: &[Repository]) -> Option<usize> {
    let requested = ecmascript_trim(input);
    if requested.is_empty() {
        return None;
    }
    let root = normalize_root(requested);
    let mut paths = repositories
        .iter()
        .enumerate()
        .filter(|(_, repo)| normalize_root(&repo.path) == root);
    if let Some((index, _)) = paths.next() {
        return paths.next().is_none().then_some(index);
    }
    let mut names = repositories
        .iter()
        .enumerate()
        .filter(|(_, repo)| repo.name == requested);
    let (index, _) = names.next()?;
    names.next().is_none().then_some(index)
}

#[derive(Deserialize)]
struct Group {
    id: f64,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Identity {
    active_account_id: Option<String>,
    base_url: Option<String>,
    group: Option<Group>,
}

pub fn same_hydrating_identity(previous: Option<&Identity>, next: &Identity) -> bool {
    let same_valid = |first: &Option<String>, second: &Option<String>| {
        first
            .as_deref()
            .filter(|value| !value.is_empty())
            .zip(second.as_deref().filter(|value| !value.is_empty()))
            .is_none_or(|(a, b)| a == b)
    };
    previous.is_none_or(|previous| {
        same_valid(&previous.active_account_id, &next.active_account_id)
            && same_valid(&previous.base_url, &next.base_url)
            && previous
                .group
                .as_ref()
                .zip(next.group.as_ref())
                .is_none_or(|(a, b)| a.id == b.id)
    })
}
