use gitlab_workspace_core::issue_drafts;
use wasm_bindgen::prelude::*;

#[wasm_bindgen(js_name = parseIssueDraftBundle)]
pub fn parse_issue_draft_bundle(input: &str) -> Result<JsValue, JsError> {
    if input.len() > issue_drafts::MAX_BUNDLE_BYTES {
        return Err(JsError::new(issue_drafts::BUNDLE_TOO_LARGE));
    }
    let parsed = js_sys::JSON::parse(input)
        .map_err(|_| JsError::new("JSON 格式無效，請使用 IssueDraftBundle/v1。"))?;
    let raw = serde_wasm_bindgen::from_value(parsed)
        .map_err(|_| JsError::new("草稿內容必須是一個 JSON 物件。"))?;
    let bundle = issue_drafts::parse(raw).map_err(|error| JsError::new(&error))?;
    Ok(serde_wasm_bindgen::to_value(&bundle)?)
}

#[wasm_bindgen(js_name = buildIssueDraftDescription)]
pub fn build_issue_draft_description(analysis_id: &str, draft: JsValue) -> Result<String, JsError> {
    let draft = serde_wasm_bindgen::from_value(draft)?;
    issue_drafts::description(analysis_id, &draft).map_err(JsError::new)
}

#[wasm_bindgen(js_name = containsIssueDraftMarker)]
pub fn contains_issue_draft_marker(
    description: Option<String>,
    analysis_id: &str,
    draft_id: &str,
) -> bool {
    description.is_some_and(|description| {
        issue_drafts::first_marker_matches(&description, analysis_id, draft_id)
    })
}

#[wasm_bindgen(js_name = issueDraftPathMatches)]
pub fn issue_draft_path_matches(path: &str, project_path: &str) -> bool {
    issue_drafts::project_path_matches(path, project_path)
}
