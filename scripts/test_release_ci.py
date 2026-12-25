"""Offline adversarial tests for release provenance and resumable publication."""
import copy
import datetime as dt
import importlib.util
import io
import json
import os
from pathlib import Path
import re
import tempfile
import unittest
from unittest import mock
import urllib.request
import zipfile

spec = importlib.util.spec_from_file_location("release_ci", Path(__file__).with_name("release_ci.py"))
ci = importlib.util.module_from_spec(spec)
spec.loader.exec_module(ci)


class ProofTests(unittest.TestCase):
    def setUp(self):
        self.now = ci.utcnow()
        self.source = {"repository": "owner/GitlabWorkSpace", "sha": "a" * 40,
                       "workflow": ".github/workflows/ci.yml", "version": "1.2.3",
                       "matrix": {"windows-py3.14": ["Windows", "3.14"]}, "canonical": "windows-py3.14"}
        self.run = {"id": 10, "head_sha": self.source["sha"], "head_repository": {"full_name": "owner/GitlabWorkSpace"},
                    "path": self.source["workflow"], "created_at": self.now.isoformat(), "event": "push",
                    "head_branch": "main", "status": "completed", "conclusion": "success"}
        self.job = {"name": "Validate [windows-py3.14]", "status": "completed", "conclusion": "success", "run_attempt": 1}

    def test_main_and_manual_main_are_trusted_but_pr_and_foreign_sources_are_not(self):
        for event in ("push", "workflow_dispatch"):
            ci.validate_run(dict(self.run, event=event), self.source)
        for field, value in (("event", "pull_request"), ("head_branch", "feature"), ("head_sha", "b" * 40),
                             ("status", "in_progress"), ("conclusion", "cancelled"), ("path", "other.yml"),
                             ("head_repository", {"full_name": "attacker/GitlabWorkSpace"})):
            with self.subTest(field=field), self.assertRaises(ci.ProofError):
                ci.validate_run(dict(self.run, **{field: value}), self.source)

    def test_expired_future_and_naive_timestamps_are_rejected(self):
        for value in ((self.now - dt.timedelta(days=8)).isoformat(), (self.now + dt.timedelta(hours=1)).isoformat(), "2026-10-16T00:00:00"):
            with self.assertRaises(ci.ProofError):
                ci.validate_run(dict(self.run, created_at=value), self.source)

    def test_fallback_is_current_matching_tag_run_only(self):
        run = dict(self.run, head_branch="v1.2.3", status="in_progress", conclusion=None)
        ci.validate_run(run, self.source, fallback=True, current_run="10", tag="v1.2.3")
        for current, tag in (("11", "v1.2.3"), ("10", "v1.2.4")):
            with self.assertRaises(ci.ProofError):
                ci.validate_run(run, self.source, fallback=True, current_run=current, tag=tag)

    def test_matrix_requires_each_cell_success_latest_attempt_and_no_duplicates(self):
        self.assertEqual(set(ci.matrix_jobs([self.job], self.source["matrix"])), {"windows-py3.14"})
        for jobs in ([], [dict(self.job, conclusion="skipped")], [dict(self.job, conclusion="cancelled")],
                     [self.job, self.job], [self.job, dict(self.job, run_attempt=2, conclusion="failure")]):
            with self.assertRaises(ci.ProofError):
                ci.matrix_jobs(jobs, self.source["matrix"])
        retry = dict(self.job, run_attempt=2)
        self.assertEqual(ci.matrix_jobs([dict(self.job, conclusion="failure"), retry], self.source["matrix"])["windows-py3.14"], retry)

    def release_assets(self):
        names = ci.asset_names(self.source["repository"], self.source["version"])
        files = {name: b"exact validated release" for name in names
                 if name != "SHA256SUMS" and not name.endswith(".sha256")}
        for name in names:
            if name == "SHA256SUMS":
                files[name] = "".join(f"{ci.digest(data)}  {key}\n" for key, data in files.items()).encode()
            elif name.endswith(".sha256"):
                asset = name.removesuffix(".sha256")
                files[name] = f"{ci.digest(files[asset])}  {asset}\n".encode()
        return files

    def artifact(self, mutate=None, extra=None):
        files = self.release_assets()
        proof = {"schema": ci.SCHEMA, "identity": copy.deepcopy(self.source), "cell": "windows-py3.14",
                 "environment": ["Windows", "3.14"], "run_id": 10, "run_attempt": 1,
                 "event": "push", "ref": "refs/heads/main", "created_at": self.now.isoformat(),
                 "files": {name: {"sha256": ci.digest(data), "bytes": len(data)} for name, data in files.items()}}
        if mutate:
            mutate(proof)
        buffer = io.BytesIO()
        with zipfile.ZipFile(buffer, "w") as stream:
            stream.writestr("release-proof.json", json.dumps(proof))
            for name, data in files.items():
                stream.writestr(name, data)
            if extra:
                stream.writestr(extra, b"unexpected")
        raw = buffer.getvalue()
        row = {"id": 20, "name": f"release-ci-{self.source['sha']}-windows-py3.14-1", "expired": False,
               "digest": "sha256:" + ci.digest(raw), "workflow_run": {"id": 10, "head_sha": self.source["sha"]}}
        api = mock.Mock()
        api.pages.return_value = [row]
        api.request.return_value = raw
        return api, row

    def verify(self, api):
        return ci.verify_artifacts(api, self.run, self.source, {"windows-py3.14": self.job})

    def test_exact_canonical_bytes_and_complete_artifact_inventory(self):
        api, row = self.artifact()
        self.assertEqual(self.verify(api), self.release_assets())
        for field, value in (("digest", None), ("expired", True), ("workflow_run", {"id": 9, "head_sha": self.source["sha"]})):
            saved = row[field]
            row[field] = value
            with self.assertRaises(ci.ProofError):
                self.verify(api)
            row[field] = saved
        api.pages.return_value = []
        with self.assertRaises(ci.ProofError):
            self.verify(api)

    def test_proof_and_checksum_validation_reuse_asset_digests(self):
        api, _ = self.artifact()
        expected_files = self.release_assets()
        raw = api.request.return_value
        calls = []
        original_digest = ci.digest

        def tracked_digest(data):
            calls.append(data)
            return original_digest(data)

        with mock.patch.object(ci, "digest", side_effect=tracked_digest):
            self.assertEqual(self.verify(api), expected_files)
        self.assertCountEqual(calls, [raw, *expected_files.values()])

    def test_proof_tampering_wrong_dependencies_cell_and_asset_digest_are_rejected(self):
        mutations = [lambda p: p["identity"].update(version="1.2.4"), lambda p: p.update(cell="windows-py3.10"),
                     lambda p: p.update(run_attempt=2), lambda p: p.update(ref="refs/pull/1/merge"),
                     lambda p: next(iter(p["files"].values())).update(sha256="0" * 64)]
        for mutate in mutations:
            api, _ = self.artifact(mutate)
            with self.assertRaises(ci.ProofError):
                self.verify(api)
        for extra in ("unlisted.exe", "../outside", "folder/file", "C:/outside"):
            api, _ = self.artifact(extra=extra)
            with self.assertRaises(ci.ProofError):
                self.verify(api)

    def test_cross_host_redirect_strips_token(self):
        request = urllib.request.Request("https://api.github.com/example", headers={"Authorization": "Bearer secret"})
        redirected = ci.SafeRedirect().redirect_request(request, None, 302, "", {}, "https://storage.example.com/file")
        self.assertFalse(redirected.has_header("Authorization"))
        with self.assertRaises(ci.ProofError):
            ci.SafeRedirect().redirect_request(request, None, 302, "", {}, "http://storage.example.com/file")

    def test_artifact_downloads_use_json_accept_and_release_assets_use_octet_stream(self):
        api = ci.GitHub("owner/GitlabWorkSpace", "never-sent")
        cases = [("actions/artifacts/20/zip", "application/vnd.github+json"),
                 ("releases/assets/30", "application/octet-stream"),
                 ("https://api.github.com/repos/owner/GitlabWorkSpace/releases/assets/30", "application/octet-stream")]
        for path, accept in cases:
            with self.subTest(path=path), mock.patch.object(api.opener, "open", return_value=io.BytesIO(b"exact binary bytes")) as opened:
                self.assertEqual(api.request(path, raw=True), b"exact binary bytes")
                self.assertEqual(opened.call_args.args[0].get_header("Accept"), accept)

    def test_local_release_matrix_and_repository_identity(self):
        repository = "owner/" + ci.PRODUCT
        _, product_spec = ci.config(repository)
        self.assertEqual(set(product_spec["cells"]), {'windows-current'})
        self.assertEqual(product_spec["canonical"], 'windows-current')
        self.assertTrue(all(environment[0] == "Windows" for environment in product_spec["cells"].values()))
        with self.assertRaisesRegex(ci.ProofError, "Unsupported repository"):
            ci.config("owner/unrelated-project")

    def test_checksums_cover_exact_asset_inventory_and_bytes(self):
        data = b"archive"
        checksum = f"{ci.digest(data)}  release.zip\n".encode()
        ci.validate_checksums({"release.zip": data, "release.zip.sha256": checksum})
        ci.validate_checksums({"release.zip": data, "SHA256SUMS": checksum})
        for files in ({"release.zip": b"changed", "SHA256SUMS": checksum},
                      {"release.zip": data, "extra": b"", "SHA256SUMS": checksum},
                      {"release.zip": data, "SHA256SUMS": checksum + checksum}):
            with self.assertRaises(ci.ProofError):
                ci.validate_checksums(files)

    def test_attempt_jobs_are_loaded_from_explicit_attempt_endpoints(self):
        api = mock.Mock()
        api.request.return_value = dict(self.run, run_attempt=2)
        def pages(path, key):
            return [dict(self.job, conclusion="failure")] if "/attempts/1/" in path else [self.job]
        api.pages.side_effect = pages
        with mock.patch.object(ci, "verify_artifacts", return_value={"asset": b"bytes"}) as verify:
            ci.verified_run(api, 10, self.source)
            self.assertEqual(verify.call_args.args[3]["windows-py3.14"]["run_attempt"], 2)

    def test_github_pagination_accepts_actual_release_array_and_actions_envelope(self):
        api = ci.GitHub("owner/GitlabWorkSpace", "never-sent")
        with mock.patch.object(api, "request", return_value=[{"name": "release.zip"}]):
            self.assertEqual(api.pages("releases/123/assets", "assets"), [{"name": "release.zip"}])
            with self.assertRaises(ci.ProofError):
                api.pages("actions/runs/10/artifacts", "artifacts")
        with mock.patch.object(api, "request", return_value={"artifacts": [{"id": 1}]}):
            self.assertEqual(api.pages("actions/runs/10/artifacts", "artifacts"), [{"id": 1}])
            with self.assertRaises(ci.ProofError):
                api.pages("releases/123/assets", "assets")

    def test_describe_rejects_a_conflicting_committed_release_target(self):
        root = Path(__file__).resolve().parents[1]
        target = json.loads((root / "release-target.json").read_text(encoding="utf-8"))
        blobs = {name: (root / name).read_bytes() for name in
                 ("package.json", "package-lock.json", ".github/release-waivers/v0.64.4.json")}

        def read_blob(_root, relative):
            if relative == "release-target.json":
                return json.dumps(target).encode("utf-8")
            return blobs.get(relative, b"committed")
        args = ["describe", "--root", str(root), "--repository", "owner/" + ci.PRODUCT]
        with mock.patch.object(ci, "git", return_value="a" * 40), mock.patch.object(ci, "git_blob", side_effect=read_blob), \
                mock.patch("sys.stdout", new=io.StringIO()), mock.patch("sys.stderr", new=io.StringIO()):
            self.assertEqual(0, ci.main(args))
            target["ci"]["cell"] = "stale-cell"
            self.assertEqual(2, ci.main(args))

    def test_workspace_runtime_uses_the_actual_external_validation_host_metadata(self):
        with tempfile.TemporaryDirectory() as temporary:
            root = Path(temporary) / "repository"
            validation = Path(temporary) / "runner-temp" / "actual-cell"
            validation.mkdir(parents=True)
            legacy = root / ".gitlab-workspace-validation/ci/extension-host.json"
            legacy.parent.mkdir(parents=True)
            legacy.write_text('{"schema":"stale-checkout-metadata"}', encoding="utf-8")
            filename = validation / "extension-host.json"
            filename.write_text(json.dumps({"schema": "gitlab-workspace-extension-host/v1",
                "requested": "stable", "version": "1.100.0"}), encoding="utf-8")
            with mock.patch.dict(os.environ, {"GITLAB_WORKSPACE_VALIDATION_DIR": str(validation),
                    "VSCODE_TEST_VERSION": "stable"}), mock.patch.object(ci, "tool_version", return_value="selected tool"):
                details = ci.runtime_details(root, "owner/GitlabWorkSpace")
                self.assertEqual({"requested": "stable", "version": "1.100.0"}, details["vscode"])
                with mock.patch.dict(os.environ, {"VSCODE_TEST_VERSION": "1.90.0"}):
                    with self.assertRaisesRegex(ci.ProofError, "differs from matrix"):
                        ci.runtime_details(root, "owner/GitlabWorkSpace")
                filename.unlink()
                with self.assertRaisesRegex(ci.ProofError, "Missing actual VS Code"):
                    ci.runtime_details(root, "owner/GitlabWorkSpace")

    def test_workspace_runtime_requires_the_current_windows_runner_image(self):
        root = Path(__file__).resolve().parents[1]
        target = json.loads((root / "release-target.json").read_text(encoding="utf-8"))
        source = {"release_target": target}
        runtime = {"python": target["python"],
                   "vscode": {"requested": target["vscode"], "version": target["vscode"]},
                   "powerShell": "PowerShell " + target["powerShell"]}
        ci.verify_workspace_runtime(source, runtime, target["python"], "win25-vs2026")
        with self.assertRaisesRegex(ci.ProofError, "Windows runner OS differs"):
            ci.verify_workspace_runtime(source, runtime, target["python"], "win25")

    def test_workspace_lock_names_and_versions_must_match_manifest(self):
        manifest = {"name": "gitlab-workspace", "version": "1.2.3"}
        locked = dict(manifest, packages={"": dict(manifest)})
        ci.validate_workspace_versions(manifest, locked)
        for field in ("name", "version"):
            for nested in (False, True):
                invalid = copy.deepcopy(locked)
                (invalid["packages"][""] if nested else invalid)[field] = "different"
                with self.assertRaises(ci.ProofError):
                    ci.validate_workspace_versions(manifest, invalid)

    def test_manual_tag_requires_matching_source_still_in_main(self):
        api = mock.Mock()
        api.request.side_effect = [{"object": {"type": "commit", "sha": self.source["sha"]}},
                                   {"merge_base_commit": {"sha": self.source["sha"]}}]
        ci.validate_tag_target(api, "v1.2.3", self.source)
        api.request.side_effect = [{"object": {"type": "commit", "sha": self.source["sha"]}},
                                   {"merge_base_commit": {"sha": "b" * 40}}]
        with self.assertRaises(ci.ProofError):
            ci.validate_tag_target(api, "v1.2.3", self.source)
        with self.assertRaises(ci.ProofError):
            ci.validate_tag_target(api, "v1.2.4", self.source)

    def test_workspace_retains_semver_and_historical_prerelease_policy(self):
        for version, expected in (("1.2.3", False), ("0.1.0", True), ("1.2.3-beta.1", True),
                                  ("1.2.3+build.sha", False), ("1.2.3-beta.1+build.sha", True)):
            self.assertEqual(ci.validate_version("owner/GitlabWorkSpace", version), version)
            self.assertEqual(ci.release_is_prerelease("owner/GitlabWorkSpace", version), expected)
        for version in ("01.2.3", "1.2.3-01", "1.2.3-beta..1", "1.2.3+", "v1.2.3", "1.2.3٢"):
            with self.assertRaises(ci.ProofError):
                ci.validate_version("owner/GitlabWorkSpace", version)

    def test_build_metadata_asset_names_are_safe_and_checksum_bound(self):
        filename = "gitlab-workspace-1.2.3+sha.7.vsix"
        data = b"artifact"
        output = io.BytesIO()
        with zipfile.ZipFile(output, "w") as archive:
            archive.writestr(filename, data)
        self.assertEqual(ci.unpack_artifact(output.getvalue()), {filename: data})
        ci.validate_checksums({filename: data, "SHA256SUMS": f"{ci.digest(data)}  {filename}\n".encode()})


