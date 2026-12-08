use gitlab_workspace_core::read_cache::ReadCache;
use js_sys::{Array, JsString};
use wasm_bindgen::prelude::*;

#[wasm_bindgen]
pub struct GitLabReadValues(ReadCache<JsString, JsValue>);

#[wasm_bindgen]
impl GitLabReadValues {
    #[wasm_bindgen(constructor)]
    pub fn new(capacity: f64, max_bytes: f64) -> Result<Self, JsValue> {
        if !js_sys::Number::is_safe_integer(&JsValue::from(capacity))
            || !js_sys::Number::is_safe_integer(&JsValue::from(max_bytes))
            || capacity < 1.0
            || max_bytes < 1.0
        {
            return Err(
                js_sys::RangeError::new("Cache capacities must be positive integers.").into(),
            );
        }
        Ok(Self(ReadCache::new(capacity as usize, max_bytes as u64)))
    }

    pub fn get(&mut self, key: &JsString, now: f64) -> Option<Array> {
        let cached = self.0.get(key, now)?;
        Some(Array::of3(
            &cached.value,
            &JsValue::from(cached.fetched_at),
            &JsValue::from(cached.expires_at),
        ))
    }

    pub fn store(
        &mut self,
        key: JsString,
        value: JsValue,
        fetched_at: f64,
        lifetime_ms: f64,
        bytes: f64,
    ) {
        self.0
            .store(key, value, fetched_at, lifetime_ms, bytes as u64);
    }

    pub fn delete(&mut self, key: &JsString) {
        self.0.delete(key);
    }

    pub fn expire(&mut self, now: f64) {
        self.0.expire(now);
    }

    pub fn keys(&self) -> Box<[JsValue]> {
        self.0.keys().map(|key| key.clone().into()).collect()
    }

    pub fn clear(&mut self) {
        self.0.clear();
    }
}
