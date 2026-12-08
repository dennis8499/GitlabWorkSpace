use gitlab_workspace_core::gitlab_reads::{self, GraphQlWrite, Invalidation, ProjectResource};
use std::collections::HashSet;
use wasm_bindgen::prelude::*;

#[wasm_bindgen(js_name = gitLabReadLifetimeMs)]
pub fn read_lifetime_ms(key: &str) -> u32 {
    gitlab_reads::lifetime_ms(key)
}

#[wasm_bindgen]
pub struct GitLabWriteInvalidation {
    target: Invalidation,
    group_ids: HashSet<u64>,
}

#[wasm_bindgen]
impl GitLabWriteInvalidation {
    #[wasm_bindgen(constructor)]
    pub fn new(
        pathname: &str,
        graphql_project: Option<f64>,
        graphql_resource: Option<String>,
    ) -> Self {
        let graphql = graphql_project
            .filter(|id| js_sys::Number::is_safe_integer(&JsValue::from(*id)) && *id >= 0.0)
            .map(|id| GraphQlWrite {
                project_id: id as u64,
                resource: match graphql_resource.as_deref() {
                    Some("issues") => ProjectResource::Issue,
                    Some("mergeRequests") => ProjectResource::MergeRequest,
                    _ => ProjectResource::Other,
                },
            });
        Self {
            target: Invalidation::for_write(pathname, graphql),
            group_ids: HashSet::new(),
        }
    }

    #[wasm_bindgen(getter, js_name = groupId)]
    pub fn group_id(&self) -> Option<f64> {
        match self.target {
            Invalidation::Group(id) => Some(id as f64),
            _ => None,
        }
    }

    #[wasm_bindgen(getter, js_name = projectId)]
    pub fn project_id(&self) -> Option<f64> {
        match &self.target {
            Invalidation::Project(target) => Some(target.project_id as f64),
            _ => None,
        }
    }

    #[wasm_bindgen(getter)]
    pub fn resource(&self) -> String {
        match &self.target {
            Invalidation::All => "all",
            Invalidation::Group(_) => "group",
            Invalidation::Project(target) => target.resource.as_str(),
        }
        .to_owned()
    }

    #[wasm_bindgen(js_name = setGroupIds)]
    pub fn set_group_ids(&mut self, ids: &[f64]) {
        self.group_ids = ids
            .iter()
            .copied()
            .filter(|id| js_sys::Number::is_safe_integer(&JsValue::from(*id)) && *id >= 0.0)
            .map(|id| id as u64)
            .collect();
    }

    pub fn matches(&self, key: &str) -> bool {
        match &self.target {
            Invalidation::All => true,
            Invalidation::Group(id) => key.contains(&format!("\0group/{id}/")),
            Invalidation::Project(target) => target.matches(key, &self.group_ids),
        }
    }
}
