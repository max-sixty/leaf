"""Reading and replying inside a margin thread card: its transcript's scrolling, the
reply editor's growth, and what a sent or arriving turn leaves in view."""

import base64
import re
from io import BytesIO
from itertools import pairwise

import pytest
from in_page import margin_card
from interact_support import append_carried_log_record
from PIL import Image
from playwright.sync_api import expect
from render_cases_interaction import (
    HOLD_MOTION,
    PANEL_PAGE,
    QUESTION_PAGE,
    panel_comment,
)
from render_cases_layout import solid_png
from render_harness import (
    PASTE_PNG,
    example_media,
    hold_routes,
    holding,
    leaf_page,
    margins_laid_out,
    open_page,
    pane_scroll_behavior,
    resized,
    rgb_pixel,
    round_trip,
    scroll_settled,
    sending,
    told,
    write,
    write_draft_elsewhere,
)

from browser.margin import (
    CARD_AT_REST,
    CARD_OUTLINE,
    COMMENT_ON_QUESTION,
    DRAFTING_CARD,
    LONG_THREAD,
    LONG_THREAD_PAGE,
    LONG_THREAD_ROOT,
    LOW_PASSAGE_PAGE,
    MARGIN_EDITOR_ROOTS,
    PANE_PIN_PAGE,
    _comment_on,
    _focused_editor_caret,
    card_and_reply,
    drafting_in_a_short_card,
    open_long_thread,
    send_anchored_comment,
)
from browser.threads import THREAD_BARS_TAKE_ROOM, append_agent_reply
from leaf.serving import media as media_model
from leaf.source.render_probes import rendered
from leaf_dev.browser import PANEL_THREAD, devtools, text_field
from leaf_dev.in_page import control_name, layout_passes
from leaf_dev.rings import ring_faults, rings_drawn

pytestmark = pytest.mark.shifts_unsurveyed


@pytest.mark.parametrize("long", [False, True], ids=["fitting", "overflowing"])
def test_floating_thread_chains_scrolling_to_its_page(browser, serve, long):
    """A floating thread scrolls its turns, then the document at either edge.

    A fitting transcript must not swallow the wheel just because it could scroll
    with more messages. This also protects overflowing threads at their boundaries.
    """
    source = leaf_page(
        "Scroll a contextual thread",
        '<div style="height: 80vh"></div>'
        '<p id="open">Review the open questions.</p>'
        '<div style="height: 180vh"></div>',
    )
    page = open_page(
        browser, serve(source, events=LONG_THREAD if long else [LONG_THREAD_ROOT])
    )
    resized(page, 1440, 900)
    # The paragraph stands mid-window, so the page has room to scroll either way at the
    # thread's edges.
    page.locator("#open").evaluate("el => el.scrollIntoView({block: 'center'})")
    page.locator('[data-lf-margin-for="open"] .lf-margin-marker').click()
    card = page.locator(".lf-margin-preview")
    expect(card).to_be_visible()
    transcript = card.locator(".lf-thread-transcript")
    room = transcript.evaluate("node => node.scrollHeight - node.clientHeight")
    assert (room > 0) == long

    if long:
        transcript.evaluate(
            "node => node.scrollTop = (node.scrollHeight - node.clientHeight) / 2"
        )
        before = transcript.evaluate("node => node.scrollTop")
        page_at = page.evaluate("scrollY")
        transcript.hover()
        page.mouse.wheel(0, -80)
        page.wait_for_function(
            "([node, before]) => node.scrollTop < before",
            arg=[transcript.element_handle(), before],
        )
        scroll_settled(page, ".lf-margin-preview .lf-thread-transcript")
        assert page.evaluate("scrollY") == page_at

    for direction in (-1, 1):
        transcript.evaluate(
            "(node, direction) => node.scrollTop = direction < 0 ? 0 : node.scrollHeight",
            direction,
        )
        # Each edge takes a wheel gesture of its own. Firefox keeps a gesture on the box
        # it last scrolled until the pointer leaves that box or 1.5 s pass, so the
        # pointer leaves the transcript and comes back to start one.
        page.mouse.move(2, 300)
        transcript.hover()
        page_at = page.evaluate("scrollY")
        page.mouse.wheel(0, direction * 80)
        page.wait_for_function(
            "([before, direction]) => (scrollY - before) * direction > 20",
            arg=[page_at, direction],
        )
        scroll_settled(page)
        expect(card).to_be_visible()


@pytest.mark.parametrize("long", [False, True], ids=["fitting", "overflowing"])
def test_floating_thread_pages_on_to_its_page(browser, serve, long):
    """With a floating thread focused, d/u page its turns, then the document at
    either edge, as the wheel does, and go on paging it once the thread has
    scrolled out of view."""
    source = leaf_page(
        "Page through a contextual thread",
        '<div style="height: 80vh"></div>'
        '<p id="open">Review the open questions.</p>'
        '<div style="height: 400vh"></div>',
    )
    page = open_page(
        browser, serve(source, events=LONG_THREAD if long else [LONG_THREAD_ROOT])
    )
    page.emulate_media(reduced_motion="reduce")
    resized(page, 1440, 900)
    # The paragraph stands mid-window, so the page has room to scroll either way at the
    # thread's edges.
    page.locator("#open").evaluate("el => el.scrollIntoView({block: 'center'})")
    page.locator('[data-lf-margin-for="open"] .lf-margin-marker').click()
    card = page.locator(".lf-margin-preview")
    expect(card.locator("leaf-text")).to_be_focused()
    # The click puts the caret in the reply (records/thread/focus.js, `openingPart`); Escape
    # stands the user on the thread.
    page.keyboard.press("Escape")
    expect(card.locator(".lf-page-thread")).to_be_focused()
    transcript = card.locator(".lf-thread-transcript")
    assert (
        transcript.evaluate("box => box.scrollHeight - box.clientHeight") > 0
    ) == long

    for key, edge in (("u", "0"), ("d", "box.scrollHeight")):
        transcript.evaluate(f"box => box.scrollTop = {edge}")
        if long:
            transcript.evaluate(
                "box => box.scrollTop = (box.scrollHeight - box.clientHeight) / 2"
            )
            before = transcript.evaluate("box => box.scrollTop")
            page_at = page.evaluate("scrollY")
            page.keyboard.press(key)
            assert transcript.evaluate("box => box.scrollTop") != before
            assert page.evaluate("scrollY") == page_at
            transcript.evaluate(f"box => box.scrollTop = {edge}")
        page_at = page.evaluate("scrollY")
        page.keyboard.press(key)
        moved = page.evaluate("scrollY") - page_at
        assert moved > 20 if key == "d" else moved < -20
        expect(card).to_be_visible()

    transcript.evaluate("box => box.scrollTop = box.scrollHeight")
    for _ in range(8):
        if not card.evaluate("card => card.getBoundingClientRect().bottom > 0"):
            break
        page.keyboard.press("d")
        # The card follows document scrolling during rendering. Read its delivered
        # position before deciding whether another press is needed.
        rendered(page)
    expect(card.locator(".lf-page-thread")).to_be_focused()
    assert not card.evaluate("card => card.getBoundingClientRect().bottom > 0"), {
        "scroll": page.evaluate("scrollY"),
        "card": card.evaluate("card => card.getBoundingClientRect().toJSON()"),
    }
    for key in ("d", "u"):
        page_at = page.evaluate("scrollY")
        page.keyboard.press(key)
        moved = page.evaluate("scrollY") - page_at
        assert moved > 20 if key == "d" else moved < -20, {
            "key": key,
            "before": page_at,
            "moved": moved,
            "geometry": card.evaluate("""card => ({
                scroll: scrollY,
                limit: document.scrollingElement.scrollHeight - innerHeight,
                card: card.getBoundingClientRect().toJSON(),
                transcript: card.querySelector('.lf-thread-transcript').scrollTop,
            })"""),
        }


@pytest.mark.parametrize("height", [900, 250])
def test_the_margin_reply_outside_the_transcript_shows_its_whole_ring(
    browser, serve, height
):
    """Scrolling moves turns under the head line while it and the reply row stay put,
    outside the scrollport, and at the transcript's end its last turn stops above the
    row."""
    page, preview, transcript = open_long_thread(browser, serve, height)
    header = preview.locator(".lf-margin-thread-controls")
    row = preview.locator(".lf-thread-reply")
    transcript.evaluate("list => list.scrollTop = 0")
    rendered(page)
    # The clip starts a ring's room above the first head, the room the transcript keeps
    # over its turns, so a focus ring stays whole.
    ring_top = transcript.evaluate(
        "list => parseFloat(getComputedStyle(list).paddingTop)"
    )
    first = preview.locator(".lf-thread-transcript .lf-msg-head").first.bounding_box()
    assert first["y"] - transcript.bounding_box()["y"] >= ring_top - 0.5
    original = [header.bounding_box(), row.bounding_box()]
    assert original[0]["y"] + original[0]["height"] <= transcript.bounding_box()["y"]
    # A message's name rides with its words: neither sticks.
    tops = """list => ['.lf-msg-head', '.lf-msg-body'].map(
      (part) => list.querySelector(`:scope > .lf-msg ${part}`).getBoundingClientRect().top)"""
    before = transcript.evaluate(tops)
    transcript.evaluate("list => list.scrollTop = 40")
    rendered(page)
    assert header.bounding_box() == pytest.approx(original[0], abs=0.5)
    assert row.bounding_box() == pytest.approx(original[1], abs=0.5)
    after = transcript.evaluate(tops)
    assert [b - a for a, b in zip(after, before, strict=True)] == pytest.approx(
        [40, 40], abs=0.5
    ), (before, after)

    reply = text_field(preview, name="Reply", exact=True)
    page.keyboard.press("Tab")
    reply.focus()
    expect(reply).to_be_focused()
    [ring] = [
        ring
        for ring in rings_drawn(page)
        if ring["sample"] and "lf-compose-field" in ring["who"]
    ]
    assert ring["cuts"] == []
    # The scrollport keeps the last message's half-gap band flush above the reply row,
    # so the turns stop above the row with room for a rewrite's ring.
    transcript.evaluate(
        """list => {
          const end = list.scrollHeight - list.clientHeight;
          if (list.scrollTop < end) list.scrollTop = end;
        }"""
    )
    rendered(page)
    last = transcript.locator(":scope > .lf-msg").last.bounding_box()
    assert last["y"] + last["height"] <= row.bounding_box()["y"] + 0.5, (
        last,
        row.bounding_box(),
    )


def test_a_margin_card_is_one_frame_that_rings_for_its_thread(browser, serve):
    """The card is the thread's one frame. The thread the keyboard opens a card onto
    fills it with no tint and no ring of its own, and the card wears the ring, whole,
    at its own edge. The reply field keeps its box, running to the card's sides.

    It doesn't ring and tint the thread inside the card's border, a frame in a frame
    with the reply field a third box inside that.
    """
    page = open_page(browser, serve(LONG_THREAD_PAGE, events=[LONG_THREAD_ROOT]))
    page.emulate_media(reduced_motion="reduce")
    resized(page, 1440, 900)
    marker = page.locator('[data-lf-margin-for="open"] .lf-margin-marker')
    page.keyboard.press("Tab")  # keyboard modality, so the thread's focus is visible
    marker.focus()
    page.keyboard.press("Enter")
    thread = page.locator(".lf-margin-preview .lf-page-thread")
    expect(thread).to_be_focused()
    assert thread.evaluate("node => node.matches(':focus-visible')")
    rendered(page)
    drawn = rings_drawn(page)
    worn = [(seen["who"].split(" ")[0], seen["rule"]) for seen in drawn if seen["here"]]
    assert [who for who, _rule in worn] == ["div.lf-margin-preview-card"], drawn
    # The card reads its thread's keyboard focus via `data-lf-focus-face="over"` and wears the ring for it.
    assert '[data-lf-focus-face="over"]' in worn[0][1], drawn
    assert not (faults := ring_faults(drawn, "on a card the keyboard opened")), (
        "\n".join(faults)
    )
    frame = page.locator(".lf-margin-preview").evaluate(
        """(card) => {
        const thread = card.querySelector('.lf-page-thread');
        const words = thread.querySelector('.lf-msg-body');
        const field = thread.querySelector('.lf-thread-reply .lf-compose-field');
        const x = (node) => {
            const box = node.getBoundingClientRect();
            return [Math.round(box.left), Math.round(box.right)];
        };
        return {card: Math.round(card.getBoundingClientRect().left),
                ground: getComputedStyle(thread).backgroundColor,
                words: x(words), field: x(field),
                fieldBorder: getComputedStyle(field).borderTopStyle,
                inset: Math.round(words.getBoundingClientRect().left
                                  - card.getBoundingClientRect().left)};
    }"""
    )
    # The thread paints no ground, so the card's paper shows through it.
    assert frame["ground"] == "rgba(0, 0, 0, 0)", frame
    assert frame["fieldBorder"] == "solid", frame
    # The field's box runs to the card's sides, inside its border; words share the
    # conversation's reading inset, rather than gaining a second frame.
    assert frame["field"][0] - frame["card"] == 1, frame
    assert frame["inset"] == 15, frame


def test_a_card_reply_s_ring_stands_over_an_error_about_it(browser, serve):
    """The ring the card's reply box wears while it holds the caret stands one band
    inside the box's edge, so an error about the box, which covers its words to that
    edge, leaves the ring whole."""
    page = open_page(browser, serve(LONG_THREAD_PAGE, events=[LONG_THREAD_ROOT]))
    resized(page, 1440, 900)
    marker = page.locator('[data-lf-margin-for="open"] .lf-margin-marker')
    page.keyboard.press("Tab")  # keyboard modality, so the box's focus is visible
    marker.focus()
    page.keyboard.press("Enter")
    reply = page.locator(".lf-margin-preview .lf-thread-reply leaf-text")
    reply.focus()
    expect(reply).to_be_focused()
    margin_card.fail_draft(reply, "Draft kept; can't be edited here")
    expect(page.locator(".lf-margin-preview .lf-compose-error")).to_be_visible()
    rendered(page)
    drawn = rings_drawn(page)
    assert any(".lf-compose-field" in seen["rule"] for seen in drawn), drawn
    assert not (faults := ring_faults(drawn, "under an error")), "\n".join(faults)


def test_a_reply_next_question_lands_on_rings_its_card(browser, serve):
    """Next question lands on the agent's long question in its card, and the card wears
    the ring, whole, as for the thread itself: the card is the thread's one frame. A
    message wearing its own outline would be a frame in the frame whose top its sticky
    head paints over."""
    question = {**LONG_THREAD[1], "question": True}
    page = open_page(
        browser, serve(LONG_THREAD_PAGE, events=[LONG_THREAD_ROOT, question])
    )
    page.emulate_media(reduced_motion="reduce")
    resized(page, 1440, 900)
    page.keyboard.press("q")
    message = page.locator(
        f'.lf-margin-preview .lf-msg[data-lf-event="{question["id"]}"]'
    )
    expect(message).to_be_focused()
    rendered(page)
    drawn = rings_drawn(page)
    worn = [seen["who"].split(" ")[0] for seen in drawn if seen["here"]]
    assert worn == ["div.lf-margin-preview-card"], drawn
    assert not (faults := ring_faults(drawn, "on the reply Next question reached")), (
        "\n".join(faults)
    )


def test_next_question_rings_the_options_a_card_message_asks_with_whole(browser, serve):
    """Next question lands on the options a reply in a card asks with, and their
    location ring stands whole inside the card's transcript. The ring stands a region's
    gap out, so a transcript that kept only a control's room past its sides would cut
    the ring's whole inline end and the foot of its corners."""
    question = {
        "kind": "reply",
        "author": "agent",
        "agent": "Claude",
        "parent": LONG_THREAD_ROOT["id"],
        "responds": LONG_THREAD_ROOT["id"],
        "revision": 1,
        "text": "Shall I merge it?\n\n"
        '<lf-options id="merge">'
        '<lf-option id="merge-go" label="Merge it once CI passes"><strong>Merge it once CI passes</strong></lf-option>'
        '<lf-option id="merge-read" label="I will read the diff first"><strong>I will read the diff first</strong> '
        "</lf-option></lf-options>",
        "id": "b" * 32,
    }
    page = open_page(
        browser, serve(LONG_THREAD_PAGE, events=[LONG_THREAD_ROOT, question])
    )
    page.emulate_media(reduced_motion="reduce")
    resized(page, 1440, 900)
    page.keyboard.press("q")
    options = page.locator(".lf-margin-preview lf-options#merge")
    expect(options).to_be_focused()
    expect(options).to_have_attribute("data-lf-question", "1")
    drawn = rings_drawn(page)
    assert any(seen["who"] == control_name.named(options) for seen in drawn), drawn
    assert not (faults := ring_faults(drawn, "on the options Next question reached")), (
        "\n".join(faults)
    )


# An agent reply that asks with options and runs on long past them, and a summary
# folding that reply alone: the opened fold reaches past a card's foot, so a card at its
# end that followed the growth would carry what the user opened it for above its top.
ASKING_REPLY = {
    "kind": "reply",
    "author": "agent",
    "agent": "Claude",
    "parent": LONG_THREAD_ROOT["id"],
    "responds": LONG_THREAD_ROOT["id"],
    "revision": 1,
    "text": "Which layer first?\n\n"
    '<lf-options id="first">'
    '<lf-option id="first-menu" label="The menu">The menu</lf-option>'
    '<lf-option id="first-dialog" label="The dialog">The dialog</lf-option>'
    "</lf-options>\n\n"
    f"{LONG_THREAD[1]['text']}",
    "id": "b" * 32,
}
FOLDED_ASK = [
    LONG_THREAD_ROOT,
    ASKING_REPLY,
    {
        "kind": "summary",
        "author": "agent",
        "agent": "Claude",
        "session": "s",
        "thread": LONG_THREAD_ROOT["id"],
        "from": ASKING_REPLY["id"],
        "through": ASKING_REPLY["id"],
        "text": "Both layers close to the page. **Still open:** which goes first.",
    },
]

# Where a node stands against the transcript's box, and how far the transcript runs on
# below the node's top.
STANDS_IN_TRANSCRIPT = """(list, node) => {
  const box = list.getBoundingClientRect();
  const at = node.getBoundingClientRect();
  return { box: [box.top, box.bottom], at: [at.top, at.bottom],
           after: list.scrollHeight - (at.top - box.top + list.scrollTop),
           room: list.clientHeight };
}"""


def assert_shown_in_transcript(transcript, node):
    shown = transcript.evaluate(STANDS_IN_TRANSCRIPT, node.element_handle())
    # The transcript runs on past what the user went to by more than it shows, so
    # standing at its end would hide it.
    assert shown["after"] > shown["room"], f"its end would show it: {shown}"
    assert shown["box"][0] - 1 <= shown["at"][0], shown
    assert shown["at"][1] <= shown["box"][1] + 1, shown


def test_next_question_shows_options_a_summary_folds_in_a_card(browser, serve):
    """Next question lands on the options a summary folds in a card's transcript, and
    the transcript shows them. The card stood at its end, so a transcript that followed
    the opened fold's growth as news at that end left the options above its top."""
    page = open_page(browser, serve(LONG_THREAD_PAGE, events=FOLDED_ASK))
    page.emulate_media(reduced_motion="reduce")
    resized(page, 1440, 900)
    page.keyboard.press("q")
    options = page.locator(".lf-margin-preview lf-options#first")
    expect(options).to_be_focused()
    scroll_settled(page, ".lf-margin-preview .lf-thread-transcript")
    rendered(page)
    transcript = page.locator(".lf-margin-preview .lf-thread-transcript")
    expect(transcript.locator(".lf-summary-expand")).to_have_attribute(
        "aria-expanded", "true"
    )
    assert_shown_in_transcript(transcript, options)


def test_a_fold_opened_in_a_card_at_its_end_stays_where_it_was_pressed(browser, serve):
    """A summary's fold the user opens by its press, in a card standing at its end,
    keeps the press in view with the messages it folded below it. The transcript
    followed the opened messages' growth as news at its end, carrying the press and
    everything it opened above the transcript's top."""
    page = open_page(browser, serve(LONG_THREAD_PAGE, events=FOLDED_ASK))
    page.emulate_media(reduced_motion="reduce")
    resized(page, 1440, 900)
    page.locator('[data-lf-margin-for="open"] .lf-margin-marker').click()
    transcript = page.locator(".lf-margin-preview .lf-thread-transcript")
    expect(transcript).to_be_visible()
    rendered(page)
    press = transcript.locator(".lf-summary-expand")
    press.click()
    expect(press).to_have_attribute("aria-expanded", "true")
    scroll_settled(page, ".lf-margin-preview .lf-thread-transcript")
    rendered(page)
    assert_shown_in_transcript(transcript, press)


