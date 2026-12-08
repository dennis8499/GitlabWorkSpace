use serde::{Deserialize, Serialize};

#[derive(Clone, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct AccountIdentity {
    pub id: String,
    pub base_url: String,
    pub user_id: f64,
    pub username: String,
    pub name: String,
    pub needs_login: bool,
}

impl AccountIdentity {
    pub fn valid(&self) -> bool {
        positive_id(self.user_id)
            && self.id.len() == 32
            && self
                .id
                .bytes()
                .all(|byte| byte.is_ascii_digit() || (b'a'..=b'f').contains(&byte))
    }
}

#[derive(Clone, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct AccountGroup {
    id: f64,
    full_path: String,
}

impl AccountGroup {
    pub fn valid(&self) -> bool {
        positive_id(self.id) && !self.full_path.is_empty()
    }
}

#[derive(Clone, Deserialize, Serialize)]
pub struct Account {
    #[serde(flatten)]
    pub identity: AccountIdentity,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub group: Option<AccountGroup>,
}

#[derive(Deserialize)]
pub struct User {
    pub id: f64,
    pub username: String,
    pub name: Option<String>,
}

pub fn positive_id(value: f64) -> bool {
    value > 0.0 && value < 9_007_199_254_740_992.0 && value.fract() == 0.0
}

#[derive(Deserialize)]
#[serde(tag = "type", rename_all = "camelCase")]
pub enum Change {
    Group {
        id: String,
        group: Option<AccountGroup>,
    },
    User {
        id: String,
        user: User,
    },
    NeedsLogin {
        id: String,
    },
    Logout {
        id: String,
        remove: bool,
    },
}

pub fn apply_change(mut accounts: Vec<Account>, change: Change) -> Option<Vec<Account>> {
    match change {
        Change::Group { id, group } => {
            accounts
                .iter_mut()
                .find(|account| account.identity.id == id)?
                .group = group;
        }
        Change::User { id, user } => {
            let account = accounts
                .iter_mut()
                .find(|account| account.identity.id == id)?;
            let identity = &mut account.identity;
            let name = user.name.unwrap_or_else(|| user.username.clone());
            if identity.user_id != user.id
                || identity.name == name && identity.username == user.username
            {
                return None;
            }
            identity.name = name;
            identity.username = user.username;
        }
        Change::Logout { id, remove: true } => {
            accounts.retain(|account| account.identity.id != id);
        }
        Change::NeedsLogin { id } | Change::Logout { id, remove: false } => {
            for account in &mut accounts {
                if account.identity.id == id {
                    account.identity.needs_login = true;
                }
            }
        }
    }
    Some(accounts)
}

#[derive(Serialize)]
pub struct SavedAccount {
    account: Account,
    accounts: Vec<Account>,
}

pub fn save(mut accounts: Vec<Account>, id: String, base_url: String, user: User) -> SavedAccount {
    let account = Account {
        group: accounts
            .iter()
            .find(|account| account.identity.id == id)
            .and_then(|account| account.group.clone()),
        identity: AccountIdentity {
            id,
            base_url,
            user_id: user.id,
            name: user.name.unwrap_or_else(|| user.username.clone()),
            username: user.username,
            needs_login: false,
        },
    };
    accounts.retain(|previous| previous.identity.id != account.identity.id);
    accounts.push(account.clone());
    SavedAccount { account, accounts }
}

#[derive(Serialize)]
pub struct LegacyUser {
    id: f64,
    username: &'static str,
    name: String,
}

#[derive(Serialize)]
#[serde(tag = "kind", content = "user", rename_all = "camelCase")]
pub enum LegacyIdentity {
    Known(LegacyUser),
    Verify,
    Defer,
}

pub fn legacy_identity(known_id: Option<f64>, network: bool) -> LegacyIdentity {
    match known_id.filter(|id| positive_id(*id)) {
        Some(id) => LegacyIdentity::Known(LegacyUser {
            id,
            username: "",
            name: format!("GitLab 帳號 #{id}"),
        }),
        None if network => LegacyIdentity::Verify,
        None => LegacyIdentity::Defer,
    }
}

pub fn observe_connection(
    failed: bool,
    cancelled: bool,
    http_status: Option<f64>,
) -> Option<&'static str> {
    if !failed {
        Some("connected")
    } else if cancelled {
        None
    } else if http_status == Some(401.0) {
        Some("auth-required")
    } else if http_status.is_some() {
        None
    } else {
        Some("unavailable")
    }
}
