"""Compare Leaf's marks by the questions a reader asks on one sample.
`placement marks` puts a few marks on many kinds of box.

    uv run leaf-dev marks [--base [REF]]

Each row in `GROUPS` puts related states side by side. Keep different routes even
when their captures look identical: a change may break just one of them. Frame the
same part of the box across a comparison, including the mark the row asks about.

Each tile stands on a copy of the sample of its own, seeded with the comments it needs
(`SEEDS`), since a reader's input leaves the page changed for whatever comes after it:
a Tab onto an option or an Alt-click on a paragraph reads its thread, which takes the
thread's unread dot away. The copy is served from this working tree, and with `--base`
from the merge base with `main` (or REF) too (`leaf_dev.arms`), and `leaf_dev.visits`
opens it in a fresh tab at 2x in the light scheme and runs the tile's drive, the
reader's input and anything the agent does, such as starting work on a comment or
stamping a revision to compare. Each capture is cut to `TILE`, held `PAD` outside the
box at the edge the tile names, so a mark standing outside its box shows whole.

It writes `.tmp/marks-gallery/report/index.html`, a Leaf page of the tiles under their
groups' headings, each saying what the reader did and which mark shows. With `--base`,
the page links to each changed tile. Each keeps its current capture in the row and
opens a comparison with the base beneath it. Each run rewrites the page, so a running
`--user` preview of it shows the new run as a revision; each run's captures stay in
their own directory under `.tmp/marks-gallery/`. A tile that fails on an arm says why
in its place, and the command then fails once the page is written. It prints the page's
path and the command that previews it. Add a tile for a mark the gallery lacks: a line
in `GROUPS`, a drive for its state, and a seed if its comments differ.
"""

import json
import os
import shutil
import tempfile
import traceback
from collections.abc import Callable
from dataclasses import dataclass
from html import escape
from io import BytesIO
from pathlib import Path

import click
from PIL import Image
from playwright.sync_api import Page, expect

from leaf.source.render_probes import wait_until_ready
from leaf_dev import ROOT, gallery
from leaf_dev.arms import Arm, base_option, choose_arms, run_directory
from leaf_dev.browser import (
    WINDOWS,
    go_to_threads,
    headless_shell,
    linux_font_environment,
    screenshot,
    settle,
)
from leaf_dev.serving import PageClient, served_page
from leaf_dev.states import State, as_agent, keyboard_modality, more_menu, watched
from leaf_dev.visits import Visit, said, visits

OUT = ROOT / ".tmp" / "marks-gallery"
# The page every run rewrites, so a preview of it follows each run as a revision.
REPORT = OUT / "report"
SOURCE = ROOT / "examples" / "heat-loss.html"
WINDOW = WINDOWS["macbook"]
# Device pixels per CSS pixel, so a one-pixel bracket reads in the gallery.
SCALE = 2
# Every tile's size in CSS pixels, and how far outside its box it starts: room for the
# widest mark outside a box, a region's gap and its ring, with words around it.
TILE = (360, 110)
PAD = 32
# Where the pointer rests after an input: the window's left edge, over no box.
REST = (5, 450)

PARAGRAPH = "#heat-fabric-note"
PARAGRAPH_MARKER = '[data-lf-margin-for="heat-fabric-note"] .lf-margin-marker'
QUESTION = "#heat-first-decision"
OPTIONS = "#heat-first"
OPTION = "#heat-opt-hatch"
OPTION_MARKER = '[data-lf-margin-for="heat-opt-hatch"] .lf-margin-marker'
CARD = ".lf-margin-preview-card:visible"
COMMENT_BOX = ".lf-anchored-comment-box"
POINTED_ROW = ".lf-fp-thread.lf-mark-hover"
# The words the revised copy rewords, and those a draft on words selects.
REWORDED = "not the savings a finished job will achieve"
DRAFTED = "a finished job will achieve"


def comment(id: str, text: str, **anchor: str) -> dict:
    """The agent's comment `id`, on the element or the quote `anchor` names."""
    return {
        "kind": "comment",
        "author": "agent",
        "agent": "Claude",
        "session": "marks",
        "revision": 1,
        "id": id,
        "text": text,
        "anchor": anchor,
    }


