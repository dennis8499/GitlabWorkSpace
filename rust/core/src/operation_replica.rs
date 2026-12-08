use crate::operations::{Concurrency, Effect, Kind, Operation, Outcome, Status};
use indexmap::IndexMap;
use serde::Serialize;
use std::cmp::Ordering;
use std::collections::{HashMap, HashSet};

#[derive(Serialize)]
#[serde(
    tag = "status",
    rename_all = "lowercase",
    rename_all_fields = "camelCase"
)]
pub enum Dispatch {
    Started {
        operation_id: String,
        #[serde(skip_serializing_if = "Option::is_none")]
        correlation_id: Option<String>,
    },
    Joined {
        operation_id: String,
        #[serde(skip_serializing_if = "Option::is_none")]
        correlation_id: Option<String>,
    },
    Blocked {
        reason: &'static str,
    },
}

pub struct IncomingOperation {
    pub state: Operation,
    pub fields: HashSet<String>,
}

impl IncomingOperation {
    fn merge(mut self, previous: &Operation) -> Operation {
        macro_rules! inherit {
            ($($field:ident => $name:literal),* $(,)?) => {
                $(if !self.fields.contains($name) {
                    self.state.$field.clone_from(&previous.$field);
                })*
            };
        }
        let confirmed = previous.effect == Some(Effect::Unknown)
            && matches!(self.state.effect, Some(Effect::Applied | Effect::None));
        inherit! {
            label => "label", phase => "phase", started_at => "startedAt",
            transport_stage => "transportStage", retry_at => "retryAt", finished_at => "finishedAt",
            completed => "completed", total => "total", correlation_id => "correlationId",
            host_session_id => "hostSessionId", revision => "revision", kind => "kind",
            concurrency => "concurrency", lock_key => "lockKey", retryable => "retryable",
            cancellable => "cancellable", notify => "notify", effect => "effect",
        }
        if !confirmed {
            inherit! { error => "error", refresh_error => "refreshError" }
        }
        self.state
    }
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Changes {
    #[serde(skip_serializing_if = "Option::is_none")]
    pub operations: Option<Vec<Operation>>,
    pub force: bool,
    pub clear_timers: Vec<String>,
    pub discard_retries: Vec<String>,
}

/// A view-local copy of the Host ledger, including unacknowledged UI actions.
#[derive(Default)]
pub struct OperationReplica {
    scope: Option<String>,
    local_scope: Option<String>,
    session_id: Option<String>,
    watermark: Option<u64>,
    retired_sessions: HashSet<String>,
    states: IndexMap<String, Operation>,
    owners: HashMap<String, String>,
    intents: HashMap<String, String>,
    superseded: HashSet<String>,
    tombstones: IndexMap<(String, String), Option<u64>>,
    dirty: bool,
    force: bool,
    clear_timers: Vec<String>,
    discard_retries: Vec<String>,
}

impl OperationReplica {
    pub fn session_id(&self) -> Option<&str> {
        self.session_id.as_deref()
    }

    pub fn is_current_scope(&self, scope: &str) -> bool {
        [self.scope.as_deref(), self.local_scope.as_deref()].contains(&Some(scope))
    }

    pub fn set_scope(&mut self, scope: Option<String>, local_scope: Option<String>, now: f64) {
        if scope == self.scope && local_scope == self.local_scope {
            return;
        }
        self.scope = scope;
        self.local_scope = local_scope;
        let cancelled: Vec<_> = self
            .states
            .values()
            .filter(|state| {
                state.kind != Some(Kind::Write)
                    && state.status.active()
                    && !self.is_current_scope(&state.scope_revision)
            })
            .map(|state| state.request_id.clone())
            .collect();
        for id in cancelled {
            self.superseded.insert(id.clone());
            self.finish(&id, cancellation("已切換操作範圍"), now);
        }
        self.force = true;
    }

    pub fn find_correlation(&self, id: &str) -> Option<&Operation> {
        self.states
            .values()
            .rev()
            .find(|state| state.request_id == id || state.correlation_id.as_deref() == Some(id))
    }

