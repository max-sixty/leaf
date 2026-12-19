"""User and agent input drivers (`INPUTS`) and per-pass page session helpers for
`leaf-dev bench`.
"""

import itertools
import json
import os
import subprocess
import time
import uuid
from collections.abc import Callable, Iterator
from dataclasses import dataclass, field
from functools import partial
from pathlib import Path
from typing import NamedTuple
from urllib.parse import urlsplit

import click
from playwright.sync_api import Error as PlaywrightError
from playwright.sync_api import Page

from leaf.source.data import PUBLICATION, source_file
from leaf.source.render_probes import OUTSTANDING, rendered, wait_until_ready
from leaf_dev.arms import environment, run_leaf
from leaf_dev.browser import (
    PANEL_THREAD,
    go_to_threads,
    open_menu,
    panel_view,
)
from leaf_dev.commands._bench.pages import WORD, document_text
from leaf_dev.in_page import layout_passes, raised_errors
from leaf_dev.serving import ServedPage

# How long any one wait may take: a superlinear path can hold the main thread for
# seconds per input on a large page, which is what this measures rather than a
# failure.
DEADLINE_MS = 300_000
# How long the page's ledger must stay quiet before a paint window closes.
SETTLE_MS = 250
# A notch of a mouse wheel, which Chromium and Firefox here both scroll 100 px.
NOTCH = 100
# How far the pointer moves at each step of a hover, about a line of the page's text.
LINE = 24
# A wheel, a hover or Tab takes RUN steps one way and then as many back, so it stays
# among the same few rows or stops at every size, the smallest page's included.
RUN = 4
WAYS = (1,) * RUN + (-1,) * RUN

THREAD_TEXT = "Bench thread.\n\n" + "\n\n".join(
    f"Earlier conversation paragraph {line + 1}." for line in range(20)
)
# What the inputs on `side_documents`' pages need: its tab list and first document,
# bound to a source, by the ids the page gives them, which the inputs find the other
# tabs and documents by.
DOCUMENTS = "#docs #d0[source]"
BENCH_GLOSS = "#bench-gloss"
# A suggestion's Accept in the margin. Deciding takes it away, so the first on the page
# is the first suggestion still undecided.
ACCEPT = "[data-lf-margin-entry-key=accept]"
BENCH_DIAL = "#bench-dial"
FILM_PLAY = "lf-sort-film .sort-play, lf-merge-film .film-play"
# A row of the margin, which a page whose Page Map lists anything holds.
MARGIN_ROW = "[data-lf-margin-for]"
# The margin entry of section 1, where `crowd` puts every thread and `passages` one.
ENTRY = '[data-lf-margin-for="s1"] > .lf-margin-marker'

# Leave nothing focused, put the scroller under the window's centre halfway down, less
# half of `band`: the page, then any scroller inside it there, as a text document's
# listing is; and return the centre. The generated pages' article fills the window,
# so the centre is over the page's content.
HALFWAY = """(band) => {
  document.activeElement?.blur();
  const [x, y] = [innerWidth / 2, innerHeight / 2];
  const page = document.scrollingElement;
  const halfway = (scroller) => {
    scroller.scrollTop = (scroller.scrollHeight - scroller.clientHeight - band) / 2;
  };
  halfway(page);
  let under = document.elementFromPoint(x, y);
  while (under && under !== page && !(under.scrollHeight > under.clientHeight &&
      /auto|scroll/.test(getComputedStyle(under).overflowY)))
    under = under.parentElement;
  if (under && under !== page) halfway(under);
  return [x, y];
}"""
# The passage a comment selects, brought into view: the `nth` paragraph drawn after the
# page's title, past any a comment's editor holds, or the title where none is.
PASSAGE = """(nth) => {
  const title = document.querySelector("h1");
  const passage = [...document.querySelectorAll("p")].filter(
    (p) =>
      title.compareDocumentPosition(p) & Node.DOCUMENT_POSITION_FOLLOWING &&
      !p.closest("[contenteditable]") &&
      p.checkVisibility(),
  )[nth] ?? title;
  passage.scrollIntoView({ block: "nearest" });
  const box = passage.getBoundingClientRect();
  return [box.x, box.y];
}"""
# The centre of the control of the tab whose panel is `panel`, brought into view.
TAB_CONTROL = """(panel) => {
  const control = document.querySelector(`[role=tab][aria-controls="${panel}"]`);
  control.scrollIntoView({ block: "nearest" });
  const box = control.getBoundingClientRect();
  return [box.x + box.width / 2, box.y + box.height / 2];
}"""
# The centre of the element `selector` names, or null where none shows yet.
CENTRE = """(selector) => {
  const node = document.querySelector(selector);
  if (!node?.checkVisibility()) return null;
  const box = node.getBoundingClientRect();
  return [box.x + box.width / 2, box.y + box.height / 2];
}"""
# The centres of the page's first two tab controls, the first brought into view.
TAB_CENTRES = """() => {
  const controls = [...document.querySelectorAll("[role=tab]")].slice(0, 2);
  controls[0].scrollIntoView({ block: "nearest" });
  return controls.map((control) => {
    const box = control.getBoundingClientRect();
    return [box.x + box.width / 2, box.y + box.height / 2];
  });
}"""
# The Leaf icon, the menu's tab at the On view's foot, which the Leaf icon may have
# opened on another, its Annotations, and Capture area's row there.
MENU_ROWS = (
    ".lf-fp-leaf",
    ".lf-fp-controls .lf-fp-filters > button:first-child",
    '.lf-fp-item[data-lf-row="group:annotate"]',
    '.lf-fp-item[data-lf-row="command:capture.area.open"]',
)
# The number of the document `side_documents` shows, in the tab open now.
SHOWN_DOCUMENT = """() => Number(document
  .querySelector('#docs [role=tab][aria-selected="true"]')
  .getAttribute("aria-controls").slice(1))"""
# Whether document `d`'s first line shows in its syntax colour.
COLOURED = """(d) => {
  const row = document.querySelector(`#d${d} .lf-text-document-run > div`);
  if (!row?.checkVisibility()) return false;
  for (const [name, highlight] of CSS.highlights)
    if (name.startsWith("lf-token-"))
      for (const range of highlight) if (range.startContainer === row.firstChild) return true;
  return false;
}"""
# How tall the run of a text document's lines at a point stands.
RUN_HEIGHT = """([x, y]) => document.elementFromPoint(x, y)
  .closest(".lf-text-document-run").getBoundingClientRect().height"""
# Once Go-to's map has drawn, the first letter of a two-letter code a chip shows, or
# "" where every code is one letter; null before the map draws.
PREFIX = """() => {
  const codes = [...document.querySelectorAll('.lf-go-to-hint')]
    .filter((chip) => chip.checkVisibility({ visibilityProperty: true }))
    .map((chip) => chip.dataset.lfHintCode ?? '');
  return codes.length ? { prefix: codes.find((code) => code.length > 1)?.[0] ?? '' } : null;
}"""
# The first card not in its board's first column, and the column left of it.
MOVABLE = """() => {
  for (const card of document.querySelectorAll("lf-card")) {
    const left = card.parentElement.previousElementSibling;
    if (left?.matches("lf-column")) return [card.id, left.id];
  }
  return null;
}"""
# The page is still ready, read as `wait_until_ready` reads it, and every trip its
# ledger counts has ended (`__leafBench.quiet`).
TRIPS_ENDED = (
    f"() => ({OUTSTANDING})({{held: null, through: null}}) === 'ready'"
    " && window.__leafBench.quiet()"
)


