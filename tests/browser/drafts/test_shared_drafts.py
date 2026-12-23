"""Drafts shared between tabs through the page's server: one appended event per
attempt, edit generations, settlement, a server out of reach, and a draft outliving its
tab."""

from collections import defaultdict
from urllib.parse import urlsplit

import pytest
from interact_support import append_carried_log_record, wait_for
from playwright.sync_api import expect
from render_cases_interaction import QUESTION_PAGE, SEATED_QUESTION_PAGE
from render_cases_navigation import JOURNEY_V1, compose
from render_harness import (
    LONG_PAGE,
    CutOff,
    _traffic,
    _until,
    consume_browser_errors,
    drafts_on_server,
    expect_panel_says,
    expect_preview_words,
    heard_draft,
    heard_draft_settled,
    held_stale,
    hide_and_show,
    hold_routes,
    holding,
    http_error_console,
    let_window_focus_go,
    open_page,
    open_threads,
    page_comment,
    post_event,
    press_draft_control,
    refuse,
    resized,
    restarting,
    round_trip,
    stored_draft,
    stored_draft_settled,
    stored_draft_text,
    stored_drafts,
    told,
    until_draft_settled,
    write,
    write_draft_elsewhere,
)

from browser.drafts import (
    cancel_draft,
    choose_comment_target,
)
from browser.threads import seated_reply
from leaf.log import event_log as events_model
from leaf.serving.drafts import DRAFTS
from leaf.source.render_probes import wait_until_ready
from leaf_dev.browser import devtools
from leaf_dev.example_data import named_source

pytestmark = pytest.mark.shifts_unsurveyed


# The box most of these tests share between tabs: the reply to a thread a widget seats,
# which stands in every tab that shows the thread and holds one draft.
SEAT_THREAD = "seat-thread"
SEAT_DRAFT = f"reply:{SEAT_THREAD}"


def seated_reply_page(serve):
    """Serve a page with one thread seated in a widget, and return its URL."""
    url = serve(SEATED_QUESTION_PAGE)
    append_carried_log_record(
        serve.page_dir,
        {
            "kind": "comment",
            "id": SEAT_THREAD,
            "author": "user",
            "revision": 1,
            "anchor": {"element": "jobs"},
            "text": "Which job should come first?",
        },
    )
    return url


def seat_reply(page):
    """The row the seated thread's reply is written in."""
    return page.locator(
        seated_reply(f'#jobs .lf-page-thread[data-lf-thread="{SEAT_THREAD}"]')
    )


def refuse_draft_writes(page):
    """Refuse this tab's draft writes, as a server out of reach would, until the test
    unroutes them: the words stay in the tab until a write gets through."""
    page.route("**/api/draft", refuse)


def test_a_draft_another_tab_writes_waits_behind_threads_notice(
    browser, serve, one_user
):
    """While Threads stands open, a draft another tab writes joins Drafts behind the
    notice that holds new threads, so the rows the user reads stay where they are, and
    the notice's press draws it."""
    url = serve(LONG_PAGE)
    first = open_page(browser, url, context=one_user)
    second = open_page(browser, url, context=one_user)
    choose_comment_target(first, "#p9")
    write(first.locator(".lf-response-control"), "About the ninth paragraph.")
    first.keyboard.press("Escape")
    open_threads(first)
    rows = first.locator(".lf-fp-draft")
    expect(rows).to_have_count(1)

    choose_comment_target(second, "#p3")
    write(second.locator(".lf-response-control"), "About the third.")
    second.keyboard.press("Escape")
    notice = first.locator(".lf-fp-joined .lf-thread-news")
    expect_preview_words(notice, "1 new draft")
    expect(rows).to_have_count(1)

    notice.click()
    expect(rows).to_have_count(2)
    expect(notice).to_have_count(0)


def test_a_comment_another_tab_puts_away_stands_in_this_tab_s_margin(
    browser, serve, one_user
):
    """A comment written on a passage in another tab and put away stands in this tab's
    margin too, by the passage it is about. On this page nothing draws the draft until
    placement has placed it (records/thread/anchor-placement.js, `followed`), so its
    arrival alone has to place it."""
    url = serve(named_source("review-a-plan"))
    first = open_page(browser, url, context=one_user)
    second = open_page(browser, url, context=one_user)
    entry = first.locator('[data-lf-margin-for="plan-lede"] .lf-margin-marker')
    expect(entry).to_have_count(0)

    choose_comment_target(second, "#plan-lede")
    write(second.locator(".lf-response-control"), "A comment from the other tab.")
    second.keyboard.press("Escape")
    expect(
        second.locator('[data-lf-margin-for="plan-lede"] .lf-margin-marker')
    ).to_have_count(1)
    expect(entry).to_have_count(1)


def test_another_tab_s_save_keeps_the_writer_on_the_draft(window_focus_browser, serve):
    """Another tab's save of the shared edit closes this tab's open editor, and the user
    who was writing in it finds themselves on the draft, on its Edit, as they come back,
    rather than on the page: leaving the window for the other tab isn't leaving the
    editor."""
    url = serve(JOURNEY_V1)
    context = window_focus_browser.new_context(
        viewport={"width": 1200, "height": 900}, color_scheme="light"
    )
    first = context.new_page()
    first.goto(url)
    wait_until_ready(first)
    let_window_focus_go(first)
    first_draft = first.locator("#draft-ops")
    first_draft.locator('[data-lf-draft-action="edit"]').click()
    text = "Words the second tab saves."
    write(first_draft.locator("leaf-text"), text)
    expect(first_draft.locator("leaf-text")).to_be_focused()

    second = context.new_page()
    second.goto(url)
    wait_until_ready(second)
    second.bring_to_front()
    first.wait_for_function("() => !document.hasFocus()", polling=50)
    # The second tab opens on the edit the first holds in the user's store.
    second_draft = second.locator("#draft-ops")
    expect(second_draft.locator("leaf-text")).to_have_js_property("value", text)
    press_draft_control(second, "save", "draft-ops")
    round_trip(second)
    expect(first_draft.locator("leaf-text")).to_have_count(0)

    first.bring_to_front()
    first.wait_for_function("() => document.hasFocus()")
    expect(first_draft).to_be_focused()


def test_one_shared_draft_edit_appends_one_action_across_tabs(browser, serve, one_user):
    """The widget's local busy flag is not the shared edit's ownership boundary."""
    url = serve(JOURNEY_V1)
    first = open_page(browser, url, context=one_user)
    second = open_page(browser, url, context=one_user)
    first_draft = first.locator("#draft-ops")
    second_draft = second.locator("#draft-ops")
    first_draft.locator('[data-lf-draft-action="edit"]').click()
    second_draft.locator('[data-lf-draft-action="edit"]').click()
    text = "One absolute edit from the shared draft generation."
    write(first_draft.locator("leaf-text"), text)
    expect(second_draft.locator("leaf-text")).to_have_js_property("value", text)

    held = []
    first.route("**/api/event", lambda route: held.append(route))
    press_draft_control(first, "save", "draft-ops")
    holding(first, held, 1, "the first draft edit")
    press_draft_control(second, "save", "draft-ops")
    round_trip(second)

    held[0].continue_()
    first.unroute("**/api/event")
    round_trip(first)
    edits = [
        event
        for event in events_model.read_events(serve.page_dir)
        if event["kind"] == "action" and event["verb"] == "edit"
    ]
    assert [event["detail"]["value"] for event in edits] == [text]
    assert edits[0]["attempt"]
    assert _traffic(first).sends == _traffic(second).sends == 1
    expect(second_draft.locator("leaf-text")).to_have_count(0)
    assert stored_draft_settled(second, "widget:edit:draft-ops")


