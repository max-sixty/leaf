"""Durable user acknowledgement through the rendered Thread surfaces."""

import json
import re
import threading

import pytest
from in_page import adopted_state, render_read_state
from interact_support import STATED_TIMEOUT, append_carried_log_record
from journeys.test_render_read_state import (
    _CARD_BOXES,
    TASK_SEAT_PAGE,
    _box_height,
    _expect_news,
    _first_unread,
    _leaf,
    _read_events,
    _said,
    _thread_row,
)
from playwright.sync_api import expect
from render_cases_interaction import PANEL_PAGE, live_url, panel_comment
from render_cases_layout import overlapped_words
from render_harness import (
    NO_ANSWER_CONSOLE,
    ROW_STANDS,
    SHOW_AS,
    CutOff,
    _traffic,
    consume_browser_errors,
    expect_preview_words,
    fetch_whole_state,
    hide_and_show,
    holding,
    http_error_console,
    open_page,
    open_threads,
    panel_settled,
    reported_browser_errors,
    resized,
    round_trip,
    sending,
    still_page,
    take_browser_errors,
    told,
    write,
)

from browser.threads import open_panel_thread
from leaf.agents import thread as thread_model
from leaf.log import event_log as events_model
from leaf.serving import event_endpoint as endpoint_model
from leaf.source.render_probes import (
    rendered,
    wait_until_ready,
)
from leaf_dev.browser import (
    PANEL_THREAD,
    panel_tab,
    threads_tab,
)
from leaf_dev.example_data import named_source


def _agent_update_reply(page_dir, root, number):
    return thread_model.post_reply(
        page_dir, {"parent": root}, f"Update {number}.\n\nCompleted steps: {number}."
    )["id"]


def test_opening_threads_acknowledges_the_first_visible_answer(
    browser, serve, monkeypatch
):
    """Opening a thread in the panel over an answer it shows marks it read.

    The read is bookkeeping and never enters the outbox, so the ledger's `pending` is
    empty while its post is still on the wire. Holding the post before the server
    appends it puts the log read on that edge every run: a trip judged by the outbox
    alone is over before the event exists."""
    url = serve(PANEL_PAGE)
    root = panel_comment(serve.page_dir, "An answer already in view.", author="agent")
    page = open_page(browser, url)
    arrived = threading.Event()
    release = threading.Event()
    accept = endpoint_model.accept_event

    def hold_the_read(page_dir, event, *args):
        if event["kind"] == "read":
            arrived.set()
            release.wait()
        return accept(page_dir, event, *args)

    monkeypatch.setattr(endpoint_model, "accept_event", hold_the_read)
    try:
        open_panel_thread(page, root)
        assert arrived.wait(STATED_TIMEOUT), "opening the thread sent no read"
        on_the_wire = _traffic(page)
        assert on_the_wire.pending == []
        assert not on_the_wire.heardBack
    finally:
        release.set()
    round_trip(page)
    assert _read_events(serve.page_dir)[-1]["messages"] == [
        {"message": root, "version": root}
    ]


def test_a_browser_a_script_drives_marks_nothing_read_or_seen(browser, serve):
    """An agent opens the user's page in a browser it drives, to check its work. What
    that browser shows stays unread, and the revision it shows doesn't count as one the
    user saw. The user's own browser, taken through the same thread, marks both, so the
    driven one had in view everything that marking them takes."""
    url = live_url(serve(PANEL_PAGE))
    root = panel_comment(
        serve.page_dir, "An answer the user hasn't seen.", author="agent"
    )

    def read_and_leave(page):
        open_panel_thread(page, root)
        rendered(page)
        page.evaluate(SHOW_AS, "hidden")
        round_trip(page)
        return [
            event["kind"]
            for event in events_model.read_events(serve.page_dir)
            if event["kind"] in ("read", "seen")
        ]

    driven = browser.unwatched.new_page(viewport={"width": 1200, "height": 900})
    driven.goto(url)
    wait_until_ready(driven)
    assert read_and_leave(driven) == []

    page = open_page(browser, url)
    _expect_news(page)
    assert read_and_leave(page) == ["read", "seen"]
    _expect_news(page, False)


