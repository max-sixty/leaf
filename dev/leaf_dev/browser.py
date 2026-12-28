"""The browser, and tabs on a served page, opened and settled the same way by every
browser check or command that reads or screenshots one.

A check on a page of millions of elements finds its controls as
browser/browser-support.md, "Walking every element of a page of millions in Chromium",
says."""

import re
import subprocess
from contextlib import contextmanager
from dataclasses import dataclass
from functools import cache
from pathlib import Path

from playwright.sync_api import (
    Browser,
    BrowserContext,
    FrameLocator,
    Locator,
    Page,
    expect,
    sync_playwright,
)
from playwright.sync_api import TimeoutError as PlaywrightTimeout

from leaf_dev.render_probes import (
    one_frame,
    open_render_context,
    open_render_page,
    wait_for_probe,
    wait_until_ready,
)


@dataclass(frozen=True)
class Window:
    """A window a tab opens in (`tab`): its size in CSS pixels, whether a finger
    drives it, with a coarse pointer and mobile emulation, and the words a prompt
    uses for it, which only a window a tool names (`WINDOWS`) has."""

    size: tuple[int, int]
    touch: bool = False
    description: str = ""


# The windows a tool opens a page in by name, as `eval run --viewport large` does. `tab`
# opens `macbook` unless told another. An eval author's request and a judge's
# instructions give a window's description, which states its size, so a change to either
# changes what those agents are asked.
WINDOWS = {
    "macbook": Window(
        (1440, 900), description="a 1440px by 900px MacBook content viewport"
    ),
    "desktop": Window(
        (1280, 800), description="a 1280px by 800px desktop content viewport"
    ),
    "large": Window(
        (1600, 1000), description="a large 1600px by 1000px desktop content viewport"
    ),
    "short": Window((900, 600), description="a short 900px by 600px desktop window"),
    "middle": Window(
        (900, 700), description="a 900px by 700px laptop window beside other work"
    ),
    "phone": Window(
        (390, 844), touch=True, description="a 390px by 844px phone window"
    ),
}


@contextmanager
def headless_shell(**options):
    """Playwright's pinned Chromium headless shell, the build the suite drives,
    launched with Playwright's launch `options` and closed however the block is left.

    Not the host's browser that `launch_browser` finds for a user's `page check`:
    leaf-dev runs on a developer's machine or CI, where `leaf-dev setup` installs the
    shell, so it needs no discovery, and a run reads the same build on every host.
    """
    with (
        sync_playwright() as playwright,
        playwright.chromium.launch(**options) as browser,
    ):
        yield browser


@cache
def shell_executable(*, installed: bool = True) -> str:
    """Ask the installed Playwright registry for its pinned headless shell, refusing a
    shell that isn't there unless `installed` is false.

    A subprocess works even while the caller already holds sync_playwright open.
    """
    from playwright._impl._driver import compute_driver_executable

    node, cli = compute_driver_executable()
    path = "executablePathOrDie('python')" if installed else "executablePath()"
    return subprocess.run(
        [
            node,
            "-e",
            (
                "console.log(require(process.argv[1]).registry.registry"
                f".findExecutable('chromium-headless-shell').{path})"
            ),
            str(Path(cli).parent / "lib/coreBundle.js"),
        ],
        check=True,
        stdout=subprocess.PIPE,
        text=True,
    ).stdout.strip()


def stand_for_person(opened: Page | BrowserContext) -> None:
    """Have a page, or each page of a context, stand in for the user's own browser from
    its next navigation, so that what it shows counts as read. Leaf counts nothing that
    a browser a script drives shows (`runtime/transport/person-reading.js`), which is
    how an agent looks over a page without marking the user's messages read."""
    opened.add_init_script(path=Path(__file__).with_name("person.js"))


