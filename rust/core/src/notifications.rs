use crate::operations::{Effect, Operation, Status};
use indexmap::IndexMap;
use serde::{Deserialize, Serialize};
use std::collections::HashSet;

#[derive(Clone, Copy, Deserialize, Eq, Ord, PartialEq, PartialOrd, Serialize)]
#[serde(rename_all = "lowercase")]
pub enum Level {
    Info,
    Warn,
    Error,
}

#[derive(Clone, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Origin {
    #[serde(skip_serializing_if = "Option::is_none")]
    account_id: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    base_url: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    group_id: Option<f64>,
    #[serde(skip_serializing_if = "Option::is_none")]
    root: Option<String>,
}

#[derive(Clone, Deserialize, Serialize)]
#[serde(
    tag = "kind",
    rename_all = "camelCase",
    rename_all_fields = "camelCase"
)]
pub enum Target {
    Issue {
        project_id: f64,
        iid: f64,
    },
    MergeRequest {
        project_id: f64,
        iid: f64,
    },
    Tools {
        #[serde(skip_serializing_if = "Option::is_none")]
        section: Option<String>,
    },
    NetworkRecovery {
        recovery_id: String,
    },
    Logs,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct PreparedNotification {
    id: String,
    operation_id: Option<String>,
    title: String,
    level: Level,
    message: String,
    origin: Option<Origin>,
    target: Option<Target>,
    default_target: Option<Target>,
}

#[derive(Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Notification {
    id: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    operation_id: Option<String>,
    title: String,
    level: Level,
    messages: Vec<String>,
    created_at: f64,
    updated_at: f64,
    content_revision: u64,
    read: bool,
    #[serde(skip_serializing_if = "Option::is_none")]
    origin: Option<Origin>,
    target: Target,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Snapshot<'a> {
    session_id: &'a str,
    revision: u64,
    items: Vec<&'a Notification>,
    unread_count: usize,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct OperationNotice {
    operation_id: String,
    title: String,
    level: Level,
    message: String,
}

pub struct NotificationLedger {
    session_id: String,
    revision: u64,
    entries: IndexMap<String, Notification>,
    dismissed: IndexMap<String, Notification>,
    operation_outcomes: IndexMap<String, String>,
    published_states: IndexMap<String, String>,
    unknown_operations: HashSet<String>,
}

impl NotificationLedger {
    pub fn new(session_id: String) -> Self {
        Self {
            session_id,
            revision: 0,
            entries: IndexMap::new(),
            dismissed: IndexMap::new(),
            operation_outcomes: IndexMap::new(),
            published_states: IndexMap::new(),
            unknown_operations: HashSet::new(),
        }
    }

    pub fn discard_all(&mut self) {
        self.entries.clear();
        self.dismissed.clear();
        self.operation_outcomes.clear();
        self.published_states.clear();
        self.unknown_operations.clear();
    }

    pub fn unread_count(&self) -> usize {
        self.entries.values().filter(|item| !item.read).count()
    }

    pub fn snapshot(&self) -> Snapshot<'_> {
        Snapshot {
            session_id: &self.session_id,
            revision: self.revision,
            items: self.entries.values().rev().collect(),
            unread_count: self.unread_count(),
        }
    }

    pub fn contains_operation(&self, id: &str) -> bool {
        self.entries.contains_key(&format!("operation:{id}"))
    }

    pub fn publish(&mut self, input: PreparedNotification, now: f64) -> bool {
        if input.message.is_empty() {
            return false;
        }
        let previous = self.entries.get(&input.id);
        let level = previous.map_or(input.level, |previous| previous.level.max(input.level));
        let upgrade = previous.is_some_and(|item| matches!(&item.target, Target::Logs))
            && matches!(&input.target, Some(Target::NetworkRecovery { .. }));
        if previous
            .is_some_and(|item| item.level == level && item.messages.contains(&input.message))
            && !upgrade
        {
            return false;
        }
        if previous.is_none()
            && self.dismissed.get(&input.id).is_some_and(|removed| {
                removed.level >= input.level && removed.messages.contains(&input.message)
            })
        {
            return false;
        }

        self.dismissed.shift_remove(&input.id);
        let previous = self.entries.shift_remove(&input.id);
        let mut messages = previous
            .as_ref()
            .map_or_else(Vec::new, |item| item.messages.clone());
        messages.retain(|message| *message != input.message);
        messages.push(input.message);
        if messages.len() > 100 {
            messages.remove(0);
        }
        let target = if upgrade {
            input.target
        } else {
            previous
                .as_ref()
                .map(|item| item.target.clone())
                .or(input.target)
                .or(input.default_target)
        }
        .unwrap_or(Target::Logs);
        self.revision += 1;
        let entry = Notification {
            id: input.id.clone(),
            operation_id: input.operation_id,
            title: previous
                .as_ref()
                .map_or(input.title, |item| item.title.clone()),
            level,
            messages,
            created_at: previous.as_ref().map_or(now, |item| item.created_at),
            updated_at: now,
            content_revision: self.revision,
            read: false,
            origin: previous.and_then(|item| item.origin).or(input.origin),
            target,
        };
        self.entries.insert(input.id, entry);
        while self.entries.len() > 500 {
            let Some(oldest) = self.entries.values().position(|item| {
                item.operation_id
                    .as_ref()
                    .is_none_or(|id| !self.unknown_operations.contains(id))
            }) else {
                break;
            };
            self.entries.shift_remove_index(oldest);
        }
        true
    }

