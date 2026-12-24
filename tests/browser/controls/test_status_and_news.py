"""The panel's status and the chrome holding still through news: the agent's state
announced in its own words, and the row's controls left where they stood when news
arrives."""

import pytest
from in_page import displacement
from interact_support import (
    append_carried_log_record,
    append_command,
    record_claim,
    working,
)
from playwright.sync_api import expect
from render_cases_interaction import SUGGESTION_PAGE
from render_cases_layout import (
    NEIGHBOUR,
    displaced,
    page_at_rest,
)
from render_harness import (
    ROW_STANDS,
    consume_browser_errors,
    expect_open_threads,
    http_error_console,
    nudge,
    open_page,
    panel_field,
    refuse,
    stamp_page,
    take_browser_errors,
)

pytestmark = pytest.mark.shifts_unsurveyed


def test_a_status_kind_change_is_announced_in_the_status_s_own_words(browser, serve):
    """The dot going red is not an announcement.

    A chrome that flips to the offline colour and rewrites its line while the live
    region goes on holding whatever it last said tells a user who is not watching the
    chrome nothing. A kind changing — work starting, a turn ending, the server
    going, then refusing this tab's key — is what is worth interrupting for, and what it says is the status's own
    sentence rather than a second account of it. The age moving and a count turning over
    are not kinds and stay out of the region."""
    url = serve(SUGGESTION_PAGE)
    # The agent has the page in hand when the user opens it.
    record_claim(serve.page_dir)
    working(serve.page_dir, "Writing the page")
    page = open_page(browser, url)
    live = page.locator(".lf-live")
    card = page.locator(".lf-fp-card")
    expect(page.locator('.lf-fp-leaf[data-lf-tone="working"]')).to_be_visible()
    expect(card).to_have_css("outline-style", "none")
    # The page arriving is the document's own announcement, not a change in it.
    assert live.text_content() == "", (
        f"the status announced its first reading: {live.text_content()!r}"
    )

    page.route("**/api/**", refuse)
    try:
        # A healthy page never asks without news, so give it one: the read that follows
        # is the one the route refuses.
        nudge(serve.page_dir)
        # An unreachable server turns the Leaf icon red, and the field says it as a
        # status rather than an error.
        expect(live).to_contain_text("Page offline")
        expect(page.locator('.lf-fp-leaf[data-lf-tone="blocked"]')).to_be_visible()
        # The folded panel has no field to say so, and marks it with more than colour.
        expect(card).to_have_css("outline-style", "dashed")
        expect(panel_field(page)).to_have_attribute("data-lf-says", "status")
        # The server coming back to refuse this tab's key asks something new of the
        # user, which only they can end, so it is heard and the field says it as an
        # error.
        page.route("**/api/state*", lambda route: route.fulfill(status=401, body="{}"))
        expect(live).to_contain_text("This tab lost access")
        expect(panel_field(page)).to_have_attribute("data-lf-says", "error")
        # A server that answers with an error of its own is up and failing, which is
        # neither offline nor a key to replace: the status says its words.
        page.route(
            "**/api/state*",
            lambda route: route.fulfill(
                status=500, json={"error": "projection failed"}
            ),
        )
        expect(live).to_contain_text("Hit a problem: projection failed")
        # The refused and failed reads recur on the page's clock until it closes.
        page.close()
        consume_browser_errors(page, http_error_console(401), http_error_console(500))
    finally:
        if not page.is_closed():
            page.unroute("**/api/**")


def test_the_folded_leaf_of_a_page_nobody_holds_says_its_server_is_gone(browser, serve):
    """A page no agent holds reports a lost server without alarm, in the leaf's own
    colour, so the dashed outline tells it from a page at rest."""
    page = open_page(browser, serve(SUGGESTION_PAGE))
    leaf = page.locator(".lf-fp-leaf")
    card = page.locator(".lf-fp-card")
    expect(card).to_have_css("outline-style", "none")
    page.route("**/api/**", refuse)
    nudge(serve.page_dir)
    expect(card).to_have_css("outline-style", "dashed")
    expect(leaf.locator(':scope > svg[data-lf-icon="leaf"]')).to_be_visible()
    expect(leaf).not_to_have_attribute("data-lf-tone", "blocked")
    page.close()
    take_browser_errors(page)


