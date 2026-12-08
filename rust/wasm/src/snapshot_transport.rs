#[cfg(feature = "host")]
use js_sys::Function;
use js_sys::{Array, Object, Reflect};
use std::collections::HashSet;
use wasm_bindgen::{JsCast, prelude::*};

fn get(object: &JsValue, key: &str) -> Result<JsValue, JsValue> {
    Reflect::get(object, &JsValue::from_str(key))
}

fn set(object: &Object, key: &str, value: &JsValue) -> Result<(), JsValue> {
    Reflect::set(object, &JsValue::from_str(key), value).map(|_| ())
}

#[cfg(feature = "web")]
fn snapshot_object(value: JsValue) -> Result<Object, JsValue> {
    if value.is_object() && !value.is_null() && !Array::is_array(&value) {
        return Ok(value.unchecked_into());
    }
    Err(js_sys::TypeError::new("Expected a workspace snapshot object.").into())
}

#[cfg(feature = "host")]
fn fields(object: &Object) -> impl Iterator<Item = String> {
    Object::keys(object)
        .iter()
        .filter_map(|key| key.as_string())
        .collect::<Vec<_>>()
        .into_iter()
}

// Identity is cheap for large collections. Compare rebuilt metadata only when
// the snapshots do not already share the same reference.
#[cfg(feature = "host")]
fn same(left: &JsValue, right: &JsValue) -> Result<bool, JsValue> {
    if Object::is(left, right) {
        return Ok(true);
    }
    if left.is_null() || right.is_null() || !left.is_object() || !right.is_object() {
        return Ok(false);
    }
    if Array::is_array(left) || Array::is_array(right) {
        let (Some(left), Some(right)) = (left.dyn_ref::<Array>(), right.dyn_ref::<Array>()) else {
            return Ok(false);
        };
        if left.length() != right.length() {
            return Ok(false);
        }
        for index in 0..left.length() {
            if Reflect::has(left, &JsValue::from(index))?
                && !same(&left.get(index), &right.get(index))?
            {
                return Ok(false);
            }
        }
        return Ok(true);
    }
    let (left, right) = (
        left.unchecked_ref::<Object>(),
        right.unchecked_ref::<Object>(),
    );
    let keys = Object::keys(left);
    if keys.length() != Object::keys(right).length() {
        return Ok(false);
    }
    for key in keys.iter() {
        if !Object::has_own(right, &key)
            || !same(&Reflect::get(left, &key)?, &Reflect::get(right, &key)?)?
        {
            return Ok(false);
        }
    }
    Ok(true)
}

#[cfg(feature = "host")]
#[wasm_bindgen]
pub struct SnapshotStream {
    new_id: Function,
    id: JsValue,
    version: f64,
    scope: Option<String>,
    previous: Option<Object>,
}

#[cfg(feature = "host")]
#[wasm_bindgen]
impl SnapshotStream {
    #[wasm_bindgen(constructor)]
    pub fn new(new_id: Function) -> Result<Self, JsValue> {
        let id = new_id.call0(&JsValue::UNDEFINED)?;
        Ok(Self {
            new_id,
            id,
            version: 0.0,
            scope: None,
            previous: None,
        })
    }

    pub fn reset(&mut self) -> Result<(), JsValue> {
        self.id = self.new_id.call0(&JsValue::UNDEFINED)?;
        self.version = 0.0;
        self.scope = None;
        self.previous = None;
        Ok(())
    }

    pub fn next(&mut self, mut snapshot: Object, scope: String) -> Result<JsValue, JsValue> {
        if self.previous.is_some() && self.scope.as_ref() != Some(&scope) {
            self.reset()?;
        }
        let Some(previous) = &self.previous else {
            let message = self.message("snapshot", &scope)?;
            set(&message, "snapshot", &snapshot)?;
            self.previous = Some(snapshot);
            self.scope = Some(scope);
            self.version += 1.0;
            return Ok(message.into());
        };

        // Graph updates have their own stream. Omitting the graph from an
        // otherwise independent update must not erase it.
        let previous_graph = get(previous, "issueGraph")?;
        if previous_graph.is_truthy() && get(&snapshot, "issueGraph")?.is_undefined() {
            snapshot = Object::assign(&Object::new(), &snapshot);
            set(&snapshot, "issueGraph", &previous_graph)?;
        }
        let graph = get(&snapshot, "issueGraph")?;
        let changes = Object::new();
        let cleared = Array::new();
        let mut seen = HashSet::new();
        for key in fields(previous).chain(fields(&snapshot)) {
            if !seen.insert(key.clone())
                || (key == "issueGraph" && previous_graph.is_truthy() && graph.is_truthy())
            {
                continue;
            }
            let value = get(&snapshot, &key)?;
            if same(&get(previous, &key)?, &value)? {
                continue;
            }
            if value.is_undefined() {
                cleared.push(&JsValue::from(key));
            } else {
                set(&changes, &key, &value)?;
            }
        }

        self.previous = Some(snapshot);
        if Object::keys(&changes).length() == 0 && cleared.length() == 0 {
            return Ok(JsValue::UNDEFINED);
        }
        let message = self.message("snapshotPatch", &scope)?;
        set(&message, "baseVersion", &JsValue::from(self.version))?;
        set(&message, "changes", &changes)?;
        set(&message, "cleared", &cleared)?;
        self.version += 1.0;
        Ok(message.into())
    }
}