def test_one_shared_added_option_has_one_action_payload_across_tabs(
    browser, serve, one_user
):
    """A draft attempt owns its actions' details as well as its visible words.

    Both tabs send while their selection differs from the one the generation
    recorded. Both can submit the one shared add-option generation: its `add` is one
    event by attempt, and the pick behind it comes from the generation's recorded choice
    rather than from each tab's own selection, so the two tabs send one pick.
    """
    url = serve(QUESTION_PAGE)
    first = open_page(browser, url, context=one_user)
    second = open_page(browser, url, context=one_user)

    # A pick from elsewhere, such as an agent's, reaches these tabs as the group's
    # state rather than as their own choice. The draft is born while it stands, so that
    # selection is the state the generation records.
    def pick_elsewhere(value, answered):
        posted = post_event(
            first,
            url.rsplit("/versions/", 1)[0] + "/api/event",
            data={
                "kind": "action",
                "revision": 1,
                "widget": "jobs",
                "verb": "choose",
                "detail": {"value": value},
                "answered": answered,
            },
        )
        assert posted.ok, posted.text()

    pick_elsewhere(["job-mounts"], True)
    expect(first.locator("#job-mounts")).to_have_attribute("selected", "")
    text = "Use a heated camera sleeve"
    write(first.locator("#jobs .lf-another leaf-text"), text)
    expect(second.locator("#jobs .lf-another leaf-text")).to_have_js_property(
        "value", text
    )
    # The generation holds that selection now, so when the pick is taken back, each
    # tab's own selection follows the state: neither shows it chosen when it sends.
    pick_elsewhere([], False)
    expect(first.locator("#job-mounts")).not_to_have_attribute("selected", "")
    expect(second.locator("#job-mounts")).not_to_have_attribute("selected", "")
    earlier = len(events_model.read_events(serve.page_dir))

    held = []
    first.route("**/api/event", lambda route: held.append(route))
    first.locator("#jobs .lf-another").get_by_role(
        "button", name="Add and select option", exact=True
    ).click()
    holding(first, held, 1, "the first added option")

    second.locator("#jobs .lf-another").get_by_role(
        "button", name="Add and select option", exact=True
    ).click()
    round_trip(second)
    held_detail = held[0].request.post_data_json["detail"]
    # The pick queues behind the held `add`, so the route comes off before the `add`
    # goes on and nothing sent after it is caught.
    first.unroute("**/api/event")
    for route in held:
        route.continue_()
    round_trip(first)
    # Both picks carry the option only the generation recorded.
    moves = [
        event
        for event in events_model.read_events(serve.page_dir)[earlier:]
        if event.get("kind") == "action" and event.get("widget") == "jobs"
    ]
    adds = [event["detail"] for event in moves if event["verb"] == "add"]
    assert adds == [held_detail]
    picks = {
        tuple(event["detail"]["value"]) for event in moves if event["verb"] == "choose"
    }
    assert picks == {("job-mounts", held_detail["option"])}
    # Each tab sent the generation's `add` and its pick once.
    assert _traffic(first).sends == _traffic(second).sends == 2


def test_a_general_comment_appends_one_event_across_tabs(browser, serve, one_user):
    """Both tabs may POST the shared generation; its attempt appends it once."""
    url = serve(LONG_PAGE)
    first = open_page(browser, url, context=one_user)
    second = open_page(browser, url, context=one_user)
    raw = "One general comment, however many tabs show its draft."
    write(page_comment(first), raw)
    expect(page_comment(second)).to_have_js_property("value", raw)

    held = []
    first.route("**/api/event", lambda route: held.append(route))
    first.locator(".lf-fp-send").click()
    holding(first, held, 1, "the first general send")
    second.locator(".lf-fp-send").click()
    round_trip(second)

    held[0].continue_()
    first.unroute("**/api/event")
    round_trip(first)
    roots = [
        event
        for event in events_model.read_events(serve.page_dir)
        if event["kind"] == "comment"
    ]
    assert [event["text"] for event in roots] == [raw]
    assert roots[0]["attempt"]
    assert _traffic(first).sends == _traffic(second).sends == 1


def test_words_sent_while_the_server_refuses_drafts_settle_when_it_answers(
    browser, serve, one_user
):
    """Generations written and sent while no draft write gets through each send once,
    and settle when the server answers again, over the predecessor it held."""
    url = serve(LONG_PAGE)
    shared = open_page(browser, url, context=one_user)
    local = open_page(browser, url, context=one_user)
    predecessor = "The predecessor the server holds while the local tab can't write."
    first = "The first comment sent while no draft write gets through."
    second = "The second comment sent the same way."
    write(page_comment(shared), predecessor)
    expect(page_comment(local)).to_have_js_property("value", predecessor)
    refuse_draft_writes(local)

    write(page_comment(local), first)
    local.locator(".lf-fp-send").click()
    round_trip(local)
    expect(page_comment(local)).to_have_js_property("value", "")
    write(page_comment(local), second)
    expect(local.locator(".lf-fp-send")).to_have_attribute("aria-disabled", "false")
    local.locator(".lf-fp-send").click()
    _until(local, lambda traffic: traffic.sends == 2, "sent the second generation")
    round_trip(local)
    assert stored_draft_text(shared, "general") == predecessor

    comments = [
        event
        for event in events_model.read_events(serve.page_dir)
        if event["kind"] == "comment"
    ]
    assert [event["text"] for event in comments] == [first, second]
    assert len({event["attempt"] for event in comments}) == 2
    local.unroute("**/api/draft")
    until_draft_settled(local, "general")
    expect(page_comment(shared)).to_have_js_property("value", "")


def test_a_stale_question_reply_cannot_append_across_tabs(browser, serve, one_user):
    """A tab that missed another's send of the generation it shows sends it once more,
    and the log, which knows the attempt, appends nothing."""
    url = seated_reply_page(serve)
    first = open_page(browser, url, context=one_user)
    second = open_page(browser, url, context=one_user)
    first_say = seat_reply(first)
    second_say = seat_reply(second)
    raw = "  Keep one exact first answer.  "
    write(first_say.locator("leaf-text"), raw)
    expect(second_say.locator("leaf-text")).to_have_js_property("value", raw)
    # The second tab hears neither the log nor the drafts from here on.
    cut = CutOff().hold(second)

    held = []
    first.route("**/api/event", lambda route: held.append(route))
    first_say.get_by_role("button", name="Send", exact=True).click()
    holding(first, held, 1, "the first answer")

    held[0].continue_()
    first.unroute("**/api/event")
    round_trip(first)
    until_draft_settled(first, SEAT_DRAFT)
    expect(second_say.locator("leaf-text")).to_have_js_property("value", raw)
    second_send = second_say.get_by_role("button", name="Send", exact=True)
    expect(second_send).to_have_attribute("aria-disabled", "false")
    second_send.click()
    expect(second_say.locator("leaf-text")).to_have_js_property("value", "")
    round_trip(second)
    cut.restore()

    roots = [
        event
        for event in events_model.read_events(serve.page_dir)
        if event["kind"] == "reply"
    ]
    assert [(event["parent"], event["text"]) for event in roots] == [(SEAT_THREAD, raw)]


def test_a_question_reply_appends_one_event_across_tabs(browser, serve, one_user):
    """Both inline views may POST the shared reply; its attempt appends it once."""
    url = serve(SEATED_QUESTION_PAGE)
    root = append_carried_log_record(
        serve.page_dir,
        {
            "kind": "comment",
            "author": "user",
            "revision": 1,
            "anchor": {"element": "jobs"},
            "text": "Which job should come first?",
        },
    )
    first = open_page(browser, url, context=one_user)
    second = open_page(browser, url, context=one_user)
    selector = f'#jobs .lf-page-thread[data-lf-thread="{root["id"]}"]'
    first_thread = first.locator(selector)
    second_thread = second.locator(selector)
    raw = "  The camera, then the mounting work.  "
    write(first_thread.locator("leaf-text"), raw)
    expect(second_thread.locator("leaf-text")).to_have_js_property("value", raw)

    held = []
    first.route("**/api/event", lambda route: held.append(route))
    first_thread.get_by_role("button", name="Send", exact=True).click()
    holding(first, held, 1, "the first reply")
    second_thread.get_by_role("button", name="Send", exact=True).click()
    round_trip(second)

    held[0].continue_()
    first.unroute("**/api/event")
    round_trip(first)
    replies = [
        event
        for event in events_model.read_events(serve.page_dir)
        if event["kind"] == "reply"
    ]
    assert [(event["parent"], event["text"]) for event in replies] == [
        (root["id"], raw)
    ]
    assert _traffic(first).sends == _traffic(second).sends == 1


