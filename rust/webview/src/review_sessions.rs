use gitlab_workspace_core::workflow_actions::{ReviewState, retry_private_refs, review_actions};
use js_sys::Function;
use serde::Deserialize;
use wasm_bindgen::prelude::*;
use yew::prelude::*;

#[derive(Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
struct Model {
    tool: String,
    sessions: Vec<Session>,
    error: Option<String>,
    can_run: bool,
    #[serde(default)]
    can_load_progress: bool,
    private_ref_cleanup_retry: bool,
}

#[derive(Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
struct Session {
    #[serde(flatten)]
    state: ReviewState,
    request_id: String,
    repository: String,
    base: String,
    head: String,
    phase: String,
    updated_at: String,
    fetch_count: u64,
    pack_cache_hits: u64,
    error: Option<String>,
    base_sha: Option<String>,
    head_sha: Option<String>,
    captured_at: Option<String>,
    last_check_at: Option<String>,
    remaining: Option<Vec<(String, u64)>>,
    budget: Option<Budget>,
    progress: Option<Progress>,
    release_progress: Option<ReleaseProgress>,
    release_progress_error: Option<String>,
    publication_details: Option<Vec<String>>,
    publication_diagnostic: Option<PublicationDiagnostic>,
    review_outcome: Option<Outcome>,
    git_coordination: Option<Coordination>,
    #[serde(default)]
    sync_observations: Vec<Observation>,
}

#[derive(Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
struct Budget {
    profile: String,
    phase: String,
    elapsed_seconds: f64,
    limit_seconds: Option<f64>,
}

#[derive(Deserialize, PartialEq)]
struct Counts {
    completed: u64,
    total: u64,
}

#[derive(Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
struct Progress {
    #[serde(flatten)]
    counts: Counts,
    operation_id: Option<String>,
    stage: Option<String>,
    activity: Option<String>,
    validation: Option<Vec<(String, Counts)>>,
}

#[derive(Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
struct Outcome {
    review_complete: Option<bool>,
    #[serde(default)]
    gaps: Vec<String>,
    release_counts: Option<ReleaseCounts>,
}

#[derive(Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
struct ReleaseCounts {
    blocker_count: Option<u64>,
    gap_count: Option<u64>,
    pending_confirmation_count: Option<u64>,
}

#[derive(Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
struct ReleaseProgress {
    pending_update: Option<bool>,
    read_evidence: Option<u64>,
    unread: Option<bool>,
    next_action: Option<String>,
    completed: u64,
    total: u64,
    remaining: Option<Vec<(String, u64)>>,
}

#[derive(Deserialize, PartialEq)]
struct PublicationDiagnostic {
    message: String,
    stage: Option<String>,
    path: Option<String>,
}

#[derive(Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
struct Coordination {
    code: String,
    lock_path: String,
    phase: Option<String>,
    native_code: Option<u32>,
}

#[derive(Deserialize, PartialEq)]
struct Observation {
    mode: String,
    at: String,
}

#[derive(Properties, PartialEq)]
struct Props {
    model: Model,
    dispatch: Function,
}

fn dispatch(callback: &Function, event: &'static str, id: Option<&str>) -> Callback<MouseEvent> {
    let callback = callback.clone();
    let id = id.map(JsValue::from_str).unwrap_or(JsValue::UNDEFINED);
    Callback::from(move |_| {
        if let Err(error) = callback.call2(&JsValue::UNDEFINED, &JsValue::from_str(event), &id) {
            wasm_bindgen::throw_val(error);
        }
    })
}

fn state_label(state: &str) -> &str {
    match state {
        "running" => "準備證據",
        "ready" => "等待語意審查",
        "reviewing" => "審查中",
        "validating" => "驗證報告",
        "published" => "報告已產生",
        "failed" => "已停止",
        "cancelled" => "已取消",
        _ => state,
    }
}

fn phase_label(phase: &str) -> &str {
    match phase {
        "preflight" => "預檢",
        "local-preflight" => "本機預檢",
        "output-preflight" => "輸出預檢",
        "branch-preflight" => "確認分支",
        "waiting-network" => "等待同步配額",
        "fetch" => "同步指定分支",
        "ref-pinning" => "固定版本",
        "snapshot-capture" => "封裝證據",
        "waiting-pack" => "等待封裝配額",
        "manifest-finalize" => "整理證據",
        "review" => "語意審查",
        "draft-repair" => "修正草稿後續跑",
        "input-repair" => "修正操作輸入後續跑",
        "wrap-up" => "停止新增追查並收尾",
        "publication-repair" => "修復報告輸出後續跑",
        "publication-retry" => "修復報告輸出後重試",
        "validation" => "驗證固定證據",
        "complete" => "發布完成",
        "terminal" => "結束",
        _ => phase,
    }
}

