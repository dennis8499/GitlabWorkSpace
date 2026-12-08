use gitlab_workspace_core::project_identity::{self, Identity, Repository};
use wasm_bindgen::prelude::*;

#[wasm_bindgen(js_name = normalizeProjectRoot)]
pub fn normalize_project_root(value: &str) -> String {
    project_identity::normalize_root(value)
}

#[wasm_bindgen(js_name = projectDraftScope)]
pub fn project_draft_scope(root: &str) -> String {
    project_identity::project_scope(root)
}

#[wasm_bindgen(js_name = scopeProjectRoot)]
pub fn scope_project_root(scope: Option<String>) -> Option<String> {
    scope.and_then(|scope| project_identity::scope_root(&scope))
}

#[wasm_bindgen(js_name = savedProjectScope)]
pub fn saved_project_scope(
    root: &str,
    keys: JsValue,
    current: Option<String>,
    profile: Option<String>,
) -> Result<Option<String>, JsError> {
    let keys: Vec<String> = serde_wasm_bindgen::from_value(keys)?;
    Ok(project_identity::saved_project_scope(
        root,
        &keys,
        current.as_deref(),
        profile.as_deref(),
    ))
}

#[wasm_bindgen(js_name = savedRootKey)]
pub fn saved_root_key(root: &str, keys: JsValue) -> Result<Option<String>, JsError> {
    let keys: Vec<String> = serde_wasm_bindgen::from_value(keys)?;
    Ok(project_identity::saved_root_key(root, &keys))
}

#[wasm_bindgen(js_name = sameHydratingIdentity)]
pub fn same_hydrating_identity(previous: JsValue, next: JsValue) -> Result<bool, JsError> {
    let previous: Option<Identity> = serde_wasm_bindgen::from_value(previous)?;
    let next: Identity = serde_wasm_bindgen::from_value(next)?;
    Ok(project_identity::same_hydrating_identity(
        previous.as_ref(),
        &next,
    ))
}

#[wasm_bindgen(js_name = reviewerRepositoryIndex)]
pub fn reviewer_repository_index(
    input: &str,
    repositories: JsValue,
) -> Result<Option<usize>, JsError> {
    let repositories: Vec<Repository> = serde_wasm_bindgen::from_value(repositories)?;
    Ok(project_identity::reviewer_repository_index(
        input,
        &repositories,
    ))
}