ON_OPTIONS = comment(
    "on-options",
    "The hatch quote assumes the installer's March slot holds.",
    element="heat-first",
)
ON_PARAGRAPH = comment(
    "on-paragraph",
    "This paragraph counts the bay window's frame with its glass.",
    element="heat-fabric-note",
)
ON_WORDS = comment(
    "on-words",
    "A 20°C difference is a cold-week figure, not a seasonal average.",
    quote="20°C difference between inside and outside",
)
ON_OPTION = comment(
    "on-option", "The hatch quote is from March.", element="heat-opt-hatch"
)
CHOSE = {
    "kind": "action",
    "id": "chose-hatch",
    "author": "user",
    "revision": 1,
    "widget": "heat-first",
    "verb": "choose",
    "detail": {"value": ["heat-opt-hatch"]},
    "answered": True,
}


# The events each tile's copy of the sample starts with, by name.
SEEDS = {
    "comments": (ON_OPTIONS, ON_PARAGRAPH),
    "words": (ON_OPTIONS, ON_WORDS),
    "chosen": (ON_OPTIONS, ON_OPTION, CHOSE),
    "none": (),
}


def scrolled(page: Page, selector: str, block: str = "center", room: int = 0) -> None:
    """Scroll `selector` to `block` of the window, `room` CSS pixels lower."""
    page.locator(selector).first.evaluate(
        "(el, [block, room]) => {"
        " el.scrollIntoView({block, behavior: 'instant'}); scrollBy(0, -room); }",
        [block, room],
    )
    settle(page)


def away(page: Page) -> None:
    page.mouse.move(*REST)
    settle(page)


def point(page: Page, selector: str) -> None:
    """Rest the pointer over `selector`'s words, left of its middle."""
    box = page.locator(selector).bounding_box()
    assert box is not None
    page.mouse.move(box["x"] + 200, box["y"] + box["height"] / 2)


def within(page: Page, selector: str) -> None:
    """Wait for focus to stand in `selector`, its shadow trees included."""
    page.wait_for_function(
        "(s) => !!document.querySelector(s)?.matches(':focus-within')", arg=selector
    )


def marked(page: Page, selector: str, attribute: str) -> None:
    page.locator(f"{selector}[{attribute}]").wait_for()


def card_open(page: Page) -> None:
    page.locator(CARD).wait_for()


def alt_click(page: Page, selector: str) -> None:
    """Open the comment box on `selector` with an Alt-click, focus in its field."""
    point(page, selector)
    page.keyboard.down("Alt")
    marked(page, selector, "data-lf-aimed")
    page.mouse.down()
    page.mouse.up()
    page.keyboard.up("Alt")
    within(page, COMMENT_BOX)


def drag(page: Page, start: tuple[float, float], end: tuple[float, float]) -> None:
    """Select the words between `start` and `end` with the mouse."""
    page.mouse.move(*start)
    page.mouse.down()
    page.mouse.move(*end, steps=10)
    page.mouse.up()
    page.wait_for_function("() => getSelection().toString().length > 0")


def at_rest(page: Page) -> None:
    scrolled(page, PARAGRAPH)


def question(page: Page) -> None:
    """`m` to the question, which waits on the user."""
    scrolled(page, QUESTION)
    page.keyboard.press("m")
    expect(page.locator(QUESTION)).to_be_focused()
    scrolled(page, QUESTION, "start", 60)


def option_by_tab(page: Page) -> None:
    scrolled(page, OPTIONS)
    page.keyboard.press("Tab")
    within(page, OPTION)
    scrolled(page, OPTIONS, "start", 120)


def thread_card(page: Page) -> None:
    """`m` then `t`, to the options' thread, whose card takes focus."""
    scrolled(page, QUESTION)
    page.keyboard.press("m")
    expect(page.locator(QUESTION)).to_be_focused()
    page.keyboard.press("t")
    card_open(page)
    within(page, ".lf-margin-preview")
    away(page)
    scrolled(page, OPTIONS, "start", 120)


