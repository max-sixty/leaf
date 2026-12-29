"""Helpers several developer-tool tests import."""

import time
from collections.abc import Callable

import pytest

# How long a wait gives another process to state its fact, in seconds. It separates a
# process that never does from a loaded machine that has not reached it yet.
STATED_TIMEOUT = 120


def wait_for(read: Callable, accepts: Callable, *, failure: str | Callable[[], str]):
    """Return the first reading `accepts` takes, or fail with `failure`, a message or a
    function that composes one at the deadline, and the last reading."""
    deadline = time.monotonic() + STATED_TIMEOUT
    while not accepts(reading := read()):
        if time.monotonic() >= deadline:
            said = failure() if callable(failure) else failure
            pytest.fail(f"{said}; last reading was {reading!r}")
        time.sleep(0.05)
    return reading
