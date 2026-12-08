use gitlab_workspace_core::accounts::{self, Account, AccountGroup, AccountIdentity, User};
use js_sys::{Array, Function, Reflect};
use serde::Serialize;
use serde_wasm_bindgen::{Serializer, from_value};
use wasm_bindgen::prelude::*;

fn encode(value: impl Serialize) -> Result<JsValue, JsError> {
    Ok(value.serialize(&Serializer::new().serialize_maps_as_objects(true))?)
}

#[wasm_bindgen(js_name = readGitLabAccounts)]
pub fn read_accounts(stored: JsValue, identify: &Function) -> Result<JsValue, JsError> {
    if !Array::is_array(&stored) {
        return encode(Vec::<Account>::new());
    }
    let accounts: Vec<_> = Array::from(&stored)
        .iter()
        .filter_map(|raw| {
            let identity: AccountIdentity = from_value(raw.clone()).ok()?;
            if !identity.valid() {
                return None;
            }
            let id = identify
                .call2(
                    &JsValue::UNDEFINED,
                    &JsValue::from_str(&identity.base_url),
                    &JsValue::from(identity.user_id),
                )
                .ok()?
                .as_string()?;
            if id != identity.id {
                return None;
            }
            let group = Reflect::get(&raw, &JsValue::from_str("group"))
                .ok()
                .and_then(|value| from_value::<AccountGroup>(value).ok())
                .filter(AccountGroup::valid);
            Some(Account { identity, group })
        })
        .collect();
    encode(accounts)
}

#[wasm_bindgen(js_name = validateGitLabAccountUser)]
pub fn validate_user(user: JsValue) -> Result<(), JsError> {
    if !from_value::<User>(user).is_ok_and(|user| accounts::positive_id(user.id)) {
        return Err(JsError::new("GitLab 回傳的帳號身分無效。"));
    }
    Ok(())
}

#[wasm_bindgen(js_name = saveGitLabAccount)]
pub fn save_account(
    previous: JsValue,
    id: String,
    base_url: String,
    user: JsValue,
) -> Result<JsValue, JsError> {
    encode(accounts::save(
        from_value(previous)?,
        id,
        base_url,
        from_value(user)?,
    ))
}

#[wasm_bindgen(js_name = changeGitLabAccounts)]
pub fn change_accounts(previous: JsValue, change: JsValue) -> Result<JsValue, JsError> {
    encode(accounts::apply_change(
        from_value(previous)?,
        from_value(change)?,
    ))
}

#[wasm_bindgen(js_name = legacyGitLabIdentity)]
pub fn legacy_identity(known_id: JsValue, network: bool) -> Result<JsValue, JsError> {
    encode(accounts::legacy_identity(known_id.as_f64(), network))
}

#[wasm_bindgen(js_name = observeGitLabConnection)]
pub fn observe_connection(error: JsValue) -> Option<String> {
    let failed = error.is_truthy();
    let property = |field| {
        if error.is_object() {
            Reflect::get(&error, &JsValue::from_str(field)).unwrap_or(JsValue::UNDEFINED)
        } else {
            JsValue::UNDEFINED
        }
    };
    let cancelled = property("name") == JsValue::from_str("AbortError");
    accounts::observe_connection(failed, cancelled, property("status").as_f64()).map(str::to_owned)
}
