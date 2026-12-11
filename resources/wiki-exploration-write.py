#!/usr/bin/env python3
"""Commit a functional exploration only while its source inventory is current."""
from __future__ import annotations

import argparse
from datetime import date
import hashlib
import inspect
import json
from pathlib import Path
import re
import stat
import sys
import types

sys.dont_write_bytecode = True
SCRIPT_DIR = '.agents/skills/codebase-wiki/scripts/'
NOTES = re.compile(r'<!-- codebase-wiki:user-notes:start -->(.*?)<!-- codebase-wiki:user-notes:end -->', re.DOTALL)
COVERAGE_START = '<!-- gitlab-workspace:functional-coverage:start -->'
COVERAGE_END = '<!-- gitlab-workspace:functional-coverage:end -->'


def sha256(data: bytes) -> str:
    return hashlib.sha256(data).hexdigest()


def safe_read(root: Path, relative: str, limit: int = 16 * 1024 * 1024) -> bytes:
    current = root
    for part in Path(relative).parts:
        if part in ('', '.', '..'):
            raise ValueError('unsafe WorkflowKit file path')
        current /= part
        info = current.lstat()
        if stat.S_ISLNK(info.st_mode) or getattr(info, 'st_file_attributes', 0) & 0x400:
            raise ValueError(f'WorkflowKit link boundary: {relative}')
    if not stat.S_ISREG(info.st_mode) or info.st_size > limit:
        raise ValueError(f'unsafe WorkflowKit file: {relative}')
    data = current.read_bytes()
    if len(data) > limit:
        raise ValueError(f'WorkflowKit file is too large: {relative}')
    return data


def load_kit(root: Path, manifest_sha: str):
    marker = '.gitlab-workspace/tool-manifests/workflow-kit.json'
    def check_manifest():
        data = safe_read(root, marker)
        if sha256(data) != manifest_sha:
            raise ValueError('WorkflowKit installation changed; refresh the task')
        return json.loads(data)

    manifest = check_manifest()
    modules = {}
    for name, filename in [
        ('frontmatter', 'frontmatter.py'), ('bounded_process', 'bounded_process.py'),
        ('offline_git', 'offline_git.py'), ('project_scanner', 'project_scanner.py'),
        ('ingest_coverage', 'ingest_coverage.py'), ('functional_inventory', 'functional_inventory.py'),
        ('wiki_transaction', 'wiki_transaction.py'), ('validate_frontmatter', 'validate-frontmatter.py'),
        ('rebuild_index', 'rebuild-index.py'), ('check_stale', 'check-stale.py'),
    ]:
        relative = SCRIPT_DIR + filename
        data = safe_read(root, relative)
        if sha256(data) != manifest.get('files', {}).get(relative):
            raise ValueError(f'WorkflowKit script changed: {relative}')
        module = types.ModuleType(name)
        module.__file__ = str(root / relative)
        sys.modules[name] = module
        exec(compile(data, module.__file__, 'exec'), module.__dict__)
        modules[name] = module
    # functional_inventory adds its scripts directory to sys.path. All of its
    # local dependencies above are already loaded from the verified bytes.
    scripts = str((root / SCRIPT_DIR).resolve())
    sys.path[:] = [entry for entry in sys.path if entry != scripts]
    return modules, check_manifest