def test_a_short_fold_pressed_in_a_full_card_stays_under_the_pointer(browser, serve):
    """A summary's fold that folds one short message, pressed in a card whose
    transcript stands at its end, opens below its press with the press where it was,
    so a second press closes it again. The transcript followed the opened message's
    growth as news at its end and moved the press up by the message's height."""
    folded = LONG_THREAD[-1]
    later = [
        {
            "kind": "reply",
            "author": "agent",
            "agent": "Claude",
            "parent": folded["id"],
            "responds": folded["id"],
            "revision": 1,
            "text": "The first two close to the page now.",
            "id": "d" * 32,
        },
        {
            "kind": "summary",
            "author": "agent",
            "agent": "Claude",
            "session": "s",
            "thread": LONG_THREAD_ROOT["id"],
            "from": folded["id"],
            "through": folded["id"],
            "text": "You asked for the first two.",
        },
    ]
    page = open_page(browser, serve(LONG_THREAD_PAGE, events=[*LONG_THREAD, *later]))
    page.emulate_media(reduced_motion="reduce")
    resized(page, 1440, 900)
    page.locator('[data-lf-margin-for="open"] .lf-margin-marker').click()
    transcript = page.locator(".lf-margin-preview .lf-thread-transcript")
    expect(transcript).to_be_visible()
    scroll_settled(page, ".lf-margin-preview .lf-thread-transcript")
    rendered(page)
    press = transcript.locator(".lf-summary-expand")
    was = press.evaluate("node => node.getBoundingClientRect().top")
    press.click()
    expect(press).to_have_attribute("aria-expanded", "true")
    opened = transcript.locator(f'.lf-msg[data-lf-event="{folded["id"]}"]')
    expect(opened).to_be_visible()
    scroll_settled(page, ".lf-margin-preview .lf-thread-transcript")
    rendered(page)
    now = press.evaluate("node => node.getBoundingClientRect().top")
    assert abs(now - was) <= 1, f"the press moved from {was} to {now}"


def test_replies_after_next_question_follow_the_card_s_end(browser, serve):
    """Replies that arrive while the user stays on the options Next question reached
    show at the card's end, with the options still in view. The landing on the options
    held the transcript where it stood for as long as the user made no other input, so
    replies grew out of sight below it."""
    question = {
        "kind": "reply",
        "author": "agent",
        "agent": "Claude",
        "parent": LONG_THREAD_ROOT["id"],
        "responds": LONG_THREAD_ROOT["id"],
        "revision": 1,
        "text": "Which layer first?\n\n"
        '<lf-options id="first">'
        '<lf-option id="first-menu" label="The menu">The menu</lf-option>'
        '<lf-option id="first-dialog" label="The dialog">The dialog</lf-option>'
        "</lf-options>",
        "id": "b" * 32,
    }
    page = open_page(
        browser, serve(LONG_THREAD_PAGE, events=[LONG_THREAD_ROOT, question])
    )
    page.emulate_media(reduced_motion="reduce")
    resized(page, 1440, 560)
    page.keyboard.press("q")
    options = page.locator(".lf-margin-preview lf-options#first")
    expect(options).to_be_focused()
    transcript = page.locator(".lf-margin-preview .lf-thread-transcript")
    last = None
    for words in (
        "While you choose: the menu closes on Escape and on a press outside it.",
        "And the dialog closes on Escape too, returning focus to what opened it.",
    ):
        reply = append_agent_reply(serve.page_dir, question["id"], words)
        told(page)
        last = transcript.locator(f'.lf-msg[data-lf-event="{reply["id"]}"]')
        expect(last).to_be_attached()
    assert last
    scroll_settled(page, ".lf-margin-preview .lf-thread-transcript")
    rendered(page)
    reached = transcript.evaluate(
        "list => list.scrollHeight - list.clientHeight - list.scrollTop"
    )
    assert reached <= 1, f"the transcript stopped {reached}px short of its end"
    shown = transcript.evaluate(STANDS_IN_TRANSCRIPT, options.element_handle())
    assert shown["box"][0] - 1 <= shown["at"][0], shown
    assert shown["at"][1] <= shown["box"][1] + 1, shown


# The long thread's section a window's height and more below the page's top, with the
# page going on past it, so Next question from the top travels to it.
FAR_THREAD_PAGE = leaf_page(
    "Far thread",
    '<h1 id="title">Far thread</h1><div style="height: 150vh"></div>'
    '<section id="open"><h2>What this leaves open</h2>'
    "<p>Two layers close onto the control that opened them rather than the page.</p>"
    '</section><div style="height: 200vh"></div>',
)


def test_next_question_brings_options_in_a_card_s_answer_into_view(browser, serve):
    """Next question from the page's top reaches the options an agent's reply asks with,
    in the card of a thread on words far below, and the window shows them, and Back
    returns to the top. Focus went into the card while the card stood by its words
    below the window, and the page stayed at its top."""
    question = {
        "kind": "reply",
        "author": "agent",
        "agent": "Claude",
        "parent": LONG_THREAD_ROOT["id"],
        "responds": LONG_THREAD_ROOT["id"],
        "revision": 1,
        "text": "Which job first?\n\n"
        '<lf-options id="order">'
        '<lf-option id="order-mounts" label="Put the mounts back">'
        "<strong>Put the mounts back</strong></lf-option>"
        '<lf-option id="order-camera" label="Install the camera">'
        "<strong>Install the camera</strong></lf-option>"
        "</lf-options>",
        "id": "b" * 32,
    }
    page = open_page(
        browser, serve(FAR_THREAD_PAGE, events=[LONG_THREAD_ROOT, question])
    )
    page.emulate_media(reduced_motion="reduce")
    resized(page, 1440, 900)
    page.keyboard.press("q")
    options = page.locator(".lf-margin-preview lf-options#order")
    expect(options).to_be_focused()
    expect(options).to_be_in_viewport(ratio=1)
    page.go_back()
    expect(page.locator("#open")).to_be_attached()
    page.wait_for_function("scrollY === 0")


def test_next_question_opens_a_long_question_clear_of_its_words_far_below(
    browser, serve
):
    """Next question from the page's top opens a long question on words far below, in a
    window with no margin to stand it beside them, and once the page lands the card
    stands clear of the words. It chose its side as it opened, over words still below
    the window, and the walk's landing then left it covering them."""
    question = {
        **LONG_THREAD[1],
        "text": "Should the old layer close to the page or to the control? " * 14,
        "question": True,
    }
    page = open_page(
        browser, serve(FAR_THREAD_PAGE, events=[LONG_THREAD_ROOT, question])
    )
    resized(page, 1000, 700)
    page.keyboard.press("q")
    card = page.locator(".lf-margin-preview")
    expect(card.locator(f'.lf-msg[data-lf-event="{question["id"]}"]')).to_be_focused()
    scroll_settled(page)
    page.wait_for_function(CARD_AT_REST)
    rendered(page)
    words = page.locator("#open p").bounding_box()
    stands = card.bounding_box()
    assert stands["height"] > 300, stands
    assert (
        stands["y"] >= words["y"] + words["height"]
        or stands["y"] + stands["height"] <= words["y"]
    ), {"card": stands, "words": words}
    # Once it stands, a scroll no input makes leaves the page where it went.
    landed = page.evaluate("scrollY")
    page.evaluate("scrollBy(0, 120)")
    scroll_settled(page)
    page.wait_for_function(CARD_AT_REST)
    rendered(page)
    assert page.evaluate("scrollY") == landed + 120


# Whether a message stands wholly between the transcript's top and the reply row pinned
# over its foot, which is the part of the transcript the user can read.
SHOWN_ABOVE_THE_REPLY = """message => {
  const list = message.closest('.lf-thread-transcript').getBoundingClientRect();
  const reply = message.closest('.lf-page-thread').querySelector(':scope > .lf-thread-view > .lf-thread-reply-box > .lf-thread-reply')
    .getBoundingClientRect();
  const box = message.getBoundingClientRect();
  return {shown: box.top >= list.top - 0.5 && box.bottom <= reply.top + 0.5,
          message: [box.top, box.bottom], list: list.top, reply: reply.top};
}"""


def long_thread_in_reply(browser, serve):
    """The long thread's margin card with the user in its reply box, where the click
    that opened it put them. Scroll anchoring is off on the transcript, so every move
    read is the runtime's own."""
    page, preview, transcript = open_long_thread(browser, serve)
    transcript.evaluate("list => list.style.overflowAnchor = 'none'")
    editor = preview.locator("leaf-text")
    expect(editor).to_be_focused()
    rendered(page)
    return page, preview, editor, transcript


# Where a card's reply box stands: its top and its foot.
REPLY_BOX = """card => {
  const box = card.querySelector('.lf-thread-reply leaf-text').getBoundingClientRect();
  return [box.top, box.bottom];
}"""


def agent_says(page, page_dir, words):
    """The agent's reply to the long thread's opening comment, told to the page."""
    append_carried_log_record(
        page_dir,
        {
            "kind": "reply",
            "author": "agent",
            "agent": "Claude",
            "parent": LONG_THREAD_ROOT["id"],
            "revision": 1,
            "text": words,
        },
    )
    told(page)


@pytest.mark.parametrize(
    ("size", "side"), [((1440, 900), "right"), ((1000, 600), "below")]
)
def test_news_at_a_card_s_end_shows_where_its_held_edge_keeps_the_reply_still(
    browser, serve, size, side
):
    """The caret a click's opening leaves in the empty box holds no line, so the card
    keeps its top and the answer the user waits for shows at once, growing the card
    down past the box. Once the user types there, a card beside its words keeps the
    box's top, so an answer shows at once and grows it up, the box staying where it
    stood; a card under its words keeps its top, so an answer waits behind the card's
    notice (margin-card.js, `keptLine`, `endNewsMoves`)."""
    page = open_page(browser, serve(LONG_THREAD_PAGE, events=[LONG_THREAD_ROOT]))
    resized(page, *size)
    page.locator('[data-lf-margin-for="open"] .lf-margin-marker').click()
    preview = page.locator(".lf-margin-preview")
    expect(preview).to_have_attribute("data-lf-thread-placement", side)
    box = preview.locator(".lf-thread-reply leaf-text")
    expect(box).to_be_focused()
    rendered(page)
    resting = preview.evaluate(REPLY_BOX)

    agent_says(
        page, serve.page_dir, "They are hard to follow because each closes elsewhere."
    )
    expect(preview.locator(".lf-msg", has_text="each closes elsewhere")).to_be_visible()
    expect(preview.locator(".lf-thread-news:visible")).to_have_count(0)
    rendered(page)
    shown = preview.evaluate(REPLY_BOX)
    assert shown[0] > resting[0] + 10, (resting, shown)

    page.keyboard.type("Which")
    rendered(page)
    typed = preview.evaluate(REPLY_BOX)
    agent_says(page, serve.page_dir, "One more thing about the second layer.")
    if side == "below":
        expect(preview.locator(".lf-thread-news")).to_have_text("1 new")
        expect(preview.locator(".lf-msg", has_text="One more thing")).to_have_count(0)
    else:
        expect(preview.locator(".lf-msg", has_text="One more thing")).to_be_visible()
        expect(preview.locator(".lf-thread-news:visible")).to_have_count(0)
    rendered(page)
    assert preview.evaluate(REPLY_BOX) == pytest.approx(typed, abs=0.5)


def test_the_answer_to_a_comment_sent_low_in_the_window_shows_whole(browser, serve):
    """The agent's progress and then its answer show whole as each lands in the card of
    a comment on words low in the window, with no room beside them."""
    page = open_page(
        browser,
        serve(
            leaf_page(
                "A comment low in the window",
                '<div style="height: 60vh"></div>'
                '<p id="low">Sizes marked with a tilde are estimated from mass.</p>'
                '<div style="height: 200vh"></div>',
            )
        ),
    )
    page.emulate_media(reduced_motion="reduce")
    resized(page, 1024, 768)
    page.locator("#low").click(modifiers=["Alt"], position={"x": 40, "y": 8})
    page.keyboard.insert_text(
        "What does the tilde mean here? If these sizes are guessed from mass, say so "
        "on the page and let me filter to only the measured ones."
    )
    with sending(page, "the comment"):
        page.keyboard.press("Enter")
    card = page.locator(".lf-margin-preview")
    expect(card).to_have_attribute("data-lf-thread-placement", re.compile(".+"))
    rendered(page)
    root = card.locator(".lf-page-thread").get_attribute("data-lf-thread")
    transcript = card.locator(".lf-thread-transcript")

    def shows_whole(words):
        # The agent's progress draws as the thread's working message, its answer as
        # a message (transcript.js).
        message = transcript.locator(".lf-msg, .lf-thread-working", has_text=words)
        expect(message).to_be_visible()
        rendered(page)
        expect(card.locator(".lf-new-reply")).to_have_count(0)
        shown, room = message.bounding_box(), transcript.bounding_box()
        assert room["y"] - 0.5 <= shown["y"], (room, shown)
        assert shown["y"] + shown["height"] <= room["y"] + room["height"] + 0.5, (
            room,
            shown,
        )
        assert room["y"] + room["height"] <= 768, room

    reply = {"kind": "reply", "author": "agent", "agent": "Claude", "parent": root}
    append_carried_log_record(
        serve.page_dir,
        {
            **reply,
            "revision": 1,
            "ephemeral": True,
            "text": "Checking how the sizes were estimated and where the page says so.",
        },
    )
    told(page)
    shows_whole("Checking how the sizes")
    append_carried_log_record(
        serve.page_dir,
        {
            **reply,
            "revision": 1,
            "responds": root,
            "text": "The tilde marks a size estimated from mass using the relation the "
            "page describes. I said so beside the Size filter; the page has no "
            "measured-only filter yet, so its Size filter still includes estimates.",
        },
    )
    told(page)
    shows_whole("The tilde marks a size")


def test_news_under_a_card_s_words_waits_once_the_user_begins_in_its_reply_box(
    browser, serve
):
    """Under its words a card keeps its top, so news at its end moves the reply box
    down. The empty box a click's opening leaves the caret in, and the thread a send
    leaves the user on, let the answer the user waits for show until they begin a reply
    in the box (margin-card.js, `endNewsMoves`; records/thread/replies.js): by typing, even
    words they erase, or by coming back to it."""
    page = open_page(browser, serve(LONG_THREAD_PAGE, events=[LONG_THREAD_ROOT]))
    resized(page, 1000, 600)
    page.locator('[data-lf-margin-for="open"] .lf-margin-marker').click()
    preview = page.locator(".lf-margin-preview")
    expect(preview).to_have_attribute("data-lf-thread-placement", "below")
    box = preview.locator(".lf-thread-reply leaf-text")
    expect(box).to_be_focused()
    thread = preview.locator(".lf-page-thread")
    news = preview.locator(".lf-thread-news")

    agent_says(page, serve.page_dir, "Shown beside the empty box.")
    expect(preview.locator(".lf-msg", has_text="Shown beside")).to_be_visible()
    page.keyboard.type("W")
    page.keyboard.press("Backspace")
    expect(box).to_have_js_property("value", "")
    agent_says(page, serve.page_dir, "Held once a word was typed.")
    expect(news).to_have_text("1 new")

    page.keyboard.type("Second.")
    with sending(page, "the turn"):
        page.keyboard.press("ControlOrMeta+Enter")
    rendered(page)
    expect(thread).to_be_focused()
    agent_says(page, serve.page_dir, "Shown again after the send.")
    expect(preview.locator(".lf-msg", has_text="Shown again")).to_be_visible()
    page.keyboard.press("Enter")
    expect(box).to_be_focused()
    agent_says(page, serve.page_dir, "Held once they came back.")
    expect(news).to_have_text("1 new")


def test_replying_on_a_long_margin_card_keeps_the_turn_being_read(browser, serve):
    """Entering the visible reply box preserves the earlier transcript reading."""
    page, preview, transcript = open_long_thread(browser, serve)
    transcript.evaluate("list => list.style.overflowAnchor = 'none'")
    page.keyboard.press("Escape")
    expect(preview.locator(".lf-page-thread")).to_be_focused()
    rendered(page)
    before = [page.evaluate("scrollY"), transcript.evaluate("list => list.scrollTop")]
    page.keyboard.press("Enter")
    expect(preview.locator("leaf-text")).to_be_focused()
    rendered(page)
    scroll_settled(page, ".lf-thread-transcript")
    assert [
        page.evaluate("scrollY"),
        transcript.evaluate("list => list.scrollTop"),
    ] == before


@pytest.mark.parametrize("place", ["end", "partway"])
def test_a_margin_reply_send_shows_the_sent_turn(browser, serve, place):
    page, preview, editor, transcript = long_thread_in_reply(browser, serve)
    write(editor, "My new reply words")
    transcript.evaluate(
        "(list, place) => list.scrollTop = place === 'end' ? list.scrollHeight : 40",
        place,
    )
    with sending(page, "the reply"):
        editor.press("Enter")
    sent = preview.locator(".lf-msg").last
    expect(sent).to_contain_text("My new reply words")
    rendered(page)
    reading = sent.evaluate(SHOWN_ABOVE_THE_REPLY)
    assert reading["shown"], reading


# Where the card's outline, its head row and each turn are drawn now.
CARD_DRAWN = """card => {
  return [card.querySelector('.lf-margin-preview-card').getBoundingClientRect().top,
          card.querySelector('.lf-margin-thread-controls').getBoundingClientRect().top,
          ...[...card.querySelectorAll('.lf-thread-transcript > .lf-msg')]
            .map(turn => turn.getBoundingClientRect().top)];
}"""


def test_a_card_send_grows_the_card_down_past_what_the_user_read(browser, serve):
    """A send from a margin card beside its words, with room below it, keeps the
    card's outline, its head row and the turn already there where they stood, from the
    send's first frame to rest: the sent turn joins under them and the reply box moves
    down, rather than the whole transcript moving up (margin-card.js). Read at the
    first frame, held, and again at rest."""
    page = open_page(browser, serve(LONG_THREAD_PAGE, events=[LONG_THREAD_ROOT]))
    page.emulate_media(reduced_motion="no-preference")
    resized(page, 1440, 900)
    page.locator('[data-lf-margin-for="open"] .lf-margin-marker').click()
    preview = page.locator(".lf-margin-preview")
    expect(preview).to_be_visible()
    editor = text_field(preview, name="Reply", exact=True)
    editor.click()
    write(editor, "And the mobile cohort too.\nAnd the weekend shift.")
    rendered(page)
    stood = preview.evaluate(CARD_DRAWN)
    stood_height = preview.locator(".lf-margin-preview-card").bounding_box()["height"]
    page.evaluate("() => {" + HOLD_MOTION + "}")
    with sending(page, "the reply"):
        editor.press("Enter")
    expect(preview.locator(".lf-msg")).to_have_count(2)
    rendered(page)
    drawn = preview.evaluate(CARD_DRAWN)
    ring_state = preview.evaluate(
        """card => {
            const field = card.querySelector('.lf-compose-field');
            const face = card.querySelector('.lf-margin-preview-card');
            const replyMsg = card.querySelectorAll('.lf-msg')[1];
            return {
                fieldMarked: Boolean(field?.querySelector(':scope > leaf-text:focus')),
                fieldOutlineHeld: field?.getAnimations().some(
                    a => a.effect?.getKeyframes().some(k => 'outlineColor' in k)
                ),
                cardTop: Math.round(face.getBoundingClientRect().top),
                faceHeight: face.getBoundingClientRect().height,
                replyUnfolding: Boolean(
                    replyMsg?.getAnimations().some(
                        a => a.effect?.getKeyframes().some(k => 'blockSize' in k)
                    )
                ),
            };
        }"""
    )
    page.evaluate("() => window.__lfHeld.splice(0).forEach(motion => motion.finish())")
    page.wait_for_function(CARD_AT_REST)
    rest = preview.evaluate(CARD_DRAWN)
    rest_height = preview.locator(".lf-margin-preview-card").bounding_box()["height"]
    assert ring_state["fieldMarked"] is False, ring_state
    assert ring_state["fieldOutlineHeld"] is False, ring_state
    assert ring_state["replyUnfolding"] is True, ring_state
    assert ring_state["faceHeight"] == pytest.approx(stood_height, abs=1), (
        stood_height,
        ring_state,
    )
    assert ring_state["cardTop"] == pytest.approx(stood[0], abs=2), (stood, ring_state)
    assert drawn[:3] == pytest.approx(stood, abs=1), (stood, drawn)
    assert rest[:3] == pytest.approx(stood, abs=1), (stood, rest)
    assert rest[3] > stood[2] + 10, (stood, rest)
    assert rest_height > stood_height + 10, (stood_height, rest_height)
    assert preview.locator(".lf-thread-transcript").evaluate(
        "el => el.scrollHeight <= el.clientHeight"
    )


