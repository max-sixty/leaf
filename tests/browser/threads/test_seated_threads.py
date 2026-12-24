"""Threads drawn in the page's own flow, on a seat or a diff line: what arriving turns,
settlement and new patches do to their reply box and to the reading around them."""

import re
from urllib.parse import urlsplit

import pytest
from in_page import focus, public_api, threads_seated_threads
from interact_support import ROOT, append_carried_log_record
from playwright.sync_api import expect
from render_cases_interaction import QUESTION_PAGE, live_url, panel_comment
from render_cases_layout import solid_png
from render_cases_navigation import line_key
from render_harness import (
    EXAMPLE_PACKAGES,
    FAKE_RECOGNITION,
    PANEL,
    await_browser_errors,
    command_reference_rows,
    consume_browser_errors,
    expect_preview_words,
    hold_routes,
    holding,
    http_error_console,
    is_problem,
    leaf_page,
    open_page,
    reported_browser_errors,
    resized,
    round_trip,
    scroll_settled,
    sending,
    shown,
    stored_draft_text,
    stored_drafts,
    take_browser_errors,
    told,
    write,
)

from browser.drafts import choose_comment_target
from browser.threads import (
    PANEL_REPLY,
    SEAT_DIFF,
    SEAT_DIFF_REWRITTEN,
    SEAT_FILLER,
    SEAT_WORDS,
    THIRTY_LINES,
    append_agent_reply,
    append_user_reply,
    clear_of_the_panel,
    dispatch_paste,
    long_diff_thread,
    open_panel_thread,
    paste,
    paste_image,
    seated_page,
    summarize_thread,
    to_window_foot,
)
from leaf.log import event_log as events_model
from leaf.records import page_data as page_data_model
from leaf.source.render_probes import rendered, wait_until_ready
from leaf_dev.browser import PANEL_THREAD
from leaf_dev.in_page import threads_in_panel

pytestmark = pytest.mark.shifts_unsurveyed

# A widget showing one case at a time of the run its `source` binds, from a package
# of the suite's own. Each case is a datum that keeps its identity across new values
# (`data-lf-identity`), and the shown case seats the threads on it.
RECORDS = ROOT / "tests/fixtures/packages/records"
RECORDS_RUN = {
    "cases": [
        {"id": "status-column", "title": "Run list status"},
        {"id": "detail-link", "title": "Run detail link"},
        {"id": "desktop-navigation", "title": "Desktop navigation"},
    ]
}
REVIEW = '<lf-test-review id="review" source="run"></lf-test-review>'


def records_page(serve):
    """A page whose `review` shows the cases of the run."""
    url = live_url(
        serve(leaf_page("Cases", REVIEW), packages=(*EXAMPLE_PACKAGES, RECORDS))
    )
    page_data_model.cmd_data_set(serve.page_dir, "run", RECORDS_RUN)
    return url


def test_a_widget_seats_the_thread_about_itself_and_none_inside_it(browser, serve):
    """A widget is offered the thread anchored to its element and nothing inside it,
    and the comment box that starts one. A thread on a passage of its words points
    into the widget rather than standing in the place it offers, so it keeps its margin
    entry, and so does the thread on a widget that returns no outlet."""
    url = serve(
        leaf_page(
            "seats",
            '<h1 id="h">Three jobs</h1><lf-test-plan id="hub" label="Before the frost">'
            '<lf-test-task id="jobs" status="active" talk><strong>Which jobs are '
            "worth starting?</strong> The mounts came down in January.</lf-test-task>"
            '<lf-test-task id="quiet" status="active"><strong>Stain the fence</strong>'
            "</lf-test-task></lf-test-plan>",
        )
    )

    def comment(anchor, text):
        return append_carried_log_record(
            serve.page_dir,
            {
                "kind": "comment",
                "author": "user",
                "revision": 1,
                "text": text,
                "anchor": anchor,
            },
        )["id"]

    own = comment({"element": "jobs"}, "About the whole task.")
    passage = comment(
        {"element": "jobs", "quote": "The mounts came down in January."},
        "About these words.",
    )
    unseated = comment({"element": "quiet"}, "About a task that seats nothing.")
    page = open_page(browser, url)
    resized(page, 1440, 900)
    seat = page.locator("#jobs .lf-test-threads")
    expect(seat.locator(".lf-page-thread")).to_have_count(1)
    expect(seat.locator(f'.lf-page-thread[data-lf-thread="{own}"]')).to_be_visible()
    for elsewhere in (passage, unseated):
        drawn = page.locator(f'.lf-page-thread[data-lf-thread="{elsewhere}"]')
        expect(drawn).to_have_count(0)
    for target in ("jobs", "quiet"):
        marker = page.locator(f'[data-lf-margin-for="{target}"] .lf-margin-marker')
        expect(marker).to_have_count(1)

    # The task's Comment control opens the box in its seat, under the thread there.
    page.locator("#jobs .lf-test-comment").click()
    expect(seat.locator(".lf-response-control")).to_be_focused()
    expect(page.locator("#quiet .lf-test-comment")).to_have_count(0)


@pytest.mark.watch_shifts
def test_a_resolution_from_elsewhere_moves_nothing_after_a_diff_thread(browser, serve):
    """A diff line's thread resolved elsewhere stays open behind its notice.

    Resolving folds the thread into its outlet's Resolved disclosure, which would lift
    the paragraph after the diff under the reader."""
    url = serve(
        leaf_page(
            "inline diff thread",
            '<h1 id="title">Review</h1><lf-diff id="patch" source="review-patch">'
            '</lf-diff><p id="after">Reading the paragraph after the diff.</p>',
        )
    )
    page_data_model.cmd_data_set(
        serve.page_dir,
        "review-patch",
        "diff --git a/app.py b/app.py\n--- a/app.py\n+++ b/app.py\n@@ -1 +1 @@\n"
        '-return "old"\n+return "new"\n',
    )
    root = append_carried_log_record(
        serve.page_dir,
        {
            "kind": "comment",
            "author": "user",
            "revision": 1,
            "text": "Keep this check beside the changed line.",
            "anchor": {
                "element": "patch",
                "datum": line_key("app.py", "new", 'return "new"'),
                "source": "review-patch",
            },
        },
    )["id"]
    append_carried_log_record(
        serve.page_dir,
        {
            "kind": "reply",
            "author": "agent",
            "agent": "Codex",
            "parent": root,
            "text": "The guard now covers the replacement path.",
        },
    )
    page = open_page(browser, url)
    resized(page, 1920, 900)
    thread = page.locator(f'lf-diff .lf-page-thread[data-lf-thread="{root}"]')
    after = page.locator("#after")
    expect(thread).to_be_visible()
    rendered(page)
    before = after.bounding_box()
    append_carried_log_record(
        serve.page_dir,
        {"kind": "resolve", "author": "agent", "agent": "Codex", "thread": root},
    )
    told(page)
    notice = thread.get_by_role("button", name="1 new", exact=True)
    expect(notice).to_be_visible()
    expect_preview_words(notice, "Resolved")
    rendered(page)
    assert after.bounding_box() == before
    notice.click()
    expect(thread).to_have_attribute("data-lf-resolved", "")
    expect(thread).to_be_hidden()
    expect(page.locator("lf-diff .lf-resolved-summary")).to_have_text(
        "Resolved · Keep this check beside the changed line"
    )


@pytest.mark.parametrize("engine", ["browser", "firefox_browser", "webkit_browser"])
@pytest.mark.parametrize("foot", ["above the window", "under the file header"])
def test_diff_news_waits_only_where_its_growth_would_be_seen(
    request, serve, engine, foot
):
    """A diff thread's new reply waits only where its growth would move what is seen.

    A reply grows the thread at its last message's foot. With that foot above the
    window, scroll anchoring takes the growth into what was scrolled past, so the reply
    shows at once. With it under the diff's stuck file header, which reaches lower than
    the landing band the page anchors in, the growth would push down the lines below
    the header, so the reply waits behind its notice, and shows once a scroll carries
    the thread above the window. Either way the line the user reads stays put."""
    url, root = long_diff_thread(serve)
    page = open_page(request.getfixturevalue(engine), url)
    resized(page, 1280, 800)
    thread = page.locator(f'lf-diff .lf-page-thread[data-lf-thread="{root}"]')
    expect(thread).to_be_visible()
    header = page.locator("lf-diff .lf-diff-file > details > summary")
    read = page.locator("lf-diff [data-line]").filter(has_text="line 30")

    last = thread.locator(".lf-msg").last

    def stand(node, below_top):
        """Scroll `node`'s foot to `below_top` px below the window's top, where no
        chrome stands, and return the root's landing band top."""
        return node.evaluate(
            """(node, offset) => {
              scrollBy({top: node.getBoundingClientRect().bottom - offset,
                behavior: 'instant'});
              const root = getComputedStyle(document.documentElement);
              return {landing: parseFloat(root.scrollPaddingTop)};
            }""",
            below_top,
        )

    chrome = stand(last, -8 if foot == "above the window" else 24)
    rendered(page)
    box = last.bounding_box()
    foot_at = box["y"] + box["height"]
    if foot == "under the file header":
        header_box = header.bounding_box()
        header_foot = header_box["y"] + header_box["height"]
        assert chrome["landing"] < foot_at < header_foot, (chrome, foot_at, header_foot)
    else:
        assert foot_at < 0, (chrome, foot_at)
    before = read.bounding_box()
    append_agent_reply(
        serve.page_dir, root, "The guard now covers the replacement path."
    )
    told(page)
    rendered(page)
    notice = thread.get_by_role("button", name="1 new", exact=True)
    messages = thread.locator(".lf-msg")
    if foot == "above the window":
        expect(messages).to_have_count(2)
        expect(notice).to_have_count(0)
    else:
        expect(notice).to_have_count(1)
        expect(messages).to_have_count(1)
    assert read.bounding_box() == before

    if foot == "under the file header":
        # Released once growth anywhere in the thread would move nothing seen.
        stand(thread, -8)
        expect(messages).to_have_count(2)
        expect(notice).to_have_count(0)


LONG_ANSWER = "\n\n".join(
    f"Paragraph {number} of an answer longer than the room under the question."
    for number in range(1, 13)
)


@pytest.mark.parametrize("sends", ["by key", "by press"])
@pytest.mark.parametrize(
    "engine, head",
    [
        ("browser", "in sight"),
        ("browser", "out of sight"),
        ("firefox_browser", "in sight"),
        ("firefox_browser", "out of sight"),
        ("webkit_browser", "in sight"),
        ("webkit_browser", "out of sight"),
    ],
)
def test_an_answer_moves_only_what_follows_it_once_the_user_has_sent(
    request, serve, engine, sends, head
):
    """An answer to a question sent in a diff joins below it and moves nothing above
    itself, whatever its length, so the question stays in view and the answer reads
    from its first line, in a thread whose head is scrolled out of sight too. A pointer
    left where Send stood, still over the reply box, holds nothing there. Once the user
    is back in the reply box, the box stays instead."""
    url, root = long_diff_thread(serve)
    if head == "out of sight":
        append_agent_reply(serve.page_dir, root, LONG_ANSWER)
    page = open_page(request.getfixturevalue(engine), url)
    resized(page, 1200, 500)
    thread = page.locator(f'lf-diff .lf-page-thread[data-lf-thread="{root}"]')
    expect(thread).to_be_visible()
    reply = thread.locator(".lf-thread-reply")
    messages = thread.locator(".lf-msg")
    reply.locator("leaf-text").click()
    reply.evaluate(
        "node => scrollBy({top: node.getBoundingClientRect().bottom - innerHeight + 30,"
        " behavior: 'instant'})"
    )
    write(reply.locator("leaf-text"), "What does it cover?")
    before = messages.count()
    with sending(page, "the user's reply"):
        if sends == "by key":
            page.keyboard.press("Enter")
        else:
            reply.get_by_role("button", name="Send", exact=True).click()
    expect(messages).to_have_count(before + 1)
    expect(thread).to_be_focused()
    if sends == "by press":
        at = reply.locator("leaf-text").bounding_box()
        page.mouse.move(at["x"] + 20, at["y"] + at["height"] / 2)
    rendered(page)
    assert (thread.bounding_box()["y"] < 0) == (head == "out of sight")
    stood = [box.bounding_box()["y"] for box in messages.all()]
    foot = reply.bounding_box()["y"]

    append_agent_reply(serve.page_dir, root, LONG_ANSWER)
    told(page)
    expect(messages).to_have_count(before + 2)
    rendered(page)
    assert [
        box.bounding_box()["y"] for box in messages.all()[: before + 1]
    ] == pytest.approx(stood, abs=1)
    assert reply.bounding_box()["y"] > foot + 200

    page.keyboard.press("Enter")
    expect(reply.locator("leaf-text")).to_be_focused()
    rendered(page)
    foot = reply.bounding_box()["y"]
    append_agent_reply(serve.page_dir, root, "It covers the replacement path too.")
    told(page)
    expect(messages).to_have_count(before + 3)
    rendered(page)
    assert reply.bounding_box()["y"] == pytest.approx(foot, abs=1)


