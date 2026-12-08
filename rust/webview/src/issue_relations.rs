use js_sys::Function;
use serde::{Deserialize, Serialize};
use wasm_bindgen::prelude::*;
use web_sys::{HtmlInputElement, HtmlSelectElement};
use yew::prelude::*;

#[derive(Deserialize, PartialEq)]
struct Issue {
    id: String,
    project_id: u64,
    iid: u64,
}

#[derive(Deserialize, PartialEq)]
struct Project {
    id: u64,
    #[serde(default)]
    path_with_namespace: String,
}

#[derive(Deserialize, PartialEq)]
struct Link {
    id: u64,
    project_id: u64,
    iid: u64,
    title: String,
    web_url: Option<String>,
    link_type: Option<String>,
    issue_link_id: Option<u64>,
}

#[derive(Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
struct Task {
    id: String,
    iid: String,
    title: String,
    state: String,
    web_url: Option<String>,
}

#[derive(Deserialize, PartialEq)]
struct Permission {
    status: String,
    reason: Option<String>,
    details: Option<String>,
}

#[derive(Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
struct Permissions {
    can_manage_children: Option<Permission>,
    can_link: Option<Permission>,
}

#[derive(Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
struct Relations {
    #[serde(default)]
    links: Vec<Link>,
    #[serde(default)]
    tasks: Vec<Task>,
    parent_work_item_id: Option<String>,
    task_type_id: Option<String>,
    #[serde(default)]
    can_manage_children: bool,
    #[serde(default)]
    can_link: bool,
    availability: Option<Permissions>,
}

#[derive(Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
struct Model {
    issue: Issue,
    projects: Vec<Project>,
    data: Option<Relations>,
    busy: bool,
    error: Option<String>,
    mutation_applied: bool,
    can_reload: bool,
    show_links: bool,
    show_tasks: bool,
    blocking_relations_available: bool,
    blocking_relations_status: String,
    blocking_relations_reason: Option<String>,
}

#[derive(Properties, PartialEq)]
struct Props {
    model: Model,
    dispatch: Function,
}

#[derive(Clone, Copy, PartialEq, Serialize)]
#[serde(rename_all = "snake_case")]
enum LinkType {
    RelatesTo,
    Blocks,
    IsBlockedBy,
}

impl LinkType {
    fn parse(value: &str) -> Self {
        match value {
            "blocks" => Self::Blocks,
            "is_blocked_by" => Self::IsBlockedBy,
            _ => Self::RelatesTo,
        }
    }
}

#[derive(Serialize)]
#[serde(
    tag = "type",
    rename_all = "camelCase",
    rename_all_fields = "camelCase"
)]
enum Action {
    CreateChild {
        title: String,
    },
    AddChild {
        task_iid: u64,
    },
    Link {
        target_project_id: u64,
        target_issue_iid: u64,
        link_type: LinkType,
    },
    Unlink {
        link_id: u64,
    },
}

#[derive(Clone, Copy)]
enum Field {
    ChildTitle,
    ChildIid,
    TargetIssueIid,
}

enum Event {
    Input(Field, String),
    Project(Option<u64>),
    LinkType(LinkType),
    Submit(Action, Option<Field>),
    Open(String),
    Reload,
}

fn numeric_iid(value: &str) -> Option<u64> {
    let id = (!value.is_empty() && value.bytes().all(|byte| byte.is_ascii_digit()))
        .then(|| value.parse::<u64>().ok())??;
    (id > 0 && id < (1 << 53)).then_some(id)
}

#[derive(Clone, Eq, PartialEq)]
struct Blocker {
    reason: String,
    tone: &'static str,
    details: Option<String>,
}

impl Blocker {
    fn new(reason: impl Into<String>, tone: &'static str) -> Self {
        Self {
            reason: reason.into(),
            tone,
            details: None,
        }
    }

    fn id(&self, scope: &str) -> String {
        let hash = self
            .reason
            .encode_utf16()
            .chain(self.tone.encode_utf16())
            .chain(self.details.as_deref().unwrap_or_default().encode_utf16())
            .fold(2_166_136_261u32, |hash, unit| {
                (hash ^ u32::from(unit)).wrapping_mul(16_777_619)
            });
        format!("{scope}-{hash:08x}")
    }
}