@dataclass
class BenchPage:
    """A page one arm serves for one pass, and what its inputs make on it as the pass
    goes: the agent's thread and the page's task, and the serial numbers that keep
    each input's words unique.

    The agent's commands run as one Claude Code session that lives as this process
    (`CLAUDE_PID`) and holds the page (`claim`), as an agent at work on a page does: a
    page no session holds reads its agent away, whatever status it was given."""

    served: ServedPage
    thread: str = ""
    task: str = ""
    serials: Iterator[int] = field(default_factory=lambda: itertools.count(1))
    session: dict[str, str] = field(
        default_factory=lambda: {
            "CLAUDE_CODE_SESSION_ID": f"leaf-bench-{uuid.uuid4()}",
            "CLAUDE_PID": str(os.getpid()),
        }
    )

    @property
    def directory(self) -> str:
        return str(self.served.directory)

    def serial(self) -> str:
        return f"{next(self.serials):03d}"

    def agent_environment(self) -> dict[str, str]:
        return environment(XDG_STATE_HOME=str(self.served.state), **self.session)

    def claim(self) -> None:
        """Take the page for the agent's session."""
        self.leaf("page", "claim", self.directory)

    def leaf(self, *args: str) -> str:
        """The arm's `leaf` with `args` as the agent's session, refusing a failed
        command; its output."""
        return run_leaf(
            self.served.arm, None, *args, env=self.agent_environment(), check=True
        ).stdout

    def delivery(self) -> dict:
        """What `leaf wait` hands the agent, unacknowledged. A delivery too long for
        one output comes in parts, whose texts join into the whole, read part by part
        as its `next` commands say; a page seeded with many events delivers them all
        with its first question."""
        part = json.loads(self.leaf("wait", self.directory))
        if "part" not in part:
            return part
        texts = [part["text"]]
        while part["next"]:
            number = str(part["part"] + 1)
            part = json.loads(
                self.leaf("delivery", "read", part["id"], "--part", number)
            )
            texts.append(part["text"])
        return json.loads("".join(texts))

    def written(self, *args: str, file: Path | None = None) -> float:
        """Run the arm's `leaf` with `args` and return when it first changed `file`,
        by default the page's log, in epoch milliseconds: the write itself, whatever
        the command spent starting up before it."""
        file = file or self.served.directory / "events.jsonl"
        command = [str(self.served.arm / "bin" / "leaf"), *args]
        before = file.stat().st_mtime_ns
        process = subprocess.Popen(
            command,
            env=self.agent_environment(),
            stdout=subprocess.PIPE,
            stderr=subprocess.STDOUT,
            text=True,
        )
        while True:
            exited = process.poll() is not None
            written = file.stat().st_mtime_ns
            if written != before or exited:
                break
            time.sleep(0.0005)
        output, _ = process.communicate()
        if process.returncode or written == before:
            raise click.ClickException(
                f"leaf {' '.join(args)} exited {process.returncode}, "
                f"{'unchanged' if written == before else 'changed'} {file.name}:\n"
                f"{output}"
            )
        return written / 1e6


@dataclass
class Tab:
    """A tab open on a bench page for one pass, the index of the input's sample in it,
    and what the input's preparation chose for the sample: its words and its target."""

    page: Page
    bench: BenchPage
    sample: int = 0
    words: str = ""
    target: dict = field(default_factory=dict)

    def quiet(self, ms: float) -> None:
        self.page.wait_for_timeout(ms)


# What an input's preparation returns: the goals a paint pass waits for, each a
# painted fact (`leaf_dev.painted`) and its argument by the reading it times.
Goals = dict[str, tuple[str, object]]


class Input(NamedTuple):
    """An input a user or agent makes on a page.

    `ready` brings the page to where the input starts, outside every window read, and
    returns the goals that mark its result painted; `act` makes the input and returns
    when it started, in epoch milliseconds, where that is an agent's write, or None
    for a gesture, whose own input event the time counts from. The CPU pass reads the
    mean of `count`, with `ready` before each where `each`, each in its own window,
    and otherwise once before a window over them all and a quiet after them; it waits
    for the input's painted goals where it has them, for the POST's answer where they
    include the server's reading of its event (`delivered`), and then `after` ms. The
    paint pass times it `count` times, each after `ready`, where it `paints`, and a
    page reads the input only where it holds `needs`. `leave` follows each `ready` once
    the windows after it end, to take back a mode `ready` entered, so the inputs after
    it meet the page as they would without it. An `agent` input is an agent's write,
    which reaches the page only in the server's reading. A `whole` input's result is
    made of the whole page, as a revision's new document or a search's count of its
    matches is, so what it costs may grow with the page (`held`).

    An `act` that makes several clicks or key presses, such as a triple click or `g`
    and then a key, waits for the page to render each (`rendered`) before making the
    next, as a user's own pace between them lets it. The page draws a press's result
    in the rendering updates after the press, and skips that drawing where the next
    press arrives first, so presses sent back to back would count that drawing in some
    samples and not in others, by where the browser's frames fell."""

    act: Callable[[Tab], float | None]
    count: int = 1
    ready: Callable[[Tab], Goals] = lambda _: {}
    leave: Callable[[Tab], None] = lambda _: None
    each: bool = True
    paints: bool = False
    after: float = 0
    needs: str = ""
    agent: bool = False
    whole: bool = False


def until(page: Page, script: str, what: str, arg=None):
    """Poll a page reading until it is truthy, across a reload that may interrupt it."""
    deadline = time.monotonic() + DEADLINE_MS / 1000
    failure = None
    while True:
        try:
            if value := page.evaluate(script, arg):
                return value
        except PlaywrightError as error:
            failure = error  # Usually the document was replaced mid-read.
        if time.monotonic() > deadline:
            last = f" (last read failed: {failure.message})" if failure else ""
            raise click.ClickException(f"{page.url}: {what} within the deadline{last}")
        time.sleep(0.02)


def ended(page: Page) -> None:
    """Wait until the page is ready, as every reader outside it waits
    (`wait_until_ready`), then until every trip its ledger counts has ended and they
    have stayed ended for SETTLE_MS."""
    wait_until_ready(page)
    deadline = time.monotonic() + DEADLINE_MS / 1000
    while time.monotonic() < deadline:
        until(page, TRIPS_ENDED, "the page's trips never ended")
        time.sleep(SETTLE_MS / 1000)
        if page.evaluate(TRIPS_ENDED):
            return
    raise click.ClickException(f"{page.url}: the page's trips never stayed ended")


def told(page: Page) -> None:
    """Wait until the page has taken in what its server now holds: after an agent's
    command that made the thread or task an input then uses, so that taking it in
    falls outside the input's window, and at the end of a count's window, so that the
    work the server's answer starts falls inside it (`count_pass`)."""
    origin = urlsplit(page.url)
    state = page.request.get(f"{origin.scheme}://{origin.netloc}/api/state")
    wait_until_ready(page, state.json(), through="state")
    ended(page)


def aim_at_press(tab: Tab, selector: str) -> Goals:
    """Rest the mouse on the first press target, so the reading times only the press."""
    target = tab.page.locator(selector).first
    target.scroll_into_view_if_needed()
    box = target.bounding_box()
    assert box is not None
    tab.page.mouse.move(box["x"] + box["width"] / 2, box["y"] + box["height"] / 2)
    tab.quiet(600)
    return {}


