"""What a comment or reply send leaves behind: a held send yielding to later gestures
and drafts, a refusal or an undo returning the words, and the spoken acknowledgement."""

import itertools
import json
import re
from datetime import UTC, datetime, timedelta

import pytest
from in_page import posts, tab_drafts, thread_reading
from interact_support import WIDGET_FIXTURES, add_test_widget, append_carried_log_record
from model_folds import leaf_page
from playwright.sync_api import expect
from render_cases_interaction import (
    QUESTION_PAGE,
    SEATED_QUESTION_PAGE,
    live_url,
    open_seat_box,
    panel_comment,
)
from render_cases_navigation import (
    JOURNEY_V1,
    NOTED_PAGE,
    anchored_comment_box_quote,
    compose,
    pending_text,
)
from render_harness import (
    EXAMPLE_PACKAGES,
    LONG_PAGE,
    consume_browser_errors,
    draft_control,
    example_media,
    expect_error_waits_in_menu,
    expect_panel_says,
    field_press,
    hold_routes,
    holding,
    http_error_console,
    open_page,
    page_comment,
    panel_field,
    panel_menu,
    panel_says,
    panel_settled,
    panel_view,
    press_draft_control,
    restarting,
    round_trip,
    select_words,
    sending,
    stored_draft,
    stored_draft_text,
    stored_drafts,
    undo,
    until_draft_settled,
    write,
)

from browser.threads import (
    PANEL_REPLY,
    open_panel_thread,
    paste_image,
    seed_panel_threads,
)
from leaf.log import event_log as events_model
from leaf.pages import packages as packages_model
from leaf_dev.browser import PANEL_THREAD, text_field

pytestmark = pytest.mark.shifts_unsurveyed

# The panel's field's Send.
FIELD_SEND = ".lf-fp-field .lf-compose-submit"


def test_a_draft_send_owns_the_editor_until_its_response(browser, serve):
    """A second gesture cannot overtake an earlier request or let that request clear
    newer unsent text. Hold the first POST in the browser: while it owns the draft,
    every edit door stays closed and the exact body remains recoverable, and the busy
    draft is readable content.

    A refused save is then an editable state, with Retry and Discard at the same
    target."""
    page = open_page(browser, serve(JOURNEY_V1))
    posts.hold_action(page, "edit")
    draft = page.locator("#draft-ops")
    sent = "The first save still owns this body."
    draft_control(page, "edit", "draft-ops").click()
    write(draft.locator("leaf-text"), sent)
    press_draft_control(page, "save", "draft-ops")
    expect(draft).to_have_attribute("aria-busy", "true")
    assert stored_draft_text(page, "widget:edit:draft-ops") == sent
    expect(draft.locator(".lf-draft-body")).to_have_text(sent)
    expect(draft).to_have_css("opacity", "1")
    expect(draft).to_have_css("cursor", "progress")
    assert draft.evaluate("node => node.getAnimations().length") == 0

    expect(draft_control(page, "edit", "draft-ops")).to_be_disabled()
    # The projection owns a native disabled button, so a forced DOM click is refused
    # before the contributor's activation capability can run.
    draft_control(page, "edit", "draft-ops").evaluate("button => button.click()")
    expect(draft.locator("leaf-text")).to_have_count(0)

    posts.release_held_action(page)
    expect(draft).not_to_have_attribute("aria-busy", "true")
    until_draft_settled(page, "widget:edit:draft-ops")
    events = [
        event
        for event in events_model.read_events(serve.page_dir)
        if event["kind"] == "action"
    ]
    assert [event["detail"]["value"] for event in events] == [sent]
    expect(draft.locator(".lf-draft-body")).to_have_text(sent)

    draft_control(page, "edit", "draft-ops").click()
    editor = draft.locator("leaf-text")
    expect(editor).to_be_focused()
    write(editor, "Keep these unsent words.")
    page.route(
        "**/api/event",
        lambda route: route.fulfill(
            status=400,
            json={"ok": False, "final": True, "error": "refused before append"},
        ),
    )
    press_draft_control(page, "save", "draft-ops")
    item = draft.locator(".lf-draft-tools")
    expect(item.get_by_role("status")).to_have_text("Not saved; edit kept")
    expect(editor).to_have_js_property("value", "Keep these unsent words.")
    expect(item.get_by_role("button", name="Retry", exact=True)).to_be_visible()
    expect(item.get_by_role("button", name="Discard", exact=True)).to_be_visible()

    write(editor, "Keep the revised unsent words.")
    expect(item.locator(".lf-draft-status")).to_be_empty()
    press_draft_control(page, "save", "draft-ops")
    expect(item.get_by_role("status")).to_have_text("Not saved; edit kept")
    page.unroute("**/api/event")
    item.get_by_role("button", name="Retry", exact=True).click()
    round_trip(page)
    expect(editor).to_have_count(0)
    expect(draft.locator(".lf-draft-body")).to_have_text(
        "Keep the revised unsent words."
    )
    edits = [
        event
        for event in events_model.read_events(serve.page_dir)
        if event.get("verb") == "edit"
    ]
    assert [event["detail"] for event in edits] == [
        {"value": sent},
        {"value": "Keep the revised unsent words."},
    ]
    consume_browser_errors(page, http_error_console(400))


def test_a_draft_save_shows_a_brief_corner_save_icon_on_exit(browser, serve):
    """Exiting a changed draft by keyboard keeps the toolbar hidden while focus rests on
    the draft, shows the lone corner Save icon, swaps it into the toolbar on Tab focus or
    hover, and clears it after 1.2 s."""
    page = open_page(browser, serve(JOURNEY_V1))
    draft = page.locator("#draft-ops")
    tools = draft.locator(".lf-draft-tools")
    heading = page.locator("h1")
    chip = draft.locator(":scope > .lf-draft-saved")
    inline = draft.locator(".lf-draft-tools > .lf-draft-saved")

    draft_control(page, "edit", "draft-ops").click()
    write(draft.locator("leaf-text"), "Updated ops note.")
    heading.hover()
    # Freeze the timer so a slow host cannot expire the 1.2 s window before the assertions run.
    page.clock.install()
    page.clock.pause_at(datetime.now(UTC) + timedelta(seconds=1))
    page.keyboard.press("ControlOrMeta+Enter")
    expect(draft.locator("leaf-text")).to_have_count(0)
    expect(draft).to_be_focused()
    expect(tools).to_have_css("opacity", "0")
    expect(chip).to_have_attribute("data-lf-shown", "")
    expect(chip).to_be_visible()
    expect(chip.locator('svg[data-lf-icon="save"]')).to_have_count(1)
    expect(inline).to_be_hidden()

    page.keyboard.press("Tab")
    expect(draft_control(page, "edit", "draft-ops")).to_be_focused()
    expect(tools).to_have_css("opacity", "1")
    expect(chip).to_be_hidden()
    expect(inline).to_be_visible()
    expect(inline.locator('svg[data-lf-icon="save"]')).to_have_count(1)

    heading.click()
    expect(tools).to_have_css("opacity", "0")
    expect(chip).to_be_visible()
    expect(inline).to_be_hidden()

    draft.hover()
    expect(chip).to_be_hidden()
    expect(inline).to_be_visible()

    heading.hover()
    page.clock.run_for(1250)
    expect(chip).not_to_have_attribute("data-lf-shown", "")
    expect(inline).to_have_count(0)
    page.clock.resume()


def test_a_held_general_send_preserves_a_newer_exact_draft(browser, serve):
    """An earlier response settles only the general generation it posted."""
    page = open_page(browser, serve(LONG_PAGE))
    box = page_comment(page)
    old = "The general comment already in flight."
    newer = "  The newer general thought keeps its spaces.  "
    write(box, old)
    held = []
    page.route("**/api/event", lambda route: held.append(route))
    page.locator(FIELD_SEND).click()
    holding(page, held, 1, "the older general send")
    # The send put the card away; the newer thought is written in it opened again.
    write(page_comment(page), newer)

    held[0].continue_()
    page.unroute("**/api/event")
    round_trip(page)
    expect(box).to_have_js_property("value", newer)
    assert stored_draft_text(page, "general") == newer
    roots = [
        event
        for event in events_model.read_events(serve.page_dir)
        if event["kind"] == "comment"
    ]
    assert [event["text"] for event in roots] == [old]


