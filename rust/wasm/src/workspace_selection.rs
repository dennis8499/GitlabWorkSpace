use gitlab_workspace_core::{issue_graph_selection, repository_selection};
use wasm_bindgen::prelude::*;

#[wasm_bindgen(js_name = selectIssueGraphIndices)]
pub fn select_issue_graph_indices(
    nodes: JsValue,
    edges: JsValue,
    matching: JsValue,
    board_id: Option<f64>,
) -> Result<JsValue, JsError> {
    let nodes: Vec<issue_graph_selection::Node> = serde_wasm_bindgen::from_value(nodes)?;
    let edges: Vec<issue_graph_selection::Edge> = serde_wasm_bindgen::from_value(edges)?;
    let matching: Vec<String> = serde_wasm_bindgen::from_value(matching)?;
    let selected =
        issue_graph_selection::select(&nodes, &edges, &matching, board_id.map(|id| id as u64));
    Ok(serde_wasm_bindgen::to_value(&selected)?)
}

#[wasm_bindgen(js_name = reconcileProjectSelection)]
pub fn reconcile_project_selection(selected: &[f64], available: &[f64]) -> Vec<f64> {
    repository_selection::reconcile(selected, available)
}

#[wasm_bindgen(js_name = toggleProjectSelection)]
pub fn toggle_project_selection(selected: &[f64], projects: &[f64], checked: bool) -> Vec<f64> {
    repository_selection::toggle(selected, projects, checked)
}
