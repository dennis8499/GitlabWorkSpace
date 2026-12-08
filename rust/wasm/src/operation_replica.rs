use gitlab_workspace_core::operation_replica::{IncomingOperation, OperationReplica};
use js_sys::{Array, Object};
use serde::Serialize;
use serde_wasm_bindgen::{from_value, to_value};
use wasm_bindgen::{JsCast, prelude::*};

fn incoming(value: JsValue) -> Option<IncomingOperation> {
    if !value.is_object() || value.is_null() || Array::is_array(&value) {
        return None;
    }
    let state = from_value(value.clone()).ok()?;
    let object = value.unchecked_ref::<Object>();
    let fields = Object::keys(object)
        .iter()
        .filter_map(|key| key.as_string())
        .collect();
    Some(IncomingOperation { state, fields })
}

fn encode(value: impl Serialize) -> Result<JsValue, JsError> {
    Ok(to_value(&value)?)
}

#[derive(Default)]
#[wasm_bindgen]
pub struct OperationReplicaState(OperationReplica);

#[wasm_bindgen]
impl OperationReplicaState {
    #[wasm_bindgen(constructor)]
    pub fn new() -> Self {
        Self::default()
    }

    #[wasm_bindgen(getter, js_name = sessionId)]
    pub fn session_id(&self) -> Option<String> {
        self.0.session_id().map(str::to_owned)
    }

    #[wasm_bindgen(js_name = setScope)]
    pub fn set_scope(&mut self, scope: Option<String>, local_scope: Option<String>, now: f64) {
        self.0.set_scope(scope, local_scope, now);
    }

    #[wasm_bindgen(js_name = findCorrelation)]
    pub fn find_correlation(&self, id: &str) -> Option<String> {
        self.0
            .find_correlation(id)
            .map(|state| state.request_id.clone())
    }

    pub fn restore(&mut self, state: JsValue) -> Result<String, JsError> {
        Ok(self.0.restore(from_value(state)?))
    }

    pub fn dispatch(
        &mut self,
        state: JsValue,
        normalized_intent: &str,
    ) -> Result<JsValue, JsError> {
        encode(self.0.dispatch(from_value(state)?, normalized_intent))
    }

    #[wasm_bindgen(js_name = pendingIds)]
    pub fn pending_ids(&self) -> Result<JsValue, JsError> {
        encode(self.0.pending_ids())
    }

    pub fn dismiss(&mut self, id: &str) {
        self.0.dismiss(id);
    }

    pub fn finish(&mut self, id: &str, outcome: JsValue, now: f64) -> Result<(), JsError> {
        self.0.finish(id, from_value(outcome)?, now);
        Ok(())
    }

    pub fn receive(&mut self, value: JsValue) {
        if let Some(operation) = incoming(value) {
            self.0.receive(operation);
        }
    }

    pub fn reconcile(
        &mut self,
        session_id: String,
        revision: f64,
        operations: Array,
        missing: JsValue,
        now: f64,
    ) -> Result<(), JsError> {
        self.0.reconcile(
            session_id,
            revision as u64,
            operations.iter().filter_map(incoming).collect(),
            from_value::<Option<Vec<String>>>(missing)?.unwrap_or_default(),
            now,
        );
        Ok(())
    }

    #[wasm_bindgen(js_name = takeChanges)]
    pub fn take_changes(&mut self) -> Result<JsValue, JsError> {
        encode(self.0.take_changes())
    }
}
