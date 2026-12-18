"""Meaningful notices from successfully presented server readings."""

import re

from interact_support import record_claim, working, write_handover
from playwright.sync_api import expect
from render_cases_interaction import (
    PANEL_PAGE,
    panel_comment,
)
from render_harness import open_page, panel_field, told

from browser.widgets import observe_live_region
from leaf.agents import thread as thread_model


def said(page):
    """The panel's empty field, whose placeholder says a passing notice."""
    return expect(panel_field(page))


def test_a_reply_asking_the_user_is_heard_whole_and_shown_as_the_question(
    browser, serve
):
    """The live region hears the reply that asks once, its question being the reply
    itself; the panel's seat shows only that something is on the user, since the On Me
    mark's dot already shows the reply."""
    url = serve(PANEL_PAGE)
    root = panel_comment(serve.page_dir, "What should change?")
    page = open_page(browser, url)
    toggle = page.locator(".lf-fp-leaf")
    toggle.focus()
    expect(toggle).to_be_focused()
    said(page).not_to_have_attribute("data-lf-says", "notice")

    thread_model.post_reply(
        serve.page_dir,
        {"responds": root},
        "I changed the route. Does this answer your question?",
        question=True,
    )
    told(page)
    # One fact: the question is the reply, not a second clause beside it.
    expect(page.locator(".lf-live")).to_have_text(
        re.compile(r"^I changed the route\. Does this answer your question\?(?! ·)")
    )
    said(page).to_have_attribute("placeholder", re.compile("^New On Me"))
    said(page).not_to_have_attribute("placeholder", re.compile("changed the route"))
    expect(toggle).to_be_focused()


def test_a_new_agent_comment_is_announced_without_moving_focus(browser, serve):
    """An agent's new comment is heard, and the panel's seat keeps the agent's status."""
    page = open_page(browser, serve(PANEL_PAGE))
    toggle = page.locator(".lf-fp-leaf")
    toggle.focus()
    expect(toggle).to_be_focused()
    said(page).not_to_have_attribute("data-lf-says", "notice")

    thread_model.cmd_comment(
        serve.page_dir, None, None, None, "A new page-wide agent note."
    )
    told(page)
    expect(page.locator(".lf-live")).to_have_text(
        re.compile(r"^A new page-wide agent note\.")
    )
    said(page).not_to_have_attribute("placeholder", re.compile("page-wide agent note"))
    expect(toggle).to_be_focused()


def test_terminal_failure_is_a_response_notice_not_an_agent_reply(browser, serve):
    url = serve(PANEL_PAGE)
    root = panel_comment(serve.page_dir, "Please run this request.")
    page = open_page(browser, url)
    said(page).not_to_have_attribute("data-lf-says", "notice")

    thread_model.post_reply(
        serve.page_dir,
        {"responds": root},
        "The agent turn ended before completion.",
        failure="turn_failed",
        attempt="response-failed-attempt",
    )
    told(page)
    said(page).to_have_attribute("placeholder", re.compile("^Not answered"))
    expect(page.locator(".lf-live")).to_have_text("Not answered")
    # What became of the answer is Leaf's reading, which the field's placeholder wears
    # in Leaf's italic (floating-panel.css), as Threads sets it.
    said(page).to_have_attribute("data-lf-voice", "leaf")


def test_an_edited_agent_message_is_heard_as_an_edit(browser, serve):
    """An edit the agent makes is heard as an edit, even while a command holds the
    seat, and the seat never shows it."""
    url = serve(PANEL_PAGE)
    page = open_page(browser, url)
    page.keyboard.press("g")

    original = thread_model.cmd_comment(
        serve.page_dir, None, None, None, "Initial note."
    )
    told(page)
    thread_model.cmd_edit(serve.page_dir, original["id"], "Current note.")
    told(page)

    expect(page.locator(".lf-live")).to_have_text(
        re.compile(r"^Edited: Current note\.")
    )
    page.keyboard.press("Escape")
    said(page).not_to_have_attribute("placeholder", re.compile("Current note"))


def test_initial_history_and_repeated_stage_readings_are_quiet(browser, serve):
    url = serve(PANEL_PAGE)
    root = panel_comment(serve.page_dir, "What changed?")
    thread_model.post_reply(
        serve.page_dir,
        {"responds": root},
        "The initial historical answer.",
    )
    page = open_page(browser, url)
    history = re.compile("The initial historical answer")
    said(page).not_to_have_attribute("placeholder", history)

    # A fresh accepted status reading must not rediscover historical content. The
    # history was news on the first reading, so the live region already holds it; what
    # the region says after that is the status's own announcement alone.
    observe_live_region(page)
    record_claim(serve.page_dir)
    working(serve.page_dir, "Checking")
    told(page)
    said(page).not_to_have_attribute("placeholder", history)
    expect(page.locator(".lf-live")).to_have_text(re.compile("^Checking"))
    assert not [
        words
        for words in page.evaluate("window.__lfLiveRegionChanges")
        if history.search(words)
    ]


def test_the_agent_starting_work_is_said_by_the_status_not_a_notice(browser, serve):
    """The status line names the agent's work in the seat a notice would take, so no
    notice stands in front of it, and a later step changes only the status."""
    url = serve(PANEL_PAGE)
    record_claim(serve.page_dir)
    write_handover(serve.page_dir)
    page = open_page(browser, url)

    for line in ("Checking the page", "Using a tool"):
        working(serve.page_dir, line)
        told(page)
        said(page).to_have_attribute("data-lf-says", "status")
        said(page).to_have_attribute("placeholder", re.compile(f"^{line}"))