class PublicationTests(unittest.TestCase):
    def setUp(self):
        self.source = {"repository": "owner/GitlabWorkSpace", "sha": "a" * 40, "version": "1.2.3"}
        self.files = {"fixture.zip": b"release bytes"}
        self.release = {"id": 1, "draft": False, "prerelease": False, "html_url": "https://github.com/owner/GitlabWorkSpace/releases/tag/v1.2.3", "upload_url": "https://uploads.github.com/repos/owner/GitlabWorkSpace/releases/1/assets{?name}"}
        self.assets = [{"id": 2, "name": next(iter(self.files))}]
        self.api = mock.Mock()
        self.api.pages.side_effect = lambda *args: list(self.assets)
        def request(path, method="GET", data=None, **kwargs):
            if path.startswith("git/ref/"):
                return {"object": {"type": "commit", "sha": self.source["sha"]}}
            if path.startswith("releases/tags/"):
                return self.release
            if path.startswith("compare/"):
                return {"merge_base_commit": {"sha": self.source["sha"]}}
            if path == "releases/assets/2":
                return self.files[self.assets[0]["name"]]
            if method == "PATCH":
                self.release["draft"] = False
                return self.release
            raise AssertionError((path, method))
        self.api.request.side_effect = request

    def test_identical_formal_release_is_accepted_without_mutation(self):
        result = ci.publish_assets(self.api, "v1.2.3", self.source, self.files)
        self.assertEqual(result["sha"], self.source["sha"])
        self.assertTrue(all(call.args[1:2] not in [("POST",), ("PATCH",)] for call in self.api.request.call_args_list))

    def test_publish_reuses_asset_digests_for_validation_and_result(self):
        calls = []
        validated_digests = []
        original_digest = ci.digest
        original_validate = ci._validate_checksums

        def tracked_digest(data):
            calls.append(data)
            return original_digest(data)

        def capture_validation(files, digests=None):
            validated_digests.append(dict(digests or {}))
            return original_validate(files, digests)

        with mock.patch.object(ci, "digest", side_effect=tracked_digest), \
                mock.patch.object(ci, "_validate_checksums", side_effect=capture_validation):
            result = ci.publish_assets(self.api, "v1.2.3", self.source, self.files)
        result_digests = {name: asset["sha256"] for name, asset in result["assets"].items()}
        self.assertEqual(calls, list(self.files.values()))
        self.assertEqual(validated_digests, [result_digests])

    def test_conflicting_and_missing_formal_assets_are_refused(self):
        with self.assertRaises(ci.ProofError):
            ci.publish_assets(self.api, "v1.2.3", self.source, {next(iter(self.files)): b"changed"})
        self.assets.clear()
        with self.assertRaises(ci.ProofError):
            ci.publish_assets(self.api, "v1.2.3", self.source, self.files)

    def test_completed_draft_can_resume_and_finalize(self):
        self.release["draft"] = True
        ci.publish_assets(self.api, "v1.2.3", self.source, self.files)
        self.assertFalse(self.release["draft"])
        self.assertTrue(any(call.args[1:2] == ("PATCH",) for call in self.api.request.call_args_list))

    def test_partial_draft_upload_resumes_only_missing_assets(self):
        files = {"one.zip": b"one", "two.zip": b"two"}
        assets = []
        release = dict(self.release, draft=True)
        api = mock.Mock()
        api.pages.side_effect = lambda *args: list(assets)
        fail_once = [True]
        def request(path, method="GET", data=None, **kwargs):
            if path.startswith("git/ref/"):
                return {"object": {"type": "commit", "sha": self.source["sha"]}}
            if path.startswith("releases/tags/"):
                return release
            if path.startswith("compare/"):
                return {"merge_base_commit": {"sha": self.source["sha"]}}
            if path.startswith("https://uploads.github.com/"):
                name = path.split("?name=", 1)[1]
                if name == "two.zip" and fail_once[0]:
                    fail_once[0] = False
                    raise ci.ProofError("transient upload failure")
                assets.append({"id": len(assets) + 1, "name": name})
                return assets[-1]
            if path.startswith("releases/assets/"):
                return files[assets[int(path.rsplit("/", 1)[1]) - 1]["name"]]
            if method == "PATCH":
                release["draft"] = False
                return release
            raise AssertionError((path, method))
        api.request.side_effect = request
        with self.assertRaises(ci.ProofError):
            ci.publish_assets(api, "v1.2.3", self.source, files)
        self.assertTrue(release["draft"])
        self.assertEqual([a["name"] for a in assets], ["one.zip"])
        ci.publish_assets(api, "v1.2.3", self.source, files)
        self.assertFalse(release["draft"])
        self.assertEqual([a["name"] for a in assets], ["one.zip", "two.zip"])

    def test_new_release_notes_include_verified_source_ci_and_hash_inventory(self):
        request = self.api.request.side_effect
        created = []
        def create(path, method="GET", data=None, **kwargs):
            if path.startswith("releases/tags/"):
                return None
            if path == "releases/generate-notes":
                return {"body": "Generated changes"}
            if path == "releases" and method == "POST":
                created.append(data)
                return self.release
            return request(path, method, data, **kwargs)
        self.api.request.side_effect = create
        expected_digest = ci.digest(next(iter(self.files.values())))
        with mock.patch.object(ci, "digest", wraps=ci.digest) as hash_asset:
            ci.publish_assets(self.api, "v1.2.3", self.source, self.files, proof_run_id=10)
        self.assertEqual(hash_asset.call_count, len(self.files))
        self.assertTrue(created[0]["draft"])
        self.assertIn(self.source["sha"], created[0]["body"])
        self.assertIn("/actions/runs/10", created[0]["body"])
        self.assertIn(expected_digest, created[0]["body"])

    def test_new_release_notes_disclose_desktop_acceptance_waivers(self):
        request = self.api.request.side_effect
        created = []
        reason = "The internal Gitea endpoint is unreachable from the desktop."
        self.source["desktop_waiver"] = {
            "schema": ci.DESKTOP_WAIVER_SCHEMA,
            "version": self.source["version"],
            "checks": {"workflowkit-gitea-online-offline": {"status": "WAIVED", "reason": reason}},
        }

        def create(path, method="GET", data=None, **kwargs):
            if path.startswith("releases/tags/"):
                return None
            if path == "releases/generate-notes":
                return {"body": "Generated changes"}
            if path == "releases" and method == "POST":
                created.append(data)
                return self.release
            return request(path, method, data, **kwargs)

        self.api.request.side_effect = create
        ci.publish_assets(self.api, "v1.2.3", self.source, self.files, proof_run_id=10)
        self.assertIn("Desktop acceptance waiver", created[0]["body"])
        self.assertIn("workflowkit-gitea-online-offline", created[0]["body"])
        self.assertIn(reason, created[0]["body"])

    def test_existing_workspace_prerelease_flag_must_match_original_policy(self):
        for version, expected in (("0.1.0", True), ("1.2.3-beta.1", True), ("1.2.3+sha", False), ("1.2.3", False)):
            source = dict(self.source, repository="owner/GitlabWorkSpace", version=version)
            self.release["prerelease"] = expected
            ci.publish_assets(self.api, "v" + version, source, self.files)
            self.release["prerelease"] = not expected
            with self.assertRaises(ci.ProofError):
                ci.publish_assets(self.api, "v" + version, source, self.files)