fn budget_label(phase: &str) -> &str {
    match phase {
        "within-budget" => "預算內審查",
        "extended-investigation" => "延長追查",
        "wrap-up" => "收尾",
        "incomplete" => "審查未完成",
        "unknown" => "審查狀態未知",
        "complete" => "審查完成",
        "stopped" => "已停止",
        _ => phase,
    }
}

fn work_label(category: &str) -> &str {
    match category {
        "changes" => "變更",
        "boundaries" => "邊界",
        "parents" => "合併來源",
        "impacts" => "影響節點",
        "repositories" => "Repo",
        "dependencies" => "部署依賴",
        "contracts" => "契約",
        "searches" => "搜尋",
        _ => category,
    }
}

fn activity_label(activity: &str) -> Option<&'static str> {
    Some(match activity {
        "source-prefetch" => "來源預讀",
        "search-prefetch" => "搜尋預讀",
        "repositories" => "Repo 核對",
        "contracts" => "契約核對",
        "searches" => "搜尋重驗",
        "complete" => "驗證完成",
        _ => return None,
    })
}

fn duration(seconds: f64) -> String {
    format!(
        "{}:{:02}",
        (seconds / 60.0).floor() as u64,
        (seconds % 60.0).floor() as u64
    )
}

fn count_text(value: Option<u64>) -> String {
    value
        .map(|number| number.to_string())
        .unwrap_or_else(|| "未知".to_owned())
}

fn progress_text(value: &Progress) -> String {
    let counts = format!("{}/{}", value.counts.completed, value.counts.total);
    let stage = value.stage.as_deref();
    if value.validation.is_some() || matches!(stage, Some("validation" | "evidence-recheck")) {
        let label = if stage == Some("evidence-recheck") {
            "固定證據重驗"
        } else {
            "固定證據驗證"
        };
        let mut text = format!("{label} {counts}");
        for (key, count) in value.validation.iter().flatten() {
            text.push_str(&format!(
                " · {} {}/{}",
                work_label(key),
                count.completed,
                count.total
            ));
        }
        if let Some(activity) = value.activity.as_deref().and_then(activity_label) {
            text.push_str(" · ");
            text.push_str(activity);
        }
        text
    } else {
        format!(
            "證據操作 {counts} · {}",
            value
                .operation_id
                .as_deref()
                .filter(|id| !id.is_empty())
                .unwrap_or("目前沒有執行中的操作")
        )
    }
}

