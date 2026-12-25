#!/usr/bin/env python3
"""Record this project’s CI provenance and promote its exact validated artifacts."""
from __future__ import annotations

import argparse
import datetime as dt
import hashlib
import io
import json
import os
from pathlib import Path
import platform
import re
import subprocess
import sys
import urllib.error
import urllib.parse
import urllib.request
import zipfile

SCHEMA = "release-ci-proof/v1"
MAX_AGE = dt.timedelta(days=7)
NUMERIC = r"(?:0|[1-9][0-9]*)"
PRERELEASE_ID = r"(?:0|[1-9]\d*|[0-9A-Za-z-]*[A-Za-z-][0-9A-Za-z-]*)"
BUILD_ID = r"[0-9A-Za-z-]+"
SEMVER = re.compile(rf"{NUMERIC}\.{NUMERIC}\.{NUMERIC}(?:-({PRERELEASE_ID}(?:\.{PRERELEASE_ID})*))?(?:\+({BUILD_ID}(?:\.{BUILD_ID})*))?")
PRODUCT = "GitlabWorkSpace"
SPECS = {
    PRODUCT: {"workflow": "release.yml", "version": "package.json", "canonical": "windows-current",
        "cells": {"windows-current": ["Windows", "3.14"]}},
}


class ProofError(ValueError):
    pass


def require(condition, message):
    if not condition:
        raise ProofError(message)


def digest(data):
    return hashlib.sha256(data).hexdigest()


def utcnow():
    return dt.datetime.now(dt.timezone.utc)


def timestamp(value):
    parsed = dt.datetime.fromisoformat(value.replace("Z", "+00:00"))
    require(parsed.tzinfo is not None, "CI timestamps must include timezone")
    return parsed.astimezone(dt.timezone.utc)


def git(root, *arguments):
    result = subprocess.run(["git", "-C", str(root), *arguments], capture_output=True, check=True, timeout=60)
    return result.stdout.decode("utf-8").strip()


def git_blob(root, relative):
    return subprocess.run(["git", "-C", str(root), "show", "HEAD:" + relative], capture_output=True,
                          check=True, timeout=60).stdout


def tool_version(root, command):
    try:
        result = subprocess.run(command, cwd=root, capture_output=True, timeout=10, check=False)
        return result.stdout.decode("utf-8", errors="replace").strip() if result.returncode == 0 else None
    except (OSError, subprocess.SubprocessError):
        return None


def runtime_details(root, repository):
    config(repository)
    details = {"git": tool_version(root, ["git", "--version"]), "node": tool_version(root, ["node", "--version"]),
               "python": platform.python_version(), "packages": {}, "fixed_dependencies": {}}
    validation_dir = Path(os.environ.get("GITLAB_WORKSPACE_VALIDATION_DIR", ".gitlab-workspace-validation/ci"))
    if not validation_dir.is_absolute():
        validation_dir = root / validation_dir
    filename = validation_dir / "extension-host.json"
    require(filename.is_file(), "Missing actual VS Code host preflight metadata")
    host = json.loads(filename.read_text(encoding="utf-8"))
    require(host.get("schema") == "gitlab-workspace-extension-host/v1", "Invalid VS Code host metadata")
    details["vscode"] = {"requested": host["requested"], "version": host["version"]}
    require(host["requested"] == os.environ.get("VSCODE_TEST_VERSION"), "VS Code preflight request differs from matrix")
    details["powerShell"] = tool_version(root, ["pwsh.exe", "-NoProfile", "--version"])
    return details


def config(repository):
    require(bool(re.fullmatch(r"[A-Za-z0-9_.-]+/[A-Za-z0-9_.-]+", repository)), "Invalid GitHub repository")
    name = repository.split("/")[1]
    require(name in SPECS, "Unsupported repository")
    return name, SPECS[name]


def validate_workspace_versions(manifest, lock):
    locked = lock.get("packages", {}).get("", {})
    require(lock.get("version") == locked.get("version") == manifest.get("version"), "Workspace manifest/lock versions differ")
    require(lock.get("name") == locked.get("name") == manifest.get("name"), "Workspace manifest/lock names differ")