# Where a card's outline, its head row, each turn and each turn's name are drawn now.
FULL_CARD_DRAWN = """card => {
  const tops = (selector) => [...card.querySelectorAll(selector)]
    .map(node => node.getBoundingClientRect().top);
  return {
    outline: card.querySelector('.lf-margin-preview-card').getBoundingClientRect().top,
    controls: tops('.lf-margin-thread-controls')[0],
    turns: tops('.lf-thread-transcript > .lf-msg'),
    names: tops('.lf-thread-transcript .lf-msg-head'),
  };
}"""


def sending_from_a_full_card(browser, serve):
    """A card at its height cap, its transcript scrolled, with a two-line reply sent from
    it and every motion the send starts held at its first frame. Returns the page, the
    card, its transcript and where the card's parts stood before the send."""
    page = open_page(browser, serve(LONG_THREAD_PAGE, events=LONG_THREAD))
    page.emulate_media(reduced_motion="no-preference")
    resized(page, 1440, 900)
    page.locator('[data-lf-margin-for="open"] .lf-margin-marker').click()
    preview = page.locator(".lf-margin-preview")
    expect(preview).to_be_visible()
    transcript = preview.locator(".lf-thread-transcript")
    editor = text_field(preview, name="Reply", exact=True)
    editor.click()
    write(editor, "And the mobile cohort too.\nAnd the weekend shift.")
    rendered(page)
    page.wait_for_function(CARD_AT_REST)
    assert transcript.evaluate("list => list.scrollTop > 100"), "nothing scrolled away"
    assert preview.evaluate(
        "card => card.getBoundingClientRect().bottom <= innerHeight"
    ), "the draft's second line stood the card past the window's foot"
    stood = preview.evaluate(FULL_CARD_DRAWN)
    page.evaluate("() => {" + HOLD_MOTION + "}")
    with sending(page, "the reply"):
        editor.press("Enter")
    expect(preview.locator(".lf-msg")).to_have_count(4)
    rendered(page)
    return page, preview, transcript, stood


def test_a_send_from_a_full_card_rides_its_turns_and_names_up(browser, serve):
    """A send from a card at its cap keeps the card's outline and head row steady while
    scrolling its transcript cleanly to the new turn, moving prior turns up together."""
    page, preview, transcript, stood = sending_from_a_full_card(browser, serve)
    page.evaluate("() => window.__lfHeld.splice(0).forEach(motion => motion.finish())")
    page.wait_for_function(CARD_AT_REST)
    rest = preview.evaluate(FULL_CARD_DRAWN)
    for part in ("outline", "controls"):
        assert rest[part] == pytest.approx(stood[part], abs=1), (part, stood, rest)
    moved = [s - r for s, r in zip(stood["turns"], rest["turns"][:3], strict=True)]
    assert min(moved) > 10, f"the turns did not move up: {moved}"
    assert max(moved) - min(moved) < 1, f"the turns came apart: {moved}"
    assert transcript.evaluate(
        "list => list.scrollHeight - list.clientHeight - list.scrollTop < 2"
    )


def test_news_during_a_card_s_ride_lands_at_its_end(browser, serve):
    """An answer arriving while a send's turns still ride lands the transcript at its
    new end, as it would at rest: the end the ride holds is the layout's, with the
    answer in it."""
    page, preview, transcript, _stood = sending_from_a_full_card(browser, serve)
    append_carried_log_record(
        serve.page_dir,
        {
            "kind": "reply",
            "author": "agent",
            "agent": "Claude",
            "revision": 1,
            "parent": LONG_THREAD_ROOT["id"],
            "responds": preview.locator(".lf-msg").last.get_attribute("data-lf-event"),
            "text": "Noted, the weekend shift as well.",
        },
    )
    told(page)
    expect(preview.locator(".lf-msg")).to_have_count(5)
    rendered(page)
    page.evaluate("() => window.__lfHeld.splice(0).forEach(motion => motion.finish())")
    page.wait_for_function(CARD_AT_REST)
    rendered(page)
    assert transcript.evaluate(
        "list => list.scrollHeight - list.clientHeight - list.scrollTop < 2"
    ), transcript.evaluate(
        "list => [list.scrollHeight, list.clientHeight, list.scrollTop]"
    )


# Where each of the card's first four turns is drawn in its transcript's content, which
# a scroll leaves where it was: its top against the transcript's, plus the scroll.
TURNS_IN_CONTENT = """card => {
  const list = card.querySelector('.lf-thread-transcript');
  const top = list.getBoundingClientRect().top - list.scrollTop;
  return [...list.querySelectorAll(':scope > .lf-msg')].slice(0, 4)
    .map(turn => turn.getBoundingClientRect().top - top);
}"""


@pytest.mark.parametrize(
    "scroll,engine",
    [
        ("wheel", "browser"),
        ("answer", "browser"),
        ("wheel", "firefox_browser"),
        ("unheard", "browser"),
    ],
)
def test_a_scroll_after_a_card_send_keeps_its_turns_through_a_draft_reading(
    request, serve, scroll, engine
):
    """A scroll of the transcript right after a send, whether from the user's wheel or
    an incoming answer, keeps every turn's content position steady when a draft reading
    from another tab lands—even when that reading arrives before the scroll event."""
    page, preview, transcript, _stood = sending_from_a_full_card(
        request.getfixturevalue(engine), serve
    )
    sent = transcript.evaluate("list => list.scrollTop")
    if scroll == "unheard":
        # The wheel's scroll event is held until the reading has landed.
        page.evaluate(
            """() => addEventListener('scroll', window.__heldScroll = event =>
              event.stopImmediatePropagation(), {capture: true})"""
        )
    if scroll in ("wheel", "unheard"):
        transcript.hover()
        page.mouse.wheel(0, -100)
    else:
        append_carried_log_record(
            serve.page_dir,
            {
                "kind": "reply",
                "author": "agent",
                "agent": "Claude",
                "revision": 1,
                "parent": LONG_THREAD_ROOT["id"],
                "responds": preview.locator(".lf-msg").last.get_attribute(
                    "data-lf-event"
                ),
                "text": "Noted, the weekend shift as well.",
            },
        )
        told(page)
    page.wait_for_function(
        "sent => document.querySelector('.lf-margin-preview .lf-thread-transcript')"
        ".scrollTop !== sent",
        arg=sent,
    )
    scroll_settled(page, ".lf-margin-preview .lf-thread-transcript")
    scrolled = preview.evaluate(TURNS_IN_CONTENT)
    draft = "Or Monday.\nOr Tuesday.\nOr Wednesday."
    write_draft_elsewhere(page, f"reply:{LONG_THREAD_ROOT['id']}", draft)
    editor = text_field(preview, name="Reply", exact=True)
    expect(editor).to_have_js_property("value", draft)
    rendered(page)
    landed = preview.evaluate(TURNS_IN_CONTENT)
    page.evaluate(
        """() => {
          removeEventListener('scroll', window.__heldScroll, {capture: true});
          window.__lfHeld.splice(0).forEach(motion => motion.finish());
        }"""
    )
    assert landed == pytest.approx(scrolled, abs=1), (scrolled, landed)


def test_a_press_on_a_moving_card_reaches_what_it_aims_at(browser, serve):
    """While a card moves after a change of its size, a press on one of its controls
    reaches that control: the grip along the card's edge takes presses only in its
    band, mid-motion as at rest. Its own clip opens its middle, and a motion cutting
    the grip replaced that clip, so the press started a drag instead."""
    page = open_page(browser, serve(LONG_THREAD_PAGE, events=[LONG_THREAD_ROOT]))
    page.emulate_media(reduced_motion="no-preference")
    resized(page, 1440, 900)
    page.locator('[data-lf-margin-for="open"] .lf-margin-marker').click()
    preview = page.locator(".lf-margin-preview")
    expect(preview).to_be_visible()
    editor = text_field(preview, name="Reply", exact=True)
    editor.click()
    write(editor, "A first line.\nAnd a second line.")
    rendered(page)
    page.evaluate("() => {" + HOLD_MOTION + "}")
    # Sending grows the card over its height animation.
    with sending(page, "the reply"):
        editor.press("Enter")
    page.wait_for_function("() => window.__lfHeld.some(m => m.playState !== 'idle')")
    close = preview.locator(".lf-margin-preview-close").bounding_box()
    page.mouse.click(close["x"] + close["width"] / 2, close["y"] + close["height"] / 2)
    expect(preview).to_be_hidden()


# The long thread's opening comment, two of the agent's replies to it, folded behind
# their summary's "2 messages", and the user's turn after them.
FOLDED_THREAD = [
    LONG_THREAD_ROOT,
    *(
        {
            "kind": "reply",
            "author": "agent",
            "agent": "Claude",
            "parent": LONG_THREAD_ROOT["id"],
            "revision": 1,
            "text": words,
            "id": identity,
        }
        for identity, words in (
            ("b" * 32, "Comparing the two layers."),
            ("c" * 32, "Checking where each one closes."),
        )
    ),
    {
        "kind": "summary",
        "author": "agent",
        "agent": "Claude",
        "thread": LONG_THREAD_ROOT["id"],
        "from": "b" * 32,
        "through": "c" * 32,
        "text": "",
    },
    {
        "kind": "reply",
        "author": "user",
        "parent": LONG_THREAD_ROOT["id"],
        "revision": 1,
        "text": "And check the third?",
    },
]


@pytest.mark.parametrize("engine", ["browser", "firefox_browser"])
def test_a_press_that_changes_the_edge_holding_a_card_replaces_it_cleanly(
    engine, request, serve
):
    """A card read beside its passage, whose foot stands within a line of where the
    window's foot holds a card, shifts up to the window's foot once a press opens its
    summary, and returns beside its passage once a press closes it."""
    page = open_page(
        request.getfixturevalue(engine),
        serve(LOW_PASSAGE_PAGE, events=FOLDED_THREAD),
    )
    page.emulate_media(reduced_motion="no-preference")
    resized(page, 1440, 900)
    page.locator('[data-lf-margin-for="open"] .lf-margin-marker').click()
    preview = page.locator(".lf-margin-preview")
    expect(preview).to_be_visible()
    page.keyboard.press("Escape")
    expect(preview.locator(".lf-page-thread")).to_be_focused()
    disclosure = preview.locator(".lf-summary-expand")
    expect(disclosure).to_have_text("2 messages")
    expect(disclosure).to_have_attribute("aria-expanded", "false")

    def foot_after_scrolling(by):
        page.evaluate("by => document.scrollingElement.scrollBy(0, by)", by)
        scroll_settled(page)
        rendered(page)
        page.wait_for_function(CARD_AT_REST)
        box = preview.bounding_box()
        return box["y"] + box["height"]

    page.locator("#open").evaluate("node => node.scrollIntoView({block: 'end'})")
    held = foot_after_scrolling(0)
    beside = foot_after_scrolling(400)
    assert beside < held - 100, (held, beside)
    assert foot_after_scrolling(-(held - 10 - beside)) == pytest.approx(
        held - 10, abs=1
    )
    stood = preview.evaluate(CARD_DRAWN)
    disclosure.click()
    expect(disclosure).to_have_attribute("aria-expanded", "true")
    rendered(page)
    page.wait_for_function(CARD_AT_REST)
    held_up = preview.evaluate(CARD_DRAWN)
    assert held_up[0] < stood[0] - 5, (
        f"the summary held the card nowhere: {stood} -> {held_up}"
    )
    disclosure.click()
    expect(disclosure).to_have_attribute("aria-expanded", "false")
    rendered(page)
    page.wait_for_function(CARD_AT_REST)
    rest = preview.evaluate(CARD_DRAWN)
    assert rest[0] > held_up[0] + 5, f"the summary closed and the card stayed: {rest}"
    assert rest[0] == pytest.approx(stood[0], abs=1), f"{stood} -> {rest}"


@pytest.mark.parametrize("engine", ["browser", "firefox_browser"])
def test_a_card_a_scroll_moves_onto_or_off_the_windows_foot_as_it_resizes_stays_placed(
    engine, request, serve
):
    """A card that a scroll moves in the frame it changes size stays within the window's
    foot and stands cleanly beside its passage once scrolled off the foot."""
    page = open_page(
        request.getfixturevalue(engine),
        serve(LOW_PASSAGE_PAGE, events=[LONG_THREAD_ROOT]),
    )
    page.emulate_media(reduced_motion="no-preference")
    resized(page, 1440, 900)
    page.locator('[data-lf-margin-for="open"] .lf-margin-marker').click()
    preview = page.locator(".lf-margin-preview")
    expect(preview).to_be_visible()
    page.keyboard.press("Escape")
    expect(preview.locator(".lf-page-thread")).to_be_focused()
    transcript = preview.locator(".lf-thread-transcript")

    def foot_after_scrolling(by):
        page.evaluate("by => document.scrollingElement.scrollBy(0, by)", by)
        scroll_settled(page)
        rendered(page)
        page.wait_for_function(CARD_AT_REST)
        return preview.evaluate(CARD_OUTLINE)[1]

    def scroll_resizing(by, padding):
        transcript.evaluate(
            """(node, [by, padding]) => new Promise(done => requestAnimationFrame(() => {
              document.scrollingElement.scrollBy(0, by);
              node.style.paddingBottom = padding;
              done();
            }))""",
            [by, padding],
        )
        scroll_settled(page)
        rendered(page)
        page.wait_for_function(CARD_AT_REST)
        return preview.evaluate(CARD_OUTLINE)

    def standing(passage, padding):
        transcript.evaluate(
            "(node, padding) => { node.style.paddingBottom = padding; }", padding
        )
        top = page.locator("#open").evaluate("node => node.getBoundingClientRect().top")
        page.evaluate("by => document.scrollingElement.scrollBy(0, by)", top - passage)
        scroll_settled(page)
        rendered(page)
        page.wait_for_function(CARD_AT_REST)
        return preview.evaluate(CARD_OUTLINE)

    page.locator("#open").evaluate("node => node.scrollIntoView({block: 'end'})")
    held = foot_after_scrolling(0)
    rest = scroll_resizing(200, "20px")
    assert rest[1] < held - 20, f"still held at the foot: {rest}, {held}"
    rest = scroll_resizing(-200, "0px")
    assert rest[1] == pytest.approx(held, abs=1), f"held nowhere: {rest}, {held}"
    for passage, padding, by in [(650, "141px", -50), (600, "121px", -60)]:
        stood = standing(passage, padding)
        rest = scroll_resizing(by, "0px")
        assert rest[1] < held - 20, f"still held at the foot: {stood} -> {rest}"
        assert rest[1] <= held + 1, f"past the foot: {stood} -> {rest}"


def test_a_growing_margin_reply_keeps_its_whole_ring_from_the_first_frame(
    browser, serve
):
    """A line typed into a card's reply grows the field in the frame the key lands, its
    focus ring drawn whole at its new size in that frame."""
    page = open_page(browser, serve(LONG_THREAD_PAGE, events=[LONG_THREAD_ROOT]))
    page.emulate_media(reduced_motion="no-preference")
    resized(page, 1440, 900)
    page.locator('[data-lf-margin-for="open"] .lf-margin-marker').click()
    preview = page.locator(".lf-margin-preview")
    expect(preview).to_be_visible()
    editor = text_field(preview, name="Reply", exact=True)
    editor.click()
    write(editor, "A first line.")
    rendered(page)
    page.wait_for_function(CARD_AT_REST)
    field = preview.locator(".lf-thread-reply .lf-compose-field")
    before = field.bounding_box()
    ring = field.evaluate(
        "node => getComputedStyle(node, '::after').outlineColor"
        ".match(/\\d+/g).map(Number)"
    )
    page.evaluate("() => {" + HOLD_MOTION + "}")
    page.keyboard.press("Shift+Enter")
    page.wait_for_function(
        "height => document.querySelector('.lf-margin-preview .lf-thread-reply"
        " .lf-compose-field').getBoundingClientRect().height > height",
        arg=before["height"] + 10,
    )
    page.evaluate("() => new Promise(r => requestAnimationFrame(() => r()))")
    assert not page.evaluate("() => __lfHeld.some(m => m.playState !== 'idle')")
    stood = field.bounding_box()
    pixels = Image.open(
        BytesIO(
            page.screenshot(
                clip={
                    "x": stood["x"] - 4,
                    "y": stood["y"] - 4,
                    "width": stood["width"] + 8,
                    "height": stood["height"] + 8,
                }
            )
        )
    ).convert("RGB")
    scale = pixels.width / (stood["width"] + 8)

    def ringed(y):
        """The share of the field's width along row `y`, in the clip's CSS pixels,
        drawn in the ring's colour."""
        row = [
            rgb_pixel(pixels, (round(x * scale), round(y * scale)))
            for x in range(24, round(stood["width"]) - 16)
        ]
        return sum(
            sum(abs(a - b) for a, b in zip(seen, ring, strict=True)) < 90
            for seen in row
        ) / len(row)

    # The ring stands one band inside the field's box, which runs to the card's sides
    # and foot: its top band starts at the field's top, 4 px into the clip, and its
    # bottom band ends at the field's foot.
    edges = {"top": ringed(5), "bottom": ringed(stood["height"] + 3)}
    page.evaluate("() => window.__lfHeld.splice(0).forEach(motion => motion.finish())")
    assert min(edges.values()) > 0.8, edges


def test_typing_in_a_margin_reply_leaves_the_transcript_where_the_reader_put_it(
    browser, serve
):
    """The growth reveal aimed at the pinned row crept the transcript by its scroll
    padding on every keystroke, pulling a reader partway up down to the end."""
    page, _preview, editor, transcript = long_thread_in_reply(browser, serve)
    transcript.evaluate("list => list.scrollTop = 100")
    rendered(page)
    editor.type("twenty characters!!!")
    rendered(page)
    assert transcript.evaluate("list => list.scrollTop") == 100


def test_a_block_pasted_into_a_margin_reply_keeps_the_last_turn_above_it(
    browser, serve
):
    """A full card shares its bounded body with the growing reply. Paste preserves
    the outer frame and latest answered turn, then scrolls inside the editor."""
    page, preview, editor, transcript = long_thread_in_reply(browser, serve)
    transcript.evaluate("list => list.scrollTop = list.scrollHeight")
    editor.type("first")
    rendered(page)
    before = card_and_reply(page)
    page.keyboard.insert_text("\n" + "\n".join(f"pasted {n}" for n in range(30)))
    rendered(page)
    after = card_and_reply(page)
    for edge in ("cardTop", "cardBottom"):
        assert after[edge] == pytest.approx(before[edge], abs=0.5), (before, after)
    before_height = before["editorBottom"] - before["editorTop"]
    after_height = after["editorBottom"] - after["editorTop"]
    assert after_height > before_height, (before, after)
    assert editor.evaluate("box => box.scrollTop > 0")
    caret = _focused_editor_caret(page)
    assert caret["selection"] == caret["length"], caret
    assert caret["caretTop"] >= caret["boxTop"], caret
    assert caret["caretBottom"] <= caret["boxBottom"], caret
    reading = preview.locator(".lf-msg").last.evaluate(SHOWN_ABOVE_THE_REPLY)
    assert reading["shown"], reading


def test_a_growing_margin_reply_keeps_the_previous_turn_visible(browser, serve):
    page = open_page(browser, serve(LONG_THREAD_PAGE, events=LONG_THREAD))
    resized(page, 1440, 250)
    page.locator('[data-lf-margin-for="open"] .lf-margin-marker').click()
    preview = page.locator(".lf-margin-preview")
    expect(preview).to_be_visible()
    transcript = preview.locator(".lf-thread-transcript")
    text_field(preview, name="Reply", exact=True).click()
    editor = preview.locator("leaf-text")
    transcript.evaluate("list => list.scrollTop = list.scrollHeight")
    write(editor, "A reply that grows.\n" * 30)
    latest = transcript.locator(".lf-msg").last
    visible = latest.evaluate(
        """message => {
          const list = message.closest('.lf-thread-transcript');
          const band = list.getBoundingClientRect();
          const editor = list.closest('.lf-page-thread').querySelector('leaf-text').getBoundingClientRect();
          return {
            tail: message.getBoundingClientRect().bottom,
            top: band.top,
            editor: editor.top,
          };
        }"""
    )
    assert visible["tail"] >= visible["top"] + 20, visible
    assert visible["tail"] <= visible["editor"], visible
    assert editor.evaluate("input => input.scrollTop > 0")


