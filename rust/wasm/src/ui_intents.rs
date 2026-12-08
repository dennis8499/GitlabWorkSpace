#[cfg(feature = "host")]
use gitlab_workspace_core::ui_intents::{HostIntents, Values};
use gitlab_workspace_core::ui_intents::{IntentResult, SelectionIntents};
use serde::Serialize;
use serde_wasm_bindgen::{Serializer, from_value};
use wasm_bindgen::prelude::*;

fn to_wire(value: impl Serialize) -> Result<JsValue, JsError> {
    Ok(value.serialize(&Serializer::new().serialize_maps_as_objects(true))?)
}

#[cfg(feature = "host")]
#[derive(Default)]
#[wasm_bindgen]
pub struct HostUiIntentState(HostIntents);

#[cfg(feature = "host")]
#[wasm_bindgen]
impl HostUiIntentState {
    #[wasm_bindgen(constructor)]
    pub fn new() -> Self {
        Self::default()
    }

    #[wasm_bindgen(getter)]
    pub fn generation(&self) -> f64 {
        self.0.generation() as f64
    }

    pub fn register(&mut self, field: JsValue, metadata: JsValue) -> Result<JsValue, JsError> {
        to_wire(self.0.register(from_value(field)?, from_value(metadata)?))
    }

    pub fn current(&self, field: JsValue, serial: f64) -> Result<bool, JsError> {
        Ok(self.0.current(from_value(field)?, serial as u64))
    }

    pub fn navigate(&mut self, values: JsValue) -> Result<f64, JsError> {
        let values: Values = from_value(values)?;
        Ok(self.0.navigate(values.into_keys()) as f64)
    }
}

#[wasm_bindgen]
pub struct UiSelectionState(SelectionIntents);

#[wasm_bindgen]
impl UiSelectionState {
    #[wasm_bindgen(constructor)]
    pub fn new(initial: JsValue, view_id: String) -> Result<Self, JsError> {
        Ok(Self(SelectionIntents::new(from_value(initial)?, view_id)))
    }

    #[wasm_bindgen(getter, js_name = hostGeneration)]
    pub fn host_generation(&self) -> f64 {
        self.0.generation() as f64
    }

    pub fn begin(&mut self, field: JsValue) -> Result<JsValue, JsError> {
        to_wire(self.0.begin(from_value(field)?))
    }

    pub fn snapshot(
        &mut self,
        values: JsValue,
        generation: Option<f64>,
        session_id: Option<String>,
    ) -> Result<JsValue, JsError> {
        to_wire(self.0.snapshot(
            from_value(values)?,
            generation.map(|id| id as u64),
            session_id,
        ))
    }

    pub fn result(&mut self, message: JsValue) -> Result<JsValue, JsError> {
        let message: IntentResult = from_value(message)?;
        to_wire(self.0.result(message))
    }

    pub fn blocked(&mut self, field: JsValue, id: JsValue) -> Result<JsValue, JsError> {
        to_wire(self.0.blocked(from_value(field)?, from_value(id)?))
    }

    pub fn navigate(
        &mut self,
        generation: f64,
        values: JsValue,
        session_id: Option<String>,
    ) -> Result<JsValue, JsError> {
        to_wire(
            self.0
                .navigate(generation as u64, from_value(values)?, session_id),
        )
    }

    pub fn reset(&mut self) {
        self.0.reset();
    }
}
