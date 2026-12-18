"""The real-browser gate the broad selection keeps."""

import re

import pytest
from browser.margin import MARGIN_EDITOR_ROOTS
from interact_support import record_claim
from model_folds import leaf_page
from playwright.sync_api import expect
from render_cases_interaction import PANEL_PAGE, panel_comment
from render_harness import (
    DRAFT_BOXES,
    caret_truthful_probe,
    draft_box_parity_diffs,
    draft_control,
    expect_questions_answered,
    hold_routes,
    holding,
    open_page,
    press_draft_control,
    resized,
    round_trip,
    scroll_settled,
    undo,
)

from leaf.log import event_log as events_model
from leaf.pages.render_check import version as render_check_model
from leaf.source.render_probes import rendered
from leaf_dev.example_data import named_source


def test_a_shipped_page_passes_the_real_browser_gate(browser, serve):
    example = named_source("ship-review")
    assert render_check_model.render_revision(browser, serve(example)).failures == []


def test_ship_review_questions_are_directly_answerable(browser, serve):
    example = named_source("ship-review")
    page = open_page(browser, serve(example))

    expect_questions_answered(page, "1/3")
    expect(page.locator("#off-workaround-review .lf-pick")).to_have_count(2)
    expect(page.locator("#off-workaround-review .lf-pick").first).to_be_visible()
    expect(page.locator("#off-workaround-approve .lf-pick")).to_have_attribute(
        "aria-checked", "true"
    )
    expect(page.locator("body")).to_have_attribute("data-lf-applied", "2")
    page.locator("#off-workaround-review .lf-pick").first.click()
    expect_questions_answered(page, "0/3")
    undo(page)
    expect_questions_answered(page, "1/3")


@pytest.mark.parametrize("size", [(1200, 520), (1000, 429)])
@pytest.mark.parametrize("prior_turns", [1, 5])
def test_a_sent_margin_reply_shows_its_words_while_delivery_is_pending(
    browser, serve, size, prior_turns
):
    """Sending reveals the new turn, including when its POST cannot complete.

    The editor is outside the margin transcript's scrollport. Reusing its former
    scroll offset after adding a turn leaves only the new turn's metadata above
    the editor, with the words clipped below the transcript's foot.
    """
    history = (
        "The current keyboard API forwards the widget commands at the question. "
        "Numbers stay active while you read the question or operate the widget, "
        "and disappear while typing or after moving outside that scope. "
    )
    url = serve(PANEL_PAGE)
    record_claim(serve.page_dir)
    root = panel_comment(
        serve.page_dir, "Opening turn. " + history, {"element": "how-store"}
    )
    for turn in range(prior_turns):
        events_model.append_event(
            serve.page_dir,
            {
                "kind": "reply",
                "author": "agent",
                "parent": root,
                "text": f"Turn {turn}. " + history,
            },
        )
    page = open_page(browser, url)
    resized(page, *size)
    page.locator('[data-lf-margin-for="how-store"] .lf-margin-marker').click()
    card = page.locator(f'.lf-margin-preview .lf-page-thread[data-lf-thread="{root}"]')
    rendered(page)
    # The card opens on its first unread message, the first of the agent's turns.
    expect(card.locator(".lf-msg", has_text="Turn 0.")).to_be_in_viewport()
    reply = card.locator("leaf-text")
    expect(reply).to_be_focused()
    words = "The sent reply must be readable above the reply box."
    page.keyboard.type(words)
    pending = []
    page.route("**/api/event", lambda route: pending.append(route))
    try:
        page.keyboard.press("ControlOrMeta+Enter")
        holding(page, pending, 1, "the margin reply")
        latest = card.locator(".lf-msg[data-lf-author=user]").last
        expect(latest.locator(".lf-msg-sending")).to_have_text(
            re.compile(r"^Queued for ")
        )
        body = latest.locator(".lf-msg-body")
        expect(body).to_have_text(words)
        # Allow subpixel rounding at the transcript's scroll edge.
        expect(body).to_be_in_viewport(ratio=0.99)
        assert pending, "The reply POST must still be pending when its body is checked"
    finally:
        # Cancel the held request before the page server waits for in-flight work.
        page.context.close()


