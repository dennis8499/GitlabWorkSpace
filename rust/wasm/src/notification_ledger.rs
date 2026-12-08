use gitlab_workspace_core::notifications::NotificationLedger;
use serde_wasm_bindgen::{from_value, to_value};
use wasm_bindgen::prelude::*;

#[wasm_bindgen]
pub struct HostNotificationState(NotificationLedger);

#[wasm_bindgen]
impl HostNotificationState {
    #[wasm_bindgen(constructor)]
    pub fn new(session_id: String) -> Self {
        Self(NotificationLedger::new(session_id))
    }

    #[wasm_bindgen(js_name = discardAll)]
    pub fn discard_all(&mut self) {
        self.0.discard_all();
    }

    #[wasm_bindgen(getter, js_name = unreadCount)]
    pub fn unread_count(&self) -> usize {
        self.0.unread_count()
    }

    pub fn snapshot(&self) -> Result<JsValue, JsError> {
        Ok(to_value(&self.0.snapshot())?)
    }

    #[wasm_bindgen(js_name = containsOperation)]
    pub fn contains_operation(&self, id: &str) -> bool {
        self.0.contains_operation(id)
    }

    pub fn publish(&mut self, input: JsValue, now: f64) -> Result<bool, JsError> {
        Ok(self.0.publish(from_value(input)?, now))
    }

    #[wasm_bindgen(js_name = updateState)]
    pub fn update_state(&mut self, key: String, signature: Option<String>) -> bool {
        self.0.update_state(key, signature)
    }

    #[wasm_bindgen(js_name = recordOperation)]
    pub fn record_operation(
        &mut self,
        operation: JsValue,
        signature: String,
    ) -> Result<JsValue, JsError> {
        Ok(to_value(
            &self.0.record_operation(from_value(operation)?, signature),
        )?)
    }

    #[wasm_bindgen(js_name = markRead)]
    pub fn mark_read(&mut self, ids: JsValue, revision: Option<f64>) -> Result<bool, JsError> {
        Ok(self
            .0
            .mark_read(from_value(ids)?, revision.map(|value| value as u64)))
    }

    pub fn remove(&mut self, id: &str) -> bool {
        self.0.remove(id)
    }

    pub fn clear(&mut self, revision: f64) -> bool {
        self.0.clear(revision as u64)
    }
}
