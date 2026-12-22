"""Disposable snapshot of the reader's browser, for the authoring agent.

Each report replaces the page's `reader.json` atomically (`READER`): when a human
browser tab last opened, focused, resized, or changed the scheme of the page
(`viewed`, in POSIX seconds), its layout viewport, its color scheme, and its user
agent. `page check --render` reads the snapshot to match the reader's window, engine
and scheme (`render_check.command`), and `page state` reads `viewed`.

Browsers driven by a script (`navigator.webdriver`) send nothing
(`runtime/transport/person-reading.js`), so an agent's headless browser never overwrites
the reader's window, engine or scheme. These observations are neither events nor
questions or tasks and cannot affect semantic state or document activation.
"""

import time
from pathlib import Path

from leaf.base.schema import READER_FILE
from leaf.base.state import Record, described, object_schema
from leaf.source.registry.schema import schema_error

_POSITIVE = {"type": "number", "exclusiveMinimum": 0}
_VIEWPORT = {
    **object_schema({"width": _POSITIVE, "height": _POSITIVE}),
    "additionalProperties": False,
}
_SCHEME = {"enum": ["light", "dark"]}
_READER_FIELDS = {
    "viewport": described("The layout viewport, in CSS pixels.", _VIEWPORT),
    "color_scheme": described("The scheme the document is drawn in.", _SCHEME),
    "user_agent": described(
        "The browser's `navigator.userAgent`, which picks the engine "
        "`page check --render` draws with (`render_check.command.user_engine`).",
        {"type": "string"},
    ),
}
_PAYLOAD = {**object_schema(_READER_FIELDS), "additionalProperties": False}

READER = Record(
    "reader",
    described(
        "The last human browser that showed a page, in the page directory's "
        "`reader.json`.",
        object_schema(
            {
                **_READER_FIELDS,
                "viewed": described(
                    "When a human browser tab last opened, focused, resized, or "
                    "changed the scheme of the page, in POSIX seconds (`viewed_at`).",
                    {"type": "number"},
                ),
            }
        ),
    ),
    since=1,
)


def _now() -> float:
    return time.time()


def read_reader(page_dir: Path) -> dict | None:
    """The last human browser that showed the page, or None if none has."""
    return READER.read(page_dir / READER_FILE)


def viewed_at(page_dir: Path) -> float | None:
    """When a human browser tab last opened, focused, resized, or changed the
    scheme of the page, or None if none has."""
    reader = read_reader(page_dir)
    return None if reader is None else reader["viewed"]


def observe_reader(page_dir: Path, payload: dict) -> None:
    """Validate and atomically replace the page's reader snapshot.

    The HTTP boundary owns authentication, body size and read-only previews.
    """
    error = schema_error(_PAYLOAD, payload)
    if error:
        raise ValueError(f"invalid reader snapshot: {error}")
    READER.write(page_dir / READER_FILE, {**payload, "viewed": _now()})