def validate_version(repository, version):
    config(repository)
    require(isinstance(version, str) and SEMVER.fullmatch(version), "Workspace version must use valid SemVer")
    return version


def release_is_prerelease(repository, version):
    validate_version(repository, version)
    return version == "0.1.0" or SEMVER.fullmatch(version)[1] is not None


def identity(root, repository):
    _, spec = config(repository)
    sha = git(root, "rev-parse", "HEAD")
    require(bool(re.fullmatch(r"[0-9a-f]{40}", sha)), "Invalid source SHA")
    paths = [".github/workflows/" + spec["workflow"], "scripts/release_ci.py"]
    paths += [p for p in ("package-lock.json", "requirements-dev.txt", "requirements-dev.lock") if (root / p).is_file()]
    version = json.loads((root / spec["version"]).read_text(encoding="utf-8"))["version"]
    target = None
    manifest = json.loads(git_blob(root, "package.json"))
    validate_workspace_versions(manifest, json.loads(git_blob(root, "package-lock.json")))
    paths.append("release-target.json")
    target = json.loads(git_blob(root, "release-target.json"))
    require(target["schema"] == "gitlab-workspace/release-target/v1" and target["version"] == manifest["version"] == version,
            "Pinned workspace release version differs")
    require(target["ci"]["cell"] == spec["canonical"] and
            spec["cells"][spec["canonical"]] == ["Windows", target["python"].rsplit(".", 1)[0]],
            "Pinned release matrix differs")
    require(target["ci"]["runner"] == "windows-2025" and
            all(re.fullmatch(r"\d+\.\d+\.\d+", target[key]) for key in ("python", "vscode")),
            "Invalid pinned Windows release target")
    validate_version(repository, version)
    waiver_path = f".github/release-waivers/v{version}.json"
    desktop_waiver = None
    desktop_waiver_sha256 = None
    if (root / waiver_path).is_file():
        waiver_raw = git_blob(root, waiver_path)
        desktop_waiver = json.loads(waiver_raw)
        validate_desktop_waiver(desktop_waiver, version)
        desktop_waiver_sha256 = digest(waiver_raw)
        paths.append(waiver_path)
    source = {"repository": repository, "sha": sha, "tree": git(root, "rev-parse", "HEAD^{tree}"),
            "version": version, "workflow": ".github/workflows/" + spec["workflow"],
            "inputs": {p: digest(git_blob(root, p)) for p in paths}, "matrix": spec["cells"],
            "canonical": spec["canonical"], "fixed_dependencies": spec.get("fixed_dependencies", {})}
    if target:
        source["release_target"] = target
    if desktop_waiver is not None:
        source["desktop_waiver"] = desktop_waiver
        source["desktop_waiver_sha256"] = desktop_waiver_sha256
    return source


def verify_workspace_runtime(source, runtime, python, image_os):
    target = source.get("release_target")
    if not target:
        return
    require(python == runtime.get("python") == target["python"], "Python patch version differs from release target")
    require(runtime.get("vscode") == {"requested": target["vscode"], "version": target["vscode"]},
            "Actual VS Code version differs from release target")
    require(runtime.get("powerShell") == "PowerShell " + target["powerShell"], "PowerShell version differs from release target")
    require(image_os == target["ci"]["imageOs"], "Windows runner OS differs from release target")


def asset_names(repository, version):
    config(repository)
    return [f"gitlab-workspace-{version}.vsix", "SHA256SUMS"]


def _validate_checksums(files, digests=None):
    for name, data in files.items():
        if name != "SHA256SUMS" and not name.endswith(".sha256"):
            continue
        rows = {}
        for line in data.decode("utf-8").splitlines():
            match = re.fullmatch(r"([0-9a-f]{64})  ([A-Za-z0-9][A-Za-z0-9_.+-]*)", line)
            require(match is not None and match[2] not in rows, "Malformed/duplicate checksum entry")
            rows[match[2]] = match[1]
        expected = set(files) - {name} if name == "SHA256SUMS" else {name.removesuffix(".sha256")}
        require(set(rows) == expected, "Checksum file inventory differs")
        for filename, expected_digest in rows.items():
            require(filename in files, "Checksum differs: " + filename)
            actual = (digests.get(filename) if digests is not None else digest(files[filename]))
            require(actual == expected_digest, "Checksum differs: " + filename)


