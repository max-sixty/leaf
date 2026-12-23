"""The activity feed: how it words a pick, holds arrivals until the reader reveals them,
and prints its complete history."""

import pytest
from interact_support import append_command
from playwright.sync_api import expect
from render_cases_interaction import live_url
from render_harness import (
    leaf_page,
    open_page,
    round_trip,
    stamp_page,
    told,
    wait_for_revision,
)

from leaf.source.render_probes import wait_until_ready

pytestmark = pytest.mark.shifts_unsurveyed


def test_the_activity_feed_words_a_pick_in_the_document_it_was_made_in(
    browser, serve, monkeypatch
):
    """Held words survive beyond the server's history window, without their link."""
    # The next publication pushes the pick out of the server's reading.
    monkeypatch.setattr("leaf.log.history.LIMIT", 1)

    def page_with(question):
        return leaf_page(
            "Route",
            f"<h1>Route</h1>{question}"
            '<section id="recent"><h2>Recent</h2>'
            '<lf-activity id="feed"></lf-activity></section>',
        )

    def item(fast, restated=""):
        return f"""<lf-group id="route-ask" label="Which route?"><h2 id="route-ask-h">Which route?</h2>
  <lf-options id="route">
    <lf-option id="route-fast"{restated}>{fast}</lf-option>
    <lf-option id="route-slow">Slow path</lf-option>
  </lf-options>
</lf-group>"""

    page = open_page(browser, live_url(serve(page_with(item("Fast path")))))
    page.locator("#route-fast .lf-pick").click()
    round_trip(page)
    page.locator("#feed .lf-activity-news").click()
    row = page.locator("#feed .lf-activity-row", has_text="chose")
    expect(row).to_contain_text("chose “Fast path” in")

    reworded = page_with(item("Quick route", " restated"))
    stamp_page(serve.page_dir, reworded, "reword the option")
    wait_for_revision(page, 2)
    expect(page.locator("#feed .lf-activity-news")).to_have_text("Show 1 new")
    expect(row).to_contain_text("chose “Fast path” in")
    expect(row.get_by_role("link")).to_have_count(0)

    stamp_page(serve.page_dir, page_with(""), "drop the question")
    wait_for_revision(page, 3)
    expect(row).to_contain_text("chose “Fast path” in")


def test_activity_prints_complete_history_even_when_closed_or_held(
    chromium_browser, serve
):
    """A feed that holds news or stands closed prints its whole history, and keeps
    the row the user is on through the print. This follows Chromium's printing, which
    passes the live document through print media and back. Firefox prints a static
    copy of the document, and the print emulation that stands in for it here drops the
    live page's focus as it starts, which no printing user meets."""
    page = open_page(
        chromium_browser,
        serve(
            leaf_page(
                "History",
                '<h1>History</h1><lf-activity id="feed"></lf-activity>',
                # Keep the outer boxes fixed so only the feed changes size at each
                # media transition; a shallower resize masks observer re-registration.
                head="<style>body { block-size: 900px !important; padding: 0 !important; }</style>",
            )
        ),
    )
    control = page.locator("#feed .lf-activity-news")
    expect(control).to_have_attribute("aria-expanded", "false")
    # A feed reconnected after the media changed reads its current print mode.
    page.evaluate("""() => {
        window.detachedFeed = document.getElementById('feed');
        window.detachedFeed.remove();
    }""")
    page.emulate_media(media="print")
    page.evaluate("() => document.querySelector('main').append(window.detachedFeed)")
    expect(page.locator("#feed .lf-activity-row")).to_have_count(1)
    expect(page.locator("#feed .lf-activity-row")).to_be_visible()
    expect(control).to_be_hidden()
    page.emulate_media(media="screen")
    expect(control).to_be_visible()
    expect(control).to_have_attribute("aria-expanded", "false")
    control.click()
    comment = append_command(
        serve.page_dir,
        {
            "revision": 1,
            "kind": "comment",
            "author": "user",
            "text": "A held record for paper.",
        },
    )
    told(page)
    expect(control).to_have_text("Show 1 new")
    expect(page.locator("#feed .lf-activity-row")).to_have_count(1)
    page.emulate_media(media="print")
    expect(page.locator("#feed .lf-activity-row")).to_have_count(2)
    expect(page.locator("#feed .lf-activity-row").first).to_contain_text(
        "A held record for paper."
    )
    page.emulate_media(media="screen")
    expect(control).to_have_text("Show 1 new")
    expect(page.locator("#feed .lf-activity-row")).to_have_count(1)

    control.click()
    resolution = append_command(
        serve.page_dir, {"kind": "resolve", "author": "user", "thread": comment["id"]}
    )
    told(page)
    control.click()
    target = page.locator("#feed .lf-activity-row").first.locator("button")
    control.press("Tab")
    expect(target).to_be_focused()
    append_command(
        serve.page_dir, {"kind": "undo", "author": "user", "undoes": resolution["id"]}
    )
    told(page)
    expect(control).to_have_text("Refresh activity")
    page.emulate_media(media="print")
    expect(page.locator("#feed .lf-activity-row").first).to_have_attribute(
        "data-lf-withdrawn", ""
    )
    page.emulate_media(media="screen")
    expect(control).to_have_text("Refresh activity")
    expect(target).to_be_focused()


def test_activity_holds_what_arrived_while_away_against_the_rows_its_tab_kept(
    browser, serve
):
    """A feed the reader left open draws the rows its tab kept as the page loads again,
    and an arrival since then waits behind its control rather than growing the feed."""
    url = live_url(
        serve(
            leaf_page(
                "History",
                '<h1>History</h1><section id="recent"><h2>Recent</h2>'
                '<lf-activity id="feed"></lf-activity></section><section id="policy">'
                '<h2>Policy</h2><p id="reading">Keep this visible line.</p></section>',
            )
        )
    )
    page = open_page(browser, url)
    control = page.locator("#feed .lf-activity-news")
    rows = page.locator("#feed .lf-activity-row")
    first = append_command(
        serve.page_dir,
        {
            "revision": 1,
            "kind": "comment",
            "author": "user",
            "anchor": {"element": "policy"},
            "text": "First incoming update",
        },
    )
    told(page)
    control.click()
    expect(control).to_have_text("Hide activity")
    expect(rows).to_have_count(2)
    # The tab is away while the arrival lands, so only the new document's first answer
    # can carry it.
    page.goto("about:blank")
    append_command(
        serve.page_dir,
        {
            "revision": 1,
            "kind": "reply",
            "author": "agent",
            "parent": first["id"],
            "text": "An arrival while the tab was away, long enough to grow the feed.",
        },
    )
    page.goto(url)
    wait_until_ready(page)
    expect(control).to_have_text("Show 1 new")
    expect(rows).to_have_count(2)
