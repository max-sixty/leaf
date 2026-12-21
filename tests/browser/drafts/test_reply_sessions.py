"""A reply editor's native session: what typing, clicks, sends, resolution, leaving the
box and a replaced outlet leave of its caret, focus, reading position and Send."""

import re

import pytest
from in_page import drafts_reply_sessions
from interact_support import append_carried_log_record
from playwright.sync_api import expect
from render_cases_interaction import QUESTION_PAGE, panel_comment
from render_cases_layout import solid_png
from render_cases_navigation import patch_value
from render_harness import (
    FAKE_RECOGNITION,
    LONG_PAGE,
    holding,
    leaf_page,
    margins_laid_out,
    open_page,
    resized,
    round_trip,
    scroll_settled,
    sending,
    stored_draft_text,
    stored_drafts,
    take_browser_errors,
    told,
    write,
)

from browser.margin import ACTION_ON_QUESTION, COMMENT_ON_QUESTION
from browser.threads import (
    PANEL_REPLY,
    SEAT_DIFF,
    dispatch_paste,
    open_panel_thread,
    seed_panel_threads,
)
from leaf.log import event_log as events_model
from leaf.records import page_data as page_data_model
from leaf.source.render_probes import rendered, wait_until_ready
from leaf_dev.browser import PANEL_THREAD, devtools, text_field

pytestmark = pytest.mark.shifts_unsurveyed


@pytest.mark.parametrize("bounded", [False, True])
def test_typing_in_a_visible_inline_reply_keeps_the_reading_position(
    browser, serve, bounded
):
    """Keeping a reply's controls visible does not reveal its already-scrolled-past turns."""
    content = """
<div style="height:900px"></div>
<lf-test-plan id="hub" label="Tasks"><lf-test-task id="jobs" status="active" talk>
What should we do next?</lf-test-task></lf-test-plan>
<div style="height:900px"></div>
"""
    if bounded:
        content = (
            '<div id="reader" data-bound="start" style="height:480px">'
            + content
            + "</div>"
        )
    url = serve(leaf_page("Reply reading", content))
    append_carried_log_record(
        serve.page_dir,
        {
            "kind": "comment",
            "author": "agent",
            "agent": "Codex",
            "revision": 1,
            "text": "A short question the reader has already passed.",
            "anchor": {"element": "jobs"},
        },
    )
    page = open_page(browser, url)
    thread = page.locator("#jobs .lf-page-thread")
    reply = thread.locator("leaf-text")
    reply.click()
    reply.evaluate(
        """(input, bounded) => {
      const scroller = bounded ? document.querySelector('#reader') : document.scrollingElement;
      const top = bounded ? scroller.getBoundingClientRect().top : 0;
      scroller.scrollBy(0, input.getBoundingClientRect().top - top - 55);
    }""",
        bounded,
    )
    scroll_settled(page)
    before = page.evaluate(
        """bounded => ({
      scroll: (bounded ? document.querySelector('#reader') : document.scrollingElement).scrollTop,
      reply: document.querySelector('#jobs leaf-text').getBoundingClientRect().top,
      thread: document.querySelector('#jobs .lf-page-thread').getBoundingClientRect().top,
    })""",
        bounded,
    )
    assert before["thread"] < (
        page.locator("#reader").bounding_box()["y"] if bounded else 0
    ), before
    expect(reply).to_be_focused()
    page.keyboard.type("A")
    round_trip(page)
    after = page.evaluate(
        """bounded => ({
      scroll: (bounded ? document.querySelector('#reader') : document.scrollingElement).scrollTop,
      reply: document.querySelector('#jobs leaf-text').getBoundingClientRect().top,
    })""",
        bounded,
    )
    assert after["scroll"] == pytest.approx(before["scroll"], abs=1), (before, after)
    assert after["reply"] == pytest.approx(before["reply"], abs=1), (before, after)


def test_clicking_a_visible_reply_preserves_the_thread_reading(browser, serve):
    """Pointer entry owns the caret, rather than moving the thread the user reads."""
    url = serve(LONG_PAGE)
    (root,) = seed_panel_threads(serve.page_dir, 1, long_index=0)
    page = open_page(browser, url)
    view = open_panel_thread(page, root)
    place = view.evaluate("view => { view.scrollTop = 70; return view.scrollTop; }")
    assert place == 70
    field = page.locator(PANEL_REPLY)
    field.click()
    expect(field).to_be_focused()
    assert view.evaluate("view => view.scrollTop") == place


def test_clicking_a_message_widget_s_input_keeps_its_focus_and_thread_reading(
    browser, serve
):
    """A message's public widget keeps its native input across the thread's pointer-up."""
    url = serve(LONG_PAGE)
    root = append_carried_log_record(
        serve.page_dir,
        {
            "kind": "comment",
            "author": "user",
            "revision": 1,
            "text": "Review the patch.",
        },
    )
    append_carried_log_record(
        serve.page_dir,
        {
            "kind": "reply",
            "author": "agent",
            "parent": root["id"],
            "revision": 1,
            "text": """Filter the files in this patch.

<lf-diff id="reply-patch">
<pre>
diff --git a/reading.py b/reading.py
--- a/reading.py
+++ b/reading.py
@@ -1,2 +1,2 @@
 def reading():
-    return "before"
+    return "after"
diff --git a/notes.md b/notes.md
--- a/notes.md
+++ b/notes.md
@@ -1 +1 @@
-before
+after
</pre></lf-diff>""",
        },
    )
    # Turns after the patch, so the thread's view scrolls.
    for index in range(12):
        append_carried_log_record(
            serve.page_dir,
            {
                "kind": "reply",
                "author": "user",
                "parent": root["id"],
                "revision": 1,
                "text": f"Another turn {index}. " + "Long enough to wrap. " * 6,
            },
        )
    page = open_page(browser, url)
    view = open_panel_thread(page, root["id"])
    field = view.locator("lf-diff .lf-diff-search input")
    expect(field).to_be_visible()
    view.evaluate(
        """(view, field) => { view.scrollTop += field.getBoundingClientRect().top
          - view.getBoundingClientRect().top - 40; }""",
        field.element_handle(),
    )
    scroll_settled(page, PANEL_THREAD)
    before_click = view.evaluate("view => view.scrollTop")
    assert before_click > 0
    assert field.evaluate(
        "(field, view) => field.getBoundingClientRect().top > "
        "view.getBoundingClientRect().top",
        view.element_handle(),
    ), "the search input must already be visible before the click"

    field.click()

    expect(field).to_be_focused()
    assert view.evaluate("view => view.scrollTop") == before_click