fn hint(reason: &str) -> Blocker {
    Blocker::new(reason, "hint")
}

fn permission_blocker(permission: Option<&Permission>, fallback: &str) -> Option<Blocker> {
    if permission.is_some_and(|value| value.status == "allowed") {
        return None;
    }
    let details = permission.and_then(|value| value.details.clone());
    let tone = if details.as_ref().is_some_and(|detail| !detail.is_empty()) {
        "error"
    } else if permission.is_some_and(|value| value.status == "denied") {
        "warning"
    } else {
        "hint"
    };
    Some(Blocker {
        reason: permission
            .and_then(|value| value.reason.clone())
            .unwrap_or_else(|| fallback.to_owned()),
        tone,
        details,
    })
}

fn notices(
    groups: &[(&str, Option<Blocker>)],
    scope: &str,
    reload: Option<Callback<MouseEvent>>,
) -> Html {
    let mut visible: Vec<(&Blocker, Vec<&str>)> = Vec::new();
    for (label, blocker) in groups {
        if let Some(blocker) = blocker {
            if let Some((_, labels)) = visible.iter_mut().find(|(source, _)| *source == blocker) {
                labels.push(label);
            } else {
                visible.push((blocker, vec![label]));
            }
        }
    }
    if visible.is_empty() {
        return Html::default();
    }
    html! {
        <div class="feature-notices">
            {for visible.into_iter().map(|(item, labels)| html! {
                <div id={item.id(scope)} class={classes!("feature-notice", format!("feature-notice-{}", item.tone))}
                    role={match item.tone { "error" => Some("alert"), "warning" => Some("status"), _ => None }}>
                    <span class="feature-notice-reason">{format!("{}：{}", labels.join("、"), item.reason)}</span>
                    if let Some(details) = item.details.as_deref().filter(|details| !details.is_empty()) {
                        <details class="feature-notice-details"><summary>{"技術細節"}</summary><pre>{details}</pre></details>
                    }
                </div>
            })}
            if let Some(reload) = reload {
                <div class="feature-notice-actions"><button type="button" onclick={reload}>{"重新載入關係與權限"}</button></div>
            }
        </div>
    }
}

struct Editor {
    child_title: String,
    child_iid: String,
    target_project: Option<u64>,
    target_iid: String,
    link_type: LinkType,
    pending: Option<(Field, String)>,
    observed_busy: bool,
}

impl Editor {
    fn new(model: &Model) -> Self {
        Self {
            child_title: String::new(),
            child_iid: String::new(),
            target_iid: String::new(),
            target_project: Some(model.issue.project_id),
            link_type: LinkType::RelatesTo,
            pending: None,
            observed_busy: model.busy,
        }
    }

    fn text(&mut self, field: Field) -> &mut String {
        match field {
            Field::ChildTitle => &mut self.child_title,
            Field::ChildIid => &mut self.child_iid,
            Field::TargetIssueIid => &mut self.target_iid,
        }
    }
}

impl Component for Editor {
    type Message = Event;
    type Properties = Props;

    fn create(ctx: &Context<Self>) -> Self {
        Self::new(&ctx.props().model)
    }

    fn changed(&mut self, ctx: &Context<Self>, previous: &Props) -> bool {
        let model = &ctx.props().model;
        if model.issue.id != previous.model.issue.id {
            *self = Self::new(model);
        }
        if model.busy {
            self.observed_busy = true;
        } else if std::mem::take(&mut self.observed_busy)
            && (model.mutation_applied || model.error.as_ref().is_none_or(String::is_empty))
            && let Some((field, submitted)) = self.pending.take()
        {
            let value = self.text(field);
            if *value == submitted {
                value.clear();
            }
        }
        true
    }