def test_a_card_at_its_end_keeps_its_last_turn_as_the_window_shortens(browser, serve):
    """A transcript standing at its end keeps its last turn beside the reply box
    whatever takes its room, here the window shortening. A card that read whether it
    stood at its end as it refitted, after the room had already gone, would slide the
    last turn under the reply box by the height the window lost."""
    page = open_page(browser, serve(LONG_THREAD_PAGE, events=LONG_THREAD))
    page.emulate_media(reduced_motion="reduce")
    resized(page, 1440, 900)
    page.locator('[data-lf-margin-for="open"] .lf-margin-marker').click()
    transcript = page.locator(".lf-margin-preview .lf-thread-transcript")
    expect(transcript).to_be_visible()
    rendered(page)
    past_end = "list => list.scrollHeight - list.clientHeight - list.scrollTop"
    assert transcript.evaluate(past_end) <= 1
    room = transcript.evaluate("list => list.clientHeight")
    resized(page, 1440, 700)
    rendered(page)
    assert transcript.evaluate("list => list.clientHeight") < room - 100
    assert transcript.evaluate(past_end) <= 1


def test_a_card_at_its_end_follows_its_last_turn_as_it_grows(browser, serve):
    """A transcript standing at its end stays there as its last turn grows after it
    is drawn, here as the picture in an answer loads. A card that followed only the
    growth a reading of the thread brought would let the picture push the turn's end
    below the transcript's foot, out of sight of the reader who stood there."""
    page = open_page(browser, serve(LONG_THREAD_PAGE, events=LONG_THREAD))
    page.emulate_media(reduced_motion="reduce")
    resized(page, 1440, 900)
    held = []
    page.route("**/media/051bee487bfb5d13.png", lambda route: held.append(route))
    page.locator('[data-lf-margin-for="open"] .lf-margin-marker').click()
    transcript = page.locator(".lf-margin-preview .lf-thread-transcript")
    expect(transcript).to_be_visible()
    rendered(page)
    past_end = "list => list.scrollHeight - list.clientHeight - list.scrollTop"
    assert transcript.evaluate(past_end) <= 1
    agent_says(
        page,
        serve.page_dir,
        "The capture:\n\n![Release output](/media/051bee487bfb5d13.png)",
    )
    holding(page, held, 1, "the answer's picture")
    rendered(page)
    assert transcript.evaluate(past_end) <= 1
    picture = transcript.locator('img[src$="/media/051bee487bfb5d13.png"]')
    before = picture.evaluate("image => image.getBoundingClientRect().height")
    pixels = (example_media() / "051bee487bfb5d13.png").read_bytes()
    held[0].fulfill(body=pixels, content_type="image/png")
    page.wait_for_function(
        "([image, before]) => image.complete && image.getBoundingClientRect().height > before + 40",
        arg=[picture.element_handle(), before],
    )
    rendered(page)
    assert transcript.evaluate(past_end) <= 1


def test_a_card_wheeled_to_its_end_stays_where_the_browser_put_it(browser, serve):
    """A transcript the user scrolls to its end takes no scroll write from the card.
    Were every scroll's end to place the card again, the placement would put a
    transcript at its end back at its end, though nothing had moved the end. The write
    stops the scroll the browser drives: in Firefox it can flatten the rubber band a
    flick into the end has started, since the browser's end can stand a fraction of a
    pixel past the whole-pixel one written."""
    page, _, transcript = open_long_thread(browser, serve)
    transcript.evaluate(
        """list => {
          list.lfWrites = [];
          for (const name of ["scrollTo", "scroll", "scrollBy"]) {
            const own = list[name].bind(list);
            list[name] = (...args) => (list.lfWrites.push(name), own(...args));
          }
        }"""
    )
    page.mouse.wheel(0, 2000)
    page.wait_for_function(
        "list => list.scrollHeight - list.clientHeight - list.scrollTop < 1",
        arg=transcript.element_handle(),
    )
    scroll_settled(page, ".lf-margin-preview .lf-thread-transcript")
    rendered(page)
    assert transcript.evaluate("list => list.lfWrites") == []


@pytest.mark.parametrize("comment_repeats", [0, 17])
def test_a_margin_reply_grows_before_it_scrolls(browser, serve, comment_repeats):
    """Visible and already clipped transcripts both yield writing space."""
    root = LONG_THREAD_ROOT | (
        {
            "text": "The export must keep each tenant's credits separate. "
            * comment_repeats
        }
        if comment_repeats
        else {}
    )
    page = open_page(browser, serve(LONG_THREAD_PAGE, events=[root]))
    resized(page, 1440, 600 if comment_repeats else 900)
    page.locator('[data-lf-margin-for="open"] .lf-margin-marker').click()
    preview = page.locator(".lf-margin-preview")
    text_field(preview, name="Reply", exact=True).click()
    editor = preview.locator("leaf-text")
    rendered(page)
    transcript = preview.locator(".lf-thread-transcript")
    if not comment_repeats:
        assert transcript.evaluate("list => list.scrollHeight <= list.clientHeight + 1")
    write(editor, "\n".join("A reply with several lines." for _ in range(5)))
    assert editor.evaluate(
        "input => input.getBoundingClientRect().height"
        " >= 5 * parseFloat(getComputedStyle(input).lineHeight)"
    )
    assert editor.evaluate("input => input.scrollHeight <= input.clientHeight + 1")


def test_a_margin_reply_with_a_pasted_image_keeps_its_editor_and_attachment_visible(
    browser, serve
):
    """The attachment keeps its own row above the editor in a bounded card, standing
    the shelf's gap clear of the ring the field wears."""
    page, preview, editor, transcript = long_thread_in_reply(browser, serve)
    pixels = (example_media() / "051bee487bfb5d13.png").read_bytes()
    editor.evaluate(PASTE_PNG, {"encoded": base64.b64encode(pixels).decode()})
    image = preview.locator(".lf-compose-media img")
    expect(image).to_have_count(1)
    rendered(page)
    clearance = image.evaluate(
        """image => {
          const field = image.closest('.lf-thread-reply').querySelector('.lf-compose-field');
          // The field draws its ring on its ::after, which stands out from the
          // field by its negative inset.
          const worn = [getComputedStyle(field, '::after'),
            getComputedStyle(field.querySelector('leaf-text'))]
            .filter(style => style.outlineStyle !== 'none');
          const ring = Math.max(0, ...worn.map(style =>
            -(parseFloat(style.top) || 0) + parseFloat(style.outlineWidth)
              + parseFloat(style.outlineOffset)));
          const shelf = getComputedStyle(image.closest('.lf-compose-media'));
          return {worn: worn.length, ring,
                  gap: parseFloat(shelf.getPropertyValue('--lf-media-gap')),
                  clear: field.getBoundingClientRect().top - ring
                    - image.getBoundingClientRect().bottom};
        }"""
    )
    assert clearance["worn"], clearance
    assert clearance["clear"] >= clearance["gap"] - 0.5, clearance
    write(
        editor, "\n".join(f"A reply with several lines, line {n}." for n in range(30))
    )
    rendered(page)
    bounds = image.evaluate(
        """image => {
          const card = image.closest('.lf-margin-preview').getBoundingClientRect();
          const input = image.closest('.lf-thread-reply').querySelector('leaf-text')
            .getBoundingClientRect();
          const media = image.getBoundingClientRect();
          return {cardTop: card.top, cardBottom: card.bottom,
                  imageTop: media.top, imageBottom: media.bottom, imageHeight: media.height,
                  inputTop: input.top, inputBottom: input.bottom};
        }"""
    )
    assert bounds["imageHeight"] >= 50, bounds
    assert bounds["imageTop"] >= bounds["cardTop"], bounds
    assert bounds["imageBottom"] <= bounds["inputTop"], bounds
    assert bounds["inputBottom"] <= bounds["cardBottom"], bounds
    assert editor.evaluate("input => input.scrollTop > 0")
    editor.press("ControlOrMeta+End")
    rendered(page)
    caret = _focused_editor_caret(page)
    assert caret["caretTop"] >= caret["boxTop"], caret
    assert caret["caretBottom"] <= caret["boxBottom"], caret
    assert transcript.evaluate("list => list.clientHeight") >= 20


def test_an_incoming_margin_reply_follows_only_at_the_tail(browser, serve):
    page = open_page(browser, serve(LONG_THREAD_PAGE, events=LONG_THREAD))
    resized(page, 1440, 900)
    page.locator('[data-lf-margin-for="open"] .lf-margin-marker').click()
    transcript = page.locator(".lf-margin-preview .lf-thread-transcript")
    transcript.evaluate("list => list.scrollTop = list.scrollHeight")
    before = transcript.evaluate("list => list.scrollTop")
    newest = append_carried_log_record(
        serve.page_dir,
        {
            "kind": "reply",
            "author": "agent",
            "agent": "Codex",
            "parent": LONG_THREAD_ROOT["id"],
            "text": "A new answer at the end of this thread. " * 8,
        },
    )
    told(page)
    incoming = transcript.locator(f'[data-lf-event="{newest["id"]}"]')
    expect(incoming).to_be_visible()
    page.wait_for_function(
        "before => document.querySelector('.lf-margin-preview .lf-thread-transcript').scrollTop > before",
        arg=before,
    )
    scroll_settled(page, ".lf-margin-preview .lf-thread-transcript")
    assert incoming.evaluate(
        """message => {
          const list = message.closest('.lf-thread-transcript');
          return message.getBoundingClientRect().bottom <=
            list.getBoundingClientRect().bottom;
        }"""
    )
    at_tail = transcript.evaluate("list => list.scrollTop")
    append_carried_log_record(
        serve.page_dir,
        {
            "kind": "edit",
            "author": "agent",
            "agent": "Codex",
            "message": newest["id"],
            "text": "The answer now has more detail. " * 25,
        },
    )
    told(page)
    append_carried_log_record(
        serve.page_dir,
        {
            "kind": "edit",
            "author": "agent",
            "agent": "Codex",
            "message": newest["id"],
            "text": "The answer now has even more detail. " * 30,
        },
    )
    told(page)
    page.wait_for_function(
        "before => document.querySelector('.lf-margin-preview .lf-thread-transcript').scrollTop > before",
        arg=at_tail,
    )
    scroll_settled(page, ".lf-margin-preview .lf-thread-transcript")
    assert (
        transcript.evaluate(
            "list => list.scrollHeight - list.clientHeight - list.scrollTop"
        )
        <= 2
    )
    assert incoming.evaluate(
        "message => message.getBoundingClientRect().bottom <= message.closest('.lf-page-thread').querySelector('.lf-thread-reply').getBoundingClientRect().top"
    )

    transcript.evaluate("list => list.scrollTop -= 10")
    earlier = transcript.evaluate("list => list.scrollTop")
    append_carried_log_record(
        serve.page_dir,
        {
            "kind": "reply",
            "author": "agent",
            "agent": "Codex",
            "parent": LONG_THREAD_ROOT["id"],
            "text": "A later answer should not interrupt earlier reading.",
        },
    )
    told(page)
    assert transcript.evaluate("list => list.scrollTop") == pytest.approx(
        earlier, abs=2
    )


def test_the_margin_reply_keeps_its_shape_when_the_user_enters_it(browser, serve):
    """The compact reply keeps its box and face when the user enters it."""
    # The reply's box and face are geometry, the same in either scheme.
    color_scheme = "light"
    page = open_page(
        browser,
        serve(QUESTION_PAGE, events=[COMMENT_ON_QUESTION]),
        color_scheme=color_scheme,
    )
    resized(page, 1440, 900)
    page.locator('.lf-margin-marker[data-lf-kinds~="comment"]').click()

    preview = page.locator(".lf-margin-preview")
    reply = text_field(preview, name="Reply", exact=True)
    expect(reply).to_be_visible()
    # Playwright reveals its target before hover and click. Measure after that
    # setup scroll, so the comparison isolates entering the field.
    reply.scroll_into_view_if_needed()
    rendered(page)
    resting_box = reply.bounding_box()
    field = preview.locator(".lf-thread-reply .lf-compose-field")
    resting_field_box = field.bounding_box()
    message_left = preview.locator(".lf-msg-text").first.bounding_box()["x"]

    def text_left(control):
        return control.evaluate(
            """node => node.getBoundingClientRect().left + node.clientLeft
              + parseFloat(getComputedStyle(node).paddingInlineStart)"""
        )

    resting_text_left = text_left(reply)
    # The field owns the border. Its words share the message column.
    assert resting_text_left == pytest.approx(message_left, abs=0.5)
    expect(field).to_have_css("border-top-style", "solid")
    resting_face = field.evaluate(
        """node => {
          const style = getComputedStyle(node);
          return [style.backgroundColor, style.borderRadius];
        }"""
    )

    reply.hover()
    assert reply.bounding_box() == pytest.approx(resting_box, abs=0.5)
    expect(field).to_have_css("background-color", resting_face[0])
    reply.click()
    expect(reply).to_be_focused()
    assert reply.bounding_box() == pytest.approx(resting_box, abs=0.5)
    assert field.bounding_box() == pytest.approx(resting_field_box, abs=0.5)
    assert text_left(reply) == pytest.approx(resting_text_left, abs=0.5)
    assert preview.locator(".lf-thread-transcript").evaluate(
        "list => list.scrollWidth === list.clientWidth"
    )
    assert (
        field.evaluate(
            """node => {
          const style = getComputedStyle(node);
          return [style.backgroundColor, style.borderRadius];
        }"""
        )
        == resting_face
    )


def test_the_thread_card_s_transcript_is_its_scroller_when_it_opens(browser, serve):
    """The selected thread registers the message scrollport before input reaches it."""
    url = serve(PANEL_PAGE)
    panel_comment(
        serve.page_dir,
        "A long comment about capacity. " + "Review the capacity limit. " * 250,
        {"element": "how-cap"},
    )
    page = open_page(browser, url)
    resized(page, 1440, 700)
    assert margin_card.card_scroller(page) == "page"
    margin_card.record_region_shifts(page)

    page.locator('.lf-margin-marker[data-lf-kinds~="comment"]').click()
    transcript = page.locator(".lf-margin-preview .lf-thread-transcript")
    expect(transcript).to_be_visible()
    # A shift is announced from the resize observer's delivery, after the layout that
    # opened the card; two frames later it has been heard if it is coming.
    page.evaluate(
        "() => new Promise(done => requestAnimationFrame(() => "
        "requestAnimationFrame(done)))"
    )
    assert margin_card.region_shifts(page) == []
    assert margin_card.card_scroller(page) == "transcript"

    before = page.evaluate("() => document.scrollingElement.scrollTop")
    box = transcript.bounding_box()
    page.mouse.move(box["x"] + box["width"] / 2, box["y"] + box["height"] / 2)
    page.mouse.wheel(0, 400)
    page.wait_for_function(
        "() => document.querySelector('.lf-margin-preview .lf-thread-transcript').scrollTop > 0"
    )
    assert page.evaluate("() => document.scrollingElement.scrollTop") == before


# Where the transcript's words stand against its scrollbar, and how far it scrolls
# sideways.
CLEARANCE = """list => {
  const box = list.getBoundingClientRect();
  const inside = box.left + list.clientLeft + list.clientWidth;
  list.scrollLeft = list.scrollWidth;
  const sideways = list.scrollLeft;
  list.scrollLeft = 0;
  return {
    scrolls: list.scrollHeight > list.clientHeight,
    bar: list.offsetWidth - list.clientWidth,
    sideways,
    under: Math.max(...[...list.querySelectorAll('.lf-msg-body')].map(
      body => body.getBoundingClientRect().right - inside)),
  };
}"""


def opened_transcript(browser, serve, events):
    """The open card's transcript, on a page whose scrollbars take room."""
    page = open_page(
        browser,
        serve(LONG_THREAD_PAGE, events=events),
        init_script=THREAD_BARS_TAKE_ROOM,
    )
    resized(page, 1440, 900)
    page.locator('[data-lf-margin-for="open"] .lf-margin-marker').click()
    transcript = page.locator(".lf-margin-preview .lf-thread-transcript")
    expect(transcript).to_be_visible()
    page.evaluate(
        "() => new Promise(done => requestAnimationFrame(() => "
        "requestAnimationFrame(done)))"
    )
    return transcript


def test_a_card_that_fits_keeps_no_room_for_a_scrollbar(scrollbar_browser, serve):
    """A transcript that fits keeps no room for a scrollbar, so its words wrap as
    wide as the draft they were sent from. When a turn inside a height-capped card
    grows past the cap without resizing the card, the transcript takes scrollbar room."""
    transcript = opened_transcript(scrollbar_browser, serve, [LONG_THREAD_ROOT])
    reading = transcript.evaluate(CLEARANCE)
    assert not reading["scrolls"], reading
    assert reading["bar"] == 0, reading
    assert reading["sideways"] == 0, reading

    # Cap the card at its current height and grow the turn inside it (as an image load
    # or an open disclosure does), so the transcript overflows without resizing the card.
    transcript.evaluate("""list => {
      const card = list.closest('.lf-margin-preview');
      card.style.maxHeight = `${Math.ceil(card.getBoundingClientRect().height)}px`;
      const block = document.createElement('div');
      block.style.height = '1200px';
      list.querySelector(':scope > .lf-msg .lf-msg-body').append(block);
    }""")
    reading = transcript.evaluate(CLEARANCE)
    assert reading["scrolls"], reading
    assert reading["bar"] > 0, reading
    assert reading["sideways"] == 0, reading
    assert reading["under"] <= 0, reading


def test_a_card_that_scrolls_gives_its_scrollbar_room(scrollbar_browser, serve):
    """A transcript that scrolls gives its bar room, so its words stand clear of the
    bar and it scrolls only down. A picture that room narrows is shorter, so a turn
    can overflow without the room and fit with it; the card keeps the room rather
    than dropping it and taking it back every frame."""
    transcript = opened_transcript(scrollbar_browser, serve, LONG_THREAD)
    reading = transcript.evaluate(CLEARANCE)
    assert reading["scrolls"], reading
    assert reading["bar"] > 0, reading
    assert reading["sideways"] == 0, reading
    assert reading["under"] <= 0, reading

    # The last turn holds only a picture, shaped to overflow by 6px at the width it
    # has without the gutter, so the gutter's narrowing makes it fit.
    reading = transcript.evaluate(
        """list => new Promise(done => {
          const sheet = new CSSStyleSheet();
          sheet.replaceSync(`
            .lf-thread-transcript > :not(:nth-last-child(1 of .lf-msg)),
            .lf-msg-body > :not(.picture) { display: none; }`);
          document.adoptedStyleSheets = [...document.adoptedStyleSheets, sheet];
          const picture = document.createElement('div');
          picture.className = 'picture';
          picture.style.cssText = 'width: 100%; aspect-ratio: 1 / 4';
          list.querySelector(':scope > :nth-last-child(1 of .lf-msg) .lf-msg-body')
            .append(picture);
          const gutter = list.offsetWidth - list.clientWidth;
          const width = picture.getBoundingClientRect().width;
          const rest = list.scrollHeight - picture.getBoundingClientRect().height;
          const ratio = (list.clientHeight + 6 - rest) / (width + gutter);
          let flips = 0;
          let lastBar = list.offsetWidth - list.clientWidth;
          picture.style.aspectRatio = `1 / ${ratio}`;
          let frames = 20;
          const step = () => {
            const bar = list.offsetWidth - list.clientWidth;
            if (bar !== lastBar) {
              flips += 1;
              lastBar = bar;
            }
            if (frames--) return requestAnimationFrame(step);
            list.scrollLeft = list.scrollWidth;
            done({
              flips,
              shrink: ratio * gutter,
              fits: list.scrollHeight <= list.clientHeight,
              sideways: list.scrollLeft,
            });
          };
          step();
        })"""
    )
    assert reading["shrink"] > 6, reading
    assert reading["fits"], reading
    assert reading["flips"] <= 1, reading
    assert reading["sideways"] == 0, reading