@pytest.mark.parametrize("draft", ["words", "picture", "refused"])
@pytest.mark.parametrize("engine", ["browser", "firefox_browser", "webkit_browser"])
def test_a_draft_left_in_the_reply_box_stays_still_as_an_answer_joins(
    request, serve, engine, draft
):
    """Escape leaves the user on the thread with their draft in its reply box, one whose
    send was refused among them, and the pointer where it rests, on Send. An answer then
    moves neither."""
    url, root = long_diff_thread(serve)
    page = open_page(request.getfixturevalue(engine), url)
    resized(page, 1200, 500)
    thread = page.locator(f'lf-diff .lf-page-thread[data-lf-thread="{root}"]')
    reply = thread.locator(".lf-thread-reply")
    reply.locator("leaf-text").click()
    if draft == "picture":
        paste_image(reply.locator("leaf-text"), solid_png(40, 30, (255, 128, 64)))
    else:
        write(reply.locator("leaf-text"), "Half a question")
    send = reply.locator(".lf-compose-submit")
    send.hover()
    if draft == "refused":
        page.route(
            "**/api/event",
            lambda route: route.fulfill(
                status=400,
                json={
                    "ok": False,
                    "attempt": route.request.post_data_json["attempt"],
                    "error": "refused before append",
                    "final": True,
                },
            ),
        )
        page.keyboard.press("Enter")
        expect(reply.locator(".lf-compose-error")).to_be_visible()
        consume_browser_errors(page, http_error_console(400))
    page.keyboard.press("Escape")
    expect(thread).to_be_focused()
    rendered(page)
    stood = send.bounding_box()
    messages = thread.locator(".lf-msg")
    before = messages.count()
    append_agent_reply(serve.page_dir, root, LONG_ANSWER)
    told(page)
    expect(messages).to_have_count(before + 1)
    rendered(page)
    assert send.bounding_box() == pytest.approx(stood, abs=1)


@pytest.mark.parametrize("engine", ["browser", "firefox_browser", "webkit_browser"])
def test_an_edit_above_the_window_leaves_the_message_being_read(request, serve, engine):
    """A user on a thread whose head they scrolled past reads one of its later
    messages, and an earlier one growing above the window moves none of it."""
    url, root = long_diff_thread(serve)
    first = append_agent_reply(serve.page_dir, root, "A first answer.")["id"]
    append_agent_reply(serve.page_dir, root, LONG_ANSWER)
    page = open_page(request.getfixturevalue(engine), url)
    resized(page, 1200, 800)
    thread = page.locator(f'lf-diff .lf-page-thread[data-lf-thread="{root}"]')
    expect(thread.locator(".lf-msg")).to_have_count(3)
    page.keyboard.press("Shift")
    thread.focus()
    read = thread.locator(".lf-msg").last.locator("p").nth(5)
    read.evaluate(
        "node => scrollBy({top: node.getBoundingClientRect().top - innerHeight / 4,"
        " behavior: 'instant'})"
    )
    rendered(page)
    assert thread.bounding_box()["y"] < 0
    stood = read.bounding_box()["y"]
    append_carried_log_record(
        serve.page_dir,
        {
            "kind": "edit",
            "author": "agent",
            "agent": "Codex",
            "message": first,
            "base": first,
            "text": LONG_ANSWER.replace("Paragraph", "Edited paragraph"),
        },
    )
    told(page)
    expect(thread.locator(".lf-msg").nth(1)).to_contain_text("Edited paragraph 12")
    rendered(page)
    assert read.bounding_box()["y"] == pytest.approx(stood, abs=1)


def test_growth_is_seen_only_below_where_scroll_anchoring_holds(browser, serve):
    """Scroll anchoring keeps still the first box in the root's landing band, which
    starts a gap below the window's top. A paragraph ending in that gap grows into what was
    scrolled past, so growth after it is not seen; one ending below the band's top
    pushes down what follows it, so growth after it is."""
    paragraphs = "".join(
        f'<p id="p{number}">Paragraph {number} of the reading.</p>'
        for number in range(60)
    )
    page = open_page(browser, serve(leaf_page("anchoring gap", paragraphs)))
    resized(page, 1280, 800)
    landing = page.evaluate(
        "parseFloat(getComputedStyle(document.documentElement).scrollPaddingTop)"
    )
    # No chrome stands over the page's head.
    head = 0
    assert head < landing, landing
    grown = page.locator("#p20")
    gap = threads_seated_threads.growth_at(grown, (head + landing) / 2)
    assert gap["seen"] is False, gap
    assert abs(gap["moved"]) < 1, gap
    band = threads_seated_threads.growth_at(grown, landing + 6)
    assert band["seen"] is True, band
    assert band["moved"] > 30, band


def test_an_agent_settling_a_diff_thread_above_the_screen_moves_nothing_below(
    browser, serve
):
    """A diff thread folds into its outlet's Resolved disclosure when the agent
    resolves it and comes back out when it reopens it. Above the screen, either change
    is scroll anchoring's to absorb, so the line the user reads stays put, though each
    also changes what the outlet holds."""
    url, root = long_diff_thread(serve)
    page = open_page(browser, url)
    resized(page, 1280, 800)
    thread = page.locator(f'lf-diff .lf-page-thread[data-lf-thread="{root}"]')
    expect(thread).to_be_visible()
    read = page.locator("lf-diff [data-line]").filter(has_text="line 30")
    thread.evaluate(
        "node => scrollBy({top: node.getBoundingClientRect().bottom + 100,"
        " behavior: 'instant'})"
    )
    rendered(page)
    before = read.bounding_box()["y"]
    for kind, opened in [("resolve", False), ("reopen", True)]:
        append_carried_log_record(
            serve.page_dir,
            {"kind": kind, "author": "agent", "agent": "Codex", "thread": root},
        )
        told(page)
        rendered(page)
        expect(thread).to_be_visible() if opened else expect(thread).to_be_hidden()
        # Anchoring lands the scroll on a device pixel, so the line may settle a
        # fraction of one from where it stood.
        assert read.bounding_box()["y"] == pytest.approx(before, abs=0.5), kind


def test_a_reaction_list_closes_once_its_trigger_is_out_of_sight(browser, serve):
    """An open reaction list hangs from its trigger, so it closes once none of the
    trigger is in front of the user: scrolled out of the window."""
    url, root = long_diff_thread(serve)
    append_agent_reply(
        serve.page_dir, root, "The guard now covers the replacement path."
    )
    page = open_page(browser, url)
    resized(page, 1280, 800)
    message = page.locator(
        f'lf-diff .lf-page-thread[data-lf-thread="{root}"] .lf-msg[data-lf-author=agent]'
    )
    message.hover()
    trigger = message.locator(".lf-react-trigger")
    trigger.click()
    strip = message.locator(":scope > .lf-react-strip")
    expect(strip.locator(".lf-react-palette")).to_have_count(1)
    trigger.evaluate(
        """trigger => scrollBy({top: trigger.getBoundingClientRect().bottom + 4,
          behavior: 'instant'})"""
    )
    box = trigger.bounding_box()
    assert box["y"] + box["height"] < 0, box
    expect(strip.locator(".lf-react-palette")).to_have_count(0)
    expect(page.locator(".lf-react-strip .lf-react-palette")).to_have_count(0)


def watch_writes(page):
    """The draft saves and the comments and replies the page sends from now on: what a
    box that changes surface must not start, though Chromium blurs the field it leaves.
    A failing widget's report of its fault is the page's, not the box's."""
    writes = []

    def heard(request):
        path = urlsplit(request.url).path
        if request.method != "POST":
            return
        if path.endswith("/api/draft"):
            writes.append(path)
        elif path.endswith("/api/event"):
            kind = (request.post_data_json or {}).get("kind")
            if kind in ("comment", "reply"):
                writes.append(f"{path} {kind}")

    page.on("request", heard)
    return writes


def watch_blurs(box):
    """Count the times the editor `box` loses focus from now on, wherever it moves:
    a move that keeps the user in it fires none (`blurs`)."""
    box.evaluate(
        "box => { box.lfBlurs = 0; box.addEventListener('blur', () => box.lfBlurs++); }"
    )


def blurs(box):
    return box.evaluate("box => box.lfBlurs")


def watch_handover(box):
    """Whether the user, once the field `box` they write in goes, is in the comment box
    drawn afresh before the task that took the field away ends, so no key they type
    meanwhile lands anywhere else (`handed_over`). It hears the field go by the
    mutation records of each tree it stands in, which both engines deliver before that
    task ends (Firefox fires no blur as it removes a focused node), and reads where
    focus stands at each turn of the task's microtasks from then on."""
    box.evaluate(
        """field => {
          window.lfHandover = null;
          const gone = new MutationObserver(() => {
            if (field.isConnected) return;
            gone.disconnect();
            let turns = 0;
            const look = () => {
              const now = document.activeElement;
              if (now !== field && now?.matches(".lf-response-control")) window.lfHandover = true;
              else if (++turns < 100000) queueMicrotask(look);
              else window.lfHandover = false;
            };
            look();
          });
          for (let root = field.getRootNode(); ; root = root.host.getRootNode()) {
            gone.observe(root, { childList: true, subtree: true });
            if (!(root instanceof ShadowRoot)) break;
          }
        }"""
    )


def handed_over(page):
    return page.evaluate("window.lfHandover")


SEAT_LINE = line_key("app.py", "new", 'return "new"')


def seated_thread(
    serve,
    kind,
    messages,
    annotations="overlay",
    line=SEAT_LINE,
    patch=SEAT_DIFF,
    words=SEAT_WORDS,
):
    """A thread of `messages` turns on a page seat (`task`, `verdict`) or on a diff
    `line` of `patch` (`diff`, drawn inside the widget's shadow tree), and the page's
    URL. A diff page draws its margin as `annotations` says."""
    if kind == "diff":
        url = serve(
            leaf_page(
                "diff",
                f'<h1 id="title">Review</h1>{SEAT_FILLER}<lf-diff id="patch" '
                f'source="review-patch"></lf-diff>{SEAT_FILLER}',
            ).replace("<body>", f'<body data-annotations="{annotations}">', 1)
        )
        page_data_model.cmd_data_set(serve.page_dir, "review-patch", patch)
        anchor = {
            "element": "patch",
            "datum": line,
            "source": "review-patch",
        }
    else:
        url, host = seated_page(serve, kind)
        anchor = {"element": host[1:]}
    root = append_carried_log_record(
        serve.page_dir,
        {
            "kind": "comment",
            "author": "user",
            "revision": 1,
            "text": "Opening remark. " + words,
            "anchor": anchor,
        },
    )["id"]
    for n in range(messages - 1):
        append_carried_log_record(
            serve.page_dir,
            {
                "kind": "reply",
                "author": "agent" if n % 2 == 0 else "user",
                "agent": "Codex",
                "parent": root,
                "revision": 1,
                "text": f"Message {n + 2}. " + SEAT_WORDS,
            },
        )
    return url, root


def focus_clear_of_the_panel(page):
    """Whether the focused node, through open shadow roots, shows in the window, above
    the floating panel where it spans the node's columns."""
    return page.evaluate(
        """() => {
          let node = document.activeElement;
          while (node?.shadowRoot?.activeElement) node = node.shadowRoot.activeElement;
          const box = node.getBoundingClientRect();
          const b = document.querySelector('.lf-fp-card')?.getBoundingClientRect();
          const covers = b && b.left < box.right && box.left < b.right;
          const foot = covers ? b.top : innerHeight;
          return box.height > 0 && box.bottom > 0 && box.top < foot;
        }"""
    )


def test_a_diff_thread_reply_grown_by_a_paste_keeps_its_send_above_the_panel(
    browser, serve
):
    """A diff draws its threads in its own shadow tree. A landing whose climb stopped at
    that root would never meet the page's scroller and would read a thread taller than
    the window as one that fits, so the growth reveal would move nothing."""
    url, root = seated_thread(serve, "diff", 12)
    page = open_page(browser, url)
    thread = page.locator(f'.lf-page-thread[data-lf-thread="{root}"]')
    box = thread.locator(
        ":scope > .lf-thread-view > .lf-thread-reply-box > .lf-thread-reply leaf-text"
    )
    box.scroll_into_view_if_needed()
    write(box, "First line")
    to_window_foot(page, box, 60)
    paste(page, THIRTY_LINES)
    assert clear_of_the_panel(
        page,
        thread.locator(
            ":scope > .lf-thread-view > .lf-thread-reply-box > .lf-thread-reply .lf-compose-submit"
        ),
    )


@pytest.mark.parametrize(
    ("kind", "engine"),
    [("task", "browser"), ("bounded", "browser"), ("task", "firefox_browser")],
)
def test_an_agent_turn_arriving_holds_still_the_page_box_being_typed_in(
    request, serve, kind, engine
):
    """A new turn going in above the reply box the user is typing in must not push it,
    caret and all, below the fold. The user in a thread reads its news as it comes, as
    in a chat: the turn draws at once and the box stands where it was, what stood above
    it moving up by the turn, in a bounded block as on the page, and in Firefox, whose
    scroll anchoring differs from Chromium's."""
    messages = 3
    url, root = seated_thread(serve, kind, messages)
    page = open_page(request.getfixturevalue(engine), url)
    thread = page.locator(f'.lf-page-thread[data-lf-thread="{root}"]')
    box = thread.locator(
        ":scope > .lf-thread-view > .lf-thread-reply-box > .lf-thread-reply leaf-text"
    )
    box.scroll_into_view_if_needed()
    write(box, "Half a thought")
    to_window_foot(page, box, 50)
    before = box.evaluate("box => box.getBoundingClientRect().top")
    append_carried_log_record(
        serve.page_dir,
        {
            "kind": "reply",
            "author": "agent",
            "agent": "Codex",
            "parent": root,
            "responds": root,
            "revision": 1,
            "text": "The agent's answer. " + SEAT_WORDS,
        },
    )
    told(page)
    expect(thread.locator(".lf-msg")).to_have_count(messages + 1)
    rendered(page)
    expect(thread.locator(".lf-thread-news")).to_have_count(0)
    expect(box).to_be_focused()
    assert box.evaluate("box => box.getBoundingClientRect().top") == pytest.approx(
        before, abs=1
    )


