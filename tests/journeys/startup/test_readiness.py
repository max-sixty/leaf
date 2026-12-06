"""Tests scheduled by the measured cost of their boundary."""

import json
import re

import pytest
from browser.startup.test_readiness import (
    HOLD_INTERFACES,
    NAME_AND_TOWN,
    answer_as_another_runtime,
    reload_before_leaf_starts,
    reload_in_a_row,
    reload_with_its_answers_held,
    scroll_away,
    writing_a_reply,
)
from browser.threads import PANEL_REPLY, open_panel_thread
from interact_support import append_carried_log_record
from playwright.sync_api import expect
from render_cases_interaction import live_url
from render_harness import leaf_page, open_page, write

from leaf.source.render_checks import wait_until_ready

pytestmark = pytest.mark.shifts_unsurveyed


def test_a_reload_the_user_asks_for_after_moving_on_returns_where_they_went(
    browser, serve
):
    """A reload Leaf asks for hands back the thread the user had open and a value they
    typed into the page's form. Scrolling away while the server is slow to answer ends
    that return, so a reload the user then asks for comes back to where they went, as
    the entry's record says, and the value the handoff carried doesn't come back over
    the one they typed after the scroll: the tab keeps the handoff only while its
    arrival owes it. Focus back in a field of the page's own puts the card away, as any
    step to one does, and the reply's words come back when the user opens the thread's
    card again."""
    page, reply = writing_a_reply(
        browser,
        serve,
        '<p><input id="who" aria-label="Name"></p>',
        filled={"#who": "Ada"},
    )
    page.keyboard.press("Escape")
    who = page.locator("#who")
    release = reload_with_its_answers_held(page, serve)
    scroll_away(page)
    who.fill("Grace")
    release(False, lambda: page.reload(wait_until="commit"))
    # A carried value lands as the arrival begins, long before readiness, so it would
    # stand by now. The browser keeps no value of its own on this reload.
    expect(who).not_to_have_value("Ada")
    expect(who).to_be_focused()
    # The reload's address names the thread until the card that opens there goes.
    expect(page).not_to_have_url(re.compile(r"thread="))
    expect(reply).to_have_count(0)
    page.locator('[data-lf-margin-for="result"] .lf-margin-marker').click()
    expect(reply).to_have_js_property("value", "Hold")


# Where the user is writing a reply, and the page's address: its live root or a
# version's own.
@pytest.mark.parametrize(
    ("view", "address"),
    [("card", "live"), ("card", "version"), ("panel", "live")],
    ids=["card", "card-at-version", "panel"],
)
def test_a_reload_into_another_runtime_keeps_the_user_where_they_were(
    browser, serve, view, address
):
    """Leaf defers a runtime reload while focus sits inside a reply composer, then
    reloads once focus leaves and preserves the open thread (card or panel), reply
    draft, and an opened disclosure via the entry's record and reload handoff. The
    handoff is spent on that reload, so a manual reload after it keeps only what a
    reload keeps, such as the thread its address names, and not the disclosure."""
    version_url = serve(
        leaf_page(
            "Restarted",
            '<h1>Rehearsal</h1><p id="result">The backfill copied 310 million rows.</p>'
            '<details id="why"><summary>Why</summary><p>No errors.</p></details>',
        )
    )
    append_carried_log_record(
        serve.page_dir,
        {
            "kind": "comment",
            "author": "user",
            "revision": 1,
            "id": "rows",
            "text": "Which rows?",
            "anchor": {"section": "result"},
        },
    )
    page = open_page(
        browser, live_url(version_url) if address == "live" else version_url
    )
    page.locator("#why > summary").click()
    if view == "card":
        page.locator('[data-lf-margin-for="result"] .lf-margin-marker').click()
        thread = page.locator(
            '.lf-margin-preview .lf-page-thread[data-lf-thread="rows"]'
        )
        reply = thread.locator(".lf-thread-reply leaf-text")
    else:
        thread = open_panel_thread(page, "rows")
        reply = page.locator(PANEL_REPLY)
    write(reply, "Hello there world")
    original_document = page.evaluate("performance.timeOrigin")

    answer_as_another_runtime(page)
    with page.expect_response(lambda response: response.url.endswith("/registry.json")):
        append_carried_log_record(
            serve.page_dir,
            {"kind": "comment", "author": "user", "revision": 1, "text": "Wake."},
        )
    # Still typing inside the reply box: reload stays deferred.
    assert page.evaluate("performance.timeOrigin") == original_document
    expect(reply).to_be_focused()

    with page.expect_navigation():
        page.keyboard.press("Escape")
    wait_until_ready(page)
    page.unroute("**/api/**")
    page.unroute("**/registry.json")

    assert page.evaluate("performance.timeOrigin") != original_document
    expect(thread).to_be_visible()
    expect(reply).to_have_js_property("value", "Hello there world")
    expect(page.locator("#why")).to_have_js_property("open", True)

    page.reload()
    wait_until_ready(page)
    expect(page.locator("#why")).to_have_js_property("open", False)