@pytest.mark.parametrize("newer", [None, "A newer thought must survive."])
def test_a_late_refusal_cannot_restore_an_attempt_another_tab_settled(
    browser, serve, one_user, newer
):
    """A final answer belongs to one execution; the accepted log owns the draft."""
    url = seated_reply_page(serve)
    first = open_page(browser, url, context=one_user)
    second = open_page(browser, url, context=one_user)
    first_say = seat_reply(first)
    second_say = seat_reply(second)
    raw = "The shared generation one tab will accept."
    write(first_say.locator("leaf-text"), raw)
    expect(second_say.locator("leaf-text")).to_have_js_property("value", raw)

    with (
        hold_routes(first, "**/api/event") as held_event,
        hold_routes(first, "**/api/state*") as held_state,
    ):
        first_say.get_by_role("button", name="Send", exact=True).click()
        holding(first, held_event, 1, "the first tab's answer")
        attempt = held_event[0].request.post_data_json["attempt"]

        second_say.get_by_role("button", name="Send", exact=True).click()
        round_trip(second)
        expect(first_say.locator("leaf-text")).to_have_js_property("value", "")
        # Its state read held, the first tab hears the settlement from the drafts read
        # the same look starts, so the refusal waits for that read.
        heard_draft_settled(first, SEAT_DRAFT)
        holding(first, held_state, 1, "the accepted attempt's state read")
        if newer is not None:
            write(first_say.locator("leaf-text"), newer)

        with first.expect_response(lambda response: "/api/event" in response.url):
            held_event.pop(0).fulfill(
                status=400,
                json={
                    "ok": False,
                    "final": True,
                    "attempt": attempt,
                    "error": "the earlier execution was refused",
                },
            )
        expect_panel_says(first, "Reply not saved")
        consume_browser_errors(first, http_error_console(400))
        expect(first_say.locator("leaf-text")).to_have_js_property("value", newer or "")

        held_state.pop(0).continue_()
        first.unroute("**/api/state*")
        round_trip(first)
        expect(first_say.locator("leaf-text")).to_have_js_property("value", newer or "")


def test_a_question_can_send_when_the_server_refuses_draft_writes(browser, serve):
    """A server out of reach costs the draft its copy elsewhere, not the live box's
    Send action."""
    page = open_page(browser, seated_reply_page(serve))
    refuse_draft_writes(page)
    say = seat_reply(page)
    raw = "  Send even though this draft cannot reach the server.  "
    write(say.locator("leaf-text"), raw)
    say.get_by_role("button", name="Send", exact=True).click()
    _until(page, lambda t: t.sends == 1, "sent the live unsaved answer")
    round_trip(page)
    roots = [
        event
        for event in events_model.read_events(serve.page_dir)
        if event["kind"] == "reply"
    ]
    assert [event["text"] for event in roots] == [raw]


def test_an_older_settlement_cannot_erase_a_newer_unsaved_edit(
    browser, serve, one_user
):
    """Words the server hasn't taken outrank its news that their predecessor was sent."""
    url = seated_reply_page(serve)
    other = open_page(browser, url, context=one_user)
    old = "The older saved answer."
    other_say = seat_reply(other)
    write(other_say.locator("leaf-text"), old)

    local = open_page(browser, url, context=one_user)
    refuse_draft_writes(local)
    local_say = seat_reply(local)
    expect(local_say.locator("leaf-text")).to_have_js_property("value", old)
    newer = "The newer local answer the server hasn't taken."
    write(local_say.locator("leaf-text"), "A first unsaved edit on the same branch.")
    write(local_say.locator("leaf-text"), newer)
    expect(other_say.locator("leaf-text")).to_have_js_property("value", old)

    other_say.get_by_role("button", name="Send", exact=True).click()
    round_trip(other)
    until_draft_settled(other, SEAT_DRAFT)
    told(local)
    expect(local_say.locator("leaf-text")).to_have_js_property("value", newer)

    local_say.get_by_role("button", name="Send", exact=True).click()
    _until(local, lambda t: t.sends == 1, "sent the unsaved newer answer")
    round_trip(local)
    roots = [
        event
        for event in events_model.read_events(serve.page_dir)
        if event["kind"] == "reply"
    ]
    assert [event["text"] for event in roots] == [old, newer]
    assert len({event["attempt"] for event in roots}) == 2


def test_an_accepted_unsaved_branch_cannot_settle_a_newer_shared_generation(
    browser, serve, one_user
):
    """A send whose words never reached the server settles them only over the
    generation it replaced, so words another tab wrote meanwhile stand."""
    url = seated_reply_page(serve)
    older = open_page(browser, url, context=held_stale(one_user))
    refuse_draft_writes(older)
    newer_tab = open_page(browser, url, context=one_user)
    older_say = seat_reply(older)
    newer_say = seat_reply(newer_tab)
    old = "The older unsaved answer already in flight."
    newer = "The newer saved answer survives the older response."
    write(older_say.locator("leaf-text"), old)

    held = []
    older.route("**/api/event", lambda route: held.append(route))
    older_say.get_by_role("button", name="Send", exact=True).click()
    holding(older, held, 1, "the unsaved send")
    write(newer_say.locator("leaf-text"), newer)
    assert stored_draft_text(newer_tab, SEAT_DRAFT) == newer
    newer_tab.close()

    held[0].continue_()
    older.unroute("**/api/event")
    round_trip(older)
    # The send settles its generation over the none the server held of it as this tab
    # knew it, which the server, holding the newer words, refuses and answers with them.
    older.unroute("**/api/draft")
    restored = seat_reply(older).locator("leaf-text")
    expect(restored).to_have_js_property("value", newer)
    assert stored_draft_text(older, SEAT_DRAFT) == newer
    roots = [
        event
        for event in events_model.read_events(serve.page_dir)
        if event["kind"] == "reply"
    ]
    assert [event["text"] for event in roots] == [old]


def test_unsaved_words_join_another_tab_s_later_words_in_every_tab(
    browser, serve, one_user
):
    """Words the server never took, met by a generation another tab wrote there, are
    words the user may still want: the draft becomes both in every tab, the later words
    first."""
    url = seated_reply_page(serve)
    local = open_page(browser, url, context=one_user)
    refuse_draft_writes(local)
    shared = open_page(browser, url, context=one_user)
    local_say = seat_reply(local)
    shared_say = seat_reply(shared)
    old = "The local write failed before the server held anything."
    newer = "The later saved generation."
    write(local_say.locator("leaf-text"), old)
    write(shared_say.locator("leaf-text"), newer)
    assert stored_draft_text(shared, SEAT_DRAFT) == newer
    local.unroute("**/api/draft")

    both = f"{newer}\n\n{old}"
    expect(local_say.locator("leaf-text")).to_have_js_property("value", both)
    expect(shared_say.locator("leaf-text")).to_have_js_property("value", both)
    assert stored_draft_text(local, SEAT_DRAFT) == both