def aim_at_option(tab: Tab) -> Goals:
    """Rest the mouse over the first option's centre, in view, since a locator's click
    first runs its actionability checks on the page's main thread."""
    aim_at_press(tab, "lf-option")
    return {"shown": ("delivered", {"kind": "action"})}


def aim_at_accept(tab: Tab) -> Goals:
    """Rest the mouse over the first undecided suggestion's Accept, in view. The press
    shows its own result as that suggestion's Undo, wherever its margin entries then
    stand. Each press decides another suggestion, so a page holds one per press."""
    owner = tab.page.locator(ACCEPT).first.get_attribute("data-lf-margin-entry-owner")
    aim_at_press(tab, ACCEPT)
    undo = f'[data-lf-margin-entry-owner="{owner}"][data-lf-margin-entry-key=undo]'
    return {
        "painted": ("shows", [undo, ""]),
        "shown": ("delivered", {"kind": "action"}),
    }


def aim_at_undo(tab: Tab) -> Goals:
    """Decide the first undecided suggestion as `decide` does, wait for the page to
    take in the server's reading of it, and rest the mouse over its Undo. The press
    shows Accept again."""
    owner = tab.page.locator(ACCEPT).first.get_attribute("data-lf-margin-entry-owner")
    tab.page.locator(ACCEPT).first.click()
    ended(tab.page)
    entry = f'[data-lf-margin-entry-owner="{owner}"][data-lf-margin-entry-key='
    aim_at_press(tab, f"{entry}undo]")
    return {
        "painted": ("shows", [f"{entry}accept]", ""]),
        "shown": ("delivered", {"kind": "undo"}),
    }


def press(tab: Tab) -> None:
    tab.page.mouse.down()
    tab.page.mouse.up()


def aim_at_shot(tab: Tab) -> Goals:
    """Aim into the first capture, clear of its slider handle."""
    comparison = tab.page.locator("lf-shot .lf-shotcomparison").first
    comparison.scroll_into_view_if_needed()
    box = comparison.bounding_box()
    assert box is not None
    tab.page.mouse.move(box["x"] + box["width"] / 4, box["y"] + box["height"] / 2)
    tab.quiet(600)
    return {}


def enter_field(tab: Tab) -> Goals:
    """Open the panel by the Leaf icon, where the page hides it behind its
    `<lf-leaf-icon>` seat, and click the field there."""
    field = tab.page.locator(".lf-fp-field").first
    if not field.is_visible():
        tab.page.locator(".lf-fp-leaf").first.click()
    field.click()
    tab.quiet(600)
    return {}


def type_letter(tab: Tab) -> None:
    tab.page.keyboard.type("abcdefghijklmnopqrstuvwxyz"[tab.sample % 26])


def leave_field(tab: Tab) -> None:
    """Escape takes the caret out of the field and keeps its draft, the keys' words."""
    tab.page.keyboard.press("Escape")


def open_editor(tab: Tab) -> Goals:
    """⌘-click (Ctrl-click off a Mac) the first draft's prose, which opens its editor with
    the caret there; a plain click leaves the prose to reading (lf-draft.ts header)."""
    tab.page.locator("lf-draft .lf-markdown-body p").first.click(
        modifiers=["ControlOrMeta"]
    )
    tab.page.locator("lf-draft .lf-draft-edit").first.wait_for()
    tab.quiet(600)
    return {}


def open_file_editor(tab: Tab) -> Goals:
    editor = tab.page.locator("lf-file-editor .cm-content[aria-readonly=false]").first
    editor.click()
    tab.page.keyboard.press("ControlOrMeta+End")
    tab.quiet(600)
    return {}


def discard_edit(tab: Tab) -> None:
    """Escape throws the editor's words away and closes it, leaving no edit behind."""
    tab.page.keyboard.press("Escape")


def aim_at_depth(tab: Tab) -> Goals:
    """Alternate Skim and Read on the page's dial."""
    skim = tab.sample % 2 == 0
    depth = "skim" if skim else "read"
    aim_at_press(tab, f'{BENCH_DIAL} .lf-dial-depth[value="{depth}"]')
    shown = ".lf-dial-more" if skim else ".detail"
    return {"painted": ("shows", (f"#dial-section-1 {shown}", ""))}


def focus_option(tab: Tab) -> Goals:
    """Focus the first option's control, from which Tab crosses the same stops at every
    size: its ask's other controls and, after a short ask, the first link or listing."""
    tab.page.locator(".lf-pick").first.focus()
    tab.quiet(600)
    return {}


def tab_step(tab: Tab) -> None:
    way = WAYS[tab.sample % len(WAYS)]
    tab.page.keyboard.press("Tab" if way > 0 else "Shift+Tab")


def walk_step(tab: Tab) -> None:
    """Step the On Me walk to the next question waiting on the user, or back, from
    where `halfway` left the reader, so every size walks the same few questions."""
    way = WAYS[tab.sample % len(WAYS)]
    tab.page.keyboard.press("m" if way > 0 else "Shift+m")


def halfway(tab: Tab) -> Goals:
    x, y = tab.page.evaluate(HALFWAY, RUN * NOTCH)
    tab.target = {"x": x, "y": y}
    tab.page.mouse.move(x, y)
    tab.quiet(600)
    return {}


def wheel_step(tab: Tab) -> None:
    tab.page.mouse.wheel(0, NOTCH * WAYS[tab.sample % len(WAYS)])


def chips_halfway(key: str, layer: str):
    """Start in the middle of the page, as `halfway` does, with nothing focused, and
    arm the map `key` opens, Go-to's (`g`) or Select mode's (`s`), until its layer
    shows a chip, so each wheel step moves the page under a standing map."""

    def ready(tab: Tab) -> Goals:
        halfway(tab)
        tab.page.evaluate("() => document.activeElement?.blur()")
        tab.page.keyboard.press(key)
        until(
            tab.page,
            f"() => [...document.querySelectorAll('{layer} .lf-chip-seat')]"
            ".some((seat) => seat.checkVisibility())",
            f"{layer} never drew a chip",
        )
        tab.quiet(600)
        return {}

    return ready


def put_map_away(tab: Tab) -> None:
    """Escape puts away the map `chips_halfway` armed."""
    tab.page.keyboard.press("Escape")


def announce_layout(tab: Tab) -> Goals:
    """Start in the middle of the page and wait for the margin to handle the change."""
    halfway(tab)
    layout_passes.lay_out(tab.page)
    layout_passes.passes_counted.wait(tab.page, timeout=DEADLINE_MS)
    return {}


def wheel_into_stale_band(tab: Tab) -> None:
    viewport = tab.page.viewport_size
    assert viewport is not None
    # The first screen is already fresh. A second reaches seats kept from before
    # the announcement on a page with enough rows.
    tab.page.mouse.wheel(0, 2 * viewport["height"])


# The paragraphs after a section's first, which no thread quotes, the middle one of
# which a page script rewrites (`write_words`) into a counter whose words start with the
# letter `passage_comment`'s quotes end with, so the words a quote could run on from
# reach past the paragraph.
SECOND_PROSE = "section[id] > p + p"
WRITE = f"""sample => {{
    const paragraphs = document.querySelectorAll("{SECOND_PROSE}");
    const prose = paragraphs[paragraphs.length >> 1];
    prose.firstChild.data = `, ${{sample}} events, with a `;
}}"""


