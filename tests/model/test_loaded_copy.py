"""What a process that outlives an update of Leaf in place has loaded
(`loaded_copy.load_copy`)."""

import json
import shutil
import subprocess
import sys
from urllib.parse import urljoin
from urllib.request import HTTPCookieProcessor, Request, build_opener

import pytest
from interact_support import PLUGIN_ROOT, STATED_TIMEOUT, wait_for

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


def test_a_server_keeps_answering_once_its_copy_is_gone(tmp_path, request):
    """A harness removes the copy of Leaf it has replaced while a server still runs it.
    A page nobody had opened yet opens, and what the agent saves next goes live, a
    module of Leaf's it imports included. The folder
    the page was made in keeps the mode any other gets."""
    copy = tmp_path / "copy"
    tracked = subprocess.check_output(
        ["git", "-C", str(PLUGIN_ROOT), "ls-files", "-z", "bin", "browser", "packages"]
        + ["server", "pyproject.toml"],
        text=True,
    )
    for name in filter(None, tracked.split("\0")):
        (copy / name).parent.mkdir(parents=True, exist_ok=True)
        shutil.copy(PLUGIN_ROOT / name, copy / name)
    page = tmp_path / "reviews" / "page"

    def leaf(root, *args):
        ran = subprocess.run(
            [root / "bin/leaf", *args],
            capture_output=True,
            text=True,
            timeout=STATED_TIMEOUT,
            check=False,
        )
        assert ran.returncode == 0, ran.stdout + ran.stderr
        return json.loads(ran.stdout)

    def write(words):
        (page / "index.html").write_text(
            "<!doctype html><html><head><title>Seeds</title><script type=module>"
            'import {keeps} from "/runtime/lib/keeps.js";</script></head>'
            f"<body><p>{words}</p></body></html>"
        )

    leaf(copy, "page", "init", page, "--package", "reading")
    assert page.parent.stat().st_mode == tmp_path.joinpath("copy").stat().st_mode
    write("Two ways")
    url = leaf(copy, "server", "start", page, "--lifetime", "persistent")["url"]
    request.addfinalizer(lambda: leaf(PLUGIN_ROOT, "server", "stop", page))
    shutil.rmtree(copy)

    browser = build_opener(HTTPCookieProcessor())

    def state():
        with browser.open(urljoin(url, "/api/state"), timeout=STATED_TIMEOUT) as got:
            return json.load(got)

    with browser.open(
        Request(url, headers={"Accept": "text/html"}), timeout=STATED_TIMEOUT
    ) as opened:
        assert b"Two ways" in opened.read()
    before = state()["active"]["revision"]
    write("Three ways")
    wait_for(
        lambda: state()["active"]["revision"],
        lambda revision: revision > before,
        failure="the save never went live",
    )
