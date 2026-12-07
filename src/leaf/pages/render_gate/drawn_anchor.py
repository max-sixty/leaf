"""What the drawn page says of a visual's parts where the page's files can't say it.

`leaf thread create --part`, `leaf thread reply --part`, and targeted
`leaf page state <page> <visual-id>` check what each visual drew in the page's render
reading or visual cache (`render_reading`). No render check may have read the version
the page shows, as right after a save. Then the command serves the version, opens it in
the host's browser and reads what each visual draws there, as the render check does
(`drawnVisuals` in `render-checks/widgets.js`), caching the reading
(`render_reading.write_visuals`) so later reads and `--part` checks reuse it without
launching a browser again. The browser runs outside the page's lease, as a message's
check does (`messages.message_check`), since it takes a second or more and the user's
gestures wait on that lease. Where no browser reads the page, the part goes unchecked,
and the command says so."""

from pathlib import Path

from leaf.pages.page_snapshot import PageSnapshot, capture_page_snapshot
from leaf.pages.render_gate.command import (
    NoBrowser,
    desktop_viewport,
    run_in_browser,
    user_engine,
)
from leaf.pages.render_gate.preview import preview_server
from leaf.pages.render_gate.scheme import served
from leaf.records.render_reading import write_visuals
from leaf.source.anchor_capture import Drawing
from leaf.source.registry.contract import element_declarations
from leaf.source.render_checks import (
    PageNotReady,
    asked_again,
    evaluate_probe,
    open_render_page,
    rendered,
    start_near_work,
    wait_until_ready,
)
from leaf.source.revision_artifact import RevisionArtifact, read_revision
from leaf.source.structure import SourceDocument

# How a message names the drawing `drawn_visuals` makes (`anchor_capture.Drawing`).
DRAWN_NOW = "when Leaf drew the page just now"


def drawn_visuals(
    page_dir: Path,
    revision: int,
    *,
    document: SourceDocument | None = None,
    artifact: RevisionArtifact | None = None,
) -> Drawing:
    """What each visual draws in `revision`, by the visual's id, as the render check
    reads it, or none where no browser could read the page. `document` and `artifact`
    supply an unpublished candidate revision when `revision` is not on disk yet.
    Caches a successful reading (`render_reading.write_visuals`)."""
    snapshot = capture_page_snapshot(
        page_dir,
        document
        if document is not None
        else read_revision(page_dir, revision).document,
        revision,
        artifact=artifact,
        url="/",
    )
    found = _drawn_snapshot(page_dir, snapshot, _visuals)
    if found is not None:
        write_visuals(
            page_dir,
            snapshot.candidate.digest,
            snapshot.context.stored_data()["version"],
            found,
        )
    return Drawing(found, DRAWN_NOW)


def _visuals(page, url: str) -> dict[str, dict]:
    registry = served(page, url, "/registry.json").json()
    return evaluate_probe(page, "drawnVisuals", element_declarations(registry))


def _drawn_snapshot(page_dir: Path, snapshot: PageSnapshot, read):
    """What `read`, given the open page and its URL, finds on `snapshot` as drawn, or
    None where no browser could read the page. The page is drawn as the render check
    draws it, in the reader's window and engine where a browser has shown it to them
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
