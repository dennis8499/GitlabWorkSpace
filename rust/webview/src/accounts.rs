use js_sys::Function;
use serde::Deserialize;
use wasm_bindgen::prelude::*;
use yew::prelude::*;

const BUSY_REASON: &str = "帳號作業正在處理，請稍候。";
const CURRENT_REASON: &str = "目前已使用此帳號。";
const LOGIN_REASON: &str = "請先登入 GitLab，再選擇 Group。";
const ACTION_NOTICE: &str = "account-actions-reason";
const GROUP_NOTICE: &str = "account-group-reason";

#[derive(Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
struct Account {
    id: String,
    name: String,
    username: String,
    avatar: String,
    base_url: String,
    needs_login: bool,
}

impl Account {
    fn display_name(&self) -> &str {
        if self.name.is_empty() {
            &self.username
        } else {
            &self.name
        }
    }
}

#[derive(Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
struct AccountState {
    accounts: Vec<Account>,
    active_account_id: Option<String>,
    connection: Option<String>,
    operation: Option<String>,
    user_name: Option<String>,
    group: Option<String>,
    workspace_root: Option<String>,
    connected: bool,
    busy: bool,
    error: String,
}

#[derive(Properties, PartialEq)]
struct AccountProps {
    state: AccountState,
    dispatch: Function,
}

fn action(dispatch: &Function, request: &str, account_id: Option<&str>) -> Callback<MouseEvent> {
    let dispatch = dispatch.clone();
    let request = JsValue::from_str(request);
    let account_id = account_id.map_or(JsValue::UNDEFINED, JsValue::from_str);
    Callback::from(move |_| {
        if let Err(error) = dispatch.call2(&JsValue::UNDEFINED, &request, &account_id) {
            wasm_bindgen::throw_val(error);
        }
    })
}

fn notice(id: impl Into<AttrValue>, label: &str, reason: &str) -> Html {
    html! {
        <div class="feature-notices">
            <div class="feature-notice feature-notice-hint" id={id.into()}>
                <span class="feature-notice-reason">{format!("{label}：{reason}")}</span>
            </div>
        </div>
    }
}

fn account_card(account: &Account, state: &AccountState, dispatch: &Function) -> Html {
    let is_active = state.active_account_id.as_deref() == Some(account.id.as_str());
    let connection = state.connection.as_deref();
    let is_current = is_active && state.connected;
    let needs_login = account.needs_login || is_active && connection == Some("auth-required");
    let has_active_session = is_current && !account.needs_login;
    let is_connected = connection.is_none_or(|state| state == "connected");
    let status = match (needs_login, is_active, connection, state.connected) {
        (true, ..) => "需重新登入",
        (false, true, Some("unverified"), _) => "尚未驗證",
        (false, true, Some("connecting"), _) => "連線中",
        (false, true, Some("unavailable"), _) => "連線失敗",
        (false, true, Some("unconfigured"), _) => "已保存",
        (false, true, _, true) => "目前使用",
        _ => "已保存",
    };
    let switch_label = if needs_login {
        "登入此帳號"
    } else if is_current {
        if is_connected {
            "使用中"
        } else {
            "重新驗證"
        }
    } else {
        "切換帳號"
    };
    let account_notice = format!("account-{}-reason", account.id);
    let busy_notice = state.busy.then_some(ACTION_NOTICE);
    let switch_notice = busy_notice
        .or_else(|| (has_active_session && is_connected).then_some(account_notice.as_str()));
    let name = account.display_name();
    let id = Some(account.id.as_str());
    html! {
        <article class={classes!("account-card", is_current.then_some("current"))} key={account.id.clone()}>
            <div class="account-identity">
                <span class="account-avatar" aria-hidden="true">{&account.avatar}</span>
                <div class="account-identity-text">
                    <strong>{name}</strong><span>{format!("@{}", account.username)}</span><small>{&account.base_url}</small>
                </div>
                <span class={classes!("account-state", match status {
                    "目前使用" => Some("active"),
                    "需重新登入" => Some("expired"),
                    _ => None,
                })}>{status}</span>
            </div>
            <div class="button-row">
                <button class="secondary small" type="button" disabled={switch_notice.is_some()}
                    aria-describedby={switch_notice.map(str::to_owned)}
                    onclick={action(dispatch, if needs_login { "addAccount" } else { "switchAccount" }, id)}>
                    {switch_label}
                </button>
                <button class="quiet small" type="button" disabled={state.busy} aria-describedby={busy_notice}
                    aria-label={format!("重新登入 {name} 帳號")} onclick={action(dispatch, "addAccount", id)}>{"重新登入"}</button>
                if !account.needs_login {
                    <button class="quiet small" type="button" disabled={state.busy} aria-describedby={busy_notice}
                        aria-label={format!("登出 {name} 帳號")} onclick={action(dispatch, "disconnect", id)}>{"登出"}</button>
                }
                <button class="quiet small danger" type="button" disabled={state.busy} aria-describedby={busy_notice}
                    aria-label={format!("移除 {name} 帳號")} onclick={action(dispatch, "removeAccount", id)}>{"移除"}</button>
            </div>
            if !state.busy && has_active_session {
                {notice(account_notice, "切換帳號", CURRENT_REASON)}
            }
        </article>
    }
}