def thread_root(page_dir, surface):
    """The root of the thread a reply session is written in: on the panel, a thread
    about the whole page, which opens there; on the margin, the page's comment on a
    passage, which opens in its margin card."""
    if surface == "panel":
        return panel_comment(page_dir, "A question about the whole page.")
    return next(
        event["id"]
        for event in events_model.read_events(page_dir)
        if event["kind"] == "comment"
    )


def open_reply(page, surface, root):
    """Open `root`'s thread on `surface` and put the caret in its reply; return the
    thread's view or card, and the reply box: the panel's field, or the card's."""
    if surface == "panel":
        thread = open_panel_thread(page, root)
        field = page.locator(PANEL_REPLY)
        field.click()
    else:
        page.keyboard.press("t")
        thread = page.locator(
            f'.lf-margin-preview .lf-page-thread[data-lf-thread="{root}"]'
        )
        page.keyboard.press("c")
        field = thread.locator("leaf-text")
    expect(field).to_be_focused()
    return thread, field


def expect_resolved(page, surface, thread, resolved):
    """The thread reads resolved, or not: the panel's by its head's Resolve or Reopen,
    which names the agent that resolved it before Reopen, a margin card by its own
    state."""
    if surface == "panel":
        expect(
            page.locator(".lf-fp-thread-controls :is(.lf-resolve, .lf-reopen)")
        ).to_have_accessible_name(
            re.compile(r"Reopen$") if resolved else "Resolve thread"
        )
    else:
        if resolved:
            expect(thread).to_have_attribute("data-lf-resolved", "")
        else:
            expect(thread).not_to_have_attribute("data-lf-resolved", "")


def send_button(page, surface, thread):
    holder = page.locator(".lf-fp-field") if surface == "panel" else thread
    return holder.get_by_role("button", name="Send", exact=True)


@pytest.mark.parametrize(
    "surface, answer",
    [
        pytest.param(
            "panel",
            "refused",
            marks=pytest.mark.xfail(
                strict=True,
                reason="#10435: the panel's thread restates its placeholder or Reopen keys while the thread resolves",
            ),
        ),
        ("margin", "accepted"),
    ],
)
def test_reply_admission_finishes_or_restores_its_native_session(
    browser, serve, one_user, surface, answer
):
    """A provisional send keeps the editor owed a refusal; acceptance finishes editing.

    The send leaves the user on the thread. Refusal returns words to the agent-resolved
    thread, and the user, who did nothing since, to them, and retries the same attempt.
    After acceptance, another tab's words remain saved without activating this editor.
    """
    url = serve(LONG_PAGE, anchored=[("p3", "Paragraph 3.")])
    root = thread_root(serve.page_dir, surface)
    page = open_page(browser, url, context=one_user)
    card, field = open_reply(page, surface, root)
    words = "This reply still belongs to the resolved thread."
    write(field, words)
    events_model.append_event(
        serve.page_dir,
        {"kind": "resolve", "author": "agent", "agent": "Codex", "thread": root},
    )
    told(page)
    expect(field).to_be_focused()
    held = []
    page.route("**/api/event", lambda route: held.append(route))
    page.keyboard.press("ControlOrMeta+Enter")
    holding(page, held, 1, "the provisional reply")
    attempt = held[0].request.post_data_json["attempt"]
    expect(field).to_have_js_property("value", "")
    expect(card).to_be_focused()
    expect_resolved(page, surface, card, False)
    if answer == "accepted":
        held.pop().continue_()
    else:
        held.pop().fulfill(json={"ok": False, "final": True, "error": "Please retry."})
    page.unroute("**/api/event")
    round_trip(page)
    rendered(page)
    if answer == "refused":
        expect(card).to_be_visible()
        expect_resolved(page, surface, card, True)
        expect(field).to_be_visible()
        expect(field).to_have_js_property("value", words)
        expect(field).to_be_focused()
        assert stored_draft_text(page, "reply:" + root) == words
        # The refusal covers the words it gave back in the panel's field, which sends
        # nothing until the user's first edit or press there brings them back. The
        # press is one in the reply's row, so the resolved thread keeps its editor
        # once the press has finished painting.
        cover = page.locator(".lf-fp-field .lf-compose-error")
        expect(cover).to_contain_text("Please retry.")
        cover.click()
        rendered(page)
        expect(field).to_be_focused()
        with sending(page, "the same reply after refusal"):
            page.keyboard.press("ControlOrMeta+Enter")
        reply = events_model.read_events(serve.page_dir)[-1]
        assert (reply["kind"], reply["parent"], reply["text"], reply["attempt"]) == (
            "reply",
            root,
            words,
            attempt,
        )
        return
    expect(field).to_have_js_property("value", "")
    assert not drafts_reply_sessions.reply_editing(page, root)
    second = open_page(browser, url, context=one_user)
    _, other = open_reply(second, surface, root)
    next_words = "A saved reply written in the other tab."
    write(other, next_words)
    expect(field).to_have_js_property("value", next_words)
    events_model.append_event(
        serve.page_dir,
        {"kind": "resolve", "author": "agent", "agent": "Codex", "thread": root},
    )
    told(page)
    rendered(page)
    # The resolved thread still stands in the margin while it holds a draft, without
    # activating this tab's reply session; clearing the draft retires the card.
    assert not drafts_reply_sessions.reply_editing(page, root)
    expect_resolved(page, surface, card, True)
    expect(field).not_to_be_focused()
    assert stored_draft_text(page, "reply:" + root) == next_words
    other.press("ControlOrMeta+a")
    other.press("Backspace")
    expect(field).to_be_hidden()