fn render_session(session: &Session, props: &Props) -> Html {
    let state = &session.state;
    let status = state.state.as_str();
    let actions = review_actions(state, props.model.private_ref_cleanup_retry);
    let retry_refs = retry_private_refs(state, props.model.private_ref_cleanup_retry);
    let terminal = state
        .recovery
        .as_ref()
        .is_some_and(|recovery| recovery.terminal);
    let retained = state.retained_context == Some(true);
    let cleanup = state.cleanup_pending == Some(true);
    let can_run = props.model.can_run;
    let resume_label = if cleanup {
        "在 Codex Chat 重試清理"
    } else {
        "在 Codex Chat 接續審查"
    };
    let handle = |kind| dispatch(&props.dispatch, kind, Some(&session.request_id));
    let id = session.request_id.chars().take(8).collect::<String>();
    html! {
        <article key={session.request_id.clone()}>
            <div><strong>{&session.repository}</strong><small>{id}</small></div>
            <p>{format!("{} → {}", session.head, session.base)}</p>
            <p role="status">{format!("{} · {}", state_label(status), phase_label(&session.phase))}</p>
            if let Some(progress) = &session.progress {
                <p class="subtle">{progress_text(progress)}</p>
            }
            if let Some(progress) = &session.release_progress {
                <p class="subtle">{format!("固定工作清單 {}/{}；不代表語意審查已完成。", progress.completed, progress.total)}</p>
                if progress.pending_update == Some(true) {
                    <p class="warning">{"有待套用的審查更新"}</p>
                }
                if let Some(read) = progress.read_evidence {
                    <p class="subtle">{format!("已讀證據 {read} 筆")}</p>
                }
                if progress.unread == Some(true) {
                    <p class="warning">{"尚有未讀證據，請接續讀取。"}</p>
                }
                if let Some(next) = &progress.next_action {
                    <p class="subtle">{next}</p>
                }
                if let Some(remaining) = &progress.remaining {
                    <p class="subtle">{"待檢查："}{remaining.iter().map(|(key, count)| format!("{} {count}", work_label(key))).collect::<Vec<_>>().join(" · ")}</p>
                }
            }
            if let Some(details) = &session.publication_details {
                <ul class="review-publication">{for details.iter().map(|line| html! { <li>{line}</li> })}</ul>
            }
            if let Some(error) = &session.release_progress_error {
                <p class="warning" role="status">{error}</p>
            }
            if let Some(remaining) = &session.remaining {
                <p class="subtle">
                    {"最近檢查待完成："}
                    {remaining.iter().map(|(key, count)| format!("{} {count}", work_label(key))).collect::<Vec<_>>().join(" · ")}
                    {session.last_check_at.as_ref().map(|time| format!("（{time}）")).unwrap_or_default()}
                </p>
            }
            if let Some(budget) = session.budget.as_ref().filter(|budget| budget.profile == "balanced") {
                <p role="status">{format!("{} · 已用 {}／時間目標 {}", budget_label(&budget.phase), duration(budget.elapsed_seconds),
                    budget.limit_seconds.map(duration).unwrap_or_else(|| "—".to_owned()))}</p>
            }
            if status == "published" {
                <div class={classes!("review-outcome", (session.review_outcome.as_ref().and_then(|outcome| outcome.review_complete) != Some(true)).then_some("warning"))}>
                    <p>{format!("審查覆蓋：{}", match session.review_outcome.as_ref().and_then(|outcome| outcome.review_complete) {
                        Some(true) => "完整", Some(false) => "未完整", None => "未知",
                    })}</p>
                    if let Some(outcome) = &session.review_outcome {
                        if props.model.tool == "release-reviewer" {
                            <p>{format!("發布時：阻擋 {} 項 · 缺口 {} 項 · 人工核對 {} 項",
                                count_text(outcome.release_counts.as_ref().and_then(|counts| counts.blocker_count)),
                                count_text(outcome.release_counts.as_ref().and_then(|counts| counts.gap_count)),
                                count_text(outcome.release_counts.as_ref().and_then(|counts| counts.pending_confirmation_count)))}</p>
                        }
                        if !outcome.gaps.is_empty() { <ul>{for outcome.gaps.iter().map(|gap| html! { <li>{gap}</li> })}</ul> }
                    } else {
                        <p>{"發布紀錄未保存有效的審查結果摘要，無法確認初次審查完整性。"}</p>
                    }
                </div>
            }
            <details class="review-session-diagnostics">
                <summary>{"版本與診斷"}</summary>
                <p class="subtle">{format!("遠端同步 {} 次 · 物件快取 {} 份 · {}", session.fetch_count, session.pack_cache_hits, session.updated_at)}</p>
                if let Some((base, head)) = session.base_sha.as_ref().zip(session.head_sha.as_ref()) {
                    <p class="subtle">{format!("固定版本 {} → {}", head.chars().take(8).collect::<String>(), base.chars().take(8).collect::<String>())}</p>
                }
                if let Some(at) = &session.captured_at { <p class="subtle">{format!("證據擷取 {at}")}</p> }
                if let Some(coordination) = &session.git_coordination {
                    <p class="subtle">
                        {"Git 鎖 "}
                        {coordination.phase.as_ref().map(|phase| format!("{phase} · ")).unwrap_or_default()}
                        {&coordination.code}
                        {coordination.native_code.map(|code| format!(" · Win32 {code}")).unwrap_or_default()}
                        {" · "}<code>{&coordination.lock_path}</code>
                    </p>
                }
                {for session.sync_observations.iter().map(|sync| html! { <p class="subtle">{format!("遠端觀察 {} · {}", sync.mode, sync.at)}</p> })}
            </details>
            if let Some(error) = session.error.as_deref().filter(|message| !message.is_empty()) {
                <p class="warning">{error}</p>
            }
            if let Some(diagnostic) = &session.publication_diagnostic {
                <p class="warning" role="status">{format!("報告輸出失敗：{}。修復後可接續原審查重試發布。", diagnostic.message)}</p>
                if let Some(stage) = &diagnostic.stage { <p class="subtle">{format!("輸出階段：{stage}")}</p> }
                if let Some(path) = &diagnostic.path { <p class="subtle">{"輸出位置："}<code>{path}</code></p> }
            }
            if terminal {
                <p class="subtle">{"此 request 已終止，保留診斷供檢視；重新同步會建立新的審查。"}
                    {if retained { "固定證據仍保留，可清理診斷暫存。" } else { "" }}</p>
            }
            if cleanup { <p class="warning">{"報告已保存，暫存清理待重試；恢復指令會沿用既有報告。"}</p> }
            if state.private_ref_cleanup_pending == Some(true) {
                <p class="warning">{"Git 暫存 ref 待回收。"}
                    {if retry_refs { "可重試回收，或在下次同步時重新核對。" } else { "下次同步時會重新核對程序狀態。" }}</p>
            }
            <div class="review-session-actions">
                if status == "published" && props.model.can_load_progress {
                    <button class="secondary" type="button" onclick={handle("progress")}>{"讀取發布摘要"}</button>
                }
                if props.model.tool == "release-reviewer" && props.model.can_load_progress && matches!(status, "ready" | "reviewing" | "validating") {
                    <button class="secondary" type="button" onclick={handle("progress")}>{"更新進度"}</button>
                }
                if actions.report {
                    <button class="primary" type="button" onclick={handle("report")}>{"開啟報告"}</button>
                } else if can_run && actions.resume {
                    <button class="primary" type="button" onclick={handle("resume")}>{resume_label}</button>
                } else if can_run && (status == "failed" || terminal) {
                    <button class="primary" type="button" onclick={handle("refresh-run")}>{"在 Codex Chat 重新同步"}</button>
                }
                if actions.cancel {
                    <button class="secondary" type="button" onclick={handle("cancel")}>{if retry_refs {
                        "重試回收 Git 暫存 ref"
                    } else if terminal && retained { "清理診斷暫存" } else { "取消審查" }}</button>
                }
                <details class="workflow-alternatives">
                    <summary>{"其他操作"}</summary>
                    if can_run && actions.report && actions.resume {
                        <button type="button" onclick={handle("resume")}>{resume_label}</button>
                    }
                    if can_run && (actions.report || (status != "failed" && !terminal)) {
                        <button type="button" onclick={handle("refresh-run")}>{"在 Codex Chat 重新同步"}</button>
                    }
                    if actions.resume {
                        <button class="secondary" type="button" onclick={handle("copy-resume")}>{"複製恢復審查指令"}</button>
                    }
                    <button class="secondary" type="button" onclick={handle("copy-refresh")}>{"複製重新同步指令"}</button>
                    <p class="subtle">{"恢復沿用固定證據；重新同步會建立新的審查。"}</p>
                </details>
            </div>
        </article>
    }
}

