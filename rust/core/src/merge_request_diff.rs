use serde::Deserialize;

#[derive(Deserialize)]
pub struct DiffReferences {
    base_sha: String,
    start_sha: String,
    head_sha: String,
}

#[derive(Deserialize)]
pub struct Version {
    id: f64,
    base_commit_sha: String,
    start_commit_sha: String,
    head_commit_sha: String,
}

pub fn version_matches(version: &Version, expected: &DiffReferences, id: Option<f64>) -> bool {
    id.map_or_else(
        || version.id > 0.0 && version.id <= 9_007_199_254_740_991.0 && version.id.fract() == 0.0,
        |id| version.id == id,
    ) && version.base_commit_sha == expected.base_sha
        && version.start_commit_sha == expected.start_sha
        && version.head_commit_sha == expected.head_sha
}

pub fn diff_complete(state: Option<&str>, real_size: Option<&str>, changes: u32) -> bool {
    state == Some("collected")
        && real_size.and_then(|size| {
            size.parse::<u32>()
                .ok()
                .filter(|_| size.bytes().all(|byte| byte.is_ascii_digit()))
        }) == Some(changes)
}