def opened_by_a_click(browser, serve, threads):
    """A passage of `threads` comments, its margin card opened by a click, which leaves
    the caret in the first thread's empty box; return the page, the card, the box and
    the threads' roots in their order at the passage."""
    comment = {
        "kind": "comment",
        "author": "user",
        "revision": 1,
        "anchor": {"element": "bracket"},
    }
    said = ("First words.", "Second words.", "Third words.")[:threads]
    page = open_page(
        browser,
        serve(QUESTION_PAGE, events=[{**comment, "text": text} for text in said]),
    )
    page.locator('.lf-margin-marker[data-lf-kinds="comment"]').click()
    card = page.locator(".lf-margin-preview")
    box = card.locator("leaf-text")
    expect(box).to_be_focused()
    rendered(page)
    roots = [
        event["id"]
        for event in events_model.read_events(serve.page_dir)
        if event["kind"] == "comment"
    ]
    return page, card, box, roots


@pytest.mark.parametrize("threads", [3, 1], ids=["three-threads", "solo"])
def test_the_caret_an_opening_places_begins_no_reply(browser, serve, threads):
    """The caret a click's opening leaves in an empty box is no reply being written, so
    an agent's Resolve does what it does to a reader's card: at a passage of three the
    card moves on to the next thread, and at a solo passage it closes. It doesn't stand
    on the resolved thread over its empty box (replies.js)."""
    page, card, _box, roots = opened_by_a_click(browser, serve, threads)
    events_model.append_event(
        serve.page_dir,
        {"kind": "resolve", "author": "agent", "agent": "Codex", "thread": roots[0]},
    )
    told(page)
    if threads == 1:
        expect(card).to_be_hidden()
        return
    expect(card.locator(".lf-margin-preview-position")).to_have_text("1/2")
    expect(card.locator(".lf-page-thread")).to_have_attribute(
        "data-lf-thread", roots[1]
    )


@pytest.mark.parametrize("how", ["press", "type", "c", "tab"])
def test_the_user_s_own_act_in_an_opened_box_begins_their_reply(browser, serve, how):
    """A press in the box, words typed, `c` or a Tab into it begin the reply, so the
    agent's Resolve retains the card and its box, as for any reply being written."""
    page, card, box, roots = opened_by_a_click(browser, serve, 1)
    thread = card.locator(".lf-page-thread")
    if how == "press":
        box.click()
    elif how == "type":
        page.keyboard.type("Words")
    else:
        page.keyboard.press("Escape")
        expect(thread).to_be_focused()
        if how == "c":
            page.keyboard.press("c")
        else:
            while not box.evaluate("box => box.matches(':focus')"):
                page.keyboard.press("Tab")
    expect(box).to_be_focused()
    events_model.append_event(
        serve.page_dir,
        {"kind": "resolve", "author": "agent", "agent": "Codex", "thread": roots[0]},
    )
    told(page)
    rendered(page)
    expect(thread).to_have_attribute("data-lf-resolved", "")
    expect(box).to_be_focused()


def test_a_tab_within_an_empty_reply_begins_no_reply(browser, serve):
    """Tab and Shift+Tab that move between the box and its row's controls are the user
    passing through, not answering, unlike a Tab into the row from outside it, so the
    agent's Resolve closes the solo card the opening left them in."""
    page, card, box, roots = opened_by_a_click(browser, serve, 1)
    page.keyboard.press("Tab")
    expect(box).not_to_be_focused()
    assert box.evaluate(
        "box => box.closest('.lf-comment-box').contains(document.activeElement)"
    )
    page.keyboard.press("Shift+Tab")
    expect(box).to_be_focused()
    events_model.append_event(
        serve.page_dir,
        {"kind": "resolve", "author": "agent", "agent": "Codex", "thread": roots[0]},
    )
    told(page)
    expect(card).to_be_hidden()


def test_typing_in_the_box_an_opening_left_keeps_its_reply_through_resolution(
    browser, serve
):
    """The empty box a click's opening leaves the caret in counts as written in once the
    user types there.

    An agent's Resolve then retains the card and its editor, as it does for any reply
    the user is writing, though the caret never left the box to come back to it.
    """
    url = serve(LONG_PAGE, anchored=[("p3", "Paragraph 3.")])
    root = thread_root(serve.page_dir, "margin")
    page = open_page(browser, url)
    page.locator('[data-lf-margin-for="p3"] .lf-margin-marker').click()
    card = page.locator(f'.lf-margin-preview .lf-page-thread[data-lf-thread="{root}"]')
    field = card.locator("leaf-text")
    expect(field).to_be_focused()
    rendered(page)
    words = "A reply, typed without leaving the box."
    page.keyboard.type(words)
    expect(field).to_have_js_property("value", words)
    events_model.append_event(
        serve.page_dir,
        {"kind": "resolve", "author": "agent", "agent": "Codex", "thread": root},
    )
    told(page)
    rendered(page)
    expect_resolved(page, "margin", card, True)
    expect(field).to_be_focused()
    expect(field).to_have_js_property("value", words)


