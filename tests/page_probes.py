"""What a test reads of a page in a browser beyond `leaf_dev.render_probes`: the record
it keeps of each problem (`Finding`), the work a page holds back until the reader nears
it, and the errors its windows raise."""

from dataclasses import dataclass, field
from urllib.parse import urljoin

from leaf_dev import render_probes
from leaf_dev.render_probes import (
    PROBE_ROOT,
    SERVED_TIMEOUT_MS,
    PageNotReady,
    exception_finding,
    install_driver,
    rendered,
    wait_until_ready,
)

# The desktop window the suite reads pages in, sized as a laptop's, as `page check
# --render` does where it knows no window of the user's (`RENDER_VIEWPORT` in
# server/render/probes.ts).
RENDER_VIEWPORT = {"width": 1280, "height": 720}


@dataclass(frozen=True, slots=True)
class Finding:
    """A problem as the browser, a watch or a check stated it. `text` is the words Leaf
    gave it, which a problem a test's own browser heard has none of."""

    code: str
    at: str = ""
    values: dict = field(default_factory=dict, hash=False)
    severity: str = "advice"
    text: str = ""
    widths: tuple[int, int] | None = None
    samples: tuple[str, ...] = ()
    unread: bool = False

    @property
    def refuses(self) -> bool:
        return self.severity == "error"

    def __str__(self) -> str:
        where = f"{self.code} {self.at}".rstrip()
        if self.text:
            return self.text
        if (said := self.values.get("text")) is None:
            return f"{where}: {self.values}"
        url = self.values.get("url")
        return f"{said} — {url}" if url else said

    @classmethod
    def read(cls, record: dict) -> "Finding":
        """The finding a watch in the page handed over as `{code, at, ...values}`."""
        values = dict(record)
        return cls(values.pop("code"), values.pop("at", ""), values)

    @classmethod
    def loads(cls, found: dict) -> "Finding":
        """The finding a `leaf` command or `tests/render-check.ts` printed."""
        return cls(
            found["code"],
            found.get("at", ""),
            found.get("values", {}),
            found["severity"],
            found.get("text", ""),
            tuple(found["widths"]) if found.get("widths") else None,
            tuple(found.get("samples", ())),
            found.get("unread", False),
        )


def placed(steps: list[str] | None) -> str:
    """The words for where a watch found a node: its steps innermost first
    (`write_watch.js`, `place`), or that the node has gone."""
    return "a node since removed" if steps is None else " in ".join(steps)


def console_finding(message, *, warnings: bool = True) -> Finding | None:
    """The problem a console message reports, or None for one the render check passes
    over too (`render_probes.console_finding`)."""
    if render_probes.console_finding(message, warnings=warnings) is None:
        return None
    return Finding(
        f"console-{message.type}",
        values={"text": message.text, "url": message.location["url"]},
    )


def window_finding(error: dict) -> Finding:
    """An error a window raised with no exception behind it (`install_window_errors`)."""
    code = "resize-loop" if error["resizeLoop"] else "page-exception"
    return Finding(code, values={"text": error["text"]})


def collect_page_exceptions(page, errors: list[Finding]) -> None:
    """Collect native exceptions from every document."""
    page.on(
        "pageerror",
        lambda error: errors.append(
            Finding("page-exception", values={"text": exception_finding(error)})
        ),
    )


def served(page, url: str, path: str):
    """What this page's own server answers at `path`, read through `page.request`."""
    return page.request.get(urljoin(url, path), timeout=SERVED_TIMEOUT_MS)


def evaluate_probe(page, name: str, *args):
    """Invoke one named export from the browser probe module."""
    render_probes._load_probes(page)
    return page.evaluate(render_probes._PROBE, {"name": name, "args": list(args)})


# Every box holding `frame` in its document, across shadow roots as `renderedParent`
# walks them (lib/shadow-tree.js), with its scroll offsets; `_PUT_BACK` scrolls each back.
# Written out here since it runs in each sample's own document, which no probe reaches.
_HOLDERS = """frame => {
  const held = [];
  for (let node = frame; node;
       node = node.assignedSlot ?? node.parentElement ?? node.getRootNode().host)
    held.push([node, node.scrollLeft, node.scrollTop]);
  return held;
}"""
_PUT_BACK = """held => {
  for (const [node, left, top] of held) node.scrollTo({left, top, behavior: 'instant'});
}"""
_SHOWS = "frame => frame.checkVisibility({visibilityProperty: true})"
_UNSEEN = "frame => frame.hasAttribute('data-lf-unseen')"
_SEEN = "frame => !frame.hasAttribute('data-lf-unseen')"
# True once a document's next rendering has run and delivered its observers'
# readings, a host's reading of whether its frame shows among them. A document out of
# sight renders nothing but still runs its timers, so after 5 s, two orders of
# magnitude above one rendering, it answers false.
_RENDERED = """() => new Promise((settle) => {
  setTimeout(() => settle(false), 5000);
  requestAnimationFrame(() => requestAnimationFrame(() => setTimeout(() => settle(true))));
})"""
# How long a check waits for the page of a sample no scroll can show while that page
# makes no progress. A page that waits on a rendering the browser never gives its
# frame, as a chart sized by its first layout does (browser/browser-support.md, "A
# sample's page out of view in Chromium"), never arrives. A page that waits on none
# arrives well within this, and keeps making progress on a starved machine. The bound
# matches the one a block sample's host keeps for its height out of view (`SIZING_MS`,
# host/sample.ts).
UNSHOWN_STALL_MS = 20_000


def leaf_frame(frame) -> bool:
    """Whether Leaf's runtime has started in `frame`'s document, as its entry script
    says by handing out its readiness reading (`STANDING`)."""
    return frame.evaluate(
        "() => Boolean(document.querySelector('script[data-lf-entry]')?.lfReadiness)"
    )