#[component]
fn AccountPanel(props: &AccountProps) -> Html {
    let AccountProps { state, dispatch } = props;
    let busy_notice = state.busy.then_some(ACTION_NOTICE);
    let group_reason = if state.busy {
        Some(BUSY_REASON)
    } else {
        (!state.connected).then_some(LOGIN_REASON)
    };
    let operation = match state.operation.as_deref() {
        Some("login") => Some("正在驗證帳號…"),
        Some("switch") => Some("正在切換帳號…"),
        Some("logout") => Some("正在登出…"),
        Some("remove") => Some("正在移除帳號…"),
        _ => None,
    };
    let (user, group) = if state.connected {
        (
            state.user_name.as_deref().unwrap_or("已登入"),
            state.group.as_deref().unwrap_or("尚未選擇"),
        )
    } else {
        ("尚未登入", "登入後選擇")
    };
    html! {
        <section class="accounts-panel" aria-labelledby="accounts-title">
            <div class="accounts-heading">
                <div><h3 id="accounts-title">{"帳號與連線"}</h3>
                    <p class="subtle">{"管理 GitLab 站台與帳號；登入時請在 VS Code 原生輸入框完成驗證。"}</p>
                </div>
                <button class="secondary small" type="button" disabled={state.busy} aria-describedby={busy_notice}
                    onclick={action(dispatch, "addAccount", None)}>{"新增帳號"}</button>
            </div>
            if state.busy {
                {notice(ACTION_NOTICE, "帳號管理", BUSY_REASON)}
            }
            if !state.error.is_empty() {
                <div class="feature-notice feature-notice-error" role="alert"><span class="feature-notice-reason">{&state.error}</span></div>
            }
            if let Some(operation) = operation {
                <p class="account-progress" role="status">{operation}</p>
            }
            <div class="account-cards">{for state.accounts.iter().map(|account| account_card(account, state, dispatch))}</div>
            if state.accounts.is_empty() {
                <div class="account-empty">
                    <strong>{"尚未新增 GitLab 帳號"}</strong><p>{"登入後即可選擇 Group，載入專案、Issue 與 MR。"}</p>
                    <button class="primary" type="button" disabled={state.busy} aria-describedby={busy_notice}
                        onclick={action(dispatch, "addAccount", None)}>{"登入 GitLab"}</button>
                </div>
            }
            <section class="account-workspace">
                <h4>{"GitLab 專案來源"}</h4><dl><dt>{"GitLab 帳號"}</dt><dd>{user}</dd><dt>{"Group"}</dt><dd>{group}</dd></dl>
                <button type="button" disabled={group_reason.is_some()} aria-describedby={group_reason.map(|_| GROUP_NOTICE)}
                    onclick={action(dispatch, "selectGroup", None)}>{if state.group.is_some() { "切換 Group" } else { "選擇 Group" }}</button>
            </section>
            if let Some(reason) = group_reason {
                {notice(GROUP_NOTICE, "選擇 Group", reason)}
            }
            <section class="account-workspace">
                <h4>{"本機工作區"}</h4>
                <p>{state.workspace_root.as_deref().unwrap_or("請在 VS Code 開啟本機專案資料夾")}</p>
                <p class="subtle">{"本機 Repo、版控、Skills 與 BMAD 可獨立使用。"}</p>
                <button type="button" disabled={state.busy} onclick={action(dispatch, "openWorkspaceFolder", None)}>{"開啟本機資料夾"}</button>
            </section>
            <p class="subtle account-storage-note">{"登出會清除 Token 並保留帳號。移除會刪除帳號與 Token；工作草稿及工時仍會保留。"}</p>
        </section>
    }
}

#[wasm_bindgen]
pub struct AccountPanelView {
    app: yew::AppHandle<AccountPanel>,
    dispatch: Function,
}

#[wasm_bindgen]
impl AccountPanelView {
    #[wasm_bindgen(constructor)]
    pub fn new(
        root: web_sys::Element,
        state: JsValue,
        dispatch: Function,
    ) -> Result<Self, JsError> {
        let props = AccountProps {
            state: serde_wasm_bindgen::from_value(state)?,
            dispatch: dispatch.clone(),
        };
        let app = yew::Renderer::<AccountPanel>::with_root_and_props(root, props).render();
        Ok(Self { app, dispatch })
    }

    pub fn update(&mut self, state: JsValue) -> Result<(), JsError> {
        self.app.update(AccountProps {
            state: serde_wasm_bindgen::from_value(state)?,
            dispatch: self.dispatch.clone(),
        });
        Ok(())
    }

    pub fn destroy(self) {
        self.app.destroy();
    }
}