@pytest.mark.parametrize("engine", ["browser", "firefox_browser"])
@pytest.mark.parametrize("first", ["above", "on screen"])
def test_an_edit_above_the_paragraph_read_holds_it_with_the_reply_box_scrolled_away(
    request, serve, first, engine
):
    """The user writes in a thread's reply box, scrolls up out of it to read an earlier
    message's second paragraph, and an edit from another tab grows that message's first
    paragraph. A redraw that replaced every paragraph of the message, the node the
    browser's scroll anchoring held among them, would move the paragraph they read down
    by what it grew, since neither engine anchors again on a node that replaces its
    anchor; the redraw keeps the paragraphs the edit leaves, so with the first paragraph
    above the window anchoring holds the one read. With the first on screen, anchoring
    holds that paragraph, the growth inside it, and the seat holds nothing, its focus
    out of view; the reading's hold keeps what stands at the reading line."""
    url, host = seated_page(serve, "task")
    # Words that repeat nowhere else, so the line at the reading edge names one place
    # whatever width wraps it.
    second = "The second paragraph, being read. " + " ".join(
        f"Sentence {n} of the paragraph being read wraps with the rest."
        for n in range(9)
    )
    root = append_carried_log_record(
        serve.page_dir,
        {
            "kind": "comment",
            "author": "user",
            "revision": 1,
            "text": "Opening remark.\n\n" + second,
            "anchor": {"element": host[1:]},
        },
    )["id"]
    for n in range(8):
        append_carried_log_record(
            serve.page_dir,
            {
                "kind": "reply",
                "author": "agent",
                "agent": "Codex",
                "parent": root,
                "revision": 1,
                "text": f"Message {n + 2}. " + SEAT_WORDS * 2,
            },
        )
    page = open_page(request.getfixturevalue(engine), url)
    resized(page, 1440, 900)
    thread = page.locator(f'.lf-page-thread[data-lf-thread="{root}"]')
    box = thread.locator(
        ":scope > .lf-thread-view > .lf-thread-reply-box > .lf-thread-reply leaf-text"
    )
    box.scroll_into_view_if_needed()
    write(box, "Half a thought")
    # The edit reveals its caret in the editor's next frame (annotations/editor-view.js), so the
    # scroll away waits for it: made before it, the reveal brings the box back.
    rendered(page)
    read = thread.locator(".lf-msg p", has_text="The second paragraph")
    page.evaluate(
        """([node, at]) => document.scrollingElement.scrollBy({
          top: node.getBoundingClientRect().top - at, behavior: 'instant'})""",
        [read.element_handle(), 150 if first == "on screen" else -60],
    )
    scroll_settled(page)
    expect(box).to_be_focused()
    expect(box).not_to_be_in_viewport()
    before = read.evaluate("p => p.getBoundingClientRect().top")
    append_carried_log_record(
        serve.page_dir,
        {
            "kind": "edit",
            "author": "user",
            "message": root,
            "text": "Opening remark, grown by an edit in another tab. "
            + SEAT_WORDS * 3
            + "\n\n"
            + second,
        },
    )
    told(page)
    expect(thread.locator(".lf-msg").first).to_contain_text("grown by an edit")
    rendered(page)
    expect(box).to_be_focused()
    assert read.evaluate("p => p.getBoundingClientRect().top") == pytest.approx(
        before, abs=1
    )


def test_resolving_a_long_page_thread_by_its_button_leaves_the_page_still(
    browser, serve
):
    """The pressed Resolve leaves with the state it changed, and the thread folds into
    its seat's Resolved disclosure, taking the focus to the disclosure's summary. A
    landing on the thread that took it back would make the nearest edge of a thread
    taller than the window a jump to its head."""
    kind = "verdict"
    url, root = seated_thread(serve, kind, 12)
    page = open_page(browser, url)
    thread = page.locator(f'.lf-page-thread[data-lf-thread="{root}"]')
    resolve = thread.locator(".lf-resolve")
    resolve.scroll_into_view_if_needed()
    to_window_foot(page, resolve, 120)
    before = page.evaluate("() => document.scrollingElement.scrollTop")
    box = resolve.bounding_box()
    with sending(page, "the resolve"):
        page.mouse.click(box["x"] + box["width"] / 2, box["y"] + box["height"] / 2)
    rendered(page)
    scroll_settled(page)
    expect(page.locator(".lf-resolved-summary")).to_be_focused()
    after = page.evaluate("() => document.scrollingElement.scrollTop")
    assert abs(after - before) < 10, f"the page jumped {after - before}px"


def test_settling_a_long_diff_thread_by_key_keeps_it_in_view(browser, serve):
    """A diff thread folds into its outlet's Resolved disclosure when resolved and
    comes back out when reopened. With nothing landing it either way, the summary the
    user was located on would go above the window, and the reopened thread with it."""
    url, root = seated_thread(serve, "diff", 12)
    page = open_page(browser, url)
    thread = page.locator(f'.lf-page-thread[data-lf-thread="{root}"]')
    box = thread.locator(
        ":scope > .lf-thread-view > .lf-thread-reply-box > .lf-thread-reply leaf-text"
    )
    box.scroll_into_view_if_needed()
    to_window_foot(page, box, 60)
    box.focus()
    page.keyboard.press("Escape")
    expect(thread).to_be_focused()
    with sending(page, "the resolve"):
        page.keyboard.press("r")
    expect(thread).to_be_hidden()
    expect(page.locator("lf-diff .lf-resolved-summary")).to_be_focused()
    rendered(page)
    scroll_settled(page)
    assert focus_clear_of_the_panel(page), "the resolved thread left the window"
    page.keyboard.press("Enter")
    thread.focus()
    with sending(page, "the reopen"):
        page.keyboard.press("Shift+r")
    rendered(page)
    scroll_settled(page)
    assert focus_clear_of_the_panel(page), "the reopened thread left the window"


def test_r_settles_the_thread_seated_under_the_diff_line_the_user_stands_on(
    browser, serve
):
    """A line and the thread the diff seats under it are one place, as an element and
    the thread its card shows are, so `r` on the line `]` lands on settles that
    thread. The user stays on the line."""
    url, root = seated_thread(
        serve, "diff", 1, line=line_key("app.py", "old", 'return "old"')
    )
    page = open_page(browser, url)
    thread = page.locator(f'.lf-page-thread[data-lf-thread="{root}"]')
    expect(thread).to_be_visible()
    focus.release_focus(page)
    page.keyboard.press("Tab")  # The file's comment control.
    page.keyboard.press("Tab")  # Its disclosure, also on a single-file diff.
    expect(page.locator("lf-diff summary")).to_be_focused()
    page.keyboard.press("]")
    line = page.locator("lf-diff [data-lf-datum-label='app.py · old line 1']")
    expect(line).to_be_focused()
    with sending(page, "the resolve"):
        page.keyboard.press("r")
    rendered(page)
    assert events_model.read_events(serve.page_dir)[-1]["kind"] == "resolve"
    expect(line).to_be_focused()


def test_the_reference_beside_a_seated_thread_lists_its_copy_keys_in_order(
    browser, serve
):
    """On the diff line a thread is seated under, `?` lists the thread's copy keys as
    its messages' controls stand: the latest message's Copy as Markdown, then the
    opening one's Copy link."""
    url, _root = seated_thread(
        serve, "diff", 2, line=line_key("app.py", "old", 'return "old"')
    )
    page = open_page(browser, url)
    focus.release_focus(page)
    page.keyboard.press("Tab")  # The file's comment control.
    page.keyboard.press("Tab")  # Its disclosure, also on a single-file diff.
    expect(page.locator("lf-diff summary")).to_be_focused()
    page.keyboard.press("]")
    expect(
        page.locator("lf-diff [data-lf-datum-label='app.py · old line 1']")
    ).to_be_focused()
    page.keyboard.press("?")
    listed = (
        command_reference_rows(page, "In a thread")
        .locator("[data-lf-command]")
        .evaluate_all("rows => rows.map(row => row.dataset.lfCommand)")
    )
    assert listed.index("message.copy") < listed.index("message.link"), listed


@pytest.mark.parametrize("kind", ["diff", "bounded-short"])
def test_a_turn_arriving_leaves_a_user_who_scrolled_away_from_their_box_reading(
    browser, serve, kind
):
    """The box a turn arrives above is held still only while it is on screen. A user
    who wheeled up to read the page with focus still in the box is reading the page,
    and holding the box there would move what they were reading. A box shown inside a
    bounded block the page has scrolled away is off screen too, or the growth the
    block cannot take is handed to the page under the reader."""
    messages = 1 if kind == "bounded-short" else 3
    url, root = seated_thread(serve, kind, messages)
    page = open_page(browser, url)
    thread = page.locator(f'.lf-page-thread[data-lf-thread="{root}"]')
    box = thread.locator(
        ":scope > .lf-thread-view > .lf-thread-reply-box > .lf-thread-reply leaf-text"
    )
    box.scroll_into_view_if_needed()
    write(box, "Half a thought")
    rendered(page)
    page.evaluate(
        """node => document.scrollingElement.scrollBy({
          top: node.getBoundingClientRect().top - innerHeight - 400,
          behavior: 'instant'})""",
        thread.element_handle(),
    )
    scroll_settled(page)
    expect(box).to_be_focused()
    assert box.bounding_box()["y"] > page.evaluate("innerHeight")
    before = page.evaluate("() => document.scrollingElement.scrollTop")
    append_carried_log_record(
        serve.page_dir,
        {
            "kind": "reply",
            "author": "agent",
            "agent": "Codex",
            "parent": root,
            "responds": root,
            "revision": 1,
            "text": "The agent's answer. " + SEAT_WORDS,
        },
    )
    told(page)
    expect(thread.locator(".lf-msg")).to_have_count(messages + 1)
    rendered(page)
    after = page.evaluate("() => document.scrollingElement.scrollTop")
    assert after == pytest.approx(before, abs=1), f"the page moved {after - before}px"


@pytest.mark.parametrize(
    ("resolved", "annotations"),
    # A page margin draws no card, and neither does a phone-width window, which puts
    # the thread up in the floating panel instead.
    [(False, "overlay"), (True, "overlay"), (False, "page"), (False, "narrow")],
)
def test_a_reply_box_whose_thread_leaves_the_diff_takes_the_user_to_its_card(
    browser, serve, resolved, annotations
):
    """A patch that rewrites a thread's line takes it off the diff to the margin, and the
    reply box the user was typing in goes with it, where focus falling to the page would let the next letters run page
    commands. The user follows the thread to its margin card, or to the floating panel
    where no card stands, typing on at the same caret with its undo history restored,
    and no task between the two finds them on the page."""
    narrow = annotations == "narrow"
    url, root = seated_thread(serve, "diff", 2, "overlay" if narrow else annotations)
    page = open_page(browser, url)
    if narrow:
        resized(page, 390, 760)
    else:
        resized(page, 1440, 900)
    inline = page.locator(f'lf-diff .lf-page-thread[data-lf-thread="{root}"]')
    box = inline.locator(
        ":scope > .lf-thread-view > .lf-thread-reply-box > .lf-thread-reply leaf-text"
    )
    box.scroll_into_view_if_needed()
    write(box, "Half a thought")
    box.evaluate("box => box.setSelectionRange(4, 4)")
    if resolved:
        append_carried_log_record(
            serve.page_dir,
            {"kind": "resolve", "author": "agent", "agent": "Codex", "thread": root},
        )
        told(page)
        expect(box).to_be_focused()
    # Whether the page, at any task after the box leaves, holds the user nowhere: a
    # key arriving then would run as a page command.
    page.evaluate(
        """() => {
          window.__strandedAt = [];
          document.addEventListener('focusout', () => setTimeout(() => {
            if (document.activeElement === document.body)
              window.__strandedAt.push(performance.now());
          }), true);
        }"""
    )
    page_data_model.cmd_data_set(serve.page_dir, "review-patch", SEAT_DIFF_REWRITTEN)
    told(page)
    expect(inline).to_have_count(0)
    # A page drawing no margin, or a window too narrow for a card, puts the thread up
    # in the panel, its reply in the panel's field; an overlay margin in its card.
    if annotations in ("page", "narrow"):
        expect(page.locator(f'{PANEL_THREAD}[data-lf-thread="{root}"]')).to_be_visible()
        reply = page.locator(PANEL_REPLY)
    else:
        card = page.locator(
            f'.lf-margin-preview .lf-page-thread[data-lf-thread="{root}"]'
        )
        reply = card.locator(
            ":scope > .lf-thread-view > .lf-thread-reply-box > .lf-thread-reply leaf-text"
        )
    expect(reply).to_be_focused()
    expect(reply).to_have_js_property("value", "Half a thought")
    assert reply.evaluate("box => [box.selectionStart, box.selectionEnd]") == [4, 4]
    assert page.evaluate("() => window.__strandedAt") == []
    page.keyboard.type(" tr")
    expect(reply).to_have_js_property("value", "Half tr a thought")
    expect(reply).to_be_focused()
    # Undo history carried with the thread, so undo walks back through what was typed on
    # the diff line too.
    page.keyboard.press("ControlOrMeta+z")
    expect(reply).to_have_js_property("value", "Half a thought")
    page.keyboard.press("ControlOrMeta+z")
    expect(reply).to_have_js_property("value", "")


