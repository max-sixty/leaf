"""Undo, refusal, outbox, and reconciliation tests."""

import re

import pytest
from playwright.sync_api import expect
from render_cases_interaction import SUGGESTION_PAGE, live_url
from render_cases_layout import unfolded_button
from render_cases_navigation import UNDO_PAGE
from render_harness import (
    BOARD_PAGE,
    INLINE_PAGE,
    REPLAYED_PAGE,
    CutOff,
    _traffic,
    _until,
    consume_browser_errors,
    draft_control,
    expect_questions_answered,
    heard_draft_settled,
    hide_and_show,
    http_error_console,
    open_page,
    page_comment,
    panel_menu,
    press_draft_control,
    round_trip,
    stamp_page,
    suggestion_control,
    told,
    undo,
    undo_offered,
    wait_for_revision,
    write,
)

from leaf.log import event_log as events_model
from leaf_dev.browser import PANEL_THREAD

pytestmark = pytest.mark.shifts_unsurveyed


def test_a_tab_whose_key_is_refused_keeps_its_moves_and_names_the_link(browser, serve):
    """A refused key judges nothing the user did, so it cannot cost them anything.

    A server restarted onto a different key cookie refused every request from a tab
    left open, and the tab folded each refused send as the server's verdict on it: the
    comment came out of its thread and the pick unticked, under a status that said the
    server was offline and reconnecting when it was up and never would. The tab here
    loses its key the way that one did, from its cookie jar, and opening the printed
    link in another tab is the recourse the status names, so the moves it held go out
    without the user doing them again."""
    url = serve(INLINE_PAGE)
    context = browser.new_context(viewport={"width": 1200, "height": 900})
    page = open_page(browser, url, context=context)
    context.clear_cookies()
    # A restarted server ends the news stream the page holds; clearing the jar doesn't,
    # so the page reopens it as it would after that restart.
    hide_and_show(page)

    def refused(response):
        return "/api/event" in response.url and response.status == 401

    pick = page.locator("#opt-a .lf-pick")
    with page.expect_response(refused):
        pick.click()
    field = page_comment(page)
    write(field, "Words the server never read")
    field.press("ControlOrMeta+Enter")
    # Retried rather than dropped: the same send goes out again on the outbox's clock.
    with page.expect_response(refused):
        pass
    leaf = page.locator(".lf-fp-leaf")
    expect(leaf).to_have_attribute(
        "aria-label", re.compile(r" · This tab lost access — open the link again$")
    )
    expect(page.locator(PANEL_THREAD)).to_contain_text("Words the server never read")
    # The Leaf menu says what the user can do about it, and that the tab stays open.
    expect(panel_menu(page).locator(".lf-fp-state")).to_have_text(
        "This tab lost access — open the link again"
        "Keep this tab open so changes made here go through."
    )
    leaf.click()
    expect(pick).to_have_attribute("aria-checked", "true")
    assert len(_traffic(page).pending) == 2
    assert [
        e for e in events_model.read_events(serve.page_dir) if e["kind"] == "comment"
    ] == []

    open_page(browser, url, context=context)
    round_trip(page)
    logged = events_model.read_events(serve.page_dir)
    assert [e["text"] for e in logged if e["kind"] == "comment"] == [
        "Words the server never read"
    ]
    assert [e["detail"] for e in logged if e["kind"] == "action"] == [
        {"value": ["opt-a"]}
    ]
    expect(pick).to_have_attribute("aria-checked", "true")
    expect(leaf).not_to_have_attribute("aria-label", re.compile("This tab lost access"))
    consume_browser_errors(
        page,
        http_error_console(401),
        "Leaf interaction log rejected",
    )