@pytest.mark.parametrize(
    "surface, resolution",
    [("panel", "user"), ("margin", "active-agent"), ("panel", "inactive-agent")],
)
def test_reply_editing_and_saved_words_have_separate_resolution_lifetimes(
    browser, serve, surface, resolution
):
    """Only an external resolution interrupting active editing retains the editor.

    Deliberate Resolve and reload close it. Every path preserves the words, which the
    panel's reply box shows in the resolved thread and keeps through Reopen, while an
    interrupted writer retains the native caret.
    """
    url = serve(LONG_PAGE, anchored=[("p3", "Paragraph 3.")])
    root = thread_root(serve.page_dir, surface)
    page = open_page(browser, url)
    _, field = open_reply(page, surface, root)
    words = "An unfinished thought about this thread."
    write(field, words)
    field.evaluate("box => box.setSelectionRange(5, 5)")
    if resolution == "user":
        with sending(page, "the deliberate resolution"):
            page.locator(".lf-fp-thread-controls :is(.lf-resolve, .lf-reopen)").click()
    else:
        if resolution == "inactive-agent":
            page.keyboard.press("Escape")
            assert take_browser_errors(page) == []
        events_model.append_event(
            serve.page_dir,
            {
                "kind": "resolve",
                "author": "agent",
                "agent": "Codex",
                "thread": root,
            },
        )
        told(page)
    if resolution == "active-agent":
        expect(field).to_be_visible()
        expect(field).to_be_focused()
        expect(field).to_have_js_property("value", words)
        assert field.evaluate("box => [box.selectionStart, box.selectionEnd]") == [5, 5]
        page.keyboard.press("Escape")
    if resolution == "user":
        # Resolving from the panel moves the user on, so the field is the next
        # thread's.
        expect(page.locator(f'{PANEL_THREAD}[data-lf-thread="{root}"]')).to_have_count(
            0
        )
    elif surface == "panel":
        # The panel's reply box stands in a resolved thread, its words with it.
        expect(field).to_have_js_property("value", words)
    else:
        # First Escape ends the reply editing session onto the standing resolved card;
        # second Escape closes the card while keeping the draft.
        assert not drafts_reply_sessions.reply_editing(page, root)
        expect(field).not_to_be_focused()
        expect(field).to_have_js_property("value", words)
        page.keyboard.press("Escape")
        expect(field).not_to_be_visible()
    assert stored_draft_text(page, f"reply:{root}") == words

    page.reload()
    wait_until_ready(page)
    recovered = open_panel_thread(page, root)
    expect(page.locator(PANEL_REPLY)).to_have_js_property("value", words)
    with sending(page, "reopen with the saved reply"):
        page.locator(".lf-fp-thread-controls :is(.lf-resolve, .lf-reopen)").click()
    expect(recovered).to_be_visible()
    expect(page.locator(PANEL_REPLY)).to_be_visible()
    expect(page.locator(PANEL_REPLY)).to_have_js_property("value", words)


@pytest.mark.parametrize(
    "surface, continuation",
    [("panel", "send"), ("margin", "dismiss"), ("panel", "clear")],
)
def test_a_resolved_reply_composition_stays_open_until_deliberately_dismissed(
    browser, serve, surface, continuation
):
    """Tab preserves the composition; Send or a deliberate press elsewhere ends it."""
    url = serve(LONG_PAGE, anchored=[("p3", "Paragraph 3.")])
    root = thread_root(serve.page_dir, surface)
    page = open_page(browser, url)
    thread, field = open_reply(page, surface, root)
    words = "I still need to send this reply."
    write(field, words)
    events_model.append_event(
        serve.page_dir,
        {"kind": "resolve", "author": "agent", "agent": "Codex", "thread": root},
    )
    told(page)
    if continuation == "clear":
        field.press("ControlOrMeta+a")
        field.press("Backspace")
        rendered(page)
        expect(field).to_be_visible()
        expect(field).to_be_focused()
        expect(field).to_have_js_property("value", "")
        field.press("Escape")
        # The panel's field stands in a resolved thread, where a reply reopens it.
        if surface == "panel":
            expect(field).not_to_be_focused()
        else:
            expect(field).not_to_be_visible()
        assert stored_draft_text(page, f"reply:{root}") == ""
        return
    page.keyboard.press("Tab")
    send = send_button(page, surface, thread)
    expect(send).to_be_focused()
    rendered(page)
    expect(send).to_be_visible()
    expect(field).to_have_js_property("value", words)
    if continuation == "send":
        with sending(page, "the retained reply"):
            page.keyboard.press("Enter")
        replies = [
            event
            for event in events_model.read_events(serve.page_dir)
            if event["kind"] == "reply"
        ]
        assert [(event["parent"], event["text"]) for event in replies] == [
            (root, words)
        ]
    else:
        page.keyboard.press("Tab")
        rendered(page)
        expect(field).to_be_visible()
        margin = page.locator('[data-lf-margin-for="p3"]')
        # While the resolved thread's reply stays open, its box shows the draft, so the
        # thread's entry wears no dot.
        expect(margin.locator('[data-lf-kinds="comment"]')).to_have_count(1)
        expect(margin.locator('[data-lf-kinds="draft"]')).to_have_count(0)
        expect(margin.locator(".lf-unread-dot")).to_have_count(0)
        page.locator("#p3").click(position={"x": 10, "y": 10})
        assert not drafts_reply_sessions.reply_editing(page, root)
        # Pressing away from the thread's target closes the card, while the resolved
        # thread keeps its own grey-dotted margin entry as long as its draft remains.
        page.locator("#p4").click(position={"x": 10, "y": 10})
        expect(field).not_to_be_visible()
        expect(margin.locator('[data-lf-kinds="comment"]')).to_have_count(1)
        expect(margin.locator('[data-lf-kinds="draft"]')).to_have_count(0)
        expect(margin.locator(".lf-unread-dot")).to_have_attribute("data-lf-drafts", "")
        assert stored_draft_text(page, f"reply:{root}") == words


