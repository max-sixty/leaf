"""The picture of a drawing comment, as the user saw it.

A drawing's ink keeps local coordinates in its recorded frame: native visual coordinates
inside its semantic target, or HTML pixels. Intrinsic resizing carries ink with the
content. Once text reflows under it, the current page no longer shows what the
user's strokes crossed.
The record holds what reproduces the moment: the comment's immutable `revision`, and
the `viewport` and `scheme` of the window it was drawn in. `leaf page picture` serves
that revision with the log as it stood once the comment was appended, opens it in the
host's browser at that viewport and scheme, and lets the runtime paint the comment's
ink as it paints every posted drawing. The user's scroll positions are not recorded,
so it scrolls the ink to the middle of each pane holding its element, and of the
window. The PNG is cropped to the ink and `CONTEXT` pixels of the page around it,
inside the window, at one image pixel per CSS pixel, so its coordinates are the
drawing's own scale.

Two inputs are not the user's. `data/` sources are not versioned, so a widget drawn
from data shows the data as it stands now; and the host's fonts can differ from those
on the user's device, which moves words under the ink.

The file goes to the state home's `pictures/` directory for the page, named for the
comment, since a file in the page directory would count as activity on the page.
"""

from pathlib import Path

from leaf.base.event_reader import read_events
from leaf.base.leases import page_locked
from leaf.base.refusals import Refused
from leaf.pages.page_snapshot import capture_page_snapshot
from leaf.pages.render_check.command import NoBrowser, run_in_browser
from leaf.pages.render_check.preview import preview_server
from leaf.pages.render_check.scheme import served
from leaf.pages.render_check.screens import page_files
from leaf.source.render_probes import (
    PageNotReady,
    asked_again,
    open_render_page,
    rendered,
    wait_until_ready,
)
from leaf.source.revision_artifact import read_revision

# How much of the page around the ink the picture keeps, in CSS pixels on each side.
CONTEXT = 120

# A drawing's ink stands against its element, which may sit in panes that scroll on
# their own and open scrolled elsewhere. The ink is not inside them, since it is painted
# over the page, so each pane from the element outward is scrolled to put the ink's
# middle at its own, reading the ink at its fixed offset from the element; then the
# window does the same. The element is the one whose inline anchor name the ink's
# `position-anchor` names (`dom/css-anchors.js`).
CENTER = """(el) => {
  const middle = (box) => [box.left + box.width / 2, box.top + box.height / 2];
  const toMiddle = (scroller, [x, y], [left, top]) =>
    scroller.scrollBy({ left: x - left, top: y - top, behavior: "instant" });
  const name = el.style.positionAnchor;
  const holder = [...document.querySelectorAll("[style]")].find((node) =>
    node.style.anchorName.split(",").some((part) => part.trim() === name));
  const [x, y] = middle(el.getBoundingClientRect());
  const at = holder.getBoundingClientRect();
  const ink = () => {
    const now = holder.getBoundingClientRect();
    return [now.left + x - at.left, now.top + y - at.top];
  };
  for (let pane = holder.parentElement; pane; pane = pane.parentElement) {
    if (pane === document.body || pane === document.documentElement) break;
    const { overflowX, overflowY } = getComputedStyle(pane);
    if (/auto|scroll/.test(overflowX + overflowY))
      toMiddle(pane, ink(), middle(pane.getBoundingClientRect()));
  }
  const { clientWidth, clientHeight } = document.documentElement;
  toMiddle(window, ink(), [clientWidth / 2, clientHeight / 2]);
}"""

CLIP = """(el, context) => {
  const box = el.getBoundingClientRect();
  const { clientWidth, clientHeight } = document.documentElement;
  const x = Math.max(0, Math.floor(box.left - context));
  const y = Math.max(0, Math.floor(box.top - context));
  const right = Math.min(clientWidth, Math.ceil(box.right + context));
  const bottom = Math.min(clientHeight, Math.ceil(box.bottom + context));
  return right > x && bottom > y
    ? { x, y, width: right - x, height: bottom - y }
    : null;
}"""


def cmd_picture(page_dir: Path, message: str) -> dict:
    """Write the picture of drawing comment `message` and return its `file`."""
    comment = next(
        (event for event in read_events(page_dir) if event["id"] == message), None
    )
    # The picture takes the message's id for its name, so an id that is a path has none.
    if comment is None or Path(message).name != message:
        raise Refused(f"{page_dir} has no message {message}")
    if "drawing" not in comment:
        raise Refused(f"message {message} carries no drawing")
    out = page_files("pictures", page_dir) / f"{message}.png"
    out.parent.mkdir(parents=True, exist_ok=True)
    revision = comment["revision"]
    with page_locked(page_dir):
        snapshot = capture_page_snapshot(
            page_dir, read_revision(page_dir, revision).document, revision, url="/"
        ).through(comment["seq"])
    with preview_server(page_dir, snapshot) as url:
        try:
            refused, _ = run_in_browser(
                lambda browser: _picture(browser, url, comment, out)
            )
        except NoBrowser as error:
            raise Refused(f"no picture: {error}") from error
    if refused:
        raise Refused(f"message {message}: {refused}")
    return {"file": str(out)}


def _picture(browser, url: str, comment: dict, out: Path) -> str | None:
    """Draw `comment` at `url` into `out`, or say why its ink cannot be pictured."""
    from playwright.sync_api import Error as PlaywrightError

    drawing = comment["drawing"]
    width, height = drawing["viewport"]
    page = open_render_page(
        browser,
        viewport={"width": width, "height": height},
        color_scheme=drawing["scheme"],
        reduced_motion="reduce",
    )
    try:
        page.goto(asked_again(url))
        wait_until_ready(
            page, served(page, url, "/api/state").json(), fixed_server=True
        )
        rendered(page)
        ink = page.locator(f'.lf-drawing-posted[data-lf-thread="{comment["id"]}"]')
        if not ink.count():
            return _no_ink(page, comment)
        ink.evaluate(CENTER)
        rendered(page)
        clip = ink.evaluate(CLIP, CONTEXT)
        if clip is None:
            return "its ink lies outside the window it was drawn in"
        page.screenshot(path=out, clip=clip)
        return None
    except PageNotReady as error:
        return str(error)
    except PlaywrightError as error:
        # A wait that timed out names what never arrived.
        return str(error).strip()
    finally:
        page.close()


def _no_ink(page, comment: dict) -> str:
    """Why the runtime painted no ink for `comment`."""
    if page.evaluate("document.body.dataset.annotations") == "page":
        return "this page presents its own annotations, which draw no Leaf ink"
    element = comment["anchor"]["element"]
    window = "x".join(map(str, comment["drawing"]["viewport"]))
    return (
        f"its element #{element} does not resolve on r{comment['revision']} at {window}"
    )