def validate_checksums(files):
    _validate_checksums(files)


def record(root, repository, cell, directory):
    source = identity(root, repository)
    _, spec = config(repository)
    require(cell in spec["cells"], "Unexpected matrix cell")
    actual = [platform.system(), f"{sys.version_info.major}.{sys.version_info.minor}"]
    require(actual == spec["cells"][cell], "Cell runner/Python differs from required matrix")
    require(os.environ.get("GITHUB_ACTIONS") == "true", "Only GitHub Actions may record proof")
    require(os.environ.get("GITHUB_SHA") == source["sha"], "Checkout is not the workflow SHA")
    git(root, "diff", "--exit-code", "HEAD", "--")
    require(not directory.exists(), "Proof directory already exists")
    directory.mkdir(parents=True)
    files = {}
    if cell == spec["canonical"]:
        for name in asset_names(repository, source["version"]):
            path = root / "dist" / name
            require(path.is_file() and not path.is_symlink(), "Missing canonical asset: " + name)
            data = path.read_bytes()
            (directory / name).write_bytes(data)
            files[name] = {"sha256": digest(data), "bytes": len(data)}
    runtime = runtime_details(root, repository)
    if source["fixed_dependencies"] and not cell.startswith("source-"):
        require(runtime["fixed_dependencies"] == source["fixed_dependencies"], "Fixed integration dependency checkout differs")
    image_os = os.environ.get("ImageOS", "")
    verify_workspace_runtime(source, runtime, platform.python_version(), image_os)
    proof = {"schema": SCHEMA, "identity": source, "cell": cell, "environment": actual,
             "python": platform.python_version(), "runner_image": os.environ.get("ImageVersion", ""),
             "image_os": image_os,
             "runtime": runtime,
             "run_id": int(os.environ["GITHUB_RUN_ID"]), "run_attempt": int(os.environ["GITHUB_RUN_ATTEMPT"]),
             "event": os.environ["GITHUB_EVENT_NAME"], "ref": os.environ["GITHUB_REF"],
             "created_at": utcnow().isoformat(), "files": files}
    proof["checks"] = {"workspace.full-validation/v1": "passed"}
    (directory / "release-proof.json").write_text(json.dumps(proof, sort_keys=True, indent=2) + "\n", encoding="utf-8")
    return proof


class SafeRedirect(urllib.request.HTTPRedirectHandler):
    def redirect_request(self, request, fp, code, message, headers, new_url):
        require(urllib.parse.urlparse(new_url).scheme == "https", "Refusing non-HTTPS redirect")
        redirected = super().redirect_request(request, fp, code, message, headers, new_url)
        if urllib.parse.urlparse(new_url).netloc != urllib.parse.urlparse(request.full_url).netloc:
            redirected.remove_header("Authorization")
        return redirected