def test_anchored_thread_reading_keys_and_page_return(browser, serve):
    """The focused thread pages its own transcript; g p returns to the page
    without dismissing the card, and the next d pages the document."""
    url = serve(PANEL_PAGE)
    panel_comment(
        serve.page_dir,
        "A long comment about capacity. " + "Review the capacity limit. " * 250,
        {"element": "how-cap"},
    )
    context = browser.new_context(
        viewport={"width": 1440, "height": 700}, reduced_motion="reduce"
    )
    page = open_page(browser, url, context=context)
    marker = page.locator('.lf-margin-marker[data-lf-kinds~="comment"]')
    marker.click()
    preview = page.locator(".lf-margin-preview")
    expect(preview.locator("leaf-text")).to_be_focused()
    # The click puts the caret in the reply (records/thread/focus.js, `openingPart`); Escape
    # stands the user on the thread.
    page.keyboard.press("Escape")
    expect(preview.locator(".lf-page-thread")).to_be_focused()
    transcript = preview.locator(".lf-thread-transcript")
    assert transcript.evaluate("box => box.scrollHeight > box.clientHeight")
    before = page.evaluate("() => document.scrollingElement.scrollTop")

    page.keyboard.press("d")
    assert transcript.evaluate("box => box.scrollTop") > 0
    assert page.evaluate("() => document.scrollingElement.scrollTop") == before

    page.keyboard.press("g")
    page.keyboard.press("p")
    expect(preview).to_be_visible()
    assert page.evaluate("() => document.activeElement === document.body")

    preview.get_by_role("button", name="Close thread card").focus()
    page.keyboard.press("g")
    page.keyboard.press("p")
    expect(preview).to_be_visible()
    assert page.evaluate("() => document.activeElement === document.body")
    page.keyboard.press("d")
    assert page.evaluate("() => document.scrollingElement.scrollTop") > before

    marker.focus()
    marker_page = page.evaluate("() => document.scrollingElement.scrollTop")
    page.keyboard.press("d")
    assert page.evaluate("() => document.scrollingElement.scrollTop") > marker_page


@pytest.mark.parametrize(
    ("text", "zoom"),
    [
        ("better; is there a way of shortening? or maybe we just remove it??", 1.1),
        ("Check the January failure mode before accepting this design. " * 3, 1),
    ],
    ids=["short-zoomed", "long"],
)
def test_a_sent_comment_keeps_its_text_viewport(browser, serve, text, zoom):
    """Sharing the editor's measure, the card holds the sent words inside its scrollport."""
    page = open_page(browser, serve(QUESTION_PAGE), init_script=MARGIN_EDITOR_ROOTS)
    resized(page, 1200, 900)
    page.evaluate("zoom => document.documentElement.style.zoom = zoom", zoom)
    send_anchored_comment(page, text.rstrip())
    reading = page.locator(".lf-margin-preview")
    overflow = reading.evaluate("""card => [...card.querySelectorAll('*')]
        .filter(node => node.clientWidth && /auto|scroll/.test(getComputedStyle(node).overflow))
        .filter(node => node.scrollWidth > node.clientWidth || node.scrollHeight > node.clientHeight)
        .map(node => ({class: node.className, width: node.clientWidth,
            scrollWidth: node.scrollWidth, height: node.clientHeight, scrollHeight: node.scrollHeight}))""")
    assert not overflow, overflow


def test_open_reply_keeps_its_first_line_after_card_moves_to_right_rail(browser, serve):
    """A draft opened below its target keeps its reply's first line once the rail
    widens and the card stands beside it: a new line grows the card down from it."""
    page = open_page(browser, serve(QUESTION_PAGE, events=[COMMENT_ON_QUESTION]))
    resized(page, 1000, 900)
    page.locator('.lf-margin-marker[data-lf-kinds="comment"]').click()
    preview = page.locator(".lf-margin-preview")
    expect(preview).not_to_have_attribute("data-lf-thread-placement", "right")
    text_field(preview, name="Reply", exact=True).click()
    editor = preview.locator("leaf-text")
    write(editor, "First line")

    # Tall enough that the card, beside its cluster, has room under it.
    resized(page, 1920, 1400)
    expect(preview).to_have_attribute("data-lf-thread-placement", "right")
    rendered(page)
    before = card_and_reply(page)
    assert before["cardBottom"] < before["foot"] - 40, before
    editor.press("End")
    editor.press("Shift+Enter")
    expect(editor).to_have_js_property("value", "First line\n")
    rendered(page)
    after = card_and_reply(page)
    assert after["editorBottom"] > before["editorBottom"] + 10, (before, after)
    for edge in ("cardTop", "turn", "editorTop"):
        assert after[edge] == pytest.approx(before[edge], abs=0.5), (
            edge,
            before,
            after,
        )
    # Under its words a card would hold an answer behind its notice while the user
    # writes. Beside them the answer shows at once and grows the card up from the
    # reply's first line.
    root = preview.locator(".lf-page-thread").get_attribute("data-lf-thread")
    append_carried_log_record(
        serve.page_dir,
        {
            "kind": "reply",
            "author": "agent",
            "agent": "Claude",
            "revision": 1,
            "parent": root,
            "responds": root,
            "text": "An agent answer arriving while the user types. " * 4,
        },
    )
    told(page)
    expect(preview).to_contain_text("An agent answer arriving while the user types.")
    expect(preview.locator(".lf-thread-news")).to_have_count(0)
    rendered(page)
    answered = card_and_reply(page)
    assert answered["cardTop"] < after["cardTop"] - 20, (after, answered)
    for edge in ("editorTop", "editorBottom"):
        assert answered[edge] == pytest.approx(after[edge], abs=0.5), (
            edge,
            after,
            answered,
        )


def test_a_growing_draft_beside_its_words_holds_the_editor_s_top(browser, serve):
    """Beside its words, a card being written in keeps its reply's first line: each new
    line grows the card down, leaving its head, the turn being answered and the page
    where they stood, and the send after it leaves them there too. The card stands
    with its head near the window's, where a card growing up from its foot instead
    would meet the window's head within two lines and scroll that turn away. Its
    words are a section taller than the window: the send's turn is laid out from the
    card's foot until the card's placement lands, which stands its head past the
    window's for that moment, and a landing that read the card there would scroll the
    page to bring the section back."""
    source = leaf_page(
        "Room for a conversation",
        '<h1>Room for a conversation</h1><div style="height: 100vh"></div>'
        '<section id="open"><h2>The question</h2><p>What should this cost?</p>'
        '<div style="height: 150vh"></div></section>'
        '<div style="height: 200vh"></div>',
    )
    page = open_page(browser, serve(source, events=[LONG_THREAD_ROOT]))
    page.emulate_media(reduced_motion="reduce")
    resized(page, 1440, 864)
    marker = page.locator('[data-lf-margin-for="open"] .lf-margin-marker')
    marker.evaluate("node => scrollBy(0, node.getBoundingClientRect().top - 60)")
    rendered(page)
    marker.click()
    preview = page.locator(".lf-margin-preview")
    expect(preview).to_have_attribute("data-lf-thread-placement", "right")
    editor = preview.locator(".lf-thread-reply leaf-text")
    expect(editor).to_be_focused()
    editor.type("words")
    rendered(page)

    def read():
        return {
            **card_and_reply(page),
            "pageScroll": page.evaluate("scrollY"),
            "transcript": preview.locator(".lf-thread-transcript").evaluate(
                "list => list.scrollTop"
            ),
        }

    held = read()
    assert held["cardTop"] - held["head"] < 60, held
    still = ("cardTop", "turn", "editorTop", "pageScroll", "transcript")
    readings = [held]
    for _ in range(6):
        editor.press("Shift+Enter")
        editor.type("more")
        rendered(page)
        readings.append(read())
    for earlier, now in pairwise(readings):
        assert now["placement"] == "right", now
        for edge in still:
            assert now[edge] == pytest.approx(held[edge], abs=0.5), (edge, held, now)
        for edge in ("cardBottom", "editorBottom"):
            assert now[edge] > earlier[edge] + 10, (edge, earlier, now)
    assert readings[-1]["cardBottom"] < readings[-1]["foot"], readings[-1]

    editor.press("Enter")
    expect(preview.locator(".lf-page-thread")).to_be_focused()
    rendered(page)
    sent = read()
    for edge in ("cardTop", "turn", "pageScroll", "transcript"):
        assert sent[edge] == pytest.approx(held[edge], abs=0.5), (edge, held, sent)


def test_a_growing_draft_in_a_card_the_window_s_head_holds_grows_it_down(
    browser, serve
):
    """A card beside a section taller than the window waits at the window's head once
    the section's first line has scrolled above it. Written in there, it still grows
    down: its head, the turn being answered and the reply's first line stay, where a
    card whose room was read from where its row stands, above the window, would have
    none and would take each line out of its transcript."""
    source = leaf_page(
        "Room for a conversation",
        '<h1>Room for a conversation</h1><div style="height: 100vh"></div>'
        '<section id="open"><h2>The question</h2><p>What should this cost?</p>'
        '<div style="height: 150vh"></div></section>'
        '<div style="height: 200vh"></div>',
    )
    page = open_page(browser, serve(source, events=[LONG_THREAD_ROOT]))
    page.emulate_media(reduced_motion="reduce")
    resized(page, 1440, 864)
    marker = page.locator('[data-lf-margin-for="open"] .lf-margin-marker')
    marker.evaluate("node => scrollBy(0, node.getBoundingClientRect().top - 60)")
    rendered(page)
    marker.click()
    preview = page.locator(".lf-margin-preview")
    expect(preview).to_have_attribute("data-lf-thread-placement", "right")
    editor = preview.locator(".lf-thread-reply leaf-text")
    expect(editor).to_be_focused()
    editor.type("words")
    rendered(page)
    page.mouse.move(400, 400)
    page.mouse.wheel(0, 120)
    scroll_settled(page)
    rendered(page)

    def read():
        return {
            **card_and_reply(page),
            "transcript": preview.locator(".lf-thread-transcript").evaluate(
                "list => list.scrollTop"
            ),
        }

    held = read()
    assert held["cardTop"] == pytest.approx(held["head"], abs=0.5), held
    readings = [held]
    for _ in range(3):
        editor.press("Shift+Enter")
        editor.type("more")
        rendered(page)
        readings.append(read())
    for earlier, now in pairwise(readings):
        for edge in ("cardTop", "turn", "editorTop", "transcript"):
            assert now[edge] == pytest.approx(held[edge], abs=0.5), (edge, held, now)
        for edge in ("cardBottom", "editorBottom"):
            assert now[edge] > earlier[edge] + 10, (edge, earlier, now)


@pytest.mark.parametrize("engine", ["browser", "firefox_browser"])
def test_a_full_card_s_draft_keeps_its_first_line_as_lines_and_a_picture_come_and_go(
    engine, request, serve
):
    """A card beside its words that an answer has grown to the window's head, its
    transcript scrolling, still keeps the reply's first line where it stands: a line
    added grows the card down, the line taken away again shortens it from its foot,
    where a card allowed the height it stood at with the longer draft would give that
    line to its transcript and move down by it, and a picture pasted into the draft
    stands over the line. The transcript keeps its size and its reader their place at
    its end through both: one cap on the whole card passed the line taken away through
    the transcript's layout, which left the reader a line short of the end in Firefox,
    where no scroll anchoring put them back, and the next answer under the reply box."""
    from browser.threads import paste_image

    browser = request.getfixturevalue(engine)

    source = leaf_page(
        "Room for a conversation",
        '<h1>Room for a conversation</h1><div style="height: 100vh"></div>'
        '<section id="open"><h2>The question</h2><p>What should this cost?</p>'
        '<div style="height: 150vh"></div></section>'
        '<div style="height: 200vh"></div>',
    )
    page = open_page(browser, serve(source, events=[LONG_THREAD_ROOT]))
    page.emulate_media(reduced_motion="reduce")
    resized(page, 1440, 864)
    marker = page.locator('[data-lf-margin-for="open"] .lf-margin-marker')
    marker.evaluate("node => scrollBy(0, node.getBoundingClientRect().top - 60)")
    rendered(page)
    marker.click()
    preview = page.locator(".lf-margin-preview")
    expect(preview).to_have_attribute("data-lf-thread-placement", "right")
    editor = preview.locator(".lf-thread-reply leaf-text")
    expect(editor).to_be_focused()
    editor.type("words")
    rendered(page)
    answer = append_carried_log_record(
        serve.page_dir,
        {
            "kind": "reply",
            "author": "agent",
            "agent": "Claude",
            "revision": 1,
            "parent": LONG_THREAD_ROOT["id"],
            "responds": LONG_THREAD_ROOT["id"],
            "text": "An agent answer arriving while the user types. " * 8,
        },
    )
    told(page)
    expect(preview.locator(f'[data-lf-event="{answer["id"]}"]')).to_be_attached()
    rendered(page)
    transcript = preview.locator(".lf-thread-transcript")

    def read():
        return {
            **card_and_reply(page),
            "fromEnd": transcript.evaluate(
                "list => list.scrollHeight - list.clientHeight - list.scrollTop"
            ),
        }

    assert read()["fromEnd"] > 100
    # The reader wheels to the transcript's end, where the answer's last line stands
    # over the reply box.
    transcript.hover()
    page.mouse.wheel(0, 2000)
    scroll_settled(page)
    rendered(page)
    full = read()
    assert full["cardTop"] == pytest.approx(full["head"], abs=0.5), full
    assert full["fromEnd"] == pytest.approx(0, abs=0.5), full

    editor.press("Shift+Enter")
    rendered(page)
    longer = read()
    assert longer["cardBottom"] > full["cardBottom"] + 10, (full, longer)
    editor.press("Backspace")
    rendered(page)
    # The placement that follows the edit's own lands a frame later.
    page.evaluate("() => new Promise(done => requestAnimationFrame(() => done()))")
    rendered(page)
    shorter = read()
    assert shorter["cardBottom"] == pytest.approx(full["cardBottom"], abs=0.5), (
        full,
        shorter,
    )
    readings = [longer, shorter]
    for now in readings:
        for edge in ("turn", "fromEnd"):
            assert now[edge] == pytest.approx(full[edge], abs=0.5), (edge, full, now)
    # The suite's paste reaches Chromium's editor alone.
    if engine == "browser":
        paste_image(editor, (example_media() / "051bee487bfb5d13.png").read_bytes())
        expect(preview.locator(".lf-compose-media img")).to_have_count(1)
        rendered(page)
        readings.append(read())
    for now in readings:
        for edge in ("cardTop", "editorTop"):
            assert now[edge] == pytest.approx(full[edge], abs=0.5), (edge, full, now)


def test_a_growing_draft_under_its_words_holds_the_editor_s_top(browser, serve):
    """Each new line keeps a card under its words on its side and the reply's first
    line where it was, until the card's foot meets the window's; once bounded, the
    reply shares the card's height with the transcript and further lines scroll inside
    the editor. No keystroke carries its first line along the boundary."""
    page, _preview, editor = drafting_in_a_short_card(browser, serve, 1000, 600)
    held = card_and_reply(page)
    readings = [held]
    for _ in range(30):
        editor.press("Shift+Enter")
        rendered(page)
        readings.append(card_and_reply(page))
    cap = next(
        (
            i
            for i, now in enumerate(readings)
            if now["cardBottom"] >= now["foot"] - 0.01
        ),
        None,
    )
    assert cap is not None and cap > 1, readings
    for i, now in enumerate(readings):
        assert now["placement"] == held["placement"] == "below", (held, now)
        assert now["cardBottom"] <= now["foot"] + 0.5, now
        assert now["cardTop"] == pytest.approx(held["cardTop"], abs=0.5), (held, now)
        if i < cap:
            for edge in ("turn", "editorTop"):
                assert now[edge] == pytest.approx(held[edge], abs=0.5), (held, now)
        else:
            assert now["turn"] < now["editorTop"] <= held["editorTop"] + 0.5, (
                held,
                now,
            )
    last = readings[-1]
    assert last["cardBottom"] == pytest.approx(last["foot"], abs=0.5), last
    assert editor.evaluate("box => box.scrollHeight > box.clientHeight"), (
        "thirty lines never outgrew the editor's room"
    )


def test_a_draft_in_a_capped_card_under_its_words_grows_into_the_transcript(
    browser, serve
):
    """A card under its words whose transcript already fills the bounded height shares
    that height with a growing reply instead of locking the reply to one line."""
    page = open_page(browser, serve(LONG_THREAD_PAGE, events=LONG_THREAD))
    page.emulate_media(reduced_motion="reduce")
    resized(page, 1000, 620)
    page.locator('[data-lf-margin-for="open"] .lf-margin-marker').click()
    preview = page.locator(".lf-margin-preview")
    expect(preview).to_be_visible()
    expect(preview).to_have_attribute("data-lf-thread-placement", "below")
    transcript = preview.locator(".lf-thread-transcript")
    transcript.evaluate("list => list.scrollTop = list.scrollHeight")
    text_field(preview, name="Reply", exact=True).click()
    editor = preview.locator("leaf-text")
    expect(editor).to_be_focused()
    rendered(page)

    before = card_and_reply(page)
    assert before["cardBottom"] == pytest.approx(before["foot"], abs=0.5), before
    before_height = before["editorBottom"] - before["editorTop"]

    editor.type("First line of reply")
    editor.press("Shift+Enter")
    editor.type("Second line of reply")
    rendered(page)

    two_lines = card_and_reply(page)
    assert two_lines["placement"] == "below", two_lines
    assert two_lines["cardTop"] == pytest.approx(before["cardTop"], abs=0.5), (
        before,
        two_lines,
    )
    assert two_lines["cardBottom"] == pytest.approx(before["cardBottom"], abs=0.5), (
        before,
        two_lines,
    )
    two_line_height = two_lines["editorBottom"] - two_lines["editorTop"]
    assert two_line_height > before_height + 10, (before, two_lines)
    assert two_lines["scrolled"] == 0, two_lines
    assert editor.evaluate("box => box.scrollHeight <= box.clientHeight + 1")

    page.keyboard.insert_text("\n" + "\n".join(f"line {n}" for n in range(3, 30)))
    rendered(page)
    long_draft = card_and_reply(page)
    assert long_draft["editorBottom"] - long_draft["editorTop"] > two_line_height, (
        two_lines,
        long_draft,
    )
    assert editor.evaluate("box => box.scrollTop > 0")
    caret = _focused_editor_caret(page)
    assert caret["caretTop"] >= caret["boxTop"], caret
    assert caret["caretBottom"] <= caret["boxBottom"], caret
    reading = preview.locator(".lf-msg").last.evaluate(SHOWN_ABOVE_THE_REPLY)
    assert reading["shown"], reading


def test_a_growing_draft_over_its_words_holds_the_reply_s_foot(browser, serve):
    """Over its words, a card being written in keeps its foot and the reply's, so each
    new line rises over the transcript and the words the thread is about stay in view
    below it; the card climbs to the window's head, then the transcript gives way,
    then further lines scroll inside the editor (the user's decision).
    Kept at its top, the draft would grow down over those words."""
    page, _preview, editor = drafting_in_a_short_card(browser, serve, 1000, 520)
    held = card_and_reply(page)
    readings = [held]
    for _ in range(30):
        editor.press("Shift+Enter")
        rendered(page)
        readings.append(card_and_reply(page))
    for now in readings:
        assert now["placement"] == held["placement"] == "above", (held, now)
        assert now["cardTop"] >= now["head"] - 0.5, now
        for edge in ("cardBottom", "editorBottom"):
            assert now[edge] == pytest.approx(held[edge], abs=0.5), (edge, held, now)
    first = readings[1]
    assert first["editorTop"] < held["editorTop"] - 10, (held, first)
    last = readings[-1]
    assert last["cardTop"] == pytest.approx(last["head"], abs=0.5), last
    assert editor.evaluate("box => box.scrollHeight > box.clientHeight"), (
        "thirty lines never outgrew the editor's room"
    )


