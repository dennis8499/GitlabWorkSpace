use gitlab_workspace_core::text::ecmascript_trim as trim;
use wasm_bindgen::prelude::*;
use web_sys::Url;

const INVALID_URL: &str = "Enter a valid GitLab URL using HTTP or HTTPS.";

fn authority(input: &str) -> Option<&str> {
    let input = trim(input);
    if input.contains('\\') {
        return None;
    }
    let (scheme, rest) = input.split_once("://")?;
    if !scheme.eq_ignore_ascii_case("https") && !scheme.eq_ignore_ascii_case("http") {
        return None;
    }
    rest.split(['/', '?', '#'])
        .next()
        .filter(|value| !value.is_empty())
}

fn has_credentials_query_or_fragment(input: &str, url: &Url, authority: &str) -> bool {
    !url.username().is_empty()
        || !url.password().is_empty()
        || authority.contains('@')
        || input.contains(['?', '#'])
}

#[wasm_bindgen(js_name = normalizeGitLabBaseUrl)]
pub fn normalize_gitlab_base_url(input: &str) -> Result<String, JsError> {
    let input = trim(input);
    if input.is_empty() {
        return Err(JsError::new("Enter a GitLab URL."));
    }
    let url = Url::new(input).map_err(|_| JsError::new(INVALID_URL))?;
    if !matches!(url.protocol().as_str(), "https:" | "http:") {
        return Err(JsError::new("GitLab must use HTTP or HTTPS."));
    }
    let authority = authority(input).ok_or_else(|| JsError::new(INVALID_URL))?;
    if has_credentials_query_or_fragment(input, &url, authority) {
        return Err(JsError::new(
            "The GitLab URL cannot contain credentials, a query, or a fragment.",
        ));
    }
    Ok(format!(
        "{}{}",
        url.origin(),
        url.pathname().trim_end_matches('/')
    ))
}

fn permitted_url(input: &str) -> Option<Url> {
    let authority = authority(input)?;
    let url = Url::new(input).ok()?;
    (!has_credentials_query_or_fragment(input, &url, authority)).then_some(url)
}

fn same_installation_urls(base_url: &str, remote_url: &str) -> Option<(Url, Url)> {
    let base = permitted_url(base_url)?;
    let remote = permitted_url(remote_url)?;
    (remote.protocol() == base.protocol() && remote.origin() == base.origin())
        .then_some((base, remote))
}

#[wasm_bindgen(js_name = isAllowedGitRemote)]
pub fn is_allowed_git_remote(base_url: &str, remote_url: &str) -> bool {
    same_installation_urls(base_url, remote_url).is_some()
}

#[wasm_bindgen(js_name = isTrustedGitLabRemote)]
pub fn is_trusted_gitlab_remote(base_url: Option<String>, remote_url: &str) -> bool {
    let Some((base, remote)) = base_url
        .as_deref()
        .and_then(|base_url| same_installation_urls(base_url, remote_url))
    else {
        return false;
    };
    let base_path = base.pathname();
    let installation_path = base_path.trim_end_matches('/');
    let path = remote.pathname();
    let suffix = path
        .strip_prefix(installation_path)
        .and_then(|suffix| suffix.strip_prefix('/'));
    suffix.is_some_and(|suffix| !suffix.is_empty())
        && !path.as_bytes().windows(3).any(|triplet| {
            [b"%2e", b"%2f", b"%5c", b"%00", b"%25"]
                .iter()
                .any(|forbidden| triplet.eq_ignore_ascii_case(*forbidden))
        })
}
