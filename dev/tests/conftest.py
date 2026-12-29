"""What the developer-tool tests share: a state home of a test's own, and processes that
end with it."""

import os
import signal
import subprocess
from contextlib import suppress

import psutil
import pytest

from ._support import STATED_TIMEOUT


@pytest.fixture(autouse=True)
def isolated_state(tmp_path_factory, monkeypatch):
    """Keep the developer's own Leaf state, whose locks setup takes, out of every test.
    HOME stays, so subprocesses share the host's uv cache."""
    monkeypatch.setenv("XDG_STATE_HOME", str(tmp_path_factory.mktemp("state")))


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