def test_a_reply_box_whose_thread_returns_to_the_diff_takes_the_user_back(
    browser, serve
):
    """The line a thread was written on comes back while the user types in its
    margin card, and the thread takes its seat on the diff line again. A card closing
    under the user that landed them on the banner would leave the next letters running
    page commands. They go on in the diff line's reply box, at the same caret, with
    its undo history restored."""
    url, root = seated_thread(serve, "diff", 2)
    page = open_page(browser, url)
    resized(page, 1440, 900)
    inline = page.locator(f'lf-diff .lf-page-thread[data-lf-thread="{root}"]')
    box = inline.locator(
        ":scope > .lf-thread-view > .lf-thread-reply-box > .lf-thread-reply leaf-text"
    )
    box.scroll_into_view_if_needed()
    write(box, "Half a thought")
    page_data_model.cmd_data_set(serve.page_dir, "review-patch", SEAT_DIFF_REWRITTEN)
    told(page)
    card = page.locator(f'.lf-margin-preview .lf-page-thread[data-lf-thread="{root}"]')
    reply = card.locator(
        ":scope > .lf-thread-view > .lf-thread-reply-box > .lf-thread-reply leaf-text"
    )
    expect(reply).to_be_focused()
    page.keyboard.type(" more")
    reply.evaluate("box => box.setSelectionRange(4, 4)")
    page_data_model.cmd_data_set(serve.page_dir, "review-patch", SEAT_DIFF)
    told(page)
    expect(card).to_be_hidden()
    expect(box).to_be_focused()
    expect(box).to_have_js_property("value", "Half a thought more")
    assert box.evaluate("box => [box.selectionStart, box.selectionEnd]") == [4, 4]
    page.keyboard.type(" tr")
    expect(box).to_have_js_property("value", "Half tr a thought more")
    expect(box).to_be_focused()
    # Undo history carried back with the thread, walking back through the card's typing too.
    page.keyboard.press("ControlOrMeta+z")
    expect(box).to_have_js_property("value", "Half a thought more")
    page.keyboard.press("ControlOrMeta+z")
    expect(box).to_have_js_property("value", "Half a thought")


def test_a_rewrite_goes_with_its_thread_off_the_diff_and_back(browser, serve):
    """The user rewrites their message on the diff line as a patch takes its thread to
    the margin card, and again as the next brings it back to the line. They go on at
    the same caret each time."""
    url, root = seated_thread(serve, "diff", 1)
    page = open_page(browser, url)
    resized(page, 1440, 900)
    drawn = f'.lf-page-thread[data-lf-thread="{root}"] .lf-msg-editor leaf-text'
    seat = page.locator(f"lf-diff {drawn}")
    card = page.locator(f".lf-margin-preview {drawn}")
    message = page.locator(f'lf-diff .lf-msg[data-lf-message="{root}"] .lf-msg-text')
    message.scroll_into_view_if_needed()
    message.dblclick()
    expect(seat).to_be_focused()
    write(seat, "Half thought")
    seat.evaluate("box => box.setSelectionRange(4, 4)")

    page_data_model.cmd_data_set(serve.page_dir, "review-patch", SEAT_DIFF_REWRITTEN)
    told(page)
    expect(card).to_be_focused()
    page.keyboard.type(" a")
    expect(card).to_have_js_property("value", "Half a thought")

    page_data_model.cmd_data_set(serve.page_dir, "review-patch", SEAT_DIFF)
    told(page)
    expect(seat).to_be_focused()
    page.keyboard.type(" new")
    expect(seat).to_have_js_property("value", "Half a new thought")


def test_a_user_on_discard_of_an_unchanged_edit_goes_with_it_off_the_diff(
    browser, serve
):
    """The user opens an edit on the diff line and, before changing a word, stands on
    its Discard as a patch takes the thread to its margin card. The edit goes along
    with them on its Discard."""
    url, root = seated_thread(serve, "diff", 1)
    page = open_page(browser, url)
    resized(page, 1440, 900)
    message = page.locator(f'lf-diff .lf-msg[data-lf-message="{root}"]')
    message.scroll_into_view_if_needed()
    message.locator(".lf-msg-text").dblclick()
    expect(message.locator(".lf-msg-editor leaf-text")).to_be_focused()
    discard = message.get_by_role("button", name="Discard")
    page.keyboard.press("Shift+Tab")
    if not discard.evaluate("node => node.matches(':focus')"):
        page.keyboard.press("Shift+Tab")
    expect(discard).to_be_focused()

    page_data_model.cmd_data_set(serve.page_dir, "review-patch", SEAT_DIFF_REWRITTEN)
    told(page)
    card = page.locator(".lf-margin-preview")
    expect(card.get_by_role("button", name="Discard")).to_be_focused()
    expect(card.locator(".lf-msg-editor leaf-text")).to_be_visible()


def test_a_patch_leaves_an_edit_in_the_panel_the_user_is_reading_beside(browser, serve):
    """An edit stands open in the panel while the user is on a link of the same message
    on its diff line. A patch that takes the line away leaves the edit in the panel,
    its words as they typed them, and doesn't put them in it."""
    url, root = seated_thread(
        serve, "diff", 1, words="See [the plan](https://example.com/plan)."
    )
    page = open_page(browser, url)
    resized(page, 1440, 900)
    thread = open_panel_thread(page, root)
    thread.locator(".lf-msg-text").dblclick(position={"x": 5, "y": 5})
    editor = thread.locator(".lf-msg-editor leaf-text")
    expect(editor).to_be_focused()
    page.keyboard.press("End")
    page.keyboard.type(" Mine")
    words = editor.evaluate("box => box.value")
    seat = page.locator(f'lf-diff .lf-msg[data-lf-message="{root}"]')
    seat.scroll_into_view_if_needed()
    seat.locator("a", has_text="the plan").focus()

    page_data_model.cmd_data_set(serve.page_dir, "review-patch", SEAT_DIFF_REWRITTEN)
    told(page)
    expect(seat).to_have_count(0)
    rendered(page)
    expect(editor).to_have_js_property("value", words)
    expect(editor).not_to_be_focused()


def test_a_user_who_moves_on_as_their_edit_moves_is_left_where_they_went(
    browser, serve
):
    """A patch takes the thread the user is editing in off the diff, and they Tab away
    before its card can stand. The card stands with their edit, and they stay where Tab
    took them."""
    url, root = seated_thread(serve, "diff", 1)
    context = browser.new_context(viewport={"width": 1440, "height": 900})
    with hold_routes(context, "**/vendor/floating-ui.esm.js") as held:
        page = open_page(browser, url, context=context, upgraded=False)
        holding(page, held, 1, "the positioning module")
        message = page.locator(f'lf-diff .lf-msg[data-lf-message="{root}"]')
        message.scroll_into_view_if_needed()
        message.locator(".lf-msg-text").dblclick()
        expect(message.locator(".lf-msg-editor leaf-text")).to_be_focused()
        page.keyboard.press("End")
        page.keyboard.type(" Mine")
        page_data_model.cmd_data_set(
            serve.page_dir, "review-patch", SEAT_DIFF_REWRITTEN
        )
        told(page)
        card = page.locator(".lf-margin-preview")
        expect(card.locator(".lf-msg-editor")).to_have_count(1)
        page.keyboard.press("Tab")
        went = page.locator(":focus")
        expect(went).to_have_count(1)
        name = went.get_attribute("aria-label")
        held.pop(0).continue_()
        expect(card).to_have_attribute("data-lf-thread-placement", re.compile(".+"))
        rendered(page)
        assert went.get_attribute("aria-label") == name
        expect(card.locator(":focus")).to_have_count(0)


def test_a_user_on_send_in_a_card_whose_thread_returns_to_the_diff_stays_on_send(
    browser, serve
):
    """The user has written a reply in a margin card and moved on to its Send when the
    line the thread was written on comes back. The thread takes its seat on the diff
    line again, and the user stands on that seat's Send, with the words beside it."""
    url, root = seated_thread(serve, "diff", 2)
    page = open_page(browser, url)
    resized(page, 1440, 900)
    reply_box = ":scope > .lf-thread-view > .lf-thread-reply-box > .lf-thread-reply"
    inline = page.locator(f'lf-diff .lf-page-thread[data-lf-thread="{root}"]')
    box = inline.locator(f"{reply_box} leaf-text")
    box.scroll_into_view_if_needed()
    write(box, "Half a thought")
    page_data_model.cmd_data_set(serve.page_dir, "review-patch", SEAT_DIFF_REWRITTEN)
    told(page)
    card = page.locator(f'.lf-margin-preview .lf-page-thread[data-lf-thread="{root}"]')
    card.locator(f"{reply_box} .lf-compose-submit").focus()
    page_data_model.cmd_data_set(serve.page_dir, "review-patch", SEAT_DIFF)
    told(page)
    expect(card).to_be_hidden()
    expect(inline.locator(f"{reply_box} .lf-compose-submit")).to_be_focused()
    expect(box).to_have_js_property("value", "Half a thought")


def test_a_reply_written_in_the_panel_keeps_its_history_as_its_diff_line_comes_back(
    browser, serve
):
    """The user writes a thread's reply in the floating panel, the diff line its thread
    is about drawing the thread too. A patch takes the line away and brings it back.
    The diff line's box shows the words, and the user goes on in the panel's box with
    their selection kept across Tab and their undo history whole."""
    url, root = seated_thread(serve, "diff", 2)
    page = open_page(browser, url)
    resized(page, 1440, 900)
    threads_in_panel.choose(page)
    open_panel_thread(page, root)
    reply = page.locator(PANEL_REPLY)
    reply.click()
    page.keyboard.type("Half a thought")
    page_data_model.cmd_data_set(serve.page_dir, "review-patch", SEAT_DIFF_REWRITTEN)
    told(page)
    page_data_model.cmd_data_set(serve.page_dir, "review-patch", SEAT_DIFF)
    told(page)
    inline = page.locator(f'lf-diff .lf-page-thread[data-lf-thread="{root}"]')
    expect(inline.locator("leaf-text")).to_have_js_property("value", "Half a thought")
    expect(reply).to_be_focused()
    page.keyboard.type(" more")
    reply.evaluate("box => box.setSelectionRange(17, 19)")
    page.keyboard.press("Tab")
    page.keyboard.press("Shift+Tab")
    expect(reply).to_be_focused()
    assert reply.evaluate("box => [box.selectionStart, box.selectionEnd]") == [17, 19]
    page.keyboard.press("ControlOrMeta+z")
    expect(reply).not_to_have_js_property("value", "Half a thought more")


def test_a_patch_taking_two_replies_off_the_diff_keeps_the_user_in_the_one_they_type_in(
    browser, serve
):
    """The user starts a reply on one diff line, Tabs on to another line's reply and
    types there, and a new patch rewrites both lines. The reply they were
    typing in goes on in its margin card, with them in it. The one they left takes no
    card, since one card stands at a time, and its words wait in its draft."""
    patch = SEAT_DIFF + "@@ -9 +9 @@\n-old = 1\n+new = 1\n"
    url, first = seated_thread(serve, "diff", 1, patch=patch)
    line = line_key("app.py", "new", "new = 1")
    second = append_carried_log_record(
        serve.page_dir,
        {
            "kind": "comment",
            "author": "user",
            "revision": 1,
            "text": "Second remark.",
            "anchor": {
                "element": "patch",
                "datum": line,
                "source": "review-patch",
            },
        },
    )["id"]
    page = open_page(browser, url)
    resized(page, 1440, 900)
    seat_box = (
        ":scope > .lf-thread-view > .lf-thread-reply-box > .lf-thread-reply leaf-text"
    )
    boxes = [
        page.locator(f'lf-diff .lf-page-thread[data-lf-thread="{root}"]').locator(
            seat_box
        )
        for root in (first, second)
    ]
    boxes[0].scroll_into_view_if_needed()
    write(boxes[0], "First")
    for _ in range(12):
        page.keyboard.press("Tab")
        if boxes[1].evaluate("box => box.matches(':focus')"):
            break
    expect(boxes[1]).to_be_focused()
    page.keyboard.type("Second")
    page_data_model.cmd_data_set(
        serve.page_dir, "review-patch", patch.replace("new", "newer")
    )
    told(page)
    expect(boxes[1]).to_have_count(0)
    card = page.locator(
        f'.lf-margin-preview .lf-page-thread[data-lf-thread="{second}"]'
    )
    reply = card.locator(seat_box)
    expect(reply).to_be_focused()
    expect(reply).to_have_js_property("value", "Second")
    consume_browser_errors(page, {"code": "words-left-screen", "words": "First"})
    assert stored_draft_text(page, f"reply:{first}") == "First"


