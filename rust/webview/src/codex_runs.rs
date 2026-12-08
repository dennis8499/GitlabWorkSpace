use js_sys::Function;
use serde::Deserialize;
use wasm_bindgen::prelude::*;
use yew::prelude::*;

#[derive(Clone, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
struct Run {
    run_id: String,
    title: String,
    state: String,
    error: Option<String>,
    terminal_available: Option<bool>,
}

impl Run {
    fn state_label(&self) -> &str {
        match self.state.as_str() {
            "preparing" => "準備中",
            "waiting-for-enter" => "等待在終端按 Enter",
            "running" => "執行中",
            "failed" => "失敗",
            "unconfirmed" => "待核對",
            "resetting" => "重設中",
            state => state,
        }
    }

    fn can_reset(&self) -> bool {
        gitlab_workspace_core::workflow_actions::can_reset_codex_run(&self.state)
    }
}

#[derive(Properties, PartialEq)]
struct Props {
    runs: Vec<Run>,
    dispatch: Function,
}

fn action(dispatch: &Function, kind: &'static str, run_id: &str) -> Callback<MouseEvent> {
    let dispatch = dispatch.clone();
    let run_id = JsValue::from_str(run_id);
    Callback::from(move |_| {
        if let Err(error) = dispatch.call2(&JsValue::UNDEFINED, &JsValue::from_str(kind), &run_id) {
            wasm_bindgen::throw_val(error);
        }
    })
}

#[function_component]
fn Runs(props: &Props) -> Html {
    html! {
        <section class="codex-cli-runs" aria-label="Codex CLI 執行">
            {for props.runs.iter().map(|run| html! {
                <article key={run.run_id.clone()}>
                    <div>
                        <strong>{&run.title}</strong>
                        <span role="status">{run.state_label()}</span>
                        if let Some(error) = run.error.as_deref().filter(|error| !error.is_empty()) {
                            <p class="warning">{error}</p>
                        }
                    </div>
                    <div class="button-row">
                        if run.terminal_available == Some(true) {
                            <button class="quiet small" type="button" aria-label={format!("查看 {} 終端", run.title)}
                                onclick={action(&props.dispatch, "show", &run.run_id)}>{"查看終端"}</button>
                        }
                        if run.can_reset() {
                            <button class="secondary small" type="button" aria-label={format!("重設 {}", run.title)}
                                onclick={action(&props.dispatch, "reset", &run.run_id)}>{"重設"}</button>
                        }
                    </div>
                </article>
            })}
        </section>
    }
}

#[wasm_bindgen]
pub struct CodexRunsView {
    app: AppHandle<Runs>,
    dispatch: Function,
}

#[wasm_bindgen]
impl CodexRunsView {
    #[wasm_bindgen(constructor)]
    pub fn new(root: web_sys::Element, runs: JsValue, dispatch: Function) -> Result<Self, JsError> {
        let props = Props {
            runs: serde_wasm_bindgen::from_value(runs)?,
            dispatch: dispatch.clone(),
        };
        let app = yew::Renderer::<Runs>::with_root_and_props(root, props).render();
        Ok(Self { app, dispatch })
    }

    pub fn update(&mut self, runs: JsValue) -> Result<(), JsError> {
        self.app.update(Props {
            runs: serde_wasm_bindgen::from_value(runs)?,
            dispatch: self.dispatch.clone(),
        });
        Ok(())
    }

    pub fn destroy(self) {
        self.app.destroy();
    }
}
