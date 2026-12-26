"""What the render-check journeys read off a page in the browser: its surfaces, motion,
scrollers, typed boxes, pressable paper and code colours."""

import itertools
import json
import re
from contextlib import contextmanager
from pathlib import Path
from urllib.parse import urlsplit

import tinycss2
from in_page import aims, keyboard, render_check, thread_reading
from interact_support import (
    BUNDLED_PACKAGE_ROOTS,
)
from leaf_support import ASSETS
from page_probes import Finding
from playwright.sync_api import expect
from render_cases_layout import (
    serious_axe_violations,
)
from render_harness import (
    LONG_PAGE,
    SERVED_TIMEOUT_MS,
    at_rest,
    confirming_resize_notices,
    evaluate_probe,
    leaf_page,
    left_alone,
    live_counts,
    one_frame,
    reader_state,
    rendered,
    resized,
    scroll_followers,
    scroll_settled,
    scroll_writes,
    start_near_work,
    state_changes,
)

from leaf_dev.browser import devtools
from leaf_dev.page_io import is_element_name

# The deadline of a wait these tests expect to expire, on a page held or refused on
# purpose: long enough for the page to reach the stall on a busy runner, and well short
# of the suite's hang bound, which would hold each of them for 30 s.
EXPECTED_STALL_MS = 5_000

BOUNDED_WORKSPACE_PAGE = leaf_page(
    "bounded workspace gate",
    """
  <header><h1>Queue</h1></header>
  <div id="gate-split">
    <lf-pane id="gate-list" label="Items"><div><p>First</p><div style="height:900px"></div><p>Last</p></div></lf-pane>
    <lf-pane id="gate-detail" label="Detail"><div><p>Subject</p><div style="height:900px"></div><button>Finish</button></div></lf-pane>
  </div>
  <footer>End of queue</footer>
""",
    head="<style>#gate-split { display: grid; grid-template-columns: 1fr 1fr; "
    "}</style>",
    layout="workspace",
)


def _panel(name: str) -> str:
    return f'<section id="{name}"><h2>{name}</h2><p>Words.</p></section>'


# Four drawings in the idiom. The first is drawn wider than the column holds, so the fit
# takes its 11.5px labels to under half. The second is fitted by the same fraction, and
# its 28px labels survive it. The third keeps its natural size, with a step glyph the
# page sets at 9px. The fourth is fitted like the first, but none of its words is drawn:
# one label sits in <defs>, and the other's only run is a tspan out of the layout.
DRAWN_LABELS_PAGE = leaf_page(
    "drawn labels",
    """
<h1>Rollout</h1>
<figure id="squeezed">
  <svg class="lf-drawing" viewBox="0 0 1600 120" role="img" aria-label="Rollout stages">
    <text x="20" y="40">canary</text>
    <text x="560" y="40">region</text>
    <text x="1100" y="40">global</text>
  </svg>
</figure>
<figure id="large">
  <svg class="lf-drawing" viewBox="0 0 1600 120" role="img" aria-label="Rollout headline">
    <text x="20" y="60" font-size="28">canary</text>
    <text x="1100" y="60" font-size="28">global</text>
  </svg>
</figure>
<figure id="natural">
  <svg class="lf-drawing" width="200" viewBox="0 0 200 40" role="img" aria-label="Step one">
    <circle class="mark" cx="20" cy="20" r="7" />
    <text class="glyph" style="font-size: 9px" x="20" y="20">1</text>
    <text class="small" x="40" y="24">note</text>
  </svg>
</figure>
<figure id="undrawn">
  <svg class="lf-drawing" viewBox="0 0 1600 120" role="img" aria-label="Rollout key">
    <defs><text x="20" y="40">draft</text></defs>
    <rect class="mark" x="20" y="60" width="200" height="40" />
    <text x="20" y="40"><tspan display="none">paused</tspan></text>
  </svg>
</figure>
""",
)


SAMPLE_FAULT = (
    '<p id="practice">Practice.</p><script>function sampleFault() {'
    " throw new TypeError('thrown in the sample'); } sampleFault();</script>"
)


DIAGRAM_FAMILIES = {
    "pie": 'pie title Pets\n  "Dogs" : 386\n  "Cats" : 85',
    "gantt": "gantt\n  dateFormat YYYY-MM-DD\n  tickInterval 2day\n  section Build\n  Draft :a1, 2026-01-01, 3d\n  Review :after a1, 2d",
    # A box whose id is several words can never be a part, and still has to draw.
    "mindmap": "mindmap\n  root((Leaf))\n    Big idea\n    Threads",
    "er-quoted-name": 'erDiagram\n  "Line Item" ||--o{ ORDER : in',
    "timeline": "timeline\n  2025 : Draft\n  2026 : Ship",
    "journey": "journey\n  title Review\n  section Read\n    Open page: 5: User",
    "quadrant": "quadrantChart\n  x-axis Low --&gt; High\n  y-axis Low --&gt; High\n  A: [0.3, 0.6]",
    "git-graph": "gitGraph\n  commit\n  branch fix\n  commit\n  checkout main\n  merge fix",
    "architecture": "architecture-beta\n  service api(server)[API]\n  service db(database)[DB]\n  api:R --&gt; L:db",
    "radar": "radar-beta\n  axis a, b, c\n  curve one{1, 2, 3}",
}


# The page's longest scroller, the one its reader spends the scroll in.
READING_SCROLLER = (
    "[document.scrollingElement, ...document.querySelectorAll('*')]"
    ".filter((el) => el === document.scrollingElement ||"
    " /auto|scroll/.test(getComputedStyle(el).overflowY))"
    ".sort((a, b) => (b.scrollHeight - b.clientHeight) - (a.scrollHeight - a.clientHeight))[0]"
)
# Eight small steps down and back, from a third of the way in.
SCROLL_PASS = (30,) * 8 + (-30,) * 8