# A thread on a passage between two of the page's own buttons, which Tab reaches from
# the thread's margin card.
BUTTONS_AROUND_A_THREAD = leaf_page(
    "A thread between buttons",
    '<p><button id="before">Before</button></p>'
    '<p id="open">Two layers close onto the control that opened them.</p>'
    '<p><button id="after">After</button></p>',
)


@pytest.mark.parametrize("leave", ["shift-tab", "escape"])
def test_a_card_reply_keeps_its_words_and_caret_as_the_user_leaves_and_comes_back(
    browser, serve, leave
):
    """The user writes in a margin card's reply, puts the caret inside the words and
    leaves. Shift+Tab out to a button on the page leaves the card standing, since
    moving focus is no key meant to put away a box holding words, and Tab brings them
    back into it; Escape twice puts the card away, and a press on the thread's marker
    opens it again. Either way the words come back with the caret where the user left
    it."""
    comment = {
        "kind": "comment",
        "author": "user",
        "revision": 1,
        "text": "What should we do here?",
        "anchor": {"element": "open"},
    }
    page = open_page(browser, serve(BUTTONS_AROUND_A_THREAD, events=[comment]))
    resized(page, 1440, 900)
    marker = page.locator('[data-lf-margin-for="open"] .lf-margin-marker')
    marker.click()
    card = page.locator(".lf-margin-preview")
    reply = text_field(card, name="Reply", exact=True)
    reply.click()
    words = "the words typed"
    page.keyboard.type(words)
    for _ in range(5):
        page.keyboard.press("ArrowLeft")
    caret = "field => [field.selectionStart, field.selectionEnd]"
    assert reply.evaluate(caret) == [10, 10]
    in_reply = "() => document.activeElement.matches('.lf-margin-preview leaf-text')"
    if leave == "shift-tab":
        after = page.locator("#after")
        for _ in range(10):
            page.keyboard.press("Shift+Tab")
            if page.evaluate("() => document.activeElement.id === 'after'"):
                break
        expect(after).to_be_focused()
        # Back by Tab: the margin entry the card hangs from, then on into the card.
        for _ in range(10):
            page.keyboard.press("Tab")
            if page.evaluate(in_reply):
                break
    else:
        # The first Escape stands the user on the thread, the second puts the card away.
        page.keyboard.press("Escape")
        expect(card.locator(".lf-page-thread")).to_be_focused()
        page.keyboard.press("Escape")
        expect(card).to_be_hidden()
        marker.click()
    expect(reply).to_be_focused()
    expect(reply).to_have_js_property("value", words)
    assert reply.evaluate(caret) == [10, 10]


def test_send_follows_a_reply_composition_whose_diff_outlet_disappears(browser, serve):
    """A replaced patch carries the same Send control to the thread's margin card."""
    patch = (
        "diff --git a/app.py b/app.py\n--- a/app.py\n+++ b/app.py\n"
        '@@ -1 +1 @@\n-return "old"\n+return "new"\n'
    )
    source = LONG_PAGE.replace(
        "<p id='p3'>",
        '<lf-diff id="patch" source="review-patch"></lf-diff><p id="p3">',
    )
    url = serve(source)
    page_data_model.cmd_data_set(serve.page_dir, "review-patch", patch)
    root = events_model.append_event(
        serve.page_dir,
        {
            "kind": "comment",
            "author": "user",
            "revision": 1,
            "text": "Can this line return a different value?",
            "anchor": {
                "element": "patch",
                "datum": '["app.py","new",1]',
                "source": "review-patch",
                "value": patch_value(
                    serve.page_dir, "review-patch", '["app.py","new",1]'
                ),
            },
        },
    )["id"]
    page = open_page(browser, url)
    inline = page.locator(f'lf-diff .lf-page-thread[data-lf-thread="{root}"]')
    words = "I still need to send my answer about that line."
    write(inline.locator("leaf-text"), words)
    events_model.append_event(
        serve.page_dir,
        {"kind": "resolve", "author": "agent", "agent": "Codex", "thread": root},
    )
    told(page)
    page.keyboard.press("Tab")
    expect(inline.get_by_role("button", name="Send", exact=True)).to_be_focused()
    rendered(page)
    page_data_model.cmd_data_set(
        serve.page_dir, "review-patch", patch + "@@ -9 +9 @@\n-old = 1\n+new = 1\n"
    )
    told(page)
    expect(inline).to_have_count(0)
    card = page.locator(f'.lf-margin-preview .lf-page-thread[data-lf-thread="{root}"]')
    expect(card.get_by_role("button", name="Send", exact=True)).to_be_focused()
    expect(card.locator("leaf-text")).to_have_js_property("value", words)
    with sending(page, "the reply after its Send moved"):
        page.keyboard.press("Enter")
    reply = events_model.read_events(serve.page_dir)[-1]
    assert (reply["kind"], reply["parent"], reply["text"]) == ("reply", root, words)


