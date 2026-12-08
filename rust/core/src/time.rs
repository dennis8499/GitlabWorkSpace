use serde::{Deserialize, Serialize};
use std::fmt::Write;

const MAX_ENTRIES: usize = 250;
const MAX_SAFE_INTEGER: u64 = 9_007_199_254_740_991;
const INVALID_DURATION: &str = "時間請使用例如 45m、1h30m 或 90s 的格式。";
const POSITIVE_DURATION: &str = "工時必須大於零。";
const STOP_BEFORE_EDIT: &str = "請先停止這筆工時，再修改或送出。";

pub fn parse_duration(input: &str) -> Result<f64, &'static str> {
    let input = crate::text::ecmascript_trim(input);
    if input.is_empty() || input.len() > 32 {
        return Err(INVALID_DURATION);
    }
    let mut parts = Vec::new();
    let mut rest = input.as_bytes();
    let mut prior = u64::MAX;
    while !rest.is_empty() {
        let end = rest
            .iter()
            .position(|byte| !byte.is_ascii_digit())
            .ok_or(INVALID_DURATION)?;
        if end == 0 {
            return Err(INVALID_DURATION);
        }
        let factor = match rest[end].to_ascii_lowercase() {
            b'h' => 3600,
            b'm' => 60,
            b's' => 1,
            _ => return Err(INVALID_DURATION),
        };
        if factor >= prior {
            return Err(INVALID_DURATION);
        }
        parts.push((&rest[..end], factor));
        prior = factor;
        rest = &rest[end + 1..];
    }
    let mut duration = 0_u64;
    for (digits, factor) in parts {
        let mut amount = 0_u64;
        for digit in digits {
            amount = amount * 10 + u64::from(digit - b'0');
            if amount > MAX_SAFE_INTEGER {
                return Err("工時超出允許範圍。");
            }
        }
        duration = duration
            .checked_add(amount.checked_mul(factor).ok_or(POSITIVE_DURATION)?)
            .ok_or(POSITIVE_DURATION)?;
    }
    if duration == 0 || duration > MAX_SAFE_INTEGER {
        return Err(POSITIVE_DURATION);
    }
    Ok(duration as f64)
}

pub fn gitlab_duration(seconds: f64) -> Result<String, &'static str> {
    if !(1.0..=MAX_SAFE_INTEGER as f64).contains(&seconds) || seconds.fract() != 0.0 {
        return Err(POSITIVE_DURATION);
    }
    let seconds = seconds as u64;
    let mut output = String::new();
    for (value, unit) in [
        (seconds / 3600, 'h'),
        (seconds % 3600 / 60, 'm'),
        (seconds % 60, 's'),
    ] {
        if value != 0 {
            let _ = write!(output, "{value}{unit}");
        }
    }
    Ok(output)
}

#[derive(Clone, Copy, Deserialize, PartialEq, Eq, Serialize)]
#[serde(rename_all = "kebab-case")]
pub enum Phase {
    Running,
    Paused,
    Ready,
    Sending,
    Posted,
    Uncertain,
    NeedsReview,
}

#[derive(Clone, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Entry {
    pub id: String,
    pub project_id: f64,
    pub project_path: String,
    pub issue_iid: f64,
    pub title: String,
    pub elapsed_seconds: f64,
    pub phase: Phase,
    pub summary: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub spent_at: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub last_error: Option<String>,
    pub updated_at: f64,
}

#[derive(Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum SubmissionOutcome {
    Applied,
    None,
    Unknown,
}

pub enum Tick {
    Unchanged,
    Changed,
    Persist,
}

#[derive(Default)]
pub struct TimerLedger {
    pub entries: Vec<Entry>,
    active_id: Option<String>,
    last_tick_at: Option<f64>,
    pub last_save_at: f64,
    remainder_ms: f64,
}

impl TimerLedger {
    pub fn restore(&mut self, entries: Vec<Entry>, now: f64) -> bool {
        *self = Self {
            entries,
            ..Self::default()
        };
        let mut changed = false;
        for entry in &mut self.entries {
            entry.phase = match entry.phase {
                Phase::Running => Phase::NeedsReview,
                Phase::Sending => Phase::Uncertain,
                _ => continue,
            };
            entry.updated_at = now;
            changed = true;
        }
        changed
    }

    fn clear_active(&mut self) {
        self.active_id = None;
        self.last_tick_at = None;
        self.remainder_ms = 0.0;
    }

    fn activate(&mut self, id: String, now: f64) {
        self.active_id = Some(id);
        self.last_tick_at = Some(now);
        self.last_save_at = now;
        self.remainder_ms = 0.0;
    }

    pub fn tick(&mut self, now: f64) -> Tick {
        let Some(active) = self.active_id.as_ref().and_then(|id| {
            self.entries
                .iter_mut()
                .find(|entry| entry.id == *id && entry.phase == Phase::Running)
        }) else {
            self.last_tick_at = None;
            return Tick::Unchanged;
        };
        let Some(last) = self.last_tick_at.replace(now) else {
            return Tick::Unchanged;
        };
        let elapsed = now - last;
        if !(0.0..=60_000.0).contains(&elapsed) {
            active.phase = Phase::NeedsReview;
            active.updated_at = now;
            self.clear_active();
            return Tick::Persist;
        }
        let millis = self.remainder_ms + elapsed;
        let seconds = (millis / 1000.0).floor();
        self.remainder_ms = millis % 1000.0;
        if seconds == 0.0 {
            return Tick::Unchanged;
        }
        active.elapsed_seconds += seconds;
        active.updated_at = now;
        if now - self.last_save_at >= 10_000.0 {
            Tick::Persist
        } else {
            Tick::Changed
        }
    }

