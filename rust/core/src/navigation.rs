pub fn normalize_workspace_mode(mode: Option<&str>) -> &'static str {
    match mode {
        Some("clone") => "clone",
        Some("sa") => "sa",
        Some("bmad") => "bmad",
        Some("admin" | "developer") => "developer",
        Some("reviewer") => "reviewer",
        Some("git") => "git",
        _ => "dashboard",
    }
}

#[cfg(test)]
mod tests {
    use super::normalize_workspace_mode;

    #[test]
    fn restores_persisted_modes_and_legacy_admin() {
        for mode in [
            "dashboard",
            "clone",
            "sa",
            "bmad",
            "developer",
            "reviewer",
            "git",
        ] {
            assert_eq!(normalize_workspace_mode(Some(mode)), mode);
        }
        assert_eq!(normalize_workspace_mode(Some("admin")), "developer");
        assert_eq!(normalize_workspace_mode(Some("Admin")), "dashboard");
        assert_eq!(normalize_workspace_mode(None), "dashboard");
    }
}