def test_authored_reply_is_read_when_its_visible_body_is_shown(browser, serve):
    url = serve(PANEL_PAGE)
    root = thread_model.cmd_comment(
        serve.page_dir,
        None,
        None,
        None,
        "Choose the next step.\n\n"
        '<lf-group id="read-decision" label="Which way?">\n<h3 id="read-decision-h">Which way?</h3>'
        '<lf-options id="read-choice">'
        '<lf-option id="read-yes">Yes</lf-option>'
        '<lf-option id="read-no">No</lf-option>'
        "</lf-options></lf-group>",
    )["id"]
    page = open_page(browser, url)
    with sending(page, "the shown body's read"):
        view = open_panel_thread(page, root)
        expect(view.locator("#read-choice")).to_be_visible()
    assert _read_events(serve.page_dir)[-1]["messages"] == [
        {"message": root, "version": root}
    ]
    expect(view.locator("#read-choice")).to_be_visible()


def test_a_wide_code_reply_is_acknowledged_once_shown(browser, serve):
    """Content inside a message that scrolls on its own, like a code block that keeps
    its long line, is part of what was shown; it does not hold the message unread."""
    url = serve(PANEL_PAGE)
    panel_comment(serve.page_dir, "The earlier user thread.")
    root = panel_comment(
        serve.page_dir,
        'Run this:\n\n<pre style="white-space: pre"><code>'
        + "leaf page state --json " * 40
        + "</code></pre>",
        author="agent",
    )
    page = open_page(browser, url)
    with sending(page, "wide reply read"):
        view = open_panel_thread(page, root)
    code = view.locator(f'.lf-msg[data-lf-message="{root}"] pre').first
    assert code.evaluate("element => element.scrollWidth > element.clientWidth")
    assert _read_events(serve.page_dir)[-1]["messages"] == [
        {"message": root, "version": root}
    ]


def test_automatic_read_refusal_keeps_message_unread(browser, serve):
    url = serve(PANEL_PAGE)
    root = thread_model.cmd_comment(
        serve.page_dir,
        None,
        None,
        None,
        "Choose this answer.\n\n"
        '<lf-group id="read-refusal" label="Choose">\n<h3 id="read-refusal-h">Choose</h3>'
        '<lf-options id="read-refusal-options">'
        '<lf-option id="read-refusal-yes">Yes</lf-option>'
        "</lf-options></lf-group>",
    )["id"]
    page = open_page(browser, url)
    cut = CutOff().hold(page)
    held = []
    page.route("**/api/event", lambda route: held.append(route))
    open_panel_thread(page, root)
    holding(page, held, 1, "automatic read")
    request = held.pop()
    response, answer = fetch_whole_state(
        request,
        post_data=json.dumps(
            {"kind": "read", "messages": [{"message": "missing", "version": "missing"}]}
        ),
    )
    assert response.status == 400 and answer["final"] is True
    request.fulfill(response=response)
    rendered(page)
    assert _read_events(serve.page_dir) == []
    assert adopted_state.taken(page) == answer["state"]["taken"]
    consume_browser_errors(page, http_error_console(400))
    page.unroute("**/api/event")
    cut.restore()
    with sending(page, "read on a new visit"):
        page.evaluate("""() => {
          window.dispatchEvent(new Event('blur'));
          window.dispatchEvent(new Event('focus'));
        }""")
    assert _read_events(serve.page_dir)[-1]["messages"] == [
        {"message": root, "version": root}
    ]