def test_a_comment_sent_across_a_package_install_lands_once(
    browser, serve, tmp_path, subtests
):
    """`leaf package install` replaces a package an open page uses, as the user writes a
    comment or once they have pressed Send. The log takes the comment once, with a
    picture pasted after the install. The page reloads onto the new package when the user
    is out of the box, and shows the comment in its thread, with the box empty."""
    package = tmp_path / "ui"
    package.mkdir()
    installs = itertools.count(1)

    def install():
        (package / "overrides.css").write_text(f"/* install {next(installs)} */\n")
        packages_model.cmd_package_install(package)

    def is_comment(request):
        return request.url.endswith("/api/event") and (
            request.post_data_json["kind"] == "comment"
        )

    install()
    page = open_page(browser, live_url(serve(LONG_PAGE, packages=("ui",))))
    picture = (example_media() / "051bee487bfb5d13.png").read_bytes()
    cases = itertools.product(
        ("the panel", "a passage"), ("as the user writes", "after Send")
    )
    for number, (place, installed) in enumerate(cases, 1):

        def open_box(place=place, passage=f"#p{number}"):
            if place == "the panel":
                return page_comment(page)
            compose(page, passage)
            return page.locator(".lf-response-control")

        with subtests.test(place=place, installed=installed):
            words = f"Written in {place}, with the install {installed}."
            birth = page.evaluate("performance.timeOrigin")
            with restarting(page):
                box = open_box()
                write(box, words)
                stored_drafts(page)
                with page.expect_response(lambda answer: is_comment(answer.request)):
                    if installed == "as the user writes":
                        install()
                        paste_image(box, picture)
                        page.keyboard.press("ControlOrMeta+Enter")
                    else:
                        with hold_routes(
                            page, "**/api/event", when=lambda r: is_comment(r.request)
                        ) as held:
                            page.keyboard.press("ControlOrMeta+Enter")
                            holding(page, held, 1, "the comment")
                            install()
                page.locator("h1").click()
                page.wait_for_function(
                    "birth => performance.timeOrigin !== birth", arg=birth
                )
            [comment] = [
                event
                for event in events_model.read_events(serve.page_dir)
                if event["kind"] == "comment" and words in event["text"]
            ]
            pasted = "/media/" in comment["text"]
            assert pasted == (installed == "as the user writes")
            thread = open_panel_thread(page, comment["id"])
            expect(thread.locator(".lf-msg")).to_have_count(1)
            expect(thread.locator(".lf-msg")).to_contain_text(words)
            expect(open_box()).to_have_js_property("value", "")
            assert stored_drafts(page) == {}


def test_a_refused_selection_comment_leaves_the_words_on_their_passage(
    held_events, serve
):
    """The anchored comment box goes down with the send, so a refusal has to put the words back in
    the store rather than in whatever box was on screen — the one they were typed in has
    gone with the thread they went to. The refusal says they are kept and offers Resume
    writing."""
    browser, held = held_events
    page = open_page(browser, serve(LONG_PAGE))
    words = "The selection comment the server will refuse."
    compose(page, "#p3", words)
    page.keyboard.press("ControlOrMeta+Enter")
    holding(page, held, 1, "the selection comment")

    page.keyboard.press("g")
    page.keyboard.press("i")
    expect(page.locator('leaf-text[name="reply"]:focus')).to_be_visible()
    page.keyboard.press("ArrowRight")  # caret movement is not a later composition
    attempt = held[0].request.post_data_json["attempt"]
    with page.expect_response(lambda response: "/api/event" in response.url):
        held.pop(0).fulfill(
            status=400,
            json={
                "ok": False,
                "attempt": attempt,
                "error": "refused before append",
                "final": True,
            },
        )
    # The words went back to a box out of view, so the refusal says they are kept.
    expect_panel_says(page, "Comment not saved — refused before append. Draft kept")
    expect(field_press(page).locator(".lf-compose-press-word")).to_have_text(
        "Resume writing"
    )
    expect(field_press(page).locator("kbd")).to_have_text(["g", "i"])

    # Their passage still holds their draft, so opening it again finds the words.
    page.locator("h1").click()
    page.keyboard.press("g")
    page.keyboard.press("i")
    expect(page.locator(".lf-anchored-comment-box-draft leaf-text")).to_be_focused()
    expect(
        page.locator(".lf-anchored-comment-box-draft leaf-text")
    ).to_have_js_property("value", words)
    assert not [
        event
        for event in events_model.read_events(serve.page_dir)
        if event.get("text") == words
    ]
    consume_browser_errors(page, http_error_console(400))


def test_a_refused_selection_comment_reopens_its_words_while_the_send_owns_intent(
    held_events, serve
):
    """A refusal that lands while the user is still where the send left them puts the
    words back in front of them, in the box on their passage, as the page comment card
    does. Left in the store alone, they read as lost: the thread the send drew goes
    away, and nothing on screen says the sentence still exists."""
    browser, held = held_events
    page = open_page(browser, serve(LONG_PAGE))
    words = "The selection comment the server will refuse."
    compose(page, "#p3", words)
    page.keyboard.press("Enter")
    holding(page, held, 1, "the selection comment")
    expect(page.locator(".lf-response-control")).not_to_be_visible()

    attempt = held[0].request.post_data_json["attempt"]
    with page.expect_response(lambda response: "/api/event" in response.url):
        held.pop(0).fulfill(
            status=400,
            json={
                "ok": False,
                "attempt": attempt,
                "error": "refused before append",
                "final": True,
            },
        )
    box = page.locator(".lf-response-control")
    expect(box).to_be_focused()
    expect(box).to_have_js_property("value", words)
    # The box is back with the words, so the refusal names no address for them. It is
    # about the passage's box, so it stands there over the words, which send nothing
    # until the user's first key or press there, and the Leaf icon's dot waits for it.
    cover = page.locator(".lf-anchored-comment-box .lf-compose-error")
    expect(cover).to_have_text("Comment not saved — refused before append")
    expect(page.locator(".lf-fp-leaf .lf-fp-error-dot")).to_be_hidden()
    # The first Enter only lifts the cover, with the caret at the words' end, so the
    # words are never sent unseen; the error waits in the Leaf menu.
    page.keyboard.press("Enter")
    expect(cover).to_be_hidden()
    expect(box).to_be_focused()
    assert box.evaluate("box => [box.selectionStart, box.selectionEnd]") == [
        len(words),
        len(words),
    ]
    assert held == [], "the covered words were sent"
    # The next Enter sends them.
    page.keyboard.press("Enter")
    holding(page, held, 1, "the comment sent again")
    assert held[0].request.post_data_json["text"] == words
    held.pop(0).continue_()
    expect_error_waits_in_menu(page, "Comment not saved — refused before append")
    consume_browser_errors(page, http_error_console(400))


# A paragraph running into a suggestion: words selected across it cross the widget's
# fence, so the page's text can't name them again and their anchor is detached.
FENCED_PAGE = leaf_page(
    "fenced",
    '<h1 id="t">Fenced</h1><p id="p">The wall is painted <lf-suggestion id="swap">'
    "<lf-old>red</lf-old><lf-new>blue</lf-new></lf-suggestion> before the opening.</p>",
)


def test_a_refused_detached_comment_reopens_beside_its_words(held_events, serve):
    """Only the browser's selection knew where a detached comment's words stand, and
    nothing beside them draws its thread, so the send opens that thread in the panel.
    A refusal brings the box back beside the words, where the user wrote, and the
    thread's view goes with the thread."""
    browser, held = held_events
    page = open_page(browser, serve(FENCED_PAGE))
    words = "Why this colour?"
    compose(page, "#p", words)
    box = page.locator(".lf-response-control")
    before = box.bounding_box()
    page.keyboard.press("Enter")
    holding(page, held, 1, "the detached comment")
    expect(page.locator(panel_view("thread"))).to_have_count(1)

    refuse(page, held)
    expect(box).to_be_focused()
    expect(box).to_have_js_property("value", words)
    expect(page.locator(".lf-fp-view")).to_have_count(0)
    after = box.bounding_box()
    assert abs(after["x"] - before["x"]) < 1 and abs(after["y"] - before["y"]) < 1, (
        f"the box came back at {after}, not beside its words at {before}"
    )
    consume_browser_errors(page, http_error_console(400))


# The share of a cover's words past its last whole line: zero when it clips whole.
COVER_LINE_REMAINDER = """cover => {
  const words = cover.firstElementChild;
  const line = parseFloat(getComputedStyle(words).lineHeight);
  const lines = words.getBoundingClientRect().height / line;
  return lines - Math.round(lines);
}"""


def refuse(page, held):
    """Answer the held send with a final refusal."""
    attempt = held[0].request.post_data_json["attempt"]
    with page.expect_response(lambda response: "/api/event" in response.url):
        held.pop(0).fulfill(
            status=400,
            json={
                "ok": False,
                "attempt": attempt,
                "error": "refused before append",
                "final": True,
            },
        )