@pytest.mark.parametrize("how", ["key", "pointer"])
def test_a_pending_reply_keeps_the_transcript_end_when_card_fitting_reduces_room(
    browser, serve, how
):
    """A reply sent by key or by Send shows its words at the transcript's end while
    its delivery is held, in the card of a page with no margin beside its words.

    The card's fitting can take room from the transcript after Send, leaving the
    scroll destination short of the transcript's moved end and hiding the reply's
    body. A narrow window opens the thread in the floating panel, so this holds the
    route where cards open. Hold delivery so admission cannot repaint and conceal the
    failure.
    """
    source = leaf_page(
        "Margin reply",
        "<div><h1>Reply beside a passage</h1>"
        '<section id="candidate"><h2>Candidate</h2>'
        "<p>Review this candidate and reply beside its passage.</p>"
        '<div style="height:600px"></div></section></div>',
        layout=None,
    )
    url = serve(source)
    record_claim(serve.page_dir)
    root = panel_comment(
        serve.page_dir,
        "the keybinding hints look bad? and are always there even when not active?",
        {"element": "candidate"},
    )
    events_model.append_event(
        serve.page_dir,
        {
            "kind": "reply",
            "author": "agent",
            "parent": root,
            "text": (
                "I removed the prototype’s manually painted option digits. The candidate "
                "now uses the runtime’s bottom shortcut bar: its numeric hints appear at "
                "the question or widget, and disappear while typing or outside that scope. "
                "I checked those transitions and native digit entry in the browser. Shared "
                "inline badges remain part of the proposed keyboard API; they need the "
                "same reachability reading as dispatch."
            ),
        },
    )
    page = open_page(browser, url)
    resized(page, 1000, 536)
    page.locator('[data-lf-margin-for="candidate"] .lf-margin-marker').click()
    card = page.locator(f'.lf-margin-preview .lf-page-thread[data-lf-thread="{root}"]')
    expect(card.locator("leaf-text")).to_be_focused()
    words = "Please scroll down to show this reply."
    page.keyboard.type(words)
    pending = []

    def hold_reply(route):
        if route.request.post_data_json["kind"] == "reply":
            pending.append(route)
        else:
            route.continue_()

    page.route("**/api/event", hold_reply)
    try:
        if how == "key":
            page.keyboard.press("ControlOrMeta+Enter")
        else:
            card.locator(".lf-thread-send").click()
        holding(page, pending, 1, "the pending reply")
        latest = card.locator(".lf-msg[data-lf-author=user]").last
        expect(latest.locator(".lf-msg-sending")).to_have_text(
            re.compile(r"^Queued for ")
        )
        rendered(page)
        scroll_settled(page, ".lf-margin-preview .lf-thread-transcript")
        expect(latest.locator(".lf-msg-body")).to_have_text(words)
        expect(latest.locator(".lf-msg-body")).to_be_in_viewport(ratio=0.99)
        assert pending, "The reply POST must still be pending after fitting"
    finally:
        page.context.close()


def test_reading_keys_follow_a_submitted_comment_s_viewport(browser, serve):
    """A long submitted comment opens its card at the lines the editor showed.

    Reading keys must move that card's transcript, as native wheel/PageUp do, before
    and after delivery, and closing it must release the region before another comment
    opens a card.
    """
    source = leaf_page(
        "Read a submitted comment",
        '<h1>Read a submitted comment</h1><p id="topic">A passage to discuss.</p>'
        '<div style="height:900px"></div>',
    )
    page = open_page(browser, serve(source))
    resized(page, 1000, 700)
    words = "\n".join(
        f"Line {line:02d}: A long comment stays readable after submission."
        for line in range(30)
    )
    with hold_routes(
        page,
        "**/api/event",
        when=lambda route: route.request.post_data_json["kind"] == "comment",
    ) as pending:
        for _ in range(2):
            page.locator("#topic").click(modifiers=["Alt"], position={"x": 40, "y": 10})
            expect(page.locator(".lf-response-control")).to_be_focused()
            page.keyboard.insert_text(words)
            page.keyboard.press("ControlOrMeta+Enter")
            holding(page, pending, 1, "the submitted comment")
            message = page.locator(".lf-margin-preview .lf-msg").first
            body = page.locator(".lf-margin-preview .lf-thread-transcript")
            expect(message).to_contain_text("Line 29:")
            expect(message).to_have_attribute("data-lf-event", re.compile("pending:.*"))
            rendered(page)
            before = body.evaluate("body => body.scrollTop")
            assert before > 0, "The submitted comment must start at its last lines"
            for _ in range(15):
                page.keyboard.press("Tab")
                if body.evaluate("body => document.activeElement === body"):
                    break
            expect(body).to_be_focused()
            page.keyboard.press("u")
            page.wait_for_function(
                "before => document.querySelector('.lf-margin-preview .lf-thread-transcript').scrollTop < before",
                arg=before,
            )
            scroll_settled(page, ".lf-margin-preview .lf-thread-transcript")
            after = body.evaluate("body => body.scrollTop")
            assert after < before
            pending.pop().continue_()
            expect(message).not_to_have_attribute(
                "data-lf-event", re.compile("pending:.*")
            )
            rendered(page)
            assert abs(body.evaluate("body => body.scrollTop") - after) <= 1
            page.keyboard.press("d")
            page.wait_for_function(
                "after => document.querySelector('.lf-margin-preview .lf-thread-transcript').scrollTop > after",
                arg=after,
            )
            scroll_settled(page, ".lf-margin-preview .lf-thread-transcript")
            page.locator(".lf-margin-preview").get_by_role(
                "button", name="Close thread card"
            ).click()
            expect(page.locator(".lf-margin-preview")).to_be_hidden()