def test_a_reply_a_closed_disclosure_hides_dots_the_leaf_grey(browser, serve):
    """A reply written in a patch's thread counts as put away while the disclosure
    holding the patch is closed, and as open again once it opens."""
    source = LONG_PAGE.replace(
        "<p id='p3'>",
        '<details id="fold" open><summary>The patch</summary>'
        '<lf-diff id="patch" source="review-patch"></lf-diff></details><p id="p3">',
    )
    url = serve(source)
    page_data_model.cmd_data_set(serve.page_dir, "review-patch", SEAT_DIFF)
    root = events_model.append_event(
        serve.page_dir,
        {
            "kind": "comment",
            "author": "user",
            "revision": 1,
            "text": "Can this line return a different value?",
            "anchor": {
                "element": "patch",
                "datum": '["app.py","new",1]',
                "source": "review-patch",
                "value": patch_value(
                    serve.page_dir, "review-patch", '["app.py","new",1]'
                ),
            },
        },
    )["id"]
    page = open_page(browser, url)
    mark = page.locator(".lf-fp-leaf")
    inline = page.locator(f'lf-diff .lf-page-thread[data-lf-thread="{root}"]')
    write(inline.locator("leaf-text"), "An answer about that line.")
    expect(mark).not_to_have_accessible_name(re.compile("draft unsent"))
    summary = page.locator("#fold > summary")
    summary.click()
    expect(inline).to_be_hidden()
    expect(mark).to_have_accessible_name(re.compile("1 draft unsent"))
    summary.click()
    expect(inline).to_be_visible()
    expect(mark).not_to_have_accessible_name(re.compile("draft unsent"))


@pytest.mark.parametrize("resolved, cleared", [(False, True), (True, False)])
def test_tab_browsing_keeps_a_reply_when_its_diff_outlet_is_replaced(
    browser, serve, resolved, cleared
):
    """External source replacement carries editing without reversing native Tab."""
    patch = (
        "diff --git a/app.py b/app.py\n--- a/app.py\n+++ b/app.py\n"
        '@@ -1 +1 @@\n-return "old"\n+return "new"\n'
    )
    source = LONG_PAGE.replace(
        "<p id='p3'>",
        '<lf-diff id="patch" source="review-patch"></lf-diff><a id="after-diff" href="#p3">After the diff</a><p id="p3">',
    )
    url = serve(source)
    page_data_model.cmd_data_set(serve.page_dir, "review-patch", patch)
    root = events_model.append_event(
        serve.page_dir,
        {
            "kind": "comment",
            "author": "user",
            "revision": 1,
            "text": "Can this line return a different value?",
            "anchor": {
                "element": "patch",
                "datum": '["app.py","new",1]',
                "source": "review-patch",
                "value": patch_value(
                    serve.page_dir, "review-patch", '["app.py","new",1]'
                ),
            },
        },
    )["id"]
    page = open_page(browser, url)
    inline = page.locator(f'lf-diff .lf-page-thread[data-lf-thread="{root}"]')
    words = "I still need to send my answer about that line."
    write(inline.locator("leaf-text"), words)
    if cleared:
        page.keyboard.press("ControlOrMeta+a")
        page.keyboard.press("Backspace")
        words = ""
    if resolved:
        events_model.append_event(
            serve.page_dir,
            {"kind": "resolve", "author": "agent", "agent": "Codex", "thread": root},
        )
        told(page)
    page.keyboard.press("Tab")
    if not cleared:
        expect(inline.get_by_role("button", name="Send", exact=True)).to_be_focused()
    rendered(page)
    after = page.locator("#after-diff")
    for _ in range(20):
        page.keyboard.press("Tab")
        if after.evaluate('node => node.matches(":focus")'):
            break
    expect(after).to_be_focused()
    rendered(page)
    expect(inline.locator("leaf-text")).to_be_visible()
    page_data_model.cmd_data_set(
        serve.page_dir, "review-patch", patch + "@@ -9 +9 @@\n-old = 1\n+new = 1\n"
    )
    told(page)
    expect(page.locator("lf-diff").get_by_text("new = 1", exact=True)).to_be_visible()
    expect(inline).to_have_count(0)
    expect(after).to_be_focused()
    card = page.locator(f'.lf-margin-preview .lf-page-thread[data-lf-thread="{root}"]')
    expect(card.locator("leaf-text")).to_be_visible()
    expect(card.locator("leaf-text")).to_have_js_property("value", words)


def test_keyboard_file_navigation_keeps_its_destination_beside_a_retained_reply(
    browser, serve
):
    """A tabbed-away reply continues without reopening the file the reader left."""
    patch = "".join(
        f"diff --git a/{path} b/{path}\n--- a/{path}\n+++ b/{path}\n"
        f'@@ -1 +1 @@\n-return "old"\n+return "{value}"\n'
        for path, value in [("app.py", "new"), ("tests.py", "checked")]
    )
    url = serve(
        leaf_page(
            "Review files beside a reply",
            '<h1>Review the patch</h1><lf-diff id="patch" source="review-patch" '
            'view="file"></lf-diff>'
            '<lf-file-tree id="files" for="patch"></lf-file-tree>'
            '<a id="after-files" href="#patch">Back to the patch</a>',
        ),
        packages=("diff", "file-tree"),
    )
    page_data_model.cmd_data_set(serve.page_dir, "review-patch", patch)
    root = events_model.append_event(
        serve.page_dir,
        {
            "kind": "comment",
            "author": "user",
            "revision": 1,
            "text": "What about this return value?",
            "anchor": {
                "element": "patch",
                "datum": '["app.py","new",1]',
                "source": "review-patch",
                "value": patch_value(
                    serve.page_dir, "review-patch", '["app.py","new",1]'
                ),
            },
        },
    )["id"]
    page = open_page(browser, url)
    reply = page.locator(f'lf-diff .lf-page-thread[data-lf-thread="{root}"] leaf-text')
    words = "Keep this draft while I inspect the test."
    write(reply, words)
    page.keyboard.press("Home")
    page.keyboard.press("ArrowRight")
    caret = reply.evaluate("node => node.selectionStart")
    search = page.locator("#files").get_by_role("textbox")
    for _ in range(20):
        page.keyboard.press("Tab")
        if search.evaluate('node => node.matches(":focus")'):
            break
    expect(search).to_be_focused()
    page.keyboard.press("Tab")
    page.keyboard.press("End")
    target = page.locator("#files").get_by_role(
        "treeitem", name=re.compile(r"^tests\.py,")
    )
    expect(target).to_be_focused()
    page.keyboard.press("Enter")
    wait_until_ready(page)
    expect(target).to_have_attribute("aria-selected", "true")
    expect(
        page.locator("#patch").get_by_text('return "checked"', exact=True)
    ).to_be_visible()
    expect(target).to_be_focused()
    assert stored_draft_text(page, f"reply:{root}") == words
    # Resuming is explicit; merely inspecting another file must not take the reader back.
    page.keyboard.press("Tab")
    expect(page.locator("#after-files")).to_be_focused()
    page.keyboard.press("g")
    page.keyboard.press("i")
    resumed = page.locator("leaf-text:focus")
    expect(resumed).to_have_js_property("value", words)
    expect(resumed).to_have_js_property("selectionStart", caret)