def test_a_refusals_error_leaves_with_the_words_it_stood_over(held_events, serve):
    """The error stands over the refused words, not over the box: one comment box
    serves every passage, so once Escape puts the words away the error waits in the
    Leaf menu, and the box opened on another passage is free of it. The words over
    them stop at the box's last whole line."""
    browser, held = held_events
    page = open_page(browser, serve(LONG_PAGE))
    words = "The selection comment the server will refuse."
    compose(page, "#p3", words)
    page.keyboard.press("Enter")
    holding(page, held, 1, "the selection comment")
    refuse(page, held)
    box = page.locator(".lf-response-control")
    cover = page.locator(".lf-anchored-comment-box .lf-compose-error")
    dot = page.locator(".lf-fp-leaf .lf-fp-error-dot")
    expect(cover).to_have_text("Comment not saved — refused before append")
    expect(dot).to_be_hidden()
    assert cover.evaluate(COVER_LINE_REMAINDER) == pytest.approx(0, abs=0.01)

    page.keyboard.press("Escape")
    expect(box).to_be_hidden()
    expect(dot).to_be_visible()
    compose(page, "#p9")
    expect(box).to_have_js_property("value", "")
    expect(cover).to_be_hidden()
    expect_error_waits_in_menu(page, "Comment not saved — refused before append")
    consume_browser_errors(page, http_error_console(400))


def test_resume_writing_comes_back_to_refused_words_at_their_end(held_events, serve):
    """Words a refusal hands back to a box still on screen are where Resume writing
    goes, and it lands at their end, where Enter sends them, wherever the caret stood
    when they were sent."""
    browser, held = held_events
    page = open_page(browser, serve(LONG_PAGE))
    box = page_comment(page)
    words = "The comment sent with the caret at its start."
    write(box, words)
    page.keyboard.press("ArrowUp")
    assert box.evaluate("box => box.selectionStart") == 0
    page.keyboard.press("Enter")
    holding(page, held, 1, "the general send")
    refuse(page, held)
    expect(box).to_have_js_property("value", words)
    page.keyboard.press("Escape")
    page.locator("body").focus()
    page.keyboard.press("g")
    page.keyboard.press("i")
    expect(box).to_be_focused()
    assert box.evaluate("box => [box.selectionStart, box.selectionEnd]") == [
        len(words),
        len(words),
    ]
    consume_browser_errors(page, http_error_console(400))


def test_a_page_comment_refused_after_another_thread_opened_says_where_its_words_wait(
    held_events, serve
):
    """The user sends a page comment, then opens another thread in the panel before the
    refusal lands. The words go back to the page's box, which the panel keeps but no
    longer shows, so the panel and the Errors list say they are kept, and the list's
    Resume writing takes the user to them."""
    browser, held = held_events
    page = open_page(browser, serve(LONG_PAGE))
    other = panel_comment(serve.page_dir, "Which job comes first?")
    words = "The page comment the server will refuse."
    box = page_comment(page)
    write(box, words)
    page.keyboard.press("Enter")
    holding(page, held, 1, "the page comment")
    open_panel_thread(page, other)
    expect(page.locator(f'{PANEL_THREAD}[data-lf-thread="{other}"]')).to_be_visible()
    refuse(page, held)
    expect_panel_says(page, "Comment not saved — refused before append. Draft kept")
    # The Errors list says the same, and its Resume writing brings the words back.
    panel_menu(page).locator('.lf-fp-item[data-lf-row="errors"]').click()
    newest = page.locator(panel_view("errors")).locator(".lf-fp-error").first
    expect(newest.locator(".lf-fp-error-words b")).to_have_text(
        "Comment not saved — refused before append. Draft kept"
    )
    expect(newest.locator(".lf-fp-error-press")).to_have_text("Resume writing")
    newest.locator(".lf-fp-error-press").click()
    expect(box).to_be_focused()
    expect(box).to_have_js_property("value", words)
    consume_browser_errors(page, http_error_console(400))


def test_a_refused_selection_comment_written_past_is_where_resume_writing_goes(
    held_events, serve
):
    """The user has gone on to write somewhere else when the refusal lands. Their
    refused words go back to the passage's box, which is out of view, so the notice says
    they are kept and Resume writing takes the user to them, rather than to the box they
    can already see, from the Errors list as by `g i`."""
    browser, held = held_events
    page = open_page(browser, serve(LONG_PAGE))
    words = "The selection comment the server will refuse."
    compose(page, "#p3", words)
    page.keyboard.press("Enter")
    holding(page, held, 1, "the selection comment")
    later = "A page comment written while the first was in flight."
    write(page_comment(page), later)

    attempt = held[0].request.post_data_json["attempt"]
    with page.expect_response(lambda response: "/api/event" in response.url):
        held.pop(0).fulfill(
            status=400,
            json={
                "ok": False,
                "attempt": attempt,
                "error": "refused before append",
                "final": True,
            },
        )
    # The field holds the later words, so it cannot say an error about nothing in
    # particular: the refusal waits in the Leaf menu, its dot on the Leaf icon.
    expect(page.locator(".lf-fp-leaf .lf-fp-error-dot")).to_be_visible()
    expect(page.locator(".lf-response-control")).not_to_be_visible()

    expect_error_waits_in_menu(
        page,
        "Comment not saved — refused before append. Draft kept",
        press="Resume writing",
        run=True,
    )
    expect(page.locator(".lf-response-control")).to_be_focused()
    expect(page.locator(".lf-response-control")).to_have_js_property("value", words)
    assert stored_draft_text(page, "general") == later
    consume_browser_errors(page, http_error_console(400))


@pytest.mark.parametrize("reply_sent", [True, False], ids=["sent", "unsent"])
@pytest.mark.parametrize("edited", [False, True], ids=["as-sent", "edited"])
def test_a_reply_under_a_refused_parent_comes_back_with_it(
    held_events, serve, reply_sent, edited
):
    """A refusal takes down the thread a comment opened, and the box under it: a reply
    written there, sent behind the comment or not, keys by the comment's attempt, which
    the refusal withdraws and an edit of the comment replaces. The words go to the
    comment's own draft instead, so the notice says where they wait, Resume writing
    leads to that draft, and the thread its next send opens, edited or not, has the
    reply back in its box. A reply sent behind the comment never reaches the wire under
    the pending name only this page used."""
    browser, held = held_events
    page = open_page(browser, serve(LONG_PAGE))
    parent = "The parent the server will refuse."
    write(page_comment(page), parent)
    page.locator(FIELD_SEND).click()
    holding(page, held, 1, "the parent send")

    attempt = held[0].request.post_data_json["attempt"]
    card = page.locator(f'{PANEL_THREAD}[data-lf-thread="pending:{attempt}"]')
    expect(card).to_be_visible()
    assert thread_reading.thread_row(page, attempt), "the sent thread is not listed"
    reply = "A reply written while the parent was in flight."
    write(page.locator(PANEL_REPLY), reply)
    if reply_sent:
        page.locator(FIELD_SEND).click()
    # The user goes back to the page comment box, so the parent's words return in view.
    box = page_comment(page)

    attempt = held[0].request.post_data_json["attempt"]
    with page.expect_response(lambda response: "/api/event" in response.url):
        held.pop(0).fulfill(
            status=400,
            json={
                "ok": False,
                "attempt": attempt,
                "error": "refused before append",
                "final": True,
            },
        )
    expect(box).to_have_js_property("value", parent)
    expect_panel_says(
        page,
        "Comment not saved — refused before append. "
        "Reply kept — it comes back once its comment is saved",
    )
    expect(card).to_have_count(0)
    assert thread_reading.thread_row(page, attempt) is None, (
        "the refused thread is still listed"
    )
    assert not [
        route for route in held if "pending:" in (route.request.post_data or "")
    ], "a gesture reached the wire naming a thread the log never took"
    # The thread went with its parent, so the reply's words wait in the parent's draft.
    assert stored_draft_text(page, f"reply:{attempt}") is None
    assert (stored_draft(page, "general") or {}).get("held") == reply

    # The refusal covers the words it gave back until the user comes back to them.
    cover = page.locator(".lf-fp-field .lf-compose-error")
    expect(cover).to_contain_text("Comment not saved — refused before append")
    # Resume writing leads to the comment, the one place that brings the reply back,
    # and is the user coming back to its words: the error goes to the Leaf menu and
    # the caret stands at the words' end, where Enter sends them.
    page.keyboard.press("Escape")
    expect(box).not_to_be_focused()
    page.keyboard.press("g")
    page.keyboard.press("i")
    expect(box).to_be_focused()
    expect(box).to_have_js_property("value", parent)
    expect(cover).to_be_hidden()
    expect(page.locator(".lf-fp-leaf .lf-fp-error-dot")).to_be_visible()
    assert box.evaluate("box => [box.selectionStart, box.selectionEnd]") == [
        len(parent),
        len(parent),
    ]
    text = parent
    if edited:
        page.keyboard.type(" Edited.")
        text = parent + " Edited."

    page.keyboard.press("Enter")
    holding(page, held, 1, "the parent sent again")
    assert (held[0].request.post_data_json["attempt"] == attempt) is not edited
    held.pop(0).continue_()
    page.unroute("**/api/event")
    round_trip(page)
    sent = next(
        event
        for event in events_model.read_events(serve.page_dir)
        if event.get("text") == text
    )
    # The comment's send opens its thread in the panel, its reply back in the field.
    expect(
        page.locator(f'{PANEL_THREAD}[data-lf-thread="{sent["id"]}"]')
    ).to_be_visible()
    expect(page.locator(PANEL_REPLY)).to_have_js_property("value", reply)
    consume_browser_errors(page, http_error_console(400))