    pub fn update_state(&mut self, key: String, signature: Option<String>) -> bool {
        let Some(signature) = signature else {
            self.published_states.shift_remove(&key);
            return false;
        };
        if self.published_states.get(&key) == Some(&signature) {
            return false;
        }
        self.published_states.insert(key, signature);
        if self.published_states.len() > 2000 {
            self.published_states.shift_remove_index(0);
        }
        true
    }

    pub fn record_operation(
        &mut self,
        operation: Operation,
        signature: String,
    ) -> Option<OperationNotice> {
        if operation.status.active() {
            return None;
        }
        let unknown = operation.effect == Some(Effect::Unknown);
        if unknown {
            self.unknown_operations.insert(operation.request_id.clone());
        } else {
            self.unknown_operations.remove(&operation.request_id);
        }
        let failed = operation.status == Status::Failed;
        let partial = operation.effect == Some(Effect::Partial);
        let refresh_error = operation
            .refresh_error
            .filter(|message| !message.is_empty());
        if operation.notify == Some(false)
            && !failed
            && !partial
            && !unknown
            && refresh_error.is_none()
        {
            return None;
        }
        if self.operation_outcomes.get(&operation.request_id) == Some(&signature) {
            return None;
        }
        self.operation_outcomes
            .insert(operation.request_id.clone(), signature);
        while self.operation_outcomes.len() > 2000 {
            let Some(oldest) = self
                .operation_outcomes
                .keys()
                .position(|id| !self.unknown_operations.contains(id))
            else {
                break;
            };
            self.operation_outcomes.shift_remove_index(oldest);
        }
        let (level, message) = if let Some(error) = refresh_error {
            (Level::Warn, format!("操作已完成，但重新載入失敗：{error}"))
        } else {
            if !partial
                && operation.status == Status::Succeeded
                && self.contains_operation(&operation.request_id)
            {
                return None;
            }
            let level = if partial {
                Level::Warn
            } else if failed {
                Level::Error
            } else {
                Level::Info
            };
            (level, operation.error.unwrap_or(operation.phase))
        };
        Some(OperationNotice {
            operation_id: operation.request_id,
            title: operation.label,
            level,
            message,
        })
    }

    pub fn mark_read(&mut self, ids: Option<Vec<String>>, revision: Option<u64>) -> bool {
        let revision = revision.unwrap_or(self.revision);
        let mut changed = false;
        for entry in self.entries.values_mut() {
            if !entry.read
                && entry.content_revision <= revision
                && ids.as_ref().is_none_or(|ids| ids.contains(&entry.id))
            {
                entry.read = true;
                changed = true;
            }
        }
        self.revision += u64::from(changed);
        changed
    }

    fn remove_entry(&mut self, id: &str) -> bool {
        let Some(entry) = self.entries.shift_remove(id) else {
            return false;
        };
        self.dismissed.insert(id.to_owned(), entry);
        if self.dismissed.len() > 1000 {
            self.dismissed.shift_remove_index(0);
        }
        true
    }

    pub fn remove(&mut self, id: &str) -> bool {
        let removed = self.remove_entry(id);
        self.revision += u64::from(removed);
        removed
    }

    pub fn clear(&mut self, revision: u64) -> bool {
        let ids: Vec<_> = self
            .entries
            .values()
            .filter(|entry| entry.content_revision <= revision)
            .map(|entry| entry.id.clone())
            .collect();
        for id in &ids {
            self.remove_entry(id);
        }
        self.revision += u64::from(!ids.is_empty());
        !ids.is_empty()
    }
}