class GitHub:
    def __init__(self, repository, token, *, timeout=120):
        self.timeout = timeout
        self.repository = repository
        self.token = token
        self.opener = urllib.request.build_opener(SafeRedirect())

    def request(self, path, method="GET", data=None, raw=False, content_type=None):
        url = path if path.startswith("https://") else f"https://api.github.com/repos/{self.repository}/{path}"
        host = urllib.parse.urlparse(url).hostname
        require(host in {"api.github.com", "uploads.github.com"}, "Unexpected GitHub API host")
        release_asset = re.fullmatch(r"/repos/[^/]+/[^/]+/releases/assets/\d+", urllib.parse.urlparse(url).path)
        accept = "application/octet-stream" if raw and method == "GET" and release_asset else "application/vnd.github+json"
        headers = {"Accept": accept, "User-Agent": "release-ci-proof", "X-GitHub-Api-Version": "2022-11-28",
                   "Authorization": "Bearer " + self.token}
        if data is not None and not isinstance(data, bytes):
            data = json.dumps(data).encode()
            headers["Content-Type"] = "application/json"
        if content_type:
            headers["Content-Type"] = content_type
        request = urllib.request.Request(url, data=data, method=method, headers=headers)
        try:
            with self.opener.open(request, timeout=self.timeout) as response:
                result = response.read()
            return result if raw else json.loads(result) if result else None
        except urllib.error.HTTPError as error:
            if error.code == 404 and method == "GET":
                return None
            raise ProofError(f"GitHub {method} failed with HTTP {error.code}") from None

    def pages(self, path, key):
        rows, page = [], 1
        while True:
            separator = "&" if "?" in path else "?"
            result = self.request(f"{path}{separator}per_page=100&page={page}")
            if key == "assets" and re.fullmatch(r"releases/\d+/assets", path):
                require(isinstance(result, list), "Incomplete GitHub release asset list response")
                batch = result
            else:
                require(isinstance(result, dict) and isinstance(result.get(key), list), "Incomplete GitHub list response")
                batch = result[key]
            rows.extend(batch)
            if len(batch) < 100:
                return rows
            page += 1
            require(page <= 1000, "GitHub pagination limit exceeded")


def validate_run(run, source, *, fallback=False, current_run=None, tag=None, now=None):
    now = now or utcnow()
    require(run and run.get("head_sha") == source["sha"], "Run SHA differs")
    require(run.get("head_repository", {}).get("full_name") == source["repository"], "Run source repository differs")
    require(run.get("path", "").split("@", 1)[0] == source["workflow"], "Run workflow differs")
    age = now - timestamp(run["created_at"])
    require(dt.timedelta(minutes=-5) <= age <= MAX_AGE, "CI proof is expired or future-dated")
    if fallback:
        require(str(run["id"]) == str(current_run), "Fallback must use the current release run")
        require(run["event"] == "push" and run["head_branch"] == tag, "Fallback must be the matching pushed tag")
        require(run["status"] in {"in_progress", "completed"}, "Fallback run is not active/completed")
        require(run.get("conclusion") in {None, "success"}, "Fallback run failed")
    else:
        require(run["event"] in {"push", "workflow_dispatch"} and run["head_branch"] == "main", "Only main CI proof is trusted")
        require(run["status"] == "completed" and run["conclusion"] == "success", "CI run did not succeed")


def matrix_jobs(jobs, cells):
    result = {}
    for cell in cells:
        candidates = [j for j in jobs if j["name"].endswith("[" + cell + "]")]
        require(candidates, "Missing matrix cell: " + cell)
        latest = max(int(j.get("run_attempt", 1)) for j in candidates)
        candidates = [j for j in candidates if int(j.get("run_attempt", 1)) == latest]
        require(len(candidates) == 1, "Duplicate matrix cell: " + cell)
        job = candidates[0]
        require(job["status"] == "completed" and job["conclusion"] == "success", "Matrix cell did not succeed: " + cell)
        result[cell] = job
    return result


def unpack_artifact(raw):
    result = {}
    require(len(raw) <= 512 * 1024 * 1024, "Artifact archive too large")
    with zipfile.ZipFile(io.BytesIO(raw)) as archive:
        require(len(archive.infolist()) <= 20, "Unexpected artifact member count")
        total = 0
        for info in archive.infolist():
            name = info.filename
            require(not info.is_dir() and re.fullmatch(r"[A-Za-z0-9][A-Za-z0-9_.+-]*", name), "Unsafe artifact member")
            require(name not in result and (info.external_attr >> 16) & 0o170000 != 0o120000, "Duplicate or linked artifact member")
            total += info.file_size
            require(total <= 512 * 1024 * 1024, "Expanded artifact too large")
            result[name] = archive.read(info)
    return result