def test_offline_automatic_read_waits_for_reconnect_without_looping(browser, serve):
    """When the server is unreachable, exposure stops sending `kind: "read"` instead of
    spinning on every animation frame, and marks the visible message read automatically
    once the server comes back."""
    url = serve(PANEL_PAGE)
    root = panel_comment(
        serve.page_dir, "A short answer while offline.", author="agent"
    )
    page = open_page(browser, url)
    read_posts = []

    def fail_api(route):
        if route.request.url.endswith("/api/event"):
            body = route.request.post_data_json
            if body and body.get("kind") == "read":
                read_posts.append(body)
        route.abort("connectionrefused")

    page.route("**/api/**", fail_api)
    # A server that went down ends the news stream the page already holds.
    hide_and_show(page)
    try:
        # Opening the thread while the server is down may fire at most one read
        # attempt before reach flips unreachable, and must not spin across frames.
        open_panel_thread(page, root)
        render_read_state.unreachable.wait(page)
        page.evaluate("""() => new Promise(resolve => {
          let left = 8;
          const step = () => (--left ? requestAnimationFrame(step) : resolve());
          requestAnimationFrame(step);
        })""")
        assert len(read_posts) <= 1, f"offline read looped: {len(read_posts)} POSTs"
        assert _read_events(serve.page_dir) == []
    finally:
        page.unroute("**/api/**")
        take_browser_errors(page)

    # Once the server answers again, the visible unread message is marked read
    # automatically without another scroll or focus change.
    render_read_state.reached.wait(page)
    round_trip(page)
    expect(
        page.locator(f'{PANEL_THREAD}[data-lf-thread="{root}"] .lf-new')
    ).to_have_count(0)
    assert _read_events(serve.page_dir)[-1]["messages"] == [
        {"message": root, "version": root}
    ]
    take_browser_errors(page)


def test_modal_blocks_exposure_until_user_returns_to_threads(browser, serve):
    # The modal blocks exposure whatever the panel covers. A modal of the page's own
    # stands over the thread a script opens behind it; Leaf's command reference would
    # end as that opening moves the user to another place.
    width = 1200
    url = serve(PANEL_PAGE)
    panel_comment(serve.page_dir, "The earlier user thread.")
    root = panel_comment(
        serve.page_dir, "A short answer behind the dialog.", author="agent"
    )
    page = open_page(browser, url)
    resized(page, width, 900)
    open_threads(page)
    panel_tab(page, "Threads").focus()
    page.evaluate(
        """() => {
          const dialog = document.createElement('dialog');
          dialog.className = 'authored-modal';
          dialog.innerHTML = '<button>Inside</button>';
          document.querySelector('main').append(dialog);
          dialog.showModal();
        }"""
    )
    reference = page.locator(".authored-modal")
    expect(reference).to_be_visible()
    assert reference.evaluate("element => element.matches(':modal')")
    page.locator(f'.lf-fp-thread[data-lf-key="{root}"]').evaluate(
        "element => element.click()"
    )
    view = page.locator(f'{PANEL_THREAD}[data-lf-thread="{root}"]')
    expect(
        view.locator(f'.lf-msg[data-lf-message="{root}"] .lf-msg-body')
    ).to_be_visible()
    page.evaluate("window.dispatchEvent(new Event('resize'))")
    # The pass the resize set off has run, and whatever it sent has come back.
    rendered(page)
    round_trip(page)
    assert _read_events(serve.page_dir) == []
    with sending(page, "the read once the modal closes"):
        page.keyboard.press("Escape")
    expect(reference).to_be_hidden()
    assert _read_events(serve.page_dir)[-1]["messages"] == [
        {"message": root, "version": root}
    ]