def test_a_reply_typed_on_the_diff_while_the_panel_shows_its_thread_goes_on_there(
    browser, serve
):
    """The floating panel shows a thread its diff line also draws, and the user types its
    reply in the diff line's box. A new patch rewrites the line, and the
    user goes on in the panel's reply box, which the thread already stands in."""
    url, root = seated_thread(serve, "diff", 2)
    page = open_page(browser, url)
    resized(page, 1440, 900)
    open_panel_thread(page, root)
    box = page.locator(f'lf-diff .lf-page-thread[data-lf-thread="{root}"]').locator(
        ":scope > .lf-thread-view > .lf-thread-reply-box > .lf-thread-reply leaf-text"
    )
    box.scroll_into_view_if_needed()
    write(box, "Half a thought")
    page_data_model.cmd_data_set(serve.page_dir, "review-patch", SEAT_DIFF_REWRITTEN)
    told(page)
    expect(box).to_have_count(0)
    reply = page.locator(PANEL_REPLY)
    expect(reply).to_be_focused()
    expect(reply).to_have_js_property("value", "Half a thought")


def test_a_reply_dictated_on_the_diff_keeps_listening_as_its_thread_moves(
    browser, serve
):
    """The user starts dictating from an unfocused reply on the diff line; before the
    first spoken words arrive, the agent resolves the thread and the patch moves it off
    the diff to its margin card, then back afterwards. Because starting dictation opens
    the reply session, the resolved thread stays on the page, dictation stays active
    across both remounts, and spoken words land in the thread's reply box wherever it
    stands."""
    url, root = seated_thread(serve, "diff", 2)
    page = open_page(browser, url, init_script=FAKE_RECOGNITION)
    resized(page, 1440, 900)
    inline = page.locator(f'lf-diff .lf-page-thread[data-lf-thread="{root}"]')
    row = inline.locator(
        ":scope > .lf-thread-view > .lf-thread-reply-box > .lf-thread-reply"
    )
    row.scroll_into_view_if_needed()
    row.locator(".lf-compose-dictate").click()
    page.wait_for_function("() => window.lfRecognizers.length === 1")
    heard = """words => window.lfRecognizers[0].onresult({
      results: [[{ transcript: words }]],
    })"""
    append_carried_log_record(
        serve.page_dir,
        {"kind": "resolve", "author": "agent", "agent": "Codex", "thread": root},
    )
    told(page)
    page_data_model.cmd_data_set(serve.page_dir, "review-patch", SEAT_DIFF_REWRITTEN)
    told(page)
    card = page.locator(f'.lf-margin-preview .lf-page-thread[data-lf-thread="{root}"]')
    reply = card.locator(
        ":scope > .lf-thread-view > .lf-thread-reply-box > .lf-thread-reply leaf-text"
    )
    expect(reply).to_be_focused()
    page.evaluate(heard, "Half a thought")
    expect(reply).to_have_js_property("value", "Half a thought")
    page_data_model.cmd_data_set(serve.page_dir, "review-patch", SEAT_DIFF)
    told(page)
    box = row.locator("leaf-text")
    expect(box).to_be_focused()
    page.evaluate(heard, "Half a thought more")
    expect(box).to_have_js_property("value", "Half a thought more")
    assert page.evaluate("() => window.lfRecognizers.map(r => r.aborted)") == [False]


@pytest.mark.parametrize("card", ["open", "closed"])
def test_a_reply_box_left_by_tab_returns_to_the_diff_with_its_history(
    browser, serve, card
):
    """The user leaves the margin card's reply before the patch comes back: by Tab onto
    the margin (`open`), or by Shift+Tab to the card's Close and Enter (`closed`). Its
    editing session goes on: a fresh diff reply box that ignored the session's owner
    would hold only the words without the undo history. The diff line restores that
    history."""
    url, root = seated_thread(serve, "diff", 2)
    page = open_page(browser, url)
    resized(page, 1440, 900)
    inline = page.locator(f'lf-diff .lf-page-thread[data-lf-thread="{root}"]')
    box = inline.locator(
        ":scope > .lf-thread-view > .lf-thread-reply-box > .lf-thread-reply leaf-text"
    )
    box.scroll_into_view_if_needed()
    write(box, "Half a thought")
    page_data_model.cmd_data_set(serve.page_dir, "review-patch", SEAT_DIFF_REWRITTEN)
    told(page)
    shown = page.locator(f'.lf-margin-preview .lf-page-thread[data-lf-thread="{root}"]')
    reply = shown.locator(
        ":scope > .lf-thread-view > .lf-thread-reply-box > .lf-thread-reply leaf-text"
    )
    expect(reply).to_be_focused()
    page.keyboard.type(" more")
    preview = page.locator(".lf-margin-preview")
    if card == "open":
        for _ in range(10):
            page.keyboard.press("Tab")
            if not preview.evaluate("card => card.contains(document.activeElement)"):
                break
    else:
        close = page.locator(".lf-margin-preview-close")
        for _ in range(10):
            page.keyboard.press("Shift+Tab")
            if close.evaluate("close => close.matches(':focus')"):
                break
        page.keyboard.press("Enter")
        expect(preview).to_be_hidden()
    assert not preview.evaluate("card => card.contains(document.activeElement)")
    page_data_model.cmd_data_set(serve.page_dir, "review-patch", SEAT_DIFF)
    told(page)
    expect(shown).to_be_hidden()
    expect(box).to_have_js_property("value", "Half a thought more")
    box.focus()
    page.keyboard.press("ControlOrMeta+z")
    expect(box).to_have_js_property("value", "Half a thought")


def test_a_rewrite_written_in_a_diff_seat_comes_back_there_with_the_panel_chosen(
    browser, serve
):
    """A rewrite of the user's message, written in the seat a diff line gives its
    thread, comes back in that seat after a reload though the user chose the panel for
    threads: the seat shows the thread, so the rewrite's return fills its editor there
    rather than opening the thread where the choice says."""
    url, root = seated_thread(serve, "diff", 2)
    page = open_page(browser, url)
    resized(page, 1440, 900)
    threads_in_panel.choose(page)
    inline = page.locator(f'lf-diff .lf-page-thread[data-lf-thread="{root}"]')
    words = inline.locator(".lf-msg .lf-msg-text").first
    words.scroll_into_view_if_needed()
    words.dblclick()
    editor = inline.locator(".lf-msg-editor leaf-text")
    expect(editor).to_be_focused()
    page.keyboard.press("ControlOrMeta+End")
    page.keyboard.type(" Twice.")
    written = editor.evaluate("editor => editor.value")
    assert written.endswith(" Twice.")
    page.wait_for_function("navigation.transition === null")
    page.reload()
    wait_until_ready(page)
    expect(editor).to_be_focused()
    expect(editor).to_have_js_property("value", written)
    expect(page.locator(PANEL_THREAD)).to_have_count(0)


def test_a_rewrite_of_a_folded_message_in_a_diff_seat_comes_back_there(browser, serve):
    """A rewrite of the user's message, written in a diff line's seat after they opened
    the summary folding it, comes back in that seat after a reload though the user
    chose the panel for threads and the seat draws the summary folded again: the seat
    shows the thread, so the rewrite opens its fold rather than moving to the panel."""
    url, root = seated_thread(serve, "diff", 1)
    asked = append_agent_reply(serve.page_dir, root, "Which file goes first?")
    mine = append_user_reply(serve.page_dir, root, "The config, then.")
    last = append_agent_reply(serve.page_dir, root, "The config goes first.")
    append_user_reply(serve.page_dir, root, "Keep the latest in view.")
    summarize_thread(serve.page_dir, asked["id"], last["id"], "The config first.")
    page = open_page(browser, url)
    resized(page, 1440, 900)
    threads_in_panel.choose(page)
    inline = page.locator(f'lf-diff .lf-page-thread[data-lf-thread="{root}"]')
    toggle = inline.locator(".lf-summary-expand")
    toggle.scroll_into_view_if_needed()
    toggle.click()
    words = inline.locator(f'.lf-msg[data-lf-event="{mine["id"]}"] .lf-msg-text')
    words.dblclick()
    editor = inline.locator(".lf-msg-editor leaf-text")
    expect(editor).to_be_focused()
    page.keyboard.press("ControlOrMeta+End")
    page.keyboard.type(" Twice.")
    written = editor.evaluate("editor => editor.value")
    assert written.endswith(" Twice.")
    page.wait_for_function("navigation.transition === null")
    page.reload()
    wait_until_ready(page)
    expect(editor).to_be_focused()
    expect(editor).to_have_js_property("value", written)
    expect(page.locator(PANEL_THREAD)).to_have_count(0)


def test_resume_writing_a_reply_its_seat_still_draws_leaves_a_way_back(browser, serve):
    """Resume writing takes the user from where they read to the reply they left in a
    diff line's seat, though the seat stayed drawn all the while, and Back takes them
    back to where they read, as every trip Resume writing makes does
    (records/draft-resume.js)."""
    url, root = seated_thread(serve, "diff", 2)
    page = open_page(browser, url)
    resized(page, 1440, 900)
    page.evaluate("location.hash = '#title'")
    page.wait_for_function("navigation.transition === null")
    inline = page.locator(f'lf-diff .lf-page-thread[data-lf-thread="{root}"]')
    box = inline.locator(
        ":scope > .lf-thread-view > .lf-thread-reply-box > .lf-thread-reply leaf-text"
    )
    box.scroll_into_view_if_needed()
    write(box, "Half a thought")
    end = page.locator("p", has_text="Filler paragraph 39").last
    end.scroll_into_view_if_needed()
    end.click()
    expect(box).not_to_be_focused()
    scroll_settled(page)
    page.keyboard.press("g")
    page.keyboard.press("i")
    expect(box).to_be_focused()
    expect(end).not_to_be_in_viewport()
    page.wait_for_function("navigation.transition === null")
    page.go_back()
    expect(end).to_be_in_viewport()
    expect(box).not_to_be_focused()


# A patch whose 70th line stands well below the window while its top shows.
LONG_SEAT_DIFF = (
    "diff --git a/app.py b/app.py\n--- a/app.py\n+++ b/app.py\n@@ -0,0 +1,80 @@\n"
    + "".join(f"+line_{n} = {n}\n" for n in range(1, 81))
)


@pytest.mark.parametrize("focus_route", ["close", "marker"])
def test_a_user_on_a_thread_returning_to_the_diff_goes_with_it(
    browser, serve, focus_route
):
    """The user focuses the margin card's Close, or on the thread's margin marker,
    when the patch comes back and the thread takes its seat on the diff line again.
    The node they focused goes with the margin's copy of the thread; they land on
    the thread where it now stands, which the page brings into view from the diff's
    top, so the keys they press next act on a thread they can see."""
    url, root = seated_thread(
        serve,
        "diff",
        2,
        line=line_key("app.py", "new", "line_70 = 70"),
        patch=LONG_SEAT_DIFF,
    )
    page = open_page(browser, url)
    resized(page, 1440, 900)
    inline = page.locator(f'lf-diff .lf-page-thread[data-lf-thread="{root}"]')
    page_data_model.cmd_data_set(
        serve.page_dir,
        "review-patch",
        LONG_SEAT_DIFF.replace("line_70 = 70", "line_70 = 0"),
    )
    told(page)
    expect(inline).to_have_count(0)
    # Start at the file heading. Firefox won't scroll to the fixed marker
    # anchored to it, and the line the thread will return to is still far below.
    page.locator("lf-diff summary").scroll_into_view_if_needed()
    rendered(page)
    marker = page.locator('.lf-margin-marker[data-lf-kinds="comment"]')
    expect(marker).to_be_in_viewport()
    if focus_route == "close":
        marker.click()
        close = page.locator(".lf-margin-preview-close")
        close.focus()
        expect(close).to_be_focused()
    else:
        marker.focus()
        expect(marker).to_be_focused()
    # Without a scroll, the seat would stand below the window.
    expect(
        page.locator("""lf-diff [data-lf-datum-label='app.py · new line 70']""")
    ).not_to_be_in_viewport()
    page.evaluate(
        """() => {
          window.__focusMoves = [];
          document.addEventListener("focusin", (event) => {
            const target = event.target;
            window.__focusMoves.push({
              thread: target?.closest?.(".lf-page-thread")?.getAttribute("data-lf-thread") ?? null,
              inDiff: Boolean(target?.closest?.("lf-diff")),
            });
          }, true);
        }"""
    )
    page_data_model.cmd_data_set(serve.page_dir, "review-patch", LONG_SEAT_DIFF)
    told(page)
    expect(inline).to_have_count(1)
    expect(page.locator(".lf-margin-preview")).to_be_hidden()
    expect(inline).to_be_focused()
    expect(inline).to_be_in_viewport()
    moves = page.evaluate("() => window.__focusMoves")
    assert len(moves) == 1 and moves[0] == {"thread": root, "inDiff": True}, moves


