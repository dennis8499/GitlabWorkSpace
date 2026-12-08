use indexmap::IndexMap;
use serde::{Deserialize, Deserializer, Serialize};
use std::collections::{HashMap, HashSet};

#[derive(Clone, Copy, Debug, Deserialize, Eq, PartialEq, Serialize)]
#[serde(rename_all = "lowercase")]
pub enum Status {
    Queued,
    Running,
    Succeeded,
    Failed,
    Cancelled,
}

impl Status {
    pub fn active(self) -> bool {
        matches!(self, Self::Queued | Self::Running)
    }
}

#[derive(Clone, Copy, Debug, Deserialize, Eq, PartialEq, Serialize)]
#[serde(rename_all = "lowercase")]
pub enum Effect {
    None,
    Applied,
    Partial,
    Unknown,
}

#[derive(Clone, Copy, Debug, Deserialize, Eq, PartialEq, Serialize)]
#[serde(rename_all = "lowercase")]
pub enum Kind {
    Local,
    Read,
    Write,
    Control,
}

#[derive(Clone, Copy, Debug, Deserialize, Eq, PartialEq, Serialize)]
#[serde(rename_all = "lowercase")]
pub enum Concurrency {
    Exclusive,
    Join,
    Latest,
    Parallel,
}

#[derive(Clone, Debug, Deserialize, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Operation {
    pub request_id: String,
    pub scope_revision: String,
    pub resource_key: String,
    pub action: String,
    #[serde(default)]
    pub label: String,
    #[serde(default)]
    pub phase: String,
    pub status: Status,
    #[serde(default)]
    pub started_at: f64,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub transport_stage: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub retry_at: Option<f64>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub finished_at: Option<f64>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub completed: Option<f64>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub total: Option<f64>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub error: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub correlation_id: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub host_session_id: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub revision: Option<u64>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub kind: Option<Kind>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub concurrency: Option<Concurrency>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub lock_key: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub retryable: Option<bool>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub cancellable: Option<bool>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub notify: Option<bool>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub effect: Option<Effect>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub refresh_error: Option<String>,
}

impl Operation {
    pub fn pending(&self) -> bool {
        self.status.active() || self.effect == Some(Effect::Unknown)
    }

    pub fn concurrency_key(&self) -> String {
        self.lock_key.clone().unwrap_or_else(|| {
            if self.action.starts_with("copy") {
                "clipboard".to_owned()
            } else {
                format!("{}:{}", self.scope_revision, self.resource_key)
            }
        })
    }

    fn receipt(&self) -> Self {
        Self {
            request_id: self.request_id.clone(),
            scope_revision: self.scope_revision.clone(),
            resource_key: self.resource_key.clone(),
            action: self.action.clone(),
            label: self.label.clone(),
            phase: self.phase.clone(),
            status: self.status,
            started_at: self.started_at,
            correlation_id: self.correlation_id.clone(),
            effect: self.effect,
            finished_at: self.finished_at,
            kind: self.kind,
            notify: self.notify,
            transport_stage: None,
            retry_at: None,
            completed: None,
            total: None,
            error: None,
            host_session_id: None,
            revision: None,
            concurrency: None,
            lock_key: None,
            retryable: None,
            cancellable: None,
            refresh_error: None,
        }
    }
}

// An omitted field leaves the existing value alone. A present undefined or
// null clears it, for example when an operator confirms a previously failed write.
fn present<'de, T, D>(deserializer: D) -> Result<Option<Option<T>>, D::Error>
where
    T: Deserialize<'de>,
    D: Deserializer<'de>,
{
    Option::<T>::deserialize(deserializer).map(Some)
}

#[derive(Clone, Default, Deserialize)]
#[serde(default, rename_all = "camelCase")]
pub struct Outcome {
    #[serde(deserialize_with = "present")]
    pub status: Option<Option<Status>>,
    #[serde(deserialize_with = "present")]
    pub effect: Option<Option<Effect>>,
    #[serde(deserialize_with = "present")]
    pub error: Option<Option<String>>,
    #[serde(deserialize_with = "present")]
    pub refresh_error: Option<Option<String>>,
    #[serde(deserialize_with = "present")]
    pub phase: Option<Option<String>>,
}

impl Outcome {
    fn overlay(self, next: Self) -> Self {
        Self {
            status: next.status.or(self.status),
            effect: next.effect.or(self.effect),
            error: next.error.or(self.error),
            refresh_error: next.refresh_error.or(self.refresh_error),
            phase: next.phase.or(self.phase),
        }
    }