def reply_field(page: Page) -> None:
    thread_card(page)
    page.keyboard.press("c")
    within(page, ".lf-margin-preview .lf-compose-field")


def row_pointed(page: Page, words: str = "This paragraph counts") -> None:
    """Threads open by `g` `T`, the pointer on the row whose thread says `words`."""
    scrolled(page, PARAGRAPH)
    go_to_threads(page)
    page.locator(".lf-fp-thread", has_text=words).first.hover()
    page.locator(POINTED_ROW).wait_for()


def marker_by_tab(page: Page) -> None:
    scrolled(page, PARAGRAPH)
    keyboard_modality(page)
    page.locator(PARAGRAPH_MARKER).first.focus()
    expect(page.locator(PARAGRAPH_MARKER).first).to_be_focused()


# The key hint that stands nearest `selector`'s top left corner, and the one the
# keyboard is on, by their codes.
NEAREST_HINT = """(selector) => {
  const at = document.querySelector(selector).getBoundingClientRect();
  const away = (hint) => {
    const box = hint.getBoundingClientRect();
    return Math.hypot(box.x - at.x, box.y - at.y);
  };
  return [...document.querySelectorAll('.lf-select-mode-hint')]
    .sort((one, other) => away(one) - away(other))[0]?.dataset.lfHintCode;
}"""
CURRENT_HINT = (
    "() => document.querySelector('.lf-select-mode-hint.lf-current')"
    "?.dataset.lfHintCode ?? null"
)


def select_hint(page: Page) -> None:
    """Select mode (`s`), then Tab until the keyboard is on the paragraph's hint."""
    scrolled(page, PARAGRAPH)
    page.keyboard.press("s")
    page.locator(".lf-select-mode-hint").first.wait_for()
    code = page.evaluate(NEAREST_HINT, PARAGRAPH)
    for _ in range(16):
        current = page.evaluate(CURRENT_HINT)
        if current == code:
            break
        page.keyboard.press("Tab")
        page.wait_for_function(f"(was) => ({CURRENT_HINT})() !== was", arg=current)
    else:
        raise AssertionError(f"Tab never reached the paragraph's hint {code}")
    scrolled(page, PARAGRAPH)


def paragraph_after_escape(page: Page) -> None:
    """An Alt-click on the paragraph, then Escape from the empty comment box."""
    scrolled(page, PARAGRAPH)
    alt_click(page, PARAGRAPH)
    page.keyboard.press("Escape")
    expect(page.locator(PARAGRAPH)).to_be_focused()
    away(page)


def versions_open(page: Page) -> None:
    more_menu(page)
    page.locator('.lf-fp-item[data-lf-row="versions"]').click()
    page.locator(".lf-fp-version").first.wait_for()
    away(page)


# Where search's current match starts, kept on the window to tell the next apart.
ACTIVE_MATCH = """() => {
  const range = [...(CSS.highlights.get('lf-search-active') ?? [])][0];
  return range && [range.startContainer, range.startOffset];
}"""


def search_match(page: Page) -> None:
    """Search (`/`) for "the", then Tab until the current match is in the paragraph."""
    page.keyboard.press("/")
    expect(page.get_by_role("searchbox", name="Search page text")).to_be_focused()
    page.keyboard.type("the")
    page.wait_for_function(f"() => !!({ACTIVE_MATCH})()")
    for _ in range(20):
        if page.evaluate(
            f"(s) => ({ACTIVE_MATCH})()[0].parentElement.closest(s) !== null",
            PARAGRAPH,
        ):
            break
        page.evaluate(f"() => {{ window.__lfMatch = ({ACTIVE_MATCH})(); }}")
        page.keyboard.press("Tab")
        page.wait_for_function(
            f"() => {{ const now = ({ACTIVE_MATCH})(), was = window.__lfMatch;"
            " return now[0] !== was[0] || now[1] !== was[1]; }"
        )
    else:
        raise AssertionError("no match of 'the' in the paragraph became current")
    scrolled(page, PARAGRAPH)


