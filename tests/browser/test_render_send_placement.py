"""Where a comment stands before and after Send: the comment box the user types in, and
the thread card the sent comment becomes.

Each case is one gesture at one window size: words selected in a long paragraph, or an
element pointed at with ⌥-click. It types a comment, reads where the box stands,
presses Enter, and reads where the card stands once placed. The snapshot records the
effect rather than the pixels, in one document a reviewer reads as a scoreboard, so a
change of a few pixels records nothing and a change in where either goes records a
line:

- `expected`: the side the case is built to give both.
- `side`: where each stands relative to what it is about: `right`, `left`, `below` or
  `above`. Where the case allows more than one side and the surface took one of them,
  it records the case's `expected`: which of under and over has more room turns on the
  fonts a platform draws the page in, and the snapshot is read on more than one.
  `moves` still says whether the card took the box's side.
- `stands`: whether it stands where that side puts it: beside the block `level with
  the words`, or `clear of the block` under or over it, else how far off.
  The touch passage verifies either clear placement or a window-constrained frame
  when the paragraph and frame cannot fit together; font metrics can choose either.
- `moves`: how far the card stands from where the box stood, at the edge each holds
  (across, the edge the box stood by; down, the top, or the foot where the card stands
  above), bucketed `still` (the same place), `near` (a line or two) or `away`.

Each case also writes the pair it read to its test's `tmp_path/<case>.png`: the box as
the user typed in it on the left, the card on the right with the box's outline drawn
over it, so a move shows at a glance. After an intentional change, re-record and read
the diff beside those pictures:

  uv run pytest --regtest-reset -n0 tests/*/test_render_send_placement.py"""

import base64
import io
import json
import re
import sys
from itertools import pairwise
from pathlib import Path

import pytest
from interact_support import wait_for
from model_folds import leaf_page
from PIL import Image, ImageDraw
from playwright.sync_api import expect
from render_cases_interaction import HELD_EDGE, HOLD_MOTION
from render_harness import (
    FOLLOWER_MARK,
    SUBJECT_MARK,
    WORDS_RANGE,
    assert_follows_in_every_frame,
    compositor_trace,
    frame_image,
    hold_routes,
    holding,
    judge_watches,
    margins_laid_out,
    marked_tops,
    open_page,
    pane_scroll_behavior,
    regions_side_by_side,
    resized,
    scroll_settled,
    select,
    selection_field,
    sending,
    told,
    write,
)

from browser.margin import MARGIN_EDITOR_ROOTS, MARGIN_TEXT_LINES
from browser.threads import append_agent_reply
from leaf.agents import thread as thread_model
from leaf.log import event_log
from leaf.source.render_checks import rendered, wait_until_ready
from leaf_dev.browser import text_field

# One source line, so a phrase's offset in the source is its offset in the text node.
LONG = (
    "The workflows currently replace the Actions working tree with PR code after "
    "trusted setup, so cleanup then needs local-action paths repaired before the next "
    "job can run. Repository setup runs separately from the agent, and Claude and "
    "Codex have different sandbox and shutdown paths, which means every change to one "
    "has to be mirrored by hand in the other. The runner checkout stays fixed while "
    "repository code moves into a disposable clone, and a trusted supervisor controls "
    "the whole run: setup, agent execution, process shutdown, then output collection. "
    "Nothing the agent writes survives the run except the outputs the supervisor "
    "collects, and the supervisor alone decides which of those reach the pull request. "
    "The setup and shutdown changes below incorporate the last two discussions, and "
    "the self-hosted rollout is the remaining decision."
)

PAGE = leaf_page(
    "Send placement",
    f"""
<h1 id="title">Move the agent runs into one sandbox</h1>
<p id="lede">The workflow's checkout and separate setup step become one disposable
working copy and one sandboxed execution path.</p>
<p id="long">{LONG}</p>
<ol id="steps">
<li id="step-checkout">Change the workflows. In the review and mention templates,
remove the second checkout and the cleanup of restored local actions.</li>
<li id="step-workspace">Add workspace preparation, which resolves the pull request,
clones it, and writes the manifest the supervisor reads.</li>
<li id="step-runner">Keep one runner per job, so a failed run leaves nothing behind
for the next.</li>
</ol>
<p id="close">The rollout order and the checks that gate each step follow once the
plan is settled.</p>
<p>A page long enough to scroll, so the room under and over each target includes
the room the page can make by scrolling.</p>
<p>Each paragraph here is only there to give the page its length.</p>
<p>The cases read where the box and the card stand, never these words.</p>
<p>The last paragraph of the page.</p>
""",
)

COMMENT = "This step should say which runner it targets"

# How far apart two places are before they read as different, in CSS pixels: within
# `STILL` they are the same place, within `NEAR` a line or two apart.
STILL = 8
NEAR = 48

# The client rectangle of a phrase in the long paragraph.
PHRASE = """(words) => {
  const text = document.querySelector('#long').firstChild;
  const range = document.createRange();
  range.setStart(text, text.data.indexOf(words));
  range.setEnd(text, text.data.indexOf(words) + words.length);
  return range;
}"""


class Passage:
    """Words in the long paragraph, selected by dragging across them or, under a
    finger, by the platform's selection and a tap on the panel's field."""

    block = "#long"

    def __init__(self, words):
        self.words = words

    def open(self, page, touch):
        if touch:
            page.evaluate(
                f"""(words) => {{
                  getSelection().removeAllRanges();
                  getSelection().addRange(({PHRASE})(words));
                }}""",
                self.words,
            )
            selection_field(page).tap()
            return
        rect = self.line(page)
        y = rect["top"] + rect["height"] / 2
        select(page, (rect["left"] + 1, y), (rect["right"] - 1, y))
        page.locator(".lf-fab-input").click()

    def line(self, page):
        """Where the words stand now."""
        return page.evaluate(
            f"(words) => ({PHRASE})(words).getBoundingClientRect().toJSON()",
            self.words,
        )


class Element:
    """An element pointed at with ⌥-click, on its first line or, `from_foot`, that far
    over its last."""

    def __init__(self, block, from_foot=None):
        self.block = block
        self.from_foot = from_foot

    def open(self, page, touch):
        target = page.locator(self.block)
        y = (
            8
            if self.from_foot is None
            else target.bounding_box()["height"] - self.from_foot
        )
        target.click(modifiers=["Alt"], position={"x": 40, "y": y})

    def line(self, page):
        """Its top as the window shows it, which a scroll may have clipped, less the
        ring's room at the window's head."""
        return page.evaluate(
            """([selector, head]) => {
              const {left, top, right, bottom} = document.querySelector(selector)
                .getBoundingClientRect();
              return {left, top: Math.max(top, head), right, bottom};
            }""",
            [self.block, 8],
        )


FIRST_LINE = Passage("replace the Actions")
STEP = Element("#step-workspace")
# The long paragraph as a whole, pointed at on its last line.
TALL = Element("#long", from_foot=12)

# name: (window size, under a finger, what the comment is on, the side both should
# take, and optionally how the case differs: `top`, the fraction of the window's height
# its block's top is scrolled to, 0.4 unless it says; `again`, a thread already there,
# so its margin row stands before the box opens). One case per placement the solver
# chooses between, with passages and elements both represented, each on a window
# wider than the 640px phone floor: at or below it, Send opens the thread in the
# floating panel.
CASES = {
    "column-passage-first-line": ((1440, 900), False, FIRST_LINE, "right"),
    "column-element": ((1440, 900), False, STEP, "right"),
    # Room right of the paragraph for the box's minimum but not the card's.
    "laptop-passage": ((1300, 900), False, FIRST_LINE, "below or above"),
    "beside-element": ((1024, 900), False, STEP, "below or above"),
    # Touch also uses the room already shown; font wrapping may leave either side clear.
    "touch-passage": ((1024, 768), True, FIRST_LINE, "below or above"),
    # A block whose top the window has scrolled past.
    "beside-tall-element-clipped": (
        (1024, 500),
        False,
        TALL,
        "below or above",
        {"top": -0.3},
    ),
    "wide-passage-with-a-thread": (
        (1920, 1080),
        False,
        FIRST_LINE,
        "right",
        {"again": True},
    ),
}

SIDES = {
    "right-start": "right",
    "left-start": "left",
    "bottom-start": "below",
    "top-start": "above",
}

RECT = """(selector) => {
  const {left, top, right, bottom} = document.querySelector(selector)
    .getBoundingClientRect();
  return {left, top, right, bottom};
}"""


def wheel_back(page, scroller, distance):
    """Wheel `scroller` (the document where None) up by `distance` and wait for it to
    settle. `scroll_settled` reads a scroll not yet begun as settled, so the wait first
    sees the scroller leave the position it stood at; on a loaded runner the wheel's
    scroll can start after several still frames."""
    away = page.evaluate(SCROLL_TOP, scroller)
    page.mouse.wheel(0, -distance)
    page.wait_for_function(
        f"([selector, away]) => ({SCROLL_TOP})(selector) < away", arg=[scroller, away]
    )
    scroll_settled(page, scroller)


SCROLL_TOP = """selector =>
  (selector ? document.querySelector(selector) : document.scrollingElement).scrollTop"""


def first_slot(page, rect):
    """Where a comment box's card will stand its first message: the box's frame
    reserves the card's head line above it (`--lf-card-line`)."""
    return rect["top"] + page.evaluate(
        "parseFloat(getComputedStyle(document.querySelector('.lf-fab-bar'))"
        ".getPropertyValue('--lf-card-line'))"
    )


def first_message(page):
    """The top of the card's first message, as the card draws it."""
    return page.evaluate(
        "document.querySelector('.lf-margin-preview .lf-msg').getBoundingClientRect().top"
    )


def stands(side, rect, words, block, first):
    """Whether a box or card on `side` stands where that side puts it: beside the
    block, its first message, at `first`, level with the words' line; or under or over
    the block, clear of it."""
    if side in ("right", "left"):
        off = first - words["top"]
        if abs(off) <= STILL:
            return "level with the words"
        return f"{distance(off)} {'under' if off > 0 else 'over'} the words"
    off = (
        rect["top"] - block["bottom"]
        if side == "below"
        else block["top"] - rect["bottom"]
    )
    return (
        "clear of the block" if 0 <= off <= NEAR else f"{distance(off)} off the block"
    )


def distance(pixels):
    pixels = abs(pixels)
    return "still" if pixels <= STILL else "near" if pixels <= NEAR else "away"


def movement(box, card, side, inline):
    held = "bottom" if side == "above" else "top"
    across = card[inline] - box[inline]
    down = card[held] - box[held]
    return {
        "across": f"{distance(across)}{direction(across, 'right', 'left')}",
        "down": f"{distance(down)}{direction(down, 'down', 'up')}",
    }


def direction(pixels, positive, negative):
    if abs(pixels) <= STILL:
        return ""
    return f" {positive if pixels > 0 else negative}"


def picture(destination, before, after, box):
    """The box and the card side by side, the box's outline drawn over the card."""
    left = Image.open(io.BytesIO(before)).convert("RGB")
    right = Image.open(io.BytesIO(after)).convert("RGB")
    scale = right.width / left.width
    ImageDraw.Draw(right).rectangle(
        [box[edge] * scale for edge in ("left", "top", "right", "bottom")],
        outline=(220, 0, 0),
        width=3,
    )
    pair = Image.new("RGB", (left.width * 2 + 12, left.height), (220, 0, 0))
    pair.paste(left, (0, 0))
    pair.paste(right, (left.width + 12, 0))
    pair.save(destination)


def send_one(page, on, touch):
    """A thread on what the case's comment is on, its card put away."""
    on.open(page, touch)
    page.keyboard.insert_text("An earlier comment")
    page.keyboard.press("Enter")
    card = page.locator(".lf-margin-preview")
    expect(card).to_have_attribute("data-lf-thread-placement", re.compile(".+"))
    page.keyboard.press("Escape")
    page.mouse.click(4, 300)
    expect(card).to_be_hidden()
    rendered(page)


def sent(browser, serve, name, shots):
    """The case's reading: where the box stood with the comment typed, and where the
    card stands once the comment is sent, both in the page as it stood before Send."""
    size, touch, on, expected, *rest = CASES[name]
    differs = rest[0] if rest else {}
    context = browser.new_context(
        viewport={"width": size[0], "height": size[1]},
        reduced_motion="reduce",
        has_touch=touch,
        is_mobile=touch,
    )
    page = open_page(browser, serve(PAGE), context=context)
    if differs.get("again"):
        send_one(page, on, touch)
    page.locator(on.block).evaluate(
        "(el, at) => scrollTo(0, el.getBoundingClientRect().top + scrollY - innerHeight * at)",
        differs.get("top", 0.4),
    )
    rendered(page)
    on.open(page, touch)
    bar = page.locator(".lf-fab-bar")
    expect(bar).to_have_attribute("data-lf-placement", re.compile(".+"))
    page.keyboard.insert_text(COMMENT)
    rendered(page)
    box_side = SIDES[bar.get_attribute("data-lf-placement")]
    # Both placement readings describe the complete frame, including the reserved
    # rows around the editor. The glyph test below measures the painted words.
    box = page.evaluate(RECT, ".lf-fab-bar")
    box_first = first_slot(page, box)
    inline = page.evaluate(HELD_EDGE)
    words, block = on.line(page), page.evaluate(RECT, on.block)
    touch_room = None
    if name == "touch-passage":
        touch_room = page.evaluate("""async () => {
          const {commentBoundary, COMMENT_GAP} =
            await window.__lfOverlayApi();
          const {top, bottom, height} = commentBoundary();
          return {top, bottom, height, gap: COMMENT_GAP};
        }""")
    scrolled = page.evaluate("scrollY")
    before = page.screenshot()

    # A finger's Return starts a new line, so it sends with the box's own button.
    if touch:
        bar.get_by_role("button", name="Comment", exact=True).tap()
    else:
        page.keyboard.press("Enter")
    card = page.locator(".lf-margin-preview")
    expect(card, f"{name}: the sent comment opens its card").to_have_attribute(
        "data-lf-thread-placement", re.compile(".+")
    )
    expect(card).to_have_css("opacity", "1")
    rendered(page)
    card_side = card.get_attribute("data-lf-thread-placement")
    # A card that scrolled the page is read where it stands on the page the box stood on.
    carried = page.evaluate("scrollY") - scrolled
    if touch_room is not None:
        assert carried == 0, (
            "The touch handoff must keep the page and its boundary still"
        )
    placed = {
        edge: value + (carried if edge in ("top", "bottom") else 0)
        for edge, value in page.evaluate(RECT, ".lf-margin-preview").items()
    }
    picture(
        shots / f"{name}.png",
        before,
        page.screenshot(),
        {
            edge: value - (carried if edge in ("top", "bottom") else 0)
            for edge, value in box.items()
        },
    )

    def allowed(side):
        return expected if side in expected.split(" or ") else side

    def standing(side, rect, first):
        if touch_room is None:
            return stands(side, rect, words, block, first)
        assert side in ("above", "below"), side
        gap = (
            block["top"] - rect["bottom"]
            if side == "above"
            else rect["top"] - block["bottom"]
        )
        if gap < 0:
            # Typing never scrolls the page to make room, so a box that outgrew the
            # room shown on its side slid over the block only as far as the window's
            # edge required.
            limits = (block, rect, touch_room)
            edge = "top" if side == "above" else "bottom"
            assert rect[edge] == pytest.approx(touch_room[edge], abs=0.75), limits
        else:
            assert gap <= NEAR, (block, rect)
        return "clear or window-constrained"

    reading = {
        "expected": expected,
        "comment box": {
            "side": allowed(box_side),
            "stands": standing(box_side, box, box_first),
        },
        "thread card": {
            "side": allowed(card_side),
            "stands": standing(card_side, placed, first_message(page) + carried),
        },
        "moves": movement(box, placed, card_side, inline),
    }
    # Read, the case is over. A page left open while the later cases run sees its
    # message's age turn from "just now" to "1m ago", which is not what this test reads.
    # Its last frames, Send's included, are judged first, as a test's end judges them.
    judge_watches()
    context.close()
    return reading


