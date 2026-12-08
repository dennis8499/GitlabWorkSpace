use gitlab_workspace_core::git_actions::{self, RebaseEntry, RebasePlan};
use wasm_bindgen::prelude::*;

#[wasm_bindgen(js_name = checkedGitRef)]
pub fn checked_git_ref(name: &str) -> Result<String, JsError> {
    git_actions::checked_git_ref(name)
        .map(str::to_owned)
        .map_err(JsError::new)
}

#[wasm_bindgen(js_name = checkedGitText)]
pub fn checked_git_text(value: &str, label: &str) -> Result<String, JsError> {
    git_actions::checked_git_text(value, label)
        .map(str::to_owned)
        .map_err(|error| JsError::new(&error))
}

#[wasm_bindgen(js_name = validatePartialPatch)]
pub fn validate_partial_patch(patch: &str, relative_path: &str) -> Result<(), JsError> {
    git_actions::validate_partial_patch(patch, relative_path).map_err(JsError::new)
}

#[wasm_bindgen(js_name = sameRebasePlan)]
pub fn same_rebase_plan(first: JsValue, second: JsValue) -> Result<bool, JsError> {
    let first: RebasePlan = serde_wasm_bindgen::from_value(first)?;
    let second: RebasePlan = serde_wasm_bindgen::from_value(second)?;
    Ok(git_actions::same_rebase_plan(&first, &second))
}

#[wasm_bindgen(js_name = validateRebaseTodo)]
pub fn validate_rebase_todo(plan: JsValue, todo: JsValue) -> Result<(), JsError> {
    let plan: RebasePlan = serde_wasm_bindgen::from_value(plan)?;
    let todo: Option<Vec<RebaseEntry>> = serde_wasm_bindgen::from_value(todo)?;
    git_actions::validate_rebase_todo(&plan, todo.as_deref().unwrap_or_default())
        .map_err(|error| JsError::new(&error))
}