def thread_open(page: Page) -> None:
    """The paragraph's thread, opened from its margin marker."""
    scrolled(page, PARAGRAPH)
    page.locator(PARAGRAPH_MARKER).first.click()
    card_open(page)
    away(page)


def marker_pointed(page: Page) -> None:
    scrolled(page, PARAGRAPH)
    page.locator(PARAGRAPH_MARKER).first.hover()


def aimed(page: Page) -> None:
    scrolled(page, PARAGRAPH)
    point(page, PARAGRAPH)
    page.keyboard.down("Alt")
    marked(page, PARAGRAPH, "data-lf-aimed")


def select_aim(page: Page) -> None:
    scrolled(page, PARAGRAPH)
    page.keyboard.press("s")
    page.locator(".lf-select-mode-hint").first.wait_for()
    point(page, PARAGRAPH)
    marked(page, PARAGRAPH, "data-lf-aimed")


def design_aim(page: Page) -> None:
    scrolled(page, PARAGRAPH)
    page.keyboard.press("l")
    page.locator(".lf-legend-box").first.wait_for()
    point(page, PARAGRAPH)
    marked(page, PARAGRAPH, "data-lf-aimed")


def reaction_target(page: Page) -> None:
    """`m` to the question, `e` to raise its reactions, Tab onto the first."""
    question(page)
    page.keyboard.press("e")
    responses = '[data-lf-margin-entry-owner="responses"]'
    page.locator(responses).first.wait_for()
    page.keyboard.press("Tab")
    within(page, responses)


def pending(page: Page) -> None:
    """A comment typed in the box an Alt-click opens on the paragraph."""
    scrolled(page, PARAGRAPH)
    alt_click(page, PARAGRAPH)
    page.keyboard.type("Does this count the frame?")
    away(page)


def selected(page: Page) -> None:
    """The paragraph's words selected with the mouse."""
    scrolled(page, PARAGRAPH)
    box = page.locator(PARAGRAPH).bounding_box()
    assert box is not None
    drag(
        page,
        (box["x"] + 2, box["y"] + 12),
        (box["x"] + 420, box["y"] + box["height"] - 14),
    )


def words_pointed(page: Page) -> None:
    row_pointed(page, "A 20°C difference")


def words_draft(page: Page) -> None:
    """The words a finished job will achieve selected, `c`, and a comment typed."""
    scrolled(page, PARAGRAPH)
    ends = page.locator(PARAGRAPH).evaluate(
        """(el, words) => {
          const walker = document.createTreeWalker(el, NodeFilter.SHOW_TEXT);
          for (let node; (node = walker.nextNode()); ) {
            const at = node.data.indexOf(words);
            if (at < 0) continue;
            const range = document.createRange();
            range.setStart(node, at);
            range.setEnd(node, at + words.length);
            const rects = range.getClientRects();
            const first = rects[0], last = rects[rects.length - 1];
            return [[first.left + 1, first.top + first.height / 2],
                    [last.right - 1, last.top + last.height / 2]];
          }
        }""",
        DRAFTED,
    )
    drag(page, *ends)
    page.keyboard.press("c")
    within(page, COMMENT_BOX)
    page.keyboard.type("Is this the cold-week figure?")
    away(page)


def chosen(page: Page) -> None:
    scrolled(page, OPTION)


def chosen_open(page: Page) -> None:
    scrolled(page, OPTION)
    page.locator(OPTION_MARKER).first.click()
    card_open(page)
    away(page)


def at_work(page: Page) -> None:
    """The user's comment on the paragraph, which the agent says it is at work on."""
    asked = watched().post(
        {
            "kind": "comment",
            "attempt": "marks-gallery-at-work",
            "text": "Can this say what the 20°C assumes?",
            "anchor": {"element": "heat-fabric-note"},
        }
    )
    as_agent("task", "status", asked["id"], "running", "--text", "Rewording the note")
    page.locator(".lf-at-work-bar").wait_for()
    scrolled(page, PARAGRAPH)