def in_each_scheme(page):
    """Put the page in each colour scheme in turn, yielding the scheme once its
    colours have landed."""
    for scheme in ("light", "dark"):
        page.emulate_media(color_scheme=scheme)
        # The scheme's colours land through transitions, shadow trees' included, such
        # as a search field's ground; read where they end.
        evaluate_probe(page, "finishMoving")
        yield scheme


def unread_syntax(page):
    """Code tokens the page paints too faint to read, each with the colour scheme it
    was read in."""
    return [
        (scheme, Finding.read(u))
        for scheme in in_each_scheme(page)
        for u in evaluate_probe(page, "unreadSyntax")
    ]


def axe_findings(page, skipped_rules=()):
    """Axe's report of the page's serious WCAG A/AA violations in each colour scheme
    that has any, read with the page's reading scroller at its top.

    Axe counts a target partly scrolled under a sticky header as obscured, and its
    sliver as a neighbour too close to the targets beside it, so a reading taken
    wherever an earlier journey left the scroll varies with that journey's timing.
    A reader scrolls such a target back into view, and at the top no sticky element
    covers the content beneath it."""
    page.evaluate(f"() => {{ {READING_SCROLLER}.scrollTop = 0; }}")
    rendered(page)
    findings = []
    for scheme in in_each_scheme(page):
        violations, report = serious_axe_violations(page, skipped_rules)
        if violations:
            findings.append(f"[{scheme}] {report}")
    return findings


def scroll_findings(page):
    """Scrolling a page writes to its DOM only where the scroll changed a state: which
    section is current, which row a key reaches. Nothing is rewritten with the value it
    already held (the browser fixture fails that on any page), and nothing is placed
    from scroll events, since what follows the scroll is laid out by the browser, which
    carries it with the scroll itself.

    Every write costs Chrome a repaint of the whole document while a highlight holds a
    range, which every page with a quoted comment does, so a write on every scroll event
    makes the scroll judder. The pass runs twice and the second is read: the first is
    where the pass's own arrivals happen, such as a margin row laid out as it comes
    into view. A page too short for the pass has nothing to read."""
    reach = page.evaluate(
        f"() => {{ const s = {READING_SCROLLER}; return s.scrollHeight - s.clientHeight; }}"
    )
    # From a third of the way in, the pass must reach its depth before the page ends.
    if reach < 1.5 * sum(step for step in SCROLL_PASS if step > 0):
        return []
    page.evaluate(
        f"reach => {{ {READING_SCROLLER}.scrollTop = Math.round(reach / 3); }}", reach
    )
    rendered(page)
    scroll_writes(page, SCROLL_PASS, READING_SCROLLER)
    return scroll_followers(
        scroll_writes(page, SCROLL_PASS, READING_SCROLLER), len(SCROLL_PASS)
    )


def rest_findings(page):
    """A page nobody touches writes nothing, asks for no frame, moves no focus, and runs
    no animation without end, in its own document or any it frames. Its clock still
    ticks, to read the server and age what it shows, and a tick that changed nothing
    writes nothing. A loop that keeps the page awake costs the reader's battery for as
    long as the tab stays open, and with a quoted comment on the page each write repaints
    the whole document.

    The reader has asked for reduced motion, which is when a page owes stillness: one who
    allows motion may be shown a page's own film playing itself (rust-sort's)."""
    return at_rest(page)


def has_open_thread(page):
    """Whether the page has a thread to open: its reading holds an open thread."""
    return bool(thread_reading.open_thread_count(page))


def left_to_leaf(key, command):
    """Whether the page leaves `key` to Leaf's `command`. A widget that takes the focus
    whenever nothing else has it may bind the key itself: S is Fleet's Sweep, and L puts
    off a paper in the screening example."""
    return lambda page: (
        page.evaluate("document.activeElement === document.body")
        or key in keyboard.available_commands(page).get(command, [])
    )


# Each surface a page-level key opens, by the keys that open it from the page, and whether
# the page has one for them to open: a page with no thread has no card. Escape
# unwinds any of them to the page (dom/keyboard/AGENTS.md); the ones Go-to opens take the
# most presses. A new surface joins by its keys.
SURFACES = {
    "anchored comment box": (["c"], None),
    "select mode": (["s"], left_to_leaf("s", "select.mode.open")),
    "page search": (["/"], None),
    "go-to": (["g"], None),
    "thread card": (["t"], has_open_thread),
    "threads view": (["g", "Shift+t"], None),
    "questions view": (["g", "Shift+q"], None),
    "page map": (["g", "Shift+p"], None),
    "versions menu": (["g", "Shift+v"], None),
    "draw mode": (["w"], left_to_leaf("w", "draw.mode.enter")),
    "design mode": (["l"], left_to_leaf("l", "design.mode.enter")),
    "command reference": (["?"], None),
}
# A surface whose keys change the page even where it fails to open, as `t` announces
# its walk, is open only where this reading finds it.
SHOWN = {"thread card": lambda page: render_check.focus_in_thread(page) is not None}
UNWIND = 3
# Round trips after the first that a leak reading takes, since the first may build what
# the surface keeps for next time: three, so a count that climbs on each of them is a
# leak rather than a late build. With two, CI read the feature gallery's command
# reference at 53,317, 53,352 and 53,353 nodes, a build finishing, as a leak.
LEAK_TRIPS = 3


