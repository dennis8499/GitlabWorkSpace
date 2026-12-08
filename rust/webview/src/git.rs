use gitlab_workspace_core::git_diff;
use gitlab_workspace_core::git_graph::{self, Anchor, Row};
use wasm_bindgen::prelude::*;
use yew::prelude::*;

const COLORS: &[&str] = &[
    "#43c6a0", "#69a8ff", "#c18bfa", "#efbd68", "#ec849f", "#5fd5db", "#bdcd70",
];

fn color(index: usize) -> &'static str {
    COLORS[index % COLORS.len()]
}

#[wasm_bindgen(js_name = gitGraphColor)]
pub fn git_graph_color(index: usize) -> String {
    color(index).to_owned()
}

#[wasm_bindgen(js_name = layoutGitGraph)]
pub fn layout_git_graph(commits: JsValue) -> Result<JsValue, JsError> {
    let commits: Vec<git_graph::Commit> = serde_wasm_bindgen::from_value(commits)?;
    Ok(serde_wasm_bindgen::to_value(&git_graph::layout_git_graph(
        &commits,
    ))?)
}

#[wasm_bindgen(js_name = makeDiffLines)]
pub fn make_diff_lines(diff: &str) -> Result<JsValue, JsError> {
    Ok(serde_wasm_bindgen::to_value(&git_diff::diff_lines(diff))?)
}

#[wasm_bindgen(js_name = makeSelectedPatch)]
pub fn make_selected_patch(diff: &str, file: &str, selected_lines: js_sys::Array) -> String {
    let lines: Vec<_> = selected_lines
        .iter()
        .filter_map(|value| value.as_f64())
        .collect();
    git_diff::selected_patch(diff, file, &lines)
}

#[derive(Properties, PartialEq)]
struct GraphProps {
    row: Row,
    width: u32,
    head: bool,
    working: bool,
}

fn x(lane: usize) -> usize {
    14 + lane * 18
}

#[component]
fn GraphCell(props: &GraphProps) -> Html {
    let GraphProps {
        row,
        width,
        head,
        working,
    } = props;
    let paths = row.segments.iter().map(|segment| {
        let y1 = if segment.start == Anchor::Top { 0 } else { 18 };
        let y2 = if segment.end == Anchor::Node { 18 } else { 36 };
        let (x1, mid, x2) = (x(segment.from), (y1 + y2) / 2, x(segment.to));
        let path = format!("M {x1} {y1} C {x1} {mid}, {x2} {mid}, {x2} {y2}");
        html! { <path d={path} stroke={color(segment.color)} /> }
    });
    let center = x(row.lane).to_string();
    let color = color(row.color);
    let (radius, fill, dash) = if *working {
        ("5.5", "var(--git-bg)", Some("2 2"))
    } else {
        (if *head { "5" } else { "4" }, color, None)
    };
    html! {
        <svg class="git-commit-graph" width={width.to_string()} viewBox={format!("0 0 {width} 36")} aria-hidden="true">
            { for paths }
            <circle cx={center.clone()} cy="18" r={radius} {fill} stroke={color} stroke-width="2" stroke-dasharray={dash} />
            if *head {
                <circle cx={center} cy="18" r="8" fill="none" stroke={color} stroke-width="1" />
            }
        </svg>
    }
}

#[wasm_bindgen]
pub struct GitGraphView(yew::AppHandle<GraphCell>);

#[wasm_bindgen]
impl GitGraphView {
    #[wasm_bindgen(constructor)]
    pub fn new(
        root: web_sys::Element,
        row: JsValue,
        width: u32,
        head: bool,
        working: bool,
    ) -> Result<Self, JsError> {
        let row = serde_wasm_bindgen::from_value(row)?;
        let props = GraphProps {
            row,
            width,
            head,
            working,
        };
        Ok(Self(
            yew::Renderer::<GraphCell>::with_root_and_props(root, props).render(),
        ))
    }

    pub fn update(
        &mut self,
        row: JsValue,
        width: u32,
        head: bool,
        working: bool,
    ) -> Result<(), JsError> {
        let row = serde_wasm_bindgen::from_value(row)?;
        self.0.update(GraphProps {
            row,
            width,
            head,
            working,
        });
        Ok(())
    }

    pub fn destroy(self) {
        self.0.destroy();
    }
}