def test_a_value_typed_into_the_page_rides_a_reload_after_a_scroll(browser, serve):
    """A value the user typed into the page's own form comes back after two reloads
    Leaf asks for in a row though they scrolled in the document between, which ended
    its arrival before it had put them back where they were, while something slow to
    upgrade still held back that document's anchoring: an input ends the reload's claim
    on where the user was, never on what they typed."""
    url = serve(
        leaf_page(
            "Restarted",
            '<h1>Form</h1><p><label>Name <input id="who" autocomplete="off">'
            "</label></p>",
        )
    )
    page = open_page(browser, live_url(url))
    page.locator("#who").fill("Ada")
    page.evaluate("document.activeElement.blur()")
    page.add_init_script(HOLD_INTERFACES % json.dumps([1]))
    release = reload_with_its_answers_held(page, serve, anchored=False)
    scroll_away(page)
    release(True)
    expect(page.locator("#who")).to_have_value("Ada")


def test_a_value_typed_into_the_page_rides_two_reloads_in_a_row(browser, serve):
    """A value the user typed into the page's own form, and an option they chose before
    the one its author chose, come back after two reloads Leaf asks for in a row, the
    second before the first's arrival has put them back, while something slow to
    upgrade still holds back that document's anchoring. The form asks the browser to
    keep no value of its own, so only Leaf's carry can."""
    url = serve(
        leaf_page(
            "Restarted",
            '<h1>Form</h1><form autocomplete="off"><p><label>Name <input id="who">'
            "</label></p>"
            '<label><input type="radio" name="pace" id="slow"> slow</label>'
            '<label><input type="radio" name="pace" checked> steady</label>'
            '<label><input type="radio" name="pace" id="fast"> fast</label>'
            "</form>",
        )
    )
    page = open_page(browser, live_url(url))
    page.locator("#who").fill("Ada")
    page.locator("#slow").check()
    reload_in_a_row(page, serve, [lambda: None], slow={1})
    expect(page.locator("#who")).to_have_value("Ada")
    expect(page.locator("#slow")).to_be_checked()


@pytest.mark.parametrize("reloads", ["Leaf", "the user"])
def test_a_value_carried_to_an_entry_left_by_back_rides_another_reload(
    browser, serve, reloads
):
    """A value a reload Leaf asks for carries comes back after the user steps Back to
    an earlier entry of the page before Leaf has started and the page reloads again,
    whether Leaf asks for that reload or the user does: the value is the document's,
    wherever in it the user stands."""
    page = open_page(browser, live_url(serve(leaf_page("Restarted", NAME_AND_TOWN))))
    page.locator("#who").fill("Ada")
    page.evaluate("document.activeElement.blur()")
    page.wait_for_function("navigation.transition === null")
    page.evaluate("location.hash = '#later'")
    page.wait_for_function("navigation.transition === null")

    def back():
        page.evaluate("history.back()")
        page.wait_for_function("location.hash === ''")

    reload_before_leaf_starts(page, serve, back, by_leaf=reloads == "Leaf")
    expect(page.locator("#who")).to_have_value("Ada")


def test_a_reload_before_leaf_starts_carries_on_the_values_the_user_left(
    browser, serve
):
    """Values a reload Leaf asks for carries come back after a second such reload,
    taken before Leaf has started in the document between, where the user changed one
    of them: the others come back as they were, and the one they changed comes back as
    they changed it."""
    page = open_page(browser, live_url(serve(leaf_page("Restarted", NAME_AND_TOWN))))
    page.locator("#who").fill("Ada")
    page.locator("#town").fill("Paris")
    page.evaluate("document.activeElement.blur()")

    def leave_grace():
        page.locator("#who").fill("Grace")
        page.evaluate("document.activeElement.blur()")

    reload_before_leaf_starts(page, serve, leave_grace)
    expect(page.locator("#town")).to_have_value("Paris")
    expect(page.locator("#who")).to_have_value("Grace")