def surface_findings(page, *, leaks=False):
    """Opening a surface from the page and closing it again returns the page the first
    round trip left. The first trip may build what the surface keeps for next time and
    leave what it changed on purpose, such as threads read or the last announcement; a
    later trip that leaves more is leaving something behind. Later trips preserve
    accessible content, control values, focus, caret, and layout.

    With `leaks`, each surface takes `LEAK_TRIPS` later trips, and a count of DOM nodes
    or listeners, invisible markers and detached cached nodes included, that climbs on
    every trip is a leak. The surfaces are the layer's own, so a leak shows on any page
    that offers them, and one page reads it (`test_closing_a_surface_leaks_nothing`).

    Each surface the page offers must open, so a key that stopped opening one fails
    here rather than passing for having left nothing behind. The keys start from the
    page, where a page's own script may have left the focus inside a sample.

    Nothing happens between one trip's close and the next trip's keys, so the reading
    a trip closes on is the next trip's starting point; only a surface's first trip
    reads whether it opened."""
    left_alone(page)

    def press(keys):
        for key in keys:
            page.keyboard.press(key)
            rendered(page)

    def unwind():
        for _ in range(UNWIND):
            page.keyboard.press("Escape")
            rendered(page)
        return reader_state(page)

    def round_to(home, keys):
        # A page that shows a thread's subject only once asked has the panel draw the
        # thread at one press and the page at the next, so a round is twice the threads.
        for _ in range(2 * thread_reading.open_thread_count(page) + 1 if home else 1):
            press(keys)
            opened = render_check.focused_thread(page)
            state = unwind()
            if home is None or opened == home:
                return state
        raise AssertionError(f"{'+'.join(keys)} never came back to thread {home}")

    def settled_state(reading):
        # The live region retains the last spoken command. A panel can mark a
        # message read after Go-to announces its routes, so its next announcement
        # correctly has different words even though the closed page is unchanged.
        # The announcement is still part of the opening check above.
        # The page's snapshot nests the region's lines deeper than its own does, so
        # they match without their indentation.
        stable = reading.copy()
        for line in page.locator(".lf-live").aria_snapshot(boxes=True).splitlines():
            said = next((kept for kept in stable if kept.strip() == line.strip()), None)
            if said is not None:
                stable.remove(said)
        return stable

    findings = []
    left = reader_state(page)
    for surface, (keys, door) in SURFACES.items():
        # Whether the page offers the surface where the user now is, since a widget that
        # holds the focus may have taken the key.
        if door and not door(page):
            continue
        press(keys)
        opened = reader_state(page) != left and SHOWN.get(surface, lambda _: True)(page)
        home = render_check.focused_thread(page)
        first = settled_state(left := unwind())
        if not opened:
            findings.append(f"{'+'.join(keys)} opened no {surface}")
            continue
        trips = [live_counts(page)] if leaks else []
        if home:
            # `t` goes on to the next thread at each press, and a page may show each in a
            # view of its own, so each trip goes round to one thread. The first press may
            # have built the view the thread then stands in, so the second names it.
            press(keys)
            home = render_check.focused_thread(page)
            unwind()
            first = settled_state(left := round_to(home, keys))
        for _ in range(LEAK_TRIPS if leaks else 1):
            left = round_to(home, keys)
            if leaks:
                trips.append(live_counts(page))
            if changes := state_changes(first, settled_state(left)):
                findings.append(
                    f"the {surface} closed again leaving\n" + "\n".join(changes[:12])
                )
                break
        if len(trips) == LEAK_TRIPS + 1:
            for what in trips[0]:
                held = [trip[what] for trip in trips]
                if all(later > earlier for earlier, later in itertools.pairwise(held)):
                    findings.append(
                        f"the {surface} leaks {what}: {held} after each round trip"
                    )
    return findings


# From the widest window the corpus is read at down to a phone's, crossing every
# breakpoint between them; a state that outlives its width is still there at the next
# step back.
RESIZE_PATH = (*range(1200, 439, -160), 440)


def resize_findings(page, path):
    """What a page says at a width depends on the width, not on the widths it passed
    through: a page taken through a resize and back says at each width on the way back
    what it said there on the way out, including accessible controls and their layout,
    after asking the document and every reading region to scroll to their start.
    Resize continuity can move each region's viewpoint independently; this journey
    resets those inputs after the resize has rendered and compares their actual
    positions too, since native scroll snapping can settle away from zero.
    Both ends are tried: a state written on the way down and one written on the
    way up are cleared by different widths, so each journey runs on a page opened at
    the end it starts from. Work a width brings near the window, such as a live
    sample's page, stays started at every other, so the journey starts it all first.

    Unlike a scroll, a resize lays the whole page out again and repaints it, so what it
    writes at each step costs nothing beside that; a write that restates what stood is
    failed wherever it happens (`write_watch.js`)."""
    assert page.viewport_size["width"] == path[0]

    def at_width(width):
        resized(page, width, 900)
        rendered(page)
        render_check.scroll_to_start(page)
        rendered(page)
        positions = render_check.scroll_positions(page)
        return [
            *reader_state(page),
            "scroll positions: " + json.dumps(positions, sort_keys=True),
        ]

    left_alone(page)
    start_near_work(page)
    # A sample can hold its child's growth while the reader sees the frame. Resizing
    # interrupts that reading and releases the held height; take the baseline after
    # that first release, so the return trip compares settled layouts at each width.
    resized(page, path[-1], 900)
    resized(page, path[0], 900)
    said = {width: at_width(width) for width in path}
    for width in path[-2::-1]:
        if changes := state_changes(said[width], at_width(width)):
            # Hand the page on at the width it opened at, as a whole journey does.
            resized(page, path[0], 900)
            return [
                f"opened at {path[0]}px, taken to {path[-1]}px and back to {width}px:\n"
                + "\n".join(changes[:12])
            ]
    return []


