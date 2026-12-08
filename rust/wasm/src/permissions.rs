use gitlab_workspace_core::permissions::{self, MergeFacts, MergeRequestState};
use js_sys::Reflect;
use wasm_bindgen::prelude::*;

// Missing and unexpected GitLab fields carry no permission proof.
fn property(value: &JsValue, key: &str) -> JsValue {
    if value.is_object() {
        Reflect::get(value, &JsValue::from_str(key)).unwrap_or(JsValue::UNDEFINED)
    } else {
        JsValue::UNDEFINED
    }
}

#[wasm_bindgen(js_name = gitLabNamespaceInGroup)]
pub fn namespace_in_group(namespace: JsValue, group: JsValue) -> bool {
    namespace
        .as_string()
        .zip(group.as_string())
        .is_some_and(|(namespace, group)| permissions::namespace_in_group(&namespace, &group))
}

#[wasm_bindgen(js_name = issueDeleteAvailability)]
pub fn issue_delete_availability(project: JsValue, user: JsValue) -> Result<JsValue, JsError> {
    let owner = property(&project, "owner");
    let permissions = property(&project, "permissions");
    let levels = ["project_access", "group_access"]
        .map(|kind| property(&property(&permissions, kind), "access_level").as_f64());
    let result = permissions::delete_issue(
        property(&owner, "id").as_f64(),
        property(&user, "id").as_f64(),
        levels,
        property(&user, "is_admin").as_bool(),
    );
    Ok(serde_wasm_bindgen::to_value(&result)?)
}

#[wasm_bindgen(js_name = mergeAvailability)]
pub fn merge_availability(request: JsValue, reviewed_sha: JsValue) -> Result<JsValue, JsError> {
    let state = property(&request, "state");
    let state = if state == JsValue::from_str("opened") {
        MergeRequestState::Opened
    } else if state.is_truthy() {
        MergeRequestState::Other
    } else {
        MergeRequestState::Unspecified
    };
    let status = property(&request, "detailed_merge_status").as_string();
    let head = property(&property(&request, "diff_refs"), "head_sha");
    let result = permissions::merge_request(MergeFacts {
        state,
        merged: property(&request, "merge_commit_sha").is_truthy(),
        can_merge: property(&property(&request, "user"), "can_merge").as_bool(),
        draft: property(&request, "draft").as_bool(),
        work_in_progress: property(&request, "work_in_progress").as_bool(),
        conflicts: property(&request, "has_conflicts").as_bool(),
        rebasing: property(&request, "rebase_in_progress").as_bool(),
        detailed_status: status.as_deref(),
        reviewed_head: reviewed_sha.is_truthy() && head == reviewed_sha,
    });
    Ok(serde_wasm_bindgen::to_value(&result)?)
}