def test_words_another_tab_writes_leave_the_caret_where_it_stood(
    browser, serve, one_user
):
    """Words another tab writes into the draft a box shows arrive around the user's
    caret: the selection keeps its place in the words it stood among, as SOUL.md keeps
    the editing position through changes around it, and words added at its edge stay
    outside it. One over words another tab replaced stands as a caret after what
    replaced them, where the next key types beside them."""
    page = open_page(browser, seated_reply_page(serve), context=one_user)
    box = seat_reply(page).locator("leaf-text")
    write(box, "Fit the bracket.")
    wait_for(
        lambda: stored_draft_text(page, SEAT_DRAFT),
        lambda text: text == "Fit the bracket.",
        failure="the server never took the box's words",
    )
    box.evaluate("box => box.setSelectionRange(8, 16)")
    write_draft_elsewhere(page, SEAT_DRAFT, "Fit the bracket. Then the cable.")
    expect(box).to_have_js_property("value", "Fit the bracket. Then the cable.")
    assert box.evaluate("box => [box.selectionStart, box.selectionEnd]") == [8, 16]
    expect(box).to_be_focused()

    box.evaluate("box => box.setSelectionRange(4, 15)")
    write_draft_elsewhere(page, SEAT_DRAFT, "Fit a clamp. Then the cable.")
    expect(box).to_have_js_property("value", "Fit a clamp. Then the cable.")
    assert box.evaluate("box => [box.selectionStart, box.selectionEnd]") == [11, 11]
    page.keyboard.type("s")
    expect(box).to_have_js_property("value", "Fit a clamps. Then the cable.")


# Chromium composes through an EditContext where CodeMirror takes one, as it does on
# Android, and through the DOM elsewhere.
ANDROID = (
    "Mozilla/5.0 (Linux; Android 15; Pixel 9) AppleWebKit/537.36 "
    "(KHTML, like Gecko) Chrome/153.0.0.0 Mobile Safari/537.36"
)


@pytest.mark.parametrize("agent", [None, ANDROID], ids=["dom", "editcontext"])
def test_words_another_tab_writes_leave_an_input_method_composing(
    browser, serve, one_user, agent
):
    """Words another tab adds at the end of the draft while an input method composes
    in the box leave the composition going where it stood: its next words replace the
    ones it had composed rather than joining them, and its commit lands there. Any
    other change ends the composition and loses no word around it, as when another tab
    takes the composed words out or replaces the draft outright."""
    context = browser.new_context(user_agent=agent) if agent else one_user
    page = open_page(browser, seated_reply_page(serve), context=context)
    box = seat_reply(page).locator("leaf-text")
    write(box, "Fit the bracket.")
    box.evaluate("box => box.setSelectionRange(4, 4)")
    ime = devtools(page)

    def compose(text):
        ime.send(
            "Input.imeSetComposition",
            {"text": text, "selectionStart": len(text), "selectionEnd": len(text)},
        )

    compose("にほ")
    # The other tab heard the words being composed, as this tab saves each step.
    wait_for(
        lambda: stored_draft_text(page, SEAT_DRAFT),
        lambda text: text == "Fit にほthe bracket.",
        failure="the server never took the composing words",
    )
    write_draft_elsewhere(page, SEAT_DRAFT, "Fit にほthe bracket. Then the cable.")
    expect(box).to_have_js_property("value", "Fit にほthe bracket. Then the cable.")
    compose("にほん")
    expect(box).to_have_js_property("value", "Fit にほんthe bracket. Then the cable.")
    ime.send("Input.insertText", {"text": "日本"})
    expect(box).to_have_js_property("value", "Fit 日本the bracket. Then the cable.")

    compose("にほ")
    wait_for(
        lambda: stored_draft_text(page, SEAT_DRAFT),
        lambda text: text == "Fit 日本にほthe bracket. Then the cable.",
        failure="the server never took the composing words",
    )
    write_draft_elsewhere(page, SEAT_DRAFT, "Fit 日本the bracket. Then the cable.")
    expect(box).to_have_js_property("value", "Fit 日本the bracket. Then the cable.")
    ime.send("Input.insertText", {"text": "二"})
    expect(box).to_have_js_property("value", "Fit 日本二the bracket. Then the cable.")

    compose("に")
    write_draft_elsewhere(page, SEAT_DRAFT, "Replaced.")
    expect(box).to_have_js_property("value", "Replaced.")
    ime.send("Input.insertText", {"text": "二"})
    expect(box).to_have_js_property("value", "Replaced二.")


def test_a_stale_tab_sends_what_it_shows_and_the_newer_words_stay_a_draft(
    browser, serve, one_user
):
    """A tab that missed another's later words sends the words on its screen, and the
    later words stay the draft in both tabs."""
    url = seated_reply_page(serve)
    stale_held = held_stale(one_user)
    stale = open_page(browser, url, context=stale_held)
    current = open_page(browser, url, context=one_user)
    stale_say = seat_reply(stale)
    current_say = seat_reply(current)
    old = "The stale tab's older generation."
    newer = "The newer shared generation."
    write(stale_say.locator("leaf-text"), old)
    expect(current_say.locator("leaf-text")).to_have_js_property("value", old)
    write(current_say.locator("leaf-text"), newer)
    expect(stale_say.locator("leaf-text")).to_have_js_property("value", old)
    assert stored_draft_text(current, SEAT_DRAFT) == newer

    stale_say.get_by_role("button", name="Send", exact=True).click()
    round_trip(stale)
    expect(stale_say.locator("leaf-text")).to_have_js_property("value", newer)
    stale_held.restore()
    expect(current_say.locator("leaf-text")).to_have_js_property("value", newer)
    assert stored_draft_text(current, SEAT_DRAFT) == newer
    assert [
        event["text"]
        for event in events_model.read_events(serve.page_dir)
        if event["kind"] == "reply"
    ] == [old]


def test_a_stale_cancel_cannot_settle_a_newer_durable_generation(
    browser, serve, one_user
):
    """A discard settles only the generation the server holds as the tab knew it."""
    url = serve(JOURNEY_V1)
    stale = open_page(browser, url, context=held_stale(one_user))
    current = open_page(browser, url, context=one_user)
    stale_draft = stale.locator("#draft-ops")
    current_draft = current.locator("#draft-ops")
    stale_draft.locator('[data-lf-draft-action="edit"]').click()
    current_draft.locator('[data-lf-draft-action="edit"]').click()
    old = "The older edit visible in the stale tab."
    newer = "The newer edit the server now holds."
    write(stale_draft.locator("leaf-text"), old)
    expect(current_draft.locator("leaf-text")).to_have_js_property("value", old)
    write(current_draft.locator("leaf-text"), newer)
    expect(stale_draft.locator("leaf-text")).to_have_js_property("value", old)
    assert stored_draft_text(current, "widget:edit:draft-ops") == newer

    cancel_draft(stale)
    expect(current_draft.locator("leaf-text")).to_have_js_property("value", newer)
    assert stored_draft_text(current, "widget:edit:draft-ops") == newer
    stale_draft.locator('[data-lf-draft-action="edit"]').click()
    expect(stale_draft.locator("leaf-text")).to_have_js_property("value", newer)


def test_a_lost_save_answer_cannot_bring_cancelled_words_back(browser, serve, one_user):
    """The retry of a saved draft whose answer was lost can reach the server after
    another tab discarded it and began a new draft in its place."""
    url = serve(JOURNEY_V1)
    stale_reads = held_stale(one_user)
    stale = open_page(browser, url, context=stale_reads)
    current = open_page(browser, url, context=one_user)
    stale_draft = stale.locator("#draft-ops")
    current_draft = current.locator("#draft-ops")
    stale_draft.locator('[data-lf-draft-action="edit"]').click()
    current_draft.locator('[data-lf-draft-action="edit"]').click()
    field = stale_draft.locator("leaf-text")
    original = "The edit the other tab will discard."
    writes = []

    # Firefox takes the words as two edits, the removal of the source and then the
    # words (`write`), so its first save holds no words and goes through.
    def hold_saves_of_original(route):
        if route.request.post_data_json["record"].get("text") == original:
            writes.append(route)
        else:
            route.continue_()

    stale.route("**/api/draft", hold_saves_of_original)
    write(field, original)
    holding(stale, writes, 1, "the save whose answer goes missing")
    first = writes.pop()
    assert first.fetch().json()["written"]
    attempt = first.request.post_data_json["record"]["attempt"]
    with stale.expect_event("requestfailed"):
        refuse(first)
    expect(current_draft.locator("leaf-text")).to_have_js_property("value", original)

    cancel_draft(current)
    until_draft_settled(current, "widget:edit:draft-ops")
    newer = "A new edit in the other tab."
    write_draft_elsewhere(current, "widget:edit:draft-ops", newer)
    sentinel = "A reply in the same drafts reading as the new edit."
    write_draft_elsewhere(current, "reply:sentinel", sentinel)

    stale_reads.restore()
    holding(stale, writes, 1, "the retry of the cancelled save")
    assert writes[0].request.post_data_json["record"]["attempt"] == attempt
    heard_draft(stale, "reply:sentinel", sentinel)
    expect(field).to_have_js_property("value", original)
    retry = writes.pop()
    answer = retry.fetch()
    assert answer.json()["record"]["text"] == newer

    latest = "Words saved after the server answered the retry."
    write_draft_elsewhere(current, "widget:edit:draft-ops", latest)
    sentinel = "The stale tab read the latest draft before it heard the retry answer."
    write_draft_elsewhere(current, "reply:sentinel", sentinel)
    heard_draft(stale, "reply:sentinel", sentinel)
    retry.fulfill(response=answer)
    heard_draft(stale, "widget:edit:draft-ops", latest)
    assert stored_draft_text(current, "widget:edit:draft-ops") == latest
    expect(field).to_have_js_property("value", latest)


