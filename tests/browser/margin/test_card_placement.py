"""Where an open margin thread card stands beside its target, and how it holds still
through news, presses, reflows and scrolls, panes included."""

import re
from datetime import datetime, timedelta

import pytest
from in_page import margin_card, margin_card_placement
from interact_support import (
    append_carried_log_record,
    append_event,
    record_claim,
    working,
)
from playwright.sync_api import expect
from render_cases_interaction import PANEL_PAGE, QUESTION_PAGE, panel_comment
from render_harness import (
    LONG_PAGE,
    ROW_STANDS,
    expect_key_faces,
    expect_preview_words,
    hold_routes,
    holding,
    leaf_page,
    margins_laid_out,
    navigate,
    open_page,
    panel_settled,
    press_draft_control,
    resized,
    scroll_settled,
    scroll_writes,
    select,
    sending,
    show_resolved,
    told,
)

from browser.margin import (
    ACTION_ON_QUESTION,
    COMMENT_ON_QUESTION,
    LONG_THREAD_ROOT,
    PARAGRAPH_ON_QUESTION,
    WORDS_RIGHT,
    _comment_on,
)
from browser.threads import append_agent_reply
from leaf.agents import thread as thread_model
from leaf.log import event_log
from leaf.source.render_probes import rendered
from leaf_dev.browser import PANEL, PANEL_THREAD, text_field
from leaf_dev.example_data import named_source

pytestmark = pytest.mark.shifts_unsurveyed


def test_a_thread_card_is_unseen_until_its_first_placement_lands(browser, serve):
    """An unplaced card is unseen; switching and closing retire its pending work."""
    context = browser.new_context(viewport={"width": 1440, "height": 900})
    with hold_routes(context, "**/vendor/floating-ui.esm.js") as held:
        page = open_page(
            browser,
            serve(
                QUESTION_PAGE,
                events=[
                    COMMENT_ON_QUESTION,
                    {
                        **COMMENT_ON_QUESTION,
                        "text": "Check the tools separately.",
                        "anchor": {"element": "tools"},
                    },
                ],
            ),
            context=context,
            upgraded=False,
        )
        preview = page.locator(".lf-margin-preview")
        holding(page, held, 1, "the positioning module")
        first = page.locator('[data-lf-margin-for="bracket"] .lf-margin-marker')
        second = page.locator('[data-lf-margin-for="tools"] .lf-margin-marker')
        first.click()
        expect(preview).not_to_have_attribute("hidden", "")
        expect(preview).to_have_css("opacity", "0")
        expect(preview).to_have_css("pointer-events", "none")

        second.click()
        expect(preview).to_contain_text("Check the tools separately.")
        page.keyboard.press("Escape")
        expect(preview).to_be_hidden()
        page.locator(".lf-fp-leaf").focus()

        held.pop(0).continue_()
        rendered(page)
        expect(preview).to_be_hidden()
        expect(page.locator(".lf-fp-leaf")).to_be_focused()
        expect(preview).not_to_have_attribute("data-lf-thread-placement")

        first.click()
        expect(preview).to_have_attribute("data-lf-thread-placement", re.compile(r".+"))
        expect(preview).to_have_css("opacity", "1")
        expect(preview).to_have_css("pointer-events", "auto")


@pytest.mark.parametrize("width", [1440, 2400])
def test_a_margin_card_clears_its_row_without_sacrificing_message_width(
    browser, serve, width
):
    """A card clears its margin row only where the row has room for the measure it
    may widen to, and otherwise stands beside the words. Either way a short message
    keeps it at the least width, or the window's room where that is narrower."""
    page = open_page(browser, serve(QUESTION_PAGE, events=[PARAGRAPH_ON_QUESTION]))
    resized(page, width, 900)
    page.locator('.lf-margin-marker[data-lf-kinds="comment"]').click()
    preview = page.locator(".lf-margin-preview")
    expect(preview).to_have_attribute("data-lf-thread-placement", re.compile(r".+"))
    rendered(page)
    geometry = page.evaluate(
        """() => {
          const controls = document.querySelector('[data-lf-kinds="comment"]')
            .closest('[data-lf-margin-for]').getBoundingClientRect();
          const card = document.querySelector('.lf-margin-preview');
          const box = card.getBoundingClientRect();
          return {controlsRight: controls.right, cardLeft: box.left,
                  cardRight: box.right, viewport: innerWidth,
                  preferred: parseFloat(getComputedStyle(card)
                    .getPropertyValue('--lf-thread-card')),
                  minimum: parseFloat(getComputedStyle(card)
                    .getPropertyValue('--lf-thread-card-min'))};
        }"""
    )
    geometry["gap"] = margin_card_placement.gap_right_of(page, "bracket")
    past = (
        geometry["viewport"] - 8 - (geometry["controlsRight"] + geometry["gap"])
        >= geometry["preferred"]
    )
    assert past == (width == 2400), geometry
    assert geometry["cardLeft"] == pytest.approx(
        (geometry["controlsRight"] if past else page.evaluate(WORDS_RIGHT))
        + geometry["gap"],
        abs=0.5,
    ), geometry
    assert geometry["cardRight"] == pytest.approx(
        min(geometry["viewport"] - 8, geometry["cardLeft"] + geometry["minimum"]),
        abs=0.5,
    ), geometry


PICK_UNDER_A_CARD = leaf_page(
    "Pick under a card",
    """
<h1 id="title">Pick under a card</h1>
<lf-group id="ask" label="What should a phone's one-row banner hold?">
  <h3 id="ask-h">What should a phone's one-row banner hold?</h3>
  <lf-options id="choice">
    <lf-option id="row" label="Status in words"><strong>Status in words</strong> The status keeps its words
    on the row, cut short with an ellipsis where the sentence runs long.</lf-option>
    <lf-option id="two" label="Keep two rows"><strong>Keep two rows</strong> The status keeps its
    sentence.</lf-option>
  </lf-options>
  <lf-options id="other-choice">
    <lf-option id="other-a" label="Keep as is">Keep as is.</lf-option>
  </lf-options>
</lf-group>
""",
)


def test_a_card_on_a_widget_stands_its_gap_past_the_ring_round_its_decision(
    browser, serve
):
    """The options' own ring stands on their frame, and the ring round the decision
    they fill, which shows while the user stands in it, stands past the decision's
    padding: the card stands its gap past that ring rather than on it, whether or not
    the ring shows yet."""
    decision = leaf_page(
        "Decision ring",
        """
<h1 id="title">Decision ring</h1>
<lf-group id="ask" label="Which banner?" style="padding: 2px">
  <lf-options id="choice">
    <lf-option id="row" label="Status in words">Status in words.</lf-option>
    <lf-option id="two" label="Keep two rows">Keep two rows.</lf-option>
  </lf-options>
</lf-group>
""",
    )
    comment = {
        "kind": "comment",
        "author": "user",
        "revision": 1,
        "text": "Does the banner wrap?",
        "anchor": {"element": "choice"},
    }
    page = open_page(browser, serve(decision, events=[comment]))
    resized(page, 1440, 900)
    page.locator('[data-lf-margin-for="choice"] .lf-margin-marker').click()
    preview = page.locator(".lf-margin-preview")
    expect(preview).to_have_attribute("data-lf-thread-placement", re.compile(r".+"))
    rendered(page)
    clear = page.evaluate(
        """() => {
          const ask = document.getElementById('ask');
          const room = parseFloat(getComputedStyle(ask).getPropertyValue('--lf-band-room'));
          const box = ask.getBoundingClientRect();
          const card = document.querySelector('.lf-margin-preview').getBoundingClientRect();
          return Math.max(card.left - (box.right + room), (box.left - room) - card.right,
                          card.top - (box.bottom + room), (box.top - room) - card.bottom);
        }"""
    )
    assert clear == pytest.approx(8, abs=0.5)


def test_work_on_a_pick_under_an_open_card_leaves_the_card_where_it_stands(
    browser, serve
):
    """The agent's start on a pick marks the option group, whose top is level with the
    first option's, and that mark was seated above the option's thread row, pushing that
    row and the card standing on it down under the reader."""
    root = {**LONG_THREAD_ROOT, "anchor": {"element": "row"}}
    url = serve(PICK_UNDER_A_CARD, events=[root])
    record_claim(serve.page_dir)
    page = open_page(browser, url)
    page.emulate_media(reduced_motion="reduce")
    resized(page, 1400, 900)
    thread = page.locator('[data-lf-margin-for="row"]')
    thread.locator(".lf-margin-marker").click()
    preview = page.locator(".lf-margin-preview")
    expect(preview).to_be_visible()
    rendered(page)
    where = "node => node.getBoundingClientRect().toJSON()"
    card, row = preview.evaluate(where), thread.evaluate(where)
    with sending(page, "the pick"):
        page.locator("#row").click(position={"x": 20, "y": 10})
    working(serve.page_dir, "Drawing the row", "choice")
    told(page)
    expect(
        page.locator('[data-lf-margin-for="choice"] .lf-margin-marker')
    ).to_have_attribute("aria-label", re.compile(r"^On it\b"))
    for _ in range(2):
        rendered(page)
        assert preview.evaluate(where) == card
        assert thread.evaluate(where) == row
        # A later pass, which any repaint of the margin brings, moves nothing either.
        margins_laid_out(page)