def untouched_resize_findings(page):
    """A page opened at its widest and scrolled by no one still shows its place, the
    words at its landing edge (readings/reading-place.js), once the window narrows to a phone's:
    continuity keeps the page's own place, and a region the narrowing carries into the
    page, as a page's own aside or a pane stacking under the one before, holds no place
    of the reader's to take the page to (features/version-continuity.js, `placeFor`). Read on a page of its
    own, since every other journey scrolls the page it reads."""
    assert page.viewport_size["width"] == RESIZE_PATH[0]
    rendered(page)
    if not render_check.note_place(page):
        return []
    resized(page, RESIZE_PATH[-1], 900)
    rendered(page)
    if render_check.place_shown(page):
        return []
    said = render_check.place_words(page)
    scrolled = page.evaluate("() => document.scrollingElement.scrollTop")
    return [
        (
            f"opened at {RESIZE_PATH[0]}px and scrolled by no one, narrowed to "
            f"{RESIZE_PATH[-1]}px: the page scrolled to {scrolled}px, away from its "
            f"place ({said})"
        )
    ]


# The words in the field holding the focus, found through the shadow trees on the way
# to it, or null where the focus is on no field; and each field's words that the page
# draws, found the same way.
FOCUSED_WORDS = """() => {
  let at = document.activeElement;
  while (at?.shadowRoot?.activeElement) at = at.shadowRoot.activeElement;
  if (!at?.matches('textarea, input, [contenteditable], leaf-text')) return null;
  return at.value ?? at.textContent;
}"""
SHOWN_WORDS = """() => {
  const found = [];
  const walk = (root) => {
    for (const node of root.querySelectorAll('*')) {
      if (node.matches('textarea, input, [contenteditable], leaf-text')
          && node.checkVisibility({ visibilityProperty: true }))
        found.push(node.value ?? node.textContent);
      if (node.shadowRoot) walk(node.shadowRoot);
    }
  };
  walk(document);
  return found;
}"""
# Every scroller the page holds sent to one end on both axes, remembering where each
# stood, or put back there.
SCROLL_ALL_TO = """(end) => {
  const scrolls = (el) => el === document.scrollingElement
    || /auto|scroll/.test(getComputedStyle(el).overflow);
  const scrollers = [document.scrollingElement, ...document.querySelectorAll('*')]
    .filter((el) => scrolls(el) && (el.scrollHeight > el.clientHeight + 1
      || el.scrollWidth > el.clientWidth + 1));
  window.__lfScrolledFrom = scrollers.map((el) => [el, el.scrollTop, el.scrollLeft]);
  for (const el of scrollers) {
    el.scrollTop = end === 'start' ? 0 : el.scrollHeight;
    el.scrollLeft = end === 'start' ? 0 : el.scrollWidth;
  }
}"""
SCROLL_ALL_BACK = """() => {
  for (const [el, top, left] of window.__lfScrolledFrom) {
    el.scrollTop = top;
    el.scrollLeft = left;
  }
}"""


def into_the_page(page):
    """Tab to a page control where `c` reaches Leaf's comment, by the keyboard's own
    reading, rather than the control's text or typeahead."""
    for _ in range(12):
        page.keyboard.press("Tab")
        rendered(page)
        if render_check.comments_on_item_here(page):
            return True
    return False


# Every box the user types into from the keyboard, by how they reach it: a comment on
# the item they stand at, the page's own comment, and a thread card's reply where the
# page has a thread to open. Each route takes the user from the page to where the
# box's keys apply and returns them, or nothing where the page offers no such box. A
# new box joins by its route.
TYPED_BOXES = {
    "comment on an item": lambda page: into_the_page(page) and ["c"],
    "comment on the page": lambda page: ["c"],
    "thread card reply": lambda page: has_open_thread(page) and ["t", "c"],
}
# A box another box's keys could reach instead, as `c` outside a thread opens the page's
# comment, is reached only where this reading finds the focus in it.
IN_BOX = {
    "thread card reply": lambda page: render_check.focus_in_thread(page) == "reply"
}


def typed_box_findings(page):
    """A box the user is typing in is still there, holding their words and the focus,
    after every scroller on the page has been sent to either end and back: scrolling is
    reading, and what the user wrote waits for them. The browser fixture fails a box
    that went away on the way even where it came back (`words_watch.js`).

    The boxes share one page. A user abandons each one before the next, deleting its
    words with keys and closing it with Escape, so it leaves no draft behind: a page
    comment's draft would otherwise come back in the next box `c` opens."""
    findings = []
    for box, route in TYPED_BOXES.items():
        left_alone(page)
        keys = route(page)
        if not keys:
            continue
        for key in keys:
            page.keyboard.press(key)
            rendered(page)
        if page.evaluate(FOCUSED_WORDS) is None or not IN_BOX.get(box, lambda _: True)(
            page
        ):
            findings.append(f"{'+'.join(keys)} put the user in no {box} to type in")
            continue
        words = f"Words for the {box}"
        page.keyboard.type(words)
        for end in ("end", "start"):
            page.evaluate(SCROLL_ALL_TO, end)
            scroll_settled(page)
            rendered(page)
            page.evaluate(SCROLL_ALL_BACK)
            scroll_settled(page)
            rendered(page)
            if words not in page.evaluate(SHOWN_WORDS):
                findings.append(f"the {box} scrolled to the {end} and back is gone")
            elif page.evaluate(FOCUSED_WORDS) != words:
                findings.append(
                    f"the {box} scrolled to the {end} and back lost the focus"
                )
            if findings:
                # Where the words went is unknown, so no later box starts clean.
                return findings
        page.keyboard.press("ControlOrMeta+a")
        page.keyboard.press("Backspace")
        assert page.evaluate(FOCUSED_WORDS) == "", f"the {box} kept its words"
        for _ in range(UNWIND):
            page.keyboard.press("Escape")
            rendered(page)
    return findings