@contextmanager
def tab(
    browser: Browser,
    window: Window = WINDOWS["macbook"],
    scheme="light",
    *,
    motion="reduce",
    scale=1,
    person=True,
):
    """A fresh blank tab in `window` and `scheme`, with reduced motion so a still
    never catches a transition midway (pass motion="no-preference" for a journey),
    drawing `scale` device pixels to a CSS pixel. It keeps where a mouse last moved over
    it (`POINTER`), for `settle`. It stands in for the user's browser
    (`stand_for_person`); pass person=False for a page a user may really have open. A
    caller listens on it before it `load`s."""
    width, height = window.size
    context = open_render_context(
        browser,
        viewport={"width": width, "height": height},
        device_scale_factor=scale,
        color_scheme=scheme,
        reduced_motion=motion,
        has_touch=window.touch,
        is_mobile=window.touch,
    )
    context.add_init_script(POINTER)
    if person:
        stand_for_person(context)
    try:
        yield open_render_page(context)
    finally:
        context.close()


# The style `screenshot` adds to the page and its open shadow roots for the shot.
HELD = """* { caret-animation: manual !important; }
@supports not (caret-animation: manual) {
  * { caret-color: transparent !important; }
}"""


def screenshot(page) -> bytes:
    """The PNG of `page`'s viewport, a tab brought to a state.

    It takes the whole window; a reader that wants a region of it reads the region out
    of this capture. In Chromium, a capture
    clipped to a region can leave some of the page unpainted in the tab's next capture,
    such as a margin card's lower half.

    A capture holds each animation the browser draws of its own accord in one state,
    so two captures of one state draw it alike whenever each is taken, however loaded
    the host:

    - A caret is drawn steadily where the engine can stop its blink, as Chromium can
      (`caret-animation: manual`), and hidden where it can't: Playwright's WebKit
      (build 2370) fades it in and out, and its Firefox (build 1555) draws none.
      Each is declared on every element, since Leaf's chrome starts from initial
      values rather than inheriting the page's (`all: initial`, runtime/chrome.css),
      and reaches the caret inside Leaf's text field, whose closed shadow root
      inherits both from its host (`runtime/annotations/composing/text-field.js`).
    - An overlay scrollbar, such as a Mac's, starts to fade half a second after its
      box scrolls. Playwright's Firefox and WebKit draw no overlay bar, `headless_shell`
      draws no bar at all, and a classic bar never fades.

    The page's own motion is the page's, and follows the tab's `motion`. A `tab`
    reduces it unless told otherwise, so Leaf's runtime and theme play none; probe
    shows what a user sees unless told to reduce it, so a probe shot can catch that
    motion at any point."""
    return page.screenshot(caret="initial", style=HELD)


def load(page: Page, address: str) -> None:
    """Open `address` and wait until the page has settled."""
    page.goto(address)
    settle(page)


def settle(page: Page) -> None:
    """Wait until the page is ready, its fonts have loaded, the runtime reports it
    settled, and its hover is on the element under the pointer (`catch_up_hover`).

    Readiness is read once the page has heard what could start more work: the input
    before this, and then the motion `pageSettled` waits out. A scroll that brings a
    live sample near starts it in the next rendering update, as the sample's observer
    reports, so each read waits for that update first (runtime/base/rendering.js)."""
    one_frame(page)
    wait_until_ready(page)
    page.evaluate("() => document.fonts.ready")
    wait_for_probe(page, "pageSettled")
    one_frame(page)
    wait_until_ready(page)
    if catch_up_hover(page):
        settle(page)


# Where a mouse was last over a `tab`'s document, in its viewport, and which of its
# buttons it held. A native drag sends no `pointerup`; it ends in `dragend` where it
# drops, with no button held. Its `pointercancel` can read (0, 0) in Chromium and the
# button still held in Firefox, and WebKit can send none.
POINTER = """for (const type of ["pointermove", "pointerdown", "pointerup", "dragend"])
  addEventListener(type, (event) => {
    if ((event.pointerType ?? "mouse") === "mouse")
      globalThis.__lfPointer = {
        x: event.clientX, y: event.clientY, buttons: event.buttons,
      };
  }, {capture: true, passive: true});"""