def start_near_work(page, state: dict | None = None, **ready) -> None:
    """Start the work the page holds back until the reader nears its node, such as
    each live sample's page, and wait until the page has taken it in, as
    `wait_until_ready` waits with `state` and `ready`. A check reads every document the
    page can show, not only those near the window it opened at.

    A sample's page may get no rendering while its frame is off screen, so its host
    stops counting what that page draws there, at once or after a deadline (host/sample.js),
    and marks the frame `data-lf-unseen`. The page holding a marked frame counts none
    of the work that frame's page does after loading, its own samples included, so
    each frame, at any depth, waits for the page holding it, and each `data-lf-unseen`
    frame is then scrolled into view and its holder waited for, and every box the
    scroll moved goes back. One no scroll can show, in a closed disclosure, a shut tab
    or a box clipped to nothing, stays as the page has it, and the check waits for
    that frame's own page instead (`_await_unshown`). That page still upgrades, and its
    sample redraws as it does, so a reading taken before it arrives would read a page
    still changing."""
    from playwright.sync_api import Error as PlaywrightError

    evaluate_probe(page, "startNearWork")
    wait_until_ready(page, state, **ready)
    frames = getattr(page, "page", page).frames
    tried = {frames[0]}
    while untried := [frame for frame in frames if frame not in tried]:
        for frame in untried:
            tried.add(frame)
            try:
                # The page holding the frame counts its loading and the near work it
                # starts. A holder still marked after its own turn waited for it is
                # one whose page waits on a rendering it never gets, and would never
                # settle.
                holder = frame.parent_frame
                if (
                    holder.parent_frame is not None
                    and holder.frame_element().evaluate(_SEEN)
                    and leaf_frame(holder)
                ):
                    wait_until_ready(holder, timeout_ms=ready.get("timeout_ms"))
                if frame.frame_element().evaluate(_UNSEEN):
                    _show(frame, page, state, ready)
                    _await_unshown(frame)
            except PlaywrightError:
                # A sample retired or reloaded meanwhile has no frame to show.
                if not frame.is_detached():
                    raise
        frames = getattr(page, "page", page).frames
    if len(tried) > 1:
        rendered(page)
        wait_until_ready(page, state, **ready)


def holding_frames(frame) -> list:
    """The `<iframe>` elements that hold `frame`'s document, innermost first. Chromium
    renders no frame out of view, and Playwright's wait for a stable box waits on a
    rendering of the box's document, so a box in a frame is scrolled into view through
    these, outermost first."""
    elements = []
    while frame.parent_frame is not None:
        elements.append(frame.frame_element())
        frame = frame.parent_frame
    return elements


def _show(frame, page, state, ready) -> None:
    """Scroll `frame` into view, outermost frame first, wait until its holder has
    taken in what it draws, and scroll every box it moved back."""
    from playwright.sync_api import TimeoutError as PlaywrightTimeout

    elements = holding_frames(frame)
    if not all(element.evaluate(_SHOWS) for element in elements):
        return
    held = [element.evaluate_handle(_HOLDERS) for element in elements]
    holder = elements[0].owner_frame()
    try:
        # Outermost first (`holding_frames`), and each only once the document holding
        # it renders, since a frame an ancestor clips stays out of sight however it
        # scrolls.
        for element in reversed(elements):
            owner = element.owner_frame()
            if owner.parent_frame is not None and not owner.evaluate(_RENDERED):
                break
            element.scroll_into_view_if_needed()
        else:
            # The frame keeps its mark where no scroll shows it, and stays as the
            # page has it.
            holder.evaluate(_RENDERED)
            if elements[0].evaluate(_SEEN):
                if holder.parent_frame is None:
                    wait_until_ready(page, state, **ready)
                else:
                    wait_until_ready(holder, timeout_ms=ready.get("timeout_ms"))
    except PlaywrightTimeout:
        pass  # A box that never stops moving can't be scrolled into view.
    for boxes in held:
        boxes.evaluate(_PUT_BACK)


def _await_unshown(frame) -> None:
    """Wait until the page holding `frame`, a sample's frame that no scroll showed,
    has heard that frame's page arrive, or until that page has gone `UNSHOWN_STALL_MS`
    without progress, as one waiting on a rendering it never gets does. The page
    holding the frame stopped counting the frame's page (host/sample.js), so nothing
    else waits for it."""
    element = frame.frame_element()
    if element.evaluate(_SEEN):
        return
    try:
        wait_until_ready(frame, timeout_ms=UNSHOWN_STALL_MS)
    except PageNotReady:
        return
    # The mark goes once the page holding the frame hears the frame's page arrive, a
    # message after that page's own readiness.
    render_probes._wait_for_driver(
        element.owner_frame(), _SEEN, element, "the sample's host never heard it arrive"
    )


def install_window_errors(page, heard) -> None:
    """Hand `heard` each error the page's windows raise with no exception behind it,
    as `{"text": ..., "resizeLoop": ...}`, from navigation on.

    Chrome writes those to no console: a ResizeObserver loop notice is one, which the
    render check leaves out and the suite judges over a second load, so `init.js` says
    which a report is where it reads the event. One channel per page,
    shared by every reader installed on it, since a binding is registered once."""
    install_driver(page)
    page = getattr(page, "page", page)
    listeners = getattr(page, "_leaf_window_error_listeners", None)
    if listeners is None:
        listeners = page._leaf_window_error_listeners = []
        page.expose_binding(
            "__leafWindowError",
            lambda _source, error: [listener(error) for listener in listeners],
        )
        page.add_init_script(path=PROBE_ROOT / "init.js")
    listeners.append(heard)