def declared_tags(package: Path) -> list[str]:
    """The widget tags `package`'s own `registry.json` declares, if it has one."""
    registry = package / "registry.json"
    declared = json.loads(registry.read_text()) if registry.is_file() else {}
    return [name for name in declared if is_element_name(name)]


# Every widget tag declared by the base layer or a bundled package.
BUNDLED_WIDGET_TAGS = {
    tag for package in BUNDLED_PACKAGE_ROOTS for tag in declared_tags(package)
}


def unshown_key_findings(page, source):
    """Each command in a widget that declares context keys the page never shows, in the
    page and each Leaf document it frames. A worked example shows one state of its widget, and a command a widget
    declares only in another, such as a multiple-choice question's Done, goes unseen
    there; the corpus holds those states."""
    local = source.with_suffix(".page")
    tags = sorted({*BUNDLED_WIDGET_TAGS, *declared_tags(local)})
    findings = []
    for frame in page.frames:
        if not frame.evaluate(
            "() => !!document.querySelector('script[data-lf-entry]')"
        ):
            continue
        where = "" if frame == page.main_frame else f" in {urlsplit(frame.url).path}"
        findings += [
            f"<{command['tag']} id={command['id']!r}> {command['command']} declares "
            f"context keys and draws no key for it{where}"
            for command in evaluate_probe(frame, "unshownContextKeys", tags)
        ]
    return findings


def held_scroller_findings(page, source):
    """Each box in a widget that holds its own height and scrolls inside it, in the page
    and each Leaf document it frames. A widget is one a bundled package or the page's
    own package declares. A box the page or a Layout bounds on purpose declares
    `--lf-holds-height: 1`, as a workspace's panes do. `heldScrollers` writes the page,
    so it reads a page nothing reads again."""
    local = source.with_suffix(".page")
    tags = sorted({*BUNDLED_WIDGET_TAGS, *declared_tags(local)})
    findings = []
    for frame in page.frames:
        if not frame.evaluate(
            "() => !!document.querySelector('script[data-lf-entry]')"
        ):
            continue
        where = "" if frame == page.main_frame else f" in {urlsplit(frame.url).path}"
        findings += [
            f"<{box['tag']} id={box['id']!r}> {box['at']} holds {box['height']}px and "
            f"scrolls inside it{where}"
            for box in evaluate_probe(frame, "heldScrollers", tags)
        ]
    return findings


# Computed values, so a shorthand in one sheet and its longhands in the other read as
# one answer, and a var() and the length it resolves to are the same reading.
ORDER_SENSITIVE = (
    "display",
    "visibility",
    "position",
    "zIndex",
    "width",
    "height",
    "minWidth",
    "minHeight",
    "color",
    "backgroundColor",
    "borderTopColor",
    "borderTopWidth",
    "borderTopStyle",
    "borderTopLeftRadius",
    "boxShadow",
    "outlineColor",
    "outlineWidth",
    "fontFamily",
    "fontSize",
    "fontWeight",
    "lineHeight",
    "letterSpacing",
    "textAlign",
    "paddingTop",
    "paddingLeft",
    "opacity",
    "cursor",
    "resize",
)

COMPUTED_FACES = """([properties]) => {
    const faces = {};
    const counted = new Map();
    for (const element of document.querySelectorAll('body *')) {
        // getAttribute, because an SVG element's className is an SVGAnimatedString and
        // every one of them would key as the same element.
        const stem =
            element.tagName.toLowerCase() + '.' + (element.getAttribute('class') ?? '');
        const nth = (counted.get(stem) ?? 0) + 1;
        counted.set(stem, nth);
        const computed = getComputedStyle(element);
        faces[stem + '#' + nth] = properties.map((name) => computed[name]);
    }
    return faces;
}"""

RELOCATE_ADOPTED = """async () => {
    const rules = document.adoptedStyleSheets.flatMap((sheet) => [...sheet.cssRules]);
    // The page states its layer order in the first rule it loads (layer.py,
    // DOCUMENT_LAYER_ORDER). A copy standing first has to state it again, or the first layer
    // its own rules name becomes the lowest.
    const order = [...document.styleSheets].map((sheet) => sheet.cssRules[0])
        .find((rule) => rule instanceof CSSLayerStatementRule);
    const style = document.createElement('style');
    style.textContent = [order, ...rules].map((rule) => rule.cssText).join('\\n');
    // A copy: adoptedStyleSheets is a live array, so the assignment below would empty
    // the saved reference along with it.
    window.__lfAdopted = {sheets: [...document.adoptedStyleSheets], style};
    document.head.prepend(style);
    document.adoptedStyleSheets = [];
    await new Promise((settled) =>
        requestAnimationFrame(() => requestAnimationFrame(settled)));
    return {adopted: rules.length, linked: (style.sheet?.cssRules.length ?? 1) - 1};
}"""

RESTORE_ADOPTED = """async () => {
    const {sheets, style} = window.__lfAdopted;
    style.remove();
    document.adoptedStyleSheets = sheets;
    await new Promise((settled) =>
        requestAnimationFrame(() => requestAnimationFrame(settled)));
    return document.adoptedStyleSheets.length;
}"""


# The layer's own list of aims, read from the rule that floors them rather than copied
# here: a control joins the floor by joining that selector list, and the sweep below has
# to follow it there. The rule states both floors; a control that hangs a reach leaves
# the block floor to it, and one a flex or grid container could squeeze states it as
# padding.
AIM_FLOOR_RULE = "min-width: var(--lf-aim-floor); min-height: var(--lf-face-floor, var(--lf-aim-floor));"