def comparing(page: Page) -> None:
    """A revision rewording the paragraph's last clause, then Versions open and `v` to
    compare it with the version before."""
    source = served_page.get().directory / "index.html"
    text = source.read_text(encoding="utf-8")
    assert REWORDED in text, f"the sample no longer says {REWORDED!r}"
    source.write_text(
        text.replace(REWORDED, "not the savings a finished job will bring", 1),
        encoding="utf-8",
    )
    as_agent("page", "stamp", "--text", "Reworded the fabric note's last clause")
    wait_until_ready(page, PageClient(served_page.get().address).state())
    more_menu(page)
    page.locator('.lf-fp-item[data-lf-row="versions"]').click()
    page.locator(".lf-fp-version").first.wait_for()
    page.keyboard.press("v")
    page.locator(".lf-change-bar").first.wait_for()
    scrolled(page, PARAGRAPH)
    away(page)


def change_entry(page: Page) -> None:
    """Comparing versions, the keyboard on the paragraph's Change entry."""
    comparing(page)
    keyboard_modality(page)
    entry = page.locator(PARAGRAPH_MARKER).last
    entry.focus()
    expect(entry).to_be_focused()
    scrolled(page, PARAGRAPH)


@dataclass(frozen=True)
class Tile:
    """One state of the sample: `title` says what the reader did, `says` which mark
    shows. `drive` brings a fresh tab there, on a copy of the sample of its own that
    starts with the events `SEEDS` holds under `seed`. The capture is `TILE` cut `PAD`
    outside `box` at its `edge`, moved by `shift` CSS pixels."""

    name: str
    title: str
    says: str
    drive: Callable[[Page], None]
    box: str
    seed: str = "comments"
    edge: str = "left"
    shift: tuple[int, int] = (0, 0)