@pytest.mark.parametrize(("route", "width"), [("pointer", 1000), ("search", 1650)])
def test_a_quoted_passage_keeps_its_inline_attachment_before_and_after_send(
    browser, serve, width, route
):
    """A wide block is clearance, not the passage's inline attachment. The editor
    and its sent card stand by the selected words while keeping that block clear."""
    page = open_page(
        browser,
        serve(
            leaf_page(
                "passage attachment",
                '<div><h1>Review the handler</h1><pre id="source"><code>'
                'const answer = {\n  decision: "Keep",\n  does: "Keep the active card",\n};'
                "</code></pre><p>The handler records the current decision.</p></div>",
                layout=None,
            )
        ),
    )
    page.set_viewport_size({"width": width, "height": 900})
    words = "Keep the active card"
    phrase = (
        """words => ("""
        + WORDS_RANGE
        + """)(document.querySelector('#source code'), words)
      .getBoundingClientRect().toJSON()"""
    )
    passage = page.evaluate(phrase, words)
    if route == "pointer":
        y = passage["top"] + passage["height"] / 2
        select(page, (passage["left"] + 1, y), (passage["right"] - 1, y))
    else:
        page.keyboard.press("/")
        page.keyboard.insert_text(words)
        page.keyboard.press("Enter")
    bar = page.locator(".lf-fab-bar")
    expect(bar).to_have_attribute("data-lf-placement", re.compile("(top|bottom)-start"))
    rendered(page)

    def attached(selector):
        rect = page.evaluate(RECT, selector)
        block = page.evaluate(RECT, "#source")
        assert rect["left"] == pytest.approx(passage["left"], abs=1)
        assert rect["bottom"] <= block["top"] or rect["top"] >= block["bottom"]
        return rect

    attached(".lf-fab-bar")
    page.locator(".lf-fab-input").click()
    page.keyboard.insert_text("Keep this meaning explicit.")
    rendered(page)
    before = attached(".lf-fab-bar")
    page.keyboard.press("Enter")
    card = page.locator(".lf-margin-preview")
    expect(card).to_have_css("opacity", "1")
    rendered(page)
    after = attached(".lf-margin-preview")
    assert after["left"] == pytest.approx(before["left"], abs=1)


def test_a_right_edge_passage_reopens_a_usable_card_without_moving_typing(
    browser, serve
):
    """A passage's column attaches the surface; it cannot shrink its usable frame.
    Send's frame adoption must not hide a different rule when that card reopens."""
    page = open_page(
        browser,
        serve(
            leaf_page(
                "right edge passage",
                '<div><h1>Review the note</h1><p id="edge">Needle</p>'
                "<p>Keep its thread usable.</p></div>",
                head="<style>main > div { max-inline-size: 19rem; }"
                " #edge { text-align: right; }</style>",
                layout=None,
            )
        ),
    )
    page.set_viewport_size({"width": 1024, "height": 900})
    page.keyboard.press("/")
    page.keyboard.insert_text("Needle")
    page.keyboard.press("Enter")
    field = page.locator(".lf-fab-input")
    field.click()
    page.keyboard.insert_text("A note")
    rendered(page)
    before = page.evaluate(RECT, ".lf-fab-bar")
    page.keyboard.insert_text(" with enough words to widen and wrap. " * 5)
    rendered(page)
    after = page.evaluate(RECT, ".lf-fab-bar")
    assert after["left"] == pytest.approx(before["left"], abs=1)
    page.keyboard.press("Enter")
    expect(page.locator(".lf-margin-preview")).to_have_css("opacity", "1")
    expect(page.locator(".lf-margin-preview .lf-page-thread")).to_be_focused()
    page.keyboard.press("Escape")
    page.keyboard.press("Escape")
    expect(page.locator(".lf-margin-preview")).to_be_hidden()
    page.locator(".lf-margin-marker").click()
    rendered(page)
    card = page.evaluate(RECT, ".lf-margin-preview")
    boundary, minimum = page.evaluate("""async () => {
      const {commentBoundary, cardMinimum} =
        await window.__lfOverlayApi();
      const {left, right, width} = commentBoundary();
      return [{left, right, width}, cardMinimum()];
    }""")
    assert card["right"] - card["left"] >= min(minimum, boundary["width"]) - 1
    assert card["left"] >= boundary["left"] - 1
    assert card["right"] <= boundary["right"] + 1


# An answer that stands taller than it is wide in a card at its least width.
LONG_ANSWER = "The plan pins the runner to one image so every step builds alike. " * 9


def test_a_box_and_its_card_stay_slim_until_a_message_stands_taller_than_wide(
    browser, serve
):
    """Beside its text, the comment box and its card stand at the card's least width
    while no message stands taller than it is wide there, so Send opens the card in the
    box's rectangle, and a short answer and progress steps keep it, however long an
    earlier step that folds away. A long answer widens the card from its
    start as it arrives, carrying the card's controls, which the shift watch credits to
    the card's declaration (`permittedWidening`). Reopening stands the card between the
    same sides."""
    context = browser.new_context(
        viewport={"width": 1200, "height": 900}, reduced_motion="reduce"
    )
    page = open_page(browser, serve(PAGE), context=context)
    FIRST_LINE.open(page, False)
    expect(page.locator(".lf-fab-bar")).to_have_attribute(
        "data-lf-placement", re.compile(".+")
    )
    page.keyboard.insert_text("Keep the runner fixed.")
    rendered(page)
    frame = page.evaluate(RECT, ".lf-fab-bar")
    minimum = page.evaluate("async () => (await window.__lfOverlayApi()).cardMinimum()")
    assert frame["right"] - frame["left"] == pytest.approx(minimum, abs=0.5), frame
    page.keyboard.press("Enter")
    card = page.locator(".lf-margin-preview")
    expect(card).to_have_css("opacity", "1")
    rendered(page)
    sides = ("left", "right")
    sent = page.evaluate(RECT, ".lf-margin-preview")
    assert {side: sent[side] for side in sides} == pytest.approx(
        {side: frame[side] for side in sides}, abs=0.5
    ), (frame, sent)
    root = next(
        event
        for event in reversed(event_log.read_events(serve.page_dir))
        if event["kind"] == "comment"
    )["id"]
    append_agent_reply(serve.page_dir, root, "Checking which runner the plan pins.")
    address = {"parent": root, "responds": root}
    thread_model.post_reply(
        serve.page_dir,
        address,
        "Reading every workflow that checks out the runner, and each job it runs. " * 9,
        ephemeral=True,
    )
    thread_model.post_reply(
        serve.page_dir, address, "Reading the plan's last step.", ephemeral=True
    )
    told(page)
    expect(card.locator(".lf-thread-working-words")).to_have_text(
        "Reading the plan's last step"
    )
    rendered(page)
    short = page.evaluate(RECT, ".lf-margin-preview")
    assert {side: short[side] for side in sides} == pytest.approx(
        {side: sent[side] for side in sides}, abs=0.5
    ), (sent, short)
    append_agent_reply(
        serve.page_dir,
        root,
        LONG_ANSWER,
    )
    told(page)
    expect(card.locator(".lf-msg")).to_have_count(3)
    rendered(page)
    wide = page.evaluate(RECT, ".lf-margin-preview")
    assert wide["left"] == pytest.approx(sent["left"], abs=0.5), (sent, wide)
    assert wide["right"] > sent["right"] + 1, (sent, wide)
    page.keyboard.press("Escape")
    page.keyboard.press("Escape")
    expect(card).to_be_hidden()
    page.locator(".lf-margin-marker").click()
    expect(card).to_have_css("opacity", "1")
    rendered(page)
    reopened = page.evaluate(RECT, ".lf-margin-preview")
    assert {side: wide[side] for side in sides} == pytest.approx(
        {side: reopened[side] for side in sides}, abs=0.5
    ), (wide, reopened)


def test_a_long_answer_waits_to_widen_a_card_while_its_reply_is_written(browser, serve):
    """Over its words a card holds its foot, so news shows at once while the user
    writes a reply (`endNewsMoves`). A long answer arriving then leaves the card at its
    width, so nothing widens while they type, and their Send widens it. The window
    leaves the card room to rise for the answer below the window's top."""
    context = browser.new_context(
        viewport={"width": 1024, "height": 1000}, reduced_motion="reduce"
    )
    # The card over a passage stands over its paragraph. Paragraphs above it let the
    # page scroll it most of the way down the window, so the card rises within its room.
    filler = "<p>A paragraph above the passage, so the page can scroll it down.</p>"
    page = open_page(
        browser,
        serve(PAGE.replace('<p id="long">', filler * 20 + '<p id="long">', 1)),
        context=context,
    )
    page.locator(FIRST_LINE.block).evaluate(
        "el => scrollTo(0, el.getBoundingClientRect().top + scrollY - innerHeight * 0.85)"
    )
    rendered(page)
    assert page.locator(FIRST_LINE.block).evaluate(
        "el => el.getBoundingClientRect().top > innerHeight * 0.8"
    )
    FIRST_LINE.open(page, False)
    expect(page.locator(".lf-fab-bar")).to_have_attribute(
        "data-lf-placement", re.compile("top-start")
    )
    page.keyboard.insert_text("Keep the runner fixed.")
    page.keyboard.press("Enter")
    card = page.locator(".lf-margin-preview")
    expect(card).to_have_css("opacity", "1")
    rendered(page)
    sides = ("left", "right")
    sent = page.evaluate(RECT, ".lf-margin-preview")
    minimum = page.evaluate("async () => (await window.__lfOverlayApi()).cardMinimum()")
    assert sent["right"] - sent["left"] == pytest.approx(minimum, abs=0.5), sent
    root = next(
        event
        for event in reversed(event_log.read_events(serve.page_dir))
        if event["kind"] == "comment"
    )["id"]
    card.locator('leaf-text[name="reply"]').click()
    page.keyboard.insert_text("Which image?")
    append_agent_reply(
        serve.page_dir,
        root,
        LONG_ANSWER,
    )
    told(page)
    expect(card.locator(".lf-msg")).to_have_count(2)
    rendered(page)
    held = page.evaluate(RECT, ".lf-margin-preview")
    assert {side: held[side] for side in sides} == pytest.approx(
        {side: sent[side] for side in sides}, abs=0.5
    ), (sent, held)
    with sending(page, "reply"):
        page.keyboard.press("Enter")
    expect(card.locator(".lf-msg")).to_have_count(3)
    rendered(page)
    wide = page.evaluate(RECT, ".lf-margin-preview")
    assert wide["left"] == pytest.approx(sent["left"], abs=0.5), (sent, wide)
    assert wide["right"] > sent["right"] + 1, (sent, wide)


def test_a_box_widens_with_its_words_and_send_keeps_their_lines(browser, serve):
    """By its text the comment box is as wide as its words' longest line, from the
    card's least width to the measure: a first line widens it away from its start,
    words past the measure wrap there, and taking them out narrows it again. Send opens
    the card at the box's width, so the comment keeps the lines the box broke it
    into."""
    context = browser.new_context(
        viewport={"width": 1200, "height": 900}, reduced_motion="reduce"
    )
    page = open_page(
        browser, serve(PAGE), init_script=MARGIN_EDITOR_ROOTS, context=context
    )
    FIRST_LINE.open(page, False)
    expect(page.locator(".lf-fab-bar")).to_have_attribute(
        "data-lf-placement", re.compile(".+")
    )
    minimum = page.evaluate("async () => (await window.__lfOverlayApi()).cardMinimum()")
    measure = page.evaluate(MEASURE)

    def typed():
        rendered(page)
        return page.locator(".lf-fab-input").evaluate(
            "(box, read) => eval(read)(window.marginEditorRoots.get(box)"
            ".querySelector('.cm-content'))",
            MARGIN_TEXT_LINES,
        )

    def width(rect):
        return rect["right"] - rect["left"]

    empty = page.evaluate(RECT, ".lf-fab-bar")
    assert width(empty) == pytest.approx(minimum, abs=0.5), empty
    sentence = "Pin the runner to one image so every step builds alike."
    page.keyboard.insert_text(sentence)
    lines = typed()
    assert len(lines) == 1, lines
    wider = page.evaluate(RECT, ".lf-fab-bar")
    assert wider["left"] == pytest.approx(empty["left"], abs=0.5), (empty, wider)
    assert minimum + 1 < width(wider) < measure - 1, wider
    page.keyboard.insert_text(" Then a failed run leaves nothing behind for the next.")
    assert len(typed()) > 1
    full = page.evaluate(RECT, ".lf-fab-bar")
    assert full["left"] == pytest.approx(empty["left"], abs=0.5), (empty, full)
    assert width(full) == pytest.approx(measure, abs=0.5), full
    page.keyboard.press("ControlOrMeta+a")
    page.keyboard.insert_text(sentence)
    assert typed() == lines
    assert page.evaluate(RECT, ".lf-fab-bar") == pytest.approx(wider, abs=0.5)
    page.keyboard.press("Enter")
    card = page.locator(".lf-margin-preview")
    expect(card).to_have_css("opacity", "1")
    rendered(page)
    sent = page.evaluate(RECT, ".lf-margin-preview")
    sides = ("left", "right")
    assert {side: sent[side] for side in sides} == pytest.approx(
        {side: wider[side] for side in sides}, abs=0.5
    ), (wider, sent)
    shown = card.locator(".lf-msg-body").first.evaluate(MARGIN_TEXT_LINES)
    assert len(shown) == len(lines), (lines, shown)
    for line, was in zip(shown, lines, strict=True):
        assert line == pytest.approx(was, abs=0.5), (lines, shown)


# The measure the box and card widen to, in the page's pixels.
MEASURE = (
    "parseFloat(getComputedStyle(document.documentElement)"
    ".getPropertyValue('--lf-thread-card'))"
)


