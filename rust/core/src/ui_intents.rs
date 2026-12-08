use serde::{Deserialize, Serialize};
use std::collections::{BTreeMap, HashSet};

#[derive(Clone, Copy, Debug, Deserialize, Eq, Ord, PartialEq, PartialOrd, Serialize)]
#[serde(rename_all = "camelCase")]
pub enum Field {
    Mode,
    ProjectSource,
    MergeRequestFilter,
    WorkflowKitSource,
}

pub type Values = BTreeMap<Field, Option<String>>;

#[derive(Clone, Debug, Deserialize, Eq, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct IntentId {
    pub view_id: String,
    pub sequence: u64,
}

#[derive(Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct IntentMetadata {
    pub ui_intent_id: Option<IntentId>,
    pub host_navigation_generation: Option<u64>,
}

#[derive(Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Ticket {
    pub field: Field,
    pub ui_intent_id: Option<IntentId>,
    pub host_navigation_generation: u64,
    pub stale: bool,
    pub serial: u64,
}

#[derive(Default)]
pub struct HostIntents {
    generation: u64,
    next_ticket: u64,
    latest: BTreeMap<Field, Ticket>,
    navigation: BTreeMap<Field, u64>,
}

impl HostIntents {
    pub fn generation(&self) -> u64 {
        self.generation
    }

    pub fn register(&mut self, field: Field, metadata: IntentMetadata) -> Ticket {
        let id = metadata.ui_intent_id;
        let baseline = metadata
            .host_navigation_generation
            .unwrap_or(if id.is_some() { 0 } else { self.generation });
        let previous = self.latest.get(&field);
        if let Some(previous) = previous
            && id.is_some()
            && id == previous.ui_intent_id
            && previous.host_navigation_generation == baseline
        {
            return previous.clone();
        }
        let stale = baseline < self.navigation.get(&field).copied().unwrap_or(0)
            || id.as_ref().is_some_and(|intent| {
                previous
                    .and_then(|previous| previous.ui_intent_id.as_ref())
                    .is_some_and(|previous| {
                        intent.view_id == previous.view_id && intent.sequence < previous.sequence
                    })
            });
        self.next_ticket += 1;
        let ticket = Ticket {
            field,
            ui_intent_id: id,
            host_navigation_generation: baseline,
            stale,
            serial: self.next_ticket,
        };
        if !stale {
            self.latest.insert(field, ticket.clone());
        }
        ticket
    }

    pub fn current(&self, field: Field, serial: u64) -> bool {
        self.latest
            .get(&field)
            .is_some_and(|ticket| ticket.serial == serial)
    }

    pub fn navigate(&mut self, fields: impl IntoIterator<Item = Field>) -> u64 {
        self.generation += 1;
        for field in fields {
            self.navigation.insert(field, self.generation);
            self.latest.remove(&field);
        }
        self.generation
    }
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct IntentResult {
    pub ui_intent_id: IntentId,
    pub field: Field,
    pub value: Option<String>,
    pub host_navigation_generation: u64,
}

pub struct SelectionIntents {
    view_id: String,
    sequence: u64,
    generation: u64,
    last_navigation: Option<u64>,
    session_id: Option<String>,
    retired_sessions: HashSet<String>,
    pending: BTreeMap<Field, IntentId>,
    authoritative: Values,
}

impl SelectionIntents {
    pub fn new(initial: Values, view_id: String) -> Self {
        Self {
            view_id,
            sequence: 0,
            generation: 0,
            last_navigation: None,
            session_id: None,
            retired_sessions: HashSet::new(),
            pending: BTreeMap::new(),
            authoritative: initial,
        }
    }

    pub fn generation(&self) -> u64 {
        self.generation
    }

    pub fn begin(&mut self, field: Field) -> IntentMetadata {
        self.sequence += 1;
        let id = IntentId {
            view_id: self.view_id.clone(),
            sequence: self.sequence,
        };
        self.pending.insert(field, id.clone());
        IntentMetadata {
            ui_intent_id: Some(id),
            host_navigation_generation: Some(self.generation),
        }
    }

    pub fn snapshot(
        &mut self,
        mut values: Values,
        generation: Option<u64>,
        session_id: Option<String>,
    ) -> Values {
        if let Some(session_id) = session_id.filter(|id| !id.is_empty()) {
            if self.retired_sessions.contains(&session_id) {
                return Values::new();
            }
            if self.session_id.as_ref() != Some(&session_id) {
                if let Some(previous) = self.session_id.replace(session_id) {
                    self.retired_sessions.insert(previous);
                    self.pending.clear();
                }
                self.generation = 0;
                self.last_navigation = None;
            }
        }
        if let Some(generation) = generation {
            if generation < self.generation {
                return Values::new();
            }
            self.generation = generation;
        }
        self.authoritative.extend(values.clone());
        values.retain(|field, _| !self.pending.contains_key(field));
        values
    }

    pub fn result(&mut self, result: IntentResult) -> Option<Values> {
        let field = result.field;
        if self.pending.get(&field) != Some(&result.ui_intent_id) {
            return None;
        }
        self.generation = self.generation.max(result.host_navigation_generation);
        self.pending.remove(&field);
        self.authoritative.insert(field, result.value.clone());
        Some(Values::from([(field, result.value)]))
    }

    pub fn blocked(&mut self, field: Field, id: Option<IntentId>) -> Values {
        if id
            .as_ref()
            .is_none_or(|id| self.pending.get(&field) != Some(id))
        {
            return Values::new();
        }
        self.pending.remove(&field);
        Values::from([(field, self.authoritative.get(&field).cloned().flatten())])
    }

    pub fn navigate(
        &mut self,
        generation: u64,
        values: Values,
        session_id: Option<String>,
    ) -> Values {
        if session_id.filter(|id| !id.is_empty()).is_some_and(|id| {
            self.session_id
                .as_ref()
                .is_some_and(|current| *current != id)
        }) || generation < self.generation
            || self.last_navigation.is_some_and(|last| generation <= last)
        {
            return Values::new();
        }
        self.generation = generation;
        self.last_navigation = Some(generation);
        for field in values.keys() {
            self.pending.remove(field);
        }
        self.authoritative.extend(values.clone());
        values
    }

    pub fn reset(&mut self) {
        self.pending.clear();
    }
}
