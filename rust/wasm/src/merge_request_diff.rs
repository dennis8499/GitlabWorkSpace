use gitlab_workspace_core::merge_request_diff::{self, DiffReferences, Version};
use wasm_bindgen::prelude::*;

#[wasm_bindgen(js_name = mergeRequestVersionMatches)]
pub fn merge_request_version_matches(value: JsValue, expected: JsValue, id: Option<f64>) -> bool {
    let (Ok(version), Ok(expected)): (Result<Version, _>, Result<DiffReferences, _>) = (
        serde_wasm_bindgen::from_value(value),
        serde_wasm_bindgen::from_value(expected),
    ) else {
        return false;
    };
    merge_request_diff::version_matches(&version, &expected, id)
}

#[wasm_bindgen(js_name = mergeRequestDiffComplete)]
pub fn merge_request_diff_complete(state: JsValue, real_size: JsValue, changes: u32) -> bool {
    let size = real_size
        .as_string()
        .or_else(|| real_size.as_f64().map(|size| size.to_string()));
    merge_request_diff::diff_complete(state.as_string().as_deref(), size.as_deref(), changes)
}
