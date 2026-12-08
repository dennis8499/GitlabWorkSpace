#[cfg(feature = "host")]
use gitlab_workspace_core::workflow_actions::ReviewState;
use gitlab_workspace_core::workflow_actions::{self, AutoBuild, Entry, EntryRequest};
use wasm_bindgen::prelude::*;

#[wasm_bindgen(js_name = bmadAutoBuildIssue)]
pub fn bmad_auto_build_issue(state: JsValue) -> Result<Option<String>, JsError> {
    let state: Option<AutoBuild> = serde_wasm_bindgen::from_value(state)?;
    Ok(workflow_actions::auto_build_issue(state.as_ref()).map(str::to_owned))
}

#[wasm_bindgen(js_name = bmadEntrySkills)]
pub fn bmad_entry_skills(installed: JsValue, candidates: JsValue) -> Result<JsValue, JsError> {
    let installed: Vec<String> = serde_wasm_bindgen::from_value(installed)?;
    let candidates: Vec<String> = serde_wasm_bindgen::from_value(candidates)?;
    Ok(serde_wasm_bindgen::to_value(
        &workflow_actions::entry_skills(&installed, &candidates),
    )?)
}

#[wasm_bindgen(js_name = bmadRequestSkill)]
pub fn bmad_request_skill(
    installed: JsValue,
    entry: JsValue,
    request: JsValue,
    auto_build: JsValue,
) -> Result<String, JsError> {
    let installed: Vec<String> = serde_wasm_bindgen::from_value(installed)?;
    let entry: Option<Entry> = serde_wasm_bindgen::from_value(entry)?;
    let request: EntryRequest = serde_wasm_bindgen::from_value(request)?;
    let auto_build: Option<AutoBuild> = serde_wasm_bindgen::from_value(auto_build)?;
    workflow_actions::request_skill(&installed, entry, request, auto_build.as_ref())
        .map_err(|error| JsError::new(&error))
}

#[cfg(feature = "host")]
#[wasm_bindgen(js_name = reviewSessionActions)]
pub fn review_session_actions(session: JsValue, cleanup_retry: bool) -> Result<JsValue, JsError> {
    let state: ReviewState = serde_wasm_bindgen::from_value(session)?;
    Ok(serde_wasm_bindgen::to_value(
        &workflow_actions::review_actions(&state, cleanup_retry),
    )?)
}

#[cfg(feature = "host")]
#[wasm_bindgen(js_name = canRetryPrivateRefs)]
pub fn can_retry_private_refs(session: JsValue, supported: bool) -> Result<bool, JsError> {
    let state: ReviewState = serde_wasm_bindgen::from_value(session)?;
    Ok(workflow_actions::retry_private_refs(&state, supported))
}

#[cfg(feature = "host")]
#[wasm_bindgen(js_name = canResetCodexRun)]
pub fn can_reset_codex_run(state: &str) -> bool {
    workflow_actions::can_reset_codex_run(state)
}
