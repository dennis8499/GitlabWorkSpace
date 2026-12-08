use js_sys::{Array, JsString, Number, Object, Reflect};
use serde::Deserialize;
use std::collections::BTreeMap;
use wasm_bindgen::{JsCast, prelude::*};

type Shape = BTreeMap<String, Rule>;

#[derive(Deserialize)]
#[serde(tag = "kind", rename_all = "camelCase")]
enum Rule {
    String {
        min: u32,
        max: u32,
    },
    Boolean,
    Integer,
    Id,
    OperationId,
    Optional {
        rule: Box<Rule>,
    },
    Nullable {
        rule: Box<Rule>,
    },
    DefaultObject {
        rule: Box<Rule>,
    },
    One {
        values: Vec<String>,
    },
    Any {
        rules: Vec<Rule>,
    },
    Array {
        rule: Box<Rule>,
        max: u32,
    },
    Object {
        fields: Shape,
    },
    Dictionary {
        rule: Box<Rule>,
        max: u32,
    },
    Variant {
        tag: String,
        schemas: BTreeMap<String, Shape>,
        common: Shape,
    },
}

fn field(value: &JsValue, name: &str) -> Result<JsValue, JsValue> {
    Reflect::get(value, &JsValue::from_str(name))
}

fn valid_string(value: &JsValue, min: u32, max: u32) -> bool {
    if !value.is_string() {
        return false;
    }
    let value = value.unchecked_ref::<JsString>();
    (min..=max).contains(&value.length()) && !value.includes("\0", 0)
}

#[wasm_bindgen]
pub struct WorkspaceRequestValidator {
    root: Rule,
    object_prototype: Object,
}

#[wasm_bindgen]
impl WorkspaceRequestValidator {
    #[wasm_bindgen(constructor)]
    pub fn new(rule: JsValue) -> Result<Self, JsError> {
        Ok(Self {
            root: serde_wasm_bindgen::from_value(rule)?,
            object_prototype: Object::get_prototype_of(&Object::new()),
        })
    }

    #[wasm_bindgen(js_name = isValid)]
    pub fn is_valid(&self, value: &JsValue) -> bool {
        self.check(&self.root, value).unwrap_or(false)
    }
}

impl WorkspaceRequestValidator {
    fn record<'a>(&self, value: &'a JsValue) -> Result<Option<&'a Object>, JsValue> {
        if !value.is_object() || value.is_null() || Array::is_array(value) {
            return Ok(None);
        }
        let prototype: JsValue = Reflect::get_prototype_of(value)?.into();
        let plain = prototype.is_null() || Object::is(&prototype, &self.object_prototype);
        Ok(plain.then(|| value.unchecked_ref()))
    }

    fn check(&self, rule: &Rule, value: &JsValue) -> Result<bool, JsValue> {
        Ok(match rule {
            Rule::String { min, max } => valid_string(value, *min, *max),
            Rule::Boolean => value.as_bool().is_some(),
            Rule::Integer => {
                Number::is_safe_integer(value) && value.as_f64().is_some_and(|n| n >= 0.0)
            }
            Rule::Id => Number::is_safe_integer(value) && value.as_f64().is_some_and(|n| n > 0.0),
            Rule::OperationId => {
                valid_string(value, 1, 100)
                    && value.as_string().is_some_and(|id| {
                        id.bytes()
                            .all(|character| character.is_ascii_alphanumeric() || character == b'-')
                    })
            }
            Rule::Optional { rule } => value.is_undefined() || self.check(rule, value)?,
            Rule::Nullable { rule } => value.is_null() || self.check(rule, value)?,
            Rule::DefaultObject { rule } if value.is_undefined() || value.is_null() => {
                self.check(rule, &Object::new())?
            }
            Rule::DefaultObject { rule } => self.check(rule, value)?,
            Rule::One { values } => value
                .as_string()
                .is_some_and(|value| values.contains(&value)),
            Rule::Any { rules } => {
                for rule in rules {
                    if self.check(rule, value)? {
                        return Ok(true);
                    }
                }
                false
            }
            Rule::Array { rule, max } => {
                if !Array::is_array(value) {
                    return Ok(false);
                }
                let array = value.unchecked_ref::<Array>();
                if array.length() > *max {
                    return Ok(false);
                }
                for index in 0..array.length() {
                    if Reflect::has(array, &JsValue::from(index))?
                        && !self.check(rule, &array.get(index))?
                    {
                        return Ok(false);
                    }
                }
                true
            }
            Rule::Object { fields } => {
                let Some(object) = self.record(value)? else {
                    return Ok(false);
                };
                self.check_shape(object, fields, None, None)?
            }
            Rule::Dictionary { rule, max } => {
                let Some(object) = self.record(value)? else {
                    return Ok(false);
                };
                let keys = Object::keys(object);
                if keys.length() > *max {
                    return Ok(false);
                }
                for key in keys.iter() {
                    if !valid_string(&key, 1, 160)
                        || key.as_string().is_some_and(|key| {
                            matches!(key.as_str(), "__proto__" | "constructor" | "prototype")
                        })
                        || !self.check(rule, &Reflect::get(object, &key)?)?
                    {
                        return Ok(false);
                    }
                }
                true
            }
            Rule::Variant {
                tag,
                schemas,
                common,
            } => {
                let Some(object) = self.record(value)? else {
                    return Ok(false);
                };
                let Some(fields) = field(object, tag)?
                    .as_string()
                    .and_then(|name| schemas.get(&name))
                else {
                    return Ok(false);
                };
                self.check_shape(object, fields, Some(common), Some(tag))?
            }
        })
    }

    fn check_shape(
        &self,
        value: &Object,
        shape: &Shape,
        common: Option<&Shape>,
        tag: Option<&str>,
    ) -> Result<bool, JsValue> {
        for key in Object::keys(value).iter().filter_map(|key| key.as_string()) {
            if Some(key.as_str()) != tag
                && !shape.contains_key(&key)
                && !common.is_some_and(|fields| fields.contains_key(&key))
            {
                return Ok(false);
            }
        }
        if let Some(common) = common {
            for (key, rule) in common {
                if !shape.contains_key(key) && !self.check(rule, &field(value, key)?)? {
                    return Ok(false);
                }
            }
        }
        for (key, rule) in shape {
            if !self.check(rule, &field(value, key)?)? {
                return Ok(false);
            }
        }
        Ok(true)
    }
}