    pub(crate) fn defined(self) -> Self {
        Self {
            status: self.status.flatten().map(Some),
            effect: self.effect.flatten().map(Some),
            error: self.error.flatten().map(Some),
            refresh_error: self.refresh_error.flatten().map(Some),
            phase: self.phase.flatten().map(Some),
        }
    }

    pub(crate) fn apply_details(&self, state: &mut Operation) {
        if let Some(effect) = self.effect {
            state.effect = effect;
        }
        if let Some(error) = &self.error {
            state.error.clone_from(error);
        }
        if let Some(error) = &self.refresh_error {
            state.refresh_error.clone_from(error);
        }
        if let Some(Some(phase)) = &self.phase {
            state.phase.clone_from(phase);
        }
    }
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Progress {
    pub phase: Option<String>,
    #[serde(default, deserialize_with = "present")]
    pub completed: Option<Option<f64>>,
    #[serde(default, deserialize_with = "present")]
    pub total: Option<Option<f64>>,
    #[serde(default, deserialize_with = "present")]
    pub transport_stage: Option<Option<String>>,
    #[serde(default, deserialize_with = "present")]
    pub retry_at: Option<Option<f64>>,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Snapshot {
    pub session_id: String,
    pub revision: u64,
    pub operations: Vec<Operation>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub requested_ids: Option<Vec<String>>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub missing_ids: Option<Vec<String>>,
}

/// Owns the lifecycle of Host tasks and the resources they may still affect.
pub struct OperationLedger {
    session_id: String,
    revision: u64,
    states: IndexMap<String, Operation>,
    resources: HashMap<String, HashSet<String>>,
    outcomes: HashMap<String, Outcome>,
    retired: HashMap<String, Operation>,
    correlations: HashMap<String, String>,
    persisted: HashSet<String>,
}

impl OperationLedger {
    pub fn new(session_id: String) -> Self {
        Self {
            session_id,
            revision: 0,
            states: IndexMap::new(),
            resources: HashMap::new(),
            outcomes: HashMap::new(),
            retired: HashMap::new(),
            correlations: HashMap::new(),
            persisted: HashSet::new(),
        }
    }

    pub fn revision(&self) -> u64 {
        self.revision
    }

    fn stamp(&mut self, mut state: Operation) -> Operation {
        self.revision += 1;
        state.revision = Some(self.revision);
        state.host_session_id = Some(self.session_id.clone());
        state
    }

    fn publish(&mut self, id: &str) -> Option<Operation> {
        let state = self.stamp(self.states.get(id)?.clone());
        self.states.insert(id.to_owned(), state.clone());
        Some(state)
    }

    fn canonical_id<'a>(&'a self, id: &'a str) -> &'a str {
        self.correlations.get(id).map_or(id, String::as_str)
    }

    pub fn get(&self, id: &str) -> Option<&Operation> {
        let id = self.canonical_id(id);
        self.states.get(id).or_else(|| self.retired.get(id))
    }

    fn insert(&mut self, state: Operation) {
        if let Some(correlation) = &state.correlation_id {
            self.correlations
                .insert(correlation.clone(), state.request_id.clone());
        }
        self.states.insert(state.request_id.clone(), state);
    }

    /// Reserves a request ID before any asynchronous receipt lookup.
    pub fn reserve(&mut self, state: Operation) -> Option<Operation> {
        let id = self.canonical_id(&state.request_id).to_owned();
        if self.states.contains_key(&id) {
            return self.publish(&id);
        }
        if let Some(previous) = self.retired.get(&id).cloned() {
            return Some(self.stamp(previous));
        }
        self.insert(state);
        None
    }

    pub fn restore_receipt(&mut self, requested_id: &str, receipt: Operation) -> Option<Operation> {
        let reserved = self.states.shift_remove(requested_id)?;
        self.remove_correlation(&reserved);
        let id = receipt.request_id.clone();
        if !self.states.contains_key(&id) {
            self.persisted.insert(id.clone());
            self.insert(receipt);
        }
        self.publish(&id)
    }

    pub fn admit(&mut self, id: &str, receipt_failed: bool, now: f64) -> Option<Operation> {
        let state = self.states.get_mut(id)?;
        let key = state.concurrency_key();
        let exclusive = state
            .concurrency
            .is_none_or(|mode| mode == Concurrency::Exclusive);
        if receipt_failed && state.kind != Some(Kind::Read) {
            state.status = Status::Failed;
            state.effect = Some(Effect::Unknown);
            state.error = Some("無法核對歷史操作收據，已停止執行；請先確認原操作結果。".to_owned());
            state.phase = "歷史操作待核對".to_owned();
            state.finished_at = Some(now);
            self.resources.entry(key).or_default().insert(id.to_owned());
        } else if exclusive && self.resources.contains_key(&key) {
            state.status = Status::Failed;
            state.effect = Some(Effect::None);
            state.error = Some("同一項資源已有作業正在處理，請等候完成。".to_owned());
            state.phase = "操作未開始".to_owned();
            state.finished_at = Some(now);
        } else {
            if exclusive {
                self.resources.entry(key).or_default().insert(id.to_owned());
            }
            state.status = Status::Running;
        }
        self.publish(id)
    }

    pub fn note(&mut self, id: &str, outcome: Outcome) {
        if let Some(state) = self
            .states
            .get_mut(id)
            .filter(|state| state.status.active())
        {
            let outcome = outcome.defined();
            outcome.apply_details(state);
            let previous = self.outcomes.remove(id).unwrap_or_default();
            self.outcomes
                .insert(id.to_owned(), previous.overlay(outcome));
        }
    }

    pub fn progress(&mut self, id: &str, progress: Progress) -> Option<Operation> {
        let state = self
            .states
            .get_mut(id)
            .filter(|state| state.status.active())?;
        let next = Operation {
            phase: progress.phase.unwrap_or_else(|| state.phase.clone()),
            completed: progress.completed.unwrap_or(state.completed),
            total: progress.total.unwrap_or(state.total),
            transport_stage: progress
                .transport_stage
                .unwrap_or_else(|| state.transport_stage.clone()),
            retry_at: progress.retry_at.unwrap_or(state.retry_at),
            ..state.clone()
        };
        if *state == next {
            return None;
        }
        *state = next;
        self.publish(id)
    }

    pub fn finish(&mut self, id: &str, result: Outcome, now: f64) -> Option<Operation> {
        let outcome = self.outcomes.remove(id).unwrap_or_default().overlay(result);
        let state = self.states.get_mut(id)?;
        outcome.apply_details(state);
        state.status = outcome.status.flatten().unwrap_or_else(|| {
            if state
                .error
                .as_ref()
                .is_some_and(|message| !message.is_empty())
            {
                Status::Failed
            } else {
                Status::Succeeded
            }
        });
        if state.effect.is_none() {
            state.effect = Some(
                if state.status == Status::Succeeded && state.kind == Some(Kind::Write) {
                    Effect::Applied
                } else {
                    Effect::None
                },
            );
        }
        state.phase = outcome.phase.flatten().unwrap_or_else(|| {
            match (state.effect, state.status) {
                (Some(Effect::Unknown), _) => "結果待確認，請先核對操作結果",
                (Some(Effect::Partial), _) => "部分完成，請查看未完成項目",
                _ if state
                    .refresh_error
                    .as_ref()
                    .is_some_and(|message| !message.is_empty()) =>
                {
                    "已更新，重新載入失敗"
                }
                (_, Status::Cancelled) => "已中止",
                (_, Status::Failed) => "處理失敗",
                _ => "已完成",
            }
            .to_owned()
        });
        self.completed(id, now)
    }

    pub fn fail(
        &mut self,
        id: &str,
        error: String,
        effect: Option<Effect>,
        cancelled: bool,
        now: f64,
    ) -> Option<Operation> {
        let state = self.states.get_mut(id)?;
        state.effect = effect.or(state.effect);
        state.status = if cancelled {
            Status::Cancelled
        } else {
            Status::Failed
        };
        state.error = Some(error);
        state.phase = match (state.effect, cancelled) {
            (Some(Effect::Unknown), _) => "結果待確認，請先核對操作結果",
            (_, true) => "已中止",
            _ => "處理失敗",
        }
        .to_owned();
        self.outcomes.remove(id);
        self.completed(id, now)
    }

    fn completed(&mut self, id: &str, now: f64) -> Option<Operation> {
        let state = self.states.get_mut(id)?;
        state.finished_at = Some(now);
        if state.effect != Some(Effect::Unknown) {
            let key = state.concurrency_key();
            if let Some(owners) = self.resources.get_mut(&key) {
                owners.remove(id);
                if owners.is_empty() {
                    self.resources.remove(&key);
                }
            }
        }
        self.publish(id)
    }

    pub fn resolve(&mut self, id: &str, outcome: Outcome, now: f64) -> Option<Operation> {
        let state = self.states.get_mut(id)?;
        if state.status.active() || state.effect != Some(Effect::Unknown) {
            return None;
        }
        outcome.apply_details(state);
        state.status = outcome.status.flatten().unwrap_or(Status::Succeeded);
        state.phase = outcome
            .phase
            .flatten()
            .unwrap_or_else(|| "已核對操作結果".to_owned());
        self.completed(id, now)
    }

    pub fn recover(
        &mut self,
        mut state: Operation,
        outcome: Outcome,
        now: f64,
    ) -> Option<Operation> {
        let id = state.request_id.clone();
        if state.status.active()
            || self.states.get(&id).is_some_and(|existing| {
                existing.status.active() || existing.effect != Some(Effect::Unknown)
            })
        {
            return None;
        }
        outcome.apply_details(&mut state);
        state.status = outcome.status.flatten().unwrap_or(Status::Succeeded);
        state.phase = outcome
            .phase
            .flatten()
            .unwrap_or_else(|| "已人工核對操作結果".to_owned());
        state.error = outcome.error.flatten();
        state.refresh_error = outcome.refresh_error.flatten();
        self.retired.remove(&id);
        self.insert(state);
        self.completed(&id, now)
    }

    pub fn receipt(&self, id: &str) -> Option<Operation> {
        let state = self.states.get(id)?;
        (!state.pending() && !self.persisted.contains(id)).then(|| state.receipt())
    }

    pub fn mark_saved(&mut self, id: String) {
        self.persisted.insert(id);
    }

    pub fn retirement_candidates(&self, limit: usize) -> Vec<(String, Option<u64>)> {
        let states = self.states.values().filter(|state| !state.pending());
        let excess = states.clone().count().saturating_sub(limit);
        states
            .take(excess)
            .map(|state| (state.request_id.clone(), state.revision))
            .collect()
    }

    pub fn retire(&mut self, id: &str, revision: Option<u64>, retain_receipt: bool) {
        if !self
            .states
            .get(id)
            .is_some_and(|state| !state.pending() && state.revision == revision)
        {
            return;
        }
        if let Some(state) = self.states.shift_remove(id) {
            self.persisted.remove(id);
            if retain_receipt {
                self.retired.insert(id.to_owned(), state.receipt());
            } else {
                self.remove_correlation(&state);
            }
        }
    }

    fn remove_correlation(&mut self, state: &Operation) {
        if let Some(correlation) = &state.correlation_id
            && self.correlations.get(correlation) == Some(&state.request_id)
        {
            self.correlations.remove(correlation);
        }
    }

    pub fn list(&self, scope: Option<&str>) -> Vec<Operation> {
        let states = self.states.values().filter(|state| {
            scope.is_none_or(|scope| scope.is_empty() || scope == state.scope_revision)
        });
        let (pending, history): (Vec<_>, Vec<_>) = states.partition(|state| state.pending());
        pending
            .into_iter()
            .chain(
                history
                    .iter()
                    .skip(history.len().saturating_sub(20))
                    .copied(),
            )
            .cloned()
            .collect()
    }

    pub fn snapshot(
        &self,
        scope: Option<&str>,
        mut requested: Option<Vec<String>>,
        stored: HashMap<String, Operation>,
    ) -> Snapshot {
        let mut operations: IndexMap<_, _> = self
            .list(scope)
            .into_iter()
            .map(|state| (state.request_id.clone(), state))
            .collect();
        let missing_ids = requested.as_mut().map(|ids| {
            ids.truncate(200);
            let mut missing = Vec::new();
            for id in ids.iter() {
                if let Some(state) = self.get(id) {
                    operations.insert(state.request_id.clone(), state.clone());
                } else {
                    missing.push(id);
                }
            }
            missing
                .into_iter()
                .filter_map(|id| {
                    if let Some(receipt) = stored.get(id) {
                        let mut receipt = receipt.clone();
                        receipt.revision = Some(self.revision);
                        receipt.host_session_id = Some(self.session_id.clone());
                        operations.insert(receipt.request_id.clone(), receipt);
                        None
                    } else {
                        Some(id.clone())
                    }
                })
                .collect()
        });
        Snapshot {
            session_id: self.session_id.clone(),
            revision: self.revision,
            operations: operations.into_values().collect(),
            requested_ids: requested,
            missing_ids,
        }
    }
}
