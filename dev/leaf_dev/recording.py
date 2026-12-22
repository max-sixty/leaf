"""Capture a Playwright journey with its native trace and screencast.

`recording(page, directory)` works with any Playwright page, independently of Leaf.
It owns tracing and screencasting on that context. Start it before the part under
review: before navigation for startup, or after readiness for an interaction.
The trace is native evidence for Playwright's viewer and for a Leaf page's `lf-trace`
widget, from the `playwright` package. Video retains actual frame timing, without
inserted waits, and holds the final frame for at least one second. Artifacts
are finalized even when a journey raises, so failures remain inspectable.
"""

from contextlib import contextmanager
from pathlib import Path

from playwright.sync_api import Error as PlaywrightError
from playwright.sync_api import Page


@contextmanager
def recording(page: Page, directory: Path):
    """Write trace.zip and video.webm.

    Start screencasting first so tracing shares the viewport-sized frame stream rather
    than imposing its smaller thumbnail dimensions. Close this before the page.
    If the journey closes its page, the live context still saves its trace, but
    Playwright cannot save the screencast's video.
    Accessibility snapshots supply saved-element targets.
    The directory's two generated filenames belong to this capture: retire
    previous outputs first so a repeat cannot mix evidence from different runs.
    """
    directory.mkdir(parents=True, exist_ok=True)
    for filename in ("trace.zip", "video.webm"):
        (directory / filename).unlink(missing_ok=True)
    page.screencast.start(path=directory / "video.webm", size=page.viewport_size)
    completed = False
    try:
        page.context.tracing.start(
            screenshots=True, snapshots=True, aria_snapshots=True, sources=True
        )
        try:
            yield
            completed = True
        finally:
            page.context.tracing.stop(path=directory / "trace.zip")
    finally:
        if not page.is_closed():
            page.screencast.stop()
        elif completed:
            raise PlaywrightError(
                "the journey closed its page; video could not be saved"
            )