    fn update(&mut self, ctx: &Context<Self>, message: Self::Message) -> bool {
        let (kind, value) = match message {
            Event::Input(field, text) => {
                *self.text(field) = text;
                return true;
            }
            Event::Project(id) => {
                self.target_project = id;
                return true;
            }
            Event::LinkType(value) => {
                self.link_type = value;
                return true;
            }
            Event::Submit(action, input) => {
                if let Some(field) = input {
                    let submitted = self.text(field).clone();
                    self.pending = Some((field, submitted));
                }
                let value = serde_wasm_bindgen::to_value(&action)
                    .expect("serializable Issue relation action");
                ("action", value)
            }
            Event::Open(url) => ("open", JsValue::from_str(&url)),
            Event::Reload => ("reload", JsValue::UNDEFINED),
        };
        if let Err(error) =
            ctx.props()
                .dispatch
                .call2(&JsValue::UNDEFINED, &JsValue::from_str(kind), &value)
        {
            wasm_bindgen::throw_val(error);
        }
        false
    }

    fn view(&self, ctx: &Context<Self>) -> Html {
        let model = &ctx.props().model;
        let data = model.data.as_ref();
        let permissions = data.and_then(|data| data.availability.as_ref());
        let error = model.error.as_deref().filter(|message| !message.is_empty());
        let waiting = model.busy.then(|| hint("正在更新 Issue 關係，請稍候。"));
        let manage = waiting.clone().or_else(|| {
            if data.is_none() {
                let mut blocker = hint("正在載入關聯與子工作，請稍候。");
                if let Some(error) = error {
                    blocker = Blocker::new("關聯與子工作讀取失敗，請重新載入。", "error");
                    blocker.details = Some(error.to_owned());
                }
                return Some(blocker);
            }
            if !data.is_some_and(|data| data.can_manage_children)
                && let Some(blocker) = permission_blocker(
                    permissions.and_then(|p| p.can_manage_children.as_ref()),
                    "尚未確認管理子工作的權限或伺服器支援狀態。",
                )
            {
                return Some(blocker);
            }
            data.and_then(|data| data.parent_work_item_id.as_ref())
                .is_none_or(String::is_empty)
                .then(|| hint("尚未取得此 Issue 的子工作識別資料，請重新載入。"))
        });
        let link = waiting.or_else(|| {
            let Some(data) = data else {
                return Some(hint("請先載入關聯資料。"));
            };
            if data.can_link {
                return None;
            }
            permission_blocker(
                permissions.and_then(|p| p.can_link.as_ref()),
                "尚未確認管理 Issue 關聯的權限。",
            )
        });
        let blocking = (!model.blocking_relations_available).then(|| {
            Blocker::new(
                model.blocking_relations_reason.as_deref().unwrap_or(
                    if model.blocking_relations_status == "unsupported" {
                        "GitLab Community Edition 不提供阻擋關聯。"
                    } else {
                        "尚未確認此 GitLab 方案是否支援阻擋關聯；一般關聯仍可使用。"
                    },
                ),
                "warning",
            )
        });
        let child = numeric_iid(&self.child_iid);
        let target_iid = numeric_iid(&self.target_iid);
        let target = self
            .target_project
            .filter(|id| model.projects.iter().any(|project| project.id == *id));
        let create_blocker = manage.clone().or_else(|| {
            if data
                .and_then(|data| data.task_type_id.as_ref())
                .is_none_or(String::is_empty)
            {
                Some(Blocker::new("伺服器未提供可建立的 Task 類型。", "warning"))
            } else {
                self.child_title
                    .trim()
                    .is_empty()
                    .then(|| hint("請先輸入子工作標題。"))
            }
        });
        let child_blocker = manage.clone().or_else(|| {
            if child.is_none() {
                Some(hint("請輸入有效的 Task 編號。"))
            } else if child == Some(model.issue.iid) {
                Some(Blocker::new("不能將 Issue 加入為自己的子工作。", "warning"))
            } else {
                data.is_some_and(|data| {
                    data.tasks
                        .iter()
                        .any(|item| item.iid == self.child_iid.trim())
                })
                .then(|| hint("這張 Task 已在子工作清單中。"))
            }
        });
        let link_blocker = link
            .clone()
            .or_else(|| {
                if self.link_type == LinkType::RelatesTo {
                    None
                } else {
                    blocking.clone()
                }
            })
            .or_else(|| {
                if target.is_none() {
                    Some(hint("請先選擇關聯專案。"))
                } else if target_iid.is_none() {
                    Some(hint("請輸入有效的 Issue 編號。"))
                } else if target == Some(model.issue.project_id)
                    && target_iid == Some(model.issue.iid)
                {
                    Some(Blocker::new("不能將 Issue 關聯到自身。", "warning"))
                } else {
                    data.is_some_and(|data| {
                        data.links.iter().any(|item| {
                            Some(item.project_id) == target && Some(item.iid) == target_iid
                        })
                    })
                    .then(|| hint("這張 Issue 已經有此關聯。"))
                }
            });
        let scope = format!(
            "issue-relations-{}",
            model.issue.id.replace(
                |c: char| !c.is_ascii_alphanumeric() && c != '-' && c != '_',
                "-"
            )
        );
        let reference =
            |blocker: &Option<Blocker>| blocker.as_ref().map(|blocker| blocker.id(&scope));
        let reload = ctx.link().callback(|_| Event::Reload);
        let edit = |field| {
            ctx.link().callback(move |event: InputEvent| {
                let input: HtmlInputElement = event.target_unchecked_into();
                Event::Input(field, input.value())
            })
        };
        let open = |url: &Option<String>| {
            url.as_ref().filter(|url| !url.is_empty()).map(|url| {
                let url = url.clone();
                ctx.link().callback(move |_| Event::Open(url.clone()))
            })
        };
        let groups = [
            ("建立子工作", create_blocker.clone()),
            ("加入既有子工作", child_blocker.clone()),
            ("建立關聯", link_blocker.clone()),
            ("阻擋／被阻擋關聯", blocking),
        ];
        html! {
            <div class="issue-relation-editor">
                if let Some(error) = error {
                    <div class={classes!("alert", model.mutation_applied.then_some("subtle"))} role="alert">
                        {error}
                        if model.mutation_applied && model.can_reload {
                            <button type="button" class="quiet" disabled={model.busy} onclick={reload.clone()}>{"重新載入關係"}</button>
                        }
                    </div>
                }
                if let Some(data) = data {
                    if model.show_links {
                        <div class="graph-detail-section"><strong>{"關聯 Issue"}</strong>
                            {for data.links.iter().map(|item| {
                                let relation = match item.link_type.as_deref() { Some("blocks") => "阻擋", Some("is_blocked_by") => "被阻擋", _ => "相關" };
                                html! { <div class="list-row" key={item.issue_link_id.unwrap_or(item.id).to_string()}>
                                    <button class="text-link" type="button" onclick={open(&item.web_url)}>{format!("{relation} · #{} {}", item.iid, item.title)}</button>
                                    if let Some(link_id) = item.issue_link_id.filter(|id| *id > 0 && data.can_link) {
                                        <button type="button" disabled={model.busy} onclick={ctx.link().callback(move |_| Event::Submit(Action::Unlink { link_id }, None))}>{"移除"}</button>
                                    }
                                </div> }
                            })}
                            if data.links.is_empty() { <span class="subtle">{"尚無關聯 Issue。"}</span> }
                        </div>
                    }
                    if model.show_tasks {
                        <div class="graph-detail-section"><strong>{if data.tasks.is_empty() { "子工作 ".to_owned() } else { format!("子工作 ({})", data.tasks.len()) }}</strong>
                            {for data.tasks.iter().map(|task| html! { <div class="list-row" key={task.id.clone()}>
                                <span class={classes!("state", task.state.clone())}>{&task.state}</span>
                                <button type="button" class="text-link" onclick={open(&task.web_url)}>{format!("#{} {}", task.iid, task.title)}</button>
                            </div> })}
                            if data.tasks.is_empty() { <span class="subtle">{"尚無子工作。"}</span> }
                        </div>
                    }
                    <div class="graph-detail-section"><strong>{"新增子工作"}</strong>
                        <div class="inline-form">
                            <input aria-label="新子工作標題" placeholder="新子工作標題" value={self.child_title.clone()}
                                aria-describedby={reference(&manage)} disabled={manage.is_some()} oninput={edit(Field::ChildTitle)} />
                            <button type="button" aria-describedby={reference(&create_blocker)} disabled={create_blocker.is_some()}
                                onclick={create_blocker.is_none().then(|| {
                                    let title = self.child_title.trim().to_owned();
                                    ctx.link().callback(move |_| Event::Submit(Action::CreateChild { title: title.clone() }, Some(Field::ChildTitle)))
                                })}>{"建立子工作"}</button>
                        </div>
                        <div class="inline-form">
                            <input aria-label="既有子工作編號" type="number" min="1" placeholder="此專案的既有 Task 編號"
                                value={self.child_iid.clone()} aria-describedby={reference(&manage)} disabled={manage.is_some()} oninput={edit(Field::ChildIid)} />
                            <button type="button" aria-describedby={reference(&child_blocker)} disabled={child_blocker.is_some()}
                                onclick={child.filter(|_| child_blocker.is_none()).map(|task_iid| ctx.link().callback(move |_|
                                    Event::Submit(Action::AddChild { task_iid }, Some(Field::ChildIid))))}>{"加入既有子工作"}</button>
                        </div>
                    </div>
                    <div class="graph-detail-section"><strong>{"新增關聯 Issue"}</strong>
                        <div class="inline-form">
                            <select aria-label="關聯專案" aria-describedby={reference(&link)} disabled={link.is_some()}
                                onchange={ctx.link().callback(|event: web_sys::Event| {
                                    let element: HtmlSelectElement = event.target_unchecked_into();
                                    Event::Project(numeric_iid(&element.value()))
                                })}>
                                {for model.projects.iter().map(|project| html! {
                                    <option value={project.id.to_string()} selected={Some(project.id) == self.target_project} key={project.id.to_string()}>
                                        {&project.path_with_namespace}
                                    </option>
                                })}
                            </select>
                            <input aria-label="關聯 Issue 編號" type="number" min="1" placeholder="Issue 編號" value={self.target_iid.clone()}
                                aria-describedby={reference(&link)} disabled={link.is_some()} oninput={edit(Field::TargetIssueIid)} />
                            <select aria-label="關聯類型" onchange={ctx.link().callback(|event: web_sys::Event| {
                                let element: HtmlSelectElement = event.target_unchecked_into();
                                Event::LinkType(LinkType::parse(&element.value()))
                            })}>
                                <option value="relates_to" selected={self.link_type == LinkType::RelatesTo}>{"相關"}</option>
                                <option value="blocks" disabled={!model.blocking_relations_available} selected={self.link_type == LinkType::Blocks}>{"阻擋"}</option>
                                <option value="is_blocked_by" disabled={!model.blocking_relations_available} selected={self.link_type == LinkType::IsBlockedBy}>{"被阻擋"}</option>
                            </select>
                            <button type="button" aria-describedby={reference(&link_blocker)} disabled={link_blocker.is_some()}
                                onclick={target.zip(target_iid).filter(|_| link_blocker.is_none()).map(|(target_project_id, target_issue_iid)| {
                                    let link_type = self.link_type;
                                    ctx.link().callback(move |_| Event::Submit(Action::Link { target_project_id, target_issue_iid, link_type }, Some(Field::TargetIssueIid)))
                                })}>{"建立關聯"}</button>
                        </div>
                    </div>
                }
                {notices(&groups, &scope, (model.can_reload && !model.busy && (manage.is_some() || link.is_some())).then(|| reload.clone()))}
                if model.busy { <span class="subtle small" role="status">{"正在更新關係…"}</span> }
                if data.is_none() && error.is_none() { <span class="subtle small" role="status">{"正在載入關聯與子工作…"}</span> }
                if data.is_none() && error.is_some() && model.can_reload {
                    <button type="button" class="quiet" disabled={model.busy} onclick={reload}>{"重新載入"}</button>
                }
            </div>
        }
    }
}

#[wasm_bindgen]
pub struct IssueRelationsView {
    app: yew::AppHandle<Editor>,
    dispatch: Function,
}

#[wasm_bindgen]
impl IssueRelationsView {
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
        let app = yew::Renderer::<Editor>::with_root_and_props(root, props).render();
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
