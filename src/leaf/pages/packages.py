"""Package render check (`leaf package check --render`).

Static package commands (`list`, `init`, `install`, `run`, and static `check`)
run on Bun (`server/pages/packages.ts`); `--render` runs the static check
through `bin/leaf package check` and appends `widget_quality` browser findings.
"""

import json
import subprocess
from pathlib import Path

from leaf.base.state import launcher
from leaf.source.layer import compose_layer, package_layer
from leaf.source.package import read_package


def cmd_package_check(path: Path, render: bool = False) -> dict:
    """Run the static check via `bin/leaf`, plus `widget_quality` with `render`."""
    completed = subprocess.run(
        [str(launcher()), "package", "check", str(path)],
        capture_output=True,
        text=True,
        check=False,
    )
    if completed.returncode not in (0, 1) or not completed.stdout.strip():
        raise RuntimeError(
            f"leaf package check failed (exit {completed.returncode}): "
            f"{completed.stderr or completed.stdout}"
        )
    report = json.loads(completed.stdout)
    if report["status"] != 0 or not render:
        return report
    from leaf.pages.render_check.command import widget_quality

    package = read_package(path.expanduser().resolve()).sound()
    composition = compose_layer(package_layer(package))
    check = widget_quality(package, composition)
    return {
        "status": check.status,
        "findings": [*report["findings"], *(f.json() for f in check.findings)],
        "browser": check.json(),
    }