def test_the_neighbour_reading_detects_a_whole_row_moving_on_press(browser):
    """Moving the containing row must not cancel a control's screen displacement."""
    page = browser.unwatched.new_page()
    page.set_viewport_size({"width": 800, "height": 600})
    page.set_content("""
      <div class="lf-margin-cluster">
        <button id="move" onclick="this.parentElement.style.transform =
          this.parentElement.style.transform ? 'translate(2000px, 24px)' :
            'translate(32px, 24px)'">Move row</button>
        <button>Neighbour</button>
      </div>
    """)
    before = displacement.watch_neighbours(page.locator("#move"), NEIGHBOUR)
    assert before["names"] == ['button "Neighbour"']
    assert displaced(before, displacement.boxes(page)) == []

    page.locator("#move").click()
    assert displaced(before, displacement.boxes(page)) == [
        'button "Neighbour" moved by [32.0, 24.0, 32.0, 24.0] (left, top, right, bottom)'
    ]
    # Moving beyond the viewport is displacement too, not hiding the control.
    page.locator("#move").click()
    assert page.get_by_role("button", name="Neighbour").bounding_box()["x"] > 800
    assert displaced(before, displacement.boxes(page)) == [
        'button "Neighbour" moved by [2000.0, 24.0, 2000.0, 24.0] (left, top, right, bottom)'
    ]


def test_the_poll_leaves_the_panel_where_it_was(browser, serve):
    """The other half of the same rule, for the changes nobody asked for.

    A press has a line — the row the pressed control stands on, where the next gesture
    is already aimed — and below it the page is content and may move. News arriving on
    the poll has no gesture at all, so there is no line to draw: the user was
    somewhere else entirely, and every control in the chrome is a control they are
    holding. The document may still change under them, because a fact arriving is what
    they are here to see; its resulting destination may not be. A control whose own words
    the news rewrote may grow or shrink into free room, as the status press does when the
    sentence it carries changes; nothing else may move for it.

    The panel's row is where all of it lands. `Threads: 9` becoming `Threads: 10` — a
    comment posted from the terminal while the user reads — would slide the version
    picker left, and the Accept all a second tab's decision puts away would take the
    New-version chip with it; a new version says itself in the field's words and offers
    Open latest at its end, so the marks keep their seats.

    Driven by writing the events a real one would leave, since that is what the page
    reads either way, and there is no other way to reach this half: every gesture the
    press sweep above can make is one the user made, and none of these are."""
    # Three pending suggestions, so Questions' count has somewhere to go before they run
    # out; nine comments already, so the tenth crosses a digit; and pinned, so a v2
    # landing leaves the page where it is and offers Open latest rather than following it.
    html = SUGGESTION_PAGE
    url = serve(html, comments=9)
    d = serve.page_dir
    page = open_page(browser, url, pin=True, init_script=ROW_STANDS)
    leaf = "document.querySelector('.lf-fp-leaf')"
    # What the Leaf icon counts on its badge.
    owing = f"{leaf}.querySelector('.lf-fp-badge').textContent"
    expect_open_threads(page, 9)
    page_at_rest(page)
    owed = int(page.evaluate(f"() => {owing}"))

    def publish_v2():
        stamp_page(d, html, "two")

    # The same events a second tab's presses would have posted, which is the only way one
    # user's browser hears about another's decisions.
    def decide(*widgets):
        for widget in widgets:
            append_command(
                d,
                {
                    "kind": "action",
                    "author": "user",
                    "revision": 1,
                    "widget": widget,
                    "verb": "decide",
                    "detail": {"outcome": "accept"},
                    "answered": True,
                },
            )

    for what, drive, arrived in [
        (
            "an agent's comment arrives, dotting the Leaf icon with news",
            lambda: append_carried_log_record(
                d,
                {
                    "kind": "comment",
                    "author": "agent",
                    "agent": "Claude",
                    "revision": 1,
                    "text": "A tenth.",
                },
            ),
            f"() => {leaf}.getAttribute('aria-label').includes('1 unread thread')",
        ),
        (
            "a new version is published",
            publish_v2,
            "() => [...document.querySelectorAll('.lf-fp-field .lf-compose-press')]"
            ".some((press) => press.textContent.includes('Open latest'))",
        ),
        (
            "another tab decides two of the three pending suggestions",
            lambda: decide("sug-refill", "sug-thistle"),
            f"() => {owing} === '{owed - 2}'",
        ),
        (
            "another tab decides the last one",
            lambda: decide("sug-in-card"),
            f"() => {owing} === '{str(owed - 3) if owed > 3 else ''}'",
        ),
    ]:
        before = displacement.watch_chrome(page, NEIGHBOUR)
        assert len(before["names"]) >= 3, (
            f"before {what} the panel was showing only {before['names']}, which is "
            "fewer controls than its row always has — this step asserts almost nothing"
        )
        drive()
        page.wait_for_function(arrived)
        page_at_rest(page)
        moved = displaced(before, displacement.boxes(page), news=True)
        assert not moved, f"{what} and the panel moved:\n  " + "\n  ".join(moved)