@pytest.mark.parametrize(
    ("kind", "finish"),
    # Each seat once, and each way the written reply ends.
    [
        ("task", "send"),
        ("bounded", "send"),
        ("bounded-short", "send"),
        ("diff", "clear"),
        ("margin", "reload"),
    ],
)
def test_a_thread_resolved_while_its_reply_is_written_keeps_the_user_on_it(
    browser, serve, kind, finish
):
    """A page seat retains its native editor, words and caret through settlement."""
    if kind == "margin":
        url = serve(QUESTION_PAGE)
        root = panel_comment(serve.page_dir, "Keep discussing", {"element": "bracket"})
    else:
        url, root = seated_thread(serve, kind, 2)
    page = open_page(browser, url)
    if kind == "margin":
        resized(page, 1440, 900)
        page.locator('.lf-margin-marker[data-lf-kinds="comment"]').click()
    thread = page.locator(f'.lf-page-thread[data-lf-thread="{root}"]')
    box = thread.locator(
        ":scope > .lf-thread-view > .lf-thread-reply-box > .lf-thread-reply leaf-text"
    )
    box.scroll_into_view_if_needed()
    write(box, "Half a thought")
    box.evaluate("box => box.setSelectionRange(4, 4)")
    append_carried_log_record(
        serve.page_dir,
        {"kind": "resolve", "author": "agent", "agent": "Codex", "thread": root},
    )
    told(page)
    rendered(page)
    expect(box).to_be_visible()
    expect(box).to_be_focused()
    expect(box).to_have_js_property("value", "Half a thought")
    assert box.evaluate("box => [box.selectionStart, box.selectionEnd]") == [4, 4]
    if finish == "reload":
        page.reload()
        wait_until_ready(page)
        # The entry names the card's thread, and its unsent reply keeps the resolved
        # thread standing on the page, so the reload opens it directly beside its passage.
        card = page.locator(
            f'.lf-margin-preview .lf-page-thread[data-lf-thread="{root}"]'
        )
        card_reply = card.locator(
            ":scope > .lf-thread-view > .lf-thread-reply-box > .lf-thread-reply leaf-text"
        )
        expect(card_reply).to_be_visible()
        expect(card_reply).to_have_js_property("value", "Half a thought")
        settle = card.locator(":is(.lf-resolve, .lf-reopen)")
        expect(settle).to_have_accessible_name("Resolved by Codex · Reopen")
        with sending(page, "reopen the thread with the saved reply"):
            settle.click()
        round_trip(page)
        expect(card).not_to_have_attribute("data-lf-resolved", "")
        expect(card_reply).to_have_js_property("value", "Half a thought")
        return
    if finish == "clear":
        page.keyboard.press("ControlOrMeta+a")
        page.keyboard.press("Backspace")
        rendered(page)
        expect(box).to_be_visible()
        expect(box).to_be_focused()
        expect(box).to_have_js_property("value", "")
        assert box.evaluate("box => [box.selectionStart, box.selectionEnd]") == [0, 0]
        # A seat in the flow holds the resolution behind its notice while the thread is
        # on screen.
        notice = thread.locator(".lf-thread-news")
        expect(notice).to_have_text("1 new")
        expect_preview_words(notice, "Resolved")
        expect(thread).not_to_have_attribute("data-lf-resolved", "")
        return
    page.keyboard.type(" tr")
    expect(box).to_have_js_property("value", "Half tr a thought")
    expect(page.locator(PANEL)).not_to_have_attribute("data-lf-open", re.compile("."))
    with sending(page, "the reply"):
        thread.get_by_role("button", name="Send", exact=True).click()
    told(page)
    expect(thread).not_to_have_attribute("data-lf-resolved", "")
    expect(thread.locator(".lf-msg", has_text="Half tr a thought")).to_be_visible()


def test_an_agent_resolving_the_thread_the_user_is_on_waits_behind_its_notice(
    browser, serve
):
    """News in the thread the user stands on shows at once, but its resolution would
    fold the thread into the seat's closed Resolved disclosure and take them to its
    summary, out of the thread they were in. With nothing written in its box, the
    thread stays open with the user on it and "1 new" saying the resolution waits, and
    pressing the notice shows it, folding the thread into Resolved."""
    url, root = seated_thread(serve, "task", 2)
    page = open_page(browser, url)
    thread = page.locator(f'.lf-page-thread[data-lf-thread="{root}"]')
    thread.scroll_into_view_if_needed()
    thread.focus()
    expect(thread).to_be_focused()
    append_carried_log_record(
        serve.page_dir,
        {"kind": "resolve", "author": "agent", "agent": "Codex", "thread": root},
    )
    told(page)
    notice = thread.get_by_role("button", name="1 new", exact=True)
    expect_preview_words(notice, "Resolved")
    rendered(page)
    expect(thread).not_to_have_attribute("data-lf-resolved", "")
    expect(thread).to_be_visible()
    expect(thread).to_be_focused()

    notice.click()
    expect(page.locator(".lf-resolved-summary")).to_contain_text(
        "Resolved · Opening remark."
    )
    expect(thread).to_have_attribute("data-lf-resolved", "")
    expect(thread).to_be_hidden()


@pytest.mark.parametrize("kind", ["diff", "task"])
def test_a_resolution_folding_the_thread_a_user_scrolled_away_from_leaves_them_reading(
    browser, serve, kind
):
    """The user stands on a thread and scrolls away from it to read the page. A
    resolution from elsewhere shows at once, since nothing they see moves, and folds
    the thread into its seat's closed Resolved disclosure, putting focus on the
    summary; the page stays where they read rather than bringing the summary back."""
    url, root = seated_thread(serve, kind, 3)
    page = open_page(browser, url)
    thread = page.locator(f'.lf-page-thread[data-lf-thread="{root}"]')
    thread.scroll_into_view_if_needed()
    thread.focus()
    expect(thread).to_be_focused()
    page.evaluate(
        """node => document.scrollingElement.scrollBy({
          top: node.getBoundingClientRect().top - innerHeight - 400,
          behavior: 'instant'})""",
        thread.element_handle(),
    )
    scroll_settled(page)
    assert thread.bounding_box()["y"] > page.evaluate("innerHeight")
    before = page.evaluate("() => document.scrollingElement.scrollTop")
    append_carried_log_record(
        serve.page_dir,
        {"kind": "resolve", "author": "agent", "agent": "Codex", "thread": root},
    )
    told(page)
    expect(thread).to_be_hidden()
    expect(page.locator(".lf-resolved-summary")).to_be_focused()
    rendered(page)
    scroll_settled(page)
    after = page.evaluate("() => document.scrollingElement.scrollTop")
    assert after == pytest.approx(before, abs=1), f"the page moved {after - before}px"


def _seat_manifest(patch):
    return {
        "files": [
            {
                "path": "app.py",
                "patch": patch,
            }
        ]
    }


def _refused_file(serve, page):
    """The file's next patch describes another file, so its error box takes the place
    of the lines it had."""
    page_data_model.cmd_data_set(
        serve.page_dir,
        "review-patch",
        _seat_manifest(SEAT_DIFF.replace("app.py", "other.py")),
    )
    told(page)
    expect(page.locator("lf-diff .lf-error")).to_contain_text(
        "does not contain that one file"
    )
    consume_browser_errors(page, '<lf-diff id="patch"> failed: ')


def _refused_patch(serve, page):
    page_data_model.cmd_data_set(serve.page_dir, "review-patch", SEAT_DIFF + SEAT_DIFF)
    told(page)
    reported_browser_errors(
        page, 'leaf: <lf-diff id="patch"> failed: unified diff repeats file path app.py'
    )


@pytest.mark.parametrize(
    "change",
    [
        SEAT_DIFF_REWRITTEN,
        SEAT_DIFF.replace("app.py", "other.py"),
        _refused_file,
        lambda serve, page: page_data_model.cmd_data_clear(
            serve.page_dir, "review-patch"
        ),
        _refused_patch,
    ],
    ids=[
        "rewritten",
        "file-dropped",
        "file-refused",
        "source-cleared",
        "patch-refused",
    ],
)
def test_a_comment_being_written_on_a_diff_line_comes_back_beside_the_diff_with_the_user(
    browser, serve, change
):
    """The same drop one surface over: the comment box a diff seats on a line goes
    with its line. The draft stays about the line it was written on, so the
    box beside the diff, drawn afresh, takes up its words and caret, and the user with
    them in the task that took the line away, so they go on typing at the same caret. That holds wherever the line goes:
    rewritten, dropped with its file, behind its file's or the whole patch's failure,
    or with a source cleared. The field the box leaves blurs in Chromium as it goes, which
    changes nothing the user sees: the box stays open, and nothing is saved, sent or
    closed."""
    url = serve(
        leaf_page(
            "diff",
            f'<h1 id="title">Review</h1>{SEAT_FILLER}<lf-diff id="patch" '
            f'source="review-patch"></lf-diff>{SEAT_FILLER}',
        )
    )
    page_data_model.cmd_data_set(
        serve.page_dir,
        "review-patch",
        _seat_manifest(SEAT_DIFF) if change is _refused_file else SEAT_DIFF,
    )
    page = open_page(browser, url)
    line = page.locator(
        "lf-diff [data-line-type=\"change-addition\"][data-lf-datum-label='app.py · new line 1']"
    )
    line.scroll_into_view_if_needed()
    line.hover()
    page.get_by_role(
        "button", name="Comment on app.py · new line 1", exact=True
    ).click()
    box = page.locator(".lf-response-control")
    expect(
        page.locator("lf-diff .lf-diff-thread-outlet .lf-response-control")
    ).to_be_focused()
    write(box, "Half a thought")
    box.evaluate("box => box.setSelectionRange(4, 4)")
    drafts = stored_drafts(page)
    writes = watch_writes(page)
    watch_handover(box)
    if callable(change):
        change(serve, page)
    else:
        page_data_model.cmd_data_set(serve.page_dir, "review-patch", change)
    told(page)
    expect(page.locator("lf-diff .lf-diff-thread-outlet")).to_have_count(0)
    expect(box).to_be_focused()
    assert handed_over(page)
    expect(box).to_be_in_viewport()
    expect(box).to_have_js_property("value", "Half a thought")
    assert box.evaluate("box => [box.selectionStart, box.selectionEnd]") == [4, 4]
    expect(page.locator(".lf-anchored-comment-box-draft")).to_have_count(1)
    assert writes == []
    assert stored_drafts(page) == drafts
    page.keyboard.type(" tr")
    expect(box).to_have_js_property("value", "Half tr a thought")
    expect(box).to_be_focused()


def _files_manifest(*paths):
    """A manifest of `SEAT_DIFF`'s one change made to each of `paths`, in that order."""
    return {
        "files": [
            {"path": path, "patch": SEAT_DIFF.replace("app.py", path)} for path in paths
        ]
    }


def test_a_comment_being_written_on_a_diff_line_stays_there_as_the_line_moves(
    browser, serve
):
    """A fix further up the file moves the line the user is commenting on. The box stays
    under the line at its new number, and the user types on in it."""
    url = serve(
        leaf_page(
            "diff",
            f'<h1 id="title">Review</h1>{SEAT_FILLER}<lf-diff id="patch" '
            f'source="review-patch"></lf-diff>{SEAT_FILLER}',
        )
    )
    page_data_model.cmd_data_set(serve.page_dir, "review-patch", SEAT_DIFF)
    page = open_page(browser, url)
    page.get_by_role(
        "button", name="Comment on app.py · new line 1", exact=True
    ).click()
    box = page.locator("lf-diff .lf-diff-thread-outlet .lf-response-control")
    expect(box).to_be_focused()
    write(box, "Half a thought")
    box.evaluate("box => box.setSelectionRange(4, 4)")
    watch_blurs(box)
    kept = box.element_handle()
    page_data_model.cmd_data_set(
        serve.page_dir,
        "review-patch",
        SEAT_DIFF.replace("+1 @@\n", "+1,2 @@\n").replace(
            "+return", "+import app\n+return"
        ),
    )
    told(page)
    expect(
        page.locator("lf-diff .lf-diff-thread-outlet").locator(
            "xpath=preceding-sibling::*[1]"
        )
    ).to_contain_text('return "new"')
    expect(page.locator("[data-lf-datum-label='app.py · new line 2']")).to_have_text(
        'return "new"'
    )
    assert box.evaluate("(box, kept) => box === kept", kept)
    assert blurs(box) == 0
    page.keyboard.type(" tr")
    expect(box).to_have_js_property("value", "Half tr a thought")


