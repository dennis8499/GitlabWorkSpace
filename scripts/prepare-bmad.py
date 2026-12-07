"""Verify or regenerate the teaching catalog from a pinned BMAD release checkout."""
from __future__ import annotations

import argparse
import csv
import hashlib
import io
import json
from pathlib import Path
import re
import subprocess
import tomllib

ROOT = Path(__file__).resolve().parents[1]
CATALOG = ROOT / "resources/bmad/bmad-help.csv"
METADATA = ROOT / "resources/bmad/source.json"
REGISTRY = ROOT / "resources/bmad/entrypoints.json"
REPOSITORY = "https://github.com/bmad-code-org/BMAD-METHOD"
MODULES = {"core-tools": "BMad Core Tools", "method": "BMad Method"}
FIELDS = ("module", "skill", "display-name", "menu-code", "description", "action", "args", "phase",
          "preceded-by", "followed-by", "required", "output-location", "outputs")


def catalog_from_checkout(checkout: Path, version: str, commit: str) -> bytes:
    def git(*arguments: str) -> bytes:
        return subprocess.check_output(["git", "-C", str(checkout), *arguments])

    if (git("rev-parse", "HEAD").decode().strip() != commit
            or git("rev-parse", f"refs/tags/v{version}^{{commit}}").decode().strip() != commit):
        raise ValueError("BMAD checkout does not match the pinned release commit")

    output = io.StringIO(newline="")
    writer = csv.DictWriter(output, FIELDS, lineterminator="\n")
    writer.writeheader()
    for module, label in MODULES.items():
        directory = f"skills/{module}"
        record_name = f"bmod-{module}"
        record = tomllib.loads(git("show", f"{commit}:{directory}/{record_name}/bmod.toml").decode("utf-8"))["bmod"]
        if record["code"] != module or record["version"] != version:
            raise ValueError(f"{module} does not match BMAD {version}")
        for skill in record["skills"]:
            if not re.fullmatch(r"bmad(?:-[a-z0-9-]+)?", skill):
                raise ValueError(f"Invalid module skill {skill!r}")
            member = tomllib.loads(git("show", f"{commit}:{directory}/{skill}/bmod.toml").decode("utf-8"))["skill"]
            if member["bmod"] != record_name:
                raise ValueError(f"{skill} does not belong to {record_name}")
            help_data = member["help"]
            title = skill.removeprefix("bmad-").replace("-", " ").title() if skill != "bmad" else "BMad"
            writes = help_data.get("writes", "")
            writer.writerow({
                "module": label, "skill": skill, "display-name": help_data.get("persona", title),
                "description": help_data["when"], "phase": help_data["phase"], "required": "false",
                "followed-by": "|".join(help_data.get("after", [])), "outputs": writes,
            })
    return output.getvalue().encode("utf-8")


def validate(data: bytes, registry: dict) -> int:
    reader = csv.DictReader(io.StringIO(data.decode("utf-8")))
    if tuple(reader.fieldnames or ()) != FIELDS:
        raise ValueError("Teaching catalog columns differ from the extension contract")
    rows = list(reader)
    skills = {row["skill"] for row in rows}
    if len(rows) != len(skills) or not all(row["description"] and row["phase"] for row in rows):
        raise ValueError("Teaching catalog has duplicate or incomplete skills")
    for entry in registry["entries"]:
        if not set(entry["skills"]) <= skills:
            raise ValueError(f"Teaching catalog is missing native skills for {entry['id']}")
    return len(rows)


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--source-root", type=Path, help="checkout of the pinned official BMAD release")
    args = parser.parse_args()
    metadata = json.loads(METADATA.read_text(encoding="utf-8"))
    registry = json.loads(REGISTRY.read_text(encoding="utf-8"))
    version, commit = metadata["version"], metadata["commit"]
    if (registry["bmadVersion"] != version or not re.fullmatch(r"[0-9a-f]{40}", commit)
            or metadata["sourceKind"] != "official-module-help"
            or metadata["sourceUrl"] != f"{REPOSITORY}/tree/{commit}"
            or metadata["releaseUrl"] != f"{REPOSITORY}/releases/tag/v{version}"):
        raise ValueError("Teaching catalog provenance does not match the release and registry")
    data = catalog_from_checkout(args.source_root, version, commit) if args.source_root else CATALOG.read_bytes()
    count = validate(data, registry)
    digest = hashlib.sha256(data).hexdigest()
    if args.source_root:
        CATALOG.write_bytes(data)
        metadata["catalogSha256"] = digest
        METADATA.write_text(json.dumps(metadata, ensure_ascii=False, indent=2) + "\n", encoding="utf-8", newline="\n")
    elif metadata["catalogSha256"] != digest:
        raise ValueError("Teaching catalog differs from the reviewed release metadata")
    print(json.dumps({"ok": True, "version": version, "catalogEntries": count, "runtimeBundled": False}))


if __name__ == "__main__":
    main()
