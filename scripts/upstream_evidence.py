"""Optional cross-repository test receipts. No credential or service is required."""
from __future__ import annotations

import datetime as dt
import http.client
import io
import json
import os
import platform
import re
import sys
import zipfile
import zlib
from pathlib import Path

from release_ci import GitHub, digest, require, tag_commit, timestamp, utcnow

# A consumer owns its short list of transferable assertions. An upstream
# cannot opt its consumer out of any other test by publishing extra IDs.
POLICIES = {
    "MergeReviewer": ("ci.yml", "review.own-impact/v1", 7),
    "ReleaseReviewer": ("ci.yml", "review.release-inventory/v1", 14),
    "WorkflowKit": ("release.yml", "kit.repeat-install/v1", 7),
}
CANONICAL = "windows-py3.14"


class IntegrityError(ValueError):
    """The requested release itself conflicts with the pinned inputs."""


def runtime():
    return [platform.system(), f"{sys.version_info.major}.{sys.version_info.minor}"]


def validate(proof, repository, sha, version, files, run, *, preview=False):
    name = repository.split("/")[-1]
    workflow, check, days = POLICIES[name]
    identity = proof["identity"]
    schema = "release-reviewer-ci-proof/v1" if name == "ReleaseReviewer" else "release-ci-proof/v1"
    require(proof["schema"] == schema and identity["repository"] == repository
            and identity["sha"] == sha and identity["version"] == version
            and identity["workflow"] == ".github/workflows/" + workflow, "source or workflow differs")
    require(proof["cell"] == identity["canonical"] == CANONICAL
            and proof["environment"] == identity["matrix"][CANONICAL]
            == runtime() == ["Windows", "3.14"],
            "runtime differs")
    require(proof["checks"].get(check) == "passed", "no passing assertion")
    require(files and all(re.fullmatch("[a-f0-9]{64}", sha256)
                          and proof["files"][asset]["sha256"] == sha256
                          for asset, sha256 in files.items()), "tested files differ")
    created = timestamp(proof["created_at"])
    require(dt.timedelta() <= utcnow() - created <= dt.timedelta(days=days), "expired or future proof")
    if not preview:
        ref = run["head_branch"]
        allowed = {"main": "refs/heads/main", "v" + version: "refs/tags/v" + version}
        require(run["head_repository"]["full_name"] == repository and run["head_sha"] == sha
                and run["event"] == proof["event"] == "push" and ref in allowed
                and proof["ref"] == allowed[ref] and run["path"] == identity["workflow"]
                and run["status"] == "completed" and run["conclusion"] == "success"
                and run["id"] == proof["run_id"] and run["run_attempt"] == proof["run_attempt"]
                and timestamp(run["created_at"]) <= created <= timestamp(run["updated_at"]),
                "untrusted run")
    return {"check": check, "repository": repository, "sha": sha, "version": version,
            "run": proof["run_id"], "attempt": proof["run_attempt"],
            "source": "local-preview" if preview else proof["ref"], "files": files}


def fetch(api, name, version, files, sha=None, *, candidate=False):
    workflow = POLICIES[name][0]
    tag = "v" + version
    if not candidate:
        published = api.request("releases/tags/" + tag)
        require(published and not published["draft"] and not published["prerelease"]
                and published["tag_name"] == tag, "no formal release evidence")
        actual = tag_commit(api, tag)
        if sha and actual != sha:
            raise IntegrityError("release tag differs from the pinned commit")
        sha = actual
        for filename, expected in files.items():
            matching = [a for a in published["assets"] if a["name"] == filename]
            if len(matching) != 1:
                raise IntegrityError("release file missing or ambiguous: " + filename)
            if matching[0].get("digest") and matching[0]["digest"] != "sha256:" + expected:
                raise IntegrityError("release asset differs from pin: " + filename)
            require(matching[0].get("digest"), "unavailable release digest")
    require(re.fullmatch("[a-f0-9]{40}", sha), "invalid commit")
    runs = api.request(f"actions/workflows/{workflow}/runs?head_sha={sha}&event=push&status=success&per_page=10")
    for run in runs["workflow_runs"]:
        if run["head_branch"] not in ({"main"} if candidate else {"main", tag}):
            continue
        run_id = int(run["id"])
        artifact_name = f"release-evidence-{sha}-{run['run_attempt']}"
        artifacts = api.request(f"actions/runs/{run_id}/artifacts")["artifacts"]
        matches = [item for item in artifacts if item["name"] == artifact_name and not item["expired"]]
        if len(matches) != 1:
            continue
        artifact = matches[0]
        require(artifact["workflow_run"]["id"] == run_id and artifact["workflow_run"]["head_sha"] == sha
                and 0 < artifact["size_in_bytes"] <= 131072, "unexpected receipt origin or size")
        data = api.request(f"actions/artifacts/{int(artifact['id'])}/zip", raw=True)
        require(artifact["digest"] == "sha256:" + digest(data), "receipt download differs")
        with zipfile.ZipFile(io.BytesIO(data)) as archive:
            require(archive.namelist() == ["release-proof.json"]
                    and archive.infolist()[0].file_size <= 131072, "unexpected receipt contents")
            proof = json.loads(archive.read("release-proof.json"))
        return validate(proof, api.repository, sha, version, files, run)
    raise ValueError("no eligible upstream run")


def lookup(name, version, files, sha=None, *, candidate=False):
    """Local copies are an explicit developer shortcut and never authorize CI."""
    if os.environ.get("RELEASE_REUSE") == "0":
        return None
    require(re.fullmatch(r"[0-9]+\.[0-9]+\.[0-9]+", version), "invalid version")
    repository = "dennis8499/" + name
    local = os.environ.get("RELEASE_PREVIEW_DIR")
    token = os.environ.get("RELEASE_EVIDENCE_TOKEN")
    try:
        if local and not os.environ.get("CI") and not os.environ.get("GITHUB_ACTIONS") and sha:
            proof = json.loads((Path(local) / (name + ".json")).read_bytes())
            if proof.get("schema") == "review-preview/v1":
                created = timestamp(proof["created_at"])
                check = POLICIES[name][1]
                require(proof["repository"] == repository and proof["sha"] == sha
                        and proof["version"] == version and proof["files"] == files
                        and proof["environment"] == runtime() and proof["checks"] == {check: "passed"}
                        and dt.timedelta() <= utcnow() - created <= dt.timedelta(hours=24),
                        "local preview inputs changed")
                return {"check": check, "repository": repository, "sha": sha, "version": version,
                        "source": "local-preview", "created_at": created.isoformat(), "files": files}
            return validate(proof, repository, sha, version, files, None, preview=True)
        if token:
            return fetch(GitHub(repository, token, timeout=6), name, version, files, sha, candidate=candidate)
    except IntegrityError:
        raise
    except (KeyError, TypeError, ValueError, AttributeError, OSError, RuntimeError,
            EOFError, zipfile.BadZipFile, http.client.HTTPException, zlib.error) as error:
        print(f"{name} receipt unavailable ({type(error).__name__}), running local checks", file=sys.stderr)
    return None

if __name__ == "__main__":
    # Called with the actual, already downloaded GitHub descriptor and payload digests.
    version, descriptor, package, installer = sys.argv[1:]
    receipt = lookup("WorkflowKit", version, {
        "release.json": descriptor, f"gitlab-workspace-kit-{version}.zip": package,
        f"workflowkit-installer-{version}.py": installer,
    })
    print(json.dumps(receipt))