class DesktopProofTests(unittest.TestCase):
    def test_publish_reuses_vsix_digest_for_desktop_and_checksum_validation(self):
        target = json.loads((Path(__file__).resolve().parents[1] / "release-target.json").read_text(encoding="utf-8"))
        source = {"sha": "a" * 40, "version": "1.2.3", "release_target": target}
        filename = f"gitlab-workspace-{source['version']}.vsix"
        archive = b"fixture-vsix"
        files = {filename: archive,
                 "SHA256SUMS": f"{ci.digest(archive)}  {filename}\n".encode()}
        expected_digest = ci.digest(archive)
        api = mock.Mock()
        with mock.patch.object(ci, "digest", wraps=ci.digest) as hash_asset, \
                mock.patch.object(ci, "_verify_desktop_proof") as verify_desktop, \
                mock.patch.object(ci, "validate_tag_target", side_effect=ci.ProofError("stop")):
            with self.assertRaisesRegex(ci.ProofError, "stop"):
                ci.publish_assets(api, "v1.2.3", source, files, proof_run_id=10, desktop_proof={})
        self.assertEqual(hash_asset.call_count, len(files))
        verify_desktop.assert_called_once_with(source, {}, 10, vsix_digest=expected_digest)

    def test_desktop_requires_exact_artifact_environment_and_evidence(self):
        target = json.loads((Path(__file__).resolve().parents[1] / "release-target.json").read_text(encoding="utf-8"))
        source = {"sha": "a" * 40, "release_target": target}
        artifact = b"fixture-vsix"
        versions = {name: target[name] for name in ("desktop", "vscode", "python", "powerShell", "codex")}
        versions.update(gitlab=target["gitlab"]["version"], gitlabImage=target["gitlab"]["image"],
                        workflowKit=target["workflowKit"])
        proof = {
            "schema": "gitlab-workspace/desktop-proof/v2", "sha": source["sha"], "ciRunId": 10,
            "vsixSha256": ci.digest(artifact), "versions": versions,
            "checks": {check: {"status": "PASS", "evidenceSha256": "b" * 64} for check in ci.DESKTOP_CHECKS},
            "local20": {"repositories": 20, "gitlabRequests": 0, "p95Ms": 100, "warmMs": 1_000},
            "terminal": {"coldMs": [30_000] * 5, "warmMs": [12_000] * 5},
        }
        ci.verify_desktop_proof(source, proof, artifact, "10")
        for field, value in (("sha", "e" * 40), ("ciRunId", 11), ("vsixSha256", "c" * 64),
                             ("versions", dict(versions, vscode="1.0.0"))):
            with self.subTest(field=field), self.assertRaises(ci.ProofError):
                ci.verify_desktop_proof(source, dict(proof, **{field: value}), artifact, "10")
        for fields in (
            {"schema": "gitlab-workspace/desktop-proof/v1"},
            {"versions": dict(versions, nvda="2026.3.2")},
            {"checks": {**proof["checks"], "keyboard": {"status": "SKIPPED", "evidenceSha256": "b" * 64}}},
            {"local20": dict(proof["local20"], gitlabRequests=1)},
            {"local20": dict(proof["local20"], p95Ms=100.01)},
            {"terminal": {"coldMs": [1] * 4, "warmMs": [1] * 5}},
        ):
            with self.subTest(fields=fields), self.assertRaises(ci.ProofError):
                ci.verify_desktop_proof(source, dict(proof, **fields), artifact, "10")

    def test_only_source_bound_gitea_waiver_is_accepted(self):
        target = json.loads((Path(__file__).resolve().parents[1] / "release-target.json").read_text(encoding="utf-8"))
        artifact = b"fixture-vsix"
        reason = "Company internal DNS is unavailable; skip this release's live Gitea check."
        waiver = {
            "schema": ci.DESKTOP_WAIVER_SCHEMA,
            "version": target["version"],
            "checks": {"workflowkit-gitea-online-offline": {"status": "WAIVED", "reason": reason}},
        }
        waiver_sha256 = "c" * 64
        source = {"sha": "a" * 40, "version": target["version"], "release_target": target,
                  "desktop_waiver": waiver, "desktop_waiver_sha256": waiver_sha256}
        versions = {name: target[name] for name in ("desktop", "vscode", "python", "powerShell", "codex")}
        versions.update(gitlab=target["gitlab"]["version"], gitlabImage=target["gitlab"]["image"],
                        workflowKit=target["workflowKit"])
        proof = {
            "schema": "gitlab-workspace/desktop-proof/v2", "sha": source["sha"], "ciRunId": 10,
            "vsixSha256": ci.digest(artifact), "versions": versions,
            "checks": {check: {"status": "PASS", "evidenceSha256": "b" * 64} for check in ci.DESKTOP_CHECKS},
            "local20": {"repositories": 20, "gitlabRequests": 0, "p95Ms": 100, "warmMs": 1_000},
            "terminal": {"coldMs": [30_000] * 5, "warmMs": [12_000] * 5},
        }
        proof["checks"]["workflowkit-gitea-online-offline"] = {
            "status": "WAIVED", "evidenceSha256": "b" * 64,
            "waiverReason": reason, "waiverRecordSha256": waiver_sha256,
        }
        ci.verify_desktop_proof(source, proof, artifact, "10")

        for changed in (
            {"checks": {"workflowkit-gitea-online-offline": {"status": "WAIVED", "reason": "wrong"}}},
            {"checks": {"gitlab-live-writes": {"status": "WAIVED", "reason": reason}}},
        ):
            with self.subTest(changed=changed), self.assertRaises(ci.ProofError):
                ci.verify_desktop_proof(dict(source, desktop_waiver=dict(waiver, **changed)), proof, artifact, "10")

        for changed_check in (
            dict(proof["checks"]["workflowkit-gitea-online-offline"], waiverReason="wrong"),
            dict(proof["checks"]["workflowkit-gitea-online-offline"], waiverRecordSha256="d" * 64),
            dict(proof["checks"]["workflowkit-gitea-online-offline"], status="BLOCKED"),
        ):
            invalid = copy.deepcopy(proof)
            invalid["checks"]["workflowkit-gitea-online-offline"] = changed_check
            with self.subTest(changed_check=changed_check), self.assertRaises(ci.ProofError):
                ci.verify_desktop_proof(source, invalid, artifact, "10")

    def test_current_release_waiver_is_bound_to_committed_source(self):
        root = Path(__file__).resolve().parents[1]
        source = ci.identity(root, "dennis8499/" + ci.PRODUCT)
        waiver_path = f".github/release-waivers/v{source['version']}.json"
        self.assertEqual(source["inputs"][waiver_path], source["desktop_waiver_sha256"])
        self.assertEqual(set(source["desktop_waiver"]["checks"]), {"workflowkit-gitea-online-offline"})