# A panel's row stands inside the panel, so its tile starts nearer it than `PAD`.
ROW = (8, 8)
GROUPS = (
    (
        "paragraph",
        "Where do my keys go?",
        "The ring marks focus. Violet marks a comment’s subject.",
        (
            Tile(
                "h-paragraph",
                "Escape from Comment",
                "Green ring around the paragraph",
                paragraph_after_escape,
                PARAGRAPH,
            ),
            Tile(
                "a-here",
                "Open the paragraph’s thread",
                "Violet brackets around the paragraph",
                thread_open,
                PARAGRAPH,
            ),
            Tile(
                "w-rest",
                "Commented words at rest",
                "Pale violet highlight on the phrase",
                at_rest,
                PARAGRAPH,
                shift=(190, 0),
                seed="words",
            ),
            Tile(
                "e-selection",
                "Select text in the browser",
                "Native selection over the words",
                selected,
                PARAGRAPH,
            ),
        ),
    ),
    (
        "choice",
        "What did I choose?",
        "The check stays when focus moves. Brackets can mark the list or one answer.",
        (
            Tile(
                "h-option",
                "Tab · unchosen, thread on list",
                "Focus inside the list’s brackets, with no check",
                option_by_tab,
                OPTION,
                edge="right",
            ),
            Tile(
                "c-tab",
                "Tab · chosen answer",
                "Check and green ring together",
                option_by_tab,
                OPTION,
                seed="chosen",
                edge="right",
            ),
            Tile(
                "c-chosen",
                "Saved answer at rest",
                "Check and tint without a ring",
                chosen,
                OPTION,
                seed="chosen",
                edge="right",
            ),
            Tile(
                "c-chosen-here",
                "Open the answer’s thread",
                "Check inside the thread’s brackets",
                chosen_open,
                OPTION,
                seed="chosen",
                edge="right",
            ),
        ),
    ),
    (
        "location",
        "Where am I?",
        "Only the question takes the keys. Its margin icon also turns green.",
        (
            Tile(
                "h-question",
                "Press m · question focused",
                "Focus ring on the question",
                question,
                QUESTION,
            ),
            Tile(
                "h-entry",
                "Same press, in the margin",
                "Thin green border on the matching icon",
                question,
                ".lf-margin-face[data-lf-target-selected]",
                shift=(-90, 0),
            ),
            Tile(
                "h-version",
                "Versions · displayed revision",
                "The row for the version on display",
                versions_open,
                '.lf-fp-version [aria-current="location"]',
                shift=ROW,
            ),
            Tile(
                "h-search",
                "Search · current match for “the”",
                "Green current match among yellow ones",
                search_match,
                PARAGRAPH,
            ),
        ),
    ),
    (
        "unread",
        "What’s unread?",
        "The blue dot stays through hover and keyboard focus.",
        (
            Tile(
                "e-marker",
                "Unread thread at rest",
                "Blue dot on the thread’s margin marker",
                at_rest,
                PARAGRAPH_MARKER,
                edge="right",
                shift=(0, -8),
            ),
            Tile(
                "a-trace",
                "Point at its marker",
                "Brackets on the paragraph beside the unread dot",
                marker_pointed,
                PARAGRAPH_MARKER,
                edge="right",
                shift=(0, -8),
            ),
            Tile(
                "h-marker",
                "Focus the marker",
                "Green ring and unread dot beside the brackets",
                marker_by_tab,
                PARAGRAPH_MARKER,
                edge="right",
                shift=(0, -8),
            ),
            Tile(
                "e-panel",
                "Look in the panel",
                "Unread dot beside the On Me count",
                at_rest,
                ".lf-fp-row:visible",
                edge="right",
                shift=(-8, 8),
            ),
        ),
    ),
    (
        "thread",
        "What does the thread refer to?",
        "A Threads row points to a whole paragraph or just the words in violet.",
        (
            Tile(
                "h-row",
                "Hover a focused Threads row",
                "Green ring and violet fill on the row",
                row_pointed,
                POINTED_ROW,
                shift=ROW,
            ),
            Tile(
                "a-hover",
                "Its paragraph on the page",
                "Brackets around the paragraph",
                row_pointed,
                PARAGRAPH,
            ),
            Tile(
                "w-pointed",
                "Point at a phrase’s row",
                "A stronger violet highlight on the words",
                words_pointed,
                PARAGRAPH,
                shift=(190, 0),
                seed="words",
            ),
            Tile(
                "w-here",
                "Open the phrase’s thread",
                "The same stronger highlight on the words",
                thread_open,
                PARAGRAPH,
                shift=(190, 0),
                seed="words",
            ),
        ),
    ),
    (
        "compose",
        "Am I reading or writing?",
        "The ring moves into the reply field. Violet also marks a draft’s subject.",
        (
            Tile(
                "h-card",
                "Press m, then t",
                "Green ring around the thread card",
                thread_card,
                CARD,
            ),
            Tile(
                "h-reply",
                "Press c in the card",
                "Green ring inside the reply field",
                reply_field,
                f"{CARD} .lf-compose-field",
            ),
            Tile(
                "a-pending",
                "Draft on a paragraph",
                "Violet brackets around the paragraph",
                pending,
                PARAGRAPH,
            ),
            Tile(
                "w-draft",
                "Draft on selected words",
                "Strong violet highlight on the words",
                words_draft,
                PARAGRAPH,
                shift=(120, 0),
                seed="words",
            ),
        ),
    ),
    (
        "aim",
        "Where would I comment?",
        "A tint previews the target. Hints and guides distinguish the modes.",
        (
            Tile(
                "a-aim",
                "Hold Alt over the paragraph",
                "Violet brackets and a pale fill",
                aimed,
                PARAGRAPH,
                shift=(0, -8),
            ),
            Tile(
                "a-select",
                "Point in Select",
                "Aimed paragraph beside letter hints",
                select_aim,
                PARAGRAPH,
                shift=(-32, -8),
            ),
            Tile(
                "a-design",
                "Point in Design",
                "Aimed paragraph with a label and guides",
                design_aim,
                PARAGRAPH,
                shift=(0, -16),
            ),
            Tile(
                "h-hint",
                "Press Tab in Select",
                "Green ring on the current letter hint",
                select_hint,
                PARAGRAPH,
                shift=(-32, -8),
            ),
        ),
    ),
    (
        "activity",
        "What changed?",
        "A bar marks work or a change. Grey brackets point to the subject.",
        (
            Tile(
                "e-work",
                "Agent working on the paragraph",
                "Blue bar beside the paragraph",
                at_work,
                ".lf-at-work-bar",
                shift=(-8, 0),
                seed="none",
            ),
            Tile(
                "e-change",
                "Compare versions",
                "Grey bar beside the changed paragraph",
                comparing,
                ".lf-change-bar",
                shift=(-8, 0),
                seed="none",
            ),
            Tile(
                "a-change",
                "Focus the change’s entry",
                "Grey brackets beside the change bar",
                change_entry,
                PARAGRAPH,
                shift=(-8, 0),
                seed="none",
            ),
            Tile(
                "a-action",
                "Focus a reaction · m, e, Tab",
                "A reaction has focus and its target has grey brackets",
                reaction_target,
                QUESTION,
                edge="right",
                shift=(70, 0),
            ),
        ),
    ),
)
TILES = tuple(tile for _, _, _, tiles in GROUPS for tile in tiles)