# Whether the document's hover ends at the element under a resting mouse, or no mouse
# rests here. Both are read in the document's own tree, where a shadow host stands for
# everything its shadow root draws. Read inside a shadow root they can disagree:
# Firefox can hover a radio button's host but not the slot under the pointer.
# A held button keeps the hover where the press began, and a mouse over a child frame
# moves where this document can't follow it. A subtree hidden under the pointer keeps
# its hover after the hover moves on, with every ancestor of its hovered element:
# Chromium can leave the floating panel's closed view hovered, from `.lf-chrome`
# down to `.lf-fp-stage`, through every later move. So the hover is read at the end
# of each hovered chain: it has caught up once the element under the pointer ends
# one, which a stale chain's hidden end never is. That element needn't have a box of
# its own, since text standing directly in a `display: contents` element, as in a
# widget's `authored` outlet, hit-tests as that element. Over the root itself, which
# every chain holds, the hover has caught up once no chain ends on a drawn element, as
# when only the comment box put away under the pointer still holds a stale chain.
HOVER_CAUGHT_UP = """() => {
  const at = globalThis.__lfPointer;
  if (!at || at.buttons) return true;
  const hovered = [...document.querySelectorAll(":hover")];
  const ends = hovered.filter(
    (node, i) => !hovered[i + 1] || !node.contains(hovered[i + 1]),
  );
  if (ends.some((node) => node instanceof HTMLIFrameElement && node.checkVisibility()))
    return true;
  const under = document.elementFromPoint(at.x, at.y);
  if (under === document.documentElement)
    return ends.every((node) => node === under || !node.checkVisibility());
  // A hovered label also hovers the control it labels, which is no hover still to move.
  return !under || ends.some((node) => under === node || under.control === node);
}"""


def catch_up_hover(page: Page) -> bool:
    """Wait until the hover is on the element under a resting pointer, and say whether
    it had to move there.

    Content that scrolls under a resting pointer keeps the old element hovered until
    the engine hit-tests again on a timer of its own, dispatching `pointerover` as the
    hover moves. In Playwright's Firefox (build 1555) and WebKit (build 2370) that
    can take around 100 ms, and in its Chromium about a frame, though on a loaded host
    sometimes longer than the rest of `settle`, so a capture taken first can draw the
    button a state's driver pressed still hovered. The page may answer
    `pointerover`, so `settle` settles again after a hover moved.

    Moving the pointer to where it already is would move the hover at once, but every
    engine dispatches `pointermove` for the move, which a page answers as it would a
    hand: the merge film closes the details its Inspect button opened. WebKit also
    dispatches `pointermove` itself, about 100 ms after the scroll, which this wait
    doesn't cover; a state whose driver presses and then scrolls can see a WebKit
    capture change with it."""
    if page.evaluate(HOVER_CAUGHT_UP):
        return False
    try:
        page.wait_for_function(HOVER_CAUGHT_UP)
    except PlaywrightTimeout:
        at = page.evaluate("() => globalThis.__lfPointer")
        raise AssertionError(
            f"the hover never reached the element under the pointer at {at}"
        ) from None
    return True


# The floating panel (runtime/panel/panel.js) is Leaf's one chrome: a row of the
# field and the icon, with a view opened above it, the Leaf menu among them. Its
# state stands on its host as attributes: `data-lf-open` names the open view (menu,
# versions, group, errors, threads, thread, work-list, leaves) and `data-lf-rest="mark"`
# the panel folded to the icon.
PANEL = ".lf-floating-panel"


def mouse_press(control: Locator) -> None:
    """A mouse's press on `control`: how a pointer route presses unless its caller passes
    another `press`, as a finger's `Locator.tap`."""
    control.click()


def unfold_row(page: Page | FrameLocator, press=mouse_press):
    """Stand the floating panel at its resting row with no view open above it. Closing
    a view (such as a thread left open by an earlier send) can fold the panel, so the
    view closes first, and `.` then stands the bare row."""
    host = page.locator(PANEL)
    if host.get_attribute("data-lf-open") is not None:
        press(page.locator(".lf-fp-close"))
        expect(host).not_to_have_attribute("data-lf-open", re.compile("."))
    if host.get_attribute("data-lf-rest") == "mark":
        page.locator("body").press(".")
        expect(host).to_have_attribute("data-lf-rest", "row")