def test_reading_a_thread_moves_nothing_in_it(browser, serve):
    """A read receipt keeps the thread's reading position and content in place.

    The New mark disappears when read. Its metadata wrapper can become empty
    where the preceding message already shows the same age; the remaining content,
    message heads, bodies and controls keep their geometry.
    """
    url = serve(PANEL_PAGE)
    root = panel_comment(
        serve.page_dir,
        "Review this progress.\n\n" + "The complete context matters. " * 250,
        author="agent",
    )
    second = _agent_update_reply(serve.page_dir, root, 2)
    accepted, _ = endpoint_model.accept_event(
        serve.page_dir,
        {"kind": "read", "messages": [{"message": second, "version": second}]},
    )
    assert accepted == 200
    third = _agent_update_reply(serve.page_dir, root, 3)
    page = open_page(browser, url)
    page.set_viewport_size({"width": 1440, "height": 1000})
    card = open_panel_thread(page, root)
    rendered(page)
    card.evaluate(f"card => {{ window.__before = ({_CARD_BOXES})(card); }}")

    accepted, _ = endpoint_model.accept_event(
        serve.page_dir,
        {
            "kind": "read",
            "messages": [{"message": m, "version": m} for m in (root, third)],
        },
    )
    assert accepted == 200
    told(page)
    rendered(page)
    moved = card.evaluate(f"""card => {{
      const after = ({_CARD_BOXES})(card);
      const moved = [];
      for (const [element, box] of window.__before) {{
        if (!after.has(element) || !element.isConnected) continue;
        const now = after.get(element);
        // Compare the metadata's contents below, rather than its wrapper: a
        // wrapper holding only New becomes empty without moving any content.
        if (element.matches('.lf-msg-meta')) continue;
        if (now.some((value, at) => value !== box[at]))
          moved.push(`${{element.tagName}}.${{element.className}} ${{box}} -> ${{now}}`);
      }}
      return moved;
    }}""")
    assert moved == []


def test_a_card_its_placement_brings_into_view_is_read(browser, serve):
    """A thread card that opens with a scroll and then stands, without another scroll,
    where its message shows whole marks that message read. At 1200x900 with reduced
    motion, opening the thread below the page's top scrolls the page at once, and the
    card's placement then holds it at the window's foot, moving its body from mostly
    below the window to wholly in it, a move no scroll or resize announces."""
    page = still_page(browser, serve(named_source("thread-choice-hints")))
    page.evaluate("scrollTo({top: 252, behavior: 'instant'})")
    rendered(page)
    _expect_news(page, True)
    page.keyboard.press("t")
    expect(page.locator(".lf-margin-preview .lf-page-thread")).to_be_focused()
    _expect_news(page, False)


def test_first_unread_opens_the_exact_message_and_exposure_acknowledges_it(
    browser, serve
):
    url = serve(PANEL_PAGE)
    panel_comment(serve.page_dir, "The earlier user thread.")
    root = panel_comment(serve.page_dir, "An answer for the user.", author="agent")
    page = open_page(browser, url, init_script=ROW_STANDS)

    mark = _leaf(page)
    expect(mark).to_have_attribute(
        "aria-label", re.compile(r"^Threads · 1 unread thread · ")
    )
    expect(mark.locator(".lf-fp-news-dot")).to_be_visible()
    thread_control_width = mark.bounding_box()["width"]
    # With news waiting and nothing on the user, the Leaf icon opens Threads, where the
    # thread holding it says so.
    mark.click()
    panel_settled(page, view="threads")
    expect(threads_tab(page).locator(".lf-fp-count")).to_have_text("2")
    row = _thread_row(page, root)
    expect(row).to_have_attribute("data-lf-unread", "")
    with sending(page, "first unread acknowledgement"):
        row.click()
    card = page.locator(f'{PANEL_THREAD}[data-lf-thread="{root}"]')
    expect(card).to_be_visible()
    expect(card.locator(f'.lf-msg[data-lf-message="{root}"]')).not_to_have_class(
        re.compile(r"(^|\s)lf-unread(\s|$)")
    )
    assert _read_events(serve.page_dir)[-1]["messages"] == [
        {"message": root, "version": root}
    ]
    page.locator(".lf-fp-close").click()
    panel_settled(page, open=False)
    expect(mark).to_have_attribute("aria-label", re.compile(r"^Menu · "))
    expect(mark.locator(".lf-fp-news-dot")).to_be_hidden()
    assert abs(mark.bounding_box()["width"] - thread_control_width) < 1
    page.reload()
    _expect_news(page, False)