# A paragraph at the window's right edge, with room for the box only left of it.
EDGE_PAGE = leaf_page(
    "At the edge",
    '<p id="first" style="position: fixed; top: 160px; right: 24px; width: 360px">'
    "A short paragraph at the window's edge, with room to comment only left of it.</p>",
)


@pytest.mark.parametrize("posture", ["left", "under"])
def test_a_box_and_its_card_widen_away_from_the_edge_they_stand_by(
    browser, serve, posture
):
    """Beside its subject the box grows away from it. Under a whole element it
    grows from the element's left edge. Send and a long answer keep that edge."""
    if posture == "left":
        context = browser.new_context(
            viewport={"width": 1440, "height": 900}, reduced_motion="reduce"
        )
        page = open_page(browser, serve(EDGE_PAGE), context=context)
        subject = page.locator("#first")
        subject.click(modifiers=["Alt"])
        placement = re.compile("^left")
    else:
        context = browser.new_context(
            viewport={"width": 1024, "height": 600}, reduced_motion="reduce"
        )
        page = open_page(browser, serve(PAGE), context=context)
        subject = page.locator("#step-workspace")
        STEP.open(page, False)
        placement = re.compile("^(top|bottom)-start")
    expect(page.locator(".lf-fab-bar")).to_have_attribute(
        "data-lf-placement", placement
    )
    expect(page.locator(".lf-fab-bar leaf-text")).to_be_focused()
    rendered(page)
    minimum = page.evaluate("async () => (await window.__lfOverlayApi()).cardMinimum()")
    empty = page.evaluate(RECT, ".lf-fab-bar")
    assert empty["right"] - empty["left"] == pytest.approx(minimum, abs=0.5), empty
    edge = subject.bounding_box()
    if posture == "left":
        assert empty["right"] < edge["x"], (empty, edge)
    else:
        assert empty["left"] == pytest.approx(edge["x"], abs=0.5)
    page.keyboard.insert_text("Pin the runner to one image so every step builds alike.")
    rendered(page)
    wider = page.evaluate(RECT, ".lf-fab-bar")
    held = "right" if posture == "left" else "left"
    assert wider[held] == pytest.approx(empty[held], abs=0.5), (empty, wider)
    assert wider["right"] - wider["left"] > minimum + 1, (empty, wider)
    page.keyboard.press("Enter")
    expect(page.locator(".lf-margin-preview")).to_have_css("opacity", "1")
    rendered(page)
    sent = page.evaluate(RECT, ".lf-margin-preview")
    sides = ("left", "right")
    assert {side: sent[side] for side in sides} == pytest.approx(
        {side: wider[side] for side in sides}, abs=0.5
    ), (wider, sent)
    root = next(
        event
        for event in reversed(event_log.read_events(serve.page_dir))
        if event["kind"] == "comment"
    )["id"]
    # Taller than wide at the box's width, which its first line set past the least.
    append_agent_reply(serve.page_dir, root, LONG_ANSWER * 2)
    told(page)
    card = page.locator(".lf-margin-preview")
    expect(card.locator(".lf-msg")).to_have_count(2)
    rendered(page)
    wide = page.evaluate(RECT, ".lf-margin-preview")
    assert wide[held] == pytest.approx(sent[held], abs=0.5), (sent, wide)
    assert wide["right"] - wide["left"] > sent["right"] - sent["left"] + 1, (sent, wide)


def test_a_box_carried_by_its_grip_holds_its_left_edge_where_it_was_dropped(
    browser, serve
):
    """Carried by its grip, a box holds its left edge where it was dropped, whichever
    edge it stood by before, and widens away from it."""
    context = browser.new_context(
        viewport={"width": 1440, "height": 900}, reduced_motion="reduce"
    )
    page = open_page(browser, serve(EDGE_PAGE), context=context)
    page.locator("#first").click(modifiers=["Alt"])
    bar = page.locator(".lf-fab-bar")
    expect(bar).to_have_attribute("data-lf-placement", re.compile("^left"))
    expect(page.locator(".lf-fab-bar leaf-text")).to_be_focused()
    rendered(page)
    grip = page.locator(".lf-fab-bar > .lf-surface-grip").bounding_box()
    x, y = grip["x"] + grip["width"] / 2, grip["y"] + 2
    page.mouse.move(x, y)
    page.mouse.down()
    page.mouse.move(x - 55, y, steps=8)
    page.mouse.up()
    expect(page.locator(".lf-fab-bar leaf-text")).to_be_focused()
    rendered(page)
    dropped = page.evaluate(RECT, ".lf-fab-bar")
    page.keyboard.insert_text("Pin the runner to one image so every step builds alike.")
    rendered(page)
    typed = page.evaluate(RECT, ".lf-fab-bar")
    assert typed["left"] == pytest.approx(dropped["left"], abs=0.5), (dropped, typed)
    assert typed["right"] > dropped["right"] + 1, (dropped, typed)


@pytest.mark.parametrize("opened", ["in-the-pane", "in-the-page"])
def test_a_box_widening_in_a_pane_stays_in_the_pane_after_it_narrows(
    browser, serve, opened
):
    """A box widens inside the room its placement gave it, which a pane bounds. A
    pane narrowing beside a target that keeps its width gives the box less room, so
    it is placed again there, where it stands still, and its words widen it no
    further than the pane. That holds for a box opened while the page scrolled the
    pane's words, before a wider window gave the pane its own scroll."""
    source = leaf_page(
        "Comments in a pane",
        '<div id="split"><lf-pane id="notes" label="Notes"><div>'
        '<p id="short" style="width: 125px">Short words to comment on.</p>'
        '<div style="height: 1200px"></div></div></lf-pane>'
        # The pane beside it holds no words, which its move as the notes narrow would
        # carry without input.
        '<lf-pane id="other" label="Other"><div style="height: 400px"></div></lf-pane>'
        "</div>",
        head=regions_side_by_side("split", "950px 1fr"),
        layout="workspace",
    )
    context = browser.new_context(
        viewport={"width": 1440 if opened == "in-the-pane" else 700, "height": 900},
        reduced_motion="reduce",
    )
    page = open_page(browser, serve(source), context=context)
    pane_scroll_behavior(
        page, page.locator("#notes"), "bounded" if opened == "in-the-pane" else "flow"
    )
    page.locator("#short").click(modifiers=["Alt"])
    bar = page.locator(".lf-fab-bar")
    expect(bar).to_have_attribute("data-lf-placement", re.compile(".+"))
    expect(page.locator(".lf-fab-bar leaf-text")).to_be_focused()
    rendered(page)
    if opened == "in-the-page":
        resized(page, 1440, 900)
        pane_scroll_behavior(page, page.locator("#notes"), "bounded")
        rendered(page)
    stood = page.evaluate(RECT, ".lf-fab-bar")
    page.locator("#split").evaluate(
        "split => { split.style.gridTemplateColumns = '600px 1fr'; }"
    )
    rendered(page)
    assert page.evaluate(RECT, ".lf-fab-bar") == stood
    page.keyboard.insert_text(
        # One line, wider than the narrowed pane holds, narrower than the measure.
        "A first line that widens the box past what the narrowed pane holds"
    )
    rendered(page)
    box = page.evaluate(RECT, ".lf-fab-bar")
    pane = page.evaluate(RECT, "#notes > div")
    assert pane["left"] - 0.5 <= box["left"] and box["right"] <= pane["right"] + 0.5, (
        box,
        pane,
    )


def test_a_draft_that_scrolls_in_its_box_keeps_its_width_as_it_scrolls(browser, serve):
    """A draft long enough to scroll in its box stands at the measure. The editor draws
    only the lines near what the box shows, so a box as wide as the lines drawn widened
    as a wheel brought a long first line into view, and the field then scrolled back
    to its caret. At the measure, the wheel leaves the box's width and the field's
    scroll where it took them."""
    context = browser.new_context(
        viewport={"width": 1200, "height": 900}, reduced_motion="reduce"
    )
    page = open_page(browser, serve(PAGE), context=context)
    FIRST_LINE.open(page, False)
    expect(page.locator(".lf-fab-bar")).to_have_attribute(
        "data-lf-placement", re.compile(".+")
    )
    page.keyboard.insert_text(
        "A first line long enough to widen the box past its least width at once.\n"
        + "\n".join(f"Line {n}" for n in range(260))
    )
    rendered(page)
    field = page.locator(".lf-fab-input")
    assert field.evaluate("field => field.scrollTop > 0")
    stood = page.evaluate(RECT, ".lf-fab-bar")
    assert stood["right"] - stood["left"] == pytest.approx(
        page.evaluate(MEASURE), abs=0.5
    ), stood
    field.hover()
    page.mouse.wheel(0, -100_000)
    page.wait_for_function(
        "() => document.querySelector('.lf-fab-input').scrollTop === 0"
    )
    rendered(page)
    rendered(page)
    assert field.evaluate("field => field.scrollTop") == 0
    assert page.evaluate(RECT, ".lf-fab-bar") == pytest.approx(stood, abs=0.5)


def test_short_lines_keep_the_box_slim_and_send_widens_a_tall_comment_s_card(
    browser, serve
):
    """Short lines keep the comment box at the card's least width, however many are
    typed in it until they scroll there. Send opens the card at the measure from the
    box's start where the words stand taller than they are wide there."""
    context = browser.new_context(
        viewport={"width": 1200, "height": 900}, reduced_motion="reduce"
    )
    page = open_page(browser, serve(PAGE), context=context)
    FIRST_LINE.open(page, False)
    expect(page.locator(".lf-fab-bar")).to_have_attribute(
        "data-lf-placement", re.compile(".+")
    )
    minimum = page.evaluate("async () => (await window.__lfOverlayApi()).cardMinimum()")
    page.keyboard.insert_text("\n".join(f"Line {n}" for n in range(1, 19)))
    rendered(page)
    frame = page.evaluate(RECT, ".lf-fab-bar")
    assert frame["right"] - frame["left"] == pytest.approx(minimum, abs=0.5), frame
    page.keyboard.press("Enter")
    expect(page.locator(".lf-margin-preview")).to_have_css("opacity", "1")
    rendered(page)
    sent = page.evaluate(RECT, ".lf-margin-preview")
    assert sent["left"] == pytest.approx(frame["left"], abs=0.5), (frame, sent)
    assert sent["right"] > frame["right"] + 1, (frame, sent)


