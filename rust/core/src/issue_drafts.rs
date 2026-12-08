use std::collections::HashSet;

use serde::{Deserialize, Serialize};
use serde_json::Value;

use crate::text::ecmascript_trim as trim;

pub const MAX_BUNDLE_BYTES: usize = 256 * 1024;
pub const BUNDLE_TOO_LARGE: &str = "Issue 草稿超過 256 KB，請拆成較小的匯入批次。";
const SCHEMA: &str = "IssueDraftBundle/v1";
const MARKER_PREFIX: &str = "<!-- gitlab-workspace:analysis=";
const INVALID_IDENTIFIER: &str = "草稿識別碼只能包含英文字母、數字、句點、底線、冒號或連字號。";

#[derive(Deserialize, Serialize)]
pub struct Evidence {
    path: String,
    claim: String,
}

#[derive(Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Draft {
    id: String,
    project_path: String,
    title: String,
    description: String,
    acceptance_criteria: Vec<String>,
    source_evidence: Vec<Evidence>,
    #[serde(skip_serializing_if = "Option::is_none")]
    labels: Option<Vec<String>>,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Bundle {
    schema: &'static str,
    analysis_id: String,
    drafts: Vec<Draft>,
}

pub fn parse(raw: Value) -> Result<Bundle, String> {
    let value = raw.as_object().ok_or("草稿內容必須是一個 JSON 物件。")?;
    if value.get("schema").and_then(Value::as_str) != Some(SCHEMA) {
        return Err("不支援此 Issue 草稿版本；需要 IssueDraftBundle/v1。".to_owned());
    }
    let analysis_id = checked_text(value.get("analysisId"), "analysisId", 128)?;
    check_identifier(&analysis_id)?;
    let rows = value
        .get("drafts")
        .and_then(Value::as_array)
        .filter(|items| (1..=100).contains(&items.len()))
        .ok_or("Issue 草稿需包含 1 到 100 筆。")?;
    let mut used = HashSet::new();
    let mut drafts = Vec::with_capacity(rows.len());
    for (index, row) in rows.iter().enumerate() {
        let number = index + 1;
        let row = row
            .as_object()
            .ok_or_else(|| format!("第 {number} 筆 Issue 草稿格式無效。"))?;
        let id = checked_text(row.get("id"), &format!("第 {number} 筆草稿 ID"), 128)?;
        if !used.insert(id.clone()) {
            return Err(format!("草稿 ID 重複：{id}"));
        }
        check_identifier(&id)?;
        let project_path = checked_text(
            row.get("projectPath"),
            &format!("第 {number} 筆專案路徑"),
            500,
        )?;
        let title = checked_text(row.get("title"), &format!("第 {number} 筆標題"), 1024)?;
        let description = row
            .get("description")
            .and_then(Value::as_str)
            .map(trim)
            .unwrap_or_default();
        let description = cut_text(description, 20_000).to_owned();
        let acceptance_criteria = string_list(
            row.get("acceptanceCriteria"),
            &format!("第 {number} 筆驗收條件"),
            50,
            1000,
        )?;
        if acceptance_criteria.is_empty() {
            return Err(format!("第 {number} 筆草稿至少要有一項驗收條件。"));
        }
        let raw_evidence = row
            .get("sourceEvidence")
            .and_then(Value::as_array)
            .filter(|items| items.len() <= 100)
            .ok_or_else(|| format!("第 {number} 筆程式證據格式無效。"))?;
        let mut source_evidence = raw_evidence
            .iter()
            .enumerate()
            .map(|(index, item)| {
                let item = item
                    .as_object()
                    .ok_or_else(|| format!("第 {number} 筆程式證據 {} 格式無效。", index + 1))?;
                Ok::<_, String>(Evidence {
                    path: checked_text(item.get("path"), &format!("第 {number} 筆證據路徑"), 1200)?,
                    claim: checked_text(
                        item.get("claim"),
                        &format!("第 {number} 筆證據說明"),
                        3000,
                    )?,
                })
            })
            .collect::<Result<Vec<_>, _>>()?;
        let labels = row
            .get("labels")
            .map(|labels| string_list(Some(labels), &format!("第 {number} 筆 Labels"), 50, 100))
            .transpose()?;
        for evidence in &mut source_evidence {
            let path = evidence.path.replace('\\', "/");
            let drive =
                matches!(path.as_bytes(), [letter, b':', ..] if letter.is_ascii_alphabetic());
            if path.starts_with('/')
                || drive
                || path.split('/').any(|part| matches!(part, ".." | "."))
            {
                return Err(format!(
                    "Evidence path for draft {id} must stay within the selected repository."
                ));
            }
            evidence.path = path;
        }
        drafts.push(Draft {
            id,
            project_path,
            title,
            description,
            acceptance_criteria,
            source_evidence,
            labels,
        });
    }
    Ok(Bundle {
        schema: SCHEMA,
        analysis_id,
        drafts,
    })
}