def test_a_row_arriving_takes_the_room_below_the_markers_already_seated(browser, serve):
    """The agent's start on a pick is news to the thread marker beside the options: its
    mark lands in the room below that marker rather than seating itself first, from the
    top, and pushing the marker out from beside the option the user may press next."""
    root = {**LONG_THREAD_ROOT, "anchor": {"element": "row"}}
    url = serve(PICK_UNDER_A_CARD, events=[root])
    record_claim(serve.page_dir)
    page = open_page(browser, url)
    resized(page, 1400, 900)
    rendered(page)
    thread = page.locator('[data-lf-margin-for="row"]')
    where = "node => node.getBoundingClientRect().toJSON()"
    row = thread.evaluate(where)
    with sending(page, "the pick"):
        page.locator("#two").click(position={"x": 20, "y": 10})
    working(serve.page_dir, "Keeping two rows", "choice")
    told(page)
    work = page.locator('[data-lf-margin-for="choice"]')
    expect(work.locator(".lf-margin-marker")).to_have_attribute(
        "aria-label", re.compile(r"^On it\b")
    )
    rendered(page)
    assert thread.evaluate(where) == row
    assert work.evaluate(where)["top"] >= row["bottom"]
    stands = work.evaluate(where)
    # A later pass, which any repaint of the margin brings, moves neither, and nor does
    # the mark being held where it stands.
    work.locator(".lf-margin-marker").hover()
    margins_laid_out(page)
    rendered(page)
    assert thread.evaluate(where) == row
    assert work.evaluate(where) == stands


# Each visible message head's time, where it says one, against what could cut it: its
# own box, the metadata it stands in and the head, and each part it shows, which cuts
# its own words; and those parts, its day and its clock, where a time too narrow for
# both drops its clock below its one line.
TIMES_WHOLE = """card => [...card.querySelectorAll('.lf-msg-head')]
  .filter((head) => head.checkVisibility() && head.querySelector('time'))
  .map((head) => {
    const time = head.querySelector('time');
    const box = time.getBoundingClientRect();
    const shown = [...time.children]
      .filter((part) => part.getBoundingClientRect().top < box.bottom - 0.5);
    return {
      text: time.textContent,
      whole: time.scrollWidth <= time.clientWidth &&
        shown.every((part) => part.scrollWidth <= part.clientWidth) &&
        box.right <= time.parentElement.getBoundingClientRect().right + 0.5 &&
        box.right <= head.getBoundingClientRect().right + 0.5,
      shown: shown.map((part) => part.textContent),
    };
  })"""

# Whether a notice of news says its whole count: its words stand in a span of their
# own, which cuts them with an ellipsis, "2 …".
NOTICE_WHOLE = """notice => {
  const words = notice.querySelector(':scope > span');
  return words.scrollWidth <= words.clientWidth;
}"""


def test_a_card_s_head_line_cuts_its_title_beside_a_whole_notice(browser, serve):
    """A card at its least width, with Previous and Next for its target's two threads,
    holding news while the user writes: the notice reads whole on the head line, and
    the thread's title gives way before it, cut with an ellipsis."""
    url = serve(PANEL_PAGE)
    root = append_carried_log_record(
        serve.page_dir,
        {
            "kind": "comment",
            "author": "user",
            "revision": 1,
            "text": "Make the banner quieter",
            "anchor": {"element": "h-how"},
        },
    )["id"]
    append_carried_log_record(
        serve.page_dir,
        thread_model.title_event(
            root, "The banner's weight against the status line and the logo"
        ),
    )
    first = append_agent_reply(serve.page_dir, root, "Quieter how?")
    panel_comment(serve.page_dir, "Keep the logo where it is", {"element": "h-how"})
    page = open_page(browser, url)
    resized(page, 1200, 900)
    page.locator(".lf-margin-marker").first.click()
    preview = page.locator(".lf-margin-preview")
    expect(preview.get_by_text("Make the banner quieter")).to_be_visible()
    text_field(preview, name="Reply", exact=True).click()
    page.keyboard.type("Also check the dark scheme")
    rendered(page)
    # An edit above the thread's end plus a reply waits wherever the card stands,
    # including beside the column where end-only news grows upward without holding.
    append_carried_log_record(
        serve.page_dir,
        {
            "kind": "edit",
            "author": "agent",
            "agent": "Codex",
            "session": "pytest-summary",
            "message": first["id"],
            "text": "The status line can drop one weight.",
        },
    )
    append_agent_reply(serve.page_dir, root, "And the title the muted ink.")
    told(page)
    notice = preview.locator(".lf-margin-thread-controls .lf-thread-news")
    expect(notice).to_have_text("2 new")
    rendered(page)
    assert notice.evaluate(NOTICE_WHOLE)
    title = preview.locator(".lf-margin-thread-title")
    expect(title).to_have_text(
        "The banner's weight against the status line and the logo"
    )
    assert title.evaluate("node => node.scrollWidth > node.clientWidth")
    assert title.evaluate("node => getComputedStyle(node).textOverflow") == "ellipsis"
    assert (
        title.bounding_box()["x"] + title.bounding_box()["width"]
        <= notice.bounding_box()["x"] + 0.5
    )


# Where a card's head line and what it holds stand: the line's box, the notice's
# start, the last press's end, and the first message's head's top; and on that head,
# its Edit's symbol and its time's end.
HEAD_LINE = """([line, notice]) => {
  const box = (node) => node.getBoundingClientRect();
  const presses = [...line.querySelectorAll('.lf-thread-meta-actions button')];
  const thread = line.closest('.lf-page-thread');
  return {
    left: box(line).left,
    right: box(line).right,
    bottom: box(line).bottom,
    notice: box(notice).left,
    end: box(presses.at(-1)).right,
    head: box(thread.querySelector('.lf-thread-transcript .lf-msg-head')).top,
    edit: box(thread.querySelector(
      '.lf-thread-transcript .lf-msg-head .lf-msg-controls > .lf-msg-edit svg')).left,
    time: box(thread.querySelector('.lf-thread-transcript .lf-msg-head time')).right,
  };
}"""


@pytest.mark.parametrize("finger", [False, True])
def test_a_card_s_head_line_holds_a_whole_notice_and_its_presses(
    browser, serve, finger
):
    """A card at its least width holding news while the user writes, an agent's edit
    above the thread's end with a new reply, which waits wherever the card stands: the
    notice says one count, "2 new", whole, and it and the card's presses stand inside
    the head line, over the first message's head. On a desktop card, with Previous and
    Next for its target's two threads, and on one under a finger, whose presses and
    notice each take a finger's width; a touch screen as wide as 1408 stands that card
    beside its words. The user's message under them keeps "Me" whole and its time
    gives up its clock whole, keeping its day, where a cut read "25 Sep, …"; under a
    finger, where the controls always show, Edit stands clear of the time."""
    url = serve(PANEL_PAGE)
    # Written 51 days ago, so its time names its day, the widest a time reads.
    root = append_carried_log_record(
        serve.page_dir,
        {
            "kind": "comment",
            "author": "user",
            "revision": 1,
            "text": "Keep the logo where it is",
            "anchor": {"element": "h-how"},
            "ts": (datetime.now().astimezone() - timedelta(days=51)).isoformat(),
        },
    )["id"]
    first = append_agent_reply(serve.page_dir, root, "The status line can drop one.")
    if finger:
        context = browser.new_context(
            viewport={"width": 1408, "height": 844}, has_touch=True, is_mobile=True
        )
        page = open_page(browser, url, context=context)
    else:
        panel_comment(serve.page_dir, "Make the banner quieter", {"element": "h-how"})
        page = open_page(browser, url)
        resized(page, 1200, 900)
    page.locator(".lf-margin-marker").first.click()
    preview = page.locator(".lf-margin-preview")
    expect(preview.get_by_text("Keep the logo where it is")).to_be_visible()
    text_field(preview, name="Reply", exact=True).click()
    page.keyboard.type("Also check the dark scheme")
    rendered(page)
    append_carried_log_record(
        serve.page_dir,
        {
            "kind": "edit",
            "author": "agent",
            "agent": "Codex",
            "session": "pytest-summary",
            "message": first["id"],
            "text": "The status line can drop one weight.",
        },
    )
    append_agent_reply(serve.page_dir, root, "And the banner can keep its own.")
    told(page)
    line = preview.locator(".lf-margin-thread-controls")
    notice = line.locator(".lf-thread-news")
    expect_preview_words(notice, re.compile("1 new reply"))
    expect(notice).to_have_text("2 new")
    rendered(page)
    assert notice.evaluate(NOTICE_WHOLE)
    stands = page.evaluate(HEAD_LINE, [line.element_handle(), notice.element_handle()])
    assert stands["left"] <= stands["notice"], stands
    assert stands["end"] <= stands["right"] + 0.5, stands
    assert stands["bottom"] <= stands["head"] + 0.5, stands
    if finger:
        assert stands["time"] <= stands["edit"] + 0.5, stands
    card = preview.locator(f'.lf-page-thread[data-lf-thread="{root}"]')
    times = card.evaluate(TIMES_WHOLE)
    assert times and times[0]["whole"], times
    name = card.locator(".lf-msg-head").first.locator("b")
    expect(name).to_have_text("Me")
    assert name.evaluate("node => node.scrollWidth <= node.clientWidth")