def cut(page: Page, tile: Tile, path: Path) -> None:
    """Save the tab's window cut to `tile`'s frame, kept inside the window."""
    box = page.locator(tile.box).first.bounding_box()
    if box is None:
        raise AssertionError(f"{tile.box} draws no box")
    width, height = TILE
    left = (
        box["x"] - PAD if tile.edge == "left" else box["x"] + box["width"] + PAD - width
    ) + tile.shift[0]
    top = box["y"] - PAD + tile.shift[1]
    left = round(SCALE * min(max(0, left), WINDOW.size[0] - width))
    top = round(SCALE * min(max(0, top), WINDOW.size[1] - height))
    with Image.open(BytesIO(screenshot(page))) as window:
        window.crop((left, top, left + SCALE * width, top + SCALE * height)).save(path)


def capture(browser, arms: dict[str, Arm], out: Path, scratch: Path):
    """Draw every tile on each arm, and return each arm's commit, its capture of each
    tile by name, and why each tile it couldn't draw failed."""
    commits: dict[str, str] = {}
    shots: dict[str, dict[str, Path]] = {arm: {} for arm in arms}
    failed: dict[str, dict[str, str]] = {arm: {} for arm in arms}
    seeds = {}
    for name, events in SEEDS.items():
        if events:
            seeds[name] = out / f"{name}.jsonl"
            seeds[name].write_text(
                "".join(json.dumps(event) + "\n" for event in events), encoding="utf-8"
            )
    for tile in TILES:

        def read(arm: str, visit: Visit, tile=tile) -> None:
            visit.doing = "read"
            cut(visit.page, tile, out / arm / f"{tile.name}.png")

        with visits(
            browser,
            arms,
            State(tile.name, str(SOURCE), tile.drive, window=WINDOW),
            SOURCE,
            scratch / tile.name,
            window=WINDOW,
            scheme="light",
            scale=SCALE,
            log=seeds.get(tile.seed),
            read=read,
        ) as each:
            for arm, visit in each:
                commits[arm] = visit.commit
                if visit.error:
                    failed[arm][tile.name] = f"{visit.doing}: {said(visit.error)}"
                    (out / arm / f"{tile.name}.traceback").write_text(
                        "".join(traceback.format_exception(visit.error))
                    )
                else:
                    shots[arm][tile.name] = out / arm / f"{tile.name}.png"
    return commits, shots, failed


STYLE = """<style>
  .marks {
    container-type: inline-size;
  }
  .marks section {
    display: grid;
    grid-template-columns: minmax(0, 1fr);
    gap: var(--lf-sp-3);
    align-items: start;
    max-inline-size: 104rem;
    margin-inline: auto;
    padding-block: var(--lf-sp-3);
    border-block-start: 1px solid var(--lf-rule);
  }
  .marks header {
    grid-column: 1 / -1;
  }
  .marks h2 {
    font: 650 1rem/1.25 var(--lf-sans);
    margin: 0;
  }
  .marks p, .marks figcaption {
    font: .875rem/1.35 var(--lf-sans);
    margin: var(--lf-sp-1) 0 0;
  }
  .marks p {
    color: var(--lf-muted);
  }
  .marks figure {
    min-inline-size: 0;
    margin: 0;
  }
  .marks figure > img {
    box-shadow: none;
    border-radius: 0;
    display: block;
    inline-size: 100%;
    block-size: auto;
  }
  @container (min-width: 31rem) {
    .marks section { grid-template-columns: repeat(2, minmax(0, 1fr)); }
  }
  @container (min-width: 53rem) {
    .marks section { grid-template-columns: repeat(4, minmax(0, 1fr)); }
  }
  @container (min-width: 66rem) {
    .marks section { grid-template-columns: 12rem repeat(4, minmax(0, 1fr)); }
    .marks header { grid-column: 1; }
  }
</style>"""