pub fn description(analysis_id: &str, draft: &Draft) -> Result<String, &'static str> {
    check_identifier(analysis_id)?;
    check_identifier(&draft.id)?;
    let mut sections = Vec::new();
    let description = trim(&draft.description);
    if !description.is_empty() {
        sections.push(description.to_owned());
    }
    let checklist = draft
        .acceptance_criteria
        .iter()
        .map(|criterion| format!("- [ ] {criterion}"))
        .collect::<Vec<_>>()
        .join("\n");
    sections.push(format!("## 驗收條件\n{checklist}"));
    if !draft.source_evidence.is_empty() {
        let rows = draft
            .source_evidence
            .iter()
            .map(|evidence| {
                format!(
                    "- \x60{}\x60：{}",
                    evidence.path.replace('\x60', "\\\x60"),
                    evidence.claim
                )
            })
            .collect::<Vec<_>>()
            .join("\n");
        sections.push(format!("## 程式碼證據\n{rows}"));
    }
    sections.push(format!(
        "{MARKER_PREFIX}{analysis_id}:draft={} -->",
        draft.id
    ));
    Ok(sections.join("\n\n"))
}

pub fn first_marker_matches(description: &str, analysis_id: &str, draft_id: &str) -> bool {
    description
        .match_indices(MARKER_PREFIX)
        .find_map(|(index, prefix)| {
            let text = &description[index + prefix.len()..];
            let end = text
                .as_bytes()
                .iter()
                .take(264)
                .position(|&byte| byte == b' ')?;
            let suffix = text.get(end..end + 4)?;
            let (analysis, draft) = text[..end].split_once(":draft=")?;
            (suffix == " -->"
                && check_identifier(analysis).is_ok()
                && check_identifier(draft).is_ok())
            .then_some((analysis, draft))
        })
        == Some((analysis_id, draft_id))
}

pub fn project_path_matches(path: &str, project_path: &str) -> bool {
    project_path.to_lowercase() == trim(path).to_lowercase()
}

fn checked_text(value: Option<&Value>, label: &str, maximum: usize) -> Result<String, String> {
    value
        .and_then(Value::as_str)
        .filter(|value| !value.contains(['\0', '\r']))
        .map(trim)
        .filter(|value| !value.is_empty() && value.encode_utf16().count() <= maximum)
        .map(str::to_owned)
        .ok_or_else(|| format!("{label} 必須是 1 到 {maximum} 個字元的文字。"))
}

fn string_list(
    value: Option<&Value>,
    label: &str,
    maximum: usize,
    item_length: usize,
) -> Result<Vec<String>, String> {
    let items = value
        .and_then(Value::as_array)
        .filter(|items| items.len() <= maximum && items.iter().all(Value::is_string))
        .ok_or_else(|| format!("{label} 格式無效。"))?;
    let normalized = items
        .iter()
        .map(|item| checked_text(Some(item), label, item_length))
        .collect::<Result<Vec<_>, _>>()?;
    let unique: HashSet<_> = normalized.iter().collect();
    if unique.len() != normalized.len() {
        return Err(format!("{label} 不可包含重複項目。"));
    }
    Ok(normalized)
}

fn check_identifier(value: &str) -> Result<(), &'static str> {
    if (1..=128).contains(&value.len())
        && value
            .bytes()
            .all(|byte| byte.is_ascii_alphanumeric() || b"._:-".contains(&byte))
    {
        Ok(())
    } else {
        Err(INVALID_IDENTIFIER)
    }
}

fn cut_text(value: &str, maximum: usize) -> &str {
    let mut remaining = maximum;
    for (index, ch) in value.char_indices() {
        let length = ch.len_utf16();
        if length > remaining {
            return &value[..index];
        }
        remaining -= length;
    }
    value
}
