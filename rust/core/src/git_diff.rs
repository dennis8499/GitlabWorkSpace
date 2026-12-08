use serde::Serialize;
use std::collections::HashSet;
use std::fmt::Write;

#[derive(Serialize)]
#[serde(rename_all = "lowercase")]
enum LineKind {
    Meta,
    Context,
    Add,
    Remove,
    Hunk,
}

#[derive(Serialize)]
pub struct DiffLine<'a> {
    text: &'a str,
    kind: LineKind,
    hunk: i32,
}

fn addition(line: &str) -> bool {
    line.starts_with('+') && !line.starts_with("+++")
}

fn removal(line: &str) -> bool {
    line.starts_with('-') && !line.starts_with("---")
}

pub fn diff_lines(diff: &str) -> Vec<DiffLine<'_>> {
    let mut rows = diff.split('\n').peekable();
    let mut hunk = -1;
    let mut lines = Vec::new();
    while let Some(row) = rows.next() {
        let text = if rows.peek().is_some() {
            row.strip_suffix('\r').unwrap_or(row)
        } else {
            row
        };
        let kind = if text.starts_with("@@") {
            hunk += 1;
            LineKind::Hunk
        } else if addition(text) {
            LineKind::Add
        } else if removal(text) {
            LineKind::Remove
        } else if [
            "diff --git ",
            "index ",
            "---",
            "+++",
            "new file",
            "deleted file",
        ]
        .iter()
        .any(|prefix| text.starts_with(prefix))
        {
            LineKind::Meta
        } else {
            LineKind::Context
        };
        lines.push(DiffLine { text, kind, hunk });
    }
    lines
}

fn hunk_offsets(row: &str) -> Option<(u64, u64)> {
    fn start(range: &str) -> Option<u64> {
        let digits =
            |part: &str| !part.is_empty() && part.bytes().all(|byte| byte.is_ascii_digit());
        let (start, count) = range
            .split_once(',')
            .map_or((range, None), |(start, count)| (start, Some(count)));
        if !digits(start) || count.is_some_and(|count| !digits(count)) {
            return None;
        }
        start.parse().ok()
    }
    let (old, rest) = row.strip_prefix("@@ -")?.split_once(" +")?;
    let (new, _) = rest.split_once(" @@")?;
    Some((start(old)?, start(new)?))
}

pub fn selected_patch(diff: &str, file: &str, selected_lines: &[f64]) -> String {
    if file.is_empty() || file.contains(['\0', '\r', '\n']) {
        return String::new();
    }
    // Preserve content CR bytes and Git's explicit EOF markers in the applied patch.
    let rows: Vec<_> = diff.split('\n').collect();
    let header: Vec<_> = rows
        .iter()
        .copied()
        .filter(|row| {
            ["diff --git ", "--- ", "+++ "]
                .iter()
                .any(|prefix| row.starts_with(prefix))
        })
        .collect();
    if !header.iter().any(|row| row.contains(&format!("a/{file}")))
        || !header.iter().any(|row| row.contains(&format!("b/{file}")))
    {
        return String::new();
    }
    let chosen: HashSet<_> = selected_lines
        .iter()
        .copied()
        .filter(|line| *line >= 0.0 && *line < rows.len() as f64 && line.fract() == 0.0)
        .map(|line| line as usize)
        .collect();
    let mut old_line = 0_u64;
    let mut new_line = 0_u64;
    let mut hunks = String::new();
    for (index, row) in rows.iter().copied().enumerate() {
        if let Some((old, new)) = hunk_offsets(row) {
            (old_line, new_line) = (old, new);
            continue;
        }
        if row.starts_with("\\ No newline") {
            continue;
        }
        let added = addition(row);
        let removed = removal(row);
        if added || removed {
            if chosen.contains(&index) {
                let _ = writeln!(
                    hunks,
                    "@@ -{old_line},{} +{new_line},{} @@\n{row}",
                    u8::from(removed),
                    u8::from(added)
                );
                if let Some(marker) = rows
                    .get(index + 1)
                    .filter(|row| row.starts_with("\\ No newline"))
                {
                    hunks.push_str(marker);
                    hunks.push('\n');
                }
            }
            if added {
                new_line = new_line.saturating_add(1);
            }
            if removed {
                old_line = old_line.saturating_add(1);
            }
        } else if !["diff --git ", "index ", "--- ", "+++ ", "@@"]
            .iter()
            .any(|prefix| row.starts_with(prefix))
        {
            old_line = old_line.saturating_add(1);
            new_line = new_line.saturating_add(1);
        }
    }
    if hunks.is_empty() {
        return hunks;
    }
    let mut patch = String::new();
    for row in header.first().copied().into_iter().chain(
        header
            .iter()
            .copied()
            .filter(|row| row.starts_with("--- ") || row.starts_with("+++ ")),
    ) {
        patch.push_str(row);
        patch.push('\n');
    }
    patch.push_str(&hunks);
    patch
}