@pytest.mark.parametrize("opened", ["marker", "show on page"])
def test_crossing_to_the_small_screen_moves_the_card_s_thread_to_the_panel(
    browser, serve, opened
):
    """The rail falling takes the card's room, not its thread: the marker becomes a pin,
    and the thread goes on in the floating panel, the reply being written in the card
    with it, keeping focus, words, caret and undo history. The rail returning leaves the
    user writing in the panel, whether the card was opened from its marker or by the
    panel's Show on page, and Show on page takes the reply back to a card the same way."""
    page = open_page(
        browser,
        serve(QUESTION_PAGE, events=[ACTION_ON_QUESTION, COMMENT_ON_QUESTION]),
    )
    resized(page, 1440, 900)
    marker = page.locator('.lf-margin-marker[data-lf-kinds~="comment"]')
    marker.click()
    card = page.locator(".lf-margin-preview")
    expect(card).to_be_visible()
    if opened == "show on page":
        card.get_by_role("button", name="Open in panel", exact=True).click()
        expect(card).to_be_hidden()
        page.locator(PANEL).get_by_role(
            "button", name="Show on page", exact=True
        ).click()
        expect(card).to_be_visible()
    reply = text_field(card, name="Reply", exact=True)
    reply.click()
    page.keyboard.type("Keep the reaper")
    page.keyboard.press("ArrowLeft")

    resized(page, 390, 760)
    margins_laid_out(page)
    row = marker.locator("xpath=ancestor::*[@data-lf-margin-for][1]")
    expect(row).to_have_attribute("data-lf-place", "pin")
    expect(marker).to_be_visible()
    expect(card).to_be_hidden()
    field = page.locator(".lf-fp-field leaf-text")
    expect(field).to_be_focused()
    expect(field).to_have_js_property("value", "Keep the reaper")
    assert field.evaluate("el => el.selectionStart") == len("Keep the reape")

    resized(page, 1440, 900)
    margins_laid_out(page)
    expect(field).to_be_focused()
    expect(card).to_be_hidden()
    page.locator(PANEL).get_by_role("button", name="Show on page", exact=True).click()
    expect(card).to_be_visible()
    expect(page.locator(".lf-fp-view")).to_have_count(0)
    typed = card.locator("leaf-text")
    expect(typed).to_be_focused()
    expect(typed).to_have_js_property("value", "Keep the reaper")
    assert typed.evaluate("el => el.selectionStart") == len("Keep the reape")
    # The history came along both ways: undo takes back what was typed in the card.
    page.keyboard.press("ControlOrMeta+z")
    assert typed.evaluate("el => el.value") != "Keep the reaper"


def test_a_caret_an_opening_left_in_the_reply_crosses_to_the_small_screen(
    browser, serve
):
    """A press on a marker leaves the caret in the card's empty reply, which begins no
    writing; the rail falling carries that caret to the floating panel's reply, so the
    next letter the user types goes into it rather than running a thread command."""
    page = open_page(
        browser,
        serve(QUESTION_PAGE, events=[ACTION_ON_QUESTION, COMMENT_ON_QUESTION]),
    )
    resized(page, 1440, 900)
    page.locator('.lf-margin-marker[data-lf-kinds~="comment"]').click()
    card = page.locator(".lf-margin-preview")
    expect(text_field(card, name="Reply", exact=True)).to_be_focused()

    resized(page, 390, 760)
    margins_laid_out(page)
    expect(card).to_be_hidden()
    field = page.locator(".lf-fp-field leaf-text")
    expect(field).to_be_focused()
    page.keyboard.type("r")
    expect(field).to_have_js_property("value", "r")


def test_widening_leaves_the_user_on_a_thread_in_the_panel(browser, serve):
    """A user reading a thread in the floating panel as the rail returns goes on there,
    and `p` takes them to its card."""
    page = open_page(
        browser,
        serve(QUESTION_PAGE, events=[ACTION_ON_QUESTION, COMMENT_ON_QUESTION]),
    )
    resized(page, 390, 760)
    margins_laid_out(page)
    page.locator('.lf-margin-marker[data-lf-kinds~="comment"]').click()
    # The click puts the caret in the reply (records/thread/focus.js, `openingPart`); Escape
    # stands the user on the thread.
    page.keyboard.press("Escape")
    expect(page.locator(".lf-fp-view")).to_be_focused()

    resized(page, 1440, 900)
    margins_laid_out(page)
    card = page.locator(".lf-margin-preview")
    expect(page.locator(".lf-fp-view")).to_be_focused()
    expect(card).to_be_hidden()
    page.keyboard.press("p")
    expect(card).to_be_visible()
    expect(card.locator(".lf-page-thread")).to_be_focused()


def test_reopening_a_resolved_thread_in_the_panel_gives_it_back_to_its_card(
    browser, serve
):
    """No card draws a resolved thread that holds no draft, so the floating panel shows
    it. Reopening it there lets the page draw it again: the user goes on standing on it
    in the panel, and Show on page takes them to its card."""
    page_dir_url = serve(QUESTION_PAGE, events=[COMMENT_ON_QUESTION])
    (comment,) = [
        event
        for event in event_log.read_events(serve.page_dir)
        if event["kind"] == "comment"
    ]
    append_event(
        serve.page_dir,
        {
            "kind": "resolve",
            "author": "agent",
            "agent": "Codex",
            "thread": comment["id"],
        },
    )
    page = open_page(browser, page_dir_url)
    resized(page, 1440, 900)
    margins_laid_out(page)
    show_resolved(page).and_(page.locator(f'[data-lf-key="{comment["id"]}"]')).click()
    in_panel = page.locator(f'{PANEL_THREAD}[data-lf-thread="{comment["id"]}"]')
    expect(in_panel).to_be_visible()
    card = page.locator(".lf-margin-preview")
    expect(card).to_be_hidden()
    # The click puts the caret in the reply (records/thread/focus.js, `openingPart`);
    # Escape stands the user on the thread.
    page.keyboard.press("Escape")
    expect(page.locator(".lf-fp-view")).to_be_focused()

    with sending(page, "the reopen"):
        page.keyboard.press("Shift+r")
    assert event_log.read_events(serve.page_dir)[-1]["kind"] == "reopen"
    margins_laid_out(page)
    expect(in_panel).to_be_focused()
    expect(card).to_be_hidden()
    page.locator(PANEL).get_by_role("button", name="Show on page", exact=True).click()
    expect(card).to_be_visible()
    expect(page.locator(PANEL_THREAD)).to_have_count(0)


LEAVING_PANEL_PAGE = leaf_page(
    "words high in a full column",
    '<h1>Moving the library</h1><div style="height: 200px"></div>'
    "<p id='words'>Six thousand items stay behind, because nobody has borrowed them "
    "in nine years and the county store has agreed to take them. "
    + "The rest move in March. " * 6
    + "</p>"
    + "<p>The lease on the building ends in April.</p>" * 60,
)


@pytest.mark.parametrize("engine", ["browser", "firefox_browser"])
def test_a_reopened_thread_s_card_stands_where_a_press_on_its_words_stands_it(
    engine, request, serve
):
    """With no room beside the words, the card of a thread reopened in the panel stands
    under them, as a press on them stands it, and rides with them: the room the panel's
    leaving view covers is no reason to stand it over them."""
    url = serve(
        LEAVING_PANEL_PAGE,
        events=[_comment_on("words", quote="nobody has borrowed them in nine years")],
    )
    (root,) = [
        event["id"]
        for event in event_log.read_events(serve.page_dir)
        if event["kind"] == "comment"
    ]
    append_agent_reply(serve.page_dir, root, "They fill 90 shelves. " * 6)
    page = open_page(request.getfixturevalue(engine), url)
    resized(page, 1100, 860)
    card = page.locator(".lf-margin-preview")

    def stands():
        expect(card).to_have_attribute("data-lf-thread-placement", re.compile(".+"))
        rendered(page)
        return card.bounding_box()

    page.locator('[data-lf-margin-for="words"] .lf-margin-marker').click()
    pressed = stands()
    page.keyboard.press("Escape")
    with sending(page, "the resolution"):
        page.keyboard.press("r")
    navigate(page, f"{page.url.split('?')[0]}?thread={root}")
    panel_settled(page, view="thread")
    with sending(page, "the reopening"):
        page.locator(PANEL).get_by_role("button", name="Reopen").first.click()
    page.locator(PANEL).get_by_role("button", name="Show on page", exact=True).click()
    expect(page.locator(PANEL_THREAD)).to_have_count(0)
    assert stands() == pytest.approx(pressed, abs=0.5)

    page.mouse.move(60, 500)
    page.mouse.wheel(0, 150)
    page.wait_for_function("scrollY === 150")
    scroll_settled(page)
    moved = stands()
    at = page.locator("#words").bounding_box()
    assert moved["y"] >= at["y"] + at["height"], (moved, at)


