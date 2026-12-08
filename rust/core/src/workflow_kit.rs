use serde::{Deserialize, Serialize};

#[derive(Deserialize, Serialize)]
#[serde(rename_all = "lowercase")]
pub enum Profile {
    Group,
    Repository,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct PolicyInput {
    pub profile: Option<Profile>,
    pub workspace_changing: Option<bool>,
    pub has_workspace: bool,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Policy {
    pub allowed: bool,
    pub mode: Option<Profile>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub reason: Option<&'static str>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub action: Option<&'static str>,
    pub setting_target: &'static str,
}

pub fn install_policy(input: PolicyInput) -> Policy {
    let changing = input.workspace_changing == Some(true);
    Policy {
        allowed: !changing,
        mode: input.profile,
        reason: changing.then_some("正在辨識目前 VS Code 專案資料夾，請稍候。"),
        action: changing.then_some("openWorkspace"),
        setting_target: if input.has_workspace {
            "workspace"
        } else {
            "user"
        },
    }
}