@pytest.mark.parametrize(
    "region,route",
    # Each scrolling arrangement once; the two routes alternate between them, since
    # both hand the same attachment to the same follower.
    [
        ("document", "target"),
        ("pane", "selection"),
        ("combined", "selection"),
        ("code", "target"),
        ("content", "selection"),
    ],
)
def test_a_wheel_return_attaches_the_comment_box_in_the_first_visible_frame(
    browser, serve, request, region, route
):
    """The first compositor frame showing the returned passage already attaches its box.

    Reading rectangles after the wheel forces layout and conceals the bad frame, so
    read Chrome's actual compositor screenshots. The initial passage rectangle, box
    height, side and gap supply the expected attachment independently of the return.
    """
    # Chrome 159 leaves a box placed by CSS anchoring out of the first frame that shows
    # its anchor again, on a plain page with no Leaf code too, and the regions it does
    # so in differ by platform (#6539). The mark is strict, so these cases fail again
    # once Chrome draws that frame.
    dropped = {"document", "code"} | ({"pane"} if sys.platform == "darwin" else set())
    if region in dropped and int(browser.version.split(".")[0]) >= 159:
        request.applymarker(
            pytest.mark.xfail(
                strict=True,
                reason="#6539: Chrome 159 drops an anchored box from the first returned frame",
            )
        )
    marker_style = f"""<style>
      #paint-target {{ background: {SUBJECT_MARK}; }}
      .lf-fab-bar {{ outline: 8px solid {FOLLOWER_MARK} !important; }}
    </style>"""
    if region == "combined":
        marker_style += (
            f"<style>#paint-target {{ outline:24px solid {SUBJECT_MARK} !important;"
            " outline-offset:0 !important; }</style>"
        )
    passage = '<p id="paint-target">The export keeps each tenant in an archive.</p>'
    if region == "document":
        source = leaf_page(
            "Compositor attachment",
            '<h1 id="title">Comments follow the passage</h1>'
            '<div style="height:650px"></div>'
            + passage
            + '<div style="height:1800px"></div>',
            head=marker_style,
        )
        size, wheel, scroller = (900, 600), 1500, None
    elif region == "combined":
        source = leaf_page(
            "Attachment through both scrolling ancestors",
            '<h1 id="title">Comments follow the passage</h1>'
            '<div style="height:650px"></div>'
            '<lf-pane id="paint-pane" label="Findings"><div>'
            '<div style="height:100px"></div>'
            + passage
            + '<div style="height:1800px"></div></div></lf-pane>'
            '<div style="height:2200px"></div>',
            head=marker_style
            + """<style>
              #paint-pane { width:450px; height:500px; display:flex; flex-direction:column; }
              #paint-pane > div { overflow:auto; flex:1; min-height:0; }
            </style>""",
        )
        size, wheel, scroller = (900, 700), 1200, "#paint-pane > div"
    elif region == "code":
        source = leaf_page(
            "Pointed rows own their attachment",
            '<h1>Comments follow the code row</h1><lf-code id="paint-code"><pre>'
            + "\n".join(f"row_{i} = {i}" for i in range(1, 65))
            + '</pre></lf-code><div style="height:800px"></div>',
            head=marker_style
            + f"""<style>
              #paint-code {{ display:block; width:420px; }}
              #paint-code .lf-code-source {{ height:240px; max-height:240px; overflow:auto; }}
              #paint-code .lf-code-line[data-lf-line="6"] {{ background:{SUBJECT_MARK} !important; }}
            </style>""",
        )
        size, wheel, scroller = (1200, 700), 900, "#paint-code .lf-code-source"
    elif region == "content":
        line = "More lines in this reading region.<br>"
        source = leaf_page(
            "Quoted text owns its inner scroll coordinate",
            '<h1>Comments follow the actual words</h1><p id="paint-target">'
            "The export keeps each tenant in an archive.<br>"
            + f"<span>{line}</span>" * 50
            + '</p><div style="height:1800px"></div>',
            head=marker_style
            + f"""<style>
              #paint-target {{ height:72px; overflow:auto; background:none; }}
              #paint-target::first-line {{ background:{SUBJECT_MARK}; }}
            </style>""",
        )
        size, wheel, scroller = (1200, 700), 1000, "#paint-target"
    else:
        source = leaf_page(
            "Compositor attachment in a pane",
            '<header><h1 id="title">Comments follow the passage</h1></header>'
            '<div id="paint-split"><lf-pane id="paint-pane" label="Findings"><div>'
            '<div style="height:180px"></div>'
            + passage
            + '<div style="height:1600px"></div></div></lf-pane>'
            '<lf-pane id="other-pane" label="Notes"><div><p>Notes.</p></div></lf-pane></div>',
            head=marker_style + regions_side_by_side("paint-split"),
            layout="workspace",
        )
        size, wheel, scroller = (1440, 600), 1200, "#paint-pane > div"
    page = open_page(
        browser,
        serve(source),
        init_script="""window.attachmentHistory = [];
          const identify = node => node instanceof Element
            ? {tag:node.localName, id:node.id, class:node.getAttribute('class')}
            : null;
          new MutationObserver(records => {
            const bar = document.querySelector('.lf-fab-bar');
            if (!bar) return;
            for (const record of records) {
              if (!(record.target instanceof Element)) continue;
              const moved = [...record.addedNodes, ...record.removedNodes]
                .some(node => node === bar || node.contains(bar));
              if (record.target !== bar && !record.target.contains(bar) && !moved)
                continue;
              attachmentHistory.push({at:performance.now(), kind:record.type,
                node:identify(record.target), name:record.attributeName,
                old:record.oldValue, style:record.target.getAttribute('style'),
                plane:record.target.getAttribute('data-lf-plane'), moved});
            }
          }).observe(document, {subtree:true, childList:true, attributes:true,
            attributeOldValue:true,
            attributeFilter:['style','data-lf-plane','data-lf-placement']});
          document.addEventListener('scroll', event => attachmentHistory.push({
            at:performance.now(), eventAt:event.timeStamp, kind:'scroll',
            node:identify(event.target)}), {capture:true, passive:true});
        """,
    )
    resized(page, *size)
    target = page.locator(
        '#paint-code .lf-code-line[data-lf-line="6"]'
        if region == "code"
        else "#paint-target"
    )
    if region == "document":
        target.evaluate(
            "node => scrollTo(0, node.getBoundingClientRect().top + scrollY - 400)"
        )
        rendered(page)
    elif region in ("pane", "combined"):
        pane_scroll_behavior(page, page.locator("#paint-pane"), "bounded")
    if region == "combined":
        page.locator("#paint-pane").evaluate(
            "node => scrollTo(0, node.getBoundingClientRect().top + scrollY - 100)"
        )
        rendered(page)
    if route == "target":
        target.click(modifiers=["Alt"], position={"x": 30, "y": 10})
    else:
        box = target.bounding_box()
        if region == "content":
            box = target.evaluate(
                "node => { const r=document.createRange(); r.selectNodeContents(node.firstChild); return r.getBoundingClientRect().toJSON(); }"
            )
        select(page, (box["x"] + 2, box["y"] + 10), (box["x"] + 150, box["y"] + 10))
        page.locator(".lf-fab-input").click()
    # Short enough to fit the room shown beside the passage: typing never scrolls a
    # region to make more, so a longer draft would slide over the passage instead.
    field = page.locator(".lf-fab-input")
    words = "Keep these words while the page leaves. " * 2
    write(field, words)
    expect(field).to_have_js_property("value", words)
    rendered(page)
    before_target = target.bounding_box()
    content_box = before_target
    if region == "content":
        before_target = target.evaluate(
            "node => { const r=document.createRange(); r.selectNodeContents(node.firstChild); return r.getBoundingClientRect().toJSON(); }"
        )
    before_box = page.locator(".lf-fab-bar").bounding_box()
    # These arrangements give the card no inline lane. It stands over the block
    # in the document and under it in the pane, the subject gap away. The bar's
    # content determines its height, but neither its measured spot nor any return
    # reading supplies the expected position.
    side = "top" if region == "document" else "right" if region == "code" else "bottom"
    assert (
        page.locator(".lf-fab-bar").get_attribute("data-lf-placement")
        == f"{side}-start"
    )
    expected_top = (
        before_target["y"] - 16 - before_box["height"]
        if side == "top"
        else before_target["y"] - 8
        if side == "right"
        else content_box["y"] + content_box["height"] + 16
    )
    assert abs(before_box["y"] - expected_top) <= 1, (before_target, before_box)
    # A thick outer marker distinguishes the target from pointed-state paint in
    # the nested arrangement; its outset is independent of the field position.
    marker_outset = (
        24
        * target.evaluate(
            "node => node.getBoundingClientRect().width / node.offsetWidth"
        )
        if region == "combined"
        else 0
    )
    expected_offset = expected_top - 8 - (before_target["y"] - marker_outset)

    with compositor_trace(page, ["benchmark", "blink.user_timing"]) as events:
        trace_clock = page.evaluate("""() => {
          performance.mark('leaf-wheel-trace-clock');
          return performance.now();
        }""")
        if region == "combined":
            page.mouse.move(880, 650)
            page.mouse.wheel(0, 350)
            scroll_settled(page)
        # The pointer wheels what scrolls, off the box, which stands outside the pane.
        mouse = (
            (before_target["x"] + 50, content_box["y"] + 35)
            if region in ("code", "content")
            else (120, 100)
            if region == "combined"
            else (120, before_target["y"] - 40)
            if region == "pane"
            else (100, 350)
        )
        page.mouse.move(*mouse)
        page.mouse.wheel(0, wheel)
        scroll_settled(page, scroller)
        rendered(page)
        # Prove the editor followed out of view before returning. This screenshot
        # can settle outgoing layout but cannot erase a later returning compositor
        # frame.
        outgoing = Image.open(io.BytesIO(page.screenshot())).convert("RGB")
        outgoing_target, outgoing_box = marked_tops(outgoing)
        assert outgoing_target is None, "The wheel never took the passage out of view"
        assert outgoing_box is None, (
            "The editor parked in the window instead of following"
        )
        if region == "combined":
            # Returning the outer document alone does not reveal the pane's subject.
            page.mouse.move(880, 650)
            wheel_back(page, None, 350)
            page.mouse.move(120, 350)
        wheel_back(page, scroller, wheel)
    frames = [event for event in events if event["name"] == "Screenshot"]
    readings = []
    tolerances = []
    for event in frames:
        image = frame_image(event)
        scale = size[0] / image.width
        tolerances.append(2 * scale)
        target_top, box_top = marked_tops(image)
        readings.append(
            (
                target_top * scale if target_top is not None else None,
                box_top * scale if box_top is not None else None,
            )
        )
    try:
        shown = [
            (target_top, box_top)
            for target_top, box_top in readings
            if target_top is not None and box_top is not None
        ]
        assert len(shown) >= 2 and any(top is None for top, _ in readings), readings
        # Chrome downsamples trace screenshots, so two samples allow the antialiased
        # background/outline edges. This is pixel sampling tolerance, not a motion budget.
        tolerance = max(tolerances)
        # The final frame must independently attach, as well as the first visible frame.
        final_target, final_box = readings[-1]
        assert final_target is not None and final_box is not None, readings
        assert abs(final_target - (before_target["y"] - marker_outset)) <= tolerance, (
            readings
        )
        assert abs(final_box - final_target - expected_offset) <= tolerance, readings

        departed = False
        returned = []
        for target_top, box_top in readings:
            if target_top is None:
                departed = True
            elif departed:
                returned.append((target_top, box_top))
        assert returned, readings
        first_target, first_box = returned[0]
        assert (
            first_box is not None
            and abs(first_box - first_target - expected_offset) <= tolerance
        ), (expected_offset, readings)
        assert all(
            box_top is not None
            and abs(box_top - target_top - expected_offset) <= tolerance
            for target_top, box_top in returned
        ), readings

    except AssertionError as error:
        # Preserve the frames that failed, rather than painting a later screenshot.
        # The journal records raw attributes/events only; nothing reads layout during
        # the returning wheel. Its final read cannot change the completed trace.
        evidence = (
            Path(__file__).resolve().parents[2]
            / ".tmp"
            / "test-results"
            / f"wheel-return-{region}-{route}"
        )
        evidence.mkdir(parents=True, exist_ok=True)
        (evidence / "compositor.json").write_text(json.dumps({"traceEvents": events}))
        for index, event in enumerate(frames):
            (evidence / f"frame-{index:03}.jpg").write_bytes(
                base64.b64decode(event["args"]["snapshot"])
            )
        (evidence / "trace.json").write_text(
            json.dumps(
                {
                    "region": region,
                    "route": route,
                    "viewport": size,
                    "expected_offset": expected_offset,
                    "initial_target": before_target,
                    "initial_box": before_box,
                    "clock": {
                        "performance_ms": trace_clock,
                        "trace_microseconds": next(
                            event["ts"]
                            for event in events
                            if event["name"] == "leaf-wheel-trace-clock"
                        ),
                    },
                    "frames": [
                        {"at": event["ts"], "painted_tops": reading}
                        for event, reading in zip(frames, readings, strict=True)
                    ],
                    "history": page.evaluate("attachmentHistory"),
                },
                indent=2,
            )
        )
        error.add_note(f"Original compositor trace, frames and raw history: {evidence}")
        raise

    expect(field).to_have_js_property("value", words)
    if region == "combined":
        field.click()
        page.keyboard.press("ArrowLeft")
        page.keyboard.press("ArrowLeft")
        draft = field.evaluate(
            "node => ({value:node.value, caret:[node.selectionStart,node.selectionEnd]})"
        )
        page.mouse.move(120, 350)
        page.mouse.wheel(0, wheel)
        scroll_settled(page, scroller)
        away = field.bounding_box()
        assert away["y"] + away["height"] < 0, away
        page.keyboard.press("Escape")
        page.keyboard.press("g")
        page.keyboard.press("i")
        wait_until_ready(page)
        expect(field).to_be_focused()
        assert (
            field.evaluate(
                "node => ({value:node.value, caret:[node.selectionStart,node.selectionEnd]})"
            )
            == draft
        )
        wait_for(
            field.bounding_box,
            lambda resumed: (
                0 <= resumed["y"] and resumed["y"] + resumed["height"] <= size[1]
            ),
            failure="Resume writing did not bring the original editor into view",
        )
        wait_for(
            target.bounding_box,
            lambda subject: (
                0 <= subject["y"] and subject["y"] + subject["height"] <= size[1]
            ),
            failure="Resume writing did not reveal its original passage",
        )


@pytest.mark.parametrize(
    "consumer,posture,transform",
    # Each consumer once per posture, the rotated transform shared between them. A sent
    # card also has its placement renewed, which starts from the plain follow.
    [
        ("editor", "beside", "scale(.8)"),
        ("thread", "beside", "scale(.8) rotate(10deg)"),
        ("editor", "across", "scale(.8) rotate(10deg)"),
        ("reopened", "across", "scale(.8)"),
    ],
)
def test_a_quote_surface_follows_scaled_inner_scroll_and_retains_native_editing(
    browser, serve, consumer, transform, posture
):
    page = open_page(
        browser,
        serve(
            leaf_page(
                "Attachment to words inside a scaled scroller",
                '<h1>Review selected words</h1><div id="scaled"><p id="quote">'
                "First reading line.<br>Second reading line.<br>"
                "The export keeps each tenant in an archive.<br>"
                + "<span>More lines in this reading region, with a long unwrapped reading line.<br></span>"
                * 50
                + (
                    "<span>" + "A long unwrapped reading line. " * 20 + "</span>"
                    if posture == "across"
                    else ""
                )
                + '</p></div><div style="height:1200px"></div>',
                head=f"<style>#scaled{{transform:{transform};transform-origin:left top}}"
                f"#quote{{height:150px;width:{1000 if posture == 'across' else 420}px;"
                "max-width:none;max-inline-size:none;overflow:auto;white-space:nowrap}</style>",
            )
        ),
    )
    resized(page, 1200, 900 if posture == "across" else 700)
    target = page.locator("#quote")

    def words():
        return target.evaluate("""node => {
          const range = document.createRange();
          range.setStart(node.childNodes[4], 0); range.setEnd(node.childNodes[4], 12);
          return range.getBoundingClientRect().toJSON();
        }""")

    first = words()
    select(
        page,
        (first["left"] + 1, first["top"] + first["height"] / 2),
        (first["right"] - 1, first["top"] + first["height"] / 2),
    )
    page.keyboard.press("c")
    field = page.locator(".lf-fab-input")
    expect(field).to_be_focused()
    page.keyboard.insert_text("Words about this quote")
    rendered(page)
    page.keyboard.press("ArrowLeft")
    page.keyboard.press("ArrowLeft")
    original = field.element_handle()
    draft = field.evaluate("node => ({value:node.value, caret:node.selectionStart})")
    if consumer != "editor":
        page.keyboard.press("Enter")
        rendered(page)
        surface = page.locator(".lf-margin-preview:visible")
        if consumer == "reopened":
            expect(surface.locator(".lf-page-thread")).to_be_focused()
            page.keyboard.press("Escape")
            page.keyboard.press("Escape")
            expect(page.locator(".lf-margin-preview")).to_be_hidden()
            page.locator(".lf-margin-marker").click()
            rendered(page)
    else:
        surface = page.locator(".lf-fab-bar")
    expect(surface).to_be_visible()
    before, quote_before = surface.bounding_box(), words()
    if posture == "beside":
        assert before["x"] > quote_before["right"], before
    else:
        assert before["y"] >= target.bounding_box()["y"], before
    box = target.bounding_box()
    page.mouse.move(box["x"] + 100, box["y"] + 80)
    page.mouse.wheel(20, 20)
    scroll_settled(page, "#quote")
    rendered(page)
    if consumer != "editor":
        # A size/layout delivery may renew placement after native scrolling. It
        # must retain the same attachment rather than publish a second origin.
        page.evaluate("""() => {
          window.attachmentFrames = [];
          window.recordAttachment = true;
          const sample = () => {
            const node = document.querySelector('#quote');
            const range = document.createRange();
            range.setStart(node.childNodes[4], 0); range.setEnd(node.childNodes[4], 12);
            const quote = range.getBoundingClientRect();
            const card = document.querySelector('.lf-margin-preview').getBoundingClientRect();
            attachmentFrames.push({x:card.left-quote.left, y:card.top-quote.top});
            if (recordAttachment) requestAnimationFrame(sample);
          };
          sample();
        }""")
        margins_laid_out(page)
        rendered(page)
        frames = page.evaluate("() => {recordAttachment=false;return attachmentFrames}")
        assert len(frames) > 1
        for frame in frames:
            for axis in ["x", "y"]:
                assert frame[axis] == pytest.approx(frames[0][axis], abs=1), frames
    after, quote_after = surface.bounding_box(), words()
    for axis in ["x", "y"]:
        assert after[axis] - before[axis] == pytest.approx(
            quote_after[axis] - quote_before[axis], abs=1
        ), (before, after, quote_before, quote_after)
    if consumer != "editor":
        # The card's original controls still receive presses through inert carriers.
        reply = text_field(surface, name="Reply", exact=True)
        reply.click()
        expect(reply).to_be_focused()
        return
    # Typing renews the editor's placement after native motion, before a window
    # resize could discard its seat. Its growing frame retains the quoted line.
    growth_start = surface.bounding_box()
    expect(field).to_be_focused()
    page.keyboard.insert_text(
        "\nAnother line.\nA third line.\nA fourth line.\nA fifth line."
    )
    rendered(page)
    growth_end = surface.bounding_box()
    assert growth_end["height"] > growth_start["height"] + 10
    for axis in ["x", "y"]:
        assert growth_end[axis] == pytest.approx(growth_start[axis], abs=1), (
            growth_start,
            growth_end,
        )
    draft = field.evaluate("node => ({value:node.value, caret:node.selectionStart})")
    resized(page, 1100, 700)
    expect(field).to_be_focused()
    assert field.evaluate("(node, original) => node === original", original)
    assert (
        field.evaluate("node => ({value:node.value, caret:node.selectionStart})")
        == draft
    )
    page.keyboard.insert_text("\nAnother line about the export.\nOne more line.")
    rendered(page)
    grown = field.evaluate("node => ({value:node.value, caret:node.selectionStart})")
    resized(page, 1200, 700)
    assert (
        field.evaluate("node => ({value:node.value, caret:node.selectionStart})")
        == grown
    )
    assert field.evaluate("(node, original) => node === original", original)
    box = target.bounding_box()
    page.mouse.move(box["x"] + 100, box["y"] + 80)
    page.mouse.wheel(0, 500)
    scroll_settled(page, "#quote")
    assert words()["bottom"] < target.bounding_box()["y"]
    page.keyboard.press("Escape")
    page.keyboard.press("g")
    page.keyboard.press("i")
    expect(field).to_be_focused()
    wait_for(
        lambda: (words(), target.bounding_box(), field.bounding_box()),
        lambda read: (
            read[1]["y"] - 0.5 <= read[0]["top"]
            and read[0]["bottom"] <= read[1]["y"] + read[1]["height"] + 0.5
            and 0 <= read[2]["y"] <= read[2]["y"] + read[2]["height"] <= 700
        ),
        failure="Resume writing did not reveal the actual quoted words and native editor",
    )
    assert field.evaluate("(node, original) => node === original", original)
    assert (
        field.evaluate("node => ({value:node.value, caret:node.selectionStart})")
        == grown
    )