@pytest.mark.xfail(
    strict=True,
    reason="#10435: the panel's thread restates its placeholder or Reopen keys while the thread resolves",
)
def test_tab_browsing_continues_a_displaced_reply_without_an_annotation_overlay(
    browser, serve
):
    """Native Tab during core continuation preserves its caret and newer authored focus."""
    patch = (
        "diff --git a/app.py b/app.py\n--- a/app.py\n+++ b/app.py\n"
        '@@ -1 +1 @@\n-return "old"\n+return "new"\n'
    )
    source = LONG_PAGE.replace(
        "<p id='p3'>",
        '<lf-diff id="patch" source="review-patch"></lf-diff><a id="after-diff" href="#p3">After the diff</a><a id="second-link" href="#p3">Second link</a><p id="p3">',
    )
    source = source.replace("<body>", '<body data-annotations="page">', 1)
    url = serve(source)
    page_data_model.cmd_data_set(serve.page_dir, "review-patch", patch)
    root = events_model.append_event(
        serve.page_dir,
        {
            "kind": "comment",
            "author": "user",
            "revision": 1,
            "text": "Can this line return a different value?",
            "anchor": {
                "element": "patch",
                "datum": '["app.py","new",1]',
                "source": "review-patch",
                "value": patch_value(
                    serve.page_dir, "review-patch", '["app.py","new",1]'
                ),
            },
        },
    )["id"]
    page = open_page(browser, url)
    inline = page.locator(f'lf-diff .lf-page-thread[data-lf-thread="{root}"]')
    page.keyboard.press("t")
    page.keyboard.press("c")
    words = "I still need to send my answer about that line."
    write(inline.locator("leaf-text"), words)
    page.keyboard.press("Home")
    page.keyboard.press("ArrowRight")
    events_model.append_event(
        serve.page_dir,
        {"kind": "resolve", "author": "agent", "agent": "Codex", "thread": root},
    )
    told(page)
    page.keyboard.press("Tab")
    expect(inline.get_by_role("button", name="Send", exact=True)).to_be_focused()
    rendered(page)
    after = page.locator("#after-diff")
    for _ in range(20):
        page.keyboard.press("Tab")
        if after.evaluate('node => node.matches(":focus")'):
            break
    expect(after).to_be_focused()
    rendered(page)
    expect(inline.locator("leaf-text")).to_be_visible()
    page_data_model.cmd_data_set(
        serve.page_dir, "review-patch", patch + "@@ -9 +9 @@\n-old = 1\n+new = 1\n"
    )
    told(page)
    # Tab is a newer location intent while the same native editing generation remains
    # alive: the reply's continuation does not take it back.
    expect(after).to_be_focused()
    page.keyboard.press("Tab")
    second = page.locator("#second-link")
    expect(second).to_be_focused()
    wait_until_ready(page)
    expect(page.locator("lf-diff").get_by_text("new = 1", exact=True)).to_be_visible()
    expect(inline).to_have_count(0)
    expect(second).to_be_focused()
    expect(page.locator(".lf-margin-preview")).to_have_count(0)
    # A page drawing no margin continues the reply in the panel's thread.
    expect(page.locator(f'{PANEL_THREAD}[data-lf-thread="{root}"]')).to_be_visible()
    reply = page.locator(PANEL_REPLY)
    expect(reply).to_be_visible()
    expect(reply).to_have_js_property("value", words)
    assert reply.evaluate("node => [node.selectionStart,node.selectionEnd]") == [1, 1]
    reply.focus()
    with sending(page, "the continued reply in the panel"):
        page.keyboard.press("Enter")
    sent = events_model.read_events(serve.page_dir)[-1]
    assert (sent["kind"], sent["parent"], sent["text"]) == ("reply", root, words)


def card_reply(browser, serve, **options):
    """A wide window's margin card open on a comment, its reply box unfocused: the page,
    the card and the box."""
    page = open_page(
        browser,
        serve(QUESTION_PAGE, events=[ACTION_ON_QUESTION, COMMENT_ON_QUESTION]),
        **options,
    )
    resized(page, 1440, 900)
    page.locator('.lf-margin-marker[data-lf-kinds~="comment"]').click()
    card = page.locator(".lf-margin-preview")
    expect(card).to_be_visible()
    return page, card, text_field(card, name="Reply", exact=True)


def reply_draft(page):
    """The words the page's server keeps for the one reply drafted on the page."""
    [kept] = [
        draft["text"]
        for context, draft in stored_drafts(page).items()
        if context.startswith("reply:")
    ]
    return kept


def narrowed(page):
    """Cross to the small screen, where the panel takes the card's thread, and return
    the panel's reply box."""
    resized(page, 390, 760)
    margins_laid_out(page)
    expect(page.locator(".lf-margin-preview")).to_be_hidden()
    return page.locator(".lf-fp-field leaf-text")