def test_a_withdrawal_restores_what_still_stands_not_what_stood_then(browser, serve):
    """An undo names a gesture, and what the page owes afterwards is the unit's state
    *now* — the fold minus that gesture — not the state that stood before it at the
    time. The two differ whenever the withdrawn action is no longer the unit's last
    word, which two tabs reach without trying: one presses ⌘Z on the move it knows
    about while the other has already moved the same card past it, and the door takes
    it, recency not being a thing an event can be checked for.

    The tab that hears it then paints the older reading over the move in force. Which
    tab shows the damage is the part worth arranging: the tab that *made* the later
    move painted it itself, so replay never marked it applied and the next poll lays
    it down again, healing the page by luck. A tab that got that move through replay
    has it marked applied and will never lay it down again — so it holds the wrong
    board for the rest of its life, disagreeing with every fresh load of the same
    log."""
    url = serve(BOARD_PAGE)
    order = "#col-todo > lf-card", "e => e.map(c => c.id)"
    stale = open_page(browser, url)
    mover = open_page(browser, url)

    stale.locator("#card-baffle .lf-grip").focus()
    for key in ["Enter", "ArrowRight", "Enter"]:
        stale.keyboard.press(key)
    round_trip(stale)
    expect(mover.locator("#col-done #card-baffle")).to_have_count(1)

    # Hold the first tab's reading of the log where it is, so its ⌘Z names the move
    # it knows about while the second tab moves the same card on past it.
    cut = CutOff().hold(stale)
    # Back to the list it came from and up past its neighbour, which is neither where
    # the first move put it nor where the version wrote it: a second move that landed
    # on the authored placement would make the wrong restore a no-op by luck, and the
    # test would pass on a page doing the wrong thing.
    mover.locator("#card-baffle .lf-grip").focus()
    for key in ["Enter", "ArrowLeft", "ArrowUp", "Enter"]:
        mover.keyboard.press(key)
    round_trip(mover)
    in_force = ["card-baffle", "card-heater"]
    assert mover.eval_on_selector_all(*order) == in_force

    # The tab the damage shows in: it reads the second move off the log rather than
    # making it, so replay has it marked applied and will not lay it down twice.
    heard = open_page(browser, url)
    assert heard.eval_on_selector_all(*order) == in_force

    # Not undo(): the helper ends in round_trip, and this tab's polls are stopped, so
    # what it sends can never come back to it. The offer the helper waits on first is
    # the part that still applies — a ⌘Z pressed before it runs Undo runs nothing.
    undo_offered(stale)
    stale.keyboard.press("ControlOrMeta+z")
    # The server answering the post is the fact this wait consumes.
    _until(stale, lambda t: t.acked >= 2, "heard the server take the undo")
    cut.restore()
    told(heard)
    told(heard)

    assert heard.eval_on_selector_all(*order) == in_force, (
        "a tab that heard the undo painted the state that stood before the move it "
        "named, over the move that still stands"
    )
    fresh = open_page(browser, url)
    assert fresh.eval_on_selector_all(*order) == in_force, (
        "a tab reading the log fresh disagrees with the tab that heard the undo"
    )


def test_a_withdrawal_reaches_a_draft_whose_editor_stands_and_keeps_its_words(
    browser, serve
):
    """A withdrawal another tab makes reaches a tab whose draft editor stands. The
    draft's reading takes it at once, under the editor, and the editor keeps the words
    the user has open: they are the editor's and the draft store's, never the reading's,
    so nothing the log says yanks them out from under the user. Closing the editor shows
    the withdrawn reading, the authored words, with no reload."""
    url = serve(UNDO_PAGE)
    one = open_page(browser, url)
    two = open_page(browser, url)
    body = "lf-draft .lf-draft-body"
    authored = one.locator(body).inner_text()

    draft_control(one, "edit", "note-cli").click()
    write(one.locator("lf-draft leaf-text"), "Rewritten.")
    one.keyboard.press("Meta+Enter")
    round_trip(one)
    expect(two.locator(body)).to_have_text("Rewritten.")
    # The second tab hears the save from the log and the settled edit from its drafts
    # in two reads; an editor opened between them stands on the generation the second
    # read settles, which closes it.
    heard_draft_settled(two, "widget:edit:note-cli")

    draft_control(two, "edit", "note-cli").click()
    editor = two.locator("lf-draft leaf-text")
    expect(editor).to_be_focused()
    undo(one)
    expect(one.locator(body)).to_have_text(authored)

    # told() consumes the poll that carries the withdrawal.
    told(two)
    expect(two.locator(body)).to_have_text(authored)
    expect(editor).to_have_js_property("value", "Rewritten.")
    expect(editor).to_be_focused()

    press_draft_control(two, "cancel", "note-cli")
    expect(editor).to_have_count(0)
    assert two.locator(body).inner_text() == authored