def test_the_log_taking_an_older_attempt_leaves_a_newer_generation_standing(
    browser, serve, one_user
):
    """An older attempt reaching the log settles nothing written after it."""
    url = seated_reply_page(serve)
    stale_held = held_stale(one_user)
    stale = open_page(browser, url, context=stale_held)
    current = open_page(browser, url, context=one_user)
    stale_say = seat_reply(stale)
    current_say = seat_reply(current)
    old = "The accepted generation the stale tab still shows."
    newer = "The newer generation written before the older one was accepted."
    write(stale_say.locator("leaf-text"), old)
    expect(current_say.locator("leaf-text")).to_have_js_property("value", old)
    old_record = stored_draft(stale, SEAT_DRAFT)
    assert old_record is not None
    old_attempt = old_record["attempt"]
    write(current_say.locator("leaf-text"), newer)
    expect(stale_say.locator("leaf-text")).to_have_js_property("value", old)

    append_carried_log_record(
        serve.page_dir,
        {
            "kind": "reply",
            "author": "user",
            "revision": 1,
            "parent": SEAT_THREAD,
            "text": old,
            "attempt": old_attempt,
        },
    )
    # Lifted with the older attempt in the log and the older generation still shown,
    # the one arrangement that asks anything: the tab hears the log and the drafts
    # together, and keeps the newer words.
    stale_held.restore()
    told(stale)
    assert stored_draft_text(current, SEAT_DRAFT) == newer
    expect(stale_say.locator("leaf-text")).to_have_js_property("value", newer)
    expect(current_say.locator("leaf-text")).to_have_js_property("value", newer)


def test_a_sent_draft_does_not_return_in_another_tab(browser, serve, one_user):
    """Settlement is the server's as it admits the send, so a tab opened after it
    is handed no words."""
    url = seated_reply_page(serve)
    first = open_page(browser, url, context=one_user)
    raw = "A sent draft must not return."
    say = seat_reply(first)
    write(say.locator("leaf-text"), raw)
    say.get_by_role("button", name="Send", exact=True).click()
    round_trip(first)
    until_draft_settled(first, SEAT_DRAFT)

    again = open_page(browser, url, context=one_user)
    # The anchored comment box is still open — a seat that can hold keeps it — so the claim is
    # about what it opens with: a settled draft is words the next tab must not be handed.
    expect(seat_reply(again).locator("leaf-text")).to_have_js_property("value", "")
    roots = [
        event
        for event in events_model.read_events(serve.page_dir)
        if event["kind"] == "reply"
    ]
    assert [event["text"] for event in roots] == [raw]


def test_an_intentional_later_identical_reply_gets_a_fresh_attempt(browser, serve):
    """Identity follows the edit generation, never content or a time window."""
    url = serve(SEATED_QUESTION_PAGE)
    root = append_carried_log_record(
        serve.page_dir,
        {
            "kind": "comment",
            "author": "user",
            "revision": 1,
            "anchor": {"element": "jobs"},
            "text": "Repeat the confirmation if it remains true.",
        },
    )
    page = open_page(browser, url)
    thread = page.locator(f'#jobs .lf-page-thread[data-lf-thread="{root["id"]}"]')
    text = "Still true."
    for _ in range(2):
        write(thread.locator("leaf-text"), text)
        thread.get_by_role("button", name="Send", exact=True).click()
        round_trip(page)
        expect(thread.locator("leaf-text")).to_have_js_property("value", "")

    replies = [
        event
        for event in events_model.read_events(serve.page_dir)
        if event["kind"] == "reply"
    ]
    assert [event["text"] for event in replies] == [text, text]
    assert len({event["attempt"] for event in replies}) == 2


def test_an_unsent_draft_outlives_the_tab_it_was_typed_in(browser, serve, one_user):
    """The one gesture the tab-local store lost a draft to, and it is the ordinary one:
    every round's reply hands the URL over again, so a page's tabs accumulate and the
    one holding a half-written sentence is as likely to be shut as any other."""
    url = serve(LONG_PAGE)
    page = open_page(browser, url, context=one_user)
    typed = "Half a thought, and then the tab went."
    write(page_comment(page), typed)
    page.close()

    again = open_page(browser, url, context=one_user)
    expect(page_comment(again)).to_have_js_property("value", typed)


def test_writing_place_syncs_across_tabs_without_clobbering_carets(
    browser, serve, one_user
):
    """Writing places live in a shared cross-tab store: another tab sees a newly edited
    draft and its caret live, moving the caret in an earlier draft there does not
    overwrite the newer tab's entry, and discarding in one tab updates Resume writing in
    the other."""
    url = serve(JOURNEY_V1)
    caret = "field => [field.selectionStart, field.selectionEnd]"
    comment_ctx = 'comment:[["element","p-filler"]]'
    first = open_page(browser, url, context=one_user)
    second = open_page(browser, url, context=one_user)

    second.bring_to_front()
    write(page_comment(second), "Page comment in second")
    for _ in range(5):
        second.keyboard.press("ArrowLeft")
    second.locator("h1").click()

    first.bring_to_front()
    heard_draft(first, "general", "Page comment in second")
    choose_comment_target(first, "#p-filler")
    first_box = first.locator(".lf-response-control")
    write(first_box, "Alpha beta gamma")
    for _ in range(12):
        first.keyboard.press("ArrowLeft")
    assert first_box.evaluate(caret) == [4, 4]
    first.keyboard.press("Escape")

    second.bring_to_front()
    heard_draft(second, comment_ctx, "Alpha beta gamma")
    second.keyboard.press("g")
    second.keyboard.press("i")
    second_box = second.locator(".lf-response-control")
    expect(second_box).to_be_focused()
    assert second_box.evaluate(caret) == [4, 4]
    second.keyboard.press("Escape")

    # Moving the caret in second's earlier page draft updates it in place without
    # dropping first's newer comment entry from lf-writing-place.
    page_comment(second).click()
    second.keyboard.press("ArrowLeft")
    reopened = open_page(browser, url, context=one_user)
    reopened.locator("h1").click()
    reopened.keyboard.press("g")
    reopened.keyboard.press("i")
    reopened_box = reopened.locator(".lf-response-control")
    expect(reopened_box).to_be_focused()
    expect(reopened_box).to_have_js_property("value", "Alpha beta gamma")
    assert reopened_box.evaluate(caret) == [4, 4]
    reopened.close()

    # Discarding an lf-draft edit in first drops it across tabs so g i in second falls
    # back to the earlier comment draft instead of reopening the discarded editor.
    first.bring_to_front()
    first.locator('#draft-ops [data-lf-draft-action="edit"]').click()
    write(first.locator("#draft-ops leaf-text"), "Unsent draft edit.")
    second.bring_to_front()
    heard_draft(second, "widget:edit:draft-ops", "Unsent draft edit.")
    first.bring_to_front()
    cancel_draft(first)
    second.bring_to_front()
    heard_draft_settled(second, "widget:edit:draft-ops")
    second.locator("h1").click()
    second.keyboard.press("g")
    second.keyboard.press("i")
    expect(second_box).to_be_focused()
    assert second_box.evaluate(caret) == [4, 4]
    expect(second.locator("#draft-ops leaf-text")).to_have_count(0)