def test_a_reply_dictated_in_a_card_keeps_listening_as_the_panel_takes_its_thread(
    browser, serve
):
    """The user dictates a reply in a margin card and the window narrows: the panel
    takes the card's thread, and the microphone goes on writing what it hears into the
    panel's box, and into the card's again as the window widens."""
    page, card, reply = card_reply(browser, serve, init_script=FAKE_RECOGNITION)
    card.locator(".lf-thread-reply .lf-compose-dictate").click()
    page.wait_for_function("() => window.lfRecognizers.length === 1")
    heard = """words => window.lfRecognizers[0].onresult({
      results: [[{ transcript: words }]],
    })"""
    page.evaluate(heard, "Keep the")
    expect(reply).to_have_js_property("value", "Keep the")

    field = narrowed(page)
    page.evaluate(heard, "Keep the reaper")
    expect(field).to_have_js_property("value", "Keep the reaper")

    resized(page, 1440, 900)
    expect(card).to_be_visible()
    page.evaluate(heard, "Keep the reaper running")
    expect(card.locator("leaf-text")).to_have_js_property(
        "value", "Keep the reaper running"
    )
    assert page.evaluate("() => window.lfRecognizers.map(r => r.aborted)") == [False]


def test_a_picture_pasted_into_a_card_s_reply_lands_as_the_panel_takes_its_thread(
    browser, serve
):
    """A picture the user pastes into a margin card's reply is still uploading as the
    window narrows and the panel takes the thread. The upload belongs to the reply, not
    to the card's box: the panel's box shows it busy, the picture lands there beside
    the words, and the page settles only once it stands in the shelf. Back in the card
    as the window widens, Undo takes the picture back and leaves the words, and Redo
    puts it back."""
    page, card, reply = card_reply(browser, serve)
    reply.click()
    page.keyboard.type("Keep the reaper")
    held = []
    page.route("**/api/media", lambda route: held.append(route))
    dispatch_paste(reply, solid_png(40, 30, (255, 128, 64)))
    holding(page, held, 1, "the pasted picture")
    expect(reply).to_have_attribute("aria-busy", "true")

    field = narrowed(page)
    expect(field).to_be_focused()
    expect(field).to_have_attribute("aria-busy", "true")
    with page.expect_response(lambda response: response.url.endswith("/api/media")):
        held.pop().continue_()
    page.unroute("**/api/media")
    rendered(page)
    shelf = page.locator(".lf-fp-field .lf-compose-media-item")
    assert shelf.count() == 1
    expect(field).not_to_have_attribute("aria-busy", "true")
    expect(field).to_have_js_property("value", "Keep the reaper")
    kept = reply_draft(page)
    assert kept.startswith("Keep the reaper\n\n![Attached image](/media/"), kept

    resized(page, 1440, 900)
    expect(card).to_be_visible()
    typed = card.locator("leaf-text")
    expect(typed).to_be_focused()
    expect(card.locator(".lf-compose-media-item")).to_have_count(1)
    page.keyboard.press("ControlOrMeta+z")
    expect(card.locator(".lf-compose-media-item")).to_have_count(0)
    expect(typed).to_have_js_property("value", "Keep the reaper")
    # Redo is pressed as a keyboard sends it, Shift making the key "Z": a "Shift+z"
    # press sends "z", which CodeMirror on Linux reads as Ctrl+Z, undo.
    page.keyboard.press("ControlOrMeta+Shift+Z")
    expect(card.locator(".lf-compose-media-item")).to_have_count(1)
    expect(typed).to_have_js_property("value", "Keep the reaper")


def test_a_picture_uploading_into_a_reply_put_away_lets_the_page_settle(browser, serve):
    """The user pastes a picture into a margin card's reply and closes the card while it
    uploads. The upload still lands, in the reply's draft, and ends the rendering it
    holds, so the page settles rather than waiting for a box that is gone; the card
    opened again shows the picture."""
    page, card, reply = card_reply(browser, serve)
    reply.click()
    page.keyboard.type("Keep the reaper")
    held = []
    page.route("**/api/media", lambda route: held.append(route))
    dispatch_paste(reply, solid_png(40, 30, (255, 128, 64)))
    holding(page, held, 1, "the pasted picture")
    card.locator(".lf-margin-preview-close").click()
    expect(card).to_be_hidden()
    with page.expect_response(lambda response: response.url.endswith("/api/media")):
        held.pop().continue_()
    page.unroute("**/api/media")
    rendered(page)
    kept = reply_draft(page)
    assert kept.startswith("Keep the reaper\n\n![Attached image](/media/"), kept
    page.locator('.lf-margin-marker[data-lf-kinds~="comment"]').click()
    expect(card).to_be_visible()
    expect(card.locator(".lf-compose-media-item")).to_have_count(1)


def test_words_an_input_method_composes_in_a_card_s_reply_go_on_into_the_panel(
    browser, serve
):
    """An input method is composing words in a margin card's reply as the window
    narrows and the panel takes the thread. The composing words go on into the panel's
    box as typed, where the user converts them again, and nothing they compose next
    lands twice or in the box that went."""
    page, _card, reply = card_reply(browser, serve)
    reply.click()
    page.keyboard.type("Keep the ")
    ime = devtools(page)
    ime.send(
        "Input.imeSetComposition",
        {"text": "にほ", "selectionStart": 2, "selectionEnd": 2},
    )
    expect(reply).to_have_js_property("value", "Keep the にほ")

    field = narrowed(page)
    expect(field).to_be_focused()
    expect(field).to_have_js_property("value", "Keep the にほ")
    ime.send("Input.insertText", {"text": "日本"})
    expect(field).to_have_js_property("value", "Keep the にほ日本")
    assert reply_draft(page) == "Keep the にほ日本"