class WorkflowEvidenceContractTests(unittest.TestCase):
    def test_local_workflow_records_actual_validation_evidence(self):
        root = Path(__file__).resolve().parents[1]
        spec = ci.SPECS[ci.PRODUCT]
        text = (root / ".github/workflows" / spec["workflow"]).read_text(encoding="utf-8")
        target = json.loads((root / "release-target.json").read_text(encoding="utf-8"))
        cells = [target["ci"]["cell"]]
        python_minor = target["python"].rsplit(".", 1)[0]
        self.assertEqual(spec["cells"].get(cells[0]), ["Windows", python_minor])
        evidence_dir = "${{ runner.temp }}/gitlab-workspace-validation/${{ github.run_id }}-${{ github.run_attempt }}-${{ matrix.cell }}"
        self.assertEqual(text.count("GITLAB_WORKSPACE_VALIDATION_DIR: " + evidence_dir), 4)
        record_step = re.search(r"(?ms)^      - name: Record complete cell and canonical asset provenance\n(.*?)^      - name:", text)
        self.assertIsNotNone(record_step, "Provenance must receive the actual validation directory")
        self.assertIn("GITLAB_WORKSPACE_VALIDATION_DIR: " + evidence_dir, record_step[1])
        self.assertNotIn("GITLAB_WORKSPACE_VALIDATION_DIR: .gitlab-workspace-validation/ci", text)
        self.assertIn("root = Path(os.environ['GITLAB_WORKSPACE_VALIDATION_DIR'])", text)
        self.assertIn("summary = os.environ.get('GITHUB_STEP_SUMMARY')", text)
        self.assertIn("for stage in report.get('stages', []):", text)
        self.assertIn("if stage.get('exitCode') == 0 or not stage.get('log'):", text)
        self.assertIn("failed_logs.append(path if path.is_absolute() else root / path)", text)
        self.assertIn("for path in sorted(root.glob('*.log')):", text)
        self.assertEqual(set(cells), set(spec["cells"]))
        self.assertEqual(len(cells), len(spec["cells"]))


if __name__ == "__main__":
    unittest.main()