def verify_artifacts(api, run, source, jobs, *, fallback=False):
    artifacts = api.pages(f"actions/runs/{run['id']}/artifacts", "artifacts")
    canonical = {}
    canonical_digests = {}
    for cell, job in jobs.items():
        attempt = int(job.get("run_attempt", 1))
        name = f"release-ci-{source['sha']}-{cell}-{attempt}"
        matches = [a for a in artifacts if a["name"] == name]
        require(len(matches) == 1 and not matches[0]["expired"], "Missing/expired/duplicate artifact: " + cell)
        artifact = matches[0]
        provenance = artifact.get("workflow_run") or {}
        require(provenance.get("id") == run["id"] and provenance.get("head_sha") == source["sha"], "Artifact run provenance differs")
        raw = api.request(f"actions/artifacts/{artifact['id']}/zip", raw=True)
        require(isinstance(raw, bytes), "Artifact unavailable")
        require(artifact.get("digest") == "sha256:" + digest(raw), "Artifact archive digest differs/missing")
        files = unpack_artifact(raw)
        require("release-proof.json" in files, "Artifact has no proof")
        proof = json.loads(files.pop("release-proof.json"))
        require(proof.get("schema") == SCHEMA and proof.get("identity") == source, "Proof source/workflow/dependencies/matrix differs")
        require(proof.get("run_id") == run["id"] and proof.get("run_attempt") == attempt and proof.get("cell") == cell, "Proof run/cell differs")
        require(proof.get("environment") == source["matrix"][cell], "Proof environment differs")
        verify_workspace_runtime(source, proof.get("runtime", {}), proof.get("python"), proof.get("image_os"))
        if source.get("fixed_dependencies") and not cell.startswith("source-"):
            require(proof.get("runtime", {}).get("fixed_dependencies") == source["fixed_dependencies"], "Proof integration dependency differs")
        require(proof.get("event") == run["event"] and proof.get("ref") == ("refs/tags/" + run["head_branch"] if fallback else "refs/heads/main"), "Proof event/ref differs")
        require(timestamp(run["created_at"]) - dt.timedelta(minutes=5) <= timestamp(proof["created_at"]) <= utcnow() + dt.timedelta(minutes=5), "Invalid proof timestamp")
        expected = asset_names(source["repository"], source["version"]) if cell == source["canonical"] else []
        require(set(files) == set(expected) == set(proof["files"]), "Artifact file inventory differs")
        file_digests = {}
        for filename, data in files.items():
            file_digest = digest(data)
            file_digests[filename] = file_digest
            require(proof["files"][filename] == {"sha256": file_digest, "bytes": len(data)}, "Release asset digest differs: " + filename)
        if cell == source["canonical"]:
            canonical = files
            canonical_digests = file_digests
    require(canonical, "No canonical assets")
    _validate_checksums(canonical, canonical_digests)
    return canonical


def verified_run(api, run_id, source, **options):
    run = api.request(f"actions/runs/{run_id}")
    validate_run(run, source, **options)
    attempts = int(run.get("run_attempt", 1))
    require(1 <= attempts <= 100, "Unexpected workflow attempt count")
    # Jobs do not reliably expose run_attempt. Fetch each attempt explicitly;
    # successful cells from earlier attempts remain valid after failed-job retry.
    history = []
    for attempt in range(1, attempts + 1):
        for job in api.pages(f"actions/runs/{run_id}/attempts/{attempt}/jobs", "jobs"):
            history.append(dict(job, run_attempt=attempt))
    jobs = matrix_jobs(history, source["matrix"])
    return verify_artifacts(api, run, source, jobs, fallback=options.get("fallback", False))


def select(api, source):
    path = f"actions/workflows/{Path(source['workflow']).name}/runs?head_sha={source['sha']}&branch=main&status=success"
    for run in api.pages(path, "workflow_runs"):
        try:
            verified_run(api, run["id"], source)
            return str(run["id"])
        except (ProofError, KeyError, ValueError, zipfile.BadZipFile):
            continue
    return ""


def tag_commit(api, tag):
    ref = api.request("git/ref/tags/" + urllib.parse.quote(tag, safe=""))
    require(ref, "Release tag does not exist")
    obj = ref["object"]
    for _ in range(5):
        if obj["type"] == "commit":
            return obj["sha"]
        require(obj["type"] == "tag", "Tag does not point to a commit")
        obj = api.request("git/tags/" + obj["sha"])["object"]
    raise ProofError("Too many nested annotated tags")