def test_a_row_pointed_in_a_scrolling_pane_keeps_its_card_in_the_pane(browser, serve):
    """⌥-clicking a row deep in a pane whose rows have no ids comments on the whole
    pane, at that row. The pane scrolls the row, so the card stands in the pane and
    stops at its top as the row scrolls away, rather than standing over the pane above."""
    findings = "".join(
        f"<p>Finding {n}: the export wrote tenant {n} to its archive.</p>"
        for n in range(60)
    )
    page = open_page(
        browser,
        serve(
            leaf_page(
                "Stacked panes",
                '<div id="stack"><lf-pane id="summary" label="Summary"><div>'
                + "<p>What the reader should take from the findings.</p>" * 12
                + '</div></lf-pane><lf-pane id="findings" label="Findings"><div>'
                + findings
                + "</div></lf-pane></div>",
                head="<style>#stack{display:grid;grid-template-rows:360px 1fr}</style>",
                layout="workspace",
            )
        ),
    )
    resized(page, 1440, 900)
    pane = page.locator("#findings")
    pane_scroll_behavior(page, pane, "bounded")
    rows = pane.locator(":scope > div")
    rows.evaluate("rows => { rows.scrollTop = 300; }")
    pane.locator("p").nth(20).click(modifiers=["Alt"], position={"x": 40, "y": 8})
    write(page.locator(".lf-fab-input"), "Why this row?")
    with sending(page, "comment"):
        page.keyboard.press("Enter")
    card = page.locator(".lf-margin-preview")
    expect(card).to_be_visible()
    rows.evaluate("rows => { rows.scrollTop += 600; }")
    rendered(page)
    assert card.bounding_box()["y"] >= rows.bounding_box()["y"] - 0.5, (
        card.bounding_box(),
        rows.bounding_box(),
    )


def test_a_card_stays_in_a_pane_whose_rows_all_show(browser, serve):
    """A workspace pane scrolls its rows whether or not they overflow it yet, so a
    comment on words in a short pane beside a long one keeps its card inside that pane
    rather than standing over its neighbour."""
    findings = "".join(
        f"<p>Finding {n}: the export wrote tenant {n} to its archive.</p>"
        for n in range(60)
    )
    page = open_page(
        browser,
        serve(
            leaf_page(
                "Short pane",
                '<div id="split"><lf-pane id="findings" label="Findings"><div>'
                + findings
                + '</div></lf-pane><lf-pane id="notes" label="Notes"><div>'
                '<p>Notes open the pane.</p><p id="note">The export keeps each tenant '
                "in an archive of its own.</p></div></lf-pane></div>",
                head=regions_side_by_side("split"),
                layout="workspace",
            )
        ),
    )
    resized(page, 1440, 900)
    notes = page.locator("#notes")
    pane_scroll_behavior(page, notes, "bounded")
    box = page.locator("#note").bounding_box()
    select(page, (box["x"] + 2, box["y"] + 10), (box["x"] + 150, box["y"] + 10))
    page.locator(".lf-fab-input").click()
    write(page.locator(".lf-fab-input"), "Why these words?")
    with sending(page, "comment"):
        page.keyboard.press("Enter")
    card = page.locator(".lf-margin-preview")
    expect(card).to_be_visible()
    rendered(page)
    inner, outer = card.bounding_box(), notes.bounding_box()
    assert outer["x"] - 0.5 <= inner["x"], (inner, outer)
    assert inner["x"] + inner["width"] <= outer["x"] + outer["width"] + 0.5, (
        inner,
        outer,
    )
    assert outer["y"] - 0.5 <= inner["y"], (inner, outer)
    assert inner["y"] + inner["height"] <= outer["y"] + outer["height"] + 0.5, (
        inner,
        outer,
    )


def test_a_card_on_a_log_row_stands_beside_the_log_and_leaves_with_its_row(
    browser, serve
):
    """A bounded log scrolls inside the page as a paragraph does, so a card on one of its
    rows stands in the rail beside it, where the row's margin entry stands, and grows
    past the log's foot. Rows arriving leave it where it stands: held to the log's room,
    a card opened while the log was short moved into the log once the log filled. The
    log cuts the card only once the card's top, its head line over the row, has
    crossed the log's top, so the cut grows from nothing as the row scrolls on."""
    rows = "".join(
        f'<p id="row-{n}">The export wrote tenant {n} to its archive.</p>'
        for n in range(2)
    )
    url = serve(
        leaf_page(
            "Export log",
            "<p>The export copies each tenant into its own archive.</p>" * 3
            # Last, so the rows arriving move nothing below it.
            + f'<div id="log" data-bound="start" style="--lf-bound: 10rem">{rows}</div>',
        ),
        events=[
            {
                "kind": "comment",
                "author": "user",
                "revision": 1,
                "text": "Why did tenant 1 retry?",
                "anchor": {"section": "row-1"},
            }
        ],
    )
    page = open_page(browser, url)
    resized(page, 1440, 900)
    root = next(
        event
        for event in event_log.read_events(serve.page_dir)
        if event["kind"] == "comment"
    )["id"]
    append_agent_reply(serve.page_dir, root, "Its first copy missed four rows. " * 14)
    told(page)
    log = page.locator("#log")
    page.locator('[data-lf-margin-for="row-1"] .lf-margin-marker').click()
    card = page.locator(".lf-margin-preview")
    expect(card.locator(".lf-msg")).to_have_count(2)
    rendered(page)
    opened = card.bounding_box()
    log.evaluate(
        """log => { for (let n = 2; n < 30; n++) { const row = document.createElement('p');
          row.textContent = `The export wrote tenant ${n} to its archive.`;
          log.append(row); } }"""
    )
    rendered(page)
    filled, box = card.bounding_box(), log.bounding_box()
    assert filled["x"] >= box["x"] + box["width"] - 0.5, (filled, box)
    assert filled["height"] > box["height"], (filled, box)
    for axis in ["x", "y", "height"]:
        assert filled[axis] == pytest.approx(opened[axis], abs=0.5), (opened, filled)
    row = page.locator("#row-1")
    cut_top = "card => parseFloat(card.style.getPropertyValue('--lf-cut-top') || '0')"

    def scrolled_by(script):
        log.evaluate(script, card.element_handle())
        scroll_settled(page, "#log")
        rendered(page)

    # While the row itself stays inside the log, the log does not cut the card even
    # when the card's head extends above the log's top. Once the row crosses the log's
    # top, the card is cut there and leaves with it.
    scrolled_by(
        "(log, card) => { log.scrollTop += card.getBoundingClientRect().top"
        " - log.getBoundingClientRect().top + 4; }"
    )
    assert card.evaluate(cut_top) <= 0, card.bounding_box()
    log.evaluate(
        "(log, row) => { log.scrollTop += row.getBoundingClientRect().bottom"
        " - log.getBoundingClientRect().top + 10; }",
        row.element_handle(),
    )
    scroll_settled(page, "#log")
    rendered(page)
    page.wait_for_function(
        "() => parseFloat(document.querySelector('.lf-margin-preview')"
        ".style.getPropertyValue('--lf-cut-top')) > 5"
    )
    cut = card.evaluate(
        "card => card.getBoundingClientRect().top"
        " + parseFloat(card.style.getPropertyValue('--lf-cut-top'))"
    )
    assert cut == pytest.approx(log.bounding_box()["y"], abs=0.5), (
        cut,
        log.bounding_box(),
    )


def test_a_sent_card_grows_inside_its_reading_region(browser, serve):
    """A card sent in a pane grows out of its box no further than the pane's edge
    cuts it at rest: the growth moves the card's surface inside the region's cut, so the
    card and its shadow never paint past the pane, even while it grows."""
    page = open_page(
        browser,
        serve(
            leaf_page(
                "Growth in a pane",
                '<div id="grow-split"><lf-pane id="grow-pane" label="Findings"><div>'
                '<div style="height:180px"></div>'
                '<p id="grow-target">The export keeps each tenant in an archive.</p>'
                '<div style="height:1600px"></div></div></lf-pane>'
                '<lf-pane id="grow-notes" label="Notes"><div><p>Notes.</p></div>'
                "</lf-pane></div>",
                head=regions_side_by_side("grow-split"),
                layout="workspace",
            )
        ),
    )
    resized(page, 1440, 600)
    pane_scroll_behavior(page, page.locator("#grow-pane"), "bounded")
    box = page.locator("#grow-target").bounding_box()
    select(page, (box["x"] + 2, box["y"] + 10), (box["x"] + 150, box["y"] + 10))
    page.locator(".lf-fab-input").click()
    page.keyboard.insert_text("Keep the growth inside the pane.")
    rendered(page)
    page.evaluate("""() => {
      window.clips = [];
      const sample = () => {
        const card = document.querySelector('.lf-margin-preview');
        if (card?.querySelector('.lf-margin-preview-card').getAnimations().length)
          window.clips.push(getComputedStyle(card).clipPath);
        window.sampling = requestAnimationFrame(sample);
      };
      window.sampling = requestAnimationFrame(sample);
    }""")
    with sending(page, "comment"):
        page.keyboard.press("Enter")
    card = page.locator(".lf-margin-preview")
    expect(card).to_be_visible()
    wait_for(
        lambda: page.evaluate(
            "document.querySelector('.lf-margin-preview-card').getAnimations().length"
        ),
        lambda n: n == 0,
        failure="Thread growth never finished",
    )
    clips, rest = page.evaluate("""() => {
      cancelAnimationFrame(window.sampling);
      return [window.clips, getComputedStyle(document.querySelector('.lf-margin-preview')).clipPath];
    }""")

    def insets(clip):
        # inset()'s edges before `round`, its shorthand spread to top, right, bottom, left.
        edges = [float(v) for v in re.findall(r"-?[\d.]+", clip.split("round")[0])]
        return [
            edges[i]
            for i in ((0, 0, 0, 0), (0, 1, 0, 1), (0, 1, 2, 1), (0, 1, 2, 3))[
                len(edges) - 1
            ]
        ]

    cut = insets(rest)
    assert len(cut) == 4 and max(cut) > -48, ("the pane cuts nothing", rest)
    assert clips, "Send showed the card without growing it out of the box"
    for clip in clips:
        assert all(a >= b - 0.5 for a, b in zip(insets(clip), cut, strict=True)), (
            clip,
            rest,
        )


# The words of `node`, or of the editor `node` hosts, grouped into the lines they stand on.
WORD_LINES = """node => {
  const root = window.editorRoots.get(node)?.querySelector('.cm-content') ?? node;
  const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
  const lines = [];
  for (let text = walker.nextNode(); text; text = walker.nextNode()) {
    for (const word of text.data.matchAll(/\\S+/g)) {
      const range = document.createRange();
      range.setStart(text, word.index);
      range.setEnd(text, word.index + word[0].length);
      const top = range.getClientRects()[0].top;
      const line = lines.find(line => Math.abs(line.top - top) < 4);
      if (line) line.words.push(word[0]);
      else lines.push({top, words: [word[0]]});
    }
  }
  return lines.map(line => line.words.join(' '));
}"""


@pytest.mark.parametrize("touch", [False, True], ids=["mouse", "touch"])
def test_a_reply_written_in_a_card_keeps_its_line_breaks_once_sent(
    browser, serve, touch
):
    """The comment box and the card's reply box each end their words, on every line,
    where the card's messages end theirs, so a comment and a reply break each line
    where they did as they were typed."""
    context = browser.new_context(has_touch=touch, is_mobile=touch)
    page = open_page(
        browser,
        serve(PAGE),
        context=context,
        init_script="""
      window.editorRoots = new WeakMap();
      const attach = Element.prototype.attachShadow;
      Element.prototype.attachShadow = function(options) {
        const root = attach.call(this, options);
        if (this.localName === 'leaf-text') window.editorRoots.set(this, root);
        return root;
      };
    """,
    )
    STEP.open(page, touch)
    page.keyboard.insert_text(
        "This step should say which runner it targets, and whether the workspace it "
        "leaves behind is kept for inspection once a run fails."
    )
    rendered(page)
    commented = page.locator(".lf-fab-input").evaluate(WORD_LINES)
    if touch:
        page.locator(".lf-fab-bar").get_by_role(
            "button", name="Comment", exact=True
        ).tap()
    else:
        page.keyboard.press("Enter")
    card = page.locator(".lf-margin-preview")
    expect(card).to_have_attribute("data-lf-thread-placement", re.compile(".+"))
    messages = card.locator(".lf-msg[data-lf-author=user]")
    rendered(page)
    assert len(commented) > 1, "the comment never wrapped"
    assert messages.first.locator(".lf-msg-text").evaluate(WORD_LINES) == commented
    reply = card.locator(".lf-thread-reply leaf-text")
    if touch:
        reply.tap()
    else:
        reply.click()
    page.keyboard.insert_text(
        "Name the runner in the step itself, since the manifest the supervisor reads "
        "is written later and a reviewer reading this list cannot see it yet. Say "
        "whether a failed run keeps its workspace for inspection, and who removes it "
        "once the inspection is over, so the next job never starts on its leftovers."
    )
    rendered(page)
    typed = reply.evaluate(WORD_LINES)
    with sending(page, "reply"):
        if touch:
            card.locator(".lf-thread-reply .lf-compose-submit").tap()
        else:
            page.keyboard.press("Enter")
    expect(messages).to_have_count(2)
    rendered(page)
    assert messages.last.locator(".lf-msg-text").evaluate(WORD_LINES) == typed


