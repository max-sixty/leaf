"""What the page's visuals draw, for `leaf page state <page> <visual-id>` to list where
no render check has read the page as it stands, as right after a save.

It serves the revision, opens it in the host's browser and reads what each visual draws
there, as the render check does (`drawnVisuals` in `render-probes/widgets.js`), and
keeps the reading (`render_reading.write_visuals`) for later reads and for `leaf thread
create --part` and `reply --part`, which check a part against it. The browser runs
outside the page's lease, as a message's check does (`messages.message_check`), since it
takes a second or more and the user's updates wait on that lease."""

from pathlib import Path

from leaf.pages.page_snapshot import PageSnapshot, capture_page_snapshot
from leaf.pages.render_check.command import (
    NoBrowser,
    desktop_viewport,
    run_in_browser,
    user_engine,
)
from leaf.pages.render_check.preview import preview_server
from leaf.pages.render_check.scheme import served
from leaf.records.render_reading import write_visuals
from leaf.source.registry.contract import element_declarations
from leaf.source.render_probes import (
    PageNotReady,
    asked_again,
    evaluate_probe,
    open_render_page,
    rendered,
    start_near_work,
    wait_until_ready,
)
from leaf.source.revision_artifact import read_revision


def drawn_visuals(page_dir: Path, revision: int) -> dict[str, dict] | None:
    """What each visual draws in `revision`, by the visual's id, as the render check
    reads it, or None where no browser could read the page. Keeps a successful reading
    (`render_reading.write_visuals`)."""
    snapshot = capture_page_snapshot(
        page_dir, read_revision(page_dir, revision).document, revision, url="/"
    )
    found = _drawn_snapshot(page_dir, snapshot, _visuals)
    if found is not None:
        write_visuals(
            page_dir,
            snapshot.candidate.digest,
            snapshot.context.stored_data()["version"],
            found,
        )
    return found


def _visuals(page, url: str) -> dict[str, dict]:
    registry = served(page, url, "/registry.json").json()
    return evaluate_probe(page, "drawnVisuals", element_declarations(registry))


def _drawn_snapshot(page_dir: Path, snapshot: PageSnapshot, read):
    """What `read`, given the open page and its URL, finds on `snapshot` as drawn, or
    None where no browser could read the page. The page is drawn in the reader's
    window and engine where a browser has shown it to them
    (`command.desktop_viewport`, `command.user_engine`), with the work it holds back
    until the reader nears it started."""
    viewport = desktop_viewport(page_dir).viewport
    with preview_server(page_dir, snapshot) as url:
        try:
            found, _ = run_in_browser(
                lambda browser: _read(browser, url, viewport, read),
                user_engine(page_dir),
            )
        except NoBrowser:
            return None
    return found


def _read(browser, url: str, viewport: dict, read):
    from playwright.sync_api import Error as PlaywrightError

    page = open_render_page(browser, viewport=viewport, reduced_motion="reduce")
    try:
        page.goto(asked_again(url))
        state = served(page, url, "/api/state").json()
        wait_until_ready(page, state, fixed_server=True)
        start_near_work(page, state, fixed_server=True)
        rendered(page)
        return read(page, url)
    except (PageNotReady, PlaywrightError):
        return None
    finally:
        page.close()