def test_a_draft_builds_from_empty_with_truthful_caret_focus_and_box_parity(
    browser, serve
):
    """Smoke gate for `lf-draft`: building a multi-block draft from empty with syntax
    keys keeps the caret truthful on headings, hard breaks, blank lines after lists,
    and un-formatted quotes; depth-1 Shift+Tab stays inside the draft while plain Tab
    reaches Save; and reopening the saved draft matches prose quote/item boxes and
    total height."""
    url = serve(
        leaf_page(
            "Draft smoke",
            '<h1>Draft smoke</h1><button id="before-draft" type="button">Before</button>'
            '<lf-draft id="notes"><pre></pre></lf-draft>',
        )
    )
    page = open_page(browser, url, init_script=MARGIN_EDITOR_ROOTS)
    draft = page.locator("#notes")
    editor = draft.locator("leaf-text")

    draft_control(page, "edit", "notes").click()
    expect(editor).to_be_focused()
    rendered(page)

    # Build heading, paragraph with bold + hard break, bullet list (then exit onto blank
    # line), and a blockquote (then exit with Shift+Tab), asserting caret truthfulness.
    page.keyboard.type("# Plan")
    page.keyboard.press("Enter")
    rendered(page)
    assert caret_truthful_probe(page, draft) is None

    page.keyboard.type("Some **bold** words")
    page.keyboard.press("Shift+Enter")
    page.keyboard.type("tight line")
    page.keyboard.press("Enter")
    rendered(page)
    assert caret_truthful_probe(page, draft) is None

    page.keyboard.type("- first")
    page.keyboard.press("Enter")
    page.keyboard.type("second")
    page.keyboard.press("Enter")
    page.keyboard.press("Enter")
    rendered(page)
    # Blank line after exiting a list stands at the plain margin with a truthful caret.
    assert caret_truthful_probe(page, draft) is None

    page.keyboard.type("> quoted")
    page.keyboard.press("Enter")
    page.keyboard.type("more")
    page.keyboard.press("Shift+Tab")
    rendered(page)
    expect(editor).to_be_focused()
    assert caret_truthful_probe(page, draft) is None

    # Shift+Tab at plain margin stays in the draft instead of blurring to #before-draft.
    page.keyboard.press("Shift+Tab")
    rendered(page)
    expect(editor).to_be_focused()
    expect(page.locator("#before-draft")).not_to_be_focused()

    # Tab from plain text reaches Save.
    page.keyboard.press("Tab")
    expect(draft_control(page, "save", "notes")).to_be_focused()

    # Save and verify rendered structure plus box parity on reopening.
    press_draft_control(page, "save", "notes")
    round_trip(page)
    expect(editor).to_have_count(0)
    body = draft.locator(".lf-draft-body")
    expect(body.locator("h1")).to_have_text("Plan")
    expect(body.locator("strong")).to_have_text("bold")
    expect(body.locator("br")).to_have_count(1)
    expect(body.locator("li")).to_have_count(2)
    expect(body.locator("blockquote")).to_have_count(1)

    saved_boxes = draft.evaluate(DRAFT_BOXES)
    draft_control(page, "edit", "notes").click()
    expect(editor).to_be_focused()
    rendered(page)
    opened_boxes = draft.evaluate(DRAFT_BOXES)
    assert draft_box_parity_diffs(saved_boxes, opened_boxes) == []
