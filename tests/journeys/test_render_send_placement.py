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

from itertools import pairwise

import pytest
from browser.test_render_send_placement import (
    CASES,
    FIRST_LINE,
    PAGE,
    RECT,
    STEP,
    send_one,
    sent,
)
from browser.threads import append_agent_reply
from in_page import landing, render_send_placement
from interact_support import wait_for, yaml_document
from model_folds import leaf_page
from playwright.sync_api import expect
from render_cases_interaction import HOLD_MOTION
from render_harness import (
    judge_watches,
    open_page,
    pane_scroll_behavior,
    resized,
    scroll_writes,
    select,
    sending,
    told,
    write,
)

from leaf.log import event_log
from leaf.source.render_probes import rendered
from leaf_dev.example_data import named_source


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
