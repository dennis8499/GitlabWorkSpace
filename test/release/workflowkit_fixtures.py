"""Restore verified WorkflowKit release assets for compatibility tests."""

import argparse
import hashlib
import json
import os
from pathlib import Path
import subprocess

ROOT = Path(__file__).resolve().parents[2]
PINNED_COMMIT = "6c8e59403c25e7d154dca94ca659ef9d477d6b01"
VERSIONS = ("1.0.0", "1.3.1", "1.3.4", "1.3.5", "1.5.0")


def restore_release(version: str, destination: Path) -> dict:
    if version not in VERSIONS:
        raise ValueError(f"Unknown pinned WorkflowKit version: {version}")
    fixture = Path("test/fixtures") / f"workflowkit-release-{version}"
    descriptor = json.loads((ROOT / fixture / "release.json").read_bytes())
    names = {
        "installer": f"workflowkit-installer-{version}.py",
        "package": f"gitlab-workspace-kit-{version}.zip",
    }
    assets = descriptor.get("assets", {})
    if descriptor.get("version") != version or set(assets) != set(names):
        raise ValueError(f"Pinned WorkflowKit descriptor differs: {version}")

    verified = {}
    for kind, name in names.items():
        asset = assets[kind]
        if asset["name"] != name:
            raise ValueError(f"Pinned WorkflowKit {version} asset name differs: {kind}")
        object_path = f"{PINNED_COMMIT}:{(fixture / name).as_posix()}"
        try:
            data = subprocess.check_output(
                ["git", "--no-replace-objects", "-C", str(ROOT), "cat-file", "blob", object_path],
                env=dict(os.environ, GIT_NO_LAZY_FETCH="1"),
                stderr=subprocess.PIPE,
                timeout=60,
            )
        except subprocess.CalledProcessError as error:
            raise ValueError(
                f"Missing pinned WorkflowKit {version} asset {object_path}. "
                "Make the pinned commit and blob available in this checkout."
            ) from error
        if len(data) != asset["size"] or hashlib.sha256(data).hexdigest() != asset["sha256"]:
            raise ValueError(f"Pinned WorkflowKit {version} asset size or SHA-256 differs: {name}")
        verified[name] = data

    destination.mkdir()
    for name, data in verified.items():
        (destination / name).write_bytes(data)
    return descriptor


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("version")
    parser.add_argument("destination", type=Path)
    args = parser.parse_args()
    try:
        restore_release(args.version, args.destination)
    except (OSError, ValueError, subprocess.TimeoutExpired) as error:
        parser.error(str(error))