@pytest.mark.parametrize(
    "change", ["files-reordered", "file-dropped", "source-cleared"]
)
def test_a_comment_being_written_on_a_diff_file_keeps_the_user_writing_across_a_new_patch(
    browser, serve, change
):
    """The comment box chosen onto a file's row with `s` stands in that file's outlet.
    A new patch that moves the file keeps the box in its seat, the same editor, which never blurs; one that drops the file or clears the source
    draws the box afresh beside the diff, which takes the user in the task that took
    the file away. Either way the
    user keeps their words, selection and focus, their undo history, and their next
    keys land there."""
    url = serve(
        leaf_page(
            "diff",
            f'<h1 id="title">Review</h1>{SEAT_FILLER}<lf-diff id="patch" '
            f'source="review-patch"></lf-diff>{SEAT_FILLER}',
        )
    )
    page_data_model.cmd_data_set(
        serve.page_dir, "review-patch", _files_manifest("app.py", "lib.py")
    )
    page = open_page(browser, url)
    choose_comment_target(page, 'lf-diff [data-lf-datum=\'["lib.py","file"]\']')
    box = page.locator(".lf-response-control")
    seated = page.locator(
        'lf-diff .lf-diff-file-thread-outlet[data-lf-thread-datum=\'["lib.py","file"]\']'
    )
    expect(seated.locator(".lf-response-control")).to_be_focused()
    page.keyboard.type("Keep this draft")
    page.keyboard.press("Shift+ArrowLeft")
    selection = box.evaluate("node => [node.selectionStart, node.selectionEnd]")
    watch_blurs(box)
    watch_handover(box)
    kept = box.element_handle()
    drafts = stored_drafts(page)
    writes = watch_writes(page)
    if change == "source-cleared":
        page_data_model.cmd_data_clear(serve.page_dir, "review-patch")
    else:
        paths = ("lib.py", "app.py") if change == "files-reordered" else ("app.py",)
        page_data_model.cmd_data_set(
            serve.page_dir, "review-patch", _files_manifest(*paths)
        )
    told(page)
    if change == "files-reordered":
        expect(page.locator("lf-diff .lf-diff-file").first).to_have_attribute(
            "data-lf-path", "lib.py"
        )
        expect(seated.locator(".lf-response-control")).to_be_focused()
    else:
        expect(seated).to_have_count(0)
    expect(box).to_be_focused()
    expect(box).to_be_in_viewport()
    expect(box).to_have_js_property("value", "Keep this draft")
    assert box.evaluate("node => [node.selectionStart, node.selectionEnd]") == selection
    if change == "files-reordered":
        assert box.evaluate("(node, kept) => node === kept", kept)
        assert blurs(box) == 0
    else:
        assert handed_over(page)
    # The field a move leaves blurs in Chromium, which changes nothing the user sees.
    expect(page.locator(".lf-anchored-comment-box-draft")).to_have_count(1)
    assert writes == []
    assert stored_drafts(page) == drafts
    # Nothing was typed after the patch, so an undo that changes the words reaches
    # back past the move: the history is the one typed into.
    page.keyboard.press("ControlOrMeta+z")
    expect(box).not_to_have_js_property("value", "Keep this draft")
    undone, start, end = box.evaluate(
        "node => [node.value, node.selectionStart, node.selectionEnd]"
    )
    page.keyboard.type(" a thought")
    expect(box).to_have_js_property(
        "value", f"{undone[:start]} a thought{undone[end:]}"
    )


def test_a_comment_resumed_where_its_outlet_is_hidden_stands_at_its_home(
    browser, serve
):
    """A comment kept on a diff's file comes back by Resume writing while the page hides
    the file's outlet, as a folded or inactive part would. The outlet still offers the
    box a place, but nobody would see it there, so the box stands at its home with the
    user in it and their words."""
    url = serve(
        leaf_page(
            "diff",
            f'<h1 id="title">Review</h1>{SEAT_FILLER}<lf-diff id="patch" '
            f'source="review-patch"></lf-diff>{SEAT_FILLER}',
        )
    )
    page_data_model.cmd_data_set(
        serve.page_dir, "review-patch", _files_manifest("app.py", "lib.py")
    )
    page = open_page(browser, url)
    choose_comment_target(page, 'lf-diff [data-lf-datum=\'["lib.py","file"]\']')
    box = page.locator(".lf-response-control")
    expect(page.locator("lf-diff .lf-response-control")).to_be_focused()
    page.keyboard.type("Keep this draft")
    page.keyboard.press("Escape")
    page.add_style_tag(
        content=".lf-diff-file-thread-outlet { display: none !important; }"
    )
    page.locator("body").focus()
    page.keyboard.press("g")
    page.keyboard.press("i")
    expect(box).to_be_focused()
    expect(box).to_have_js_property("value", "Keep this draft")
    expect(page.locator("lf-diff .lf-response-control")).to_have_count(0)


def test_a_file_coming_back_off_the_window_leaves_its_comment_box_where_the_user_writes(
    browser, serve
):
    """On a page that draws its own annotations, the comment box chosen onto a file's row
    goes to the floating panel's row when a new patch drops the file, and the user goes
    on writing there after scrolling the diff out of the window. The file coming back
    offers its outlet again, off the window: the box stays where the user writes, and
    the page holds still."""
    url = serve(
        leaf_page(
            "diff",
            f'<h1 id="title">Review</h1>{SEAT_FILLER}<lf-diff id="patch" '
            f'source="review-patch"></lf-diff>{SEAT_FILLER}',
        ).replace("<body>", '<body data-annotations="page">', 1)
    )
    page_data_model.cmd_data_set(
        serve.page_dir, "review-patch", _files_manifest("app.py", "lib.py")
    )
    page = open_page(browser, url)
    choose_comment_target(page, 'lf-diff [data-lf-datum=\'["lib.py","file"]\']')
    box = page.locator(".lf-response-control")
    seated = page.locator(
        'lf-diff .lf-diff-file-thread-outlet[data-lf-thread-datum=\'["lib.py","file"]\']'
    )
    expect(seated.locator(".lf-response-control")).to_be_focused()
    page.keyboard.type("Keep this draft")
    page_data_model.cmd_data_set(
        serve.page_dir, "review-patch", _files_manifest("app.py")
    )
    told(page)
    expect(seated).to_have_count(0)
    expect(page.locator(".lf-fp-response .lf-response-control")).to_be_focused()
    page.mouse.wheel(0, -100_000)
    scroll_settled(page)
    expect(page.locator("lf-diff")).not_to_be_in_viewport()
    page.keyboard.type(" and more")
    scrolled = page.evaluate("() => window.scrollY")
    page_data_model.cmd_data_set(
        serve.page_dir, "review-patch", _files_manifest("app.py", "lib.py")
    )
    told(page)
    expect(seated).to_have_count(1)
    expect(seated.locator(".lf-response-control")).to_have_count(0)
    expect(page.locator(".lf-fp-response .lf-response-control")).to_be_focused()
    expect(box).to_have_js_property("value", "Keep this draft and more")
    assert page.evaluate("() => window.scrollY") == scrolled


def test_a_comment_refused_in_a_file_s_outlet_comes_back_covered_by_its_refusal(
    browser, serve
):
    """A comment the log refuses comes back to the box in the file's outlet it was sent
    from, with the user in it and the refusal over its words. The first Enter there
    only lifts the refusal, as a key in any covered box does, and sends nothing; the
    next sends the words again."""
    url = serve(
        leaf_page(
            "diff",
            f'<h1 id="title">Review</h1>{SEAT_FILLER}<lf-diff id="patch" '
            f'source="review-patch"></lf-diff>{SEAT_FILLER}',
        )
    )
    page_data_model.cmd_data_set(
        serve.page_dir, "review-patch", _files_manifest("app.py", "lib.py")
    )
    page = open_page(browser, url)
    choose_comment_target(page, 'lf-diff [data-lf-datum=\'["lib.py","file"]\']')
    seated = page.locator(
        'lf-diff .lf-diff-file-thread-outlet[data-lf-thread-datum=\'["lib.py","file"]\']'
    )
    box = seated.locator(".lf-response-control")
    expect(box).to_be_focused()
    page.keyboard.type("Send this twice")
    comments = []

    def refuse(route):
        sent = route.request.post_data_json or {}
        if sent.get("kind") != "comment":
            return route.continue_()
        comments.append(sent["attempt"])
        route.fulfill(
            status=400,
            json={
                "ok": False,
                "attempt": sent["attempt"],
                "error": "refused before append",
                "final": True,
            },
        )

    page.route("**/api/event", refuse)
    page.keyboard.press("Enter")
    expect(box).to_have_js_property("value", "Send this twice")
    expect(box).to_be_focused()
    expect(seated.locator(".lf-compose-error")).to_be_visible()
    assert len(comments) == 1
    page.keyboard.press("Enter")
    expect(seated.locator(".lf-compose-error")).to_be_hidden()
    expect(box).to_have_js_property("value", "Send this twice")
    assert len(comments) == 1
    page.unroute("**/api/event", refuse)
    with page.expect_request(
        lambda request: (
            request.url.endswith("/api/event")
            and (request.post_data_json or {}).get("kind") == "comment"
        )
    ):
        page.keyboard.press("Enter")
    consume_browser_errors(page, http_error_console(400))


def test_an_image_still_uploading_as_its_comment_box_moves_joins_the_words_typed_since(
    browser, serve
):
    """An image the user pasted is still uploading when a new patch drops the file the
    comment box stands on. The upload belongs to the comment, not to the box that went:
    the box drawn afresh beside the diff holds it busy, as the first did, and the image
    lands there beside the words, so the draft the server keeps holds both and the
    user's next words join them."""
    url = serve(
        leaf_page(
            "diff",
            f'<h1 id="title">Review</h1>{SEAT_FILLER}<lf-diff id="patch" '
            f'source="review-patch"></lf-diff>{SEAT_FILLER}',
        )
    )
    page_data_model.cmd_data_set(
        serve.page_dir, "review-patch", _files_manifest("app.py", "lib.py")
    )
    page = open_page(browser, url)
    choose_comment_target(page, 'lf-diff [data-lf-datum=\'["lib.py","file"]\']')
    box = page.locator(".lf-response-control")
    seated = page.locator(
        'lf-diff .lf-diff-file-thread-outlet[data-lf-thread-datum=\'["lib.py","file"]\']'
    )
    expect(seated.locator(".lf-response-control")).to_be_focused()
    page.keyboard.type("Keep my draft")
    uploads = []
    page.route(
        lambda url: url.endswith("/api/media"), lambda route: uploads.append(route)
    )
    with page.expect_request(lambda request: request.url.endswith("/api/media")):
        dispatch_paste(box, solid_png(40, 30, (255, 128, 64)))
    expect(box).to_have_attribute("aria-busy", "true")
    page_data_model.cmd_data_set(
        serve.page_dir, "review-patch", _files_manifest("app.py")
    )
    told(page)
    expect(seated).to_have_count(0)
    expect(box).to_be_focused()
    # The box drawn afresh holds the upload, busy, and takes no words while it runs, as
    # the box the image was pasted in did.
    expect(box).to_have_attribute("aria-busy", "true")
    page.keyboard.type(" and more")
    expect(box).to_have_js_property("value", "Keep my draft")
    with page.expect_response(lambda response: response.url.endswith("/api/media")):
        uploads[0].continue_()
    expect(box).not_to_have_attribute("aria-busy", "true")
    expect(page.locator(".lf-compose-media-item")).to_have_count(1)
    expect(box).to_be_focused()
    page.keyboard.type(" and more")
    expect(box).to_have_js_property("value", "Keep my draft and more")
    [kept] = [d["text"] for d in stored_drafts(page).values()]
    assert kept.startswith("Keep my draft and more\n\n![Attached image](/media/"), kept


def test_a_comment_being_written_on_a_kept_datum_keeps_its_seat_as_its_data_reorders(
    browser, serve
):
    """A datum that keeps its identity across new values (`data-lf-identity`) keeps
    the comment box seated on it. A new value that reorders the data moves the datum
    with its outlet, and the box in it is the same editor: it never blurs, keeps its
    words, selection and focus, and brings its undo history."""
    page = open_page(browser, records_page(serve))
    first = RECORDS_RUN["cases"][0]["id"]
    case = page.locator(f'#review .test-case[data-lf-datum="{first}"]')
    choose_comment_target(page, f'#review .test-case[data-lf-datum="{first}"]')
    field = case.locator(".test-threads .lf-response-control")
    expect(field).to_be_focused()
    page.keyboard.type("Keep this draft while the case order changes")
    page.keyboard.press("Shift+ArrowLeft")
    selection = field.evaluate("node => [node.selectionStart, node.selectionEnd]")
    watch_blurs(field)
    page_data_model.cmd_data_set(
        serve.page_dir, "run", {"cases": RECORDS_RUN["cases"][::-1]}
    )
    told(page)
    expect(page.locator("#review .test-case").last).to_have_attribute(
        "data-lf-datum", first
    )
    expect(field).to_be_focused()
    expect(field).to_have_js_property(
        "value", "Keep this draft while the case order changes"
    )
    assert (
        field.evaluate("node => [node.selectionStart, node.selectionEnd]") == selection
    )
    assert blurs(field) == 0
    # The editor kept is the one typed into, so its undo history came with it.
    page.keyboard.press("ControlOrMeta+z")
    expect(field).not_to_have_js_property(
        "value", "Keep this draft while the case order changes"
    )
    # The newly revealed case replaces the one we left.
    second = RECORDS_RUN["cases"][1]["id"]
    next_case = page.locator(f'#review .test-case[data-lf-datum="{second}"]')
    public_api.reveal(next_case)
    expect(next_case).to_be_visible()
    expect(case).to_have_attribute("hidden", "until-found")


