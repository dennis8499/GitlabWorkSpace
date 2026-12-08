use std::collections::HashSet;

use indexmap::IndexSet;

const MAX_SAFE_INTEGER: f64 = 9_007_199_254_740_991.0;

fn as_safe_id(value: f64) -> Option<i64> {
    (value.abs() <= MAX_SAFE_INTEGER && value.fract() == 0.0).then_some(value as i64)
}

pub fn reconcile(selected: &[f64], available: &[f64]) -> Vec<f64> {
    let available: HashSet<_> = available.iter().copied().filter_map(as_safe_id).collect();
    selected
        .iter()
        .copied()
        .filter_map(as_safe_id)
        .filter(|id| available.contains(id))
        .collect::<IndexSet<_>>()
        .into_iter()
        .map(|id| id as f64)
        .collect()
}

pub fn toggle(selected: &[f64], projects: &[f64], checked: bool) -> Vec<f64> {
    let mut result: IndexSet<_> = selected.iter().copied().filter_map(as_safe_id).collect();
    let projects = projects.iter().copied().filter_map(as_safe_id);
    if checked {
        result.extend(projects);
    } else {
        let projects: HashSet<_> = projects.collect();
        result.retain(|id| !projects.contains(id));
    }
    result.into_iter().map(|id| id as f64).collect()
}
