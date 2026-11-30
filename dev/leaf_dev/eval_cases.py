"""Read declarative inputs and native Promptfoo assertions for workflow providers.

The catalog selects a Python executor and scenario. Its YAML definition owns the
authored task and semantic grading; the executor only prepares and drives that
task and extracts structured evidence. Assertions use Promptfoo's schema unchanged.
"""

import filecmp
import shutil
from pathlib import Path

import click
import yaml

from leaf_dev import ROOT
from leaf_dev.browser import WINDOWS, Window
from leaf_dev.leaf_assets import pinned_copy


def definition(name: str) -> dict:
    """The workflow module's YAML, shared by its execution and catalog readers."""
    return yaml.safe_load((ROOT / "evals/workflows" / f"{name}.yaml").read_text())


DEFAULT_VIEWPORTS = tuple(definition("eval")["default_viewports"])


def selected_viewports(names: tuple[str, ...] = DEFAULT_VIEWPORTS) -> dict[str, Window]:
    """The run's centrally selected windows, independent of its task cases."""
    return {name: WINDOWS[name] for name in names}


def stage_task_files(task: str, cwd: Path) -> Path | None:
    """Copy an eval task's pinned files, where it has any, into an agent's `cwd`,
    each at its path in the task's asset directory, and return that directory. A
    task's prompt names them by those paths, which leave out `evals/<task>/`, since a
    task's name describes the behavior it measures. Probes sharing a working
    directory take several tasks' files there, so a path two tasks fill with
    different bytes is refused."""
    files = pinned_copy(ROOT / "evals" / task)
    if files is None or not files.is_dir():
        return None

    def copy(source: str, target: str) -> None:
        if Path(target).exists() and not filecmp.cmp(source, target, shallow=False):
            raise click.ClickException(
                f"two eval tasks have different files at {target}"
            )
        shutil.copy2(source, target)

    shutil.copytree(files, cwd, dirs_exist_ok=True, copy_function=copy)
    return files