def commit_exploration(root: Path, marker: str, binding: str, plan_path: Path) -> dict:
    root = root.absolute()
    if not root.is_dir() or root.resolve() != root:
        raise ValueError('workspace root must be a regular canonical directory')
    if not re.fullmatch(r'[0-9a-f]{64}', marker) or not re.fullmatch(r'[0-9a-f]{64}', binding):
        raise ValueError('invalid task binding')
    modules, check_manifest = load_kit(root, marker)
    inventory, transaction = modules['functional_inventory'], modules['wiki_transaction']
    if ('proposed' not in inspect.signature(modules['rebuild_index'].rebuild_index).parameters or
            'check_inputs' not in inspect.signature(transaction.commit).parameters):
        raise ValueError('此保存功能需要 WorkflowKit 1.14.0 或更新版本；請更新 WorkflowKit')
    if plan_path.stat().st_size > 64 * 1024 * 1024:
        raise ValueError('exploration plan exceeds 64 MiB')
    plan = json.loads(plan_path.read_text(encoding='utf-8'))
    if not isinstance(plan, dict) or plan.get('schema') != 'gitlab-workspace-functional-exploration/v1':
        raise ValueError('unsupported functional exploration plan')
    profile, source, scope = plan.get('profile'), plan.get('source'), plan.get('scope')
    if profile not in ('repository', 'group') or not isinstance(source, str) or not isinstance(scope, str) or scope != scope.strip():
        raise ValueError('invalid exploration scope')
    scope_json = json.dumps([profile, source, scope], ensure_ascii=False, separators=(',', ':')).encode('utf-8')
    if sha256(scope_json) != binding:
        raise ValueError('exploration scope changed after the task was prepared')
    if profile == 'repository':
        if source != '.':
            raise ValueError('repository scope requires source .')
        selected = None
    elif source == 'all':
        selected = None
    elif source.startswith('repo:') and source[5:]:
        selected = [source[5:]]
    else:
        raise ValueError('invalid Group source selection')
    repositories = modules['ingest_coverage'].repository_names(root, profile, selected)
    resolved_plan = plan_path.resolve(strict=True)
    for name in repositories:
        repo = root if name == '.' else root / name
        if resolved_plan == repo or repo in resolved_plan.parents:
            raise ValueError('exploration plan must be outside the source repositories')
    report, coverage, expected = plan.get('report'), plan.get('coverage'), plan.get('snapshot')
    if (not isinstance(report, str) or not report or '\0' in report or not isinstance(coverage, dict)
            or set(coverage) != set(repositories) or not all(isinstance(value, dict) for value in coverage.values())
            or not isinstance(expected, dict)):
        raise ValueError('plan requires one report, Wiki snapshot and coverage for every selected repository')
    scope_id = binding[:16]
    output = f'wiki/synthesis/functional-exploration-{scope_id}.md'
    reports = {name: f'wiki/coverage/functional-exploration-{scope_id}-{sha256(name.encode("utf-8"))[:16]}.json'
               for name in repositories}
    wiki = root / 'wiki'
    modules['frontmatter'].validate_regular_tree(wiki)
    notes = NOTES.findall(report)
    if len(notes) != 1:
        raise ValueError('report requires one Wiki user-notes block')
    output_file = root / output
    if output_file.exists() and NOTES.findall(output_file.read_text(encoding='utf-8')) != notes:
        raise ValueError('report must preserve existing user notes')
    frontmatter = modules['frontmatter'].parse_frontmatter_text(report)
    if frontmatter.get('type') != 'synthesis':
        raise ValueError('report requires synthesis frontmatter')
    errors = modules['validate_frontmatter'].validate_page(output_file, wiki, text=report)
    if errors:
        raise ValueError(f'invalid report frontmatter: {errors[0]}')

    validation = {}
    def check_inputs():
        check_manifest()
        if repositories != modules['ingest_coverage'].repository_names(root, profile, selected):
            raise ValueError('selected repositories changed after exploration')
        for name in repositories:
            repo = root if name == '.' else root / name
            excluded = (output, reports[name]) if name == '.' else ()
            validation[name] = inventory.validate_report(inventory.scan(repo, 'target', excluded), coverage[name])

    check_inputs()
    sources = frontmatter.get('sources')
    if not isinstance(sources, list) or not all(isinstance(source, str) for source in sources) or len(set(sources)) != len(sources):
        raise ValueError('report sources must be a unique list')
    evidence = {}
    for name in repositories:
        for row in coverage[name]['coverage']:
            relative = row['path'] if name == '.' else f"{name}/{row['path']}"
            evidence[(root / relative).resolve()] = row['sha256']
    if sources:
        stale = modules['check_stale']
        cache = stale.SourceCache(root, True, evidence)
        for source in sources:
            files = cache.source_files(source)
            if not files or any(file.resolve() not in evidence for file in files):
                raise ValueError(f'report source is absent from verified coverage: {source}')
        fingerprint = stale.compute_source_digest(root, sources, use_git=True, cache=cache)
        if 'source_digest' in frontmatter:
            if frontmatter['source_digest'] != fingerprint:
                raise ValueError('report source_digest does not match verified sources')
        else:
            first_line = report.index('\n') + 1
            report = report[:first_line] + f'source_digest: "{fingerprint}"\n' + report[first_line:]

    if any(COVERAGE_START in note or COVERAGE_END in note for note in notes):
        raise ValueError('coverage markers cannot occur in user notes')
    if report.count(COVERAGE_START) != report.count(COVERAGE_END) or report.count(COVERAGE_START) > 1:
        raise ValueError('invalid functional coverage markers')
    if COVERAGE_START in report:
        before, remainder = report.split(COVERAGE_START, 1)
        _, after = remainder.split(COVERAGE_END, 1)
        report = before.rstrip() + '\n' + after.lstrip('\n')
    lines = [COVERAGE_START, '## 功能探索覆蓋狀態', '']
    for name in repositories:
        result = validation[name]
        state = '完成' if result['complete'] else '部分完成'
        lines.append(f"- `{name}`：{state}；檔案 {result['file_count']}，入口 {result['entrypoint_count']}。"
                     f"[逐檔覆蓋與原因](../coverage/{Path(reports[name]).name})")
        if result['gaps']:
            lines.append(f"  - 缺口：{json.dumps(result['gaps'], ensure_ascii=False)}")
        if result['read_issues']:
            lines.append(f"  - 讀取問題：{json.dumps(result['read_issues'], ensure_ascii=False)}")
    lines.append(COVERAGE_END)
    report = report.rstrip() + '\n\n' + '\n'.join(lines) + '\n'
    errors = modules['validate_frontmatter'].validate_page(output_file, wiki, text=report)
    if errors:
        raise ValueError(f'invalid finalized report frontmatter: {errors[0]}')
    index = modules['rebuild_index'].rebuild_index(wiki, proposed={output_file: report})
    writes = {output: report.encode('utf-8'), 'wiki/index.md': index.encode('utf-8')}
    for name, relative in reports.items():
        writes[relative] = (json.dumps(coverage[name], ensure_ascii=False, indent=2) + '\n').encode('utf-8')
    log = f'## [{date.today().isoformat()}] synthesis | 功能探索\n\n- Affected pages: [[{output_file.stem}]]\n'
    result = transaction.commit(root, writes, expected, log_append=log.encode('utf-8'), check_inputs=check_inputs)
    return {**result, 'report': output, 'coverage': reports,
            'complete': all(result['complete'] for result in validation.values())}


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--root', required=True, type=Path)
    parser.add_argument('--manifest-sha256', required=True)
    parser.add_argument('--binding', required=True)
    parser.add_argument('--plan', required=True, type=Path)
    args = parser.parse_args()
    try:
        print(json.dumps(commit_exploration(args.root, args.manifest_sha256, args.binding, args.plan), ensure_ascii=False))
        return 0
    except (OSError, ValueError, KeyError, TypeError) as exc:
        print(json.dumps({'ok': False, 'error': str(exc)}, ensure_ascii=False), file=sys.stderr)
        return 2


if __name__ == '__main__':
    raise SystemExit(main())