def write_words(tab: Tab) -> float:
    """A page script rewrites a counter in the middle of the page that no thread
    quotes, as a widget redrawing one does, with nothing reading where threads stand
    after it."""
    started = time.time() * 1000
    tab.page.evaluate(WRITE, tab.sample)
    return started


def hover_step(tab: Tab) -> None:
    """Move the pointer a LINE down or up the page's text from where `halfway` left
    it, as a reader's hand drifts over what they read."""
    lines = sum(WAYS[: tab.sample % len(WAYS) + 1])
    tab.page.mouse.move(tab.target["x"], tab.target["y"] + LINE * lines)


def focus_tree_row(tab: Tab) -> Goals:
    """Focus the first row of the middle file tree, which the arrow keys walk from."""
    trees = tab.page.locator("lf-file-tree")
    trees.nth(trees.count() // 2).locator('[role="treeitem"]').first.focus()
    tab.quiet(600)
    return {}


def focus_chart(tab: Tab) -> Goals:
    charts = tab.page.locator("lf-chart[data-lf-rendered][tabindex]")
    charts.nth(charts.count() // 2).focus()
    tab.quiet(600)
    return {}


def enter_playground_title(tab: Tab) -> Goals:
    """Put the caret in the first playground's text field, whose keys each edit the
    playground's configuration."""
    tab.page.locator('lf-playground input[name="title"]').first.click()
    tab.quiet(600)
    return {}


def focus_playground_range(tab: Tab) -> Goals:
    tab.page.locator('lf-playground input[type="range"]').first.focus()
    tab.quiet(600)
    return {}


def focus_film(tab: Tab) -> Goals:
    tab.page.locator(FILM_PLAY).first.focus()
    tab.quiet(600)
    return {}


# A recording's timeline where it draws one: a recording with no recorded points hides it.
SHOWN_RULER = (
    "lf-trace[data-lf-rendered] .lf-trace-timeline:not([hidden]) .lf-trace-ruler"
)


def aim_at_trace(tab: Tab) -> Goals:
    """Bring the middle recording's timeline into view, where a scrub presses."""
    # A comparison shows one of its recordings; the others stand hidden.
    timelines = tab.page.locator(f"{SHOWN_RULER} >> visible=true")
    ruler = timelines.nth(timelines.count() // 2)
    ruler.scroll_into_view_if_needed()
    box = ruler.bounding_box()
    assert box is not None
    tab.target = {
        "x": box["x"],
        "y": box["y"] + box["height"] / 2,
        "width": box["width"],
    }
    tab.quiet(600)
    return {}


def scrub_step(tab: Tab) -> None:
    """Press the aimed recording's ruler at a time a tenth further along than the last
    press, or back, and let go: a mouse's scrub, which seeks as it goes down."""
    at = 0.3 + 0.1 * sum(WAYS[: tab.sample % len(WAYS) + 1])
    x = tab.target["x"] + tab.target["width"] * min(0.9, max(0.1, at))
    tab.page.mouse.move(x, tab.target["y"])
    tab.page.mouse.down()
    tab.page.mouse.up()


def arrow_step(tab: Tab, keys: tuple[str, str] = ("ArrowRight", "ArrowLeft")) -> None:
    """Press the first key, or on the way back the second."""
    way = WAYS[tab.sample % len(WAYS)]
    tab.page.keyboard.press(keys[0] if way > 0 else keys[1])


def hold_alt(tab: Tab) -> None:
    """Hold ⌥ down, which arms the page under the pointer, or let it up."""
    if tab.sample % 2:
        tab.page.keyboard.up("Alt")
    else:
        tab.page.keyboard.down("Alt")


def design_key(tab: Tab) -> None:
    """Enter Design mode, or leave it."""
    tab.page.keyboard.press("l")


def draw_key(tab: Tab) -> None:
    """Enter Draw mode, or leave it."""
    tab.page.keyboard.press("w")


def enter_design(tab: Tab) -> Goals:
    """Leave nothing focused, rest the pointer on the first tab control, in view, with
    its centre and the second's noted (`TAB_CENTRES`), and enter Design mode."""
    tab.page.evaluate("() => document.activeElement?.blur()")
    centres = tab.page.evaluate(TAB_CENTRES)
    tab.target = {"centres": centres}
    tab.page.mouse.move(*centres[0])
    design_key(tab)
    tab.quiet(600)
    return {}


def inspect_step(tab: Tab) -> None:
    """Move the pointer onto the other of the two tab controls, each a part Design mode
    names inside the tabs widget, as #4781's reader moved between its side tabs."""
    tab.page.mouse.move(*tab.target["centres"][(tab.sample + 1) % 2])


def open_picker(tab: Tab) -> Goals:
    """Enter Design mode as `enter_design` does, open Select mode (`s`), and stand
    its walk on the last hint in view: on `side_documents`' pages, the last tab the side
    list shows, a part Design mode names inside the tabs widget."""
    enter_design(tab)
    tab.page.keyboard.press("s")
    tab.page.keyboard.press("Shift+Tab")
    tab.quiet(600)
    return {}


def pick_step(tab: Tab) -> None:
    """Walk the picker's hints up from the last and back (`WAYS`), each step announcing
    the hint it reaches, as #4781's reader heard the side tabs."""
    way = WAYS[tab.sample % len(WAYS)]
    tab.page.keyboard.press("Shift+Tab" if way > 0 else "Tab")


def leave_picker(tab: Tab) -> None:
    """Close Select mode, then leave Design mode."""
    tab.page.keyboard.press("Escape")
    design_key(tab)


def open_go_to(tab: Tab) -> Goals:
    """Leave nothing focused, arm Go-to (`g`), and note the first letter of a
    two-letter code its map shows (`PREFIX`), which `hint_letter` types: on the
    `contents` page, the contents' rows give the map more targets than letters, except
    at the few sizes whose window shows fewer, where no letter narrows the map."""
    tab.page.evaluate("() => document.activeElement?.blur()")
    tab.page.keyboard.press("g")
    prefix = until(tab.page, PREFIX, "Go-to never drew its map")["prefix"]
    if not prefix:
        raise click.ClickException(
            f"{tab.page.url}: every Go-to code is one letter, so the hint input has no "
            "letter that narrows the map; measure it on a larger `contents` page"
        )
    tab.target = {"prefix": prefix}
    tab.quiet(600)
    return {}


def hint_letter(tab: Tab) -> None:
    """Type the noted letter, which narrows the map to the chips whose codes start with
    it and marks it typed on each, or give it back with Escape, in turn."""
    tab.page.keyboard.press("Escape" if tab.sample % 2 else tab.target["prefix"])


def leave_go_to(tab: Tab) -> None:
    """Close Go-to, which the last `hint_letter` or `arm_go_to` left with no letter
    typed."""
    tab.page.keyboard.press("Escape")


def unfocus(tab: Tab) -> Goals:
    tab.page.evaluate("() => document.activeElement?.blur()")
    return {}


def arm_go_to(tab: Tab) -> None:
    """Arm Go-to, whose map draws a chip on each target in view."""
    tab.page.keyboard.press("g")


def leave_anchored_comment_box(tab: Tab) -> None:
    """Close the comment a press in Design mode opened, which holds no words and so
    leaves no draft, then leave Design mode."""
    tab.page.keyboard.press("Escape")
    tab.page.keyboard.press("Escape")


def open_annotations(tab: Tab) -> Goals:
    """Rest the pointer halfway down the page (`halfway`), then open the Leaf menu at
    Annotations, so the next press chooses Capture area. Where the page hides the panel
    behind the Leaf icon, the first press only unfolds it, so the Leaf icon is pressed
    twice. The page finds each row (`CENTRE`), as it finds everything on
    `side_documents`' pages."""
    halfway(tab)
    *doors, row = MENU_ROWS
    if not tab.page.locator(".lf-fp-field").first.is_visible():
        doors = [doors[0], *doors]
    for door in doors:
        tab.page.mouse.click(*until(tab.page, CENTRE, f"{door} never showed", door))
    tab.target["row"] = until(tab.page, CENTRE, "Capture area never showed", row)
    tab.quiet(600)
    return {}


def capture_toggle(tab: Tab) -> None:
    """Choose Capture area from the menu `open_annotations` opened, or leave it."""
    if tab.sample % 2:
        tab.page.keyboard.press("Escape")
    else:
        tab.page.mouse.click(*tab.target["row"])


def aim_at_title(tab: Tab) -> Goals:
    title = tab.page.locator("h1").first
    title.scroll_into_view_if_needed()
    box = title.bounding_box()
    assert box is not None
    tab.page.mouse.move(box["x"] + 8, box["y"] + box["height"] / 2)
    tab.quiet(600)
    return {}


def triple_click(tab: Tab) -> None:
    """Select the title's line, as a user does to comment on it, a click at a time
    (`Input`)."""
    for clicks in (1, 2, 3):
        tab.page.mouse.down(click_count=clicks)
        tab.page.mouse.up(click_count=clicks)
        rendered(tab.page)


def write_comment(tab: Tab, nth: int = 0) -> Goals:
    """Select the start of the `nth` passage (`PASSAGE`), open its comment and write
    it. A selection an earlier input left, such as `select`'s of the title, goes
    first, since its comment control can stand over the passage and take the drag."""
    tab.words = f"Bench comment {tab.bench.serial()}."
    tab.page.evaluate("() => getSelection().removeAllRanges()")
    until(
        tab.page,
        "() => !document.querySelector('.lf-response-control')?.checkVisibility()",
        "the earlier selection's comment control never went",
    )
    x, y = tab.page.evaluate(PASSAGE, nth)
    tab.page.mouse.move(x + 2, y + 10)
    tab.page.mouse.down()
    tab.page.mouse.move(x + 200, y + 10, steps=8)
    tab.page.mouse.up()
    until(
        tab.page,
        "() => (CSS.highlights.get('lf-pending')?.size ?? 0) > 0",
        "the selection was never marked",
    )
    tab.page.locator(".lf-response-control").click()
    tab.page.locator(".lf-anchored-comment-box-draft leaf-text").focus()
    tab.page.keyboard.insert_text(tab.words)
    return {
        "painted": ("message", tab.words),
        "shown": ("delivered", {"kind": "comment"}),
    }


def open_draft(tab: Tab) -> Goals:
    """Open a comment on the third passage holding words that fill the box's least
    width, so each key `draft` types widens the box, as each key of a long first line
    does (placement-rules.json, `size-width`)."""
    write_comment(tab, nth=2)
    tab.page.keyboard.insert_text(" Its words fill the least width ")
    tab.quiet(600)
    return {}


def empty_draft(tab: Tab) -> Goals:
    """A comment box on the third passage holding no words, so the next key starts its
    draft: the drafts list gains it, and every reader of that list answers. The box
    opens once; each later sample empties it, which takes the draft out of the list
    again before the window opens."""
    editor = tab.page.locator(".lf-anchored-comment-box-draft leaf-text")
    # Escape closes the box an earlier sample left and keeps its editor attached, hidden.
    if not editor.first.is_visible():
        write_comment(tab, nth=2)
    editor.first.focus()
    tab.page.keyboard.press("ControlOrMeta+a")
    tab.page.keyboard.press("Backspace")
    until(
        tab.page,
        "() => document.activeElement?.closest('.lf-anchored-comment-box-draft') != null",
        "the empty comment box never took the caret",
    )
    tab.quiet(600)
    return {}


def drop_draft(tab: Tab) -> None:
    """Take the draft's words out and close its box, so it leaves no draft behind."""
    tab.page.keyboard.press("ControlOrMeta+a")
    tab.page.keyboard.press("Backspace")
    tab.page.keyboard.press("Escape")


def aim_at_line(tab: Tab) -> Goals:
    """Rest the mouse over the comment control of one of `PATCH`'s lines, another line
    each sample."""
    tab.page.mouse.move(4, 4)
    control = tab.page.locator("#patch .lf-diff-line-comment").nth(2 + 3 * tab.sample)
    control.scroll_into_view_if_needed()
    box = control.bounding_box()
    assert box is not None
    tab.page.mouse.move(box["x"] + box["width"] / 2, box["y"] + box["height"] / 2)
    tab.quiet(600)
    return {"painted": ("anchoredCommentBox", "patch")}


def put_away_line_box(tab: Tab) -> None:
    """Put away the comment box `open` opened on a diff line, which stands in the page
    as the page's own box does, so the inputs after it find only theirs."""
    tab.page.keyboard.press("Escape")
    until(
        tab.page,
        "() => !document.getElementById('patch').querySelector('.lf-anchored-comment-box')",
        "the diff's comment box never closed",
    )


def send(tab: Tab) -> None:
    tab.page.keyboard.press("ControlOrMeta+Enter")


def aim_at_resolve(tab: Tab) -> Goals:
    """Send a comment as `comment` does, on the next passage so that its row is its
    thread's alone, wait for the page to take in the server's reading of it, and rest
    the mouse over Resolve in its thread's card. Resolving takes the thread's message
    off the page, and the message's leaving marks the input painted. Where the row is
    the thread's alone, the row leaves the margin in the same frame. On a page with no
    second paragraph, such as `document`'s, the comment falls on the title, where a
    thread `comment` left keeps the row. A card an earlier input left open is put away
    first, since it can stand over the passage."""
    for _ in range(2):
        tab.page.keyboard.press("Escape")
    tab.page.mouse.move(4, 4)
    ended(tab.page)
    write_comment(tab, nth=1)
    send(tab)
    resolve = tab.page.locator(".lf-margin-preview .lf-resolve")
    resolve.wait_for(state="visible")
    ended(tab.page)
    box = resolve.bounding_box()
    assert box is not None
    tab.page.mouse.move(box["x"] + box["width"] / 2, box["y"] + box["height"] / 2)
    tab.quiet(400)
    return {
        "painted": ("messageLeft", tab.words),
        "shown": ("delivered", {"kind": "resolve"}),
    }


def lift_card(tab: Tab) -> Goals:
    """Lift the first card that can move left (`MOVABLE`) by its grip's keys, and aim
    it at the column left of it."""
    found = tab.page.evaluate(MOVABLE)
    if found is None:
        raise click.ClickException("no card on the page has a column left of it")
    card, to = found
    tab.page.locator(f"#{card} .lf-grip").focus()
    tab.page.keyboard.press("Enter")
    tab.page.keyboard.press("ArrowLeft")
    return {
        "painted": ("card", {"card": card, "to": to}),
        "shown": ("delivered", {"kind": "action", "unit": card}),
    }


def drop_card(tab: Tab) -> None:
    tab.page.keyboard.press("Enter")


def ask_agent(tab: Tab) -> Goals:
    """The user's turn in the agent's thread, which the agent's reply answers, while
    the user follows the conversation's tail in the floating panel's view of it.

    The user asks first because the panel shows at once only news that answers the
    user's last turn; any other reply waits behind New reply (records/thread/held-news.js,
    `holds`). The agent answers as an agent does, through the delivery `leaf
    wait` prints. The thread is a page comment, made at the first reply, and long
    enough to scroll, so the panel's pinned reply row takes each arriving turn."""
    if not tab.bench.thread:
        created = tab.bench.leaf(
            "thread",
            "create",
            "--title",
            "Bench thread",
            tab.bench.directory,
            "--text",
            THREAD_TEXT,
        )
        tab.bench.thread = json.loads(created)["id"]
        told(tab.page)
    serial = tab.bench.serial()
    question, tab.words = f"Bench question {serial}.", f"Bench reply {serial}."
    opened = "selector => document.querySelector(selector)?.checkVisibility()"
    message = f'{PANEL_THREAD}[data-lf-thread="{tab.bench.thread}"] .lf-msg'
    if not tab.page.evaluate(opened, message):
        go_to_threads(tab.page)
        tab.page.locator(f'.lf-fp-thread[data-lf-key="{tab.bench.thread}"]').click()
        until(tab.page, opened, "the agent thread never opened", message)
    # The panel's field is the open thread's reply box.
    tab.page.locator(".lf-fp-field leaf-text").focus()
    tab.page.keyboard.insert_text(question)
    tab.page.keyboard.press("ControlOrMeta+Enter")
    until(
        tab.page,
        "([selector, words]) => [...document.querySelectorAll(selector)]"
        ".some(node => node.textContent.includes(words) && node.checkVisibility())",
        "the user's turn never showed",
        [message, question],
    )
    tab.target = {
        "ref": next(
            event["answer"]["ref"]
            for batch in tab.bench.delivery()["batches"]
            for event in batch["events"]
            if event.get("text") == question
        )
    }
    ended(tab.page)
    return {"painted": ("message", tab.words)}


def agent_reply(tab: Tab) -> float:
    return tab.bench.written(
        "thread", "reply", tab.target["ref"], "--done", "--text", tab.words
    )


def name_seated_reply(tab: Tab) -> Goals:
    """The agent's next message in the first seated thread (`seated_sections`), which
    its card on the patch's line draws at once, as the user stands in its reply box: a
    thread the user is not in holds news behind its notice (held-news.js)."""
    reply = tab.page.locator(
        '#seat-1 .lf-page-thread[data-lf-thread="c0"] .lf-thread-reply leaf-text'
    )
    if not reply.evaluate("box => box.matches(':focus-within')"):
        reply.click()
    tab.words = f"Bench seated reply {tab.bench.serial()}."
    return {"painted": ("seated", tab.words)}


def agent_seated_reply(tab: Tab) -> float:
    return tab.bench.written(
        "thread",
        "reply",
        tab.bench.directory,
        "c0",
        "--text",
        tab.words,
    )


def name_status(tab: Tab) -> Goals:
    """The next line of the page's own task, made at the first status."""
    if not tab.bench.task:
        created = tab.bench.leaf(
            "task", "create", tab.bench.directory, "page", "--title", "Bench task"
        )
        tab.bench.task = json.loads(created)["id"]
        told(tab.page)
    tab.words = f"Bench status {tab.bench.serial()}"
    return {"painted": ("status", tab.words)}


def agent_status(tab: Tab) -> float:
    return tab.bench.written(
        "task",
        "status",
        tab.bench.directory,
        tab.bench.task,
        "running",
        "--text",
        tab.words,
    )


def name_revision(tab: Tab) -> Goals:
    """The paragraph the next revision adds under the page's title, and the revision
    it makes."""
    tab.words = f"Bench revision {tab.bench.serial()}."
    tab.target = {"id": f"bench-revision-{tab.words.split()[-1].rstrip('.')}"}
    revision = tab.page.evaluate("() => window.__leafBench.revision()") + 1
    return {
        "painted": (
            "revision",
            {"revision": revision, **tab.target, "words": tab.words},
        )
    }


def agent_revision(tab: Tab) -> float:
    """Write the page's source with one more paragraph under its title, as an agent
    writes the page; its server makes each valid save the next revision."""
    source = tab.bench.served.directory / "index.html"
    markup = source.read_text(encoding="utf-8")
    paragraph = f'<p id="{tab.target["id"]}">{tab.words}</p>'
    source.write_text(markup.replace("</h1>", f"</h1>{paragraph}", 1), "utf-8")
    return source.stat().st_mtime_ns / 1e6


def agent_stamp(tab: Tab) -> float:
    """The same revision, stamped as soon as it is saved, as an agent publishes a
    record's checkpoint (`leaf page stamp`). Whichever of the save and the stamp the
    tab reads first makes the revision."""
    saved = agent_revision(tab)
    tab.bench.leaf("page", "stamp", tab.bench.directory, "--text", tab.words)
    return saved


def first_line(d: int) -> str:
    """Document `d`'s first row (`side_documents`), which a tab's opening draws."""
    return f"#d{d} .lf-text-document-run > div"


def aim_at_tab(tab: Tab) -> Goals:
    """Rest the mouse over the control of the second tab at the first sample and the
    third at the next, each never opened. The page finds the control
    (`TAB_CONTROL`), as it finds everything on `side_documents`' pages, since a
    Playwright locator walks every element of a page for each query."""
    d = tab.sample + 1
    tab.page.mouse.move(*tab.page.evaluate(TAB_CONTROL, f"t{d}"))
    tab.quiet(600)
    return {"painted": ("shows", [first_line(d), ""])}


def open_tabs(tab: Tab) -> Goals:
    """Put away page search where an earlier input left it open, then open every
    closed tab in turn, as a reader looks through the documents, each once the last
    has drawn and coloured its lines in view (`COLOURED`), and ending on the last;
    then rest the mouse over its listing halfway down (`halfway`), and read how tall
    a run of its lines stands (`RUN_HEIGHT`), which a step scrolls."""
    if tab.page.evaluate("() => window.__leafBench.met('searching')"):
        tab.page.keyboard.press("Escape")
    count = tab.page.evaluate(
        "() => document.querySelectorAll('#docs [role=tab]').length"
    )
    for d in range(1, count):
        tab.page.mouse.click(*tab.page.evaluate(TAB_CONTROL, f"t{d}"))
        until(tab.page, COLOURED, "an opened tab's lines were never coloured", d)
    ended(tab.page)
    halfway(tab)
    tab.target["run"] = tab.page.evaluate(
        RUN_HEIGHT, [tab.target["x"], tab.target["y"]]
    )
    return {}


def run_step(tab: Tab) -> None:
    """Turn the wheel a run's height down or up the listing, so each step draws and
    colours a run its last didn't."""
    tab.page.mouse.wheel(0, tab.target["run"] * WAYS[tab.sample % len(WAYS)])


def name_change(tab: Tab) -> Goals:
    """The first line of the document shown, which the agent's next write changes,
    and the file the write reads its source's new value from."""
    d = tab.page.evaluate(SHOWN_DOCUMENT)
    tab.words = f"# Bench change {tab.bench.serial()}"
    value = tab.bench.served.directory.parent / f"s{d}.json"
    value.write_text(json.dumps(document_text(d, tab.words)), encoding="utf-8")
    tab.target = {"source": f"s{d}", "value": str(value)}
    return {"painted": ("shows", [first_line(d), tab.words])}


def agent_data(tab: Tab) -> float:
    """Set the shown document's source to its text with the first line changed
    (`leaf data set`), as an agent rewrites a file a page shows."""
    source = tab.target["source"]
    return tab.bench.written(
        "data", "set", tab.bench.directory, source, "--file", tab.target["value"],
        file=PUBLICATION.file(source_file(tab.bench.served.directory, source)),
    )  # fmt: skip


def aim_at_search(tab: Tab) -> Goals:
    """Leave nothing focused, so `/` opens page search."""
    tab.page.evaluate("() => document.activeElement?.blur()")
    tab.quiet(400)
    return {"painted": ("searching", None)}


def open_search(tab: Tab) -> None:
    tab.page.keyboard.press("/")


def empty_search(tab: Tab) -> Goals:
    """Open page search where it isn't open, and empty its field."""
    if not tab.page.evaluate("() => window.__leafBench.met('searching')"):
        aim_at_search(tab)
        open_search(tab)
        until(
            tab.page, "() => window.__leafBench.met('searching')", "search never opened"
        )
    tab.page.keyboard.press("ControlOrMeta+a")
    tab.page.keyboard.press("Backspace")
    tab.quiet(600)
    return {"painted": ("searched", WORD)}


def search_word(tab: Tab) -> None:
    tab.page.keyboard.insert_text(WORD)


def aim_at_map(tab: Tab) -> Goals:
    """Put away the Page Map an earlier sample opened, and leave nothing focused, so
    `g` starts the go-to sequence."""
    put_away_map(tab)
    tab.page.evaluate("() => document.activeElement?.blur()")
    tab.quiet(400)
    return {}


def open_map(tab: Tab) -> None:
    """`g` `P`, which opens the Page Map, every group and row of it drawn, on its
    search, a key at a time (`Input`), so `g` draws Go-to's chips first."""
    tab.page.keyboard.press("g")
    rendered(tab.page)
    tab.page.keyboard.press("Shift+P")


def put_away_map(tab: Tab) -> None:
    if tab.page.evaluate("() => !!document.querySelector('.lf-page-map-dialog[open]')"):
        tab.page.keyboard.press("Escape")


def aim_at_about(tab: Tab) -> Goals:
    """Put away the About this page an earlier sample opened, open the Leaf menu and
    rest the pointer on its About row, so the reading times the press: what About
    reads of the tab, and the source the page's server reads, drawn."""
    put_away_about(tab)
    open_menu(tab.page)
    aim_at_press(tab, '.lf-fp-item[data-lf-row="inspection"]')
    return {"painted": ("shows", [".lf-inspection-dialog", "Source captured"])}


REFERENCE_OPEN = "() => !!document.querySelector('.lf-command-reference[open]')"


def aim_at_reference(tab: Tab) -> Goals:
    """Put away the command reference an earlier sample opened, and leave nothing
    focused, so `?` opens it from the page with every command the page declares."""
    put_away_reference(tab)
    tab.page.evaluate("() => document.activeElement?.blur()")
    tab.quiet(400)
    return {"painted": ("shows", [".lf-command-reference-meta", "commands"])}


def open_reference(tab: Tab) -> None:
    tab.page.keyboard.press("?")


def enter_reference(tab: Tab) -> Goals:
    """The command reference open with the caret in its emptied search, every command
    listed, so each letter typed narrows the whole catalog. The caret is put there
    itself, since the reference opens on Close over a selection an earlier input
    left."""
    if not tab.page.evaluate(REFERENCE_OPEN):
        tab.page.evaluate("() => document.activeElement?.blur()")
        open_reference(tab)
        until(tab.page, REFERENCE_OPEN, "the command reference never opened")
    tab.page.locator(".lf-command-reference-search").focus()
    tab.page.keyboard.press("ControlOrMeta+a")
    tab.page.keyboard.press("Backspace")
    tab.quiet(600)
    return {}


def put_away_reference(tab: Tab) -> None:
    if tab.page.evaluate(REFERENCE_OPEN):
        tab.page.keyboard.press("Escape")


def put_away_about(tab: Tab) -> None:
    if tab.page.evaluate(
        "() => !!document.querySelector('.lf-inspection-dialog[open]')"
    ):
        tab.page.keyboard.press("Escape")


ERRORS = panel_view("errors")


def put_away_panel(tab: Tab) -> None:
    """Escape out of whatever view the panel shows, back to the page."""
    for _ in range(3):
        if tab.page.evaluate(
            "() => document.querySelector('leaf-floating-panel')?.hasAttribute('data-lf-open')"
        ):
            tab.page.keyboard.press("Escape")


def aim_at_errors(tab: Tab) -> Goals:
    """Raise three errors, which wait in the Leaf menu, open the menu afresh, since an
    open one keeps the rows it opened with, and rest the pointer on its Errors row, so
    the reading times the press: the list drawn."""
    put_away_panel(tab)
    raised_errors.raise_all(tab.page, [f"Bench error {n}" for n in (1, 2, 3)])
    open_menu(tab.page)
    aim_at_press(tab, '.lf-fp-item[data-lf-row="errors"]')
    return {"painted": ("shows", [ERRORS, "Bench error 3"])}


def dismiss_errors(tab: Tab) -> None:
    """Dismiss all, which takes the errors away, then put the panel away."""
    tab.page.locator(ERRORS).get_by_role("button", name="Dismiss all").click()
    put_away_panel(tab)


def aim_at_versions(tab: Tab) -> Goals:
    """Open the Leaf menu afresh and rest the pointer on its Versions row, so the
    reading times the press: the page's versions listed."""
    put_away_panel(tab)
    open_menu(tab.page)
    aim_at_press(tab, '.lf-fp-item[data-lf-row="versions"]')
    return {"painted": ("shows", [panel_view("versions"), "Showing"])}


# Every input, in the order a pass takes them. Those that open the panel's views or
# add threads and tasks to the page come after those on the page's own content, and
# a selection after any revision, which the runtime holds back while the user's
# selection stands beside what it changes. Design mode, Draw mode and Capture area are
# each entered and left with the pointer resting on the page's content, or on the
# menu row that chose the area, before any input adds a mark or opens a tab. Those
# that open tabs come after every input on the document first shown, and a search
# before `browse`, since each tab `browse` opens keeps its colour, which every later
# input would meet.
INPUTS: dict[str, Input] = {
    "click": Input(
        press,
        4,
        aim_at_option,
        each=False,
        paints=True,
        after=400,
        needs="lf-option",
    ),
    "flip-shot": Input(
        press, 12, aim_at_shot, each=False, after=80, needs="lf-shot .lf-shotcomparison"
    ),
    "key": Input(
        type_letter, 20, enter_field, leave=put_away_panel, each=False, after=60
    ),
    "leave": Input(leave_field, 4, enter_field, leave=put_away_panel, after=200),
    "edit": Input(
        type_letter,
        20,
        open_editor,
        leave=discard_edit,
        each=False,
        after=60,
        needs="lf-draft",
    ),
    "file-key": Input(
        type_letter,
        20,
        open_file_editor,
        each=False,
        after=60,
        needs="lf-file-editor",
    ),
    "tab": Input(tab_step, 16, focus_option, each=False, after=100, needs="lf-option"),
    "walk": Input(walk_step, 8, halfway, each=False, after=300, needs="lf-option"),
    "scroll": Input(wheel_step, 32, halfway, each=False, after=50),
    "hint-scroll": Input(
        wheel_step,
        32,
        chips_halfway("g", ".lf-go-to-hints"),
        leave=put_map_away,
        each=False,
        after=50,
    ),
    "pick-scroll": Input(
        wheel_step,
        32,
        chips_halfway("s", ".lf-select-mode-hints"),
        leave=put_map_away,
        each=False,
        after=50,
    ),
    "wheel-after-layout": Input(
        wheel_into_stale_band, 8, announce_layout, after=120, needs=".lf-margin-cluster"
    ),
    "chart-step": Input(
        arrow_step, 16, focus_chart, each=False, after=80, needs="lf-chart"
    ),
    "tree-step": Input(
        partial(arrow_step, keys=("ArrowDown", "ArrowUp")),
        16,
        focus_tree_row,
        each=False,
        after=80,
        needs="lf-file-tree",
    ),
    "tree-fold": Input(
        press,
        4,
        partial(aim_at_press, selector='lf-file-tree [role="treeitem"][aria-expanded]'),
        each=False,
        after=100,
        needs="lf-file-tree",
    ),
    "prose-fold": Input(
        press,
        4,
        partial(aim_at_press, selector="lf-prose-diff .lf-prose-diff-fold > summary"),
        each=False,
        after=100,
        needs="lf-prose-diff",
    ),
    "film-step": Input(
        arrow_step, 16, focus_film, each=False, after=80, needs=FILM_PLAY
    ),
    "scrub": Input(
        scrub_step, 16, aim_at_trace, each=False, after=80, needs=SHOWN_RULER
    ),
    "playground-key": Input(
        type_letter,
        20,
        enter_playground_title,
        each=False,
        after=60,
        needs="lf-playground",
    ),
    "playground-step": Input(
        arrow_step,
        16,
        focus_playground_range,
        each=False,
        after=60,
        needs="lf-playground",
    ),
    "hover": Input(hover_step, 32, halfway, each=False, after=50),
    "write": Input(write_words, 16, each=False, after=60, needs=SECOND_PROSE),
    "aim": Input(hold_alt, 8, halfway, each=False, after=100),
    "design": Input(design_key, 2, halfway, each=False, after=400),
    "inspect": Input(
        inspect_step,
        16,
        enter_design,
        leave=design_key,
        each=False,
        after=50,
        needs="[role=tab]",
    ),
    "pick": Input(
        pick_step,
        16,
        open_picker,
        leave=leave_picker,
        each=False,
        after=100,
        needs="[role=tab]",
    ),
    "part": Input(
        press,
        4,
        enter_design,
        leave=leave_anchored_comment_box,
        after=400,
        needs="[role=tab]",
    ),
    "hint": Input(
        hint_letter,
        16,
        open_go_to,
        leave=leave_go_to,
        each=False,
        after=100,
        needs="lf-toc#contents",
    ),
    "arm": Input(arm_go_to, 8, unfocus, leave=leave_go_to, after=400, needs="lf-toc"),
    "draw": Input(draw_key, 2, halfway, each=False, after=400),
    "capture": Input(capture_toggle, 2, open_annotations, each=False, after=400),
    "data": Input(
        agent_data,
        2,
        name_change,
        paints=True,
        after=600,
        needs=DOCUMENTS,
        agent=True,
    ),
    "revision": Input(
        agent_revision,
        2,
        name_revision,
        paints=True,
        after=600,
        needs="h1",
        agent=True,
        whole=True,
    ),
    "stamp": Input(
        agent_stamp,
        ready=name_revision,
        paints=True,
        after=600,
        needs="h1",
        agent=True,
        whole=True,
    ),
    "select": Input(triple_click, 4, aim_at_title, each=False, after=400, needs="h1"),
    "map": Input(
        open_map,
        4,
        aim_at_map,
        leave=put_away_map,
        after=400,
        needs=MARGIN_ROW,
        whole=True,
    ),
    "reference": Input(
        open_reference,
        4,
        aim_at_reference,
        leave=put_away_reference,
        after=400,
        whole=True,
    ),
    "reference-key": Input(
        type_letter, 16, enter_reference, leave=put_away_reference, after=60
    ),
    "about": Input(
        press, 4, aim_at_about, leave=put_away_about, paints=True, after=400, whole=True
    ),
    "errors": Input(
        press, 4, aim_at_errors, leave=dismiss_errors, paints=True, after=400
    ),
    "versions": Input(
        press, 4, aim_at_versions, leave=put_away_panel, paints=True, after=400
    ),
    "draft": Input(
        type_letter, 20, open_draft, leave=drop_draft, each=False, after=60, needs="h1"
    ),
    "draft-start": Input(
        type_letter, 8, empty_draft, leave=drop_draft, after=60, needs="h1"
    ),
    "open": Input(
        press,
        4,
        aim_at_line,
        leave=put_away_line_box,
        paints=True,
        after=400,
        needs="#patch",
    ),
    "fold": Input(
        press,
        4,
        partial(aim_at_press, selector="lf-call-diff .lf-call-group-summary"),
        each=False,
        after=100,
        needs="lf-call-diff",
    ),
    "atlas-worker": Input(
        press,
        4,
        partial(aim_at_press, selector="lf-atlas-worker .atlas-worker-state"),
        each=False,
        after=100,
        needs="lf-atlas-worker",
    ),
    "gloss": Input(
        press,
        4,
        partial(aim_at_press, selector=BENCH_GLOSS),
        each=False,
        after=100,
        needs=BENCH_GLOSS,
    ),
    "decide": Input(press, 4, aim_at_accept, paints=True, after=400, needs=ACCEPT),
    "undo": Input(press, 4, aim_at_undo, paints=True, after=400, needs=ACCEPT),
    "dial": Input(
        press, 4, aim_at_depth, paints=True, after=400, needs=BENCH_DIAL, whole=True
    ),
    "comment": Input(send, ready=write_comment, paints=True, after=400, needs="h1"),
    "resolve": Input(press, ready=aim_at_resolve, paints=True, after=400, needs="h1"),
    "move": Input(drop_card, ready=lift_card, paints=True, after=400, needs="lf-card"),
    "reply": Input(agent_reply, ready=ask_agent, paints=True, after=300, agent=True),
    "seated-reply": Input(
        agent_seated_reply,
        ready=name_seated_reply,
        paints=True,
        after=300,
        agent=True,
        needs="#seat-1",
    ),
    "status": Input(
        agent_status, ready=name_status, paints=True, after=300, agent=True
    ),
    "reveal": Input(press, 2, aim_at_tab, paints=True, after=600, needs=DOCUMENTS),
    "search": Input(
        open_search, ready=aim_at_search, after=400, needs="lf-text-document"
    ),
    "matches": Input(
        search_word,
        ready=empty_search,
        after=400,
        needs="lf-text-document, lf-toc",
        whole=True,
    ),
    "browse": Input(run_step, 16, open_tabs, each=False, after=300, needs=DOCUMENTS),
}


def holds(tab: Tab, name: str) -> bool:
    """Whether the page holds what input `name` needs, asked of the document itself,
    since a Playwright locator walks every element of a large page for each query."""
    needs = INPUTS[name].needs
    return not needs or tab.page.evaluate("(s) => !!document.querySelector(s)", needs)