def with_imports(sheet: Path) -> str:
    """`sheet` with each sheet it imports in the import's place."""
    return re.sub(
        r'@import "([^"]+)";',
        lambda imported: with_imports(sheet.parent / imported[1]),
        sheet.read_text(),
    )


def aim_selectors():
    sheet = with_imports(ASSETS / "shadow.css")
    rules = [
        rule
        for rule in tinycss2.parse_stylesheet(
            sheet, skip_comments=True, skip_whitespace=True
        )
        if rule.type == "qualified-rule"
        and " ".join(tinycss2.serialize(rule.content).split()) == AIM_FLOOR_RULE
    ]
    assert len(rules) == 1, f"{len(rules)} rules in shadow.css state the aim floor"
    return " ".join(tinycss2.serialize(rules[0].prelude).split())


# Everything an injected control still draws once the medium has taken the press away.
# `cursor` first, the hand being the plainest promise a page makes; the rest is the dress
# a control wears — a chip ground, a pill's corner, a border, a link's underline, a
# summary's marker. Colour is not read: a chip that is red is saying something, and what a
# control says is the other half of this bargain rather than this half. Every box
# inherits a list style, but only a list item, as a summary is, draws its marker.
PRINTED_OFFERS = """() => [...document.querySelectorAll('[data-lf-offer]')]
  .filter(n => n.checkVisibility() && n.getBoundingClientRect().width > 0)
  .map(n => {
    const s = getComputedStyle(n);
    return {
      what: (n.className || n.tagName).toString().trim().split(/\\s+/)[0],
      said: n.hasAttribute('data-lf-said'),
      pressable: [
        s.cursor === 'pointer' && 'a pointer hand',
        s.backgroundColor !== 'rgba(0, 0, 0, 0)' && 'a filled ground',
        parseFloat(s.borderTopLeftRadius) > 0 && 'a rounded corner',
        parseFloat(s.borderTopWidth) > 0 && 'a border',
        s.textDecorationLine.includes('underline') && 'an underline',
        s.display === 'list-item' && s.listStyleType !== 'none' && 'a marker',
      ].filter(Boolean),
    };
  })"""

# Each disclosure and whether the sheet shows its authored content. Injected controls
# may sit beside that content for keyboard order, but are intentionally absent on paper.
DISCLOSURES = """() => [...document.querySelectorAll('details')]
  .filter(d => !d.closest('.lf-chrome'))
  .map(d => ({
    open: d.open,
    displayed: d.checkVisibility(),
    summary: (d.querySelector('summary')?.textContent || '').trim().slice(0, 40),
    // What a disclosure holds is its content, a widget's generated words included,
    // and not the runtime's apparatus, which paper drops. An authored output
    // placeholder that is explicitly hidden has no paper reading. A `display:
    // contents` child draws no box of its own, so checkVisibility() is false for
    // it even when its children show; it is read by what it holds.
    shown: (function shown(parent) {
      return [...parent.children].filter(c =>
        !c.matches('summary, script, style, template, .lf-ui') && !c.hidden)
        .every(c => getComputedStyle(c).display === 'contents'
          ? shown(c) : c.checkVisibility());
    })(d),
  }))"""


def adopted_sheet_findings(page):
    """The runtime's sheets are adopted, so they cascade after base.css and after every
    package theme concatenated onto it. That position is an accident of how they are
    delivered, and a rule that wins by it beats the page's own rule at equal specificity
    — a default outranking the thing it is a default for. Nothing catches that, because
    no test and no browser gate can read a rule that never applied: .lf-ui's face stated
    there would draw .lf-ref at 14px ink where its own rule asks for 11.5px muted, and
    .lf-margin-more's ink would never reach the `…` it is written for.

    So the same rules are served from a stylesheet standing first in the head instead.
    Specificity does not change, so every computed value that moves was decided by sheet
    order alone. Zero of them is the contract: what the runtime lays over the page has
    to beat page and widget alike, and it must do that on its selectors rather than on
    where it is delivered. The chrome's guard (styles/chrome-guard.css) is the one rule
    built to win by delivery: it rolls back a page rule of its own weight by standing
    after it.

    Layer order is the one other thing the move could reverse. A module sheet adopted
    first names `lf-base` before chrome.css names `lf-reset`, so the copy opens with the
    statement the page's first sheet makes (`@layer lf-reset, lf-base, lf-layouts`). An
    anonymous layer base.css opens meets nothing here: every rule in it asks for a body
    without `data-lf-presented` or `data-lf-upgraded`, and open_page has waited for both.

    A tie shows only where both rules meet one element, so this reads the corpus."""
    page.evaluate("() => document.getAnimations().forEach((one) => one.pause())")
    adopted = page.evaluate(COMPUTED_FACES, [list(ORDER_SENSITIVE)])
    rules = page.evaluate(RELOCATE_ADOPTED)
    assert rules["adopted"] and rules["adopted"] == rules["linked"], (
        f"{rules['adopted']} adopted rules became {rules['linked']} linked ones,"
        " so the comparison below is between a page and itself"
    )
    linked = page.evaluate(COMPUTED_FACES, [list(ORDER_SENSITIVE)])
    # Put the sheets back. The corpus is still going about its business — the
    # gallery builds a replay frame, a pulse reaches its next step — and those
    # values move whatever this test does to the cascade. A value the sheet's
    # position decided comes back when the position does; one the page moved by
    # itself stays where it went.
    assert page.evaluate(RESTORE_ADOPTED), "the sheets were not put back"
    restored = page.evaluate(COMPUTED_FACES, [list(ORDER_SENSITIVE)])

    assert len(adopted) > 1000, f"only {len(adopted)} elements read from the corpus"
    decided = []
    for key in adopted.keys() & linked.keys() & restored.keys():
        moved = [
            f"{ORDER_SENSITIVE[at]} {was} -> {now}"
            for at, (was, now, back) in enumerate(
                zip(adopted[key], linked[key], restored[key], strict=True)
            )
            if was != now and back == was
        ]
        if moved:
            decided.append(f"{key}: {', '.join(moved)}")
    if not decided:
        return []
    return [
        f"{len(decided)} of {len(adopted)} elements are drawn by the adopted sheet's"
        " position rather than by its selectors:\n" + "\n".join(sorted(decided)[:20])
    ]


