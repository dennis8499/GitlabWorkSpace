"""Offline receipt and fallback contracts. No network or cross-checkout needed."""
import copy
import datetime as dt
import io
import json
import os
from pathlib import Path
import sys
import tempfile
import unittest
from unittest.mock import Mock, patch
import zipfile

sys.path.insert(0, str(Path(__file__).resolve().parents[2] / "scripts"))
import upstream_evidence as evidence


class EvidenceTests(unittest.TestCase):
    def setUp(self):
        self.name = "WorkflowKit"
        self.repository = "dennis8499/WorkflowKit"
        self.sha = "a" * 40
        self.version = "1.2.3"
        self.files = {"release.json": "b" * 64}
        self.now = evidence.utcnow()
        self.run = {"id": 101, "run_attempt": 2, "head_repository": {"full_name": self.repository},
                    "head_sha": self.sha, "head_branch": "main", "status": "completed", "conclusion": "success",
                    "event": "push", "path": ".github/workflows/release.yml",
                    "created_at": (self.now - dt.timedelta(minutes=2)).isoformat(), "updated_at": self.now.isoformat()}
        self.proof = {
            "schema": "release-ci-proof/v1", "checks": {"kit.repeat-install/v1": "passed"},
            "identity": {"repository": self.repository, "sha": self.sha, "version": self.version,
                         "workflow": self.run["path"], "canonical": evidence.CANONICAL,
                         "matrix": {evidence.CANONICAL: ["Windows", "3.14"]}},
            "cell": evidence.CANONICAL, "environment": ["Windows", "3.14"],
            "run_id": 101, "run_attempt": 2, "event": "push", "ref": "refs/heads/main",
            "created_at": (self.now - dt.timedelta(minutes=1)).isoformat(),
            "files": {name: {"sha256": sha} for name, sha in self.files.items()}}
        runtime = patch.object(evidence, "runtime", return_value=["Windows", "3.14"])
        runtime.start()
        self.addCleanup(runtime.stop)

    def validate(self, **fields):
        return evidence.validate({**self.proof, **fields}, self.repository, self.sha, self.version, self.files, self.run)

    def test_rejects_drift_skip_missing_stale_environment_and_failed_run(self):
        self.assertEqual(101, self.validate()["run"])
        for change in [{"run_attempt": 1}, {"ref": "refs/pull/1/merge"}, {"event": "pull_request"},
                       {"created_at": (self.now - dt.timedelta(days=8)).isoformat()},
                       {"checks": {"kit.repeat-install/v1": "skipped"}}, {"checks": {}},
                       {"files": {"release.json": {"sha256": "c" * 64}}},
                       {"environment": ["Windows", "3.11"]},
                       *[{"identity": {**self.proof["identity"], key: "different"}}
                         for key in ("sha", "repository", "version", "workflow")]]:
            with self.subTest(change=change), self.assertRaises(ValueError):
                self.validate(**change)
        self.run["conclusion"] = "failure"
        with self.assertRaises(ValueError):
            self.validate()

    def test_local_preview_cannot_satisfy_ci(self):
        with tempfile.TemporaryDirectory() as root, patch.object(evidence, "GitHub"), patch.dict(
                os.environ, {"RELEASE_PREVIEW_DIR": root}, clear=True):
            path = Path(root) / "WorkflowKit.json"
            args = self.name, self.version, self.files, self.sha
            self.assertIsNone(evidence.lookup(*args))
            path.write_text(json.dumps(self.proof), encoding="utf-8")
            self.assertEqual("local-preview", evidence.lookup(*args)["source"])
            os.environ["CI"] = "true"
            self.assertIsNone(evidence.lookup(*args))
            os.environ["RELEASE_EVIDENCE_TOKEN"] = "unused"
            with patch.object(evidence, "fetch", side_effect=TimeoutError):
                self.assertIsNone(evidence.lookup(*args))
            with patch.object(evidence, "fetch", side_effect=evidence.IntegrityError):
                with self.assertRaises(evidence.IntegrityError):
                    evidence.lookup(*args)
            with patch.object(evidence, "fetch") as fetch:
                os.environ["RELEASE_REUSE"] = "0"
                self.assertIsNone(evidence.lookup(*args))
                fetch.assert_not_called()

    def test_official_release_has_to_match_both_tag_and_receipt(self):
        data = io.BytesIO()
        with zipfile.ZipFile(data, "w") as archive:
            archive.writestr("release-proof.json", json.dumps(self.proof))
        body = data.getvalue()
        item = {"name": f"release-evidence-{self.sha}-2", "id": 5, "size_in_bytes": len(body),
                "expired": False, "workflow_run": {"id": 101, "head_sha": self.sha},
                "digest": "sha256:" + evidence.digest(body)}
        release = {"tag_name": "v1.2.3", "draft": False, "prerelease": False,
                   "assets": [{"name": k, "digest": "sha256:" + v} for k, v in self.files.items()]}
        responses = {"releases/tags/v1.2.3": release,
                     "git/ref/tags/v1.2.3": {"object": {"type": "commit", "sha": self.sha}},
                     f"actions/workflows/release.yml/runs?head_sha={self.sha}&event=push&status=success&per_page=10":
                         {"workflow_runs": [self.run]},
                     "actions/runs/101/artifacts": {"artifacts": [item]}, "actions/artifacts/5/zip": body}
        api = Mock(repository=self.repository)
        api.request.side_effect = lambda path, **kwargs: copy.deepcopy(responses[path])
        args = api, self.name, self.version, self.files
        self.assertEqual(101, evidence.fetch(*args)["run"])
        with self.assertRaises(evidence.IntegrityError):
            evidence.fetch(*args, sha="f" * 40)
        item["expired"] = True
        with self.assertRaises(ValueError):
            evidence.fetch(*args)
        item["expired"] = False
        item["digest"] = "sha256:" + "d" * 64
        with self.assertRaises(ValueError):
            evidence.fetch(*args)
        release["assets"][0]["digest"] = "sha256:" + "e" * 64
        with self.assertRaises(evidence.IntegrityError):
            evidence.fetch(*args)


if __name__ == "__main__":
    unittest.main()