def test_a_comment_being_written_on_a_kept_datum_keeps_its_seat_under_the_panel_s_row(
    browser, serve
):
    """News leaves the comment box the user is typing in seated in its datum's
    outlet while the outlet's foot stands under the floating panel's row and the field
    stands clear of the row."""
    url = serve(
        leaf_page(
            "Cases mid-page",
            f"<h1>Review the cases</h1>{SEAT_FILLER}<section>{REVIEW}</section>"
            f"{SEAT_FILLER}",
        ),
        packages=(*EXAMPLE_PACKAGES, RECORDS),
    )
    page_data_model.cmd_data_set(serve.page_dir, "run", RECORDS_RUN)
    page = open_page(browser, url)
    resized(page, 390, 760)
    case = page.locator("#review .test-case:not([hidden])")
    choose_comment_target(page, "#review .test-case:not([hidden])")
    field = case.locator(".test-threads .lf-response-control")
    expect(field).to_be_focused()
    page.keyboard.type("Keep the return route")
    rendered(page)
    places = """(field, panel) => {
      const outlet = field.closest('.test-threads').getBoundingClientRect();
      const row = document.querySelector(panel).getBoundingClientRect();
      return {field: field.getBoundingClientRect().bottom,
        outlet: outlet.bottom, row: row.top};
    }"""
    at = field.evaluate(places, PANEL)
    # The row's top falls midway between the field's foot and the outlet's.
    gap = (at["outlet"] - at["field"]) / 2
    page.mouse.move(195, 300)
    before = page.evaluate("scrollY")
    page.mouse.wheel(0, at["outlet"] - at["row"] - gap)
    page.wait_for_function("y => scrollY !== y", arg=before)
    scroll_settled(page)
    at = field.evaluate(places, PANEL)
    assert at["field"] <= at["row"] < at["outlet"], at
    case.locator(".test-threads").evaluate(
        """outlet => {
          window.lfSeatLeft = 0;
          new MutationObserver((records) => {
            for (const record of records)
              for (const node of record.removedNodes)
                if (node.classList?.contains('lf-anchored-comment-box')) window.lfSeatLeft++;
          }).observe(outlet, {childList: true});
        }"""
    )
    title = "The run list keeps its return route"
    page_data_model.cmd_data_set(
        serve.page_dir,
        "run",
        {
            "cases": [
                RECORDS_RUN["cases"][0] | {"title": title},
                *RECORDS_RUN["cases"][1:],
            ]
        },
    )
    told(page)
    expect(case.locator("h3")).to_have_text(title)
    rendered(page)
    assert page.evaluate("window.lfSeatLeft") == 0, "the comment box left its seat"
    expect(field).to_be_focused()
    expect(field).to_have_js_property("value", "Keep the return route")


@pytest.mark.parametrize("engine", ["browser", "firefox_browser", "webkit_browser"])
def test_a_reply_written_in_a_widget_that_fails_stays_where_the_user_can_send_it(
    request, serve, engine
):
    """A widget whose code throws while the user writes a reply in a thread it seats
    gives way to its failure view, and the thread moves to the margin with the words
    the user wrote, which they can still send."""
    url = records_page(serve)
    browser = request.getfixturevalue(engine)
    first = RECORDS_RUN["cases"][0]
    root = append_carried_log_record(
        serve.page_dir,
        {
            "kind": "comment",
            "author": "user",
            "revision": 1,
            "text": "Does this case cover the return route?",
            "anchor": {
                "element": "review",
                "datum": first["id"],
                "source": "run",
                "identity": first["id"],
            },
        },
    )["id"]
    page = open_page(browser, url)
    seated = page.locator(f'#review .lf-page-thread[data-lf-thread="{root}"]')
    words = "Not yet, it needs the return route too."
    write(seated.locator("leaf-text"), words)
    page_data_model.cmd_data_set(
        serve.page_dir,
        "run",
        {"cases": [first | {"title": "Cannot be drawn"}, *RECORDS_RUN["cases"][1:]]},
    )
    told(page)
    expect(page.locator("#review")).to_have_attribute("data-lf-failed", "")
    expect(seated).to_have_count(0)
    card = page.locator(f'.lf-margin-preview .lf-page-thread[data-lf-thread="{root}"]')
    reply = card.locator("leaf-text")
    expect(reply).to_have_js_property("value", words)
    expect(reply).to_be_focused()
    # The case the thread is on leaves the document with the widget's drawing, which the
    # words watch lets take the words off the screen until the margin card draws them,
    # as it does on a slow machine and reports up to the send (words_watch.js).
    failed = "a case can't be drawn"
    moved = {"code": "words-left-screen", "words": words}

    def allowed():
        problems = take_browser_errors(page)
        assert all(is_problem(p, failed) or is_problem(p, moved) for p in problems), (
            shown(problems)
        )

    await_browser_errors(page, lambda found: any(is_problem(p, failed) for p in found))
    allowed()
    with sending(page, "the reply written in the failed widget"):
        page.keyboard.press("ControlOrMeta+Enter")
    sent = events_model.read_events(serve.page_dir)[-1]
    assert (sent["kind"], sent["parent"], sent["text"]) == ("reply", root, words)
    allowed()


@pytest.mark.parametrize("native_move", [True, False])
def test_the_comment_box_keeps_the_user_typing_as_it_takes_its_seat_again(
    browser, serve, native_move
):
    """Folding a file through its summary hides the draft; reopening keeps its
    words available on the diff line, with and without native retained moves."""
    url = serve(
        leaf_page(
            "diff",
            f'<h1 id="title">Review</h1><lf-diff id="patch" source="review-patch">'
            f"</lf-diff>{SEAT_FILLER}",
        )
    )
    page_data_model.cmd_data_set(serve.page_dir, "review-patch", SEAT_DIFF)
    page = open_page(browser, url)
    if not native_move:
        page.evaluate("() => { Element.prototype.moveBefore = undefined; }")
    line = page.locator(
        "lf-diff [data-line-type=\"change-addition\"][data-lf-datum-label='app.py · new line 1']"
    )
    comment = page.get_by_role(
        "button", name="Comment on app.py · new line 1", exact=True
    )
    line.hover()
    comment.click()
    seated = page.locator("lf-diff .lf-diff-thread-outlet .lf-response-control")
    expect(seated).to_be_focused()
    box = page.locator(".lf-response-control")
    write(box, "Half a thought")
    summary = page.locator("lf-diff .lf-diff-file > details > summary").first
    summary.click()
    expect(seated).to_have_count(0)
    expect(box).to_be_hidden()
    summary.click()
    line.hover()
    comment.click()
    expect(box).to_have_js_property("value", "Half a thought")
    expect(seated).to_be_focused()
    page.keyboard.type(" more")
    expect(seated).to_have_js_property("value", "Half a thought more")


def test_a_thread_on_a_diff_line_follows_its_file_to_the_margin_and_back(
    serve, browser
):
    """A diff seats a thread on a line only while the line's file is open. Folding the
    file changes no data, so the diff says that what it holds moved (`lf-layout`) and
    Leaf asks it for its seats again: the thread goes to the margin, where the user
    still reaches it, and takes its seat on the line again as the file opens. A thread
    left seated would stand inside the closed file, with no entry in the margin."""
    url, root = seated_thread(serve, "diff", 2)
    page = open_page(browser, url)
    resized(page, 1440, 900)
    inline = page.locator(f'lf-diff .lf-page-thread[data-lf-thread="{root}"]')
    entry = page.locator('.lf-margin-marker[data-lf-kinds~="comment"]')
    expect(inline).to_be_visible()
    expect(entry).to_have_count(0)
    summary = page.locator("lf-diff .lf-diff-file > details > summary").first
    summary.click()
    expect(inline).to_have_count(0)
    expect(entry).to_have_count(1)
    summary.click()
    expect(inline).to_be_visible()
    expect(entry).to_have_count(0)


def test_a_thread_read_in_a_seat_opens_nowhere_once_the_user_has_left_its_file(
    serve, browser
):
    """A seat holds its thread while its widget draws it, and has no close of its own,
    so a walk that put the user in a diff line's thread leaves nothing open once they
    have moved on. Folding the file later takes the thread to the margin and opens it
    in no view: the floating panel coming up on a thread the user left long ago would
    take the window from what they are doing."""
    url, root = seated_thread(serve, "diff", 2)
    page = open_page(browser, url)
    resized(page, 1440, 900)
    inline = page.locator(f'lf-diff .lf-page-thread[data-lf-thread="{root}"]')
    page.keyboard.press("Shift+t")
    expect(inline).to_be_focused()
    page.locator("#title").click()
    summary = page.locator("lf-diff .lf-diff-file > details > summary").first
    summary.click()
    expect(inline).to_have_count(0)
    expect(page.locator('.lf-margin-marker[data-lf-kinds~="comment"]')).to_have_count(1)
    rendered(page)
    expect(page.locator(PANEL_THREAD)).to_have_count(0)
    expect(page.locator(".lf-margin-preview")).to_be_hidden()


@pytest.mark.parametrize("engine", ["browser", "firefox_browser"])
@pytest.mark.parametrize("written", ["comment", "reply"])
def test_a_box_written_in_a_widget_taken_off_the_page_keeps_its_words_and_the_user(
    request, serve, engine, written
):
    """A script takes the whole diff off the page while the user writes in a box seated
    in it: the comment box on one of its lines, or the reply box of a thread seated
    there. A widget releases a node it removes itself when its `ThreadSeat` unmounts, but
    nothing tells a widget it is about to go, so Leaf returns the editor as it sees the
    widget leave: the comment box to the page's own place for it, the reply to its
    thread's view in the panel. Either way the user goes on typing in it at the same
    caret, the task after the removal already finds them there rather than on the
    page, where the next letters would run page commands, and the server holds the
    words as the draft another tab or a reload finds."""
    if written == "comment":
        url = serve(
            leaf_page(
                "diff",
                f'<h1 id="title">Review</h1>{SEAT_FILLER}<lf-diff id="patch" '
                f'source="review-patch"></lf-diff>{SEAT_FILLER}',
            )
        )
        page_data_model.cmd_data_set(serve.page_dir, "review-patch", SEAT_DIFF)
        page = open_page(request.getfixturevalue(engine), url)
        resized(page, 1440, 900)
        line = page.locator(
            'lf-diff [data-line-type="change-addition"]'
            '[data-lf-datum-label="app.py · new line 1"]'
        )
        line.scroll_into_view_if_needed()
        line.hover()
        page.get_by_role(
            "button", name="Comment on app.py · new line 1", exact=True
        ).click()
        box = page.locator("lf-diff .lf-diff-thread-outlet .lf-response-control")
        returned = page.locator(".lf-response-control")
    else:
        url, root = seated_thread(serve, "diff", 2)
        page = open_page(request.getfixturevalue(engine), url)
        resized(page, 1440, 900)
        box = page.locator(
            f'lf-diff .lf-page-thread[data-lf-thread="{root}"] '
            "> .lf-thread-view > .lf-thread-reply-box > .lf-thread-reply leaf-text"
        )
        box.scroll_into_view_if_needed()
        returned = page.locator(PANEL_REPLY)
    write(box, "Half a thought")
    box.evaluate("box => box.setSelectionRange(4, 4)")
    expect(box).to_be_focused()
    # The removal takes the editor out of the document, and focus with it. The next
    # task is the first in which a key could arrive.
    left = page.evaluate(
        """() => {
          document.querySelector('#patch').remove();
          const onThePage = () => document.activeElement === document.body;
          const dropped = onThePage();
          return new Promise((resolve) =>
            setTimeout(() => resolve({dropped, stranded: onThePage()})));
        }"""
    )
    assert left == {"dropped": True, "stranded": False}
    expect(page.locator("lf-diff")).to_have_count(0)
    expect(returned).to_be_focused()
    expect(returned).to_have_js_property("value", "Half a thought")
    assert returned.evaluate("box => [box.selectionStart, box.selectionEnd]") == [4, 4]
    page.keyboard.type(" tr")
    expect(returned).to_have_js_property("value", "Half tr a thought")
    expect(returned).to_be_focused()
    assert [draft["text"] for draft in stored_drafts(page).values()] == [
        "Half tr a thought"
    ]


def test_a_comment_sent_from_a_diff_line_lands_the_user_on_the_thread_it_started(
    browser, serve
):
    """A comment sent from the box a diff seats on a line leaves the user on the thread
    their send started, which the line's outlet draws where the box stood."""
    url = serve(
        leaf_page(
            "diff",
            f'<h1 id="title">Review</h1>{SEAT_FILLER}<lf-diff id="patch" '
            f'source="review-patch"></lf-diff>{SEAT_FILLER}',
        )
    )
    page_data_model.cmd_data_set(serve.page_dir, "review-patch", SEAT_DIFF)
    page = open_page(browser, url)
    line = page.locator(
        "lf-diff [data-line-type=\"change-addition\"][data-lf-datum-label='app.py · new line 1']"
    )
    line.scroll_into_view_if_needed()
    line.hover()
    page.get_by_role(
        "button", name="Comment on app.py · new line 1", exact=True
    ).click()
    box = page.locator("lf-diff .lf-diff-thread-outlet .lf-response-control")
    expect(box).to_be_focused()
    write(box, "Rename this before it ships.")
    box.press("Enter")
    thread = page.locator("lf-diff .lf-diff-thread-outlet .lf-page-thread")
    expect(thread).to_have_count(1)
    expect(thread).to_be_focused()