def _open_box(page, box):
    """Open the `box` the user writes in on the question page's one thread and its
    page, with the caret in it, and return its field: the comment box on a passage,
    the thread's reply, or a rewrite of the user's own message."""
    if box == "comment":
        compose(page, "#mounts-p")
        return page.locator(".lf-response-control")
    page.locator('.lf-margin-marker[data-lf-kinds="comment"]').click()
    card = page.locator(".lf-margin-preview")
    if box == "reply":
        field = card.locator(".lf-comment-box leaf-text")
    else:
        card.locator(".lf-msg-text").dblclick()
        field = card.locator(".lf-msg-editor leaf-text")
        page.keyboard.press("ControlOrMeta+a")
    expect(field).to_be_focused()
    return field


def _close_box(page, box, field):
    """Close the box as the user puts it away with its words: Escape out of the bar or
    the rewrite, and out of the reply and then its card."""
    page.keyboard.press("Escape")
    if box == "reply":
        page.keyboard.press("Escape")
        expect(page.locator(".lf-margin-preview")).to_be_hidden()
    expect(field).to_be_hidden()


@pytest.mark.parametrize("box", ["comment", "reply", "rewrite"])
def test_a_save_no_write_carries_outlives_the_box_it_was_typed_in(
    browser, serve, one_user, box
):
    """The page, not the box, owes the server the words: once the box closes, leaving
    still asks first, the page still resends them as it goes, and a look that reaches
    the server still takes them."""
    page = open_page(
        browser,
        serve(
            QUESTION_PAGE,
            events=[
                {
                    "kind": "comment",
                    "author": "user",
                    "revision": 1,
                    "anchor": {"element": "bracket"},
                    "text": "Fit the north bracket.",
                }
            ],
        ),
        context=one_user,
    )
    field = _open_box(page, box)
    words = "Fit the south bracket instead."
    tries, resends = [], []

    def refused(route):
        body = route.request.post_data_json
        if body["record"].get("text") == words:
            # A resend as the page goes names the words' own generation among those it
            # sent unanswered; a write from the page that stays names only the server's.
            (resends if body["record"]["attempt"] in body["expect"] else tries).append(
                body["context"]
            )
        refuse(route)

    page.route("**/api/draft", refused)
    page.keyboard.type(words)
    holding(page, tries, 1, "a save of the words")
    _close_box(page, box, field)
    holding(page, tries, len(tries) + 1, "a save of the words after the box closed")
    leaving_asks = "() => !dispatchEvent(new Event('beforeunload', {cancelable: true}))"
    page.wait_for_function(leaving_asks)

    page.evaluate("dispatchEvent(new PageTransitionEvent('pagehide'))")
    holding(page, resends, 1, "the resend as the page goes")

    page.unroute("**/api/draft")
    wait_for(
        lambda: stored_draft_text(page, tries[0]),
        lambda text: text == words,
        failure=lambda: f"the server never took the words of {tries[0]}",
    )
    page.wait_for_function(f"() => !({leaving_asks})()")


def test_words_typed_while_a_write_is_out_survive_the_page_going_away(
    browser, serve, one_user
):
    """Leaving a page cancels the draft write still out, often before `pagehide`, while
    the server takes that write all the same. The resend the page sends as it goes
    named only the generation before it, so the server refused the newest words and
    a reload mid-sentence came back without the last keystrokes. The resend now names
    every write this page sent since it last heard an answer."""
    url = serve(LONG_PAGE)
    page = open_page(browser, url, context=one_user)
    box = page_comment(page)
    write(box, "Fit the south bracket.")
    assert stored_draft_text(page, "general") == "Fit the south bracket."

    # News of the accepted write can start an ordinary retry before pagehide.
    # Leave the tab unaware of that write until it resends the latest words.
    deafen(page)
    held, says = [], defaultdict(list)

    def hold(route):
        held.append(route)
        says[_says(route)].append(route)

    page.route("**/api/draft", hold)
    page.keyboard.insert_text(" O")
    holding(page, held, 1, "the write still out")
    page.keyboard.type("r the east.")
    # The server takes the write, and the page hears it fail, as leaving does.
    out = held[0]
    assert out.fetch().json()["record"]["text"] == "Fit the south bracket. O"
    refuse(out)
    page.evaluate("dispatchEvent(new PageTransitionEvent('pagehide'))")
    words = "Fit the south bracket. Or the east."
    holding(page, says[f"resent {words}"], 1, "the resend as the page goes away")
    # The page's clock may have sent the words again first, naming only the generation
    # the page last heard of, which the server refuses.
    for route in held[1:]:
        _land(route)

    assert drafts_on_server(page)["general"]["text"] == words


@pytest.mark.parametrize("lands", ["before another tab's", "after this tab's next"])
def test_a_save_nobody_answered_puts_no_words_over_later_ones(
    browser, serve, one_user, lands
):
    """A save whose answer is lost can reach the server at once or late. The tab names it
    in its next save. Where another tab wrote over it meanwhile, that names only a
    generation gone from the server, and the draft becomes both tabs' words. Where it
    lands after the next save, the server turns it away."""
    url = serve(LONG_PAGE)
    page = open_page(browser, url, context=one_user)
    box = page_comment(page)
    first, words = "Fit the south", "Fit the south bracket."
    with hold_routes(page, "**/api/draft") as held:
        write(box, first)
        holding(page, held, 1, "the first save")
        save = held[0].request
        if lands.startswith("before"):
            page.request.post(save.url, data=save.post_data_json)
            written = drafts_on_server(page)["general"]
            write_draft_elsewhere(page, "general", "And the north one.", over=written)
        for route in held:
            refuse(route)
        held.clear()
    page.keyboard.insert_text(" bracket.")
    kept = words if lands.startswith("after") else f"And the north one.\n\n{words}"
    expect(box).to_have_js_property("value", kept)
    assert stored_draft_text(page, "general") == kept
    if lands.startswith("after"):
        late = page.request.post(save.url, data=save.post_data_json)
        assert late.json()["written"] is False
        assert drafts_on_server(page)["general"]["text"] == kept


def _says(route):
    """What a held write of the page comment's draft says: its words, marked as a
    page's resend as it goes where it names more generations than one."""
    body = route.request.post_data_json
    words = body["record"].get("text")
    return f"resent {words}" if len(body["expect"]) > 1 else words


def _reload_while_writing(page, before_reload=lambda: None):
    """Type "Kept" after the "K" the page comment's box holds, and reload while the
    write of "Ke" is out. The page resends "Kept" as it goes, which a Chromium page's
    routes don't see, so the resend reaches the server after the reload is served "K".
    Every draft write and every read of the drafts is held until the test lands it, so
    the reload hears what the server holds only through its writes' answers. Returns
    the held writes, in the order the pages sent them and by what each says (`_says`),
    and the held reads."""
    write(page_comment(page), "K")
    assert stored_draft_text(page, "general") == "K"
    writes, says, reads = [], defaultdict(list), []

    def hold(route):
        writes.append(route)
        says[_says(route)].append(route)

    page.route("**/api/draft", hold)
    page.route("**/api/drafts", lambda route: reads.append(route))
    page.keyboard.type("ept")
    holding(page, says["Ke"], 1, "the write of Ke")
    before_reload()
    with restarting(page):
        page.reload()
    return writes, says, reads


def _land(route):
    """Let a held request reach the server, then hand the page its answer."""
    route.fulfill(response=route.fetch())


def _land_in_order(page, writes, reads):
    """End the write that was out as the page left, as leaving does, then land the
    reload's writes one after another, and let its reads through after them."""
    refuse(writes.pop(0))
    page.unroute("**/api/draft")
    page.unroute("**/api/drafts")
    for route in writes:
        _land(route)
    for route in reads:
        route.continue_()


