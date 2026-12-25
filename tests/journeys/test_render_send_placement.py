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

import io
import re
from itertools import pairwise

import pytest
from browser.threads import append_agent_reply
from in_page import anchored_box, landing, render_send_placement
from interact_support import wait_for, yaml_document
from model_folds import leaf_page
from PIL import Image, ImageDraw
from playwright.sync_api import expect
from render_cases_interaction import HOLD_MOTION
from render_harness import (
    judge_watches,
    open_page,
    pane_scroll_behavior,
    resized,
    scroll_writes,
    select,
    selection_field,
    sending,
    told,
    write,
)

from leaf.log import event_log
from leaf.source.render_probes import rendered
from leaf_dev.example_data import named_source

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
        page.locator(".lf-response-control").click()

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
    # Too little room right of the paragraph for the box's least width.
    "laptop-passage": ((1100, 900), False, FIRST_LINE, "below or above"),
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


def first_slot(page, rect):
    """Where a comment box's card will stand its first message: the box's frame
    reserves the card's head line above it (`--lf-card-line`)."""
    return rect["top"] + page.evaluate(
        "parseFloat(getComputedStyle(document.querySelector('.lf-anchored-comment-box'))"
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
    bar = page.locator(".lf-anchored-comment-box")
    expect(bar).to_have_attribute("data-lf-placement", re.compile(".+"))
    page.keyboard.insert_text(COMMENT)
    rendered(page)
    box_side = SIDES[bar.get_attribute("data-lf-placement")]
    # Both placement readings describe the complete frame, including the reserved
    # rows around the editor. The glyph test below measures the painted words.
    box = page.evaluate(RECT, ".lf-anchored-comment-box")
    box_first = first_slot(page, box)
    inline = anchored_box.held_edge(page)
    words, block = on.line(page), page.evaluate(RECT, on.block)
    touch_room = None
    if name == "touch-passage":
        touch_room = render_send_placement.comment_room(page)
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


def test_where_a_comment_stands_before_and_after_send(
    browser, serve, snapshot, tmp_path
):
    snapshot.check(
        yaml_document(
            "Where each case's comment box, and the thread card it became, stand.",
            {name: sent(browser, serve, name, tmp_path) for name in CASES},
        )
    )


MOTIONLESS = "card => card.getAnimations({subtree: true}).length === 0"


@pytest.mark.parametrize(
    "subject", ["shot-fit", "shot-fit-at-foot", "shot-actual", "pane"]
)
def test_a_card_grows_past_a_region_that_does_not_scroll_its_subject(
    browser, serve, subject
):
    """A card stands in the box that scrolls its row out of view. A screenshot in the
    page's flow scrolls nothing down, whether at Fit, which shows its whole image, or at
    100%, which only pans it sideways, and a pane the page scrolls scrolls nothing
    itself. So the answer that arrives grows the card rather than scrolling inside a
    card the shot or the pane cuts short. A shot spans both margins, so a comment
    ⌥-clicked into it stands above it, and the answer grows the card past the room above
    the shot into the window's room, over the shot's top, as a card beside its subject
    rises past the window's foot (margin-card.js, `rises`). The answer unfolds from
    nothing, so the card grows from where it stood, not from where the whole answer
    will stand it. The window's head then holds the card in, so it stands in the
    window's plane: a scroll of the page leaves it where it stands and writes nothing to
    it (comment-placement.js, `plane`)."""
    shot = None
    if subject.startswith("shot"):
        page = open_page(browser, serve(named_source("release-notes")))
        resized(page, 1440, 900)
        shot = page.locator("#rn-console-shot")
        slider = shot.get_by_role("radio", name="Slider", exact=True)
        slider.evaluate("node => node.scrollIntoView({block: 'center'})")
        slider.click()
        # The shot stands whole above the floating panel's band, where Leaf's own
        # landing brings it, so the answer grows the card beside it past the window's
        # foot.
        shot.evaluate(
            """(shot, foot) => scrollBy({
              top: shot.getBoundingClientRect().bottom - foot, behavior: 'instant'})""",
            landing.band(page)["bottom"],
        )
        if subject == "shot-fit-at-foot":
            shot.evaluate(
                "shot => scrollBy(0, shot.getBoundingClientRect().bottom - innerHeight)"
            )
            rendered(page)
        if subject == "shot-actual":
            shot.get_by_role("button", name="Image options").click()
            shot.get_by_role("button", name="100%", exact=True).click()
            page.keyboard.press("Escape")
        width = shot.bounding_box()["width"]
        shot.locator(".lf-shotcomparison").click(
            modifiers=["Alt"], position={"x": width / 4, "y": 80}
        )
    else:
        page = open_page(
            browser,
            serve(
                leaf_page(
                    "Notes in flow",
                    '<lf-pane id="notes" label="Notes"><div>'
                    '<p id="note">The export keeps each tenant in an archive.</p>'
                    + "<p>More notes on the export.</p>" * 4
                    + "</div></lf-pane>",
                )
            ),
        )
        resized(page, 1440, 900)
        pane_scroll_behavior(page, page.locator("#notes"), "flow")
        box = page.locator("#note").bounding_box()
        select(page, (box["x"] + 2, box["y"] + 10), (box["x"] + 150, box["y"] + 10))
        page.locator(".lf-response-control").click()
    write(page.locator(".lf-response-control"), "Why this?")
    with sending(page, "comment"):
        page.keyboard.press("Enter")
    card = page.locator(".lf-margin-preview")
    expect(card).to_be_visible()
    page.wait_for_function(MOTIONLESS, arg=card.element_handle())
    stood = card.bounding_box()
    root = next(
        event
        for event in reversed(event_log.read_events(serve.page_dir))
        if event["kind"] == "comment"
    )["id"]
    page.evaluate("() => {" + HOLD_MOTION + "}")
    append_agent_reply(
        serve.page_dir, root, "Because each tenant restores alone. " * 12
    )
    told(page)
    expect(card.locator(".lf-msg")).to_have_count(2)
    rendered(page)
    assert card.bounding_box() == pytest.approx(stood, abs=0.5)
    # The shift watch judges the step that grows the card past the window's edge on the
    # reading after it.
    for ms in (40, 80):
        page.evaluate("ms => window.__lfHeld.forEach(m => { m.currentTime = ms; })", ms)
        rendered(page)
    page.evaluate("() => window.__lfHeld.splice(0).forEach(m => m.play())")
    page.wait_for_function(MOTIONLESS, arg=card.element_handle())
    rendered(page)
    assert card.locator(".lf-thread-transcript").evaluate(
        "list => list.scrollHeight <= list.clientHeight + 1"
    ), card.evaluate("card => getComputedStyle(card).maxHeight")
    if shot:
        expect(card).to_have_attribute("data-lf-thread-placement", "above")
        box = card.bounding_box()
        assert box["y"] >= 0 and box["y"] + box["height"] <= 900, box
        top = box["y"]
        writes = scroll_writes(page, (5, 5, -5, 5))
        assert not [
            w
            for w in writes
            if any("lf-margin-preview" in step for step in w["target"])
        ], writes
        assert card.bounding_box()["y"] == pytest.approx(top, abs=0.5)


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
        page.locator(".lf-response-control").evaluate("el => el.scrollTo({top: 0})")
        rendered(page)
    if options:
        page.keyboard.press("Tab")
        rendered(page)
        page.locator(".lf-response-control").focus()
        rendered(page)
    if long == "passage":
        assert FIRST_LINE.line(page)["bottom"] > 0
    page.evaluate("""() => {
      const input = document.querySelector('.lf-response-control');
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
      const bar = document.querySelector('.lf-anchored-comment-box');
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
            page.locator(".lf-anchored-comment-box").get_by_role(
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
            # Reopening on a shorter window keeps both the page's words and the card in
            # view: the card stands whole in the room and clear of the words.
            # The page runs on below them, since a page at its end can't scroll to make
            # the card room.
            card.locator(".lf-margin-preview-close").click()
            page.locator("main").evaluate("el => (el.style.paddingBlockEnd = '300px')")
            resized(page, 1024, 600)
            page.locator(on.block).evaluate(
                "el => scrollTo(0, el.getBoundingClientRect().top + scrollY - innerHeight * .4)"
            )
            rendered(page)
            page.keyboard.press("Enter")
            rendered(page)
            room = render_send_placement.comment_room(page)
            shown = card.bounding_box()
            block = page.evaluate(RECT, on.block)
            top, bottom = shown["y"], shown["y"] + shown["height"]
            assert room["top"] - 1 <= top and bottom <= room["bottom"] + 1, (
                room,
                shown,
            )
            assert top >= block["bottom"] or bottom <= block["top"], (block, shown)
    judge_watches()
