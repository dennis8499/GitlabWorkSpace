use gitlab_workspace_core::operations::{Effect, OperationLedger};
use serde::Serialize;
use serde_wasm_bindgen::{from_value, to_value};
use wasm_bindgen::prelude::*;

fn encode(value: impl Serialize) -> Result<JsValue, JsError> {
    Ok(to_value(&value)?)
}

#[wasm_bindgen]
pub struct HostOperationState(OperationLedger);

#[wasm_bindgen]
impl HostOperationState {
    #[wasm_bindgen(constructor)]
    pub fn new(session_id: String) -> Self {
        Self(OperationLedger::new(session_id))
    }

    #[wasm_bindgen(getter)]
    pub fn revision(&self) -> f64 {
        self.0.revision() as f64
    }

    pub fn get(&self, id: &str) -> Result<JsValue, JsError> {
        encode(self.0.get(id))
    }

    pub fn reserve(&mut self, operation: JsValue) -> Result<JsValue, JsError> {
        encode(self.0.reserve(from_value(operation)?))
    }

    #[wasm_bindgen(js_name = restoreReceipt)]
    pub fn restore_receipt(&mut self, id: &str, receipt: JsValue) -> Result<JsValue, JsError> {
        encode(self.0.restore_receipt(id, from_value(receipt)?))
    }

    pub fn admit(&mut self, id: &str, store_failed: bool, now: f64) -> Result<JsValue, JsError> {
        encode(self.0.admit(id, store_failed, now))
    }

    pub fn note(&mut self, id: &str, outcome: JsValue) -> Result<(), JsError> {
        self.0.note(id, from_value(outcome)?);
        Ok(())
    }

    pub fn progress(&mut self, id: &str, update: JsValue) -> Result<JsValue, JsError> {
        encode(self.0.progress(id, from_value(update)?))
    }

    pub fn finish(&mut self, id: &str, outcome: JsValue, now: f64) -> Result<JsValue, JsError> {
        encode(self.0.finish(id, from_value(outcome)?, now))
    }

    pub fn fail(
        &mut self,
        id: &str,
        error: String,
        effect: JsValue,
        cancelled: bool,
        now: f64,
    ) -> Result<JsValue, JsError> {
        let effect = from_value::<Effect>(effect).ok();
        encode(self.0.fail(id, error, effect, cancelled, now))
    }

    pub fn resolve(&mut self, id: &str, outcome: JsValue, now: f64) -> Result<JsValue, JsError> {
        encode(self.0.resolve(id, from_value(outcome)?, now))
    }

    pub fn recover(
        &mut self,
        state: JsValue,
        outcome: JsValue,
        now: f64,
    ) -> Result<JsValue, JsError> {
        encode(
            self.0
                .recover(from_value(state)?, from_value(outcome)?, now),
        )
    }

    pub fn receipt(&self, id: &str) -> Result<JsValue, JsError> {
        encode(self.0.receipt(id))
    }

    #[wasm_bindgen(js_name = markSaved)]
    pub fn mark_saved(&mut self, id: String) {
        self.0.mark_saved(id);
    }

    #[wasm_bindgen(js_name = retirementCandidates)]
    pub fn retirement_candidates(&self, limit: f64) -> Result<JsValue, JsError> {
        encode(self.0.retirement_candidates(limit as usize))
    }

    pub fn retire(&mut self, id: &str, revision: Option<f64>, keep_receipt: bool) {
        self.0
            .retire(id, revision.map(|revision| revision as u64), keep_receipt);
    }

    pub fn list(&self, scope: Option<String>) -> Result<JsValue, JsError> {
        encode(self.0.list(scope.as_deref()))
    }

    pub fn snapshot(
        &self,
        scope: Option<String>,
        requested: JsValue,
        stored: JsValue,
    ) -> Result<JsValue, JsError> {
        encode(self.0.snapshot(
            scope.as_deref(),
            from_value(requested)?,
            if stored.is_undefined() {
                Default::default()
            } else {
                from_value(stored)?
            },
        ))
    }
}