def _send_cut_short(page):
    """Send the page comment's words, holding the send until the test refuses it as
    the reload that follows cuts it short; returns the held send."""
    sends = []
    page.route("**/api/event", lambda route: sends.append(route))
    page.locator(".lf-fp-send").click()
    holding(page, sends, 1, "the send")
    page.unroute("**/api/event")
    return sends


def _type_on_arrival(page, words):
    """Add `words` at the caret of the page comment's box, where the user stands as
    they arrive, as one input, so the reload writes them in one generation, and return
    the box."""
    field = page.locator('.lf-fp-field leaf-text[name="comment"]')
    expect(field).to_be_focused()
    page.keyboard.insert_text(words)
    return field


def test_words_typed_on_a_reload_stand_over_the_resend_of_the_page_it_left(
    chromium_browser, serve
):
    """A reload can be served its drafts before the page it replaced has sent the last
    words typed there, which that page resends as it goes. The reload starts from the
    words that page held and counts its writes as its own, so the words typed after
    the reload stand, though the resend reaches the server before them. Chromium's
    routes don't see the resend, which this order rests on; Firefox's hold it, and
    tests/journeys/drafts/test_shared_drafts.py,
    `test_words_typed_on_a_reload_stand_however_late_the_page_it_left_writes`, orders
    it there."""
    page = open_page(chromium_browser, serve(LONG_PAGE))
    writes, _, reads = _reload_while_writing(page)
    wait_for(
        lambda: drafts_on_server(page)["general"]["text"],
        lambda text: text == "Kept",
        failure=lambda: "the resend never reached the server",
    )
    field = _type_on_arrival(page, " words")

    _land_in_order(page, writes, reads)
    assert stored_draft_text(page, "general") == "Kept words"
    expect(field).to_have_js_property("value", "Kept words")


def test_words_typed_on_a_reload_stand_over_a_write_taken_as_it_was_served(
    browser, serve, one_user
):
    """A reload asks for its document before the page it replaces goes away, so that
    page can hear the server take its last write after the reload was served the
    drafts from before it. The reload starts from that page's copy, newer than what it
    was served, so it shows the words typed before it, and the words typed on arrival
    go on after them."""
    page = open_page(browser, serve(LONG_PAGE), context=one_user)
    write(page_comment(page), "K")
    assert stored_draft_text(page, "general") == "K"
    writes = []
    page.route("**/api/draft", lambda route: writes.append(route))
    page.keyboard.insert_text("ept")
    holding(page, writes, 1, "the write of Kept")
    page.unroute("**/api/draft")
    # The document the reload is served, asked for while the server holds "K".
    served = page.request.get(page.url)
    _land(writes[0])
    assert stored_draft_text(page, "general") == "Kept"

    def document(route):
        if route.request.resource_type != "document":
            route.fallback()
            return
        route.fulfill(response=served)

    page.route("**/*", document)
    # The reload hears what the server holds only through its writes' answers.
    reads = []
    page.route("**/api/drafts", lambda route: reads.append(route))
    with restarting(page):
        page.reload()
    page.unroute("**/*", document)
    field = page.locator('.lf-fp-field leaf-text[name="comment"]')
    expect(field).to_have_js_property("value", "Kept")

    _type_on_arrival(page, " words")
    assert stored_draft_text(page, "general") == "Kept words"
    page.unroute("**/api/drafts")
    for route in reads:
        route.continue_()
    expect(field).to_have_js_property("value", "Kept words")


def test_words_sent_just_before_a_reload_do_not_come_back_with_it(
    browser, serve, one_user
):
    """A send settles its words while their last writes are still out, and the reload
    that follows is served the earlier words the server still holds. The reload starts
    from the page's settled copy, so no part of the sent words returns to its box, and
    nothing the page wrote before it went stands as a draft afterwards."""
    url = serve(LONG_PAGE)
    page = open_page(browser, url, context=one_user)

    def send():
        page.locator(".lf-fp-send").click()
        round_trip(page)

    writes, _, reads = _reload_while_writing(page, before_reload=send)
    # The send opened its thread, which the entry names, so the reload opens it again;
    # putting it away stands the page's box in the field.
    page.keyboard.press("Escape")
    field = page.locator('.lf-fp-field leaf-text[name="comment"]')
    expect(field).to_have_js_property("value", "")

    _land_in_order(page, writes, reads)
    until_draft_settled(page, "general")
    expect(field).to_have_js_property("value", "")
    comments = [
        event["text"]
        for event in events_model.read_events(serve.page_dir)
        if event["kind"] == "comment"
    ]
    assert comments == ["Kept"]


def test_an_anchored_comment_box_on_one_passage_is_one_box_in_every_tab(
    browser, serve, one_user
):
    """The anchored comment box is a box and a piece of chrome at once, so a second tab owes it
    more than the words. An emptied box is a box the user is still holding open and
    must stay up; a settled one has nothing left to be open about and goes down, or the
    other tab is left offering to send words the log already carries.

    The mirrored value is read for its height as well, because a box that took another
    tab's words and did not grow to them is one whose text is out of sight — the shape
    of bug a script sizing the box on `input` alone would reintroduce.

    Read in a window whose margin holds the bar beside the passage, so both tabs size
    one box in one place."""
    url = serve(LONG_PAGE)
    first = open_page(browser, url, context=one_user)
    second = open_page(browser, url, context=one_user)
    for tab in (first, second):
        resized(tab, 1440, 900)

    height = "ta => Math.round(ta.getBoundingClientRect().height)"
    compose(first, "#p3")
    compact_height = first.locator(".lf-anchored-comment-box-draft leaf-text").evaluate(
        height
    )
    opened = "This paragraph buries the point."
    write(first.locator(".lf-anchored-comment-box-draft leaf-text"), opened)
    compose(second, "#p3")
    expect(
        second.locator(".lf-anchored-comment-box-draft leaf-text")
    ).to_have_js_property("value", opened)

    grown = opened + "\n\n" + "And the one after it says the same thing again. " * 4
    write(first.locator(".lf-anchored-comment-box-draft leaf-text"), grown)
    expect(
        second.locator(".lf-anchored-comment-box-draft leaf-text")
    ).to_have_js_property("value", grown)
    assert (
        first.locator(".lf-anchored-comment-box-draft leaf-text").evaluate(height)
        > compact_height
    )
    assert second.locator(".lf-anchored-comment-box-draft leaf-text").evaluate(
        height
    ) == first.locator(".lf-anchored-comment-box-draft leaf-text").evaluate(height), (
        "a box grown from another tab's keystrokes must be laid out like a typed one"
    )

    # Emptying is an edit and not a settlement: the box stays up, holding nothing.
    write(first.locator(".lf-anchored-comment-box-draft leaf-text"), "")
    expect(
        second.locator(".lf-anchored-comment-box-draft leaf-text")
    ).to_have_js_property("value", "")
    expect(second.locator(".lf-anchored-comment-box-draft")).to_be_visible()
    assert (
        second.locator(".lf-anchored-comment-box-draft leaf-text").evaluate(height)
        == compact_height
    )

    sent = "The point is buried, and the paragraph after it repeats it."
    write(first.locator(".lf-anchored-comment-box-draft leaf-text"), sent)
    first.keyboard.press("ControlOrMeta+Enter")
    round_trip(first)
    expect(second.locator(".lf-anchored-comment-box-draft")).to_be_hidden()
    said = [
        e["text"]
        for e in events_model.read_events(serve.page_dir)
        if e["kind"] == "comment"
    ]
    assert said == [sent], "one box, and so one comment however many tabs showed it"


def test_a_draft_follows_the_user_to_another_device(browser, serve):
    """Two browsers that share nothing but the page's server show one draft, each
    taking the words the other last wrote."""
    url = serve(LONG_PAGE)
    laptop = open_page(browser, url)
    phone = open_page(browser, url)
    started = "Started on the laptop."
    write(page_comment(laptop), started)
    expect(page_comment(phone)).to_have_js_property("value", started)
    finished = started + " Finished on the phone."
    write(page_comment(phone), finished)
    expect(page_comment(laptop)).to_have_js_property("value", finished)


