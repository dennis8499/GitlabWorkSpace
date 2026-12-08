use gitlab_workspace_core::issue_graph_layout::{self, Layout};
use wasm_bindgen::prelude::*;

#[wasm_bindgen(js_name = initialPositions)]
pub fn initial_positions(width: f64, height: f64, count: usize) -> Vec<f32> {
    issue_graph_layout::initial_positions(width, height, count)
}

#[wasm_bindgen]
pub struct IssueGraphLayout(Layout);

#[wasm_bindgen]
impl IssueGraphLayout {
    #[wasm_bindgen(constructor)]
    pub fn new(nodes: JsValue, edges: JsValue, width: f64, height: f64) -> Result<Self, JsError> {
        Ok(Self(Layout::new(
            serde_wasm_bindgen::from_value(nodes)?,
            serde_wasm_bindgen::from_value(edges)?,
            width,
            height,
        )))
    }

    pub fn tick(&mut self) -> bool {
        self.0.tick()
    }

    pub fn wake(&mut self) {
        self.0.wake();
    }

    pub fn pin(&mut self, id: &str, x: f64, y: f64, release: bool) {
        self.0.pin(id, x, y, release);
    }

    pub fn reset(&mut self) {
        self.0.reset();
    }

    pub fn positions(&self) -> Vec<f32> {
        self.0.positions()
    }
}
