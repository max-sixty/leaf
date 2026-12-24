"""What a process that outlives an update of Leaf in place has loaded
(`loaded_copy.load_copy`)."""

import subprocess
import sys

import pytest
from interact_support import PLUGIN_ROOT

from leaf.base import loaded_copy as loaded_copy_model
from leaf.base.refusals import Refused

_LATE = """
import ast, importlib.util, pathlib, sys
from leaf.base.loaded_copy import load_copy

load_copy()
late = set()
for path in pathlib.Path(sys.argv[1]).rglob("*.py"):
    for node in ast.walk(ast.parse(path.read_text())):
        if isinstance(node, ast.Import):
            names = [alias.name for alias in node.names]
        elif isinstance(node, ast.ImportFrom):
            names = [node.module]
            if hasattr(sys.modules.get(node.module), "__path__"):
                named = [f"{node.module}.{alias.name}" for alias in node.names]
                names += filter(importlib.util.find_spec, named)
        else:
            continue
        late.update(
            name
            for name in names
            if name not in sys.modules
            and name.partition(".")[0] not in {*sys.stdlib_module_names, "playwright"}
        )
print(*sorted(late))
"""


def test_a_loaded_copy_leaves_no_module_to_import_later():
    """A module left out would come from the copy an update put in this one's place. Only
    a command drives a browser, and each platform has its own file watcher."""
    late = subprocess.run(
        [sys.executable, "-P", "-c", _LATE, str(PLUGIN_ROOT / "src" / "leaf")],
        capture_output=True,
        text=True,
        check=True,
    ).stdout.split()
    assert set(late) <= {
        "watchdog.observers.fsevents",
        "watchdog.observers.inotify",
    }


@pytest.mark.parametrize("update", ["renamed", "reset"])
def test_a_process_an_update_overtook_as_it_started_is_refused(
    tmp_path, monkeypatch, update
):
    """Codex and Antigravity rename another directory into a copy's path, and Pi resets
    its clone. Either can land while a process is still importing."""
    root = tmp_path / "leaf"
    log = root / ".git" / "logs" / "HEAD"
    log.parent.mkdir(parents=True)
    log.write_text("one\n")
    module = root / "src" / "leaf" / "base" / "loaded_copy.py"
    monkeypatch.setattr(loaded_copy_model, "__file__", str(module))
    monkeypatch.setattr(loaded_copy_model, "_AT_START", loaded_copy_model._standing())
    loaded_copy_model.load_copy()
    if update == "renamed":
        root.rename(tmp_path / "old")
        root.mkdir()
    else:
        log.write_text("one\ntwo\n")
    with pytest.raises(Refused, match="was updated"):
        loaded_copy_model.load_copy()
