#![forbid(unsafe_code)]

use gitlab_workspace_core::navigation;
#[cfg(feature = "host")]
use gitlab_workspace_core::{git_actions, git_diff, git_graph, request_budget, workflow_kit};
use wasm_bindgen::prelude::*;

#[cfg(feature = "host")]
mod accounts;
#[cfg(feature = "host")]
mod git_write_policy;
#[cfg(feature = "host")]
mod gitlab_reads;
#[cfg(feature = "host")]
mod issue_drafts;
#[cfg(feature = "host")]
mod merge_request_diff;
#[cfg(feature = "host")]
mod notification_ledger;
#[cfg(feature = "host")]
mod operation_ledger;
mod operation_replica;
#[cfg(feature = "host")]
mod permissions;
mod project_identity;
#[cfg(feature = "host")]
mod read_cache;
#[cfg(feature = "host")]
mod request_validation;
mod snapshot_transport;
#[cfg(feature = "host")]
mod time_tracker;
mod ui_intents;
#[cfg(feature = "host")]
mod url_policy;
mod workflow_actions;
mod workspace_selection;

#[cfg(feature = "host")]
#[wasm_bindgen(js_name = workflowKitPolicy)]
pub fn workflow_kit_policy(input: JsValue) -> Result<JsValue, JsError> {
    let input = serde_wasm_bindgen::from_value(input)?;
    Ok(serde_wasm_bindgen::to_value(
        &workflow_kit::install_policy(input),
    )?)
}

#[wasm_bindgen(js_name = abiVersion)]
pub fn abi_version() -> u32 {
    1
}

#[wasm_bindgen(js_name = normalizeWorkspaceMode)]
pub fn normalize_workspace_mode(value: JsValue) -> String {
    navigation::normalize_workspace_mode(value.as_string().as_deref()).to_owned()
}

#[cfg(feature = "host")]
#[wasm_bindgen(js_name = layoutGitGraph)]
pub fn layout_git_graph(commits: JsValue) -> Result<JsValue, JsError> {
    let commits: Vec<git_graph::Commit> = serde_wasm_bindgen::from_value(commits)?;
    Ok(serde_wasm_bindgen::to_value(&git_graph::layout_git_graph(
        &commits,
    ))?)
}

#[cfg(feature = "host")]
#[wasm_bindgen(js_name = gitFetchArguments)]
pub fn git_fetch_arguments(remote: &str, branch: Option<String>, prune: bool) -> Box<[JsValue]> {
    git_actions::git_fetch_arguments(remote, branch.as_deref(), prune)
        .into_iter()
        .map(JsValue::from)
        .collect()
}

#[cfg(feature = "host")]
#[wasm_bindgen(js_name = makeDiffLines)]
pub fn make_diff_lines(diff: &str) -> Result<JsValue, JsError> {
    Ok(serde_wasm_bindgen::to_value(&git_diff::diff_lines(diff))?)
}

#[cfg(feature = "host")]
#[wasm_bindgen(js_name = makeSelectedPatch)]
pub fn make_selected_patch(diff: &str, file: &str, selected_lines: js_sys::Array) -> String {
    let lines: Vec<_> = selected_lines
        .iter()
        .filter_map(|value| value.as_f64())
        .collect();
    git_diff::selected_patch(diff, file, &lines)
}

#[cfg(feature = "host")]
#[wasm_bindgen(js_name = gitNetworkRemoteUrl)]
pub fn git_network_remote_url(args: JsValue, remotes: JsValue) -> Result<Option<String>, JsError> {
    let args: Vec<String> = serde_wasm_bindgen::from_value(args)?;
    let remotes: Vec<git_actions::RemoteAddress> = serde_wasm_bindgen::from_value(remotes)?;
    Ok(git_actions::git_network_remote_url(&args, &remotes).map(str::to_owned))
}

#[cfg(feature = "host")]
#[wasm_bindgen(js_name = GitLabRequestBudgetState)]
pub struct GitLabRequestBudgetState(request_budget::RequestBudget);

#[cfg(feature = "host")]
#[wasm_bindgen(js_class = GitLabRequestBudgetState)]
impl GitLabRequestBudgetState {
    #[wasm_bindgen(constructor)]
    pub fn new(
        requests: JsValue,
        bytes: JsValue,
        timeout_ms: JsValue,
        now: f64,
    ) -> Result<Self, JsValue> {
        let (Some(requests), Some(bytes), Some(timeout_ms)) =
            (requests.as_f64(), bytes.as_f64(), timeout_ms.as_f64())
        else {
            return Err(
                js_sys::RangeError::new("Request budgets must be positive integers.").into(),
            );
        };
        request_budget::RequestBudget::new(requests, bytes, timeout_ms, now)
            .map(Self)
            .ok_or_else(|| {
                js_sys::RangeError::new("Request budgets must be positive integers.").into()
            })
    }

    #[wasm_bindgen(getter)]
    pub fn deadline(&self) -> f64 {
        self.0.deadline
    }

    #[wasm_bindgen(getter)]
    pub fn sent(&self) -> f64 {
        self.0.sent
    }

    #[wasm_bindgen(getter)]
    pub fn received(&self) -> f64 {
        self.0.received
    }

    pub fn reserve(&mut self, now: f64, aborted: bool) -> Option<String> {
        self.0
            .reserve(now, aborted)
            .err()
            .map(|limit| limit.as_str().to_owned())
    }

    pub fn consume(&mut self, bytes: f64) -> Option<String> {
        self.0
            .consume(bytes)
            .err()
            .map(|limit| limit.as_str().to_owned())
    }
}
