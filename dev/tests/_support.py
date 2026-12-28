"""Helpers several developer-tool tests import."""

import json
import secrets
import time
from collections.abc import Callable
from pathlib import Path

import pytest

from leaf_dev.page_io import EVENTS_FILE, now_iso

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


def append_event(page_dir: Path, event: dict) -> dict:
    """Append `event` to the log of a page no server holds, with an id and a time where
    it has none. Leaf admits none of it."""
    record = {"id": secrets.token_hex(4), "ts": now_iso(), **event}
    with (page_dir / EVENTS_FILE).open("a", encoding="utf-8") as log:
        log.write(json.dumps(record, ensure_ascii=False) + "\n")
    return record


def leaf_page(title: str, body: str, *, layout: str | None = "column") -> str:
    """A complete page whose `main` takes `layout`, or none."""
    main = f'<main class="layout-{layout}">' if layout else "<main>"
    return (
        f'<!doctype html>\n<html lang="en">\n<head><title>{title}</title></head>\n'
        f"<body>\n{main}{body}</main>\n</body>\n</html>\n"
    )