def test_progress_is_never_unread_and_reading_its_answer_reads_only_it(browser, serve):
    """Pending progress pulls the user back to nothing; the answer after it is the
    thread's one unread message, and reading the thread, which the panel draws as its
    card does, the completed progress hidden, acknowledges that answer alone."""
    url = serve(PANEL_PAGE)
    panel_comment(serve.page_dir, "An earlier conversation.")
    root = panel_comment(serve.page_dir, "Check the schedule.")
    progress = thread_model.post_reply(
        serve.page_dir,
        {"responds": root},
        "Checking mounts.",
        ephemeral=True,
    )["id"]
    page = open_page(browser, url)
    open_threads(page)
    row = _thread_row(page, root)
    expect(row).to_be_visible()
    expect(row).not_to_have_attribute("data-lf-unread", "")
    _expect_news(page, False)

    answer = thread_model.post_reply(
        serve.page_dir, {"responds": root}, "Both mounts fit."
    )["id"]
    told(page)
    expect(row).to_have_attribute("data-lf-unread", "")
    page.reload()
    wait_until_ready(page)
    card = open_panel_thread(page, root)
    expect(card.locator(f'.lf-msg[data-lf-event="{answer}"]')).to_be_visible()
    expect(card.locator(f'.lf-msg[data-lf-event="{progress}"]')).to_be_hidden()
    _expect_news(page, False)
    round_trip(page)
    assert _read_events(serve.page_dir)[-1]["messages"] == [
        {"message": answer, "version": answer}
    ]
    page.reload()
    wait_until_ready(page)
    _expect_news(page, False)


def test_oversized_message_needs_contiguous_traversal(browser, serve):
    url = serve(PANEL_PAGE)
    root = panel_comment(
        serve.page_dir,
        "\n\n".join(
            f"Paragraph {number}. " + "Complete content matters. " * 20
            for number in range(36)
        ),
        author="agent",
    )
    page = open_page(browser, url)
    _first_unread(page)
    view = page.locator(PANEL_THREAD)
    panel_settled(page, view="thread")
    body = view.locator(f'.lf-msg[data-lf-message="{root}"] .lf-msg-body')
    assert body.bounding_box()["height"] > view.bounding_box()["height"]
    view.evaluate("element => element.scrollTop = element.scrollHeight")
    # The pass the scroll set off has run, and whatever it sent has come back.
    rendered(page)
    round_trip(page)
    assert _read_events(serve.page_dir) == []

    view.evaluate("element => element.scrollTop = 0")
    view.hover()
    list_height = view.evaluate("element => element.clientHeight")
    for _ in range(100):
        if view.evaluate(
            "element => element.scrollTop + element.clientHeight >= element.scrollHeight - 1"
        ):
            break
        page.mouse.wheel(0, list_height / 4)
        page.wait_for_timeout(20)
    else:
        raise AssertionError("mouse wheel did not traverse the complete answer")
    _expect_news(page, False)
    assert _read_events(serve.page_dir)[-1]["messages"] == [
        {"message": root, "version": root}
    ]


def test_unread_routes_never_skip_an_edited_reply_above_an_older_version(
    browser, serve
):
    """The second thread holds the oldest unread version. Its first reply was
    edited last, so start there to read both in order. Neither reply fits in
    the panel, so landing reads neither."""
    url = serve(PANEL_PAGE)
    other = panel_comment(serve.page_dir, "An earlier question.")
    root = panel_comment(serve.page_dir, "What changed?")
    first = thread_model.post_reply(serve.page_dir, {"parent": root}, "Plot.")
    thread_model.post_reply(
        serve.page_dir, {"parent": root}, "The caption changed. " * 200
    )
    thread_model.post_reply(serve.page_dir, {"parent": other}, "A later answer.")
    thread_model.cmd_edit(serve.page_dir, first["id"], "The plot changed. " * 200)
    page = open_page(browser, url)
    open_panel_thread(page, root)
    reply = page.locator(f'.lf-msg[data-lf-message="{first["id"]}"]')
    expect(reply.locator(".lf-msg-new")).to_be_in_viewport(ratio=1)
    page.locator(".lf-fp-head .lf-next-unread").click()
    expect(reply).to_be_focused()
    page.locator(".lf-fp-close").click()
    panel_settled(page, open=False)
    _first_unread(page)
    expect(reply).to_be_focused()
    expect(page.locator(".lf-msg-new")).to_have_count(2)