@pytest.mark.parametrize("select", [False, True], ids=["caret", "selection"])
def test_a_refused_reply_comes_back_ahead_of_the_words_typed_since(
    held_events, serve, select
):
    """A reply the log refuses gives its words back without taking the place of words
    the user has begun since in the box it emptied: the refused words come back ahead
    of them, as an undone message's do, and the next key lands where the user was in
    their own words, though both begin alike (skills/leaf/SOUL.md, "Leaf drops words the
    user typed only when it knows they no longer want them")."""
    browser, held = held_events
    url = serve(LONG_PAGE)
    root = panel_comment(serve.page_dir, "Which job comes first?")
    page = open_page(browser, url)
    open_panel_thread(page, root)
    reply = page.locator(PANEL_REPLY)
    write(reply, "First draft")
    page.locator(FIELD_SEND).click()
    holding(page, held, 1, "the reply")
    expect(reply).to_have_js_property("value", "")
    write(reply, "First step")
    # A selection of the words both begin with, or a caret inside them.
    reply.evaluate(
        f"box => box.setSelectionRange({0 if select else 2}, {5 if select else 2})"
    )

    refuse(page, held)
    expect(reply).to_have_js_property("value", "First draft\n\nFirst step")
    page.keyboard.type("X")
    typed = "X step" if select else "FiXrst step"
    expect(reply).to_have_js_property("value", f"First draft\n\n{typed}")
    assert [draft["text"] for draft in stored_drafts(page).values()] == [
        f"First draft\n\n{typed}"
    ]
    consume_browser_errors(page, http_error_console(400))


def test_a_picture_pasted_over_a_refused_reply_s_cover_attaches(held_events, serve):
    """A picture pasted into a reply box whose refused words came back under the
    refusal's cover is the user coming back to the box: the cover lifts and the picture
    attaches, as it would to an uncovered box."""

    browser, held = held_events
    url = serve(LONG_PAGE)
    root = panel_comment(serve.page_dir, "Which job comes first?")
    page = open_page(browser, url)
    open_panel_thread(page, root)
    reply = page.locator(PANEL_REPLY)
    write(reply, "First draft")
    page.locator(FIELD_SEND).click()
    holding(page, held, 1, "the reply")
    refuse(page, held)
    expect(reply).to_have_js_property("value", "First draft")
    cover = page.locator(".lf-fp-field .lf-compose-error")
    expect(cover).to_be_visible()
    paste_image(reply, (example_media() / "051bee487bfb5d13.png").read_bytes())
    expect(cover).to_be_hidden()
    expect(page.locator(".lf-fp-field .lf-compose-media img")).to_have_count(1)
    consume_browser_errors(page, http_error_console(400))


def test_undo_after_a_refused_reply_comes_back_takes_back_what_was_typed_since(
    held_events, serve
):
    """Words a refusal gives back ahead of what the user typed since leave the box's
    history as it was: ⌘Z still takes back the user's own typing, and the given-back
    words stay."""
    browser, held = held_events
    url = serve(LONG_PAGE)
    root = panel_comment(serve.page_dir, "Which job comes first?")
    page = open_page(browser, url)
    open_panel_thread(page, root)
    reply = page.locator(PANEL_REPLY)
    write(reply, "First draft")
    page.locator(FIELD_SEND).click()
    holding(page, held, 1, "the reply")
    reply.click()
    page.keyboard.type("Second thought")

    refuse(page, held)
    expect(reply).to_have_js_property("value", "First draft\n\nSecond thought")
    page.keyboard.press("ControlOrMeta+z")
    expect(reply).to_have_js_property("value", "First draft\n\n")
    consume_browser_errors(page, http_error_console(400))


def test_a_refused_reply_comes_back_after_a_later_one_from_its_box_is_sent(
    held_events, serve
):
    """The words of a refused reply stand apart from the box once sent, so a second
    reply sent from the same box before the first is answered takes nothing from them:
    the first comes back to the box while the second lands in the thread."""
    browser, held = held_events
    url = serve(LONG_PAGE)
    root = panel_comment(serve.page_dir, "Which job comes first?")
    page = open_page(browser, url)
    open_panel_thread(page, root)
    reply = page.locator(PANEL_REPLY)
    write(reply, "The first reply.")
    page.locator(FIELD_SEND).click()
    holding(page, held, 1, "the first reply")
    write(reply, "The second reply.")
    page.locator(FIELD_SEND).click()
    expect(reply).to_have_js_property("value", "")

    refuse(page, held)
    expect(reply).to_have_js_property("value", "The first reply.")
    holding(page, held, 1, "the second reply")
    held.pop(0).continue_()
    page.unroute("**/api/event")
    round_trip(page)
    assert events_model.read_events(serve.page_dir)[-1]["text"] == "The second reply."
    expect(reply).to_have_js_property("value", "The first reply.")
    consume_browser_errors(page, http_error_console(400))


def test_a_refused_passage_comment_comes_back_ahead_of_the_words_typed_since(
    held_events, serve
):
    """A comment on a passage the log refuses comes back to the passage's box ahead of
    the words the user began there since, and the next key lands in the user's own
    words, though both begin alike, as for a reply."""
    browser, held = held_events
    page = open_page(browser, serve(LONG_PAGE))
    compose(page, "#p3", "First draft")
    page.keyboard.press("ControlOrMeta+Enter")
    holding(page, held, 1, "the passage comment")
    compose(page, "#p3")
    box = page.locator(".lf-anchored-comment-box-draft leaf-text")
    expect(box).to_have_js_property("value", "")
    page.keyboard.type("First step")
    box.evaluate("box => box.setSelectionRange(0, 5)")

    refuse(page, held)
    expect(box).to_have_js_property("value", "First draft\n\nFirst step")
    page.keyboard.type("X")
    expect(box).to_have_js_property("value", "First draft\n\nX step")
    consume_browser_errors(page, http_error_console(400))


def test_an_answer_refused_while_another_is_written_comes_back_to_the_field(
    held_events, serve
):
    """Words a widget's verb takes beside its record, as an answer in words is, are
    composed apart from the next: an answer the log refuses while the user writes another
    comes back to the field ahead of the words written since."""
    browser, held = held_events
    page = open_page(browser, serve(QUESTION_PAGE))
    form = page.locator("#jobs .lf-options-write")
    field = text_field(form, name="Something else", exact=True)
    add = form.get_by_role("button", name="Add", exact=True)
    write(field, "Insulate the camera battery")
    add.click(no_wait_after=True)
    holding(page, held, 1, "the first answer")
    expect(field).to_have_js_property("value", "")
    write(field, "Move the heater")

    refuse(page, held)
    expect(field).to_have_js_property(
        "value", "Insulate the camera battery\n\nMove the heater"
    )
    expect(page.locator("#jobs lf-option[data-lf-gen]")).to_have_count(0)
    consume_browser_errors(page, http_error_console(400))


@pytest.mark.parametrize("select", [False, True], ids=["caret", "selection"])
def test_a_refused_answer_keeps_the_place_the_user_has_in_the_next_one(
    held_events, serve, select
):
    """An answer the log refuses comes back to the field ahead of the one the user has
    begun since, and leaves the caret or selection in their own words though
    both begin alike, so the next key lands where they were and the draft holds both
    (skills/leaf/SOUL.md, "Leaf drops words the user typed only when it knows they no
    longer want them")."""
    browser, held = held_events
    page = open_page(browser, serve(QUESTION_PAGE))
    form = page.locator("#jobs .lf-options-write")
    field = text_field(form, name="Something else", exact=True)
    add = form.get_by_role("button", name="Add", exact=True)
    write(field, "Move the heater")
    add.click(no_wait_after=True)
    holding(page, held, 1, "the first answer")
    expect(field).to_have_js_property("value", "")
    write(field, "Move the chairs")
    # A selection of the answer's first word, or a caret inside it.
    field.evaluate(
        f"box => box.setSelectionRange({0 if select else 2}, {4 if select else 2})"
    )

    refuse(page, held)
    expect(field).to_have_js_property("value", "Move the heater\n\nMove the chairs")
    page.keyboard.type("X")
    typed = "X the chairs" if select else "MoXve the chairs"
    expect(field).to_have_js_property("value", f"Move the heater\n\n{typed}")
    assert [draft["text"] for draft in stored_drafts(page).values()] == [
        f"Move the heater\n\n{typed}"
    ]
    consume_browser_errors(page, http_error_console(400))