@pytest.mark.parametrize(
    "size,at,long,touch,again,options,engine",
    [
        ((1440, 900), 0.4, False, False, False, False, "browser"),
        ((1024, 600), 0.75, False, False, False, False, "browser"),
        ((1024, 844), 0.12, False, False, False, False, "browser"),
        # A draft that scrolls, read with its scrollbars shown: under the shared
        # browser's `--hide-scrollbars` the box's `auto` bar takes no room while the
        # card's `scrollbar-gutter: stable` still does, so the card wrapped narrower
        # than the box on macOS, a pairing no user's browser makes.
        ((1024, 600), 0.4, True, False, False, False, "scrollbar_browser"),
        ((1024, 600), 0.4, "scrolled", False, False, False, "scrollbar_browser"),
        ((1440, 900), 0.4, "paragraphs", False, False, False, "browser"),
        ((1440, 900), 0.4, False, False, True, False, "browser"),
        ((1440, 900), 0.4, "passage", True, False, False, "browser"),
        # A one-line comment at the least width, in Firefox.
        pytest.param(
            (1728, 999),
            0.4,
            "line",
            False,
            False,
            False,
            "firefox_browser",
            id="line-firefox",
        ),
        pytest.param(
            (1024, 600),
            0.75,
            False,
            False,
            False,
            True,
            "browser",
            id="above-with-options",
        ),
    ],
)
def test_send_grows_thread_around_the_words(
    request, serve, size, at, long, touch, again, options, engine
):
    """The box being written paints only its field, and Send grows the card out of it
    in the rectangle the box's frame reserved, so the draft's words stand where they were
    typed through Send and its acknowledgement: the box and the card share one width,
    text column and foot, and the card stands its words as far above its end as the box
    did.
    The growth only cuts the card's surface and parts, so the words its layout places
    are the ones painted.
    Read inside the editor solely to measure its actual glyphs, without changing its
    closed-root behavior."""
    browser = request.getfixturevalue(engine)
    context = browser.new_context(has_touch=touch, is_mobile=touch)
    page = open_page(
        browser,
        serve(PAGE),
        context=context,
        init_script="""
      window.editorRoots = new WeakMap();
      const attach = Element.prototype.attachShadow;
      Element.prototype.attachShadow = function(options) {
        const root = attach.call(this, options);
        if (this.localName === 'leaf-text') window.editorRoots.set(this, root);
        return root;
      };
    """,
    )
    resized(page, *size)
    if again:
        send_one(page, STEP, touch)
    on = FIRST_LINE if long == "passage" else STEP
    page.locator(on.block).evaluate(
        "(el, at) => scrollTo(0, el.getBoundingClientRect().top + scrollY - innerHeight * at)",
        at,
    )
    rendered(page)
    on.open(page, touch)
    text = (
        "Keep the runner checkout fixed while the disposable workspace is safely removed. "
        * (80 if long in (True, "scrolled") else 2)
    )
    if long == "paragraphs":
        text = "First paragraph.\n\nSecond paragraph."
    if long == "line":
        text = "Show it in the text box, then move it to the errors list."
    page.keyboard.insert_text(text)
    rendered(page)
    if long == "scrolled":
        # The user reads back to the start of a long draft before sending it.
        page.locator(".lf-fab-input").evaluate("el => el.scrollTo({top: 0})")
        rendered(page)
    if options:
        page.keyboard.press("Tab")
        rendered(page)
        page.locator(".lf-fab-input").focus()
        rendered(page)
    if long == "passage":
        assert FIRST_LINE.line(page)["bottom"] > 0
    page.evaluate("""() => {
      const input = document.querySelector('.lf-fab-input');
      const blockRects = node => {
        const walker = document.createTreeWalker(node, NodeFilter.SHOW_TEXT);
        const nodes = [];
        while (walker.nextNode()) nodes.push(walker.currentNode);
        const text = nodes.map(n => n.textContent).join('');
        const boxes = [];
        let at = 0, i = 0;
        for (const word of text.matchAll(/\\S+/g)) {
          while (at + nodes[i].length <= word.index) at += nodes[i++].length;
          const range = document.createRange();
          // CodeMirror splits long text into nodes. A split inside a ligature
          // changes Chrome's single-character range without moving its paint;
          // measure the complete word across those nodes instead.
          range.setStart(nodes[i], word.index - at);
          let j = i, endAt = at;
          const end = word.index + word[0].length;
          while (endAt + nodes[j].length < end) endAt += nodes[j++].length;
          range.setEnd(nodes[j], end - endAt);
          const r = range.getBoundingClientRect();
          boxes.push([r.x,r.y,r.width,r.height]);
        }
        return boxes;
      };
      const rects = node => {
        const blocks = node.matches('.cm-content') ? [...node.querySelectorAll('.cm-line')]
          : [...node.children];
        return blocks.flatMap(blockRects);
      };
      const editor = window.editorRoots.get(input).querySelector('.cm-content');
      window.beforeWords = rects(editor);
      window.beforePageScroll = scrollY;
      const bar = document.querySelector('.lf-fab-bar');
      const style = getComputedStyle(bar);
      const field = bar.querySelector('.lf-compose-field').getBoundingClientRect();
      const left = parseFloat(style.paddingLeft), right = parseFloat(style.paddingRight);
      const top = parseFloat(style.paddingTop), bottom = parseFloat(style.paddingBottom);
      window.box = {frame: new DOMRect(field.left - left, field.top - top,
        field.width + left + right, field.height + top + bottom).toJSON(),
        painted: style.backgroundColor !== 'rgba(0, 0, 0, 0)' || style.boxShadow !== 'none'};
      window.sendFrames = [];
      window.grew = false;
      const sample = () => {
        const card = document.querySelector('.lf-margin-preview');
        window.grew ||= Boolean(
          card?.querySelector('.lf-margin-preview-card').getAnimations().length);
        const body = card?.querySelector('.lf-msg-body');
        if (body && card.checkVisibility()) {
          const msg = body.closest('.lf-msg');
          window.sendFrames.push({rects:rects(body), pageScroll:scrollY,
            opacity: Number(getComputedStyle(msg).opacity),
            frame:card.getBoundingClientRect().toJSON()});
        }
        window.sampling = requestAnimationFrame(sample);
      };
      window.sampling = requestAnimationFrame(sample);
    }""")
    with sending(page, "comment"):
        if touch:
            page.locator(".lf-fab-bar").get_by_role(
                "button", name="Comment", exact=True
            ).tap()
        else:
            page.keyboard.press("Enter")
    card = page.locator(".lf-margin-preview")
    expect(card).to_be_visible()
    rendered(page)
    wait_for(
        lambda: page.evaluate(
            "document.querySelector('.lf-margin-preview-card').getAnimations({subtree: true})"
            ".filter(a => a.timeline === document.timeline && Number.isFinite(a.effect?.getComputedTiming().endTime)).length"
        ),
        lambda n: n == 0,
        failure="Thread growth never finished",
    )
    rendered(page)
    reading = page.evaluate("""() => {
      cancelAnimationFrame(window.sampling);
      return {before:beforeWords,pageScroll:beforePageScroll,frames:sendFrames,box,grew};
    }""")
    assert not reading["box"]["painted"], "The box being written painted its frame"
    assert reading["grew"], "Send showed the card without growing it out of the box"
    assert reading["frames"]
    # The card's outer footprint keeps the editor's reserved width and rows, and holds
    # the sent words opaque and stationary at their typed positions on every frame of growth.
    edges = ("left", "right", "top") if options else ("left", "right", "top", "bottom")
    for frame in reading["frames"]:
        assert {edge: frame["frame"][edge] for edge in edges} == pytest.approx(
            {edge: reading["box"]["frame"][edge] for edge in edges}, abs=0.75
        ), reading
        assert frame["frame"]["left"] >= -0.75
        assert frame["frame"]["right"] <= size[0] + 0.75
        assert frame["frame"]["top"] >= -0.75
        assert frame["frame"]["bottom"] <= size[1] + 0.75
        assert [v for r in frame["rects"] for v in r] == pytest.approx(
            [v for r in reading["before"] for v in r], abs=0.75
        ), reading
        assert frame["opacity"] == 1, reading
        assert frame["pageScroll"] == reading["pageScroll"], reading
    if long not in (True, "scrolled"):
        assert card.locator(".lf-thread-transcript").evaluate(
            "el => el.scrollHeight <= el.clientHeight"
        )
    expect(
        card.get_by_role("button", name="Resolve thread", exact=True)
    ).to_be_visible()
    expect(card.locator('leaf-text[name="reply"]')).to_be_visible()

    if not long and not touch and not again:
        card.locator('leaf-text[name="reply"]').click()
        page.keyboard.insert_text("The same placement works for a reply.")
        check_reply_growth = size == (1024, 600) and not options
        if check_reply_growth:
            rendered(page)
            # Read the card's border box, not Layout Instability's attribution:
            # the moving surface may be attributed to its shadow-bearing ground,
            # whose visual-overflow rectangle need not move with the card's edge.
            card.evaluate("""card => {
              const frames = [];
              const sample = () => {
                const {top, bottom} = card.getBoundingClientRect();
                frames.push({top, bottom});
                window.__replyFrame = requestAnimationFrame(sample);
              };
              sample();
              window.__replyGrowth = () => {
                cancelAnimationFrame(window.__replyFrame);
                const {top, bottom} = card.getBoundingClientRect();
                frames.push({top, bottom});
                return frames;
              };
            }""")
        with sending(page, "reply"):
            page.keyboard.press("Enter")
        rendered(page)
        expect(
            card.get_by_text("The same placement works for a reply.")
        ).to_be_visible()
        if check_reply_growth:
            frames = page.evaluate("window.__replyGrowth()")
            assert frames[-1]["top"] < frames[0]["top"] - 0.75, frames
            assert [frame["bottom"] for frame in frames] == pytest.approx(
                [frames[0]["bottom"]] * len(frames), abs=0.75
            ), frames
            changes = [
                after["top"] - before["top"]
                for before, after in pairwise(frames)
                if abs(after["top"] - before["top"]) > 0.75
            ]
            assert changes and all(delta < 0 for delta in changes), frames

        # The first sent message, subsequent turns, metadata and the empty reply
        # share one reading edge, both during the handoff and after reopening.
        def reading_edges():
            return card.evaluate("""card => {
              const firstGlyph = node => {
                const walker = document.createTreeWalker(node, NodeFilter.SHOW_TEXT);
                while (walker.nextNode()) {
                  const text = walker.currentNode;
                  const at = text.textContent.search(/\\S/);
                  if (at < 0) continue;
                  const range = document.createRange();
                  range.setStart(text, at); range.setEnd(text, at + 1);
                  return range.getBoundingClientRect().left;
                }
              };
              return [...card.querySelectorAll('.lf-msg-head > b, .lf-msg-body, .lf-compose-placeholder')]
                .map(firstGlyph);
            }""")

        edges = reading_edges()
        assert len(edges) == 5, edges
        assert edges == pytest.approx([edges[0]] * len(edges), abs=0.75), edges
        card.locator(".lf-margin-preview-close").click()
        page.keyboard.press("Enter")
        rendered(page)
        edges = reading_edges()
        assert len(edges) == 5, edges
        assert edges == pytest.approx([edges[0]] * len(edges), abs=0.75), edges
        if size == (1024, 844) and at == 0.12:
            # Reopening on a shorter window spends only the travel that fitted height
            # needs, keeping both the page's words and the card. With no room below the
            # page's end, no scroll brings the card room under the words.
            card.locator(".lf-margin-preview-close").click()
            resized(page, 1024, 600)
            page.locator(on.block).evaluate(
                "el => scrollTo(0, el.getBoundingClientRect().top + scrollY - innerHeight * .4)"
            )
            rendered(page)
            page.keyboard.press("Enter")
            rendered(page)
            opening = card.evaluate(
                """async (card, selector) => {
              const {commentBoundary, COMMENT_GAP, markRoom, subjectGap} =
                await window.__lfOverlayApi();
              const block = document.querySelector(selector);
              const room = markRoom(block, block.getBoundingClientRect(), COMMENT_GAP);
              const box = card.getBoundingClientRect();
              return {top:box.top, bottom:box.bottom,
                boundary:commentBoundary().top, gap:subjectGap(room, 'top')};
            }""",
                on.block,
            )
            assert opening["top"] == pytest.approx(opening["boundary"], abs=1), opening
            assert on.line(page)["top"] - opening["bottom"] == pytest.approx(
                opening["gap"], abs=1
            ), opening
    judge_watches()