    pub fn restore(&mut self, state: Operation) -> String {
        if let Some(existing) = self.states.get(&state.request_id).or_else(|| {
            state
                .correlation_id
                .as_deref()
                .and_then(|id| self.find_correlation(id))
        }) {
            return existing.request_id.clone();
        }
        let id = state.request_id.clone();
        self.owners.insert(state.concurrency_key(), id.clone());
        self.states.insert(id.clone(), state);
        self.dirty = true;
        id
    }

    pub fn dispatch(&mut self, state: Operation, normalized_intent: &str) -> Dispatch {
        let intent = intent_digest(normalized_intent);
        let key = state.concurrency_key();
        if let Some(owner) = self.owners.get(&key).and_then(|id| self.states.get(id))
            && owner.pending()
        {
            if self.intents.get(&owner.request_id) == Some(&intent)
                && owner.effect != Some(Effect::Unknown)
            {
                return Dispatch::Joined {
                    operation_id: owner.request_id.clone(),
                    correlation_id: owner.correlation_id.clone(),
                };
            }
            if owner.effect == Some(Effect::Unknown) {
                return Dispatch::Blocked {
                    reason: "上次操作結果待確認，請先重新核對。",
                };
            }
            if state.concurrency == Some(Concurrency::Exclusive) {
                return Dispatch::Blocked {
                    reason: "同一項資源已有作業正在處理，請等候完成。",
                };
            }
            if state.concurrency == Some(Concurrency::Latest) {
                let owner = owner.request_id.clone();
                self.superseded.insert(owner.clone());
                self.finish(&owner, cancellation("已改選其他項目"), state.started_at);
            }
        }
        let id = state.request_id.clone();
        let correlation_id = state.correlation_id.clone();
        self.intents.insert(id.clone(), intent);
        self.owners.insert(key, id.clone());
        self.states.insert(id.clone(), state);
        self.dirty = true;
        Dispatch::Started {
            operation_id: id,
            correlation_id,
        }
    }

    pub fn pending_ids(&self) -> Vec<String> {
        let mut pending: Vec<_> = self
            .states
            .values()
            .filter(|state| state.pending())
            .collect();
        pending.sort_by(|left, right| operation_order(left, right));
        pending
            .into_iter()
            .take(200)
            .map(|state| state.request_id.clone())
            .collect()
    }

    pub fn dismiss(&mut self, id: &str) {
        if let Some(state) = self
            .states
            .get(id)
            .filter(|state| !state.pending())
            .cloned()
        {
            self.remember_terminal(&state);
            self.states.shift_remove(id);
            self.discard_retries.push(id.to_owned());
            self.dirty = true;
        }
    }

    pub fn finish(&mut self, id: &str, outcome: Outcome, now: f64) {
        let Some(state) = self.states.get_mut(id).filter(|state| state.pending()) else {
            return;
        };
        let outcome = outcome.defined();
        self.clear_timers.push(id.to_owned());
        let key = state.concurrency_key();
        let failed = has_message(&outcome.error);
        let refresh_failed = has_message(&outcome.refresh_error);
        outcome.apply_details(state);
        state.status = outcome.status.flatten().unwrap_or(if failed {
            Status::Failed
        } else {
            Status::Succeeded
        });
        state.phase = outcome.phase.flatten().unwrap_or_else(|| {
            match (outcome.effect.flatten(), outcome.status.flatten()) {
                (Some(Effect::Unknown), _) => "結果待確認，請先核對操作結果",
                _ if refresh_failed => "已更新，重新載入失敗",
                _ if failed => "處理失敗",
                (_, Some(Status::Cancelled)) => "已中止",
                _ => "已完成",
            }
            .to_owned()
        });
        state.finished_at = Some(now);
        if state.effect != Some(Effect::Unknown) {
            if self.owners.get(&key).is_some_and(|owner| owner == id) {
                self.owners.remove(&key);
            }
            self.intents.remove(id);
        }
        self.dirty = true;
    }