@pytest.mark.parametrize("engine", ["browser", "firefox_browser"])
def test_a_card_the_window_s_head_holds_over_its_section_grows_down_as_it_is_written_in(
    engine, request, serve
):
    """A section holding a table as wide as the page leaves its card no room beside it,
    and one taller than the window none over it, so the window's head holds the card
    over the section's words. Written in there, the card keeps its reply's first line
    and its transcript where they stand, and each new line grows it down, as beside
    its words; a send then grows the card down past its reply, as beside its words,
    keeping still the transcript the user was reading. Capped at its height, as a card clear above its words is,
    it would take each line from the transcript. Scrolled back until the section's
    top has room above it, the card stands clear of the section again."""
    browser = request.getfixturevalue(engine)
    cells = "".join(
        f"<tr><th scope='row'>Region {n}</th><td>{'Moved to the new cluster. ' * 6}</td>"
        f"<td>{'Watching its error budget. ' * 6}</td></tr>"
        for n in range(1, 30)
    )
    source = leaf_page(
        "Room for a conversation",
        '<h1>Room for a conversation</h1><div style="height: 100vh"></div>'
        '<section id="open"><h2>The question</h2><p>What should this cost?</p>'
        f'<table data-width="available"><tbody>{cells}</tbody></table></section>'
        '<div style="height: 100vh"></div>',
    )
    page = open_page(browser, serve(source, events=[LONG_THREAD_ROOT]))
    page.emulate_media(reduced_motion="reduce")
    resized(page, 1440, 864)
    section = page.locator("#open")
    section.evaluate("node => scrollBy(0, node.getBoundingClientRect().top - 60)")
    rendered(page)
    page.locator('[data-lf-margin-for="open"] .lf-margin-marker').click()
    preview = page.locator(".lf-margin-preview")
    expect(preview).to_have_attribute("data-lf-thread-placement", "above")
    editor = preview.locator(".lf-thread-reply leaf-text")
    expect(editor).to_be_focused()
    editor.type("words")
    rendered(page)
    transcript = preview.locator(".lf-thread-transcript")

    def read():
        return {
            **card_and_reply(page),
            "transcript": transcript.evaluate("list => list.scrollTop"),
            "section": section.evaluate("node => node.getBoundingClientRect().top"),
        }

    held = read()
    assert held["cardTop"] == pytest.approx(held["head"], abs=0.5), held
    assert held["cardBottom"] > held["section"], held
    readings = [held]
    for _ in range(4):
        editor.press("Shift+Enter")
        editor.type("more")
        rendered(page)
        readings.append(read())
    for earlier, now in pairwise(readings):
        assert now["placement"] == "above", now
        for edge in ("cardTop", "turn", "editorTop", "transcript"):
            assert now[edge] == pytest.approx(held[edge], abs=0.5), (edge, held, now)
        for edge in ("cardBottom", "editorBottom"):
            assert now[edge] > earlier[edge] + 10, (edge, earlier, now)

    editor.press("Enter")
    expect(preview.locator(".lf-page-thread")).to_be_focused()
    rendered(page)
    sent = read()
    for edge in ("cardTop", "turn", "transcript"):
        assert sent[edge] == pytest.approx(held[edge], abs=0.5), (edge, held, sent)
    assert sent["editorTop"] > held["editorTop"] + 10, (held, sent)

    page.evaluate("document.scrollingElement.scrollBy(0, -700)")
    scroll_settled(page)
    rendered(page)
    clear = read()
    assert clear["cardTop"] > clear["head"] + 10, clear
    assert clear["cardBottom"] < clear["section"], clear


def test_scrolling_a_drafting_card_leaves_its_editor_s_height_alone(browser, serve):
    """The editor's height follows its words and the room the card has, never the
    scroll: a scroll carries the card whole, so a draft that fits keeps its lines."""
    page, _preview, editor = drafting_in_a_short_card(browser, serve, 1000, 600)
    write(editor, "First line\nSecond line")
    rendered(page)
    height = editor.evaluate("box => box.getBoundingClientRect().height")
    assert not editor.evaluate("box => box.scrollHeight > box.clientHeight")
    for step in range(3):
        page.evaluate("() => document.scrollingElement.scrollBy(0, 40)")
        rendered(page)
        assert editor.evaluate(
            "box => box.getBoundingClientRect().height"
        ) == pytest.approx(height, abs=0.5), step


def test_a_turn_arriving_leaves_a_card_under_its_words_where_it_stands(browser, serve):
    """A card under its words holds its top as a turn arrives: one longer than the room
    below scrolls in inside the card, since rising would cover the words. Beside its
    words a card rises instead (`test_an_answer_arriving_lifts_a_card_beside_its_words`)."""
    page = open_page(browser, serve(LONG_THREAD_PAGE, events=[LONG_THREAD_ROOT]))
    page.emulate_media(reduced_motion="reduce")
    resized(page, 1000, 600)
    page.locator('[data-lf-margin-for="open"] .lf-margin-marker').click()
    preview = page.locator(".lf-margin-preview")
    expect(preview).to_have_attribute("data-lf-thread-placement", "below")
    rendered(page)
    top = preview.evaluate("card => card.getBoundingClientRect().top")
    reply = append_carried_log_record(
        serve.page_dir,
        {k: v for k, v in LONG_THREAD[1].items() if k not in ("id", "ts")},
    )
    told(page)
    expect(preview.locator(f'[data-lf-event="{reply["id"]}"]')).to_be_attached()
    rendered(page)
    assert preview.evaluate(
        "card => card.getBoundingClientRect().top"
    ) == pytest.approx(top, abs=0.5)
    assert preview.locator(".lf-thread-transcript").evaluate(
        "list => list.scrollHeight > list.clientHeight"
    )


@pytest.mark.parametrize("repeats", [2, 12])
def test_an_answer_arriving_lifts_a_card_beside_its_words(browser, serve, repeats):
    """A card being read beside its words near the window's foot, the user standing on
    its thread rather than in its reply, rises as an answer arrives, the window's foot
    lifting it, so the question stays in view above the answer. An answer the window
    can't hold fills the window and scrolls inside the card. Held at its top, the card
    would scroll the answer in under the question and hide it (the user's decision)."""
    source = leaf_page(
        "Room for a conversation",
        '<h1>Room for a conversation</h1><div style="height: 100vh"></div>'
        '<section id="open"><h2>The question</h2><p>What should this cost?</p></section>'
        '<div style="height: 200vh"></div>',
    )
    page = open_page(browser, serve(source, events=[LONG_THREAD_ROOT]))
    page.emulate_media(reduced_motion="reduce")
    resized(page, 1440, 864)
    marker = page.locator('[data-lf-margin-for="open"] .lf-margin-marker')
    marker.evaluate("node => scrollBy(0, node.getBoundingClientRect().top - 620)")
    rendered(page)
    marker.click()
    preview = page.locator(".lf-margin-preview")
    transcript = preview.locator(".lf-thread-transcript")
    # The click's opening leaves the caret in the reply box, which holds the card's
    # foot; Escape stands the user on the thread to read it.
    expect(preview.locator(".lf-thread-reply leaf-text")).to_be_focused()
    page.keyboard.press("Escape")
    expect(preview.locator(".lf-page-thread")).to_be_focused()
    rendered(page)
    top = preview.bounding_box()["y"]
    expect(preview).to_have_attribute("data-lf-thread-placement", "right")
    answer = append_carried_log_record(
        serve.page_dir,
        {
            "kind": "reply",
            "author": "agent",
            "agent": "Codex",
            "parent": LONG_THREAD_ROOT["id"],
            "text": "One shared geometry reading can simplify the render check while "
            "individual tests keep their assertions. The experiment checks that "
            "taking those readings together still detects known faults. " * repeats,
        },
    )
    told(page)
    expect(transcript.locator(f'[data-lf-event="{answer["id"]}"]')).to_be_attached()
    rendered(page)
    risen = preview.bounding_box()
    room = margin_card.room_beside(preview)
    assert risen["y"] < top - 20, (top, risen)
    assert risen["y"] + risen["height"] == pytest.approx(room["bottom"], abs=1)
    if repeats == 2:
        assert transcript.evaluate("node => node.scrollHeight <= node.clientHeight + 1")
    else:
        assert risen["y"] == pytest.approx(room["top"], abs=1), (risen, room)
        assert transcript.evaluate("node => node.scrollHeight > node.clientHeight")


def test_an_agent_reply_leaves_the_reply_being_typed_where_it_stands(browser, serve):
    """An agent answer shows at once while the user writes in a card over its words,
    which holds its reply's foot while the user is in the box, so the answer grows
    the card up and the line being typed stays where it stands."""
    # The short card, where an arrival has the least room to take.
    size = (1000, 520)
    page, preview, editor = drafting_in_a_short_card(browser, serve, *size)
    before = preview.evaluate(DRAFTING_CARD)
    assert before["side"] == "above", before
    append_carried_log_record(
        serve.page_dir,
        {
            "kind": "reply",
            "author": "agent",
            "agent": "Claude",
            "revision": 1,
            "parent": LONG_THREAD_ROOT["id"],
            "responds": LONG_THREAD_ROOT["id"],
            "text": "An agent answer arriving while the user types. " * 6,
        },
    )
    told(page)
    expect(preview).to_contain_text("An agent answer arriving while the user types.")
    expect(preview.locator(".lf-thread-news")).to_have_count(0)
    rendered(page)
    expect(editor).to_be_focused()
    assert preview.evaluate(DRAFTING_CARD) == before
    expect(editor).to_have_js_property("value", "words")


def test_an_agent_reply_into_an_open_card_cues_only_its_own_words(browser, serve):
    """A turn arriving in a card the user has open wears the cue a sent turn wears,
    once and on its own words; opening the card cues nothing it already held."""
    page = open_page(browser, serve(LONG_THREAD_PAGE, events=[LONG_THREAD_ROOT]))
    page.locator('[data-lf-margin-for="open"] .lf-margin-marker').click()
    preview = page.locator(".lf-margin-preview")
    expect(preview).to_be_visible()
    rendered(page)
    cued = """preview => [...preview.querySelectorAll('.lf-msg')].filter(message =>
      message.getAnimations().some(animation =>
        animation.effect.getKeyframes().some(frame => frame['--lf-msg-arrival'])))
      .map(message => message.textContent.includes('arriving') ? 'reply' : 'root')"""
    assert preview.evaluate(cued) == []
    # Pause the cue at its first frame, before driver latency can let it finish.
    preview.evaluate(
        """preview => {
          window.__arrival = null;
          const observer = new MutationObserver(() => {
            const message = [...preview.querySelectorAll('.lf-msg')].find(node =>
              node.textContent.includes('arriving'));
            if (!message) return;
            const cue = message.getAnimations().find(animation =>
              animation.effect.getKeyframes().some(frame => frame['--lf-msg-arrival']));
            if (cue) { cue.pause(); cue.currentTime = 0; }
            window.__arrival = Boolean(cue);
            observer.disconnect();
          });
          observer.observe(preview, {subtree: true, childList: true, attributes: true});
        }"""
    )
    append_carried_log_record(
        serve.page_dir,
        {
            "kind": "reply",
            "author": "agent",
            "agent": "Claude",
            "revision": 1,
            "parent": LONG_THREAD_ROOT["id"],
            "responds": LONG_THREAD_ROOT["id"],
            "text": "An agent answer arriving while the card is open.",
        },
    )
    told(page)
    page.wait_for_function("() => window.__arrival !== null")
    assert page.evaluate("() => window.__arrival")
    assert preview.evaluate(cued) == ["reply"]


# Each window leaves too little room beside the column for the card: a tall one stands
# it under its words, a short one over them.
@pytest.mark.parametrize(
    ("size", "how", "side"),
    [((1000, 900), "key", "below"), ((1000, 520), "press", "above")],
)
def test_a_send_keeps_the_edge_its_card_holds(browser, serve, size, how, side):
    """Over its words or under them, a card keeps its top through the send, its
    admission, an answer, and the next draft typed in the box Send emptied, so the sent
    turn and the answer move the reply row down, as beside its words (margin-card.js,
    `rises`): the answer shows at once, since the send left the user on the thread
    (margin-card.js, `endNewsMoves`). Clearing several lines may lower the editor's
    top, but cannot move the card's column or the page, even for one frame."""
    page, preview, editor = drafting_in_a_short_card(browser, serve, *size)
    write(editor, "First point.\nSecond point.\nThird point.")
    rendered(page)
    preview.evaluate("""card => {
      const read = () => {
        const box = card.getBoundingClientRect();
        const reply = card.querySelector('leaf-text').getBoundingClientRect();
        const latest = card.querySelector('.lf-msg:last-child');
        return {side: card.dataset.lfThreadPlacement,
          left: box.left, width: box.width, top: box.top, foot: box.bottom,
          editorTop: reply.top, editorFoot: reply.bottom, pageScroll: scrollY,
          pending: latest?.getAttribute('aria-busy') === 'true'};
      };
      const sample = () => {
        window.replyMotion.frames.push(read());
        window.replyMotion.frame = requestAnimationFrame(sample);
      };
      window.replyMotion = {read, frames: [],
        start() {
          this.frames = [];
          this.frame = requestAnimationFrame(sample);
        },
        stop() {
          cancelAnimationFrame(this.frame);
          return {frames: this.frames, settled: read()};
        }};
    }""")

    def observe():
        return page.evaluate("replyMotion.read()")

    def begin():
        page.evaluate("replyMotion.start()")

    def finish(before, *fixed):
        rendered(page)
        page.wait_for_function("replyMotion.frames.length > 0")
        reading = page.evaluate("replyMotion.stop()")
        for after in [*reading["frames"], reading["settled"]]:
            assert after["side"] == before["side"], reading
            for edge in ("left", "width", "pageScroll", *fixed):
                assert after[edge] == pytest.approx(before[edge], abs=0.5), (
                    edge,
                    before,
                    reading,
                )
        return reading["settled"]

    before = observe()
    assert before["side"] == side, before
    send = preview.locator(".lf-thread-reply .lf-compose-submit")
    with hold_routes(
        page,
        "**/api/event",
        when=lambda route: route.request.post_data_json["kind"] == "reply",
    ) as held:
        begin()
        if how == "key":
            editor.press("Enter")
        else:
            send.click()
        holding(page, held, 1, "the reply")
        expect(preview.locator(".lf-msg").last).to_contain_text("Third point.")
        expect(preview.locator(".lf-msg").last).to_have_attribute("aria-busy", "true")
        rendered(page)
        expect(preview.locator(".lf-page-thread")).to_be_focused()
        page.wait_for_function("replyMotion.frames.some(frame => frame.pending)")
        pending = finish(before, "top")
        assert pending["editorTop"] > before["editorTop"] + 20, (before, pending)

        # Admission names the same turn; its later sizing passes keep the same edge.
        begin()
        held.pop().continue_()
        round_trip(page)
        expect(preview.locator(".lf-msg").last).not_to_have_attribute(
            "aria-busy", "true"
        )
        page.wait_for_function("replyMotion.frames.some(frame => !frame.pending)")
        accepted = finish(pending, "top", "foot", "editorTop", "editorFoot")

    # A later answer shows at once, growing the card down past the reply.
    begin()
    answer = append_carried_log_record(
        serve.page_dir,
        {
            "kind": "reply",
            "author": "agent",
            "agent": "Claude",
            "revision": 1,
            "parent": LONG_THREAD_ROOT["id"],
            "responds": preview.locator(".lf-msg").last.get_attribute("data-lf-event"),
            "text": "Noted.",
        },
    )
    told(page)
    expect(preview.locator(f'[data-lf-event="{answer["id"]}"]')).to_be_attached()
    expect(preview.locator(".lf-thread-news")).to_have_count(0)
    answered = finish(accepted, "top")
    assert answered["editorFoot"] > accepted["editorFoot"] + 10, (accepted, answered)

    # A fresh draft in the box Send emptied grows down from its first line: under the
    # words, and over them, where the answer grew the card down over its short section
    # (comment-placement.js, `stood`); then it scrolls within the card.
    editor.click()
    rendered(page)
    drafting = observe()
    begin()
    page.keyboard.insert_text("The next point.\nAnother line.")
    grown = finish(drafting, "top", "editorTop")
    assert grown["editorFoot"] > drafting["editorFoot"] + 10, (drafting, grown)
    write(editor, "\n".join(f"More detail {line}." for line in range(60)))
    rendered(page)
    bounded = observe()
    assert bounded["side"] == grown["side"]
    for edge in ("left", "width", "pageScroll"):
        assert bounded[edge] == pytest.approx(grown[edge], abs=0.5), (grown, bounded)
    assert editor.evaluate("box => box.scrollHeight > box.clientHeight")
    assert (
        bounded["top"]
        <= bounded["editorTop"]
        < bounded["editorFoot"]
        <= bounded["foot"]
    )
    assert 0 <= bounded["top"] < bounded["foot"] <= size[1]
    expect(editor).to_be_focused()


@pytest.mark.parametrize(
    "window",
    [
        {"viewport": {"width": 1280, "height": 800}},
        {
            "viewport": {"width": 1024, "height": 768},
            "is_mobile": True,
            "has_touch": True,
        },
    ],
    ids=["desktop", "tablet"],
)
def test_pinch_zoom_leaves_an_open_thread_card_in_place(browser, serve, window):
    """Pinch-zooming magnifies part of the layout viewport without moving fixed chrome or
    margin rows, so an open thread card stays where the page placed it instead of jumping
    into and filling the zoomed viewport as the user zooms or pans."""
    filler = "".join(f"<p>Filler paragraph {i}.</p>" for i in range(14))
    after = "".join(f"<p>After {i}.</p>" for i in range(30))
    source = leaf_page(
        "card under pinch zoom",
        f'<h1 id="t">Card</h1>{filler}<p id="low">The paragraph a thread is on.</p>'
        f"{after}",
    )
    context = browser.new_context(**window)
    page = open_page(
        browser, serve(source, events=[_comment_on("low")]), context=context
    )
    margins_laid_out(page)
    page.locator("#low").evaluate(
        "p => scrollBy(0, p.getBoundingClientRect().top - innerHeight * 0.55)"
    )
    rendered(page)
    page.locator('[data-lf-margin-for="low"] .lf-margin-marker').click()
    card = page.locator(".lf-margin-preview")
    expect(card).to_be_visible()
    text_field(card, name="Reply", exact=True).click()
    expect(card.locator("leaf-text")).to_be_focused()

    def card_state():
        rendered(page)
        return page.evaluate("""() => {
          const card = document.querySelector('.lf-margin-preview').getBoundingClientRect();
          return {
            card: {
              left: card.left,
              top: card.top,
              width: card.width,
              height: card.height,
            },
            scrolled: [scrollY, visualViewport.offsetTop],
          };
        }""")

    before = card_state()
    devtools(page).send("Emulation.setPageScaleFactor", {"pageScaleFactor": 1.6})
    page.wait_for_function("Math.abs(visualViewport.scale - 1.6) < 0.01")
    pinched = card_state()
    assert pinched["card"] == before["card"], (before, pinched)

    # Panning the zoomed visual viewport leaves both the document scroll and the card still.
    page.mouse.move(4, 150)
    page.mouse.wheel(0, 75)
    page.wait_for_function("visualViewport.offsetTop > 0")
    panned = card_state()
    assert panned["scrolled"][0] == before["scrolled"][0], (before, panned)
    assert panned["card"] == before["card"], (before, panned)


def test_resizing_a_focused_editor_keeps_the_pane_the_reader_scrolled_away(
    browser, serve
):
    """External room changes reveal within the editor, without treating retained
    focus as permission to bring the surrounding reading pane back."""
    page = open_page(browser, serve(PANE_PIN_PAGE))
    resized(page, 1440, 600)
    pane_scroll_behavior(page, page.locator("#pin-pane"), "bounded")
    page.evaluate("""() => {
      const body = document.querySelector('#pin-pane > div');
      body.style.overflowAnchor = 'none';
      const input = document.createElement('leaf-text');
      input.id = 'resized-editor';
      input.className = 'lf-ui';
      input.style.cssText = 'height:100px;max-height:100px;overflow:auto';
      body.prepend(input);
      input.value = 'Words\\n'.repeat(40);
      input.focus();
    }""")
    rendered(page)
    pane = page.locator("#pin-pane > div")
    pane.evaluate("body => body.scrollTop = 400")
    rendered(page)
    before = pane.evaluate("body => body.scrollTop")
    assert before == 400
    editor = page.locator("#resized-editor")
    expect(editor).to_be_focused()
    editor.evaluate("input => input.style.height = '80px'")
    rendered(page)
    assert editor.bounding_box()["height"] == pytest.approx(80)
    assert pane.evaluate("body => body.scrollTop") == before