    fn unfinished(&self) -> usize {
        self.entries
            .iter()
            .filter(|entry| entry.phase != Phase::Posted)
            .count()
    }

    pub fn require_capacity(&self) -> Result<(), &'static str> {
        if self.unfinished() >= MAX_ENTRIES {
            return Err("未完成工時已達 250 筆上限，請先送出或確認現有工時後再新增。");
        }
        Ok(())
    }

    pub fn add(&mut self, entry: Entry) -> Result<Entry, &'static str> {
        self.require_capacity()?;
        if entry.phase == Phase::Running {
            if self
                .entries
                .iter()
                .any(|entry| matches!(entry.phase, Phase::Running | Phase::Paused))
            {
                return Err("請先暫停或結束目前的 Issue 計時，再開始另一筆工時。");
            }
            self.activate(entry.id.clone(), entry.updated_at);
        }
        self.entries.insert(0, entry.clone());
        let mut history = MAX_ENTRIES.saturating_sub(self.unfinished());
        self.entries.retain(|entry| {
            if entry.phase != Phase::Posted {
                return true;
            }
            if history == 0 {
                return false;
            }
            history -= 1;
            true
        });
        Ok(entry)
    }

    fn entry(&self, id: &str) -> Result<&Entry, &'static str> {
        self.entries
            .iter()
            .find(|entry| entry.id == id)
            .ok_or("找不到這筆工時。")
    }

    fn entry_mut(&mut self, id: &str) -> Result<&mut Entry, &'static str> {
        self.entries
            .iter_mut()
            .find(|entry| entry.id == id)
            .ok_or("找不到這筆工時。")
    }

    pub fn require_editable(&self, id: &str) -> Result<(), &'static str> {
        if !matches!(
            self.entry(id)?.phase,
            Phase::Ready | Phase::Uncertain | Phase::NeedsReview
        ) {
            return Err(STOP_BEFORE_EDIT);
        }
        Ok(())
    }

    pub fn edit(
        &mut self,
        id: &str,
        elapsed: f64,
        summary: String,
        spent_at: Option<String>,
        now: f64,
    ) -> Result<Entry, &'static str> {
        self.require_editable(id)?;
        let entry = self.entry_mut(id)?;
        entry.elapsed_seconds = elapsed;
        entry.summary = summary;
        entry.spent_at = spent_at;
        entry.phase = Phase::Ready;
        entry.last_error = None;
        entry.updated_at = now;
        Ok(entry.clone())
    }

    pub fn pause(&mut self, id: &str, now: f64) -> Result<Entry, &'static str> {
        let entry = self.entry_mut(id)?;
        if entry.phase != Phase::Running {
            return Err("這筆工時目前沒有在計時。");
        }
        entry.phase = Phase::Paused;
        entry.updated_at = now;
        let entry = entry.clone();
        self.clear_active();
        Ok(entry)
    }

    pub fn resume(&mut self, id: &str, now: f64) -> Result<Entry, &'static str> {
        if self
            .entries
            .iter()
            .any(|entry| entry.id != id && matches!(entry.phase, Phase::Running | Phase::Paused))
        {
            return Err("請先暫停或結束目前的 Issue 計時，再繼續這筆工時。");
        }
        let entry = self.entry_mut(id)?;
        if !matches!(entry.phase, Phase::Paused | Phase::NeedsReview) {
            return Err("這筆工時不能繼續計時。");
        }
        entry.phase = Phase::Running;
        entry.updated_at = now;
        let entry = entry.clone();
        self.activate(entry.id.clone(), now);
        Ok(entry)
    }

    pub fn stop(&mut self, id: &str, now: f64) -> Result<Entry, &'static str> {
        let entry = self.entry_mut(id)?;
        if !matches!(
            entry.phase,
            Phase::Running | Phase::Paused | Phase::NeedsReview
        ) {
            return Err("這筆工時已停止。");
        }
        entry.phase = Phase::Ready;
        entry.updated_at = now;
        let entry = entry.clone();
        self.clear_active();
        Ok(entry)
    }

    pub fn begin_submission(&mut self, id: &str, now: f64) -> Result<Entry, &'static str> {
        let entry = self.entry_mut(id)?;
        if entry.phase != Phase::Ready {
            return Err("這筆工時需要確認後才能送出，請先編輯並儲存。");
        }
        entry.phase = Phase::Sending;
        entry.last_error = None;
        entry.updated_at = now;
        Ok(entry.clone())
    }

    pub fn cancel_unsaved_submission(&mut self, id: &str, error: String) {
        if let Ok(entry) = self.entry_mut(id)
            && entry.phase == Phase::Sending
        {
            entry.phase = Phase::Ready;
            entry.last_error = Some(error);
        }
    }

    pub fn finish_submission(
        &mut self,
        id: &str,
        outcome: SubmissionOutcome,
        error: Option<String>,
        now: f64,
    ) -> Result<Entry, &'static str> {
        let entry = self.entry_mut(id)?;
        if entry.phase != Phase::Sending {
            return Err("這筆工時狀態已變更，請重新整理。");
        }
        entry.phase = match outcome {
            SubmissionOutcome::Applied => Phase::Posted,
            SubmissionOutcome::None => Phase::Ready,
            SubmissionOutcome::Unknown => Phase::Uncertain,
        };
        entry.last_error = error;
        entry.updated_at = now;
        Ok(entry.clone())
    }

    pub fn acknowledge(&mut self, id: &str, now: f64) -> Result<(), &'static str> {
        let entry = self.entry_mut(id)?;
        if !matches!(
            entry.phase,
            Phase::Sending | Phase::Uncertain | Phase::NeedsReview
        ) {
            return Err("只有待確認的工時可以標記為已送出。");
        }
        entry.phase = Phase::Posted;
        entry.updated_at = now;
        Ok(())
    }
}