    pub fn receive(&mut self, incoming: IncomingOperation) {
        let operation = &incoming.state;
        let id = &operation.request_id;
        if operation.host_session_id.as_ref().is_some_and(|id| {
            !id.is_empty()
                && (self.retired_sessions.contains(id)
                    || self
                        .session_id
                        .as_ref()
                        .is_some_and(|current| current != id))
        }) {
            return;
        }
        let mut previous = self.states.get(id).cloned();
        if previous.as_ref().is_some_and(|previous| {
            previous.host_session_id == operation.host_session_id
                && previous
                    .revision
                    .zip(operation.revision)
                    .is_some_and(|(current, incoming)| incoming <= current)
        }) || operation.status.active()
            && (self.superseded.contains(id)
                || previous
                    .as_ref()
                    .is_some_and(|state| !state.status.active()))
        {
            return;
        }
        if previous.is_none() {
            let terminal = self.tombstones.get(&self.terminal_key(operation));
            if terminal.is_some() && operation.status.active() {
                return;
            }
            if let Some(mut restored) = operation
                .correlation_id
                .as_deref()
                .and_then(|correlation| self.find_correlation(correlation))
                .filter(|state| state.request_id != *id && state.pending())
                .cloned()
            {
                if !restored.status.active() && operation.status.active() {
                    return;
                }
                self.states.shift_remove(&restored.request_id);
                self.clear_timers.push(restored.request_id.clone());
                let key = restored.concurrency_key();
                if self.owners.get(&key) == Some(&restored.request_id) {
                    self.owners.remove(&key);
                }
                restored.revision = None;
                previous = Some(restored);
            }
            if previous.is_none()
                && terminal.is_some_and(|terminal| {
                    operation.revision.is_none()
                        || terminal
                            .zip(operation.revision)
                            .is_some_and(|(last, next)| next <= last)
                })
            {
                return;
            }
        }
        self.clear_timers.push(id.clone());
        let state = match &previous {
            Some(previous) => incoming.merge(previous),
            None => incoming.state,
        };
        if previous.as_ref() == Some(&state) {
            return;
        }
        let key = state.concurrency_key();
        if state.pending() {
            let current = self.owners.get(&key).and_then(|id| self.states.get(id));
            if current.is_none_or(|owner| !owner.pending() || state.started_at >= owner.started_at)
            {
                self.owners.insert(key, state.request_id.clone());
            }
        } else if self.owners.get(&key) == Some(&state.request_id) {
            self.owners.remove(&key);
            self.intents.remove(&state.request_id);
        }
        self.states.insert(state.request_id.clone(), state);
        self.dirty = true;
    }

    pub fn reconcile(
        &mut self,
        session_id: String,
        revision: u64,
        operations: Vec<IncomingOperation>,
        missing: Vec<String>,
        now: f64,
    ) {
        if self.retired_sessions.contains(&session_id) {
            return;
        }
        if self.session_id.as_ref() == Some(&session_id) {
            if self.watermark.is_some_and(|watermark| revision < watermark) {
                return;
            }
        } else {
            if let Some(previous) = self.session_id.replace(session_id.clone()) {
                self.retired_sessions.insert(previous);
                self.watermark = None;
                let ids: Vec<_> = self
                    .states
                    .values()
                    .filter(|state| state.pending())
                    .map(|state| (state.request_id.clone(), state.kind == Some(Kind::Write)))
                    .collect();
                for (id, write) in ids {
                    self.finish(
                        &id,
                        if write {
                            uncertain("工作階段已重新啟動，請核對上次寫入結果。")
                        } else {
                            cancellation("工作階段已重新啟動，請重新載入")
                        },
                        now,
                    );
                }
            }
            self.dirty = true;
        }
        self.watermark = Some(
            self.watermark
                .map_or(revision, |current| current.max(revision)),
        );
        let mut received = HashSet::new();
        for mut operation in operations {
            received.insert(operation.state.request_id.clone());
            operation.state.host_session_id = Some(session_id.clone());
            operation.fields.insert("hostSessionId".to_owned());
            self.receive(operation);
        }
        for id in missing {
            if let Some(state) = self.states.get(&id).filter(|state| state.status.active()) {
                let outcome = if state.kind == Some(Kind::Write) {
                    uncertain("未取得寫入回執，請先核對結果。")
                } else {
                    failure(Effect::None, "未取得讀取回執，請重新載入。")
                };
                self.finish(&id, outcome, now);
            }
        }
        // An unacknowledged request may have been sent after this snapshot.
        let absent: Vec<_> = self
            .states
            .values()
            .filter(|state| {
                state.status.active()
                    && state.host_session_id.as_ref() == Some(&session_id)
                    && state.revision.is_some_and(|value| value <= revision)
                    && !received.contains(&state.request_id)
            })
            .map(|state| (state.request_id.clone(), state.kind == Some(Kind::Write)))
            .collect();
        for (id, write) in absent {
            self.finish(
                &id,
                if write {
                    uncertain("未取得操作回執，請先核對結果。")
                } else {
                    cancellation("讀取已結束，請重新載入")
                },
                now,
            );
        }
    }