def test_a_press_on_a_cards_news_leaves_the_caret_in_its_reply(browser, serve):
    """A card holding news while the user writes its reply shows it on a press of its
    notice, and the caret stays in the reply with the words before it. A press that
    took focus from the box would land it on the thread, as a key on the notice does."""
    url = serve(PANEL_PAGE)
    root = panel_comment(
        serve.page_dir, "Where should this explanation go?", {"element": "how-store"}
    )
    page = open_page(browser, url)
    # Too narrow for the card beside the column, which shows the answer at once and
    # keeps the line being written still; under its words the card holds the answer.
    resized(page, 1000, 900)
    page.locator('[data-lf-margin-for="how-store"] .lf-margin-marker').click()
    preview = page.locator(".lf-margin-preview")
    reply = text_field(preview, name="Reply", exact=True)
    write(reply, "Drafting while the answer arrives")
    expect(preview).to_have_attribute("data-lf-thread-placement", "below")
    append_carried_log_record(
        serve.page_dir,
        {
            "kind": "reply",
            "author": "agent",
            "agent": "Claude",
            "revision": 1,
            "parent": root,
            "responds": root,
            "text": "Under the queue's heading.",
        },
    )
    told(page)
    notice = preview.locator(".lf-thread-news")
    expect(notice).to_be_visible()
    notice.click()
    expect(preview.get_by_text("Under the queue's heading.")).to_be_visible()
    expect(reply).to_be_focused()
    expect(reply).to_have_js_property("value", "Drafting while the answer arrives")


def test_a_card_offers_next_unread_for_a_reply_its_opening_left_unread(browser, serve):
    """A card that opens on a reply too long to show whole leaves it unread, so Next
    unread stands on its head line, drawn by the thread as in the floating panel's view
    (records/thread/card.js, `hasUnread`). A press on it, or a key, lands on that reply;
    once every reply reads a card draws nothing for it, since nothing on its line moves
    for the press."""
    short_reply = {
        **LONG_THREAD[1],
        "text": "Landed: the first two now close to the page.",
        "id": "d" * 32,
        "ts": "2026-09-18T19:34:26-07:00",
    }
    page = open_page(
        browser,
        serve(LONG_THREAD_PAGE, events=[LONG_THREAD_ROOT, LONG_THREAD[1], short_reply]),
    )
    resized(page, 1440, 700)
    page.locator('[data-lf-margin-for="open"] .lf-margin-marker').click()
    preview = page.locator(".lf-margin-preview")
    transcript = preview.locator(".lf-thread-transcript")
    press = preview.locator(".lf-margin-thread-controls .lf-next-unread")
    expect(press).to_have_text("Next unread")
    reply = transcript.locator(".lf-msg").nth(1)

    press.click()
    expect(reply).to_be_focused()
    expect(reply).to_be_in_viewport()

    preview.locator(".lf-thread-reply leaf-text").click()
    press.focus()
    page.keyboard.press("Enter")
    expect(reply).to_be_focused()

    transcript.hover()
    for _ in range(40):
        if transcript.evaluate(
            "list => list.scrollTop + list.clientHeight >= list.scrollHeight - 1"
        ):
            break
        page.mouse.wheel(0, 120)
        page.wait_for_timeout(20)
    expect(transcript.locator(".lf-msg-new")).to_have_count(0)
    expect(press).to_be_hidden()
    expect(press).to_be_disabled()
    assert press.evaluate("press => getComputedStyle(press).display") == "none"


@pytest.mark.parametrize("pointer", ["mouse", "finger"])
def test_next_unread_beside_previous_and_next_stands_on_its_symbol(
    browser, serve, pointer
):
    """Beside Previous and Next, Next unread stands on its symbol, its words its name, so
    the head line leaves the thread's title room. Under a finger, where each press is a
    finger wide, a card draws none there (annotation-chrome.css)."""
    second = {**LONG_THREAD_ROOT, "text": "A second question.", "id": "e" * 32}
    url = serve(LONG_THREAD_PAGE, events=[LONG_THREAD_ROOT, LONG_THREAD[1], second])
    context = browser.new_context(
        viewport={"width": 1440, "height": 700},
        has_touch=pointer == "finger",
        locale="en-US",
    )
    page = open_page(browser, url, context=context)
    marker = page.locator('[data-lf-margin-for="open"] .lf-margin-marker')
    marker.tap() if pointer == "finger" else marker.click()
    preview = page.locator(".lf-margin-preview")
    expect(preview.locator(".lf-margin-preview-position")).to_have_text("1/2")
    press = preview.locator(".lf-next-unread")
    expect(press).to_be_attached()
    rendered(page)
    if pointer == "finger":
        expect(press).to_be_hidden()
        return
    expect(
        preview.get_by_role("button", name="Next unread", exact=True)
    ).to_be_visible()
    assert press.bounding_box()["width"] == 24


def test_next_unread_never_shows_in_a_card_whose_opening_reads_its_reply(
    browser, serve
):
    """A short reply reads as the card lands, so Next unread never shows, not even for
    the moment before the reply is read."""
    short_reply = {**LONG_THREAD[1], "text": "Landed: the first two close."}
    page = open_page(
        browser, serve(LONG_THREAD_PAGE, events=[LONG_THREAD_ROOT, short_reply])
    )
    resized(page, 1440, 900)
    page.evaluate("""() => {
      window.nextUnreadShown = false;
      new MutationObserver(() => {
        window.nextUnreadShown ||= Boolean(
          document.querySelector('.lf-next-unread:not([data-lf-unoffered])'));
      }).observe(document, {subtree: true, childList: true, attributes: true});
    }""")
    preview = page.locator(".lf-margin-preview")
    with sending(page, "the reply read"):
        page.locator('[data-lf-margin-for="open"] .lf-margin-marker').click()
        expect(preview.locator(".lf-msg", has_text="Landed")).to_be_visible()
    expect(preview.locator(".lf-msg-new")).to_have_count(0)
    round_trip(page)
    assert not page.evaluate("() => window.nextUnreadShown")
    expect(preview.locator(".lf-next-unread")).to_have_count(0)


@pytest.mark.parametrize("engine", ["browser", "firefox_browser"])
def test_a_wheel_up_a_card_as_its_answer_arrives_goes_where_it_takes_the_reader(
    engine, request, serve
):
    """A reader at the card's end who wheels up its transcript as the answer to their
    turn arrives goes where the wheel takes them, New reply standing for the answer
    (records/thread/answers.js). Firefox applies the wheel's scroll a frame or more
    after the wheel, and the answer's placement, reading the reader at the end in
    between, moved their turn into sight and cancelled the wheel."""
    page, preview, transcript = open_long_thread(request.getfixturevalue(engine), serve)
    press = preview.locator(".lf-new-reply")
    preview.locator(".lf-thread-reply leaf-text").click()
    page.keyboard.insert_text("And over the weekend?")
    with sending(page, "the turn"):
        page.keyboard.press("ControlOrMeta+Enter")
    rendered(page)
    stood = transcript.evaluate("list => list.scrollTop")
    assert transcript.evaluate("l => l.scrollHeight - l.clientHeight") - stood <= 2
    held = []
    page.route("**/api/state*", lambda route: held.append(route))
    append_carried_log_record(
        serve.page_dir,
        {
            "kind": "reply",
            "author": "agent",
            "agent": "Claude",
            "parent": LONG_THREAD_ROOT["id"],
            "revision": 1,
            "text": "It would. " + "Someone stays on call through Sunday. " * 60,
        },
    )
    holding(page, held, 1, "the answer")
    transcript.hover()
    page.mouse.wheel(0, -300)
    page.unroute("**/api/state*")
    for route in held:
        route.continue_()
    expect(press).to_have_text("New reply")
    scroll_settled(page, ".lf-margin-preview .lf-thread-transcript")
    assert transcript.evaluate("list => list.scrollTop") < stood - 200


def test_an_answer_that_widens_its_card_is_placed_in_the_card_at_its_new_width(
    browser, serve
):
    """A long answer widens the slim card it arrives in (margin-card.js,
    `standsTall`), and the card places the answer once its box stands at the new width
    (card.ts, `CardWork`): with the user's comment above it, the answer fits the wider
    card, so the card shows it whole, where at the card's first width it ran past the
    box's foot and would have stood behind New reply."""
    page = open_page(browser, serve(LONG_THREAD_PAGE, events=[LONG_THREAD_ROOT]))
    page.emulate_media(reduced_motion="reduce")
    resized(page, 2000, 500)
    page.locator('[data-lf-margin-for="open"] .lf-margin-marker').click()
    preview = page.locator(".lf-margin-preview")
    expect(preview).to_be_visible()
    rendered(page)
    slim = preview.bounding_box()["width"]
    agent_says(page, serve.page_dir, "Each closes elsewhere. " * 24)
    expect(preview.locator(".lf-msg", has_text="Each closes")).to_have_count(1)
    rendered(page)
    assert preview.bounding_box()["width"] > slim + 100
    expect(preview.locator(".lf-new-reply")).to_have_count(0)
    transcript = preview.locator(".lf-thread-transcript")
    assert (
        transcript.evaluate(
            "list => list.scrollHeight - list.clientHeight - list.scrollTop"
        )
        <= 2
    )


def test_a_margin_pass_that_leaves_a_card_s_box_alone_leaves_its_answer_placed(
    browser, serve
):
    """A pass of the margin's layout that stands the card where it stood, its box at the
    same size, places nothing in the card again: the user's turn and New reply stay
    where the answer's placement left them (card.ts, `CardWork`)."""
    page, preview, transcript = open_long_thread(browser, serve)
    press = preview.locator(".lf-new-reply")
    preview.locator(".lf-thread-reply leaf-text").click()
    page.keyboard.insert_text("And over the weekend?")
    with sending(page, "the turn"):
        page.keyboard.press("ControlOrMeta+Enter")
    rendered(page)
    agent_says(
        page,
        serve.page_dir,
        "It would. " + "Someone stays on call through Sunday. " * 60,
    )
    expect(press).to_have_text("New reply")
    rendered(page)
    scroll_settled(page, ".lf-margin-preview .lf-thread-transcript")
    page.mouse.move(5, 5)
    transcript.evaluate("list => list.scrollBy(0, -40)")
    scroll_settled(page, ".lf-margin-preview .lf-thread-transcript")
    stood = transcript.evaluate("list => [list.scrollTop, list.clientHeight]")
    layout_passes.say_pass(page)
    rendered(page)
    assert transcript.evaluate("list => [list.scrollTop, list.clientHeight]") == stood
    expect(press).to_have_text("New reply")


def test_new_reply_stands_only_for_a_reply_out_of_sight(browser, serve):
    """New reply says a reply stands out of sight, and a press on it shows that reply. The
    agent's second reply to the user's turn gets none where its first words are in sight
    in the card, though it runs on past the foot, and the card stays where it was. A
    third that starts past the foot gets one, which leads to it. New reply also goes once
    a scroll by key, or a taller window, brings the reply's words into sight. A card
    opened anew between the replies does the same."""
    page = open_page(browser, serve(LONG_THREAD_PAGE, events=[LONG_THREAD_ROOT]))
    page.emulate_media(reduced_motion="reduce")
    resized(page, 1440, 520)
    marker = page.locator('[data-lf-margin-for="open"] .lf-margin-marker')
    marker.click()
    preview = page.locator(".lf-margin-preview")
    expect(preview).to_be_visible()
    rendered(page)
    transcript = preview.locator(".lf-thread-transcript")
    press = preview.locator(".lf-new-reply")
    turn = preview.locator(".lf-msg").first

    def says(words):
        agent_says(page, serve.page_dir, words)
        reply = preview.locator(".lf-msg", has_text=words[:20])
        expect(reply).to_have_count(1)
        rendered(page)
        return reply.locator(".lf-msg-body")

    says("Tracing each one first.")
    expect(press).to_have_count(0)
    preview.get_by_role("button", name="Close thread card").click()
    expect(preview).to_be_hidden()
    marker.click()
    expect(preview).to_be_visible()
    rendered(page)
    second = says("Both layers now close. " * 60)
    expect(press).to_have_count(0)
    expect(second).to_be_in_viewport()
    expect(turn.locator(".lf-msg-head")).to_be_in_viewport(ratio=1)
    assert transcript.evaluate("l => l.scrollHeight - l.clientHeight") > 40

    third = says("One more layer turned up. " * 12)
    expect(press).to_have_text("New reply")
    expect(third).not_to_be_in_viewport()
    press.click()
    expect(press).to_have_count(0)
    expect(third).to_be_in_viewport()

    def key():
        page.keyboard.press("d")

    def window():
        resized(page, 1440, 1000)

    for shows, question in [(key, "And by a key?"), (window, "And by the window?")]:
        preview.locator(".lf-thread-reply leaf-text").click()
        page.keyboard.insert_text(question)
        with sending(page, "the turn"):
            page.keyboard.press("ControlOrMeta+Enter")
        rendered(page)
        answer = says(f"Shown by {shows.__name__}. " * 200)
        expect(press).to_have_text("New reply")
        expect(answer).not_to_be_in_viewport()
        shows()
        expect(press).to_have_count(0)
        expect(answer).to_be_in_viewport()
    # The taller window keeps the turn in sight too, rather than going on to the end.
    rendered(page)
    expect(preview.get_by_text("And by the window?")).to_be_in_viewport(ratio=1)


@pytest.mark.parametrize("working", [False, True], ids=["alone", "after working words"])
def test_a_card_keeps_the_message_above_each_later_reply(browser, serve, working):
    """The agent's second reply to the user's turn, which the card has room for though not
    for the turn with it, shows whole at the card's end, and nothing says it is new. So it
    does where it replaces a working message that took as much room. A third too long to
    fit with the second leaves the second in sight and waits behind New reply."""
    page = open_page(browser, serve(LONG_THREAD_PAGE, events=[LONG_THREAD_ROOT]))
    page.emulate_media(reduced_motion="reduce")
    resized(page, 1440, 520)
    page.locator('[data-lf-margin-for="open"] .lf-margin-marker').click()
    preview = page.locator(".lf-margin-preview")
    expect(preview).to_be_visible()
    rendered(page)
    transcript = preview.locator(".lf-thread-transcript")
    overflow = "list => list.scrollHeight - list.clientHeight"
    agent_says(page, serve.page_dir, "Tracing each one first.")
    if working:
        append_carried_log_record(
            serve.page_dir,
            {
                "kind": "reply",
                "author": "agent",
                "agent": "Claude",
                "parent": LONG_THREAD_ROOT["id"],
                "revision": 1,
                "text": "Reading how each layer closes. " * 14,
                "ephemeral": True,
            },
        )
        told(page)
        rendered(page)
        assert transcript.evaluate(overflow) > 10
    agent_says(page, serve.page_dir, "Both layers now close. " * 30)
    rendered(page)
    press = preview.locator(".lf-new-reply")
    second = preview.get_by_text("Both layers now close.")
    assert transcript.evaluate(overflow) > 10
    expect(press).to_have_count(0)
    expect(second).to_be_in_viewport(ratio=1)
    agent_says(page, serve.page_dir, "One more layer turned up. " * 90)
    expect(press).to_have_text("New reply")
    rendered(page)
    expect(second).to_be_in_viewport(ratio=1)
    press.click()
    expect(preview.get_by_text("One more layer turned up.")).to_be_in_viewport()
    expect(press).to_have_count(0)


def test_new_reply_names_the_reply_out_of_sight_of_two_that_arrive_together(
    browser, serve
):
    """Two replies the page hears of at once, the first starting in sight in the card and
    the second past its foot: New reply stands for the second and leads to it."""
    page = open_page(browser, serve(LONG_THREAD_PAGE, events=[LONG_THREAD_ROOT]))
    page.emulate_media(reduced_motion="reduce")
    resized(page, 1440, 520)
    page.locator('[data-lf-margin-for="open"] .lf-margin-marker').click()
    preview = page.locator(".lf-margin-preview")
    expect(preview).to_be_visible()
    rendered(page)
    first, second = "Both layers now close. ", "One more layer turned up. "
    append_agent_reply(serve.page_dir, LONG_THREAD_ROOT["id"], first * 30)
    agent_says(page, serve.page_dir, second * 12)
    expect(preview.locator(".lf-new-reply")).to_have_text("New reply")
    expect(preview.get_by_text(first)).to_be_in_viewport()
    expect(preview.get_by_text(second)).not_to_be_in_viewport()
    preview.locator(".lf-new-reply").click()
    expect(preview.get_by_text(second)).to_be_in_viewport()


@pytest.mark.parametrize("began", ["user", "agent"])
def test_new_reply_leads_through_each_reply_the_user_has_not_got_to(
    browser, serve, began
):
    """Replies that arrive below the card while the user reads the middle of a long one
    wait behind New reply, whoever began the thread, and the card stays where they read.
    A press leads to the first, New reply stands on for the second, and a press leads
    there. Scrolled back up, the user has got to both, so nothing says they are new."""
    root = {**LONG_THREAD_ROOT, "author": began}
    if began == "agent":
        root["agent"] = "Claude"
    page = open_page(browser, serve(LONG_THREAD_PAGE, events=[root]))
    page.emulate_media(reduced_motion="reduce")
    resized(page, 1440, 520)
    page.locator('[data-lf-margin-for="open"] .lf-margin-marker').click()
    preview = page.locator(".lf-margin-preview")
    expect(preview).to_be_visible()
    rendered(page)
    transcript = preview.locator(".lf-thread-transcript")
    press = preview.locator(".lf-new-reply")
    agent_says(page, serve.page_dir, "Both layers now close. " * 160)
    transcript.hover()
    page.mouse.wheel(0, 300)
    scroll_settled(page, ".lf-margin-preview .lf-thread-transcript")
    expect(press).to_have_count(0)
    stood = transcript.evaluate("list => list.scrollTop")
    assert stood > 0
    for words in ("One more layer turned up. " * 90, "And a last one. " * 12):
        agent_says(page, serve.page_dir, words)
        expect(press).to_have_text("New reply")
        rendered(page)
    assert transcript.evaluate("list => list.scrollTop") == stood
    second = preview.get_by_text("One more layer turned up.")
    third = preview.get_by_text("And a last one.")
    press.click()
    expect(second).to_be_in_viewport()
    expect(third).not_to_be_in_viewport()
    expect(press).to_have_text("New reply")
    press.click()
    expect(third).to_be_in_viewport()
    expect(press).to_have_count(0)
    transcript.evaluate("list => list.scrollTo(0, 0)")
    scroll_settled(page, ".lf-margin-preview .lf-thread-transcript")
    rendered(page)
    expect(second).not_to_be_in_viewport()
    expect(press).to_have_count(0)


@pytest.mark.parametrize("long", [False, True], ids=["short", "long"])
@pytest.mark.parametrize("last", ["user", "agent"])
def test_a_card_at_the_end_of_a_tall_message_never_passes_the_next_one_s_start(
    browser, serve, last, long
):
    """The user stands at the end of a message taller than the card, their own turn or
    the agent's reply. A short reply then shows whole below it. A long one leaves the
    card at that message's end and waits behind New reply, which leads to its start."""
    tall = "The layer closed twice here. " * 160
    root = {**LONG_THREAD_ROOT, **({"text": tall} if last == "user" else {})}
    page = open_page(browser, serve(LONG_THREAD_PAGE, events=[root]))
    page.emulate_media(reduced_motion="reduce")
    resized(page, 1440, 520)
    page.locator('[data-lf-margin-for="open"] .lf-margin-marker').click()
    preview = page.locator(".lf-margin-preview")
    expect(preview).to_be_visible()
    rendered(page)
    if last == "agent":
        agent_says(page, serve.page_dir, tall)
    transcript = preview.locator(".lf-thread-transcript")
    transcript.evaluate("list => list.scrollTo(0, list.scrollHeight)")
    scroll_settled(page, ".lf-margin-preview .lf-thread-transcript")
    rendered(page)

    agent_says(page, serve.page_dir, "And here is why. " * (160 if long else 1))
    reply = preview.locator(".lf-msg", has_text="And here is why.")
    press = preview.locator(".lf-new-reply")
    if long:
        expect(press).to_have_text("New reply")
        rendered(page)
        read = preview.locator(".lf-msg", has_text="The layer closed twice").last
        foot = read.evaluate("message => message.getBoundingClientRect().bottom")
        box = transcript.bounding_box()
        assert box["y"] < foot <= press.bounding_box()["y"], (box, foot)
        press.click()
        expect(reply.locator(".lf-msg-head")).to_be_in_viewport(ratio=1)
    else:
        expect(reply).to_be_in_viewport(ratio=0.99)
    expect(press).to_have_count(0)


