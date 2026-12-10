"""Exercise failure paths while restoring historical WorkflowKit assets."""

from pathlib import Path
import tempfile
import unittest
from unittest.mock import patch

import workflowkit_fixtures as fixtures


class WorkflowKitFixtureTests(unittest.TestCase):
    def setUp(self):
        temporary = tempfile.TemporaryDirectory(prefix="glw-fixture-")
        self.addCleanup(temporary.cleanup)
        self.destination = Path(temporary.name) / "assets"

    def test_missing_pinned_blob_reports_version_and_object_without_writing(self):
        missing = "0" * 40
        with patch.object(fixtures, "PINNED_COMMIT", missing):
            with self.assertRaisesRegex(ValueError, rf"1\.5\.0 asset {missing}:test/fixtures/"):
                fixtures.restore_release("1.5.0", self.destination)
        self.assertFalse(self.destination.exists())

    def test_wrong_digest_does_not_write_either_asset(self):
        read_blob = fixtures.subprocess.check_output

        def corrupt_package(command, **kwargs):
            data = read_blob(command, **kwargs)
            return bytes([data[0] ^ 1]) + data[1:] if command[-1].endswith(".zip") else data

        with patch.object(fixtures.subprocess, "check_output", side_effect=corrupt_package):
            with self.assertRaisesRegex(ValueError, r"SHA-256 differs: gitlab-workspace-kit-1\.5\.0\.zip"):
                fixtures.restore_release("1.5.0", self.destination)
        self.assertFalse(self.destination.exists())


if __name__ == "__main__":
    unittest.main(verbosity=2)