#[function_component]
fn ReviewList(props: &Props) -> Html {
    let model = &props.model;
    let label = if model.tool == "merge-reviewer" {
        "本機合併審查"
    } else {
        "本機上版檢查"
    };
    html! {
        <section class="review-sessions" aria-label={label}>
            <header><h3>{label}</h3>
                <button type="button" class="secondary" onclick={dispatch(&props.dispatch, "refresh-list", None)}>{"更新審查狀態"}</button>
            </header>
            if let Some(error) = model.error.as_deref().filter(|error| !error.is_empty()) {
                <p role="status">{error}</p>
            } else if model.sessions.is_empty() {
                <p class="subtle">{"尚無審查紀錄。在 Codex Chat 送出草稿並建立審查後，這裡會顯示進度。"}</p>
            } else {
                <div class="review-session-list">{for model.sessions.iter().map(|session| render_session(session, props))}</div>
            }
            <p class="subtle">{"狀態來自本機紀錄；更新狀態不會連線 GitLab。重新同步會建立新的審查；恢復沿用同份固定證據。"}</p>
        </section>
    }
}

#[wasm_bindgen]
pub struct ReviewSessionsView {
    app: AppHandle<ReviewList>,
    dispatch: Function,
}

#[wasm_bindgen]
impl ReviewSessionsView {
    #[wasm_bindgen(constructor)]
    pub fn new(
        root: web_sys::Element,
        model: JsValue,
        dispatch: Function,
    ) -> Result<Self, JsError> {
        let props = Props {
            model: serde_wasm_bindgen::from_value(model)?,
            dispatch: dispatch.clone(),
        };
        let app = yew::Renderer::<ReviewList>::with_root_and_props(root, props).render();
        Ok(Self { app, dispatch })
    }

    pub fn update(&mut self, model: JsValue) -> Result<(), JsError> {
        self.app.update(Props {
            model: serde_wasm_bindgen::from_value(model)?,
            dispatch: self.dispatch.clone(),
        });
        Ok(())
    }

    pub fn destroy(self) {
        self.app.destroy();
    }
}