@pytest.mark.parametrize(
    ("size", "at", "expected_side"),
    [
        pytest.param((1440, 900), 0.4, "right", id="beside"),
        pytest.param((1024, 600), 0.75, "above", id="above"),
    ],
)
def test_send_expands_card_outward_from_comment_field(
    browser, serve, size, at, expected_side
):
    """Submitting a floating comment expands the intact card face symmetrically outward
    from the comment field (both beside and above its subject), keeps the same Animation
    instance across server confirmation without cancelling, and keeps the opening message
    opaque and still."""
    page = open_page(browser, serve(PAGE))
    page.emulate_media(reduced_motion="no-preference")
    resized(page, *size)
    page.locator(STEP.block).evaluate(
        "(el, at) => scrollTo(0, el.getBoundingClientRect().top + scrollY - innerHeight * at)",
        at,
    )
    rendered(page)
    STEP.open(page, False)
    page.keyboard.insert_text(f"Outward expand check ({expected_side}).")
    rendered(page)
    field = page.locator(".lf-fab-bar .lf-compose-field").bounding_box()
    with hold_routes(
        page, "**/api/event", when=lambda route: route.request.method == "POST"
    ) as held:
        page.evaluate("() => {" + HOLD_MOTION + "}")
        page.keyboard.press("Enter")
        holding(page, held, 1, "the comment")
        card = page.locator(".lf-margin-preview")
        expect(card).to_be_visible()
        rendered(page)
        expect(card).to_have_attribute("data-lf-thread-placement", expected_side)
        sample_js = """async () => {
          const { seenRect } = await window.__lfCheckApi();
          const card = document.querySelector('.lf-margin-preview');
          const face = card.querySelector('.lf-margin-preview-card');
          const list = card.querySelector('.lf-margin-preview-list');
          const msg = card.querySelector('.lf-msg:first-child');
          const body = msg.querySelector('.lf-msg-body');
          const cs = getComputedStyle(msg);
          const anims = face.getAnimations();
          return {
            card: card.getBoundingClientRect().toJSON(),
            face: face.getBoundingClientRect().toJSON(),
            seenList: seenRect(list, new Map()),
            bodyTop: body.getBoundingClientRect().top,
            opacity: Number(cs.opacity),
            translate: cs.translate,
            animCount: anims.length,
            duration: Number(anims[0]?.effect?.getComputedTiming().duration) || 0,
            sameAnim: anims[0] === window.__beforeAnim,
            overflows: (() => {
              const t = card.querySelector('.lf-thread-transcript');
              return t.scrollHeight > t.clientHeight;
            })(),
          };
        }"""
        page.evaluate(
            "() => { window.__beforeAnim = document.querySelector('.lf-margin-preview-card').getAnimations()[0]; }"
        )
        at_start = page.evaluate(sample_js)
        assert at_start["animCount"] > 0 and at_start["duration"] > 0, at_start
        assert at_start["face"]["top"] == pytest.approx(field["y"], abs=1), (
            field,
            at_start,
        )
        assert at_start["face"]["bottom"] == pytest.approx(
            field["y"] + field["height"], abs=1
        ), (field, at_start)
        assert at_start["seenList"]["top"] >= at_start["face"]["top"] - 0.5, at_start
        assert at_start["seenList"]["bottom"] <= at_start["face"]["bottom"] + 0.5, (
            at_start
        )
        assert at_start["opacity"] == 1 and at_start["translate"] == "none", at_start
    # Releasing server confirmation keeps the exact same Animation running uninterrupted.
    expect(card.locator(".lf-msg:first-child")).not_to_have_attribute(
        "aria-busy", "true"
    )
    rendered(page)
    after_confirm = page.evaluate(sample_js)
    assert after_confirm["sameAnim"], after_confirm

    page.evaluate(
        "ms => window.__lfHeld.forEach(m => { m.currentTime = ms; })",
        at_start["duration"] * 0.5,
    )
    at_mid = page.evaluate(sample_js)
    assert at_mid["card"]["top"] + 1 < at_mid["face"]["top"] < field["y"] - 1, (
        field,
        at_mid,
    )
    assert (
        field["y"] + field["height"] + 1
        < at_mid["face"]["bottom"]
        < at_mid["card"]["bottom"] - 1
    ), (field, at_mid)
    assert at_mid["seenList"]["top"] >= at_mid["face"]["top"] - 0.5, at_mid
    assert at_mid["seenList"]["bottom"] <= at_mid["face"]["bottom"] + 0.5, at_mid
    assert at_mid["bodyTop"] == pytest.approx(at_start["bodyTop"], abs=0.75), (
        at_start,
        at_mid,
    )
    assert at_mid["opacity"] == 1 and at_mid["translate"] == "none", at_mid

    page.evaluate("() => window.__lfHeld.splice(0).forEach(m => m.finish())")
    rendered(page)
    at_rest = page.evaluate(sample_js)
    assert at_rest["face"]["top"] == pytest.approx(at_rest["card"]["top"], abs=1), (
        at_rest
    )
    assert at_rest["face"]["bottom"] == pytest.approx(
        at_rest["card"]["bottom"], abs=1
    ), at_rest
    assert at_rest["bodyTop"] == pytest.approx(at_start["bodyTop"], abs=0.75), (
        at_start,
        at_rest,
    )
    assert not at_rest["overflows"], at_rest
    judge_watches()


@pytest.mark.parametrize("scale", [0.5, 2])
def test_room_for_a_surface_uses_the_scrollports_visible_scale(browser, serve, scale):
    """One room request exposes the surface without scrolling its passage away."""
    source = leaf_page(
        "Room beside scaled words",
        f"""<h1>Room beside scaled words</h1>
<div style="transform:scale({scale});transform-origin:left top">
<div id="scroller" style="height:300px;overflow:auto;width:300px">
<div style="height:180px"></div><p id="target">Words to discuss.</p>
<div style="height:1200px"></div></div></div>""",
    )
    page = open_page(browser, serve(source))
    reading = page.evaluate(
        """async () => {
          const {makeRoom, subjectGap} = await window.__lfOverlayApi();
          const scroller = document.querySelector('#scroller');
          const target = document.querySelector('#target');
          const boundary = scroller.getBoundingClientRect();
          const before = target.getBoundingClientRect();
          const height = boundary.height * .6;
          const room = {left: 8, top: 8, right: 8, bottom: 8};
          const gap = subjectGap(room, 'bottom');
          const overflow = before.bottom + gap + height - boundary.bottom;
          const moved = makeRoom('bottom', () => {
            const clear = target.getBoundingClientRect();
            return {clear, extent: clear, room, element: target};
          }, height, boundary, scroller);
          const after = target.getBoundingClientRect();
          return {moved, overflow, remaining:after.bottom + gap + height - boundary.bottom,
                  visible:after.top >= boundary.top && after.bottom <= boundary.bottom};
        }"""
    )
    assert reading["overflow"] > 5, reading
    assert reading["moved"], reading
    assert abs(reading["remaining"]) <= 0.5, reading
    assert reading["visible"], reading


def test_native_attachment_measures_solver_and_scroll_origin_together(
    browser, serve, subtests
):
    """A wheel during either side of an asynchronous solve is carried exactly once.
    Each case places its own box from an unscrolled page and quote, so the cases
    share one page."""
    page = open_page(
        browser,
        serve(
            leaf_page(
                "Placement during a wheel",
                "<h1>Keep this quoted passage attached</h1>"
                '<p id="quote" style="height:150px;width:420px;overflow:auto">'
                "First reading line.<br>Second reading line.<br>"
                "The export keeps each tenant in an archive.<br>"
                + "More lines in this reading region.<br>" * 50
                + '</p><div style="height:1200px"></div>',
            )
        ),
    )
    # Each point the wheel can land in the solve, each scroller, and a placement
    # already in place, each at least once.
    for source, read, existing in [
        ("inner", "before-discovery", False),
        ("document", "before-scroll", True),
        ("inner", "after-scroll", True),
        ("document", "after-scroll", False),
    ]:
        with subtests.test(source=source, read=read, existing=existing):
            page.evaluate(
                """async ([read, source, existing]) => {
                  const {floatingPlacement, floatingUi} =
                    await window.__lfOverlayApi();
                  const ui = await floatingUi();
                  const paragraph = document.querySelector('#quote');
                  // The case before leaves the box placed; stopping its owner clears what
                  // that placement wrote on it.
                  window.placed?.owner.stop();
                  paragraph.scrollTop = 0;
                  scrollTo(0, 0);
                  const node = paragraph.childNodes[4];
                  const range = document.createRange();
                  range.setStart(node, 0); range.setEnd(node, 12);
                  let box = window.placed?.box;
                  if (!box) {
                    box = document.createElement('div');
                    box.style = 'position:fixed;width:100px;height:60px;background:white';
                    document.querySelector('.lf-chrome').append(box);
                  }
                  const captured = range.getBoundingClientRect();
                  const reference = {
                    contextNode: node, contextElement: paragraph,
                    // Presenters can hand the owner a solved passage snapshot or a live
                    // virtual reference; both share its scroll/anchor measurement boundary.
                    getBoundingClientRect: () => source === 'document' || read === 'before-discovery'
                      ? captured : range.getBoundingClientRect(),
                  };
                  const owner = floatingPlacement({floating: box, update: () => {}});
                  window.placed = {box, owner};
                  if (existing) {
                    owner.begin();
                    const answer = await owner.position(ui.computePosition, reference,
                      {placement:'right-start', middleware:[]}, () => 'page', paragraph);
                    owner.stand(answer);
                  }
                  const gate = new Promise(done => {window.releaseSolve = done;});
                  window.solveEntered = false;
                  window.solveRead = false;
                  owner.begin();
                  window.solve = owner.position(async (...args) => {
                    window.solveEntered = true;
                    if (read !== 'before-scroll') await gate;
                    const answer = await ui.computePosition(...args);
                    window.solveRead = true;
                    if (read === 'before-scroll') await gate;
                    return answer;
                  }, reference, {placement:'right-start', middleware:[]}, () => 'page', paragraph)
                    .then(answer => owner.stand(answer));
                  // A script may scroll in the turn that starts placement, before its
                  // dependency continuation discovers the native overflow sources.
                  if (read === 'before-discovery') {
                    if (source === 'inner') paragraph.scrollTop = 20;
                    else scrollTo(0, 20);
                  }
                  window.attachmentReading = () => ({
                    quote: range.getBoundingClientRect().toJSON(),
                    box: box.getBoundingClientRect().toJSON(),
                    plane: box.dataset.lfPlane,
                  });
                }""",
                [read, source, existing],
            )
            page.wait_for_function("window.solveEntered")
            if read == "before-scroll":
                page.wait_for_function("window.solveRead")
            else:
                assert page.evaluate("window.solveRead") is False
            if source == "inner":
                box = page.locator("#quote").bounding_box()
                # Clear of the box, which stands beside the words with no frame to take its
                # pointer input.
                page.mouse.move(box["x"] + 380, box["y"] + 80)
                moved = "document.querySelector('#quote').scrollTop"
            else:
                page.mouse.move(100, 500)
                moved = "scrollY"
            page.mouse.wheel(0, 30)
            page.wait_for_function(f"{moved} > 0")
            scroll_settled(page, "#quote" if source == "inner" else None)
            if existing:
                page.screenshot()
                pending = page.evaluate("attachmentReading()")
                assert pending["box"]["x"] == pytest.approx(
                    pending["quote"]["right"], abs=1
                ), pending
                assert pending["box"]["y"] == pytest.approx(
                    pending["quote"]["top"], abs=1
                ), pending
            page.evaluate("async () => {releaseSolve(); await solve;}")
            page.screenshot()
            state = page.evaluate("attachmentReading()")
            assert state["plane"] == "page", state
            assert state["box"]["x"] == pytest.approx(state["quote"]["right"], abs=1), (
                state
            )
            assert state["box"]["y"] == pytest.approx(state["quote"]["top"], abs=1), (
                state
            )


@pytest.mark.parametrize("engine", ["browser", "webkit_browser"])
def test_a_floating_box_follows_words_alone_in_a_shadow_scroller(
    request, serve, engine
):
    """Words alone in a scroller inside a widget's shadow tree anchor to the start of
    what it holds, which the document names through a part, so a floating box beside
    them follows the scroller's own scroll, in WebKit too."""
    browser = request.getfixturevalue(engine)
    page = open_page(
        browser,
        serve(
            leaf_page(
                "Words in a shadow scroller",
                '<h1 id="t">Words</h1><div id="host"></div><div style="height:2000px"></div>',
            )
        ),
    )
    page.evaluate(
        """async () => {
          const {floatingPlacement, floatingUi} = await window.__lfOverlayApi();
          const ui = await floatingUi();
          const root = document.getElementById('host').attachShadow({mode: 'open'});
          root.innerHTML = '<pre id="s" style="height:60px;overflow:auto;margin:0">'
            + 'first words\\nsecond\\nthird\\nfourth\\nfifth\\nsixth</pre>';
          const scroller = root.getElementById('s');
          const words = document.createRange();
          words.setStart(scroller.firstChild, 0);
          words.setEnd(scroller.firstChild, 5);
          const box = document.createElement('div');
          box.style = 'position:fixed;width:40px;height:20px';
          document.querySelector('.lf-chrome').append(box);
          const owner = floatingPlacement({floating: box, update: () => {}});
          owner.begin();
          const reference = {contextNode: scroller.firstChild, contextElement: scroller,
            getBoundingClientRect: () => words.getBoundingClientRect()};
          owner.stand(await owner.position(ui.computePosition, reference,
            {placement: 'right-start', middleware: []}, () => 'page', scroller));
          window.__shadowWords = {scroller, box, words};
        }"""
    )
    rendered(page)
    reading = """() => {
      const {box, words} = window.__shadowWords;
      return {offset: box.getBoundingClientRect().top - words.getBoundingClientRect().top,
              plane: box.dataset.lfPlane};
    }"""
    before = page.evaluate(reading)
    page.evaluate("window.__shadowWords.scroller.scrollTop = 20")
    rendered(page)
    after = page.evaluate(reading)
    assert after["plane"] == "page", after
    assert after["offset"] == pytest.approx(before["offset"], abs=1), (before, after)


def test_a_comment_box_on_words_alone_in_a_scroller_paints_in_the_frame_they_scroll(
    browser, serve
):
    """Words standing directly in a box that scrolls them, with no element beside them,
    carry their comment box through that box's scroll in every frame Chrome draws."""
    page = open_page(
        browser,
        serve(
            leaf_page(
                "Words alone in a scroller",
                '<h1>Comments follow the words</h1><p id="quote">'
                + "<br>"
                + "Export tenants."
                + "<br>" * 60
                + '</p><div style="height:1200px"></div>',
                head=f"<style>#quote {{ height:320px; overflow:auto; color:{SUBJECT_MARK};"
                " font: 900 72px/1 sans-serif; -webkit-text-stroke: 6px currentColor; }"
                f" .lf-fab-bar {{ outline: 8px solid {FOLLOWER_MARK} !important; }}</style>",
            )
        ),
    )
    resized(page, 1200, 800)
    words = """() => { const r = document.createRange();
      r.selectNodeContents(document.getElementById('quote').childNodes[1]);
      return r.getBoundingClientRect().toJSON(); }"""
    box = page.evaluate(words)
    select(page, (box["x"] + 2, box["y"] + 30), (box["x"] + 150, box["y"] + 30))
    page.locator(".lf-fab-input").click()
    expect(page.locator(".lf-fab-bar")).to_have_attribute("data-lf-plane", "page")
    rendered(page)
    page.mouse.move(box["x"] + 60, box["y"] + 60)
    assert_follows_in_every_frame(page, "#quote")


