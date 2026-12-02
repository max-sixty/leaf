"""Tests scheduled by the measured cost of their boundary."""

import re

import pytest
from browser.startup.test_readiness import (
    answer_as_another_runtime,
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