def short_aim_findings(page):
    """One floor, and it has to reach the page as well as the chrome.

    The rule naming Leaf's aims inside chrome.css's `@scope` would floor the controls in
    the runtime's own chrome and nothing else: under a finger, the page's buttons and
    its margin entries would stand below 44px while those inside the chrome were
    correct. Stated in shadow.css it reaches the document, the
    chrome, and the declared widget trees alike.

    Reach is only half of it. The floor is one rule at each control's own weight, so any
    rule that states a minimum of its own for one of these outranks it — and a package's
    38px button or the chrome's 28px step is shorter than a finger. Those fold the floor
    in with max(), and this sweep is what says they did: it reads the layer's selector
    list, then measures every visible control, with any reach it hangs past its box,
    under an emulated finger."""
    return _short_aims(page, every_tab=False)


def short_aim_findings_in_every_tab(page):
    """The same floor, read as every tab opens it, wherever the page is sized.

    A page's own CSS can shrink a control under a narrow window's rules, and a tab's
    content stands in the layout only while that tab is open, so a reading of the first
    tab at desktop width would never meet a control that falls below the floor at a
    phone's width. Each tab, and each tab inside it, is opened once, and what that
    shows, its panel and the chrome, is read; the rest of the page was read before the
    first tab opened."""
    return _short_aims(page, every_tab=True)


NEXT_TAB = """(opened) => {
  // The last unopened tab in document order, so the tabs a tab opens, which stand
  // after it, are all opened before the strip they hang from goes on to its next tab.
  const tab = [...document.querySelectorAll('[role="tab"]')].findLast(
    (tab) =>
      !tab.closest('.lf-chrome') &&
      !tab.closest('[hidden]') &&
      tab.checkVisibility() &&
      !opened.includes(tab.getAttribute('aria-controls')),
  );
  return tab?.getAttribute('aria-controls') ?? null;
}"""


# Press the tab that opens a panel, or a sibling of it in its strip (`away`). Pressed by
# script: a strip that runs past a phone's width leaves tabs outside the window, and
# what is under test is the content the tab opens, not the strip's reach.
OPEN_TAB = """([id, away]) => {
  const tab = [...document.querySelectorAll('[role="tab"]')].find(
    (tab) => tab.getAttribute('aria-controls') === id,
  );
  const siblings = [...tab.parentElement.closest('.lf-tabstrip').querySelectorAll('[role="tab"]')];
  (away ? siblings.find((other) => other !== tab) : tab).click();
}"""


def _short_aims(page, *, every_tab):
    short, seen = {}, 0
    selectors = aim_selectors()

    def read(roots, where):
        nonlocal seen
        measured = aims.floored_aims.all(
            roots, {"selectors": selectors, "deadline": SERVED_TIMEOUT_MS}
        )
        assert measured["floor"] == 44, f"a finger asked for {measured['floor']}px"
        seen += measured["seen"]
        for found in measured["short"]:
            short.setdefault(found, []).append(where)

    with under_a_finger(page):
        read(page.locator(":root"), "first")
        opened = []
        while every_tab and (tab := page.evaluate(NEXT_TAB, opened)):
            opened.append(tab)

            def opening(tab=tab, away=False):
                page.evaluate(OPEN_TAB, [tab, away])
                rendered(page)

            def reopening(tab=tab):
                # Away to a sibling and back, which opens the tab afresh; what the
                # sibling's own opening raised is set aside with it.
                opening(tab, away=True)
                page.lf_resize_notices.clear()
                opening(tab)

            # Opening a tab hands the browser a block of new layout, and under load it
            # may say once that a ResizeObserver delivery was deferred.
            confirming_resize_notices(page, opening, reopening)
            # What the opening shows: the panel, and the chrome the runtime draws for
            # it, such as the margin's entries for what the panel holds.
            read(page.locator(f'[id="{tab}"], body > div.lf-chrome'), tab)
    assert seen > 30, f"only {seen} aims stood on the corpus"
    if not short:
        return []
    return [
        f"{len(short)} aims are smaller than 44px under a finger, of {seen} read:\n"
        + "\n".join(
            f"{found} (open on {', '.join(dict.fromkeys(tabs[:3]))})"
            for found, tabs in sorted(short.items())
        )
    ]


@contextmanager
def under_a_finger(page):
    """Show the page to a coarse pointer, as the aim floor's own rules read it."""
    cdp = devtools(page)
    cdp.send("Emulation.setTouchEmulationEnabled", {"enabled": True})
    try:
        assert page.evaluate("() => matchMedia('(pointer: coarse)').matches"), (
            "the touch emulation never reached Leaf's coarse-pointer rules"
        )
        yield
    finally:
        cdp.send("Emulation.setTouchEmulationEnabled", {"enabled": False})
        cdp.detach()