def test_a_multiline_passage_attaches_to_its_first_words_through_focus_reflow_and_send(
    browser, serve
):
    """A later, less indented line cannot move the passage's inline attachment.
    Native selection and the captured draft/card use the same first fragment, while
    their clearance continues to belong to the whole code block."""
    page = open_page(
        browser,
        serve(
            leaf_page(
                "Multiline attachment",
                '<div><h1>Review the handler</h1><pre id="source"><code class="language-javascript">'
                'const answer = {\n  decision: "Keep",\n  does: "keep the active card",\n};'
                "</code></pre><p>The handler records the current decision.</p></div>",
                layout=None,
            )
        ),
    )
    resized(page, 1440, 900)
    phrase = """words => {
      const code = document.querySelector('#source code');
      const start = code.textContent.indexOf(words);
      const end = start + words.length;
      const walker = document.createTreeWalker(code, NodeFilter.SHOW_TEXT);
      const range = document.createRange();
      let offset = 0;
      for (let node; (node = walker.nextNode());) {
        const next = offset + node.length;
        if (offset <= start && start < next) range.setStart(node, start - offset);
        if (offset < end && end <= next) range.setEnd(node, end - offset);
        offset = next;
      }
      const fragments = [...range.getClientRects()].filter(r => r.width && r.height);
      return {
        first: fragments[0].toJSON(), last: fragments.at(-1).toJSON(),
        box: range.getBoundingClientRect().toJSON(),
      };
    }"""
    passage = page.evaluate(phrase, 'Keep",\n  does: "keep the active card')
    first, last = passage["first"], passage["last"]
    select(
        page,
        (first["left"] + 1, first["top"] + first["height"] / 2),
        (last["right"] - 1, last["top"] + last["height"] / 2),
    )
    field = page.locator(".lf-fab-input")
    expect(field).to_be_visible()
    words = page.evaluate("() => getSelection().toString()")

    def attached(selector):
        rendered(page)
        passage = page.evaluate(phrase, words)
        # The fixture must distinguish the first words from the whole range's left edge.
        assert passage["first"]["left"] - passage["box"]["left"] > 50
        rect = page.evaluate(RECT, selector)
        block = page.evaluate(RECT, "#source")
        assert rect["left"] == pytest.approx(passage["first"]["left"], abs=1)
        assert rect["bottom"] <= block["top"] or rect["top"] >= block["bottom"]
        return rect

    attached(".lf-fab-bar")
    field.click()
    page.keyboard.insert_text("Keep this meaning explicit.")
    expect(field).to_be_focused()
    assert page.evaluate("() => getSelection().isCollapsed")
    attached(".lf-fab-bar")
    resized(page, 1200, 900)
    expect(field).to_be_focused()
    expect(field).to_have_js_property("value", "Keep this meaning explicit.")
    attached(".lf-fab-bar")
    page.reload(wait_until="load")
    wait_until_ready(page)
    expect(field).to_have_js_property("value", "Keep this meaning explicit.")
    before = attached(".lf-fab-bar")
    field.click()
    page.keyboard.press("Enter")
    card = page.locator(".lf-margin-preview")
    expect(card).to_have_css("opacity", "1")
    after = attached(".lf-margin-preview")
    assert after["left"] == pytest.approx(before["left"], abs=1)
    expect(card.locator(".lf-page-thread")).to_be_focused()
    # Leave the card for its passage, then dismiss it before reopening.
    page.keyboard.press("Escape")
    page.keyboard.press("Escape")
    expect(card).to_be_hidden()
    page.locator(".lf-margin-marker").click()
    expect(card).to_have_css("opacity", "1")
    attached(".lf-margin-preview")


def test_a_box_under_right_to_left_words_stands_at_their_first_word(browser, serve):
    """Right-to-left words start at their first line's right edge, so a box under a
    passage that wraps from mid-line stands its right edge there, as a box under
    left-to-right words stands its left edge at their first word, rather than at the
    far end of the passage's first line."""
    prose = (
        "يبدأ النص من اليمين ويمتد إلى اليسار، وتقرأ الكلمات بهذا الاتجاه في كل سطر من"
        " أسطر الفقرة الطويلة التي تملأ عرض العمود بأكمله قبل أن تلتف إلى السطر التالي."
    )
    page = open_page(
        browser,
        serve(
            leaf_page("نص", f'<p id="prose">{prose}</p><p>فقرة بعد النص.</p>').replace(
                '<html lang="en">', '<html lang="ar" dir="rtl">'
            )
        ),
    )
    resized(page, 900, 600)
    fragments = page.evaluate(
        """words => {
          const text = document.querySelector('#prose').firstChild;
          const start = text.data.indexOf(words);
          const range = document.createRange();
          range.setStart(text, start);
          range.setEnd(text, text.data.length - 1);
          return [...range.getClientRects()].filter(r => r.width && r.height)
            .map(r => r.toJSON());
        }""",
        "من اليمين",
    )
    first, last = fragments[0], fragments[-1]
    # The passage wraps, and its first line runs far past the box's width from its
    # first word, which stands far enough from the room's left edge for the box's whole
    # place, so the two ends of that line are told apart.
    assert len(fragments) > 1 and first["right"] - first["left"] > 400, fragments
    select(
        page,
        (first["right"] - 2, first["top"] + first["height"] / 2),
        (last["left"] + 2, last["top"] + last["height"] / 2),
    )
    expect(page.locator(".lf-fab-input")).to_be_visible()
    rendered(page)
    selected = page.evaluate(
        """() => [...getSelection().getRangeAt(0).getClientRects()]
          .find(r => r.width && r.height).toJSON()"""
    )
    assert selected["right"] - selected["left"] > 400, selected
    box = page.evaluate(RECT, ".lf-fab-bar")
    prose_box = page.evaluate(RECT, "#prose")
    assert box["top"] >= prose_box["bottom"], (box, prose_box)
    assert box["right"] == pytest.approx(selected["right"], abs=1), (box, selected)


def test_a_box_beside_words_that_start_in_a_padded_element_stands_at_their_line(
    browser, serve
):
    """A selection that starts across a whole padded element attaches to its first
    word's line, not to the element's padding above it, so a box beside it stands
    where its card's first message will, level with the words."""
    rest = "and the rest of the paragraph runs on past the chip. " * 6
    page = open_page(
        browser,
        serve(
            leaf_page(
                "Chip",
                '<p id="prose"><span style="display:inline-block;padding:36px 48px">'
                f"First words</span> {rest}</p>",
            )
        ),
    )
    resized(page, 1700, 800)
    words = page.evaluate(
        """() => {
          const prose = document.querySelector('#prose');
          const chip = prose.firstElementChild.firstChild;
          const range = document.createRange();
          range.setStart(prose, 0);
          range.setEnd(prose.lastChild, 30);
          getSelection().removeAllRanges();
          getSelection().addRange(range);
          const first = document.createRange();
          first.setStart(chip, 0);
          first.setEnd(chip, 1);
          return first.getBoundingClientRect().toJSON();
        }"""
    )
    page.keyboard.press("c")
    expect(page.locator(".lf-fab-input")).to_be_visible()
    rendered(page)
    box = page.locator(".lf-fab-bar")
    rect = page.evaluate(RECT, ".lf-fab-bar")
    side = SIDES[box.get_attribute("data-lf-placement")]
    assert side == "right", side
    assert (
        stands(side, rect, words, page.evaluate(RECT, "#prose"), first_slot(page, rect))
        == "level with the words"
    ), (rect, words)


def test_a_comment_keeps_its_measure_when_its_passage_scrolls_away(browser, serve):
    page = open_page(
        browser,
        serve(
            leaf_page(
                "Comment width through scroll",
                '<div style="height:650px"></div>'
                '<p id="subject">Keep the long comment with this passage.</p>'
                '<div style="height:1800px"></div>',
            )
        ),
    )
    resized(page, 900, 600)
    target = page.locator("#subject")
    target.evaluate(
        "node => scrollTo(0, node.getBoundingClientRect().top + scrollY - 400)"
    )
    rendered(page)
    target.click(modifiers=["Alt"], position={"x": 30, "y": 10})
    write(page.locator(".lf-fab-input"), "Keep these words while the page leaves. " * 6)
    rendered(page)
    bar = page.locator(".lf-fab-bar")
    expect(bar).to_have_attribute("data-lf-plane", "page")
    width = bar.bounding_box()["width"]

    page.mouse.wheel(0, 1500)
    scroll_settled(page)
    expect(bar).to_have_attribute("data-lf-plane", "page")
    away = bar.bounding_box()
    assert away["y"] + away["height"] < 0, away
    assert abs(away["width"] - width) <= 1
    page.mouse.wheel(0, -1500)
    scroll_settled(page)
    expect(bar).to_have_attribute("data-lf-plane", "page")
    assert abs(bar.bounding_box()["width"] - width) <= 1


@pytest.mark.parametrize("scaled_firefox", ["1.1"], indirect=True)
def test_a_box_the_window_takes_in_keeps_its_far_edge_at_a_fractional_zoom(
    scaled_firefox, serve
):
    """At a zoom that leaves the window a fraction of a pixel wide, as Firefox's 110%
    does, a comment box that stands by its right edge left of its words keeps that edge
    still as a scroll carries the words' first line past the window's top and the
    window takes the box in. Firefox lays out in sixtieths of a pixel, so the edge may
    land one of them off."""
    page = open_page(
        scaled_firefox,
        serve(
            leaf_page(
                "Beside the words",
                '<p id="subject" style="position: absolute; top: 400px;'
                ' right: 24px; width: 360px">'
                + "A paragraph at the window's edge, with room to comment"
                " only left of it. " * 8 + '</p><div style="height: 3000px"></div>',
            )
        ),
        context=scaled_firefox.new_context(viewport={"width": 1280, "height": 800}),
    )
    assert page.evaluate("visualViewport.width % 1") > 0.1
    page.locator("#subject").click(modifiers=["Alt"])
    bar = page.locator(".lf-fab-bar")
    expect(bar).to_have_attribute("data-lf-placement", re.compile("^left"))
    expect(bar).to_have_attribute("data-lf-plane", "page")
    rendered(page)
    beside = page.evaluate(RECT, ".lf-fab-bar")
    page.mouse.wheel(0, 500)
    scroll_settled(page)
    expect(bar).to_have_attribute("data-lf-plane", "window")
    rendered(page)
    taken = page.evaluate(RECT, ".lf-fab-bar")
    assert taken["right"] == pytest.approx(beside["right"], abs=1 / 60), (beside, taken)


def test_a_send_in_the_task_that_scrolls_the_page_opens_the_card_where_the_box_stood(
    browser, serve
):
    """A comment sent in the task that scrolled the page opens its card where the box
    stood once the page scrolled, not where the box stood before. Chrome reports an
    anchored box's old client rectangle for a frame or two after a scroll, so a frame
    read then is off by the scroll."""
    page = open_page(
        browser,
        serve(
            leaf_page(
                "Send in the task that scrolls",
                '<div style="height:900px"></div>'
                '<p id="subject">Keep this comment by the passage it is about.</p>'
                '<div style="height:1800px"></div>',
            )
        ),
    )
    resized(page, 1280, 800)
    target = page.locator("#subject")
    target.evaluate(
        "node => scrollTo(0, node.getBoundingClientRect().top + scrollY - 200)"
    )
    rendered(page)
    page.keyboard.press("/")
    page.keyboard.insert_text("the passage it is about")
    page.keyboard.press("Enter")
    page.locator(".lf-fab-input").click()
    page.keyboard.insert_text("Why this passage?")
    rendered(page)
    bar = page.locator(".lf-fab-bar")
    expect(bar).to_have_attribute("data-lf-plane", "page")
    before = page.evaluate(RECT, ".lf-fab-bar")
    words = page.evaluate(RECT, "#subject")
    # Enter scrolls the page, and the composer's own handler sends in that same task,
    # with no frame drawn between them.
    page.evaluate("""() => addEventListener('keydown', (event) => {
      if (event.key === 'Enter') scrollBy({top: 120, behavior: 'instant'});
    }, {capture: true, once: true})""")
    page.keyboard.press("Enter")
    expect(page.locator(".lf-margin-preview")).to_have_css("opacity", "1")
    rendered(page)
    after = page.evaluate(RECT, ".lf-margin-preview")
    moved = page.evaluate(RECT, "#subject")
    assert moved["top"] == pytest.approx(words["top"] - 120, abs=1)
    # The card keeps the box's offset from the words it is about.
    assert after["top"] - moved["top"] == pytest.approx(
        before["top"] - words["top"], abs=2
    ), (before, words, after, moved)


def test_a_multiline_comment_box_near_a_window_edge_anchors_one_edge(browser, serve):
    """A comment box standing clear of the window's top by less than a line holds its
    top edge still when linebreaks grow it, instead of expanding from the middle;
    scrolling room above its subject releases that hold and lets later lines grow up."""
    page = open_page(
        browser,
        serve(
            leaf_page(
                "Multiline edge pin",
                '<div style="height: 1200px"></div>'
                '<p id="subject" style="min-height: 750px">'
                "Decide which edge holds still when a comment wraps.</p>"
                '<div style="height: 1800px"></div>',
            )
        ),
    )
    bar = page.locator(".lf-fab-bar")
    inp = page.locator(".lf-fab-input")

    # Place a tall block 195px down in a 735x900 window so the composer opens above
    # it in the page plane with ~10px of headroom below the window's 8px top margin.
    resized(page, 735, 900)
    page.locator("#subject").evaluate(
        "node => scrollTo(0, node.getBoundingClientRect().top + scrollY - 195)"
    )
    rendered(page)
    page.locator("#subject").click(modifiers=["Alt"], position={"x": 30, "y": 10})
    expect(bar).to_have_attribute("data-lf-placement", re.compile("^top"))
    expect(bar).to_have_attribute("data-lf-plane", "page")
    write(inp, "First line")
    rendered(page)

    line1_bar = page.evaluate(RECT, ".lf-fab-bar")
    assert 12 <= line1_bar["top"] <= 24, line1_bar
    line1 = page.evaluate(RECT, ".lf-fab-bar .lf-compose-field")

    # Linebreaks grow downward from the pinned top edge, never expanding from the middle.
    page.keyboard.press("Shift+Enter")
    rendered(page)
    line2 = page.evaluate(RECT, ".lf-fab-bar .lf-compose-field")
    assert line2["top"] == pytest.approx(line1["top"], abs=0.5), (line1, line2)
    assert line2["bottom"] > line1["bottom"] + 10, (line1, line2)

    page.keyboard.press("Shift+Enter")
    rendered(page)
    line3 = page.evaluate(RECT, ".lf-fab-bar .lf-compose-field")
    assert line3["top"] == pytest.approx(line1["top"], abs=0.5), (line1, line3)
    assert line3["bottom"] > line2["bottom"] + 10, (line2, line3)

    # Scrolling up returns room above the subject: the pin releases, the box uncovers
    # the block, and the next line grows upward again.
    page.mouse.wheel(0, -250)
    scroll_settled(page)
    expect(bar).to_have_attribute("data-lf-plane", "page")
    rendered(page)
    scrolled_bar = page.evaluate(RECT, ".lf-fab-bar")
    scrolled_subject = page.evaluate(RECT, "#subject")
    assert scrolled_bar["bottom"] < scrolled_subject["top"], (
        scrolled_bar,
        scrolled_subject,
    )
    before_line4 = page.evaluate(RECT, ".lf-fab-bar .lf-compose-field")
    page.keyboard.press("Shift+Enter")
    rendered(page)
    line4 = page.evaluate(RECT, ".lf-fab-bar .lf-compose-field")
    assert line4["bottom"] == pytest.approx(before_line4["bottom"], abs=0.5), (
        before_line4,
        line4,
    )
    assert line4["top"] < before_line4["top"] - 10, (before_line4, line4)

    # Send still hands off the box's frame to its card.
    page.keyboard.type("Fourth line")
    rendered(page)
    before_send = page.evaluate(RECT, ".lf-fab-bar")
    page.keyboard.press("Enter")
    expect(page.locator(".lf-margin-preview")).to_have_css("opacity", "1")
    rendered(page)
    card = page.evaluate(RECT, ".lf-margin-preview")
    assert card["top"] == pytest.approx(before_send["top"], abs=2), (before_send, card)