@pytest.mark.parametrize("engine", ["browser", "firefox_browser"])
def test_show_on_page_lands_a_passage_far_below_where_a_walk_lands_it(
    engine, request, serve
):
    """From the top of the page, `t` and the panel's Show on page bring words far below
    to the same height, with their card in the same place: neither leaves room for the
    panel's view, which goes as the user lands."""
    source = LEAVING_PANEL_PAGE.replace("height: 200px", "height: 1400px")
    page = open_page(
        request.getfixturevalue(engine),
        serve(
            source,
            events=[
                _comment_on("words", quote="nobody has borrowed them in nine years")
            ],
        ),
        init_script=ROW_STANDS,
    )
    page.emulate_media(reduced_motion="reduce")
    resized(page, 1100, 860)
    card = page.locator(".lf-margin-preview")

    def landed():
        expect(card).to_have_attribute("data-lf-thread-placement", re.compile(".+"))
        expect(card.locator(".lf-page-thread")).to_be_focused()
        rendered(page)
        return page.evaluate("scrollY"), card.bounding_box()["y"]

    page.keyboard.press("t")
    walked = landed()
    card.get_by_role("button", name="Open in panel").click()
    expect(page.locator(PANEL_THREAD)).to_be_visible()
    page.mouse.move(60, 300)
    page.mouse.wheel(0, -3000)
    page.wait_for_function("scrollY === 0")
    page.locator(PANEL).get_by_role("button", name="Show on page", exact=True).click()
    expect(page.locator(PANEL_THREAD)).to_have_count(0)
    assert landed() == pytest.approx(walked, abs=1)


def test_a_reflow_that_moves_a_marker_carries_its_open_card(browser, serve):
    """The card beside a cluster's words follows it when the page moves under it.

    The margin geometry owner places a row at its target before the paint of a
    reflow — a diagram finishing, an image arriving, a disclosure opening above
    the marker. The card is placed by the layout pass that the column's change of size
    runs, a frame behind. The reflow here is a section growing, which is what every one
    of those cases is to the margin.
    """
    width = 1440
    page = open_page(browser, serve(QUESTION_PAGE, events=[COMMENT_ON_QUESTION]))
    resized(page, width, 900)
    marker = page.locator('.lf-margin-marker[data-lf-kinds="comment"]')
    marker.evaluate(
        "node => node.scrollIntoView({block: 'center', behavior: 'instant'})"
    )
    marker.click()
    card = page.locator(".lf-margin-preview")
    expect(card).to_be_visible()
    placement = """words => {
      const marker = document.querySelector('.lf-margin-marker[data-lf-kinds="comment"]');
      const controls = marker.closest('[data-lf-margin-for]');
      const card = document.querySelector('.lf-margin-preview');
      const m = controls.getBoundingClientRect();
      const c = card.getBoundingClientRect();
      return {marker: m.top, clear: c.left >= words + 7.5, words,
              cardLeft: c.left, cardTop: c.top};
    }"""
    before = page.evaluate(placement, page.evaluate(WORDS_RIGHT))
    assert before["clear"], before

    page.evaluate(
        "() => { document.getElementById('sec-mounts').style.paddingBottom = '48px'; }"
    )
    page.wait_for_function(
        """was => document.querySelector('.lf-margin-marker[data-lf-kinds="comment"]')
                 .getBoundingClientRect().top > was + 40""",
        arg=before["marker"],
    )
    margins_laid_out(page)
    after = page.evaluate(placement, page.evaluate(WORDS_RIGHT))
    assert after["marker"] > before["marker"] + 40, (before, after)
    assert after["clear"], after
    assert after["cardTop"] - before["cardTop"] == pytest.approx(
        after["marker"] - before["marker"], abs=0.5
    ), (before, after)


@pytest.mark.parametrize("transform", ["translate(30px, 40px)", "scale(0.25)"])
def test_a_card_under_a_containing_block_stands_beside_its_cluster(
    browser, serve, transform
):
    """The card's rule is worked out in client coordinates, and Floating UI carries it
    into the card's positioning space. A transformed ancestor is a containing block for
    the fixed card, so a spot or a length written as a client one would be moved or
    scaled by the transform; carried across, the card stays where and as wide as the
    rule put it."""
    page = open_page(browser, serve(QUESTION_PAGE, events=[PARAGRAPH_ON_QUESTION]))
    resized(page, 1920, 900)
    marker = page.locator('.lf-margin-marker[data-lf-kinds="comment"]')
    marker.evaluate(
        "node => node.scrollIntoView({block: 'center', behavior: 'instant'})"
    )
    marker.click()
    card = page.locator(".lf-margin-preview")
    expect(card).to_have_attribute("data-lf-thread-placement", "right")
    offset = """() => {
      const card = document.querySelector('.lf-margin-preview').getBoundingClientRect();
      const controls = document.querySelector('.lf-margin-marker[data-lf-kinds="comment"]')
        .closest('[data-lf-margin-for]').getBoundingClientRect();
      return {left: card.left - controls.left, top: card.top - controls.top,
              width: card.width};
    }"""
    before = page.evaluate(offset)
    page.evaluate(
        """transform => {
          const card = document.querySelector('.lf-margin-preview');
          // A block the size of the window, as a transformed body would be.
          const block = document.createElement('div');
          block.style.cssText = 'position: fixed; inset: 0; pointer-events: none';
          block.style.transform = transform;
          card.before(block);
          block.append(card);
        }""",
        transform,
    )
    page.evaluate("() => dispatchEvent(new Event('resize'))")
    rendered(page)
    after = page.evaluate(offset)
    if transform == "scale(0.25)":
        # The card's lengths are its own, so its least width shrinks with the
        # transform while it stands where it did.
        minimum = page.evaluate(
            "() => parseFloat(getComputedStyle(document.documentElement)"
            ".getPropertyValue('--lf-thread-card-min'))"
        )
        before = {**before, "width": minimum * 0.25}
    assert after == pytest.approx(before, abs=0.5), (before, after)


QUOTED_ON_QUESTION = {
    **COMMENT_ON_QUESTION,
    "anchor": {"element": "sec-mounts", "quote": "one came down in January"},
}


def test_a_focused_thread_covers_the_pages_choice_hints(browser, serve):
    """An option's digit the focused discussion covers stays behind it.
    The test carries the card by its grip until it stands over the first option's
    digit, so the overlap doesn't hang on where placement first stands the card, which
    each change to the options' or the card's height moves."""
    page = open_page(browser, serve(named_source("thread-choice-hints")))
    resized(page, 1100, 900)
    page.locator("#heating-decision > .lf-group-controls > .lf-group-comment").focus()
    page.keyboard.press("Enter")
    card = page.locator(".lf-margin-preview .lf-page-thread")
    expect(card).to_be_focused()
    rendered(page)
    # The thread is on the question, so the option's digit shows while the user is in
    # it, in the option's own face. Carry the card by its top rim until its top stands
    # just above that digit; a press on the grip takes no focus, so the thread keeps it.
    digit = page.locator("#immersion .lf-key-badge")
    expect_key_faces(digit, "1")
    face = digit.bounding_box()
    grip = page.locator(".lf-margin-preview .lf-surface-grip").bounding_box()
    x, y = grip["x"] + grip["width"] / 2, grip["y"] + 2
    page.mouse.move(x, y)
    page.mouse.down()
    page.mouse.move(
        x + face["x"] - grip["x"] - 40,
        y + face["y"] - grip["y"] - 20,
        steps=8,
    )
    page.mouse.up()
    expect(card).to_be_focused()
    expect_key_faces(digit, "1")
    rendered(page)
    paint = digit.evaluate(
        """digit => {
          const card = document.querySelector('.lf-margin-preview');
          const box = digit.getBoundingClientRect();
          const frame = card.getBoundingClientRect();
          const left = Math.max(box.left, frame.left);
          const right = Math.min(box.right, frame.right);
          const top = Math.max(box.top, frame.top);
          const bottom = Math.min(box.bottom, frame.bottom);
          if (right - left < 2 || bottom - top < 2) return {overlaps: false};
          // The digit takes no pointer. Include it in the browser's hit test to
          // read its paint order against the thread without moving it.
          digit.style.pointerEvents = 'auto';
          const hit = document.elementFromPoint((left + right) / 2, (top + bottom) / 2);
          digit.style.removeProperty('pointer-events');
          return {overlaps: true, covered: card.contains(hit)};
        }"""
    )
    assert paint == {"overlaps": True, "covered": True}, paint
    # Reading the thread keeps the reply's own hint and keyboard route usable.
    expect(card.locator(".lf-compose-placeholder > .lf-key-badge")).to_have_text("c")
    page.keyboard.press("c")
    expect(card.locator("leaf-text")).to_be_focused()