def test_a_reply_held_by_a_twice_refused_comment_is_the_one_last_written(
    held_events, serve
):
    """A reply a refused comment holds goes back into the box under the thread its
    resend opens, and what the user writes there is the reply now: a second refusal
    holds that, not the earlier words beside it."""
    browser, held = held_events
    page = open_page(browser, serve(LONG_PAGE))
    write(page_comment(page), "The parent.")
    page.locator(FIELD_SEND).click()
    write(page.locator(PANEL_REPLY), "Child 1")
    holding(page, held, 1, "the parent")
    refuse(page, held)
    assert (stored_draft(page, "general") or {}).get("held") == "Child 1"

    # Resume writing leads back to the parent's words, where Enter sends them again.
    page.keyboard.press("Escape")
    page.keyboard.press("g")
    page.keyboard.press("i")
    expect(page_comment(page)).to_be_focused()
    page.keyboard.press("Enter")
    holding(page, held, 1, "the parent sent again")
    reply = page.locator(PANEL_REPLY)
    expect(reply).to_have_js_property("value", "Child 1")
    write(reply, "Corrected")
    refuse(page, held)
    assert (stored_draft(page, "general") or {}).get("held") == "Corrected"
    consume_browser_errors(
        page,
        http_error_console(400),
        {"code": "words-left-screen", "words": "Child 1"},
        {"code": "words-left-screen", "words": "Corrected"},
    )


def test_a_reply_erased_under_a_second_refused_comment_leaves_the_first(
    held_events, serve
):
    """Two page comments sent before either is answered, a reply written under each and
    the second erased: when the log refuses both, the first reply waits in the page's
    draft for the thread a resend opens, since the empty one adds nothing to it."""
    browser, held = held_events
    page = open_page(browser, serve(LONG_PAGE))
    for comment, child in (("Comment 1.", "Child 1"), ("Comment 2.", "Child 2")):
        write(page_comment(page), comment)
        page.locator(FIELD_SEND).click()
        write(page.locator(PANEL_REPLY), child)
    write(page.locator(PANEL_REPLY), "")
    holding(page, held, 1, "the first comment")

    refuse(page, held)
    holding(page, held, 1, "the second comment")
    refuse(page, held)
    assert (stored_draft(page, "general") or {}).get("held") == "Child 1"
    consume_browser_errors(page, http_error_console(400))


def test_replies_under_two_refused_page_comments_both_come_back(held_events, serve):
    """Two page comments sent before either is answered, a reply written under each:
    when the log refuses both, both comments' words and both replies wait in the page's
    draft, the replies held for the thread its next send opens."""
    browser, held = held_events
    page = open_page(browser, serve(LONG_PAGE))
    for comment, child in (("Comment 1.", "Child 1"), ("Comment 2.", "Child 2")):
        write(page_comment(page), comment)
        page.locator(FIELD_SEND).click()
        write(page.locator(PANEL_REPLY), child)
    holding(page, held, 1, "the first comment")

    refuse(page, held)
    holding(page, held, 1, "the second comment")
    refuse(page, held)
    general = stored_draft(page, "general") or {}
    assert sorted(general.get("text", "").split("\n\n")) == ["Comment 1.", "Comment 2."]
    assert sorted(general.get("held", "").split("\n\n")) == ["Child 1", "Child 2"]
    consume_browser_errors(
        page,
        http_error_console(400),
        {"code": "words-left-screen", "words": "Child 1"},
        {"code": "words-left-screen", "words": "Child 2"},
    )


def test_a_refused_anchored_comments_reply_comes_back_with_its_resend(
    held_events, serve
):
    """The reply a refusal hands back is part of the comment's draft on its passage, so
    resumed there and sent again, the comment's new thread has the reply back in its
    box."""
    browser, held = held_events
    page = open_page(browser, serve(LONG_PAGE))
    parent = "The anchored parent the server will refuse."
    compose(page, "#p3", parent)
    page.keyboard.press("Enter")
    holding(page, held, 1, "the anchored parent")
    card = page.locator(".lf-margin-preview .lf-page-thread")
    expect(card).to_have_count(1)
    reply = "A reply under the anchored parent."
    write(card.locator("leaf-text").first, reply)
    card.get_by_role("button", name="Send", exact=True).click()

    attempt = held[0].request.post_data_json["attempt"]
    anchor = held[0].request.post_data_json["anchor"]
    with page.expect_response(lambda response: "/api/event" in response.url):
        held.pop(0).fulfill(
            status=400,
            json={
                "ok": False,
                "attempt": attempt,
                "error": "refused before append",
                "final": True,
            },
        )
    expect_panel_says(page, "Reply kept — it comes back once its comment is saved")

    page.locator("h1").click()
    page.keyboard.press("g")
    page.keyboard.press("i")
    field = page.locator(".lf-response-control")
    expect(field).to_be_focused()
    expect(field).to_have_js_property("value", parent)
    page.keyboard.press("Enter")
    holding(page, held, 1, "the parent sent again")
    held.pop(0).continue_()
    page.unroute("**/api/event")
    round_trip(page)
    sent = next(
        event
        for event in events_model.read_events(serve.page_dir)
        if event.get("text") == parent
    )
    assert sent["anchor"] == anchor
    thread = page.locator(".lf-margin-preview .lf-page-thread")
    expect(thread.locator("leaf-text").first).to_have_js_property("value", reply)
    consume_browser_errors(page, http_error_console(400))


def test_a_refused_comment_takes_its_message_back_and_returns_the_words(
    held_events, serve
):
    """A refusal leaves nothing behind and the words back where they were written.

    The user has moved on from the field to the pending thread's view by the time the
    refusal lands. The view goes with the thread, so the caret goes back to the words,
    in the field that stands for the page again."""
    browser, held = held_events
    page = open_page(browser, serve(LONG_PAGE))
    box = page_comment(page)
    words = "The comment the server will refuse."
    write(box, words)
    page.locator(FIELD_SEND).click()
    holding(page, held, 1, "the general send")
    attempt = held[0].request.post_data_json["attempt"]
    pending = page.locator(f'{PANEL_THREAD}[data-lf-thread="pending:{attempt}"]')
    expect(pending).to_be_visible()
    assert thread_reading.thread_row(page, attempt), "the sent thread is not listed"
    # The thread's view is the stop the user is located on.
    pending.focus()
    expect(pending).to_be_focused()

    with page.expect_response(lambda response: "/api/event" in response.url):
        held.pop(0).fulfill(
            status=400,
            json={
                "ok": False,
                "attempt": attempt,
                "error": "refused before append",
                "final": True,
            },
        )
    expect(pending).to_have_count(0)
    assert thread_reading.thread_row(page, attempt) is None, (
        "the refused thread is still listed"
    )
    # The view the user was located on went with the thread, so the field stands for the page
    # again with the words in it and the caret in them, and the refusal needs no
    # address for them.
    expect(box).to_be_focused()
    expect(box).to_have_js_property("value", words)
    expect_panel_says(page, "Comment not saved — refused before append")
    assert "Draft kept" not in panel_says(page)
    assert stored_draft_text(page, "general") == words
    assert not [
        event
        for event in events_model.read_events(serve.page_dir)
        if event.get("text") == words
    ]
    consume_browser_errors(page, http_error_console(400))


def test_every_message_send_says_so_to_a_user_listening(held_events, serve):
    """A send whose result the user cannot see still reaches them.

    The message shown in the thread is the whole acknowledgement for a user
    looking at it, which is why no box writes a success notice for it. But neither the
    seat nor the Threads list is a live region, so for a user listening to the page
    that send would pass in silence. `post` says it once, where a gesture is first known
    to be a message, which is what covers every box that sends one.
    """
    browser, held = held_events
    page = open_page(browser, serve(SEATED_QUESTION_PAGE))
    live = page.locator(".lf-live")
    seat, field = open_seat_box(page, "#jobs")
    press = seat.locator(".lf-compose-submit")
    write(field, "A remark whose arrival nothing else will say.")
    press.click()
    # Held: the gesture is the only thing that can have written the region, and the
    # words are said before the log has answered rather than because it did.
    holding(page, held, 1, "the send")
    expect(live).to_have_text("Message added")

    held.pop(0).continue_()
    page.unroute("**/api/event")
    round_trip(page)