#[cfg(feature = "web")]
struct ReceivedSnapshot {
    id: String,
    scope: String,
    version: f64,
    snapshot: Object,
}

#[cfg(feature = "web")]
#[wasm_bindgen]
#[derive(Default)]
pub struct SnapshotReceiver {
    current: Option<ReceivedSnapshot>,
    retired: HashSet<String>,
    resync_requested: bool,
}

#[cfg(feature = "web")]
#[wasm_bindgen]
impl SnapshotReceiver {
    #[wasm_bindgen(constructor)]
    pub fn new() -> Self {
        Self::default()
    }

    /// Returns a full snapshot, a request to resync, or undefined for an obsolete message.
    pub fn receive(&mut self, mut message: Object) -> Result<JsValue, JsValue> {
        let kind = get(&message, "type")?;
        let id = get(&message, "streamId")?
            .as_string()
            .filter(|id| !id.is_empty());
        if id.as_ref().is_some_and(|id| self.retired.contains(id)) {
            return Ok(JsValue::UNDEFINED);
        }
        let scope = get(&message, "scope")?
            .as_string()
            .filter(|scope| !scope.is_empty());
        let version = get(&message, "version")?.as_f64();
        let same_stream = self.current.as_ref().filter(|current| {
            Some(&current.id) == id.as_ref() && Some(&current.scope) == scope.as_ref()
        });

        if kind.as_string().as_deref() == Some("snapshotPatch") {
            let base_version = get(&message, "baseVersion")?.as_f64();
            if same_stream
                .is_some_and(|current| version.is_some_and(|version| version <= current.version))
            {
                return Ok(JsValue::UNDEFINED);
            }
            let Some(current) = same_stream.filter(|current| {
                base_version == Some(current.version)
                    && version.is_some_and(|version| version > current.version)
            }) else {
                if self.resync_requested {
                    return Ok(JsValue::UNDEFINED);
                }
                self.resync_requested = true;
                let resync = Object::new();
                set(&resync, "type", &JsValue::from_str("resyncWorkspace"))?;
                return Ok(resync.into());
            };

            let snapshot = Object::assign(&Object::new(), &current.snapshot);
            Object::assign(&snapshot, &snapshot_object(get(&message, "changes")?)?);
            let cleared = get(&message, "cleared")?;
            if !Array::is_array(&cleared) {
                return Err(js_sys::TypeError::new(
                    "Expected an array of cleared snapshot fields.",
                )
                .into());
            }
            for key in cleared.unchecked_into::<Array>().iter() {
                Reflect::delete_property(&snapshot, &key)?;
            }
            let full = Object::new();
            set(&full, "type", &JsValue::from_str("snapshot"))?;
            set(&full, "snapshot", &snapshot)?;
            for field in ["streamId", "scope", "version"] {
                set(&full, field, &get(&message, field)?)?;
            }
            message = full;
        }
        if same_stream
            .is_some_and(|current| version.is_some_and(|version| version < current.version))
        {
            return Ok(JsValue::UNDEFINED);
        }
        let snapshot = snapshot_object(get(&message, "snapshot")?)?;
        self.current = match (id, scope, version) {
            (Some(id), Some(scope), Some(version)) => {
                if let Some(current) = self.current.take().filter(|current| current.id != id) {
                    self.retired.insert(current.id);
                }
                Some(ReceivedSnapshot {
                    id,
                    scope,
                    version,
                    snapshot,
                })
            }
            _ => None,
        };
        self.resync_requested = false;
        Ok(message.into())
    }
}

#[cfg(feature = "host")]
impl SnapshotStream {
    fn message(&self, kind: &str, scope: &str) -> Result<Object, JsValue> {
        let message = Object::new();
        set(&message, "type", &JsValue::from_str(kind))?;
        set(&message, "streamId", &self.id)?;
        set(&message, "scope", &JsValue::from_str(scope))?;
        set(&message, "version", &JsValue::from(self.version + 1.0))?;
        Ok(message)
    }
}
