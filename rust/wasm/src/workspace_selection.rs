use gitlab_workspace_core::{issue_graph_selection, repository_selection};
use wasm_bindgen::prelude::*;

#[wasm_bindgen(js_name = selectIssueGraphIndices)]
pub fn select_issue_graph_indices(
    nodes: JsValue,
    edges: JsValue,
    matching: JsValue,
    board_id: Option<f64>,
) -> Result<JsValue, JsError> {
    IssueGraphSelectionIndex::new(nodes, edges)?.select(matching, board_id)
}

#[wasm_bindgen]
pub struct IssueGraphSelectionIndex {
    nodes: Vec<issue_graph_selection::Node>,
    edges: Vec<issue_graph_selection::Edge>,
}

#[wasm_bindgen]
impl IssueGraphSelectionIndex {
    #[wasm_bindgen(constructor)]
    pub fn new(nodes: JsValue, edges: JsValue) -> Result<Self, JsError> {
        Ok(Self {
            nodes: serde_wasm_bindgen::from_value(nodes)?,
            edges: serde_wasm_bindgen::from_value(edges)?,
        })
    }

    pub fn select(&self, matching: JsValue, board_id: Option<f64>) -> Result<JsValue, JsError> {
        let matching: Vec<String> = serde_wasm_bindgen::from_value(matching)?;
        let selected = issue_graph_selection::select(
            &self.nodes,
            &self.edges,
            &matching,
            board_id.map(|id| id as u64),
        );
        Ok(serde_wasm_bindgen::to_value(&selected)?)
    }
}

#[wasm_bindgen(js_name = reconcileProjectSelection)]
pub fn reconcile_project_selection(selected: &[f64], available: &[f64]) -> Vec<f64> {
    repository_selection::reconcile(selected, available)
}

#[wasm_bindgen(js_name = toggleProjectSelection)]
pub fn toggle_project_selection(selected: &[f64], projects: &[f64], checked: bool) -> Vec<f64> {
    repository_selection::toggle(selected, projects, checked)
}