def test_a_first_answer_leaves_a_later_sends_words_masked(held_events, serve):
    """One box, two sends: answering the first must not hand back the second's words.

    A send empties the box it was written in and masks that generation, so this
    document stops showing words it is now showing in the thread. The answer lifts that
    mask — and lifting whichever mask happens to be current, rather than the one this
    send put there, lifts a later send's: words the user is already watching as a
    pending reply go back on offer while that reply is still in flight. The outbox
    delivers in order, so the first answer always lands while the second send is
    unanswered. That makes the window ordinary rather than rare.
    """
    browser, held = held_events
    url = serve(SEATED_QUESTION_PAGE)
    root = append_carried_log_record(
        serve.page_dir,
        {
            "kind": "comment",
            "author": "user",
            "revision": 1,
            "anchor": {"element": "jobs"},
            "text": "Which job comes first?",
        },
    )
    page = open_page(browser, url)
    thread = page.locator(f'#jobs .lf-page-thread[data-lf-thread="{root["id"]}"]')
    reply = thread.locator("leaf-text")
    send = thread.get_by_role("button", name="Send", exact=True)

    first = "The reply already on its way."
    write(reply, first)
    send.click()
    holding(page, held, 1, "the first reply send")
    expect(reply).to_have_js_property("value", "")

    second = "The reply the user is watching."
    write(reply, second)
    send.click()
    expect(reply).to_have_js_property("value", "")
    # Both stand, in the order they were written. A card gains messages by insertion,
    # and a receipt acknowledging an earlier one sits between them.
    expect(thread.locator(".lf-msg").last).to_contain_text(second)
    expect(thread.locator(".lf-msg").nth(-2)).to_contain_text(first)

    held.pop(0).continue_()
    holding(page, held, 1, "the second reply send, once the first is answered")

    # What the draft offers a box that reads it (`loadDraft`). The boxes alone would not
    # say this: nothing repaints one when a mask is lifted, so the offer stands unseen
    # until some view of this thread is next built and reads it.
    assert tab_drafts.holds_words(page, f"reply:{root['id']}", None), (
        "the second send's words were offered back while in flight"
    )
    expect(reply).to_have_js_property("value", "")

    held.pop(0).continue_()
    page.unroute("**/api/event")
    round_trip(page)
    spoken = thread.locator(".lf-msg").all_inner_texts()
    assert [
        words for words in (first, second) if not any(words in s for s in spoken)
    ] == []


@pytest.mark.parametrize("same_thread", [False, True])
def test_a_held_reply_send_leaves_a_later_reply_box_focused(
    held_events, serve, same_thread
):
    """A later draft keeps its focus and remains visible when a reply arrives.

    The long sent message tests reflow above a draft in the same thread; the other
    thread tests a user who has moved on to another one in the panel.
    """
    browser, held = held_events
    url = serve(LONG_PAGE, comments=8)
    ids = [
        event["id"]
        for event in events_model.read_events(serve.page_dir)
        if event["kind"] == "comment"
    ]
    first_id = ids[0]
    later_id = first_id if same_thread else ids[-1]
    page = open_page(browser, url)
    page.emulate_media(reduced_motion="reduce")
    open_panel_thread(page, first_id)
    reply = page.locator(PANEL_REPLY)
    sent = "\n\n".join(["The first reply is in flight."] * 15)
    write(reply, sent)
    page.locator(FIELD_SEND).click()
    holding(page, held, 1, "the first reply send")

    if not same_thread:
        open_panel_thread(page, later_id)
    later = page.locator(PANEL_REPLY)
    later.click()
    newer = "The later reply keeps the user here.\n" * (14 if same_thread else 1)
    write(later, newer)
    expect(later).to_be_focused()
    expect(later).to_be_in_viewport()

    held.pop(0).continue_()
    page.unroute("**/api/event")
    round_trip(page)
    assert events_model.read_events(serve.page_dir)[-1]["text"] == sent
    if same_thread:
        expect(page.locator(f"{PANEL_THREAD} .lf-msg").last).to_contain_text(
            "The first reply is in flight."
        )
    expect(page.locator(f'{PANEL_THREAD}[data-lf-thread="{later_id}"]')).to_be_visible()
    expect(later).to_be_focused()
    expect(later).to_have_js_property("value", newer)
    expect(later).to_be_in_viewport()


def test_a_held_reply_send_leaves_the_panel_closed(held_events, serve):
    """Putting the thread away during delivery is later than sending the reply."""
    browser, held = held_events
    url = serve(LONG_PAGE)
    root = panel_comment(serve.page_dir, "Which job comes first?")
    page = open_page(browser, url)
    page.emulate_media(reduced_motion="reduce")
    open_panel_thread(page, root)
    reply = page.locator(PANEL_REPLY)
    write(reply, "Send this while I return to reading.")
    page.locator(FIELD_SEND).click()
    holding(page, held, 1, "the reply send")

    page.locator(".lf-fp-close").click()
    panel_settled(page, open=False)
    current_location = page.evaluate("() => document.activeElement.className")
    held.pop(0).continue_()
    page.unroute("**/api/event")
    round_trip(page)
    assert events_model.read_events(serve.page_dir)[-1]["text"] == (
        "Send this while I return to reading."
    )
    panel_settled(page, open=False)
    assert page.evaluate("() => document.activeElement.className") == current_location


def test_a_held_reply_send_preserves_a_later_scroll(browser, serve):
    """A wheel can move the reading place while the user is located in the thread the
    reply was sent in; its delivery moves neither."""
    url = serve(LONG_PAGE)
    (root,) = seed_panel_threads(serve.page_dir, 1, long_index=0, messages=20)
    page = open_page(browser, url)
    page.emulate_media(reduced_motion="reduce")
    view = open_panel_thread(page, root)
    # Opening the thread reads the agent's turns; that lands before the reply is held.
    round_trip(page)
    held = []
    page.route("**/api/event", lambda route: held.append(route))
    reply = page.locator(PANEL_REPLY)
    write(reply, "A reply whose delivery is slow.")
    page.keyboard.press("ControlOrMeta+Enter")
    holding(page, held, 1, "the reply send")
    assert held[0].request.post_data_json["kind"] == "reply"
    expect(view.locator(".lf-msg").last).to_contain_text(
        "A reply whose delivery is slow."
    )

    bounds = view.bounding_box()
    page.mouse.move(
        bounds["x"] + bounds["width"] / 2, bounds["y"] + bounds["height"] / 2
    )
    page.mouse.wheel(0, -3500)
    page.wait_for_function("view => view.scrollTop < 1", arg=view.element_handle())
    expect(view).to_be_focused()
    opening = view.locator(".lf-msg").first
    before = opening.evaluate("node => node.getBoundingClientRect().top")

    held.pop(0).continue_()
    page.unroute("**/api/event")
    round_trip(page)
    expect(reply).to_have_js_property("value", "")
    expect(view.locator(".lf-msg").last).to_contain_text(
        "A reply whose delivery is slow."
    )
    assert opening.evaluate(
        "node => node.getBoundingClientRect().top"
    ) == pytest.approx(before, abs=1)
    expect(view).to_be_focused()


def test_a_held_comment_send_leaves_a_later_reply_box_focused(browser, serve):
    """Opening a reply while a new comment is in flight is a later gesture. The
    comment still appears, but its arrival must not move focus into its new thread."""
    url = serve(LONG_PAGE, comments=2)
    later_id = next(
        event["id"]
        for event in events_model.read_events(serve.page_dir)
        if event["kind"] == "comment"
    )
    page = open_page(browser, url)
    select_words(page, "#p3")
    expect(page.locator(".lf-response-control")).to_be_visible()
    page.locator(".lf-response-control").click()
    write(
        page.locator(".lf-anchored-comment-box-draft leaf-text"),
        "The earlier comment in flight.",
    )

    held = []
    page.route("**/api/event", lambda route: held.append(route))
    page.keyboard.press("ControlOrMeta+Enter")
    holding(page, held, 1, "the comment send")

    # Another thread than the one in flight.
    open_panel_thread(page, later_id)
    later = page.locator(PANEL_REPLY)
    later.click()
    write(later, "The later reply keeps the user here.")
    later.evaluate("ta => ta.setSelectionRange(9, 9)")
    expect(later).to_be_focused()

    held[0].continue_()
    page.unroute("**/api/event")
    round_trip(page)
    assert [
        event["text"]
        for event in events_model.read_events(serve.page_dir)
        if event["kind"] == "comment"
    ][-1] == "The earlier comment in flight."
    expect(page.locator(f'{PANEL_THREAD}[data-lf-thread="{later_id}"]')).to_be_visible()
    expect(later).to_be_focused()
    expect(later).to_have_js_property("value", "The later reply keeps the user here.")
    assert later.evaluate("ta => ta.selectionStart") == 9