def validate_tag_target(api, tag, source):
    require(tag == "v" + source["version"], "Tag/version mismatch")
    require(tag_commit(api, tag) == source["sha"], "Published tag/source conflict")
    comparison = api.request("compare/" + source["sha"] + "...main")
    require(comparison and comparison.get("merge_base_commit", {}).get("sha") == source["sha"],
            "Release source is no longer contained in current main")


DESKTOP_CHECKS = frozenset({
    "workspace-trust", "editor-drafts-restart", "editor-drafts-conflict", "gitlab-live-writes",
    "uncertain-write-reconciliation", "overlapping-group-boards", "native-mr-diff", "native-push-approval",
    "native-worker-2000", "workflowkit-github-online-offline", "workflowkit-gitea-online-offline", "keyboard",
})
DESKTOP_WAIVABLE_CHECKS = frozenset({"workflowkit-gitea-online-offline"})
DESKTOP_WAIVER_SCHEMA = "gitlab-workspace/desktop-acceptance-waiver/v1"


def validate_desktop_waiver(waiver, version):
    require(isinstance(waiver, dict) and waiver.get("schema") == DESKTOP_WAIVER_SCHEMA,
            "Desktop acceptance waiver missing or invalid")
    require(waiver.get("version") == version, "Desktop acceptance waiver version differs")
    checks = waiver.get("checks")
    require(isinstance(checks, dict) and checks and set(checks) <= DESKTOP_WAIVABLE_CHECKS,
            "Desktop acceptance waiver contains an unsupported check")
    for name, item in checks.items():
        require(isinstance(item, dict), "Desktop acceptance waiver entry is invalid: " + name)
        reason = item.get("reason")
        require(item.get("status") == "WAIVED" and isinstance(reason, str) and reason.strip() == reason and
                0 < len(reason) <= 500 and "\n" not in reason and "\r" not in reason,
                "Desktop acceptance waiver needs a concise single-line reason: " + name)
    return waiver


def _verify_desktop_proof(source, proof, run_id, *, vsix_digest):
    target = source["release_target"]
    require(isinstance(proof, dict) and proof.get("schema") == "gitlab-workspace/desktop-proof/v2",
            "Desktop verification proof missing or invalid")
    require(proof.get("sha") == source["sha"] and proof.get("vsixSha256") == vsix_digest and
            str(proof.get("ciRunId")) == str(run_id), "Desktop verification tested a different commit, VSIX or CI run")
    versions = {name: target[name] for name in ("desktop", "vscode", "python", "powerShell", "codex")}
    versions.update(gitlab=target["gitlab"]["version"], gitlabImage=target["gitlab"]["image"],
                    workflowKit=target["workflowKit"])
    require(proof.get("versions") == versions, "Desktop verification versions differ from release target")
    waiver = source.get("desktop_waiver")
    waiver_checks = {}
    waiver_sha256 = None
    if waiver is not None:
        validate_desktop_waiver(waiver, source["version"])
        waiver_checks = waiver["checks"]
        waiver_sha256 = source.get("desktop_waiver_sha256")
        require(re.fullmatch(r"[0-9a-f]{64}", str(waiver_sha256 or "")) is not None,
                "Desktop acceptance waiver is not source-bound")
    checks = proof.get("checks", {})
    require(isinstance(checks, dict) and DESKTOP_CHECKS <= set(checks), "Desktop verification checks missing")
    for name in DESKTOP_CHECKS:
        check = checks[name]
        require(isinstance(check, dict) and
                re.fullmatch(r"[0-9a-f]{64}", str(check.get("evidenceSha256", ""))),
                "Desktop verification failed: " + name)
        if name in waiver_checks:
            waiver_item = waiver_checks[name]
            require(check.get("status") == "WAIVED" and check.get("waiverReason") == waiver_item["reason"] and
                    check.get("waiverRecordSha256") == waiver_sha256,
                    "Desktop verification waiver differs from its source record: " + name)
        else:
            require(check.get("status") == "PASS", "Desktop verification failed: " + name)

    def within(value, bound):
        return type(value) in (int, float) and 0 <= value <= bound

    local = proof.get("local20", {})
    require(isinstance(local, dict) and local.get("repositories") == 20 and type(local.get("gitlabRequests")) is int and local["gitlabRequests"] == 0 and
            within(local.get("p95Ms"), 100) and within(local.get("warmMs"), 1_000), "20-repository offline performance gate failed")
    terminal = proof.get("terminal", {})
    require(isinstance(terminal, dict), "Codex terminal measurements are missing")
    for phase in ("coldMs", "warmMs"):
        times = terminal.get(phase)
        require(isinstance(times, list) and len(times) == 5 and all(within(value, 30_000) for value in times),
                "Codex terminal cold/warm readiness gate failed")


