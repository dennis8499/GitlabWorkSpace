"""Launch the standalone WorkflowKit workspace release coordinator."""
import argparse
from pathlib import Path
import runpy
import sys

if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__, add_help=False,
                                     epilog='Use the plan, run, resume or status command after --workspace.')
    parser.add_argument('--workspace', type=Path, required=True)
    if sys.argv[1:] in (['--help'], ['-h']):
        parser.print_help()
        raise SystemExit(0)
    args, _ = parser.parse_known_args()
    workspace = args.workspace.resolve()
    grouped = workspace / 'Skills/WorkflowKit'
    kit = grouped if grouped.is_dir() else workspace / 'WorkflowKit'
    target = kit / 'scripts/release_manager.py'
    if not target.is_file():
        raise SystemExit('Use the standalone WorkflowKit repository release coordinator.')
    runpy.run_path(str(target), run_name='__main__')