def test_a_held_comment_send_leaves_the_passage_picked_out_behind_it(
    held_events, serve
):
    """A comment's send must not take a newer passage selection with its focus handoff.

    The newer selection remains native and keeps its response field available while the
    earlier send becomes a thread behind it.

    Held rather than raced: the window is one request's flight, and a machine quick
    enough closes it before the next gesture. A loaded one leaves it open, where the 💬
    for the passage picked out after a send would never come up.

    The next passage is the one above the first, because the sent comment's card stands
    under its passage, over whatever follows it. The card is placed and revealed some
    frames after the send, so a passage below would be reachable only on a machine
    quick enough to press it before the card arrived."""
    browser, held = held_events
    page = open_page(browser, serve(NOTED_PAGE))
    select_words(page, "#p2")
    expect(page.locator(".lf-response-control")).to_be_visible()
    page.locator(".lf-response-control").click()
    write(page.locator(".lf-anchored-comment-box-draft leaf-text"), "The first remark.")

    page.keyboard.press("ControlOrMeta+Enter")
    holding(page, held, 1, "the comment send")
    # Every machine reaches the next gesture with the card open, as a user would.
    expect(page.locator(".lf-margin-preview[data-lf-thread-placement]")).to_be_visible()

    # The user picks out their next passage while the first send is still in the wire.
    passage = " ".join(page.locator("#p1").inner_text().split())
    select_words(page, "#p1")
    expect(page.locator(".lf-response-control")).to_be_visible()
    expect(page.locator(".lf-response-control")).to_have_js_property("value", "")
    expect(page.locator(".lf-response-control")).not_to_be_focused()

    held.pop(0).continue_()
    page.unroute("**/api/event")
    round_trip(page)
    # The earlier comment is the page's one thread.
    assert [
        event["text"]
        for event in events_model.read_events(serve.page_dir)
        if event["kind"] == "comment"
    ] == ["The first remark."]

    # The send landed behind them and left the passage picked out. Read as the user's
    # own next gesture rather than as the button's rendering: the button is a state that
    # only a fresh decision repaints, so it stands wherever the last one left it — while
    # the key that comments on a selection reads the live one, and answers the general
    # box where there is none.
    assert pending_text(page) == passage, (
        "the send's landing lost the passage the user had picked out"
    )
    expect(page.locator(".lf-response-control")).not_to_be_focused()
    expect(page.locator(".lf-anchored-comment-box-draft")).to_be_visible()
    assert anchored_comment_box_quote(page).strip("“”") == passage


def test_a_held_comment_send_leaves_a_later_keyboard_comment_open(held_events, serve):
    """The Comment opened with `s` is later than a comment already in flight."""
    browser, held = held_events
    page = open_page(browser, serve(NOTED_PAGE))
    compose(page, "#p1", "The first remark.")

    page.keyboard.press("ControlOrMeta+Enter")
    holding(page, held, 1, "the comment send")

    # Leave the sending field, then use the keyboard Comment path on p2.
    page.keyboard.press("Escape")
    expect(page.locator(".lf-response-control")).to_be_hidden()
    page.keyboard.press("s")
    expect(page.locator(".lf-select-mode-hint")).not_to_have_count(0)
    target_code = page.evaluate(
        """() => {
          const top = document.querySelector('#p2').getBoundingClientRect().top;
          return [...document.querySelectorAll('.lf-select-mode-hint')]
            .sort((a, b) => Math.abs(a.getBoundingClientRect().top - top)
                          - Math.abs(b.getBoundingClientRect().top - top))[0]
            .dataset.lfHintCode;
        }"""
    )
    page.keyboard.type(target_code)
    expect(page.locator(".lf-response-control")).to_be_focused()
    expect(page.locator("#p2")).to_have_attribute(
        "data-lf-mark", re.compile(r"\bpending\b")
    )
    expect(page.locator(".lf-anchored-comment-box")).to_have_attribute(
        "aria-label", re.compile(r"^Respond to paragraph")
    )

    held.pop(0).continue_()
    page.unroute("**/api/event")
    round_trip(page)

    # The earlier comment is the page's one thread.
    assert [
        event["text"]
        for event in events_model.read_events(serve.page_dir)
        if event["kind"] == "comment"
    ] == ["The first remark."]
    expect(page.locator(".lf-response-control")).to_be_focused()
    expect(page.locator("#p2")).to_have_attribute(
        "data-lf-mark", re.compile(r"\bpending\b")
    )
    expect(page.locator(".lf-anchored-comment-box")).to_have_attribute(
        "aria-label", re.compile(r"^Respond to paragraph")
    )
    assert anchored_comment_box_quote(page).endswith("A short second passage.")


def test_a_held_thread_send_cannot_clear_a_newer_raw_draft(browser, serve, one_user):
    """Settlement compares raw words, so an older POST cannot erase a later edit."""
    url = serve(SEATED_QUESTION_PAGE)
    root = append_carried_log_record(
        serve.page_dir,
        {
            "kind": "comment",
            "author": "user",
            "revision": 1,
            "anchor": {"element": "jobs"},
            "text": "What should the order be?",
        },
    )
    first = open_page(browser, url, context=one_user)
    second = open_page(browser, url, context=one_user)
    thread = first.locator(f'#jobs .lf-page-thread[data-lf-thread="{root["id"]}"]')
    inline = thread.locator("leaf-text")
    second_inline = second.locator(
        f'#jobs .lf-page-thread[data-lf-thread="{root["id"]}"] leaf-text'
    )
    sent_raw = "  Send this part first.  "
    newer_raw = "  A later thought stays raw.  "
    write(inline, sent_raw)
    expect(second_inline).to_have_js_property("value", sent_raw)

    held = []
    first.route("**/api/event", lambda route: held.append(route))
    thread.get_by_role("button", name="Send", exact=True).click()
    holding(first, held, 1, "the older reply")
    write(second_inline, newer_raw)
    expect(inline).to_have_js_property("value", newer_raw)

    held[0].continue_()
    first.unroute("**/api/event")
    round_trip(first)
    expect(inline).to_have_js_property("value", newer_raw)
    expect(second_inline).to_have_js_property("value", newer_raw)
    # This root was appended by the agent, so it carries no attempt and its reply draft
    # keys by the id, which for such a thread never changes either.
    assert stored_draft_text(first, f"reply:{root['id']}") == newer_raw
    replies = [
        event
        for event in events_model.read_events(serve.page_dir)
        if event["kind"] == "reply"
    ]
    assert [event["text"] for event in replies] == [sent_raw]


def test_a_held_selection_comment_preserves_a_newer_exact_draft(held_events, serve):
    """A selection send owns one anchored comment box generation, not the passage.

    The send takes its own words with it — they stand in the thread it drew before the
    log has answered — and the anchored comment box opened again on that passage holds a generation
    of its own, which the older answer must not settle."""
    browser, held = held_events
    page = open_page(browser, serve(LONG_PAGE))
    old = "The selected passage needs this first comment."
    newer = "  A newer selection comment remains in the anchored comment box.  "
    compose(page, "#p3", old)
    page.keyboard.press("ControlOrMeta+Enter")
    holding(page, held, 1, "the selection comment")
    expect(page.locator("[data-lf-attempt]").first).to_contain_text(old)

    compose(page, "#p3", newer)
    box = page.locator(".lf-anchored-comment-box-draft leaf-text")
    held.pop(0).continue_()
    page.unroute("**/api/event")
    round_trip(page)
    expect(page.locator(".lf-anchored-comment-box-draft")).to_be_visible()
    expect(box).to_have_js_property("value", newer)
    comments = [
        event
        for event in events_model.read_events(serve.page_dir)
        if event["kind"] == "comment"
    ]
    assert [event["text"] for event in comments] == [old]
    assert comments[0]["attempt"]


def test_a_comment_logged_under_an_empty_box_on_its_passage_leaves_the_box(
    held_events, serve
):
    """The box opened again on a passage before its last comment is logged holds none of
    that comment's words, so logging it leaves the box, and the next key lands there."""
    browser, held = held_events
    page = open_page(browser, serve(LONG_PAGE))
    compose(page, "#p3", "The first comment.")
    page.keyboard.press("ControlOrMeta+Enter")
    holding(page, held, 1, "the first comment")
    compose(page, "#p3")

    held.pop(0).continue_()
    page.unroute("**/api/event")
    round_trip(page)
    page.keyboard.type("Next")
    box = page.locator(".lf-anchored-comment-box-draft leaf-text")
    expect(box).to_be_focused()
    expect(box).to_have_js_property("value", "Next")


