use gitlab_workspace_core::time::{self, Entry, Tick, TimerLedger};
use wasm_bindgen::prelude::*;

#[wasm_bindgen(js_name = parseTimeEntryDuration)]
pub fn parse_time_entry_duration(input: &str) -> Result<f64, JsError> {
    time::parse_duration(input).map_err(JsError::new)
}

#[wasm_bindgen(js_name = gitLabDuration)]
pub fn gitlab_duration(seconds: JsValue) -> Result<String, JsError> {
    time::gitlab_duration(seconds.as_f64().unwrap_or(f64::NAN)).map_err(JsError::new)
}

fn entry_result(result: Result<Entry, &'static str>) -> Result<JsValue, JsError> {
    Ok(serde_wasm_bindgen::to_value(
        &result.map_err(JsError::new)?,
    )?)
}

#[wasm_bindgen]
#[derive(Default)]
pub struct IssueTimerState(TimerLedger);

#[wasm_bindgen]
impl IssueTimerState {
    #[wasm_bindgen(constructor)]
    pub fn new() -> Self {
        Self::default()
    }

    pub fn restore(&mut self, entries: JsValue, now: f64) -> Result<bool, JsError> {
        Ok(self
            .0
            .restore(serde_wasm_bindgen::from_value(entries)?, now))
    }

    pub fn clear(&mut self) {
        self.0 = TimerLedger::default();
    }

    pub fn list(&self) -> Result<JsValue, JsError> {
        Ok(serde_wasm_bindgen::to_value(&self.0.entries)?)
    }

    pub fn tick(&mut self, now: f64) -> String {
        match self.0.tick(now) {
            Tick::Unchanged => "unchanged",
            Tick::Changed => "changed",
            Tick::Persist => "persist",
        }
        .to_owned()
    }

    #[wasm_bindgen(js_name = markSaved)]
    pub fn mark_saved(&mut self, now: f64) {
        self.0.last_save_at = now;
    }

    #[wasm_bindgen(js_name = requireCapacity)]
    pub fn require_capacity(&self) -> Result<(), JsError> {
        self.0.require_capacity().map_err(JsError::new)
    }

    pub fn add(&mut self, entry: JsValue) -> Result<JsValue, JsError> {
        entry_result(self.0.add(serde_wasm_bindgen::from_value(entry)?))
    }

    pub fn pause(&mut self, id: &str, now: f64) -> Result<JsValue, JsError> {
        entry_result(self.0.pause(id, now))
    }

    pub fn resume(&mut self, id: &str, now: f64) -> Result<JsValue, JsError> {
        entry_result(self.0.resume(id, now))
    }

    pub fn stop(&mut self, id: &str, now: f64) -> Result<JsValue, JsError> {
        entry_result(self.0.stop(id, now))
    }

    #[wasm_bindgen(js_name = requireEditable)]
    pub fn require_editable(&self, id: &str) -> Result<(), JsError> {
        self.0.require_editable(id).map_err(JsError::new)
    }

    pub fn edit(
        &mut self,
        id: &str,
        elapsed: f64,
        summary: String,
        spent_at: Option<String>,
        now: f64,
    ) -> Result<JsValue, JsError> {
        entry_result(self.0.edit(id, elapsed, summary, spent_at, now))
    }

    #[wasm_bindgen(js_name = beginSubmission)]
    pub fn begin_submission(&mut self, id: &str, now: f64) -> Result<JsValue, JsError> {
        entry_result(self.0.begin_submission(id, now))
    }

    #[wasm_bindgen(js_name = cancelUnsavedSubmission)]
    pub fn cancel_unsaved_submission(&mut self, id: &str, error: String) {
        self.0.cancel_unsaved_submission(id, error);
    }

    #[wasm_bindgen(js_name = finishSubmission)]
    pub fn finish_submission(
        &mut self,
        id: &str,
        outcome: JsValue,
        error: Option<String>,
        now: f64,
    ) -> Result<JsValue, JsError> {
        entry_result(self.0.finish_submission(
            id,
            serde_wasm_bindgen::from_value(outcome)?,
            error,
            now,
        ))
    }

    pub fn acknowledge(&mut self, id: &str, now: f64) -> Result<(), JsError> {
        self.0.acknowledge(id, now).map_err(JsError::new)
    }
}
