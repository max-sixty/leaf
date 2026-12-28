"""What the developer-tool tests share: an isolated session, a browser, a served page."""

import os
import signal
import subprocess
from contextlib import ExitStack, suppress
from pathlib import Path

import psutil
import pytest

from leaf_dev import ROOT, ensure_typescript
from leaf_dev.browser import headless_shell, load, tab
from leaf_dev.page_io import IDENTITY_VARIABLES
from leaf_dev.render_probes import collect_page_errors
from leaf_dev.serving import build_source, serving

from ._support import STATED_TIMEOUT

# A `claude`, a `codex`, a `pi` and an `agy`, which the server's own tests share.
FAILING_HARNESSES = ROOT / "tests" / "fixtures" / "programs" / "failing"


def pytest_configure(config):
    if not hasattr(config, "workerinput"):
        try:
            ensure_typescript()
        except RuntimeError as error:
            raise pytest.UsageError(str(error)) from error


@pytest.fixture(autouse=True)
def isolated_session(tmp_path_factory, monkeypatch):
    """Keep the developer's agent session, settings and Leaf state out of every test,
    and put harness programs that fail at once ahead of the developer's own, so no test
    calls a model. HOME stays, so subprocesses share the host's uv cache."""
    home = tmp_path_factory.mktemp("session")
    for name, directory in (
        ("XDG_STATE_HOME", "state"),
        ("XDG_CONFIG_HOME", "config"),
        ("CODEX_HOME", "codex"),
        ("CLAUDE_CONFIG_DIR", "claude"),
    ):
        (home / directory).mkdir()
        monkeypatch.setenv(name, str(home / directory))
    for name in (
        *IDENTITY_VARIABLES,
        "CODEX_INTERNAL_ORIGINATOR_OVERRIDE",
        # What says that a command runs in a harness's sandbox
        # (server/platform/sandbox.ts).
        "SANDBOX_RUNTIME",
        "CODEX_SANDBOX",
        "CODEX_SANDBOX_NETWORK_DISABLED",
    ):
        monkeypatch.delenv(name, raising=False)
    monkeypatch.setenv("PATH", str(FAILING_HARNESSES), prepend=os.pathsep)


@pytest.fixture
def browser():
    """A Chromium of the test's own. Playwright allows one sync driver per thread, so
    one kept for the worker would refuse the drivers the eval graders start."""
    with headless_shell() as shell:
        yield shell


@pytest.fixture
def open_page(browser, tmp_path):
    """Build a page from its markup or from an authored source's path, with `packages`
    after the source's own, serve it, and open it in a tab. An error the page reports
    fails the test."""
    errors: list[str] = []
    with ExitStack() as held:

        def go(source: str | Path, *packages: str):
            if isinstance(source, str):
                authored = tmp_path / "authored.html"
                authored.write_text(source)
                source = authored
            state, page = tmp_path / "state", tmp_path / "page"
            build_source(ROOT, state, source, page, *packages)
            address = held.enter_context(serving(ROOT, state, page))
            view = held.enter_context(tab(browser))
            collect_page_errors(view, errors)
            load(view, address)
            return view

        yield go
    assert not errors, "\n".join(errors)


@pytest.fixture
def spawn():
    """Start processes that end with the test, each with the group it leads: a launcher
    can exit before the children doing its work."""
    started: list[subprocess.Popen] = []

    def start(*args, **kwargs) -> subprocess.Popen:
        process = subprocess.Popen(*args, start_new_session=True, **kwargs)
        started.append(process)
        return process

    yield start
    for process in reversed(started):
        # Closing a piped stdin ends what waits on it.
        if process.stdin:
            with suppress(BrokenPipeError):
                process.stdin.close()
        # A group keeps its leader's pid from reuse, so a reaped leader's pid that a
        # process holds again names a group that has already ended.
        if process.poll() is None or not psutil.pid_exists(process.pid):
            with suppress(ProcessLookupError, PermissionError):
                os.killpg(process.pid, signal.SIGTERM)
        process.wait(timeout=STATED_TIMEOUT)