    fn terminal_key(&self, state: &Operation) -> (String, String) {
        (
            state
                .host_session_id
                .clone()
                .or_else(|| self.session_id.clone())
                .unwrap_or_default(),
            state.request_id.clone(),
        )
    }

    fn remember_terminal(&mut self, state: &Operation) {
        let key = self.terminal_key(state);
        self.tombstones.shift_remove(&key);
        self.tombstones.insert(key, state.revision);
        if self.tombstones.len() > 512 {
            self.tombstones.shift_remove_index(0);
        }
    }

    pub fn take_changes(&mut self) -> Changes {
        let force = std::mem::take(&mut self.force);
        let dirty = std::mem::take(&mut self.dirty);
        let operations = (force || dirty).then(|| {
            let mut history: Vec<_> = self
                .states
                .values()
                .filter(|state| !state.pending())
                .collect();
            history.sort_by(|left, right| history_order(left, right));
            let removed: Vec<_> = history
                .iter()
                .take(history.len().saturating_sub(30))
                .map(|state| state.request_id.clone())
                .collect();
            for id in removed {
                if let Some(old) = self.states.shift_remove(&id) {
                    self.remember_terminal(&old);
                }
                self.superseded.remove(&id);
                self.intents.remove(&id);
                self.clear_timers.push(id.clone());
                self.discard_retries.push(id);
            }
            let mut operations: Vec<_> = self.states.values().cloned().collect();
            operations.sort_by(operation_order);
            operations
        });
        Changes {
            operations,
            force,
            clear_timers: std::mem::take(&mut self.clear_timers),
            discard_retries: std::mem::take(&mut self.discard_retries),
        }
    }
}

fn has_message(value: &Option<Option<String>>) -> bool {
    value
        .as_ref()
        .and_then(Option::as_ref)
        .is_some_and(|message| !message.is_empty())
}

fn cancellation(phase: &str) -> Outcome {
    Outcome {
        status: Some(Some(Status::Cancelled)),
        phase: Some(Some(phase.to_owned())),
        ..Outcome::default()
    }
}

fn failure(effect: Effect, message: &str) -> Outcome {
    Outcome {
        status: Some(Some(Status::Failed)),
        effect: Some(Some(effect)),
        error: Some(Some(message.to_owned())),
        ..Outcome::default()
    }
}

fn uncertain(message: &str) -> Outcome {
    failure(Effect::Unknown, message)
}

fn operation_order(left: &Operation, right: &Operation) -> Ordering {
    left.started_at
        .partial_cmp(&right.started_at)
        .unwrap_or(Ordering::Equal)
        .then_with(|| left.revision.cmp(&right.revision))
        .then_with(|| left.request_id.cmp(&right.request_id))
}

fn history_order(left: &Operation, right: &Operation) -> Ordering {
    left.finished_at
        .unwrap_or(left.started_at)
        .partial_cmp(&right.finished_at.unwrap_or(right.started_at))
        .unwrap_or(Ordering::Equal)
        .then_with(|| operation_order(left, right))
}

fn intent_digest(text: &str) -> String {
    let mut hash = 2_166_136_261u32;
    let mut length = 0;
    for unit in text.encode_utf16() {
        length += 1;
        hash = (hash ^ u32::from(unit)).wrapping_mul(16_777_619);
    }
    format!("{length}:{hash}")
}