def report(commits, shots, failed) -> Path:
    """Write the page of every tile into REPORT, replacing the last run's, and return
    its path."""
    media = REPORT / "media"
    shutil.rmtree(media, ignore_errors=True)
    media.mkdir(parents=True)
    head, base = shots["head"], shots.get("base")
    changed, summary = gallery.compared((tile.name for tile in TILES), head, base)
    width, height = TILE

    def figure(tile: Tile) -> str:
        reasons = "".join(
            f"<p>Not drawn on {arm}: {escape(why)}</p>"
            for arm, why in ((arm, failed[arm].get(tile.name)) for arm in failed)
            if why
        )
        picture = ""
        comparison = ""
        if tile.name in head:
            after = gallery.media(media, head[tile.name].read_bytes())
            picture = (
                f'<img src="{after}" width="{width}" height="{height}"'
                f' alt="{escape(tile.says, quote=True)}">'
            )
            if base is not None and tile.name in changed and tile.name in base:
                before = gallery.media(media, base[tile.name].read_bytes())
                pair = gallery.shot(f"{tile.name}-shot", tile.says, before, after)
                comparison = (
                    f'<details id="{tile.name}-comparison">'
                    f"<summary>Changed · compare with base</summary>{pair}</details>"
                )
        return (
            f'<figure id="{tile.name}">{picture}'
            f"<figcaption>{escape(tile.title)}{comparison}{reasons}</figcaption></figure>"
        )

    sections = "\n".join(
        f'<section id="{group}"><header><h2>{escape(title)}</h2>'
        f"<p>{escape(lede)}</p></header>\n"
        + "\n".join(figure(tile) for tile in tiles)
        + "\n</section>"
        for group, title, lede, tiles in GROUPS
    )
    against = (
        "" if base is None else f" Compare changed tiles with {commits['base'][:10]}."
    )
    page = REPORT / "index.html"
    page.write_text(
        gallery.page(
            "Marks",
            "Compare focus, comments, choices and activity on one page.",
            f"""<header>
<h1>Marks</h1>
<p>Read across each row to compare marks on the heat-loss example.{against}</p>
{summary}
</header>
<div class="marks" data-width="available">{sections}</div>
<footer><p>Chromium at 2× in the light scheme · {commits["head"][:10]} ·
<code>uv run leaf-dev marks --base</code></p></footer>""",
            head=STYLE,
        ),
        encoding="utf-8",
    )
    return page


@click.command("marks")
@base_option()
def marks(base) -> None:
    """Compare marks on one sample, grouped by the questions a reader asks."""
    os.environ.update(linux_font_environment())
    out = run_directory(OUT)
    with tempfile.TemporaryDirectory(prefix="leaf-marks-") as built:
        scratch = Path(built)
        arms = choose_arms(base, scratch)
        for arm in arms:
            (out / arm).mkdir()
        with headless_shell() as browser:
            commits, shots, failed = capture(browser, arms, out, scratch)
    page = report(commits, shots, failed)
    for arm, reasons in failed.items():
        for name, why in reasons.items():
            click.echo(f"{name} {arm}: {why}", err=True)
    click.echo(page)
    click.echo(f"uv run leaf-dev preview --source {page} --slot marks-gallery --user")
    if any(failed.values()):
        raise click.ClickException(
            f"a tile failed; its traceback is beside its capture under {out}"
        )