def test_new_reply_ends_once_its_reply_is_read_in_another_tab(browser, serve):
    """A reply waiting below the card in one tab is read in another, so the first tab
    no longer says it is new, and its card stays where it was."""
    context = browser.new_context(viewport={"width": 1440, "height": 520})
    page = open_page(
        browser, serve(LONG_THREAD_PAGE, events=[LONG_THREAD_ROOT]), context=context
    )
    page.emulate_media(reduced_motion="reduce")
    page.locator('[data-lf-margin-for="open"] .lf-margin-marker').click()
    preview = page.locator(".lf-margin-preview")
    expect(preview).to_be_visible()
    rendered(page)
    agent_says(page, serve.page_dir, "Both layers now close. " * 60)
    agent_says(page, serve.page_dir, "One more layer turned up. " * 12)
    press = preview.locator(".lf-new-reply")
    expect(press).to_have_text("New reply")
    transcript = preview.locator(".lf-thread-transcript")
    stood = transcript.evaluate("list => list.scrollTop")

    other = open_page(browser, page.url, context=context)
    resized(other, 1440, 1000)
    reply = other.locator(".lf-margin-preview .lf-msg", has_text="One more layer")
    reply.scroll_into_view_if_needed()
    expect(reply).not_to_have_class(re.compile(r"(^|\s)lf-unread(\s|$)"))

    page.bring_to_front()
    told(page)
    expect(press).to_have_count(0)
    expect(preview.get_by_text("One more layer")).not_to_be_in_viewport()
    assert transcript.evaluate("list => list.scrollTop") == stood


def test_new_reply_carried_into_the_panel_ends_where_the_panel_shows_its_answer(
    browser, serve
):
    """A thread whose card says New reply, opened in the panel, says it no longer where
    the panel shows the answer. The card keeps the user's long turn in sight and has no
    room for the answer below it; the view opens at the thread's end with the answer
    whole in sight, and no New reply stands at the view's foot. The long turn, not the
    answer's length, sets the two apart: a card beside the column stands taller than the
    view, so an answer sized between them fits or not by how the platform's font wraps
    it."""
    page, preview, _ = open_long_thread(browser, serve)
    preview.locator(".lf-thread-reply leaf-text").click()
    page.keyboard.insert_text("And over the weekend, who covers it? " * 24)
    with sending(page, "the turn"):
        page.keyboard.press("ControlOrMeta+Enter")
    rendered(page)
    agent_says(
        page,
        serve.page_dir,
        "It would. " + "Someone stays on call through Sunday. " * 36,
    )
    expect(preview.locator(".lf-new-reply")).to_have_text("New reply")
    preview.get_by_role("button", name="Open in panel", exact=True).click()
    view = page.locator(PANEL_THREAD)
    answer = view.locator(".lf-msg", has_text="It would.")
    expect(answer).to_be_visible()
    rendered(page)
    frame = page.locator(".lf-fp-view").bounding_box()
    shown = answer.bounding_box()
    assert frame["y"] <= shown["y"], (frame, shown)
    assert shown["y"] + shown["height"] <= frame["y"] + frame["height"] + 1, (
        frame,
        shown,
    )
    expect(view.locator(".lf-new-reply")).to_have_count(0)


@pytest.mark.parametrize("thread", ["short", "after progress"])
def test_an_answer_a_card_followed_stays_with_the_turn_as_its_picture_outgrows_it(
    browser, serve, thread
):
    """An answer the card's end followed into sight, since it fit with the user's turn
    as it was drawn, is placed by the same rule once it grows, here as a tall picture in
    it loads: following the end would carry the user's turn away, so the turn stays in
    sight with the answer's words under it, and nothing says a reply is new. The card of
    a short thread grows to its cap as the picture loads. In a long one, the answer
    replaced taller progress, which moved nothing as it shrank the transcript."""
    if thread == "short":
        page = open_page(browser, serve(LONG_THREAD_PAGE, events=[LONG_THREAD_ROOT]))
        page.emulate_media(reduced_motion="reduce")
        resized(page, 1440, 600)
        page.locator('[data-lf-margin-for="open"] .lf-margin-marker').click()
        preview = page.locator(".lf-margin-preview")
        transcript = preview.locator(".lf-thread-transcript")
    else:
        page, preview, transcript = open_long_thread(browser, serve, height=600)
    press = preview.locator(".lf-new-reply")
    held = []
    picture = media_model.store_uploaded_media(
        serve.page_dir, solid_png(400, 1600, (64, 64, 64)), "image/png"
    )
    page.route(f"**{picture}", lambda route: held.append(route))
    preview.locator(".lf-thread-reply leaf-text").click()
    page.keyboard.insert_text("And the capture?")
    with sending(page, "the turn"):
        page.keyboard.press("ControlOrMeta+Enter")
    rendered(page)
    if thread == "after progress":
        append_carried_log_record(
            serve.page_dir,
            {
                "kind": "reply",
                "author": "agent",
                "agent": "Claude",
                "parent": LONG_THREAD_ROOT["id"],
                "revision": 1,
                "text": "Checking the release capture. " * 20,
                "ephemeral": True,
            },
        )
        told(page)
        rendered(page)
    agent_says(
        page,
        serve.page_dir,
        "The capture shows the release output as it stood after the deploy. " * 3
        + f"\n\n![Capture]({picture})",
    )
    holding(page, held, 1, "the answer's picture")
    rendered(page)
    past_end = "list => list.scrollHeight - list.clientHeight - list.scrollTop"
    assert transcript.evaluate(past_end) <= 2
    expect(press).to_have_count(0)
    held[0].continue_()
    page.wait_for_function(
        f"list => ({past_end})(list) > 50", arg=transcript.element_handle()
    )
    rendered(page)
    expect(press).to_have_count(0)
    asked = transcript.locator(".lf-msg", has_text="And the capture?")
    expect(asked.locator(".lf-msg-head")).to_be_in_viewport(ratio=1)
    expect(transcript.get_by_text("The capture shows")).to_be_in_viewport(ratio=1)


@pytest.mark.parametrize("engine", ["browser", "firefox_browser"])
def test_a_turn_stays_above_new_reply_as_the_transcript_grows(engine, request, serve):
    """A long answer leaves the user's turn visible as a message above it grows."""
    page, preview, transcript = open_long_thread(request.getfixturevalue(engine), serve)
    page.emulate_media(reduced_motion="no-preference")
    press = preview.locator(".lf-new-reply")
    preview.locator(".lf-thread-reply leaf-text").click()
    page.keyboard.insert_text("And over the weekend?")
    with sending(page, "the turn"):
        page.keyboard.press("ControlOrMeta+Enter")
    rendered(page)
    scroll_settled(page, ".lf-margin-preview .lf-thread-transcript")
    # Grow the first message as New reply joins the card.
    transcript.evaluate(
        """list => new MutationObserver((records, observer) => {
          if (!list.closest('.lf-margin-preview').querySelector('.lf-new-reply'))
            return;
          observer.disconnect();
          list.querySelector('.lf-msg').style.paddingBottom = '150px';
        }).observe(list.closest('.lf-margin-preview'), { subtree: true, childList: true })"""
    )
    agent_says(
        page,
        serve.page_dir,
        "It would. " + "Someone stays on call through Sunday. " * 60,
    )
    expect(press).to_have_text("New reply")
    scroll_settled(page, ".lf-margin-preview .lf-thread-transcript")
    asked = transcript.locator(".lf-msg", has_text="And over the weekend?")
    words = asked.bounding_box()
    assert transcript.bounding_box()["y"] <= words["y"], words
    assert words["y"] + words["height"] <= press.bounding_box()["y"] + 1, words


def test_an_edit_landing_as_a_card_s_last_turn_grows_shows_at_its_end(browser, serve):
    """A reader at a card's transcript end sees the agent's edit to the last turn at
    once, though it lands in the task where the turn grew, here as its picture loaded,
    before the end keeper read that growth (held-news.js, `holds`). A card that
    asked the transcript's offset whether its reader followed the end would hear no
    from the offset, short of the end by the picture, and the edit would wait behind
    the card's notice while the keeper took the reader to the end."""
    page = open_page(browser, serve(LONG_THREAD_PAGE, events=LONG_THREAD))
    page.emulate_media(reduced_motion="reduce")
    resized(page, 1440, 900)
    held = []
    picture = "/media/051bee487bfb5d13.png"
    page.route(f"**{picture}", lambda route: held.append(route))
    page.locator('[data-lf-margin-for="open"] .lf-margin-marker').click()
    preview = page.locator(".lf-margin-preview")
    transcript = preview.locator(".lf-thread-transcript")
    expect(transcript).to_be_visible()
    words = f"The capture:\n\n![Capture]({picture})"
    answer = append_carried_log_record(
        serve.page_dir,
        {
            "kind": "reply",
            "author": "agent",
            "agent": "Claude",
            "parent": LONG_THREAD_ROOT["id"],
            "revision": 1,
            "text": words,
        },
    )
    told(page)
    holding(page, held, 1, "the answer's picture")
    rendered(page)
    past_end = "list => list.scrollHeight - list.clientHeight - list.scrollTop"
    assert transcript.evaluate(past_end) <= 1
    # The page's next reading waits for the picture and is taken in the task where it
    # loads.
    page.evaluate(
        """picture => {
          const image = document.querySelector(`.lf-margin-preview img[src$="${picture}"]`);
          const loaded = new Promise(resolve =>
            image.addEventListener('load', resolve, {once: true}));
          const own = Response.prototype.text;
          Response.prototype.text = async function () {
            const body = await own.call(this);
            if (!this.url.includes('/api/state')) return body;
            Response.prototype.text = own;
            window.lfReadingHeld = true;
            await loaded;
            return body;
          };
        }""",
        picture,
    )
    append_carried_log_record(
        serve.page_dir,
        {
            "kind": "edit",
            "author": "agent",
            "agent": "Claude",
            "message": answer["id"],
            "text": f"{words}\n\nOne more thing about the second layer.",
        },
    )
    page.wait_for_function("() => window.lfReadingHeld === true")
    pixels = (example_media() / "051bee487bfb5d13.png").read_bytes()
    held[0].fulfill(body=pixels, content_type="image/png")
    told(page)
    rendered(page)
    assert preview.locator(".lf-msg", has_text="One more thing").is_visible()
    assert preview.locator(".lf-thread-news:visible").count() == 0
    assert transcript.evaluate(past_end) <= 1


def _hold_card_motion(page):
    """Hold each motion the page starts from now on at its first frame."""
    page.evaluate(
        "() => { window.__lfAnimate = Element.prototype.animate;" + HOLD_MOTION + "}"
    )


def _has_held_card_motion(page):
    """Whether any held motion currently targets the margin card's face."""
    return page.evaluate(
        "() => __lfHeld.some("
        "motion => motion.effect?.target?.matches?.('.lf-margin-preview-card'))"
    )


def _release_card_motion(page):
    """Stop holding animations and finish any paused ones."""
    page.evaluate(
        "() => { Element.prototype.animate = window.__lfAnimate;"
        " __lfHeld.splice(0).forEach(motion => motion.finish()); }"
    )


def test_editing_a_message_above_the_reply_field_moves_reply_without_a_tween(
    browser, serve
):
    """In a top-anchored margin card, removing a line while editing a message above the
    reply field shifts the reply field up. Because a text field inside the card moved,
    typing lands in one frame with no tween instead of gliding the reply's words."""
    page = open_page(
        browser,
        serve(
            LONG_THREAD_PAGE,
            events=[
                {**LONG_THREAD_ROOT, "text": "First line\nSecond line\nThird line"}
            ],
        ),
    )
    page.emulate_media(reduced_motion="no-preference")
    resized(page, 1440, 900)
    page.locator("#open").evaluate("el => el.scrollIntoView({block: 'start'})")
    page.locator('[data-lf-margin-for="open"] .lf-margin-marker').click()
    preview = page.locator(".lf-margin-preview")
    reply = text_field(preview, name="Reply", exact=True)
    expect(reply).to_be_visible()
    reply.click()
    page.keyboard.type("Draft reply")
    rendered(page)
    preview.locator(".lf-msg-edit").click()
    editor = preview.locator(".lf-msg-editor leaf-text")
    expect(editor).to_be_focused()
    rendered(page)
    before_reply = reply.bounding_box()["y"]
    _hold_card_motion(page)
    page.keyboard.press("ControlOrMeta+End")
    page.keyboard.press("Shift+Home")
    page.keyboard.press("Backspace")
    page.keyboard.press("Backspace")
    page.wait_for_function(
        "top => document.querySelector('.lf-margin-preview .lf-thread-reply leaf-text')"
        ".getBoundingClientRect().top < top - 10",
        arg=before_reply,
    )
    page.evaluate("() => new Promise(r => requestAnimationFrame(() => r()))")
    assert not _has_held_card_motion(page)
    _release_card_motion(page)


def test_deleting_lines_below_reply_cap_lands_without_a_tween(browser, serve):
    """Even in a top-anchored margin card whose top and start edges stay put (the
    passage sits at the window's top, pinning the card's top at the viewport ceiling
    before and after deletion), deleting lines that let a scrolled reply field stop
    scrolling shifts every visible line down, so typing lands in one frame with no
    tween instead of gliding the words."""
    page = open_page(
        browser,
        serve(
            leaf_page(
                "Long thread",
                '<section id="open"><h2>What this leaves open</h2>'
                "<p>Two layers close onto the control that opened them.</p>"
                '</section><div style="height: 1200px"></div>',
            ),
            events=[LONG_THREAD_ROOT],
        ),
    )
    page.emulate_media(reduced_motion="no-preference")
    resized(page, 1440, 900)
    page.locator("#open").evaluate("el => el.scrollIntoView({block: 'start'})")
    page.locator('[data-lf-margin-for="open"] .lf-margin-marker').click()
    preview = page.locator(".lf-margin-preview")
    reply = text_field(preview, name="Reply", exact=True)
    expect(reply).to_be_visible()
    reply.click()
    while not reply.evaluate("box => box.scrollTop > 40"):
        page.keyboard.press("Shift+Enter")
        page.keyboard.insert_text("More words to cross the window height cap")
    rendered(page)
    before = preview.bounding_box()
    _hold_card_motion(page)
    for _ in range(15):
        page.keyboard.press("Shift+ArrowUp")
    page.keyboard.press("Backspace")
    page.wait_for_function(
        "() => { const f = document.querySelector('.lf-margin-preview .lf-thread-reply leaf-text');"
        " return f.scrollHeight <= f.clientHeight; }"
    )
    page.evaluate("() => new Promise(r => requestAnimationFrame(() => r()))")
    after = preview.bounding_box()
    assert after["y"] == pytest.approx(before["y"], abs=1)
    assert after["height"] < before["height"] - 10
    assert not _has_held_card_motion(page)
    _release_card_motion(page)


def test_an_above_card_reply_grows_upward_without_clipping_its_header(browser, serve):
    """A reply sent from a bottom-anchored margin card (`above`) unfolds upward while
    holding its bottom edge stationary and keeping its controls header and first turn
    unclipped at frame 0, mid-flight, and rest."""
    page = open_page(
        browser,
        serve(
            leaf_page(
                "Above card reply",
                '<div style="height: 1000px"></div>'
                '<section id="low" style="scroll-margin-bottom: 90px">'
                "<h2>Near the foot</h2>"
                "<p>A card on this block stands above it so it stays in view.</p>"
                '</section><div style="height: 300px"></div>',
            ),
        ),
    )
    page.emulate_media(reduced_motion="no-preference")
    resized(page, 900, 620)
    page.locator("#low").evaluate("el => el.scrollIntoView({block: 'end'})")
    rendered(page)
    page.locator("#low p").click(modifiers=["Alt"])
    field = page.locator(".lf-anchored-comment-box leaf-text")
    expect(field).to_be_visible()
    write(field, "Opening turn above the subject.")
    with sending(page, "opening comment"):
        page.keyboard.press("Enter")
    preview = page.locator(".lf-margin-preview")
    expect(preview).to_be_visible()
    page.wait_for_function(CARD_AT_REST)
    expect(preview).to_have_attribute("data-lf-thread-placement", "above")

    editor = text_field(preview, name="Reply", exact=True)
    editor.click()
    write(editor, "Reply growing the above card upward.")
    rendered(page)
    before = preview.locator(".lf-margin-preview-card").bounding_box()

    page.evaluate("() => {" + HOLD_MOTION + "}")
    with sending(page, "above card reply"):
        editor.press("Enter")
    expect(preview.locator(".lf-msg")).to_have_count(2)
    page.wait_for_function(
        "() => document.querySelectorAll('.lf-margin-preview .lf-msg')[1]"
        ".getAnimations().some(a => a.effect?.getKeyframes?.().some(k => 'blockSize' in k))"
    )
    for ms in (0, 50):
        page.evaluate(
            "ms => window.__lfHeld.forEach(a => { a.pause(); a.currentTime = ms; })",
            ms,
        )
        reading = preview.evaluate("""card => {
          const face = card.querySelector('.lf-margin-preview-card').getBoundingClientRect();
          const head = card.querySelector('.lf-margin-thread-controls').getBoundingClientRect();
          const first = card.querySelector('.lf-msg').getBoundingClientRect();
          return {
            faceTop: face.top,
            faceBottom: face.bottom,
            faceHeight: face.height,
            headTop: head.top,
            firstTop: first.top,
          };
        }""")
        assert reading["headTop"] >= reading["faceTop"] - 1, (ms, reading)
        assert reading["firstTop"] >= reading["headTop"] - 1, (ms, reading)
        assert reading["faceBottom"] == pytest.approx(
            before["y"] + before["height"], abs=1.5
        ), (ms, before, reading)
        if ms == 0:
            assert reading["faceHeight"] == pytest.approx(before["height"], abs=1), (
                before,
                reading,
            )
    page.evaluate("() => window.__lfHeld.splice(0).forEach(motion => motion.finish())")
    page.wait_for_function(CARD_AT_REST)
    after = preview.locator(".lf-margin-preview-card").bounding_box()
    assert after["y"] < before["y"] - 20, (before, after)
    assert after["y"] + after["height"] == pytest.approx(
        before["y"] + before["height"], abs=1.5
    ), (before, after)


def test_live_agent_reply_cancels_in_flight_card_expansion_after_ack(browser, serve):
    """Outward comment-box-to-card expansion survives server acknowledgement of the opening
    comment, then cancels immediately if a live agent reply arrives mid-flight so the card
    list is not pinned over the unfolding reply."""
    page = open_page(browser, serve(PANEL_PAGE))
    page.emulate_media(reduced_motion="no-preference")
    resized(page, 1440, 900)
    page.locator("#h-how").click(modifiers=["Alt"])
    field = page.locator(".lf-anchored-comment-box leaf-text")
    expect(field).to_be_visible()
    write(field, "Opening comment.")
    rendered(page)

    page.evaluate(
        "() => { window.__lfAnimate = Element.prototype.animate;" + HOLD_MOTION + "}"
    )
    with sending(page, "comment opening card"):
        page.keyboard.press("Enter")
    preview = page.locator(".lf-margin-preview")
    expect(preview).to_be_visible()
    root_id = preview.locator(".lf-msg").first.get_attribute("data-lf-event")
    assert root_id
    page.evaluate(
        "() => window.__lfHeld.forEach(a => { a.pause(); a.currentTime = 40; })"
    )
    assert (
        preview.locator(".lf-margin-preview-card").evaluate(
            "el => el.getAnimations().length"
        )
        > 0
    )

    reply = append_agent_reply(
        serve.page_dir,
        root_id,
        "Fast agent answer arriving while card outward expansion is still running.",
    )
    told(page)
    arrived = preview.locator(f'.lf-msg[data-lf-event="{reply["id"]}"]')
    expect(arrived).to_be_attached()
    state = preview.evaluate("""el => ({
      cardAnims: el.querySelector('.lf-margin-preview-card').getAnimations().length,
      listAnims: el.querySelector('.lf-margin-preview-list').getAnimations().length,
    })""")
    # Finish the held reply unfold while the card expansion would still be paused if it had
    # not cancelled, then confirm the reply stands visibly inside the card's bounds.
    page.evaluate(
        """id => {
          const msg = document.querySelector(`.lf-margin-preview .lf-msg[data-lf-event="${id}"]`);
          msg?.getAnimations().forEach(a => a.finish());
        }""",
        reply["id"],
    )
    visible = preview.evaluate(
        """(el, id) => {
          const card = el.querySelector('.lf-margin-preview-card').getBoundingClientRect();
          const msg = el.querySelector(`.lf-msg[data-lf-event="${id}"]`).getBoundingClientRect();
          return { cardBottom: card.bottom, msgTop: msg.top, msgBottom: msg.bottom, msgHeight: msg.height };
        }""",
        reply["id"],
    )
    page.evaluate("""() => {
      Element.prototype.animate = window.__lfAnimate;
      delete window.__lfAnimate;
      window.__lfHeld.splice(0).forEach(a => a.finish());
    }""")
    assert state == {"cardAnims": 0, "listAnims": 0}, state
    assert visible["msgHeight"] > 20, visible
    assert visible["msgBottom"] <= visible["cardBottom"] + 1, visible
