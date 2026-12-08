use std::collections::HashSet;

fn digits(value: &str) -> bool {
    !value.is_empty() && value.bytes().all(|byte| byte.is_ascii_digit())
}

fn gitlab_id(value: &str) -> Option<u64> {
    let id = value.parse::<u64>().ok()?;
    (id < (1 << 53)).then_some(id)
}

fn key_resource(key: &str) -> Option<(&str, &str, &str)> {
    let (kind, rest) = key.split_once('/')?;
    let (id, resource) = rest.split_once('/')?;
    digits(id).then_some((kind, id, resource))
}

pub fn lifetime_ms(key: &str) -> u32 {
    let retain_longer = key_resource(key).is_some_and(|(kind, _, resource)| {
        let name = resource.split('/').next().unwrap_or_default();
        match kind {
            "group" => matches!(
                name,
                "projects" | "milestones" | "project-search" | "verified-mr-diff"
            ),
            "project" => {
                resource.starts_with("immutable-file/")
                    || matches!(
                        name,
                        "members" | "labels" | "milestones" | "templates" | "template-names"
                    )
            }
            _ => false,
        }
    });
    if retain_longer { 300_000 } else { 60_000 }
}

pub struct GraphQlWrite {
    pub project_id: u64,
    pub resource: ProjectResource,
}

#[derive(Clone, Copy, PartialEq, Eq)]
pub enum ProjectResource {
    Issue,
    MergeRequest,
    Other,
}

impl ProjectResource {
    pub fn as_str(self) -> &'static str {
        match self {
            Self::Issue => "issues",
            Self::MergeRequest => "mergeRequests",
            Self::Other => "group",
        }
    }
}

pub enum Invalidation {
    All,
    Group(u64),
    Project(ProjectInvalidation),
}

pub struct ProjectInvalidation {
    pub project_id: u64,
    pub resource: ProjectResource,
    project_prefix: String,
    reads: ProjectReads,
    affects_issue_lists: bool,
    affects_merge_request_lists: bool,
    expires_verified_diff: bool,
}

enum ProjectReads {
    All,
    Issues(Option<String>),
    MergeRequests,
}

fn numbered_paths<'a>(
    segments: &'a [&'a str],
    collection: &'a str,
) -> impl Iterator<Item = (&'a str, &'a [&'a str])> {
    segments
        .windows(2)
        .enumerate()
        .filter_map(move |(index, pair)| {
            let [name, id] = pair else { return None };
            (*name == collection && digits(id)).then_some((*id, &segments[index + 2..]))
        })
}

impl Invalidation {
    pub fn for_write(pathname: &str, graphql: Option<GraphQlWrite>) -> Self {
        let segments: Vec<_> = pathname.split('/').skip(1).collect();
        if let Some((id, _)) = numbered_paths(&segments, "groups").next() {
            return gitlab_id(id).map_or(Self::All, Self::Group);
        }
        let project_id = if let Some((id, _)) = numbered_paths(&segments, "projects").next() {
            gitlab_id(id)
        } else {
            graphql.as_ref().map(|scope| scope.project_id)
        };
        let Some(project_id) = project_id else {
            return Self::All;
        };

        let issue = numbered_paths(&segments, "projects").find_map(|(_, rest)| match rest {
            ["issues"] => Some((None, None)),
            ["issues", iid, suffix @ ..] if digits(iid) => {
                Some((Some(*iid), suffix.first().copied()))
            }
            _ => None,
        });
        let (issue_iid, issue_action) = issue.unwrap_or_default();
        // These writes can also change records in another project.
        if matches!(issue_action, Some("move" | "clone" | "links"))
            || numbered_paths(&segments, "merge_requests").any(|(_, rest)| rest == ["merge"])
        {
            return Self::All;
        }

        let graphql_resource = graphql.map(|scope| scope.resource);
        let graphql_issue = graphql_resource == Some(ProjectResource::Issue);
        let graphql_merge_request = graphql_resource == Some(ProjectResource::MergeRequest);
        let affects_issue_lists = graphql_issue || segments.contains(&"issues");
        let affects_merge_request_lists =
            graphql_merge_request || segments.contains(&"merge_requests");
        let resource = if affects_issue_lists {
            ProjectResource::Issue
        } else if affects_merge_request_lists {
            ProjectResource::MergeRequest
        } else {
            ProjectResource::Other
        };
        let reads = if graphql_issue
            || matches!(
                issue_action,
                Some(
                    "notes"
                        | "discussions"
                        | "award_emoji"
                        | "time_estimate"
                        | "reset_time_estimate"
                        | "add_spent_time"
                        | "reset_spent_time"
                        | "subscribe"
                        | "unsubscribe"
                        | "todo"
                )
            ) {
            // GraphQL may update child work items along with the parent.
            ProjectReads::Issues(if graphql_resource.is_some() {
                None
            } else {
                issue_iid.map(str::to_owned)
            })
        } else if graphql_merge_request
            || numbered_paths(&segments, "projects").any(|(_, rest)| {
                matches!(
                    rest,
                    ["merge_requests", iid, "notes" | "discussions" | "approve" | "unapprove", ..]
                    if digits(iid)
                )
            })
        {
            ProjectReads::MergeRequests
        } else {
            ProjectReads::All
        };

        Self::Project(ProjectInvalidation {
            project_id,
            resource,
            project_prefix: format!("project/{project_id}/"),
            reads,
            affects_issue_lists,
            affects_merge_request_lists,
            expires_verified_diff: affects_merge_request_lists && pathname.ends_with("/merge"),
        })
    }
}

impl ProjectInvalidation {
    pub fn matches(&self, key: &str, group_ids: &HashSet<u64>) -> bool {
        let key = key.rsplit('\0').next().unwrap_or_default();
        if let Some(project_read) = key.strip_prefix(&self.project_prefix) {
            return match &self.reads {
                ProjectReads::All => true,
                ProjectReads::Issues(None) => project_read.starts_with("issue/"),
                ProjectReads::Issues(Some(iid)) => project_read
                    .strip_prefix("issue/")
                    .and_then(|item| item.strip_prefix(iid))
                    .is_some_and(|suffix| suffix.is_empty() || suffix.starts_with('/')),
                ProjectReads::MergeRequests => project_read.starts_with("merge-request/"),
            };
        }
        let Some((kind, id, resource)) = key_resource(key) else {
            return false;
        };
        if self.expires_verified_diff
            && kind == "group"
            && resource.starts_with("verified-mr-diff/")
        {
            return true;
        }
        if (id.len() > 1 && id.starts_with('0'))
            || !gitlab_id(id).is_some_and(|id| group_ids.contains(&id))
        {
            return false;
        }
        let resource_name = resource.split('/').next().unwrap_or_default();
        match kind {
            "group-board" => self.affects_issue_lists,
            "group" => {
                self.affects_issue_lists
                    && (resource_name == "assigned-issues" || resource.starts_with("graph"))
                    || self.affects_merge_request_lists && resource_name == "mergeRequests"
            }
            _ => false,
        }
    }
}