def test_taking_back_a_message_puts_its_words_back_in_its_box(browser, serve):
    """Undo takes a sent message back to draft rather than discarding it. A reply's
    words go back to its thread's reply box, and those of the comment that opened the
    thread to the page's field it was written in, where Resume writing goes. The thread
    went with the comment, so the words in its reply box follow the comment's there."""
    page = open_page(browser, serve(LONG_PAGE))
    comment, reply = "The comment that opens a thread.", "A reply under it."
    write(page_comment(page), comment)
    with sending(page, "the comment"):
        page.keyboard.press("Enter")
    write(page.locator(PANEL_REPLY), reply)
    with sending(page, "the reply"):
        page.keyboard.press("Enter")
    page.keyboard.press("Escape")
    undo(page)
    expect(page.locator(PANEL_REPLY)).to_have_js_property("value", reply)
    undo(page)
    box = panel_field(page)
    expect(box).to_have_attribute("name", "comment")
    expect(box).to_have_js_property("value", f"{comment}\n\n{reply}")
    assert [record["text"] for record in stored_drafts(page).values()] == [
        f"{comment}\n\n{reply}"
    ]
    page.locator("body").focus()
    page.keyboard.press("g")
    page.keyboard.press("i")
    expect(box).to_be_focused()


@pytest.mark.parametrize("gesture", ["comment", "rewrite"])
def test_resume_writing_opens_the_shut_box_an_undo_gives_words_back_to(
    browser, serve, gesture
):
    """A comment on a passage goes back to its passage's draft, whose box is down, and
    a rewrite to its message's rewrite, whose editor is shut. Resume writing opens that
    box holding the words. Undoing two rewrites in a row gives back the newest, which
    holds the whole message, over the words first sent, so the box doesn't say that the
    message has changed."""
    url = serve(LONG_PAGE)
    words = "Words the user wrote, then took back."
    sent = words if gesture == "comment" else "The words first sent."
    root = panel_comment(serve.page_dir, sent, {"element": "p3"})
    rewrites = ("The first rewrite.", words) if gesture == "rewrite" else ()
    base = root
    for text in rewrites:
        base = append_carried_log_record(
            serve.page_dir,
            {
                "kind": "edit",
                "author": "user",
                "revision": 1,
                "message": root,
                "base": base,
                "text": text,
            },
        )["id"]
    page = open_page(browser, url)
    open_panel_thread(page, root)
    page.keyboard.press("Escape")
    undo(page)
    if gesture == "rewrite":
        undo(page)
    page.locator("body").focus()
    page.keyboard.press("g")
    page.keyboard.press("i")
    box = page.locator(
        ".lf-response-control" if gesture == "comment" else ".lf-msg-editor leaf-text"
    )
    expect(box).to_be_focused()
    expect(box).to_have_js_property("value", words)
    expect(page.get_by_text("changed since this edit began")).to_have_count(0)


@pytest.mark.parametrize("engine", ["browser", "firefox_browser"])
def test_words_typed_after_an_undo_replace_the_ones_taken_back(request, serve, engine):
    """The user comments on a passage, undoes it, and later comments there again without
    a look at the box, which holds the words they took back. Only the new words go out."""
    page = open_page(request.getfixturevalue(engine), serve(LONG_PAGE))
    for words in ("Drop this.", "Make it shorter."):
        select_words(page, "#p3")
        page.keyboard.press("c")
        expect(page.locator(".lf-anchored-comment-box leaf-text")).to_be_focused()
        page.keyboard.type(words)
        with sending(page, "the comment"):
            page.keyboard.press("Enter")
        page.keyboard.press("Escape")
        if words == "Drop this.":
            undo(page)
            round_trip(page)
    sent = [
        event["text"]
        for event in events_model.read_events(serve.page_dir)
        if event["kind"] == "comment"
    ]
    assert sent == ["Drop this.", "Make it shorter."]


WIDGET_WORDS_PAGE = leaf_page(
    "Widget words",
    "<h1>Widget words</h1>"
    '<lf-draft id="note"><pre>Saved words.</pre></lf-draft>'
    '<lf-group id="ship"><h2>Ship it now?</h2>'
    '<lf-options id="pick"><lf-option id="pick-a">Ship it</lf-option>'
    '<lf-option id="pick-b">Hold it</lf-option></lf-options></lf-group>',
)


@pytest.mark.parametrize("widget", ["lf-draft", "lf-options"])
def test_taking_back_a_widget_s_words_puts_them_back_in_its_box(browser, serve, widget):
    """Undo takes back to draft the words a widget's gesture recorded, as it takes a
    message's, to the draft Leaf keeps for the widget's verb: an `lf-draft` edit's to
    its editor, which stays shut over the words the undo restores, as a rewrite's does,
    and an answer in words to the field it was written in. Resume writing goes to them.
    Undoing two edits in a row gives back the newest, which holds the whole draft."""
    page = open_page(browser, serve(WIDGET_WORDS_PAGE))
    words = "Words the user wrote, then took back."
    if widget == "lf-draft":
        box = page.locator("#note leaf-text")
        for saved in ("Words first saved.", words):
            draft_control(page, "edit", "note").click()
            write(box, saved)
            with sending(page, "the edit"):
                press_draft_control(page, "save", "note")
            expect(box).to_have_count(0)
        undo(page)
        expect(page.locator("#note .lf-draft-body")).to_have_text("Words first saved.")
        undo(page)
        expect(page.locator("#note .lf-draft-body")).to_have_text("Saved words.")
        expect(box).to_have_count(0)
    else:
        box = text_field(
            page.locator("#pick .lf-options-write"), name="Something else", exact=True
        )
        write(box, words)
        with sending(page, "the answer in words"):
            page.keyboard.press("Enter")
        expect(page.locator("#pick lf-option[data-lf-gen]")).to_have_count(1)
        expect(box).to_have_js_property("value", "")
        # Out of the field, whose ⌘Z takes back its own typing.
        page.keyboard.press("Escape")
        undo(page)
        expect(page.locator("#pick lf-option[data-lf-gen]")).to_have_count(0)
        expect(box).to_have_js_property("value", words)
    assert [record["text"] for record in stored_drafts(page).values()] == [words]
    page.locator("body").focus()
    page.keyboard.press("g")
    page.keyboard.press("i")
    expect(box).to_be_focused()
    expect(box).to_have_js_property("value", words)


# A package's own widget whose verb declares the words it records, with no code for undo.
NOTE_WIDGET = (WIDGET_FIXTURES / "note-box.js").read_text()


def test_a_package_widget_that_declares_its_words_gets_them_back_on_undo(
    browser, serve, tmp_path, monkeypatch
):
    """Leaf keeps a widget's words under the widget and the verb that records them, so
    any package's widget whose verb declares its words gets them back in its box on
    undo, and Resume writing reaches them, with no code of its own for either."""
    monkeypatch.chdir(tmp_path)
    package = tmp_path / ".leaf"
    add_test_widget(package, "lf-note", upgrade=True)
    registry_path = package / "registry.json"
    declarations = json.loads(registry_path.read_text())
    declarations["lf-note"] |= {
        "content": "data",
        "verbs": {"write": {"record": {"kind": "body"}}},
        "example": '<lf-note id="note-example"><pre>Saved words.</pre></lf-note>',
    }
    registry_path.write_text(json.dumps(declarations, indent=2))
    (package / "widgets" / "lf-note.js").write_text(NOTE_WIDGET)
    url = serve(
        leaf_page(
            "Note", '<h1>Note</h1><lf-note id="note"><pre>Saved words.</pre></lf-note>'
        ),
        packages=(*EXAMPLE_PACKAGES, "./.leaf"),
    )
    page = open_page(browser, url)
    box = page.get_by_role("textbox", name="Note")
    words = "Words the user wrote, then took back."
    write(box, words)
    with sending(page, "the note"):
        page.get_by_role("button", name="Save", exact=True).click()
    expect(page.locator("#note .note-saved")).to_have_text(words)
    expect(box).to_have_js_property("value", "")
    undo(page)
    expect(page.locator("#note .note-saved")).to_have_text("Saved words.")
    expect(box).to_have_js_property("value", words)
    page.locator("body").focus()
    page.keyboard.press("g")
    page.keyboard.press("i")
    expect(box).to_be_focused()