def test_a_tab_gives_its_words_to_a_store_that_replaced_its_own(browser, serve):
    """A page's drafts store replaced by another, as a new leaf.page release starts
    one, holds none of the words a tab heard the first store take. The tab hears the
    new store at its next look and writes its words into it."""
    url = serve(LONG_PAGE)
    page = open_page(browser, url)
    typed = "Words the first store held."
    write(page_comment(page), typed)
    assert stored_draft_text(page, "general") == typed
    DRAFTS.file(serve.page_dir / "drafts.json").unlink()
    wait_for(
        lambda: stored_draft_text(page, "general"),
        lambda text: text == typed,
        failure="the tab never gave its words to the new store",
    )
    expect(page_comment(page)).to_have_js_property("value", typed)


def deafen(page):
    """Refuse the page's news from now on, and return once the page has asked for it
    again and been refused. The page ends its news stream as it hides and asks for
    another as it shows, so no stream it opened before the route can still bring it
    news of a drafts store the test is about to replace."""
    refused = []
    page.route("**/api/news", lambda route: (refused.append(route), refuse(route)))
    hide_and_show(page)
    holding(page, refused, 1, "the news the page asked for as it showed")


def test_a_reload_into_a_replaced_store_keeps_its_words_beside_another_device_s(
    browser, serve, one_user
):
    """A drafts store that replaced the page's, as a new leaf.page release starts one,
    may already hold another device's words for a draft when a tab reloads into it.
    The words the reload carries, which that store never took, join them."""
    url = serve(LONG_PAGE)
    page = open_page(browser, url, context=one_user)
    typed = "Words the first store held."
    write(page_comment(page), typed)
    assert stored_draft_text(page, "general") == typed
    # No news tells the page of the new store before it reloads.
    deafen(page)
    DRAFTS.file(serve.page_dir / "drafts.json").unlink()
    elsewhere = "Words another device wrote into the new store."
    write_draft_elsewhere(page, "general", elsewhere)
    with restarting(page):
        page.reload()

    both = f"{elsewhere}\n\n{typed}"
    expect(page_comment(page)).to_have_js_property("value", both)
    assert stored_draft_text(page, "general") == both
    page.unroute("**/api/news")


def test_words_a_replaced_store_never_took_return_to_their_box_unsent(
    browser, serve, one_user
):
    """A comment sent as leaf.page moves to a new store is refused, and the page reloads
    into a store that holds neither the comment nor its draft. The words return to
    their box, and the new store takes them as a draft."""
    page = open_page(browser, serve(LONG_PAGE), context=one_user)
    write(page_comment(page), "Kept")
    assert stored_draft_text(page, "general") == "Kept"
    # No news tells the page of the new store before it reloads.
    deafen(page)
    sends = _send_cut_short(page)
    DRAFTS.file(serve.page_dir / "drafts.json").unlink()
    with restarting(page):
        page.reload()
    refuse(sends[0])

    expect(page_comment(page)).to_have_js_property("value", "Kept")
    assert stored_draft_text(page, "general") == "Kept"
    assert not [
        event
        for event in events_model.read_events(serve.page_dir)
        if event["kind"] == "comment"
    ]
    page.unroute("**/api/news")


@pytest.mark.parametrize("replaced", [False, True], ids=["same store", "new store"])
def test_a_send_the_log_took_as_its_page_went_leaves_its_box_empty(
    browser, serve, one_user, replaced
):
    """A reload can go before the page hears that the log took its comment, whose last
    words no draft write had landed. The words the reload carries settle against the
    log, whichever drafts store the page has by then, so they leave their box and stand
    once, as the comment."""
    page = open_page(browser, serve(LONG_PAGE), context=one_user)

    def send():
        _send_cut_short(page)[0].fetch()
        if replaced:
            DRAFTS.file(serve.page_dir / "drafts.json").unlink()

    writes, _, reads = _reload_while_writing(page, before_reload=send)
    _land_in_order(page, writes, reads)
    until_draft_settled(page, "general")
    expect(page_comment(page)).to_have_js_property("value", "")
    comments = [
        event["text"]
        for event in events_model.read_events(serve.page_dir)
        if event["kind"] == "comment"
    ]
    assert comments == ["Kept"]


def test_a_reload_gives_a_replaced_store_its_words_with_a_write_or_two_each(
    browser, serve, one_user
):
    """A reload can find its page's drafts store replaced by another, as a new
    leaf.page release starts one, whose versions say nothing of the copies the page
    it replaced left. The reload writes each draft's words into the new store, those
    the old store held and those still waiting alike, with a write or two each rather
    than one after another for as long as the page stands, and words typed after the
    reload reach the store too."""
    url = serve(LONG_PAGE)
    page = open_page(browser, url, context=one_user)
    kept = "A reply the old store held."
    write_draft_elsewhere(page, "reply:elsewhere", kept)
    heard_draft(page, "reply:elsewhere", kept)
    box = page_comment(page)
    # Each write the old store takes moves the version the page's copy of the draft
    # holds past any the new store reaches by the reload's writes.
    for words in ("H", "He", "Held"):
        write(box, words)
        assert stored_draft_text(page, "general") == words
    # No news tells the page of the new store before it reloads.
    deafen(page)
    writes = []
    page.route("**/api/draft", lambda route: writes.append(route))
    write(box, "Held, and waiting")
    holding(page, writes, 1, "the write still waiting")
    DRAFTS.file(serve.page_dir / "drafts.json").unlink()
    refuse(writes[0])
    page.unroute("**/api/draft")
    posts = []
    page.on(
        "request",
        lambda request: (
            posts.append(request)
            if request.method == "POST" and request.url.endswith("/api/draft")
            else None
        ),
    )
    with restarting(page):
        page.reload()

    expect(page_comment(page)).to_have_js_property("value", "Held, and waiting")
    stored = {ctx: record["text"] for ctx, record in stored_drafts(page).items()}
    assert stored == {"general": "Held, and waiting", "reply:elsewhere": kept}
    # The page's resend as it went, then for each draft a write into the new store and
    # at most one more over the resend landing first.
    assert len(posts) <= 5, [request.post_data_json for request in posts]
    after = "Held, and waiting, and typed after the reload"
    page_comment(page).press("ControlOrMeta+End")
    page.keyboard.insert_text(after.removeprefix("Held, and waiting"))
    assert stored_draft_text(page, "general") == after
    assert len(posts) <= 6, [request.post_data_json for request in posts]
    page.unroute("**/api/news")


def test_a_reading_older_than_a_write_s_answer_leaves_the_words_typed_since(
    browser, serve
):
    """A drafts read the server answered before this tab's later write landed says
    nothing newer of that draft, so the tab keeps the words it has typed since."""
    page = open_page(browser, serve(LONG_PAGE))
    box = page_comment(page)
    write(box, "Zero.")
    assert stored_draft_text(page, "general") == "Zero."
    origin = urlsplit(page.url)
    reads = []
    page.route("**/api/drafts", lambda route: reads.append(route))
    elsewhere = "Another draft moves the version."
    write_draft_elsewhere(page, "reply:elsewhere", elsewhere)
    holding(page, reads, 1, "the drafts read")
    # What the server answered that read with, as it stood then.
    stale = page.request.get(f"{origin.scheme}://{origin.netloc}/api/drafts")
    write(box, "Zero. One.")
    assert stored_draft_text(page, "general") == "Zero. One."
    writes = []
    page.route("**/api/draft", lambda route: writes.append(route))
    write(box, "Zero. One. Two.")
    holding(page, writes, 1, "the latest write")

    reads.pop(0).fulfill(response=stale)
    heard_draft(page, "reply:elsewhere", elsewhere)
    expect(box).to_have_js_property("value", "Zero. One. Two.")
    page.unroute("**/api/draft")
    writes.pop().continue_()
    assert stored_draft_text(page, "general") == "Zero. One. Two."