def verify_desktop_proof(source, proof, vsix, run_id):
    _verify_desktop_proof(source, proof, run_id, vsix_digest=digest(vsix))


def publish_assets(api, tag, source, files, *, proof_run_id=None, desktop_proof=None):
    asset_digests = {name: digest(data) for name, data in files.items()}
    if source.get("release_target"):
        vsix_name = f"gitlab-workspace-{source['version']}.vsix"
        vsix = files[vsix_name]
        _verify_desktop_proof(source, desktop_proof, proof_run_id, vsix_digest=asset_digests[vsix_name])
    _validate_checksums(files, asset_digests)
    validate_tag_target(api, tag, source)
    path = "releases/tags/" + urllib.parse.quote(tag, safe="")
    release = api.request(path)
    expected_prerelease = release_is_prerelease(source["repository"], source["version"])
    if release is None:
        require(proof_run_id, "New release requires its verified CI run ID")
        notes = api.request("releases/generate-notes", "POST", {"tag_name": tag, "target_commitish": source["sha"]})
        ci_url = f"https://github.com/{source['repository']}/actions/runs/{proof_run_id}"
        verification = ("\n\n## Verification\n\n"
                        f"- Source commit: `{source['sha']}`\n"
                        f"- Complete configured CI matrix: [run {proof_run_id}]({ci_url})\n"
                        "- Published bytes match the validated canonical artifacts.\n\n"
                        "| Asset | SHA-256 | Bytes |\n| --- | --- | ---: |\n" +
                        "".join(f"| `{name}` | `{asset_digests[name]}` | {len(data)} |\n" for name, data in sorted(files.items())))
        waiver = source.get("desktop_waiver")
        if waiver:
            verification += "\n### Desktop acceptance waiver\n\n" + "".join(
                f"- `{name}`: {item['reason']}\n" for name, item in sorted(waiver["checks"].items()))
        release = api.request("releases", "POST", {"tag_name": tag, "target_commitish": source["sha"],
                              "name": tag, "body": notes["body"] + verification, "draft": True, "prerelease": expected_prerelease})
    require(bool(release.get("prerelease")) == expected_prerelease, "Existing release prerelease status conflicts with version")
    existing = api.pages(f"releases/{release['id']}/assets", "assets")
    require(len({a["name"] for a in existing}) == len(existing), "Duplicate release assets")
    require(set(a["name"] for a in existing) <= set(files), "Existing release has unexpected assets")
    if not release["draft"]:
        require(set(a["name"] for a in existing) == set(files), "Published release has missing assets; refusing mutation")
    for asset in existing:
        data = api.request(f"releases/assets/{asset['id']}", raw=True, content_type=None)
        # GitHub's asset endpoint needs octet-stream Accept for binary downloads.
        require(isinstance(data, bytes) and data == files[asset["name"]], "Existing release asset conflicts: " + asset["name"])
    for name in sorted(set(files) - {a["name"] for a in existing}):
        upload = release["upload_url"].split("{", 1)[0] + "?name=" + urllib.parse.quote(name, safe="")
        api.request(upload, "POST", files[name], content_type="application/octet-stream")
    if release["draft"]:
        release = api.request(f"releases/{release['id']}", "PATCH", {"draft": False})
    # Do not call success until the formal assets have been downloaded and compared.
    actual = api.pages(f"releases/{release['id']}/assets", "assets")
    require(len(actual) == len(files) and set(a["name"] for a in actual) == set(files), "Final release inventory differs")
    for asset in actual:
        data = api.request(f"releases/assets/{asset['id']}", raw=True)
        require(data == files[asset["name"]], "Public asset download differs: " + asset["name"])
    return {"tag": tag, "sha": source["sha"], "url": release["html_url"], "ci_run_id": proof_run_id,
            "assets": {name: {"sha256": asset_digests[name], "bytes": len(data)} for name, data in files.items()}}