def test_a_withdrawal_is_heard_by_a_tab_reading_a_later_version(browser, serve):
    """Which version a gesture was made against decides whether ⌘Z is *offered*, and
    says nothing about whether an undo must be *heard*. A tab holding an older version
    can still take back its gesture — `?pin` is a URL a user keeps, and a tab
    mid-composition holds its version too — so its undo reaches a tab that has moved
    on, and that tab applied the action being withdrawn (replay takes every action up
    to the version it reads).

    Refusing to hear it there leaves the newer tab showing a gesture the log no longer
    holds, and only until someone reloads it. A pick is the case: a later version may
    leave it to the log, where a later version writes a move in and places the card
    itself, so a move is no longer the user's to take back."""
    url = serve(REPLAYED_PAGE)
    pinned = open_page(browser, url + "&pin")
    moved_on = open_page(browser, live_url(url))

    pinned.locator("#opt-shim").click()
    round_trip(pinned)
    expect(moved_on.locator("lf-option[selected]")).to_have_attribute("id", "opt-shim")

    stamp_page(serve.page_dir, REPLAYED_PAGE, "unchanged")
    wait_for_revision(moved_on, 2)
    expect(moved_on).not_to_have_url(re.compile("/versions/"))
    expect(pinned).to_have_url(re.compile("v1"))
    # Replay carries the v1 pick onto v2, so this tab is showing it.
    expect(moved_on.locator("lf-option[selected]")).to_have_attribute("id", "opt-shim")

    undo(pinned)
    told(moved_on)
    told(moved_on)
    expect(moved_on.locator("lf-option[selected]")).to_have_count(0)


def test_a_second_tab_takes_the_decision_back_too(browser, serve):
    """A second tab receives the withdrawal from the log, restores the pending suggestion, and lets the user decide again."""
    url = serve(SUGGESTION_PAGE)
    one = open_page(browser, url)
    two = open_page(browser, url)
    marks = """(id) => Object.fromEntries(['lf-sug-del', 'lf-sug-ins'].map(name =>
        [name, [...(CSS.highlights.get(name) ?? [])]
            .filter(r => document.getElementById(id).contains(r.startContainer))
            .length]))"""
    pending = one.evaluate(marks, "sug-refill")
    assert pending["lf-sug-del"] and pending["lf-sug-ins"]

    suggestion_control(one, "sug-refill", "accept").click()
    round_trip(one)
    expect(two.locator("#sug-refill lf-old")).to_be_hidden()

    undo(one)
    expect(two.locator("#sug-refill lf-old")).to_be_visible()
    expect_questions_answered(two, "0/3")
    # Everything the change had when it was pending, including what the theme paints
    # from ranges the module registers — a rebuild that dropped those would leave a
    # proposal on the page with nothing marking what it changes.
    assert one.evaluate(marks, "sug-refill") == pending
    assert (
        one.evaluate(
            "() => document.querySelectorAll('[data-lf-user-override]').length"
        )
        == 0
    )

    unfolded_button(
        suggestion_control(two, "sug-refill", "reject", visible=False)
    ).click()
    round_trip(two)
    expect(one.locator("#sug-refill lf-new")).to_be_hidden()
    assert [
        e["detail"]["outcome"] if e["kind"] == "action" else e["kind"]
        for e in events_model.read_events(serve.page_dir)
        if e["kind"] in ("action", "undo")
    ] == ["accept", "undo", "reject"]