def test_a_scroll_that_carries_the_card_only_updates_the_rail_tab_stop(browser, serve):
    """The card, trace, marks and binding badges ride with their cluster without
    writes. The rail may move its one Tab stop to the highest visible entry, but
    scrolling must not rewrite the paint that already stands in the page's plane."""
    page = open_page(
        browser,
        serve(QUESTION_PAGE, events=[COMMENT_ON_QUESTION, QUOTED_ON_QUESTION]),
    )
    resized(page, 1440, 600)
    marker = page.locator('[data-lf-margin-for="bracket"] .lf-margin-marker')
    marker.evaluate(
        "node => node.scrollIntoView({block: 'center', behavior: 'instant'})"
    )
    marker.click()
    card = page.locator(".lf-margin-preview")
    expect(card).to_have_attribute("data-lf-plane", "page")
    offset = """() =>
      document.querySelector('.lf-margin-preview').getBoundingClientRect().top -
      document.querySelector('[data-lf-margin-for="bracket"]').getBoundingClientRect().top"""
    before = page.evaluate(offset)
    writes = scroll_writes(page, (-20, -20, 20, 20, 20))
    assert all(
        change["type"] == "attributes"
        and change["attribute"] == "tabindex"
        and all(".lf-margin-marker." in target for target in change["target"])
        for change in writes
    ), writes
    assert page.evaluate(offset) == pytest.approx(before, abs=0.5)


