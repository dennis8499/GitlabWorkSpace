use std::collections::HashSet;

use serde::{Deserialize, Serialize};

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Node {
    id: String,
    is_root: bool,
    board_ids: Vec<u64>,
}

#[derive(Deserialize)]
pub struct Edge {
    source: String,
    target: String,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Selection {
    node_indices: Vec<usize>,
    edge_indices: Vec<usize>,
    root_count: usize,
}

pub fn select(
    nodes: &[Node],
    edges: &[Edge],
    matching: &[String],
    board: Option<u64>,
) -> Selection {
    let matching: HashSet<&str> = matching.iter().map(String::as_str).collect();
    let roots: HashSet<&str> = nodes
        .iter()
        .filter(|node| {
            node.is_root
                && matching.contains(node.id.as_str())
                && board.is_none_or(|board| node.board_ids.contains(&board))
        })
        .map(|node| node.id.as_str())
        .collect();

    let mut included = roots.clone();
    for edge in edges {
        if roots.contains(edge.source.as_str()) {
            included.insert(edge.target.as_str());
        }
        if roots.contains(edge.target.as_str()) {
            included.insert(edge.source.as_str());
        }
    }

    Selection {
        node_indices: nodes
            .iter()
            .enumerate()
            .filter_map(|(index, node)| included.contains(node.id.as_str()).then_some(index))
            .collect(),
        edge_indices: edges
            .iter()
            .enumerate()
            .filter_map(|(index, edge)| {
                let source = edge.source.as_str();
                let target = edge.target.as_str();
                (included.contains(source)
                    && included.contains(target)
                    && (roots.contains(source) || roots.contains(target)))
                .then_some(index)
            })
            .collect(),
        root_count: roots.len(),
    }
}