def test_edit_reopens_only_its_new_content_version(browser, serve):
    url = serve(PANEL_PAGE)
    user = panel_comment(serve.page_dir, "The earlier user thread.")
    original = thread_model.cmd_comment(
        serve.page_dir, None, None, None, "Original answer."
    )
    root = original["id"]
    page = open_page(browser, url)
    _first_unread(page)
    _expect_news(page, False)
    open_panel_thread(page, user)
    page.locator(".lf-fp-close").click()
    panel_settled(page, open=False)

    [edit] = thread_model.cmd_edit(serve.page_dir, root, "Revised answer.")
    told(page)
    _expect_news(page)
    with sending(page, "edited answer read"):
        _first_unread(page)
    _expect_news(page, False)
    assert _read_events(serve.page_dir)[-1]["messages"] == [
        {"message": root, "version": edit["id"]}
    ]


def test_an_acknowledgement_neither_waits_for_nor_holds_up_a_gesture(browser, serve):
    """A read acknowledgement is bookkeeping: it creates no work, a gesture made while
    it is in flight goes out beside it, its failure is silent while the gesture's is
    reported, and resolving the thread is itself evidence the user took it in."""
    url = serve(PANEL_PAGE)
    panel_comment(serve.page_dir, "The earlier user thread.")
    root = panel_comment(serve.page_dir, "Read this answer.", author="agent")
    page = open_page(browser, url)
    held = []
    page.route("**/api/event", lambda route: held.append(route))
    _first_unread(page)
    holding(page, held, 1, "automatic read")
    card = page.locator(f'{PANEL_THREAD}[data-lf-thread="{root}"]')
    message = card.locator(f'.lf-msg[data-lf-message="{root}"]')
    expect(message).not_to_have_class(re.compile(r"(^|\s)lf-unread(\s|$)"))
    expect(message.locator(".lf-msg-sending")).to_have_count(0)
    assert _traffic(page).pending == []
    assert render_read_state.unresolved(page) == 0

    # Resolving from the thread's view moves the user on to Threads, so the message
    # the refused read leaves unread is no longer on screen to show it.
    page.locator(".lf-fp-thread-controls :is(.lf-resolve, .lf-reopen)").click()
    holding(page, held, 2, "a resolve sent while the read is held")
    assert [route.request.post_data_json["kind"] for route in held] == [
        "read",
        "resolve",
    ]
    held[0].fulfill(
        status=400, json={"ok": False, "final": True, "error": "refused before append"}
    )
    page.unroute("**/api/event")
    held[1].abort()
    round_trip(page)
    told(page)
    _expect_news(page, False)
    assert _read_events(serve.page_dir) == []
    assert [
        event["kind"]
        for event in events_model.read_events(serve.page_dir)
        if event["author"] == "user"
    ] == ["comment", "resolve"]
    assert " not saved" not in _said(page)
    reported_browser_errors(page, http_error_console(400), NO_ANSWER_CONSOLE)