def main(argv=None):
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("command", choices=["record", "select", "publish", "describe", "verify-desktop"])
    parser.add_argument("--root", type=Path, default=Path(__file__).resolve().parents[1])
    parser.add_argument("--repository", default=os.environ.get("GITHUB_REPOSITORY", ""))
    parser.add_argument("--cell")
    parser.add_argument("--artifact-dir", type=Path)
    parser.add_argument("--tag", default=os.environ.get("GITHUB_REF_NAME", ""))
    parser.add_argument("--output", type=Path)
    parser.add_argument("--run-id", default="")
    parser.add_argument("--desktop-proof", type=Path)
    parser.add_argument("--vsix", type=Path)
    parser.add_argument("--fallback-current-run", action="store_true")
    args = parser.parse_args(argv)
    try:
        if args.command == "describe":
            identity(args.root, args.repository)
            result = SPECS[config(args.repository)[0]]
        elif args.command == "record":
            require(args.cell and args.artifact_dir, "record needs --cell and --artifact-dir")
            result = record(args.root, args.repository, args.cell, args.artifact_dir)
        elif args.command == "verify-desktop":
            require(args.desktop_proof and args.vsix and args.run_id, "verify-desktop needs --desktop-proof, --vsix and --run-id")
            source = identity(args.root, args.repository)
            require("release_target" in source, "No desktop verification target for this repository")
            vsix = args.vsix.read_bytes()
            verify_desktop_proof(source, json.loads(args.desktop_proof.read_text(encoding="utf-8")), vsix, args.run_id)
            result = {"sha": source["sha"], "vsixSha256": digest(vsix), "ciRunId": args.run_id}
        else:
            source = identity(args.root, args.repository)
            require(args.tag == "v" + source["version"], "Tag/version mismatch")
            token = os.environ.get("GH_TOKEN") or os.environ.get("GITHUB_TOKEN")
            require(token, "GitHub token missing")
            api = GitHub(args.repository, token)
            if args.command == "select":
                validate_tag_target(api, args.tag, source)
                selected = select(api, source)
                if args.output:
                    with args.output.open("a", encoding="utf-8") as stream:
                        stream.write("reuse_run_id=" + selected + "\n")
                result = {"reuse_run_id": selected}
            else:
                fallback = not args.run_id and args.fallback_current_run and not source.get("release_target")
                run_id = args.run_id or os.environ.get("GITHUB_RUN_ID")
                require(run_id and (args.run_id or fallback), "No validated run selected")
                files = verified_run(api, run_id, source, fallback=fallback,
                                     current_run=os.environ.get("GITHUB_RUN_ID"), tag=args.tag)
                desktop_proof = json.loads(os.environ.get("GLW_DESKTOP_PROOF") or "null") if source.get("release_target") else None
                result = publish_assets(api, args.tag, source, files, proof_run_id=run_id, desktop_proof=desktop_proof)
                if args.output:
                    args.output.write_text(json.dumps(result, sort_keys=True, indent=2) + "\n", encoding="utf-8")
        print(json.dumps(result, sort_keys=True))
        return 0
    except (ProofError, KeyError, ValueError, OSError, subprocess.SubprocessError, zipfile.BadZipFile) as error:
        print("release-ci: " + str(error), file=sys.stderr)
        return 2


if __name__ == "__main__":
    raise SystemExit(main())