def pressable_paper_findings(page):
    """Nothing on a sheet is interactive, so nothing on it should look as though it is.

    Injected controls go on paper — but the ones whose label is the page speaking stay,
    because their words are the page's only statement of what they say, and they can
    come through still dressed as controls: the command hub's counts as filled pills
    with a pointer hand, its worktree heads with a disclosure marker, a decision's
    links underlined. The words are what data-lf-said
    keeps; the shape was never part of that bargain.

    A shut disclosure is the same fault from the other side — the words are in the
    document, nothing on the sheet says so, and there is no press to open it with. The
    layer prints a settled group's cards and an inactive tab's panel open; <details>
    puts content behind a gesture too, and printed shut it is a stub.

    Both readings are taken on screen first, and that half is what makes the print half
    mean anything: a corpus whose controls were bare and whose disclosures were open
    everywhere would pass the assertions below while proving nothing about the medium.
    """
    page.locator('[role="tab"][aria-controls="corpus-command-hub"]').click()
    expect(page.locator("#corpus-command-hub")).to_be_visible()
    on_screen = page.evaluate(PRINTED_OFFERS)
    assert sum(1 for offer in on_screen if offer["pressable"]) > 20, (
        f"the page draws almost nothing as pressable on screen, so paper taking it away "
        f"is not something this can see: {on_screen}"
    )
    shut = [d for d in page.evaluate(DISCLOSURES) if not d["open"]]
    assert len(shut) >= 3, f"the corpus has no shut disclosures to print: {shut}"
    assert not any(d["displayed"] and d["shown"] for d in shut), (
        f"the page shows what its shut disclosures hold before the medium changes: {shut}"
    )

    # Each switch waits out the rendering update it causes, so paper is read as a
    # laid-out sheet and the corpus is back on screen before the next reading. In the
    # update into print, Chromium 159 keeps some boxes' frame trim (rendered.css) at
    # its screen result although their parents' computed values no longer match it,
    # and corrects them only at the next style write on the root, which the runtime
    # makes while observers deliver. The boxes already delivered then resize and the
    # browser reports a ResizeObserver loop, so this round-trip's loop notices are set
    # aside; every other problem still reaches the fixture.
    outside = getattr(page, "lf_resize_notices", None)
    page.lf_resize_notices = []
    try:
        page.emulate_media(media="print")
        one_frame(page)
        printed = page.evaluate(PRINTED_OFFERS)
        # A disclosure omitted from paper altogether, such as a draft's edit history,
        # is not a visible summary concealing content from a reader of the sheet.
        on_paper = [
            d for d in page.evaluate(DISCLOSURES) if d["displayed"] and not d["open"]
        ]
        page.emulate_media(media="screen")
        one_frame(page)
    finally:
        page.lf_resize_notices = outside
    assert len(printed) >= 10, (
        f"paper kept {len(printed)} injected controls, which is too few for the "
        f"assertion below to be about the ones that speak"
    )
    assert on_paper, "no shut disclosure printed, so none was read on paper"
    dressed = [
        f"{offer['what']} still draws {', '.join(offer['pressable'])}"
        for offer in printed
        if offer["pressable"]
    ]
    findings = []
    if dressed:
        findings.append(
            f"{len(dressed)} of the {len(printed)} controls paper kept still promise "
            "a press nothing on a sheet can answer:\n  " + "\n  ".join(dressed)
        )
    if stubs := [d for d in on_paper if not d["shown"]]:
        findings.append(
            "a shut disclosure printed as a summary and a stub, with no press on the "
            f"sheet to open it: {stubs}"
        )
    return findings


FRAMED_TABLES_PAGE = leaf_page(
    "Framed tables",
    """
<h1 id="t">Checks</h1>
<table id="bare"><tr><th scope="row">Error rate</th><td><code>0.11%</code></td></tr></table>
<table id="allocated" data-width="wide"><tr><th>Session</th><td>9:00</td></tr></table>
<figure data-width="available">
<table id="figure-table"><tr><th>Session</th><td>9:00</td></tr></table>
<lf-group id="figure-asked" label="Which session ends?">
<h2 id="figure-asked-h">Which session ends?</h2>
<table id="figure-asked-table"><tr><th>Session</th><td>17:00</td></tr></table>
<lf-options id="figure-asked-choice">
<lf-option id="figure-asked-early" label="Early"><strong>Early</strong> End it at 16:00.</lf-option>
<lf-option id="figure-asked-late" label="Late"><strong>Late</strong> End it at 18:00.</lf-option>
</lf-options>
</lf-group>
</figure>
<lf-group id="asked" label="Which session moves?">
<h2 id="asked-h">Which session moves?</h2>
<table id="asked-table"><tr><th>Session</th><td>9:00</td></tr></table>
<lf-options id="asked-choice">
<lf-option id="asked-early" label="Early"><strong>Early</strong> Move it to 8:00.</lf-option>
<lf-option id="asked-late" label="Late"><strong>Late</strong> Move it to 10:00.</lf-option>
</lf-options>
</lf-group>
<section id="checks">
<h2>Checks</h2>
<table id="framed"><thead><tr><th>Check</th><th>Observed</th></tr></thead>
<tbody><tr><th scope="row">Error rate</th><td><code>0.11%</code> / below <code>0.50%</code></td></tr></tbody></table>
</section>
<section id="wide-checks">
<h2>Sessions</h2>
<table id="wide-framed"><tr>{cells}</tr></table>
</section>
""".format(cells="".join(f"<td>value_number_{i}</td>" for i in range(10))),
)


def _added(page: str) -> str:
    """What a LONG_PAGE variant adds at the end of its main."""
    head, tail = LONG_PAGE.split("</main>")
    return page.removeprefix(head).removesuffix("</main>" + tail)