@pytest.mark.parametrize(
    ("end", "engine"),
    [
        ("opened", "browser"),
        ("walked", "browser"),
        ("onto", "browser"),
        ("pressed", "browser"),
        ("replied", "browser"),
        ("tabbed", "browser"),
        ("opened", "firefox_browser"),
        ("onto", "firefox_browser"),
    ],
)
def test_replies_held_in_a_page_seat_show_when_the_user_turns_to_them(
    request, serve, end, engine
):
    """Replies landing while a seated thread's foot is on screen wait behind one
    notice that counts them, and show together, in the order they came: when the user
    presses the notice, when a t press walks them to the thread, when they press one of
    its messages, and when a press or Shift+Tab takes them into its reply row. What the
    walk, the press or the Tab reached stays where it stood, and the replies push what
    follows down or what precedes up; a turn the user then sends follows the replies it
    answers. A user who stands on the thread ("onto")
    sees them as they come, as in a chat. Nothing before the ending is input, so the
    browser fixture's shift watch also checks that holding the replies moved nothing,
    in Firefox as in Chromium."""
    url = serve(TASK_SEAT_PAGE)
    root = append_carried_log_record(
        serve.page_dir,
        {
            "kind": "comment",
            "author": "user",
            "revision": 1,
            "text": "Which of these can wait until spring?",
            "anchor": {"element": "jobs"},
        },
    )["id"]
    page = open_page(request.getfixturevalue(engine), url)
    thread = page.locator(f'#jobs .lf-page-thread[data-lf-thread="{root}"]')
    thread.evaluate(
        """thread => document.scrollingElement.scrollBy({
          top: thread.getBoundingClientRect().top - innerHeight / 3,
          behavior: 'instant'})"""
    )
    if end == "onto":
        # The key before the focus makes the chrome's redraw an answer to input.
        page.keyboard.press("Shift")
        thread.focus()
    height = _box_height(thread)
    replies = []
    for n in (1, 2):
        replies.append(
            append_carried_log_record(
                serve.page_dir,
                {
                    "kind": "reply",
                    "author": "agent",
                    "agent": "Codex",
                    "parent": root,
                    "revision": 1,
                    "text": f"Answer {n}: the gutters can wait, the roof cannot.",
                },
            )["id"]
        )
        told(page)
    news = thread.locator(":scope > .lf-thread-view > .lf-thread-content").get_by_role(
        "button", name="2 new", exact=True
    )
    if end == "onto":
        expect(thread.locator(".lf-msg")).to_have_count(3)
        expect(thread.locator(".lf-thread-news")).to_have_count(0)
        return
    expect(news).to_be_visible()
    expect_preview_words(news, "2 new replies")
    expect(thread.locator(".lf-msg")).to_have_count(1)
    assert _box_height(thread) == pytest.approx(height, abs=0.5)
    # The notice stands in the fixed slot before the message's controls, in a box of
    # its own, so axe still reads the header words' contrast (`overlapped_words`).
    assert overlapped_words(page) == []

    if end == "opened":
        news.click()
    elif end == "walked":
        # The thread is already shown, so the walk lands on it where it stands.
        stood = thread.bounding_box()["y"]
        page.keyboard.press("t")
        expect(thread).to_be_focused()
        expect(thread.locator(".lf-msg")).to_have_count(3)
        assert thread.bounding_box()["y"] == pytest.approx(stood, abs=1)
    elif end == "pressed":
        words = thread.locator(".lf-msg .lf-msg-body").first
        stood = words.bounding_box()["y"]
        words.click()
        expect(thread.locator(".lf-msg")).to_have_count(3)
        assert words.bounding_box()["y"] == pytest.approx(stood, abs=1)
    elif end == "replied":
        box = thread.locator(
            ":scope > .lf-thread-view > .lf-thread-reply-box > .lf-thread-reply leaf-text"
        )
        stood = box.bounding_box()["y"]
        box.click()
        expect(thread.locator(".lf-msg")).to_have_count(3)
        # The click owns every move its rendering makes, so the watch would credit the
        # box leaving the pointer.
        assert box.bounding_box()["y"] == pytest.approx(stood, abs=1)
        write(box, "Then the roof first.")
        with sending(page, "the user's reply"):
            page.keyboard.press("Enter")
    elif end == "tabbed":
        # The task's Comment control stands below the thread, so Shift+Tab from it
        # arrives in the thread's reply row, which the replies draw above.
        page.locator("#jobs .lf-test-comment").focus()
        row = thread.locator(
            ":scope > .lf-thread-view > .lf-thread-reply-box > .lf-thread-reply"
        )
        stood = row.bounding_box()["y"]
        page.keyboard.press("Shift+Tab")
        expect(thread.locator(".lf-msg")).to_have_count(3)
        assert row.bounding_box()["y"] == pytest.approx(stood, abs=1)
    shown = thread.locator(".lf-msg")
    expect(shown).to_have_count(4 if end == "replied" else 3)
    expect(news).to_have_count(0)
    events = shown.evaluate_all("turns => turns.map(turn => turn.dataset.lfEvent)")
    assert events[:3] == [root, *replies]
    if end == "replied":
        expect(shown.last).to_contain_text("Then the roof first.")


import pytest