def test_news_while_a_card_s_row_is_scrolled_away_leaves_the_card_open(browser, serve):
    """A row its log has scrolled out of view is withheld from the margin, not gone
    from it, so news that repaints the margin meanwhile leaves its card open, and the
    card comes back with the row. The repaint read the withheld row as a thread gone
    from the margin and closed the card, so whether a card survived a scroll turned on
    whether anything arrived while its row was away."""
    rows = "".join(
        f'<p id="row-{n}">The export wrote tenant {n} to its archive.</p>'
        for n in range(30)
    )
    url = serve(
        leaf_page(
            "Scrolled away",
            "<p>The export copies each tenant into its own archive.</p>" * 3
            + f'<div id="log" data-bound="start" style="--lf-bound: 10rem">{rows}</div>',
        ),
        events=[
            {
                "kind": "comment",
                "author": "user",
                "revision": 1,
                "text": "Why did tenant 2 retry?",
                "anchor": {"element": "row-2"},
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
    page.locator('[data-lf-margin-for="row-2"] .lf-margin-marker').click()
    card = page.locator(".lf-margin-preview")
    expect(card).to_be_visible()
    rendered(page)
    log = page.locator("#log").bounding_box()
    page.mouse.move(log["x"] + 40, log["y"] + log["height"] / 2)
    page.mouse.wheel(0, 400)
    scroll_settled(page, "#log")
    rendered(page)
    assert page.evaluate(
        """() => {
          const log = document.getElementById('log').getBoundingClientRect();
          const row = document.querySelector('[data-lf-margin-for="row-2"]').getBoundingClientRect();
          return row.bottom <= log.top;
        }"""
    )
    append_agent_reply(serve.page_dir, root, "Its first copy missed rows taken late.")
    told(page)
    rendered(page)
    page.mouse.wheel(0, -400)
    scroll_settled(page, "#log")
    rendered(page)
    expect(card).to_be_visible()
    expect(card).to_contain_text("missed rows taken late")


@pytest.mark.parametrize("engine", ["browser", "firefox_browser"])
def test_tab_reaching_a_card_the_page_carried_away_brings_it_back(
    request, serve, engine
):
    """From the document's end, Shift+Tab comes back through the floating panel to the
    last stop of a card the user scrolled away from, since the card follows the margin's
    rail in the chrome. Firefox can't reveal a control in a box fixed over the page, so
    the card comes back with the control. Left away, the next key would let go of a
    control the user can't see and land where Shift+Tab reaches the same one again. (Tab
    from the page's end reaches the card's margin entry first, which the browser
    reveals, and the card comes back with it.)"""
    url = serve(
        LONG_PAGE,
        events=[
            {
                "kind": "comment",
                "author": "user",
                "revision": 1,
                "text": "Does this paragraph need a source?",
                "anchor": {"element": "p2"},
            }
        ],
    )
    page = open_page(request.getfixturevalue(engine), url)
    resized(page, 1440, 900)
    page.locator('.lf-margin-marker[data-lf-kinds="comment"]').click()
    card = page.locator(".lf-margin-preview")
    expect(card.locator("leaf-text")).to_be_focused()
    page.keyboard.press("Escape")
    expect(card.locator(".lf-page-thread")).to_be_focused()
    page.mouse.move(700, 450)
    for _ in range(4):
        page.mouse.wheel(0, 800)
    page.wait_for_function("() => scrollY > 2000")
    scroll_settled(page)
    rendered(page)
    expect(card).not_to_be_in_viewport()

    def control_in_card():
        return page.evaluate(
            """() => {
              let at = document.activeElement;
              while (at?.shadowRoot?.activeElement) at = at.shadowRoot.activeElement;
              return at?.closest('.lf-margin-preview') ? at.outerHTML : null;
            }"""
        )

    for _ in range(6):
        page.keyboard.press("Shift+Tab")
        if control_in_card():
            break
    expect(card).to_be_in_viewport()
    scroll_settled(page)
    rendered(page)
    reached = control_in_card()
    assert reached
    page.keyboard.press("Shift+Tab")
    rendered(page)
    assert control_in_card() not in (None, reached)


@pytest.mark.parametrize("target", ["sec-mounts", "bracket"])
def test_a_card_beside_an_element_scrolled_past_its_top_waits_at_the_windows_top(
    browser, serve, target
):
    """Beside an element, a card stays level with some line of it. A scroll that takes
    the element's top past the window's, with the rest still showing, leaves the card
    held at the window's top, in the window's plane, so the scroll writes nothing.
    Stood level with the element's clipped top instead, the card sat at the window's
    top in the page's plane: the browser carried it with each scroll
    frame and the next placement pulled it back, and Shift+a up to a question with a
    thread shook its card. Once the element's foot passes the window's top, the card
    leaves with it. On a question's options, the binding badge held at the window's top
    stands in the window's plane too, for the same reason."""
    comment = {**COMMENT_ON_QUESTION, "anchor": {"element": target}}
    # Give the last question room to pass above the viewport before scroll reaches the
    # document's end; the fixture otherwise stops with #bracket still visible.
    source = QUESTION_PAGE.replace(
        "</main>", '<div style="height: 800px" aria-hidden="true"></div></main>'
    )
    page = open_page(browser, serve(source, events=[comment]))
    resized(page, 1440, 600)
    marker = page.locator(f'[data-lf-margin-for="{target}"] .lf-margin-marker')
    marker.evaluate(
        "node => node.scrollIntoView({block: 'center', behavior: 'instant'})"
    )
    marker.click()
    card = page.locator(".lf-margin-preview")
    expect(card).to_have_attribute("data-lf-thread-placement", "right")
    reading = """id => {
      const target = document.getElementById(id).getBoundingClientRect();
      return {
        card: document.querySelector('.lf-margin-preview').getBoundingClientRect().top,
        top: target.top, bottom: target.bottom,
      };
    }"""

    def read():
        """Where the card and its target stand, and the top of the window's room."""
        return {
            **page.evaluate(reading, target),
            "window": margin_card.room_beside(card)["top"],
        }

    def scroll_by(by):
        page.mouse.wheel(0, by)
        scroll_settled(page)
        rendered(page)
        return read()

    at = read()
    assert at["bottom"] - at["top"] > 60, at
    at = scroll_by(at["top"] - at["window"] + 20)
    expect(card).to_have_attribute("data-lf-plane", "window")
    assert at["card"] == pytest.approx(at["window"], abs=0.5), at
    writes = scroll_writes(page, (5, 5, -5, 5))
    assert writes == [], writes
    at = read()
    assert at["card"] == pytest.approx(at["window"], abs=0.5), at
    at = scroll_by(at["bottom"] - at["window"] + 20)
    assert at["bottom"] < at["window"], at
    expect(card).to_have_attribute("data-lf-plane", "page")
    assert at["card"] == pytest.approx(at["bottom"], abs=0.5), at


PANE_FILLER = "".join(
    f"<p>Filler paragraph {i} about the release.</p>" for i in range(12)
)


PANE_PAGE = leaf_page(
    "Release pane",
    f"""<div><h1>Release</h1>
<lf-pane id="evidence" label="Evidence"><div id="pane-body">
{PANE_FILLER}
<section id="pane-sec"><h2>Rollout</h2><p>One.</p><p>Two.</p><p>Three.</p><p>Four.</p>
</section>
{PANE_FILLER}
</div></lf-pane>
{PANE_FILLER}</div>""",
    head="<style>#pane-body { height: 420px; overflow: auto; }</style>",
    layout=None,
)
# The same pane inside a box that contains its paint and stops short of the pane's foot,
# so the box's foot cuts the pane off there without the box scrolling anything. Twice
# the filler follows the box, so the page still scrolls on once it shows the box at the
# viewport's top.
PAINT_CLIPPED_PANE_PAGE = leaf_page(
    "Release pane",
    f"""<div><h1>Release</h1>
<div id="paint-clip">
<lf-pane id="evidence" label="Evidence"><div id="pane-body">
{PANE_FILLER}
<section id="pane-sec"><h2>Rollout</h2><p>One.</p><p>Two.</p><p>Three.</p><p>Four.</p>
</section>
{PANE_FILLER}
</div></lf-pane>
</div>
{PANE_FILLER}{PANE_FILLER}</div>""",
    head="""<style>#pane-body { height: 420px; overflow: auto; }
#paint-clip { contain: paint; height: 400px; }</style>""",
    layout=None,
)


@pytest.mark.parametrize(
    "source,foot", [(PANE_PAGE, "pane-body"), (PAINT_CLIPPED_PANE_PAGE, "paint-clip")]
)
def test_a_card_a_panes_edge_holds_stays_put_as_the_pane_scrolls(
    browser, serve, source, foot
):
    """A card under an element in a scrolling pane, held in by the pane's foot, stands
    in the pane's plane: it is anchored to the pane, which the pane's own scroll does not
    move, so that scroll writes nothing to the card. Read as the page's plane, the card
    was anchored to the element, carried up with each scroll frame, and placed back. A
    scroll of the page carries the pane and the card together, and keeps the card's
    side, which the pane's size holds rather than where the page shows it. Where a box
    that contains its paint cuts the pane off above the pane's foot, the box's foot
    holds the card in, so the card stands in that box's plane."""
    comment = {**COMMENT_ON_QUESTION, "anchor": {"element": "pane-sec"}}
    page = open_page(browser, serve(source, events=[comment]))
    resized(page, 1440, 900)
    page.evaluate("() => document.getElementById('pane-sec').scrollIntoView()")
    page.locator('[data-lf-margin-for="pane-sec"] .lf-margin-marker').click()
    card = page.locator(".lf-margin-preview")
    expect(card).to_have_attribute("data-lf-thread-placement", "below")
    reading = """foot => ({
      card: document.querySelector('.lf-margin-preview').getBoundingClientRect().top,
      bottom: document.getElementById('pane-sec').getBoundingClientRect().bottom,
      foot: document.getElementById(foot).getBoundingClientRect().bottom,
    })"""
    at = page.evaluate(reading, foot)
    page.evaluate(
        "by => document.getElementById('pane-body').scrollBy(0, by)",
        at["bottom"] - at["foot"] + 60,
    )
    rendered(page)
    expect(card).to_have_attribute("data-lf-plane", "region")
    before = page.evaluate(reading, foot)
    writes = scroll_writes(
        page, (5, 5, -5, 5), scroller="document.getElementById('pane-body')"
    )
    assert not [
        w for w in writes if any("lf-margin-preview" in step for step in w["target"])
    ], writes
    assert page.evaluate(reading, foot)["card"] == pytest.approx(
        before["card"], abs=0.5
    )
    before = page.evaluate(reading, foot)
    writes = scroll_writes(page, (5, 5, -5, 5))
    assert not [
        w for w in writes if any("lf-margin-preview" in step for step in w["target"])
    ], writes
    expect(card).to_have_attribute("data-lf-thread-placement", "below")
    after = page.evaluate(reading, foot)
    assert after["card"] - after["foot"] == pytest.approx(
        before["card"] - before["foot"], abs=0.5
    )


NESTED_PANE_PAGE = leaf_page(
    "Nested panes",
    f"""<div><h1>Release</h1>
<lf-pane id="evidence" label="Evidence"><div id="pane-body">
{PANE_FILLER}
<div id="inner" data-bound="start" style="height: 700px">
{PANE_FILLER}
<section id="pane-sec"><h2>Rollout</h2><p>One.</p><p>Two.</p><p>Three.</p><p>Four.</p>
</section>
{PANE_FILLER}{PANE_FILLER}
</div>
{PANE_FILLER}
</div></lf-pane></div>""",
    head="<style>#pane-body { height: 300px; overflow: auto; }</style>",
    layout=None,
)


def test_a_card_an_outer_panes_edge_holds_stands_in_that_panes_plane(browser, serve):
    """Inside a bounded block that itself scrolls inside a pane, the edge holding the
    card in can be the outer pane's, which clips the inner block. The card is anchored
    to the box whose edge holds it, so the outer pane's scroll writes nothing to it."""
    comment = {**COMMENT_ON_QUESTION, "anchor": {"element": "pane-sec"}}
    page = open_page(browser, serve(NESTED_PANE_PAGE, events=[comment]))
    resized(page, 1440, 900)
    page.evaluate(
        """() => {
          const pane = document.getElementById('pane-body');
          const inner = document.getElementById('inner');
          const box = (node) => node.getBoundingClientRect();
          pane.scrollTop += box(inner).top - box(pane).top - 10;
          const sec = document.getElementById('pane-sec');
          inner.scrollTop += box(sec).top - box(inner).top - 20;
        }"""
    )
    rendered(page)
    page.locator('[data-lf-margin-for="pane-sec"] .lf-margin-marker').click()
    card = page.locator(".lf-margin-preview")
    expect(card).to_have_attribute("data-lf-thread-placement", "below")
    reading = """() => ({
      card: document.querySelector('.lf-margin-preview').getBoundingClientRect().top,
      bottom: document.getElementById('pane-sec').getBoundingClientRect().bottom,
      foot: document.getElementById('pane-body').getBoundingClientRect().bottom,
    })"""
    at = page.evaluate(reading)
    page.evaluate(
        "by => document.getElementById('inner').scrollBy(0, by)",
        at["bottom"] - at["foot"] + 60,
    )
    rendered(page)
    expect(card).to_have_attribute("data-lf-plane", "region")
    before = page.evaluate(reading)
    writes = scroll_writes(
        page, (5, 5, -5, 5), scroller="document.getElementById('pane-body')"
    )
    assert not [
        w for w in writes if any("lf-margin-preview" in step for step in w["target"])
    ], writes
    assert page.evaluate(reading)["card"] == pytest.approx(before["card"], abs=0.5)


def test_the_marks_on_a_target_in_panes_ride_each_panes_scroll(browser, serve):
    """The card's thread marks an element inside nested scrolling panes while the user
    is located in it, and the trace while they stand on its marker. The element draws
    each as its own outline (surfaces.css), so a scroll of either pane carries it, and
    writes nothing to the element: drawn in the document's plane from the element's box
    as the panes cut it, the marks were rewritten on every scroll step, a frame behind
    the words."""
    comment = {**COMMENT_ON_QUESTION, "anchor": {"element": "pane-sec"}}
    page = open_page(browser, serve(NESTED_PANE_PAGE, events=[comment]))
    resized(page, 1440, 900)
    page.evaluate(
        """() => {
          const pane = document.getElementById('pane-body');
          const inner = document.getElementById('inner');
          const box = (node) => node.getBoundingClientRect();
          pane.scrollTop += box(inner).top - box(pane).top - 10;
          const sec = document.getElementById('pane-sec');
          inner.scrollTop += box(sec).top - box(inner).top - 20;
        }"""
    )
    rendered(page)
    marker = page.locator('[data-lf-margin-for="pane-sec"] .lf-margin-marker')
    marker.click()
    target = page.locator("#pane-sec")
    for mark, stand in (
        (("data-lf-mark", re.compile(r"\bhere\b")), lambda: None),
        (("data-lf-mark", re.compile(r"\bhover\b")), marker.focus),
    ):
        stand()
        expect(target).to_have_attribute(*mark)
        for scroller in ("inner", "pane-body"):
            writes = scroll_writes(
                page,
                (5, 5, -5, 5),
                scroller=f"document.getElementById('{scroller}')",
            )
            marked = [
                w for w in writes if any("#pane-sec" in step for step in w["target"])
            ]
            assert marked == [], (mark, scroller, marked)
            expect(target).to_have_attribute(*mark)


@pytest.mark.parametrize("cell", ["words", "paragraphs", "spans"])
def test_a_comment_in_a_table_cell_leaves_the_rest_of_its_row_in_view(
    browser, serve, cell
):
    """The user selects words in the last column of a table with no room beside it, in
    the first of two paragraphs there, or low in a cell that spans the rows, and sends a
    comment. The box they type in and its card stand under or over the row and the cell,
    not beside the cell, where they would cover the row's name, nor over their words."""
    says = "It asks first and removes nothing without a yes, for guests as for dishes."
    paragraphs = f"<p>{says}</p><p>{says}</p>"
    names = ("remove", "export", "refuse")
    last = {
        name: f"<td>{says if cell == 'words' else paragraphs}</td>" for name in names
    }
    if cell == "spans":
        last = {"remove": f'<td rowspan="3">{paragraphs}</td>'}
    rows = "".join(
        f'<tr id="row-{name}"><th scope="row" style="min-width: 16rem">'
        f"{name.title()}</th><td>done</td>{last.get(name, '')}</tr>"
        for name in names
    )
    source = leaf_page(
        "Table",
        f'<h1>Three jobs</h1><table id="jobs" data-width="wide">{rows}</table>',
    )
    page = open_page(browser, serve(source))
    resized(page, 1280, 800)
    row = page.locator("#row-remove" if cell == "spans" else "#row-refuse")
    held = row.locator("td").last
    words = {
        "words": held,
        "paragraphs": held.locator("p").first,
        "spans": held.locator("p").last,
    }[cell].bounding_box()
    boxes = [row.bounding_box(), held.bounding_box()]
    top = min(box["y"] for box in boxes)
    foot = max(box["y"] + box["height"] for box in boxes)
    y = words["y"] + 10
    select(page, (words["x"] + 200, y), (words["x"] + 320, y))

    def clear_of_the_row(surface):
        expect(surface).to_be_visible()
        rendered(page)
        box = surface.bounding_box()
        assert box["y"] >= foot or box["y"] + box["height"] <= top, (box, top, foot)

    clear_of_the_row(page.locator(".lf-anchored-comment-box"))
    page.keyboard.press("c")
    page.keyboard.type("Does it ask twice?")
    page.keyboard.press("Enter")
    clear_of_the_row(page.locator(".lf-margin-preview"))


def test_a_scroll_that_carries_the_anchored_comment_box_writes_nothing(browser, serve):
    """The comment box a selection raises rides a scroll with its passage in the same
    plane, writing nothing, as the card does."""
    page = open_page(browser, serve(QUESTION_PAGE, events=[QUOTED_ON_QUESTION]))
    resized(page, 1440, 600)
    words = page.locator("#heater-p")
    words.evaluate(
        "node => node.scrollIntoView({block: 'center', behavior: 'instant'})"
    )
    box = words.bounding_box()
    y = box["y"] + 10
    select(page, (box["x"] + 2, y), (box["x"] + 120, y))
    bar = page.locator(".lf-anchored-comment-box")
    expect(bar).to_be_visible()
    expect(bar).to_have_attribute("data-lf-plane", "page")
    offset = """() => document.querySelector('.lf-anchored-comment-box').getBoundingClientRect().top -
      document.querySelector('#heater-p').getBoundingClientRect().top"""
    before = page.evaluate(offset)
    writes = scroll_writes(page, (-20, -20, 20, 20, 20))
    assert writes == [], writes
    assert page.evaluate(offset) == pytest.approx(before, abs=0.5)


def test_a_thread_card_on_a_bounded_block_or_its_first_row_stays_uncut(browser, serve):
    """A comment anchored to a bounded block itself (such as lf-text-document's preview
    tab or a data-bound div) is scrolled by the block's parent, never by the block
    itself, and a comment on a bounded block's first visible row is never cut before
    that row crosses the block's edge."""
    rows = "".join(
        f'<p id="row-{n}" style="margin-top:0">Export row {n}: archive copied.</p>'
        for n in range(25)
    )
    long_doc = "\n\n".join(
        f"Paragraph {n}: detailed markdown preview text to overflow the bound."
        for n in range(18)
    )
    long_reply = (
        "Detailed reply so the card is tall enough to span above the block. " * 18
    )
    page = open_page(
        browser,
        serve(
            leaf_page(
                "Bounded block card clipping",
                "<p>Lead paragraph one.</p>"
                * 4
                + f'<div id="log" data-bound="start" style="--lf-bound: 10rem; padding: 0">'
                f"{rows}</div>"
                + f'<lf-text-document id="doc" label="notes.md" preview="markdown">'
                f"<pre>### Heading\n\n{long_doc}</pre></lf-text-document>",
            ),
            events=[
                {
                    "kind": "comment",
                    "author": "user",
                    "revision": 1,
                    "id": "c-log",
                    "text": "Comment on log itself",
                    "anchor": {"element": "log"},
                },
                {
                    "kind": "reply",
                    "author": "agent",
                    "agent": "Test",
                    "revision": 1,
                    "parent": "c-log",
                    "text": long_reply,
                },
                {
                    "kind": "comment",
                    "author": "user",
                    "revision": 1,
                    "id": "c-row0",
                    "text": "Comment on first row",
                    "anchor": {"element": "row-0"},
                },
                {
                    "kind": "reply",
                    "author": "agent",
                    "agent": "Test",
                    "revision": 1,
                    "parent": "c-row0",
                    "text": long_reply,
                },
                {
                    "kind": "comment",
                    "author": "user",
                    "revision": 1,
                    "id": "c-doc",
                    "text": "Comment on preview tab itself",
                    "anchor": {"element": "doc--preview"},
                },
                {
                    "kind": "reply",
                    "author": "agent",
                    "agent": "Test",
                    "revision": 1,
                    "parent": "c-doc",
                    "text": long_reply,
                },
            ],
        ),
    )
    card = page.locator(".lf-margin-preview")
    close = card.locator(".lf-margin-preview-close")
    cut_top = "el => parseFloat(el.style.getPropertyValue('--lf-cut-top') || '0')"

    # Whole-block targets stand in the root lane rather than a per-block clip lane.
    for target_id in ("log", "doc--preview"):
        in_lane = page.evaluate(
            '(id) => Boolean(document.querySelector(`[data-lf-margin-for="${id}"]`)'
            "?.closest('.lf-margin-lane'))",
            target_id,
        )
        assert not in_lane, target_id

    for width in (800, 1440):
        resized(page, width, 900)
        for target_id in ("log", "row-0", "doc--preview"):
            page.evaluate(
                "(id) => { const r = document.getElementById(id).getBoundingClientRect();"
                " window.scrollBy(0, r.top - 520); }",
                target_id,
            )
            margins_laid_out(page)
            page.locator(
                f'[data-lf-margin-for="{target_id}"] .lf-margin-marker'
            ).click()
            expect(card).to_be_visible()
            rendered(page)
            assert card.evaluate(cut_top) <= 0, (width, target_id, card.bounding_box())
            # Close button is unobstructed and clickable (not clipped behind the block).
            close.click()
            expect(card).to_be_hidden()

    # Scrolling #log leaves a card anchored to #log itself uncut, while cutting #row-0's
    # card once #row-0 scrolls past #log's top.
    page.evaluate(
        "() => { const r = document.getElementById('log').getBoundingClientRect();"
        " window.scrollBy(0, r.top - 520); }"
    )
    margins_laid_out(page)
    page.locator('[data-lf-margin-for="log"] .lf-margin-marker').click()
    expect(card).to_be_visible()
    rendered(page)
    page.evaluate("() => { document.getElementById('log').scrollTop = 120; }")
    scroll_settled(page, "#log")
    rendered(page)
    assert card.evaluate(cut_top) <= 0, card.bounding_box()
    close.click()
    expect(card).to_be_hidden()

    page.evaluate("() => { document.getElementById('log').scrollTop = 0; }")
    scroll_settled(page, "#log")
    rendered(page)
    page.locator('[data-lf-margin-for="row-0"] .lf-margin-marker').click()
    expect(card).to_be_visible()
    rendered(page)
    assert card.evaluate(cut_top) <= 0
    page.evaluate("() => { document.getElementById('log').scrollTop = 60; }")
    scroll_settled(page, "#log")
    rendered(page)
    page.wait_for_function(
        "() => parseFloat(document.querySelector('.lf-margin-preview')"
        ".style.getPropertyValue('--lf-cut-top') || '0') > 5"
    )
    cut_edge = card.evaluate(
        "el => el.getBoundingClientRect().top"
        " + parseFloat(el.style.getPropertyValue('--lf-cut-top'))"
    )
    assert cut_edge == pytest.approx(page.locator("#log").bounding_box()["y"], abs=0.5)


@pytest.mark.watch_shifts
def test_a_quoted_thread_card_stays_put_when_its_draft_opens_for_editing(
    browser, serve
):
    """Opening an lf-draft hides its rendered prose while leaving the host drawn.

    A margin card anchored to a quote inside that draft must stay beside the draft at
    the same spot and width when the draft opens and when it closes again."""
    page = open_page(
        browser,
        serve(
            leaf_page(
                "Draft beside card",
                """
<h1 id="title">Draft beside card</h1>
<lf-draft id="prose"><pre>Opening paragraph that sets the scene for the essay below.

The regression came from cache drag across six months of shared incremental builds.</pre></lf-draft>
""",
            ),
            events=[
                {
                    "kind": "comment",
                    "author": "user",
                    "revision": 1,
                    "id": "c-drag",
                    "text": "Name the slowdown plainly.",
                    "anchor": {"element": "prose", "quote": "cache drag"},
                }
            ],
        ),
    )
    resized(page, 1440, 900)
    card = page.locator(".lf-margin-preview")
    page.locator('[data-lf-margin-for="prose"] .lf-margin-marker').click()
    expect(card).to_be_visible()
    expect(card).to_have_attribute("data-lf-thread-placement", "right")
    rendered(page)

    draft_box = page.locator("#prose").bounding_box()
    before = card.bounding_box()
    assert before["x"] > draft_box["x"] + draft_box["width"]

    press_draft_control(page, "edit", "prose")
    expect(page.locator("#prose leaf-text")).to_be_visible()
    rendered(page)
    while_open = card.bounding_box()
    assert while_open["x"] == pytest.approx(before["x"], abs=1)
    assert while_open["y"] == pytest.approx(before["y"], abs=1)
    assert while_open["width"] == pytest.approx(before["width"], abs=1)

    page.keyboard.press("Escape")
    expect(page.locator("#prose .lf-draft-body")).to_be_visible()
    rendered(page)
    after_close = card.bounding_box()
    assert after_close["x"] == pytest.approx(before["x"], abs=1)
    assert after_close["y"] == pytest.approx(before["y"], abs=1)
    assert after_close["width"] == pytest.approx(before["width"], abs=1)


def test_a_card_on_a_playground_top_bar_control_uses_the_window_height(browser, serve):
    """A playground's sticky top bar, its form, is a widget's own scrolling box
    inside the page's flow, not a workspace pane. A long thread anchored on one of its
    controls grows past the bar's height into the window without scrolling or
    clipping, and clips at the bar's top edge only once the bar scrolls the control
    past it."""
    extra_lenses = "".join(
        f'<fieldset id="extra-{n}"><legend>Axis {n}</legend>'
        f'<label><input type="radio" name="axis-{n}" value="a" checked> Alpha</label>'
        f'<label><input type="radio" name="axis-{n}" value="b"> Beta</label>'
        "</fieldset>"
        for n in range(12)
    )
    source = leaf_page(
        "Toolbar card height",
        '<div style="height: 280px"></div>'
        '<lf-group id="bar-q" label="Pick a bar layout">'
        '<lf-playground id="bar-pg" data-width="available" controls="top">'
        "<form>"
        '<fieldset id="bar-scenario"><legend>Scenario</legend>'
        '<label><input type="radio" name="scen" value="ab" checked> In-place A/B</label>'
        '<label><input type="radio" name="scen" value="multi"> Small multiples</label>'
        "</fieldset>"
        f"{extra_lenses}"
        "<fieldset><legend>Look</legend>"
        '<label><input type="radio" name="look" value="caps" checked> Capsules</label>'
        '<label><input type="radio" name="look" value="tracks"> Tracks</label>'
        "</fieldset><button>Use these settings</button></form>"
        '<div style="height: 600px"><p>Stage preview.</p></div>'
        '<lf-playground-output>Use <output for="look"></output>.</lf-playground-output>'
        "</lf-playground></lf-group>",
        head="<style>#bar-pg > form { max-block-size: 160px; }</style>",
    )
    events = [
        {
            "kind": "comment",
            "author": "user",
            "revision": 1,
            "id": "c-toolbar",
            "text": "Why does this toolbar control open such a short thread card?",
            "anchor": {"element": "bar-scenario"},
        },
        {
            "kind": "reply",
            "author": "agent",
            "agent": "Claude",
            "parent": "c-toolbar",
            "revision": 1,
            "text": " ".join(
                [
                    "A widget scrolling box inside the page's flow takes the window's"
                    " height rather than capping the card at the toolbar's box."
                ]
                * 8
            ),
        },
    ]
    page = open_page(browser, serve(source, events=events))
    resized(page, 964, 900)
    page.locator('[data-lf-margin-for="bar-scenario"] .lf-margin-marker').click()
    card = page.locator(".lf-margin-preview")
    expect(card).to_be_visible()
    rendered(page)

    bar_box = page.locator("#bar-pg > form").bounding_box()
    card_box = card.bounding_box()
    scrolls = card.locator(".lf-thread-transcript").evaluate(
        "el => el.scrollHeight > el.clientHeight + 1"
    )
    cut_top = "el => parseFloat(el.style.getPropertyValue('--lf-cut-top') || '0')"
    assert card_box["height"] > bar_box["height"] + 80, (card_box, bar_box)
    assert not scrolls, card_box
    assert card.evaluate(cut_top) <= 0, card_box

    # Scrolling the bar itself so the control crosses its top edge cuts the card
    # cleanly at that edge, as a bounded block does.
    page.evaluate(
        """() => {
          const bar = document.querySelector('#bar-pg > form');
          bar.scrollTop = 120;
        }"""
    )
    scroll_settled(page, "#bar-pg > form")
    rendered(page)
    page.wait_for_function(
        "() => parseFloat(document.querySelector('.lf-margin-preview')"
        ".style.getPropertyValue('--lf-cut-top') || '0') > 5"
    )
    cut_edge = card.evaluate(
        "el => el.getBoundingClientRect().top"
        " + parseFloat(el.style.getPropertyValue('--lf-cut-top'))"
    )
    assert cut_edge == pytest.approx(bar_box["y"], abs=1)


def test_a_card_in_a_workspace_side_tab_stays_clear_of_the_tab_strip(browser, serve):
    """In a full-height workspace, a side-list tab panel fills `--lf-full-height: 1` as
    a place of its own, so a wide card opened inside it keeps clear of the tab strip
    beside it rather than unwrapping into the outer `<lf-tabs>` container."""
    source = leaf_page(
        "Side-tab workspace",
        "<header><h1>Alerts</h1></header>"
        '<lf-tabs id="queue" list="side">'
        '<lf-tab id="item-a" label="Canary check">'
        '<div style="height: 220px"></div>'
        '<div style="display: grid; grid-template-columns: repeat(3, 1fr); gap: 8px">'
        '<p id="col-a">Three consecutive probes.</p>'
        '<p id="col-b">Mute for five minutes after each deploy.</p>'
        '<p id="col-c">Keep paging on one failed probe.</p>'
        "</div>"
        "</lf-tab>"
        '<lf-tab id="item-b" label="Checkout latency"><p>Second item.</p></lf-tab>'
        "</lf-tabs>",
        layout="workspace",
    )
    events = [
        {
            "kind": "comment",
            "author": "agent",
            "agent": "Agent",
            "revision": 1,
            "text": " ".join(
                [
                    "Should the old cluster stay warm for a whole week, or would three"
                    " days do? A week covers the slowest batch jobs, which run on Sundays."
                ]
                * 6
            ),
            "anchor": {"element": "col-b"},
        }
    ]
    page = open_page(browser, serve(source, events=events))
    resized(page, 1000, 700)
    page.locator('[data-lf-margin-for="col-b"] .lf-margin-marker').click()
    card = page.locator(".lf-margin-preview")
    expect(card).to_be_visible()
    rendered(page)

    strip_box = page.locator("#queue .lf-tabstrip").bounding_box()
    tab_box = page.locator("#item-a").bounding_box()
    card_box = card.bounding_box()
    assert card_box["x"] >= strip_box["x"] + strip_box["width"], (card_box, strip_box)
    assert card_box["x"] >= tab_box["x"] - 1, (card_box, tab_box)


def test_a_comment_or_card_in_a_panes_header_or_footer_stays_in_its_pane(
    browser, serve
):
    """An anchored comment box or thread card opened on a target inside a bounded pane's header or
    footer stays inside that pane rather than spilling over an adjacent pane, holds its
    spot when the pane's body scrolls, and is not cut at the pane's body edge."""
    source = leaf_page(
        "Pane chrome placement",
        "<header><h1>Patch review</h1></header>"
        '<div id="ws-grid">'
        '<lf-pane id="code-pane" label="Code">'
        '<div id="code-body"><pre>return object_id</pre></div>'
        "</lf-pane>"
        '<lf-pane id="review-pane" label="Review">'
        '<header><lf-group id="rev-head" label="Summary">'
        '<h2 id="rev-head-title">Checks</h2><p>22s budget.</p>'
        "</lf-group></header>"
        f'<div id="rev-body">{PANE_FILLER}{PANE_FILLER}</div>'
        '<footer><lf-group id="rev-foot" label="Decision">'
        '<h3 id="rev-foot-title">Review decision</h3><p>Recommend ship.</p>'
        "</lf-group></footer>"
        "</lf-pane>"
        "</div>",
        head="<style>#ws-grid { display: grid; grid-template-columns: minmax(0, 1fr) 21.25rem; }</style>",
        layout="workspace",
    )
    events = [
        {
            "kind": "comment",
            "author": "user",
            "revision": 1,
            "id": "c-foot",
            "text": "Should we require tenant_id?",
            "anchor": {"element": "rev-foot"},
        }
    ]
    page = open_page(browser, serve(source, events=events))
    resized(page, 1280, 800)

    pane = page.locator("#review-pane").bounding_box()
    footer = page.locator("#review-pane > footer").bounding_box()
    bar = page.locator(".lf-anchored-comment-box")
    card = page.locator(".lf-margin-preview")

    def assert_in_pane(box):
        assert (
            pane["x"] <= box["x"]
            and box["x"] + box["width"] <= pane["x"] + pane["width"]
        ), (
            box,
            pane,
        )

    page.locator("#rev-foot-title").click(modifiers=["Alt"])
    expect(bar).to_have_attribute("data-lf-placement", "top-start")
    foot_bar = bar.bounding_box()
    assert_in_pane(foot_bar)
    assert foot_bar["y"] + foot_bar["height"] <= footer["y"] + 1, (foot_bar, footer)
    page.evaluate("() => { document.getElementById('rev-body').scrollTop = 300; }")
    scroll_settled(page, "#rev-body")
    rendered(page)
    assert bar.bounding_box() == pytest.approx(foot_bar, abs=0.5)
    page.keyboard.press("Escape")
    rendered(page)

    page.locator("#rev-head-title").click(modifiers=["Alt"])
    expect(bar).to_have_attribute("data-lf-placement", "bottom-start")
    assert_in_pane(bar.bounding_box())
    page.keyboard.press("Escape")
    rendered(page)

    page.locator("#rev-foot > .lf-group-controls > .lf-group-comment").click()
    expect(card).to_have_attribute("data-lf-thread-placement", "above")
    foot_card = card.bounding_box()
    assert_in_pane(foot_card)
    assert foot_card["y"] + foot_card["height"] <= footer["y"] + 1, (foot_card, footer)
    max_cut = card.evaluate(
        "el => Math.max(...['top','right','bottom','left'].map(e => parseFloat(el.style.getPropertyValue(`--lf-cut-${e}`) || '0')))"
    )
    assert max_cut <= 0, foot_card
