use serde::{Deserialize, Serialize};

#[derive(Debug, Deserialize)]
pub struct Commit {
    pub hash: String,
    pub parents: Vec<String>,
}

#[derive(Clone, Debug, Deserialize, PartialEq, Eq, Serialize)]
#[serde(rename_all = "lowercase")]
pub enum Anchor {
    Top,
    Node,
    Bottom,
}

#[derive(Clone, Debug, Deserialize, PartialEq, Eq, Serialize)]
pub struct Segment {
    pub from: usize,
    pub to: usize,
    pub start: Anchor,
    pub end: Anchor,
    pub color: usize,
}

#[derive(Clone, Debug, Deserialize, PartialEq, Eq, Serialize)]
pub struct Row {
    pub lane: usize,
    pub color: usize,
    pub segments: Vec<Segment>,
}

#[derive(Debug, PartialEq, Eq, Serialize)]
pub struct Layout<'a> {
    pub rows: Vec<(&'a str, Row)>,
    pub lanes: usize,
}

#[derive(Clone, Copy)]
struct PendingParent<'a> {
    hash: &'a str,
    color: usize,
}

fn empty_lane(active: &[Option<PendingParent<'_>>]) -> usize {
    active
        .iter()
        .position(Option::is_none)
        .unwrap_or(active.len())
}

fn take_color(next_color: &mut usize) -> usize {
    let color = *next_color;
    *next_color += 1;
    color
}

/// Keep a lane open for each unresolved parent, including parents on the next page.
pub fn layout_git_graph(commits: &[Commit]) -> Layout<'_> {
    let mut active: Vec<Option<PendingParent<'_>>> = Vec::new();
    let mut rows = Vec::with_capacity(commits.len());
    let mut lanes = 1;
    let mut next_color = 0;

    for commit in commits {
        let pending_lane = active
            .iter()
            .position(|pending| pending.is_some_and(|parent| parent.hash == commit.hash));
        let (lane, color) = pending_lane
            .and_then(|lane| active[lane].map(|parent| (lane, parent.color)))
            .unwrap_or_else(|| (empty_lane(&active), take_color(&mut next_color)));
        let mut segments = Vec::new();

        for (index, pending) in active.iter_mut().enumerate() {
            let Some(parent) = *pending else { continue };
            let joins_node = parent.hash == commit.hash;
            segments.push(Segment {
                from: index,
                to: if joins_node { lane } else { index },
                start: Anchor::Top,
                end: if joins_node {
                    Anchor::Node
                } else {
                    Anchor::Bottom
                },
                color: parent.color,
            });
            if joins_node {
                *pending = None;
            }
        }

        for (parent_index, hash) in commit.parents.iter().enumerate() {
            let existing = active.iter().enumerate().find_map(|(index, pending)| {
                pending
                    .filter(|parent| parent.hash == hash)
                    .map(|parent| (index, parent.color))
            });
            let (target, parent_color) = existing.unwrap_or_else(|| {
                let first_parent = parent_index == 0;
                let parent_color = if first_parent {
                    color
                } else {
                    take_color(&mut next_color)
                };
                let target = if first_parent && active.get(lane).is_none_or(Option::is_none) {
                    lane
                } else {
                    empty_lane(&active)
                };
                let pending = Some(PendingParent {
                    hash,
                    color: parent_color,
                });
                if target == active.len() {
                    active.push(pending);
                } else {
                    active[target] = pending;
                }
                (target, parent_color)
            });
            segments.push(Segment {
                from: lane,
                to: target,
                start: Anchor::Node,
                end: Anchor::Bottom,
                color: parent_color,
            });
        }

        lanes = lanes.max(lane + 1).max(active.len());
        rows.push((
            commit.hash.as_str(),
            Row {
                lane,
                color,
                segments,
            },
        ));
    }
    Layout { rows, lanes }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn commit(hash: &str, parents: &[&str]) -> Commit {
        Commit {
            hash: hash.into(),
            parents: parents.iter().map(|parent| (*parent).into()).collect(),
        }
    }

    #[test]
    fn preserves_merge_lanes_across_history_pages() {
        let commits = [
            commit("merge", &["a", "b"]),
            commit("a", &["root"]),
            commit("b", &["root"]),
            commit("root", &[]),
        ];
        let first_page = layout_git_graph(&commits[..2]);
        let full = layout_git_graph(&commits);
        assert_eq!(first_page.rows, full.rows[..2]);
        assert_eq!(full.lanes, 2);
        let root = &full.rows[3].1;
        assert_eq!(
            root.segments,
            [Segment {
                from: 0,
                to: 0,
                start: Anchor::Top,
                end: Anchor::Node,
                color: 0
            }]
        );
    }
}
