"""Changes in place: what changed since a version, which a Compare in Versions marks
with a bar and `h` walks; how much changed since the user last saw the page,
which coming back to it says; and where the agent is at work while it works
(features/version.js, host/since-seen.js, panel/change-walk.js, features/margin-bars.js).

A revision is seen when it is on the page while the user is there: the tab visible and
the window holding focus. Headless browsers report every tab visible and focused, so
the tests of what the user saw set both through the platform's own readings
(`visibility`, `attention`)."""

import re
from datetime import UTC, datetime, timedelta

import pytest
from in_page import focus, startup_changes_in_place, widget_preparation
from interact_support import append_command, append_event, record_claim, wait_for
from model_folds import leaf_page
from playwright.sync_api import expect
from render_cases_interaction import live_url
from render_harness import (
    compare_with,
    expect_panel_says,
    open_page,
    panel_field,
    resized,
    scroll_settled,
    select_words,
    show_changes,
    stamp_page,
    told,
    wait_for_revision,
    write,
)

from leaf.log import event_log as events_model
from leaf.records import revisioning as revisioning_model
from leaf.source.render_probes import one_frame, rendered, wait_until_ready

PAGE = leaf_page(
    "Since",
    """
<h1 id="t">Plan</h1>
<p id="a">Alpha stays as it was.</p>
<p id="b">Beta reads one way.</p>
<p id="c">Gamma stays as it was.</p>
<p id="d">Delta reads one way.</p>
""",
)
BETA = ("Beta reads one way.", "Beta reads another way.")
DELTA = ("Delta reads one way.", "Delta reads another way.")


def revised(html, *edits):
    for old, new in edits:
        html = html.replace(old, new)
    return html


def revise(page_dir, *edits):
    source = page_dir / "index.html"
    source.write_text(revised(source.read_text(), *edits))
    activated = revisioning_model.activate_source(page_dir)
    assert activated.error is None
    return activated.revision


def marked_ids(page):
    return page.locator("main [data-lf-ins-block]").evaluate_all(
        "blocks => blocks.map(b => b.id)"
    )


def visibility(page, state):
    """Hide or show the tab (test_freshness.py does the same)."""
    page.evaluate(
        """state => {
          window.__lfTestVisibility = state;
          Object.defineProperty(document, 'visibilityState', {
            configurable: true,
            get: () => window.__lfTestVisibility,
          });
          document.dispatchEvent(new Event('visibilitychange'));
        }""",
        state,
    )


def attention(page, focused):
    """Give the window's focus to another application, as typing in a terminal beside
    the browser does, or take it back."""
    page.evaluate(
        """focused => {
          document.hasFocus = () => focused;
          window.dispatchEvent(new Event(focused ? 'focus' : 'blur'));
        }""",
        focused,
    )


def wait_for_seen(page_dir, revisions, failure):
    wait_for(
        lambda: [
            event["revision"]
            for event in events_model.read_events(page_dir)
            if event["kind"] == "seen"
        ],
        lambda seen: seen == revisions,
        failure=failure,
    )


def test_a_change_walk_brings_the_focused_block_into_view(browser, serve):
    # The change stands far past where PageDown stops, and short of the page's end.
    source = PAGE.replace('id="c"', 'id="c" style="min-height: 300vh"').replace(
        'id="d"', 'id="d" style="min-height: 300vh"'
    )
    url = live_url(serve(source))
    revise(serve.page_dir, DELTA)
    page = open_page(browser, url)
    compare_with(page, 1)
    expect(page.locator("main [data-lf-ins-block]")).to_have_count(1)
    delta = page.locator("#d")
    expect(delta).not_to_be_in_viewport()
    page.keyboard.press("h")
    expect(delta).to_be_focused()
    expect(delta).to_be_in_viewport()
    rendered(page)
    landing = page.evaluate("scrollY")

    # Pressed while PageDown scrolls the page, `h` lands where it lands alone.
    page.evaluate("() => scrollTo({top: 0, behavior: 'instant'})")
    rendered(page)
    page.keyboard.press("PageDown")
    page.wait_for_function("scrollY > 0")
    page.keyboard.press("h")
    expect(delta).to_be_focused()
    scroll_settled(page)
    assert page.evaluate("scrollY") == pytest.approx(landing, abs=2)


def test_a_change_walk_lands_on_its_change_when_a_scroll_lands_late(browser, serve):
    """Firefox can put the page back where `h` stopped its scroll once the walk has
    begun. The walk still lands on its change."""
    source = PAGE.replace('id="c"', 'id="c" style="min-height: 300vh"').replace(
        'id="d"', 'id="d" style="min-height: 300vh"'
    )
    url = live_url(serve(source))
    revise(serve.page_dir, DELTA)
    page = open_page(browser, url)
    page.emulate_media(reduced_motion="no-preference")
    compare_with(page, 1)
    expect(page.locator("main [data-lf-ins-block]")).to_have_count(1)
    delta = page.locator("#d")
    page.keyboard.press("h")
    expect(delta).to_be_focused()
    scroll_settled(page)
    landing = page.evaluate("scrollY")
    page.evaluate(
        """() => {
      scrollTo({top: 200, behavior: 'instant'});
      requestAnimationFrame(() => requestAnimationFrame(() => {
        document.addEventListener('scroll', () => {
          window.__passed = scrollY;
          scrollTo({top: 0, behavior: 'instant'});
        }, {once: true});
      }));
    }"""
    )
    rendered(page)
    scroll_settled(page)
    page.evaluate("document.activeElement.blur()")
    page.keyboard.press("h")
    page.wait_for_function("window.__passed > 200")
    expect(delta).to_be_focused()
    scroll_settled(page)
    assert page.evaluate("scrollY") == pytest.approx(landing, abs=2)


def test_a_comparison_marks_each_change_with_a_bar_and_h_walks_them(browser, serve):
    url = live_url(serve(PAGE))
    d = serve.page_dir
    page = open_page(browser, url)
    revise(d, BETA)
    revise(d, DELTA)
    wait_for_revision(page, 3)
    compare_with(page, 1)
    marked = page.locator("main [data-lf-ins-block]")
    expect(marked).to_have_count(2)
    assert marked_ids(page) == ["b", "d"]
    # Each change's mark is a bar beside it, and the block keeps its own paint.
    bars = page.locator(".lf-change-bar")
    expect(bars).to_have_count(2)
    assert sorted(bars.evaluate_all("bars => bars.map(b => b.dataset.lfFor)")) == [
        "b",
        "d",
    ]
    clear = "rgba(0, 0, 0, 0)"
    expect(page.locator("#b")).to_have_css("background-color", clear)
    # The walk lands on each change in page order and comes round at the end.
    for expected in ("b", "d", "b"):
        page.keyboard.press("h")
        expect(page.locator(f"#{expected}")).to_be_focused()
    page.keyboard.press("Shift+h")
    expect(page.locator("#d")).to_be_focused()
    # `g H` hides the change bars with the rest of the annotations.
    beta = page.locator('.lf-change-bar[data-lf-for="b"]')
    page.keyboard.press("g")
    page.keyboard.press("Shift+H")
    expect(beta).to_have_css("background-color", clear)
    page.keyboard.press("g")
    page.keyboard.press("Shift+H")
    expect(beta).not_to_have_css("background-color", clear)
    # Both bars stand in one lane outside the marks round their block, so no ring or
    # bracket of the user's touches one; on a changed block the agent is at work on, the
    # work's bar covers the change's.
    record_claim(d)
    _start(d, _comment_on(d, "b", BETA[1], revision=3)["id"], "Rewriting Beta")
    expect(page.locator(".lf-at-work-bar")).to_have_count(1)
    lane = page.evaluate(
        """() => {
          const box = (s) => document.querySelector(s).getBoundingClientRect();
          const [block, change, work] = [
            box('#b'), box('.lf-change-bar[data-lf-for="b"]'), box('.lf-at-work-bar'),
          ];
          const room = parseFloat(getComputedStyle(document.getElementById('b'))
            .getPropertyValue('--lf-band-room'));
          const [first, second] = ['.lf-change-bar[data-lf-for="b"]', '.lf-at-work-bar']
            .map((s) => document.querySelector(s));
          return {
            shared: Math.abs(work.left - change.left) < 0.5,
            clear: change.right < block.left - room,
            covers: first.parentNode === second.parentNode
              && !!(first.compareDocumentPosition(second)
                & Node.DOCUMENT_POSITION_FOLLOWING),
          };
        }"""
    )
    assert lane == {"shared": True, "clear": True, "covers": True}, lane
    # Escape ends Changes mode.
    page.keyboard.press("Escape")
    expect(marked).to_have_count(0)


def test_versions_controls_changes_navigation_and_latest_target(browser, serve):
    """Versions opens cleanly without fetching diff counts, walks version-by-version on
    ↑/↓ with →/← reaching Compare, runs comparison as Changes mode (chip, exit button,
    Hide toggle, Escape unwind), and clicking the latest version clears comparison or
    returns from a pinned version to the live URL."""
    url = live_url(serve(PAGE))
    d = serve.page_dir
    page = open_page(browser, url)
    live = page.url
    stamp_page(d, revised(PAGE, BETA), "rewrote Beta")
    stamp_page(d, revised(PAGE, BETA, DELTA), "rewrote Delta")
    wait_for_revision(page, 3)

    views = []
    page.on("request", lambda request: "/api/view?" in request.url and views.append(1))
    page.keyboard.press("g")
    page.keyboard.press("Shift+V")
    items = page.locator(".lf-fp-version > .lf-fp-item")
    expect(items).to_have_count(3)
    expect(page.locator(".lf-fp-changes")).to_have_count(0)
    expect(
        page.locator(".lf-fp-version").first.locator(".lf-fp-compare")
    ).to_have_count(0)
    assert not views, "opening Versions should not fetch /api/view counts"

    # Versions opens on v2; ↓ steps to v1 directly without zig-zagging onto Compare,
    # and the whole list (version rows and Compare buttons) shares one Tab stop.
    expect(items.nth(1)).to_be_focused()
    versions_view = page.locator('.lf-fp-view[data-lf-route="versions"]')
    expect(versions_view.locator("[tabindex='0']")).to_have_count(1)
    expect(versions_view.locator(".lf-fp-compare:not([tabindex='-1'])")).to_have_count(
        0
    )
    page.keyboard.press("ArrowDown")
    expect(items.nth(2)).to_be_focused()
    # → moves onto Compare (updating roving tabindex); Home/End and ↑/↓ step from it; ← returns.
    page.keyboard.press("ArrowRight")
    compare_v1 = page.get_by_role("button", name="Compare with v1")
    expect(compare_v1).to_be_focused()
    expect(versions_view.locator("[tabindex='0']")).to_have_count(1)
    expect(compare_v1).to_have_attribute("tabindex", "0")
    page.keyboard.press("Home")
    expect(items.first).to_be_focused()
    page.keyboard.press("End")
    expect(items.nth(2)).to_be_focused()
    page.keyboard.press("ArrowRight")
    page.keyboard.press("ArrowUp")
    expect(items.nth(1)).to_be_focused()
    page.keyboard.press("ArrowRight")
    compare_v2 = page.get_by_role("button", name="Compare with v2")
    expect(compare_v2).to_be_focused()
    page.keyboard.press("ArrowLeft")
    expect(items.nth(1)).to_be_focused()

    # Enter Changes mode via `v`.
    page.keyboard.press("v")
    expect(page.locator("main [data-lf-ins-block]")).to_have_count(1)
    expect(page.locator(".lf-fp-mode")).to_have_text("Changes")
    expect(page.locator(".lf-fp-row .lf-fp-exit")).to_have_accessible_name(
        "Hide changes"
    )

    # Reopening Versions shows Hide on v2; Escape unwinds Versions → Menu → closed
    # without ending Changes mode, then the next Escape ends Changes mode.
    page.keyboard.press("g")
    page.keyboard.press("Shift+V")
    hide_v2 = page.get_by_role("button", name="Hide changes since v2")
    expect(hide_v2).to_have_text("Hide")
    expect(hide_v2).to_have_attribute("aria-pressed", "true")
    page.keyboard.press("Escape")
    expect(page.locator('.lf-fp-view[data-lf-route="menu"]')).to_be_visible()
    expect(page.locator("main [data-lf-ins-block]")).to_have_count(1)
    page.keyboard.press("Escape")
    expect(page.locator(".lf-fp-view")).to_have_count(0)
    expect(page.locator("main [data-lf-ins-block]")).to_have_count(1)
    page.keyboard.press("Escape")
    expect(page.locator("main [data-lf-ins-block]")).to_have_count(0)
    expect(page.locator(".lf-fp-mode")).to_have_text("")

    # Clicking v3 (latest) while comparing clears comparison on the live page.
    show_changes(page)
    expect(page.locator("main [data-lf-ins-block]")).to_have_count(1)
    page.keyboard.press("g")
    page.keyboard.press("Shift+V")
    items.first.click()
    expect(page.locator("main [data-lf-ins-block]")).to_have_count(0)
    assert page.url == live

    # From a pinned older version, clicking v3 (latest) returns to live `/`.
    page.keyboard.press("g")
    page.keyboard.press("Shift+V")
    with page.expect_navigation():
        page.keyboard.press("1")
    assert "v1.html?pin=" in page.url
    wait_until_ready(page)
    page.keyboard.press("g")
    page.keyboard.press("Shift+V")
    with page.expect_navigation():
        page.locator(".lf-fp-version > .lf-fp-item").first.click()
    assert page.url == live


def test_a_change_s_place_and_mode_transitions_with_other_surfaces(browser, serve):
    """The page's field says "2 changes since v1" while a comparison stands, and a
    change's place there is its pips. As a page mode (`dom/page-modes.js`),
    entering another mode (Draw) or opening a reading/writing surface (Threads) cleanly
    exits Changes mode."""
    url = live_url(serve(PAGE))
    d = serve.page_dir
    _comment_on(d, "c", "Gamma stays as it was.")
    page = open_page(browser, url)
    stamp_page(d, revised(PAGE, BETA), "rewrote Beta")
    stamp_page(d, revised(PAGE, BETA, DELTA), "rewrote Delta")
    revise(d, ("<title>Since</title>", "<title>Plan</title>"))
    wait_for_revision(page, 4)
    compare_with(page, 1)
    expect(page.locator("main [data-lf-ins-block]")).to_have_count(2)
    expect(panel_field(page)).to_have_attribute("data-lf-says", "status")
    press = page.locator(".lf-fp-field .lf-compose-press")
    pips = page.locator(".lf-fp-field .lf-stops")
    # Changes at rest offers clickable change pips and Next change [h] right away
    # (the mode chip's ✕ closes the mode).
    expect(pips).to_have_attribute("aria-label", "2 changes since v1")
    expect(pips.locator(".lf-stop-press")).to_have_count(2)
    expect(pips.locator(".lf-stop[data-lf-current]")).to_have_count(0)
    expect(press.locator(".lf-compose-press-word")).to_have_text("Next change")
    expect(press.locator("kbd")).to_have_text("h")
    # Clicking the second pip jumps straight to Change 2 of 2 without focusing the editor.
    pips.locator(".lf-stop-press").nth(1).click()
    expect(pips).to_have_attribute("aria-label", "Change 2 of 2 since v1")
    expect(page.locator("#d")).to_be_focused()
    page.keyboard.press("h")
    # The change's place is a pip per change, plain since a change has no standing,
    # before the words that name the comparison.
    expect(pips).to_have_attribute("aria-label", "Change 1 of 2 since v1")
    expect(pips.locator('.lf-stop[data-lf-stop="plain"]')).to_have_count(2)
    expect(panel_field(page)).to_have_attribute(
        "placeholder", re.compile(r"^2 changes since v1 · ")
    )
    expect(press.locator(".lf-compose-press-word")).to_have_text("Next change")
    expect(press.locator("kbd")).to_have_text("h")
    # A margin thread keeps Changes open. Leaving the parked thread
    # restores the open comparison, including its forward action.
    page.keyboard.press("t")
    expect(pips).to_have_attribute("aria-label", "Thread 1 of 1")
    page.keyboard.press("Escape")
    expect(pips).to_have_attribute("aria-label", "1 thread")
    page.locator("#a").click()
    expect(pips).to_have_attribute("aria-label", "2 changes since v1")
    expect(press.locator(".lf-compose-press-word")).to_have_text("Next change")
    press.click()
    expect(page.locator("#b")).to_be_focused()
    expect(pips).to_have_attribute("aria-label", "Change 1 of 2 since v1")
    # Each base supplies its own list. Only the title changed since v3.
    compare_with(page, 3)
    expect(panel_field(page)).to_have_attribute(
        "placeholder", re.compile(r"^0 changes since v3")
    )
    rendered(page)
    assert not pips.count()
    compare_with(page, 2)
    expect(pips).to_have_attribute("aria-label", "1 change since v2")
    # Switching to Draw mode exits Changes mode cleanly.
    page.keyboard.press("w")
    expect(page.locator(".lf-fp-mode")).to_have_text("Draw")
    expect(press.locator(".lf-compose-press-word")).to_have_text("Close")
    expect(press.locator("kbd")).to_have_text("esc")
    expect(page.locator("main [data-lf-ins-block]")).to_have_count(0)
    page.keyboard.press("Escape")
    expect(page.locator(".lf-fp-mode")).to_have_text("")
    # Threads opens over Changes mode, and the page's comment field exits it cleanly.
    compare_with(page, 1)
    expect(page.locator("main [data-lf-ins-block]")).to_have_count(2)
    page.keyboard.press("g")
    page.keyboard.press("Shift+T")
    expect(page.locator('.lf-fp-view[data-lf-route="threads"]')).to_be_visible()
    expect(page.locator("main [data-lf-ins-block]")).to_have_count(2)
    page.keyboard.press("g")
    page.keyboard.press("Shift+C")
    expect(panel_field(page)).to_be_focused()
    expect(page.locator("main [data-lf-ins-block]")).to_have_count(0)


def test_open_latest_says_the_keys_that_reach_it_from_where_the_user_is(browser, serve):
    """A page pinned to an older version offers Open latest at the field's end with the
    keys of Versions' own `l`: `g V l` from the page, since `g V` opens Versions, and `l`
    alone once Versions has focus."""
    url = serve(PAGE)
    d = serve.page_dir
    page = open_page(browser, url, pin=True)
    stamp_page(d, revised(PAGE, BETA), "rewrote Beta")
    expect_panel_says(page, "Open latest g V l")
    page.keyboard.press("g")
    page.keyboard.press("Shift+V")
    expect(page.locator(".lf-fp-version > .lf-fp-item:focus")).to_have_count(1)
    expect_panel_says(page, "Open latest l")


def test_open_latest_says_the_page_was_updated_only_when_it_is_newer_than_any_shown(
    browser, serve
):
    """Coming back from an older version to the latest the tab has already shown is no
    news; a version that came out meanwhile is."""
    page = open_page(browser, live_url(serve(PAGE)))
    d = serve.page_dir
    stamp_page(d, revised(PAGE, BETA), "rewrote Beta")
    stamp_page(d, revised(PAGE, BETA, DELTA), "rewrote Delta")
    wait_for_revision(page, 3)

    def show_version(place):
        page.keyboard.press("g")
        page.keyboard.press("Shift+V")
        with page.expect_navigation():
            page.locator(".lf-fp-version > .lf-fp-item").nth(place).click()
        wait_until_ready(page)
        rendered(page)

    live = page.locator(".lf-live")
    show_version(2)
    show_version(0)
    wait_for_revision(page, 3)
    assert "Page updated" not in live.text_content()

    show_version(2)
    stamp_page(d, revised(PAGE, BETA, DELTA), "out while v1 is open")
    told(page)
    show_version(0)
    wait_for_revision(page, 4)
    expect(live).to_contain_text("Page updated")


def test_what_lands_while_the_user_works_elsewhere_counts_when_they_return(
    browser, serve
):
    """The browser beside the terminal: visible, but the user is typing elsewhere. What
    lands then is news when they come back, and `g V v` marks it."""
    url = live_url(serve(PAGE))
    d = serve.page_dir
    page = open_page(browser, url)
    # Watched as it lands, a version is seen.
    stamp_page(d, revised(PAGE, BETA), "rewrote Beta")
    wait_for_revision(page, 2)
    attention(page, False)
    wait_for_seen(d, [2], "losing focus named no revision the user saw")
    # A version of its own, so counting it as seen would leave nothing to say.
    stamp_page(d, revised(PAGE, BETA, DELTA), "rewrote Delta")
    wait_for_revision(page, 3)

    attention(page, True)
    expect(page.locator(".lf-live")).to_have_text("1 change since v2")
    show_changes(page)
    expect(page.locator("main [data-lf-ins-block]")).to_have_count(1)
    assert marked_ids(page) == ["d"]


def test_a_return_says_what_changed_while_other_work_still_draws(browser, serve):
    """A return to a page that has shown says what changed at once, even while a task
    the page announced with `pending-task` is still drawing. The count needs only the
    page's first showing."""
    url = live_url(serve(PAGE))
    d = serve.page_dir
    page = open_page(browser, url)
    attention(page, False)
    wait_for_seen(d, [1], "losing focus named no revision the user saw")
    revise(d, DELTA)
    wait_for_revision(page, 2)
    widget_preparation.prepare(page.locator("#c"), "drawing")

    attention(page, True)
    expect(page.locator(".lf-live")).to_have_text("1 change since v1")
    widget_preparation.finish(page, "drawing")


def test_a_draft_the_user_watched_land_is_no_news_when_they_return(browser, serve):
    """A draft after the version the user last saw differs from it, but once they
    watched it land a return counts nothing; what lands while they are away is news.
    The count asks the server for the version's reading, so its requests say whether a
    return counted."""
    url = live_url(serve(PAGE))
    d = serve.page_dir
    page = open_page(browser, url)
    revise(d, BETA)
    wait_for_revision(page, 2)
    attention(page, False)
    wait_for_seen(d, [2], "losing focus named no revision the user saw")
    counts = []
    page.on("request", lambda request: "api/view" in request.url and counts.append(1))
    attention(page, True)

    # The control: a revision that lands while the user is away is counted and said.
    attention(page, False)
    revise(d, DELTA)
    wait_for_revision(page, 3)
    attention(page, True)
    expect(page.locator(".lf-live")).to_have_text("2 changes since v1")
    assert len(counts) == 1, "a return to the draft the user watched counted changes"


SECTION = "<h2>Routes</h2>\n<p>The old rule.</p>\n<p>The old reason.</p>"
REWRITTEN = (
    "<h2>Who acts</h2>\n<p>The new rule.</p>\n<table>"
    "<tr><th>Finding</th><td>Leaf</td></tr><tr><th>Behind</th><td>The agent</td></tr>"
    "</table>\n<p>The new reason.</p>"
)
KEPT_TABLE = '<table id="owners"><tr><th>Owner</th><td>Leaf</td></tr></table>'


def test_a_section_rewritten_whole_is_one_change(browser, serve):
    """Rewriting a section changes every block in it, and the reader sees one edit, as
    a diff shows one hunk: each block keeps its bar, but the run has one margin entry
    and one stop of the walk. A block the revision left alone separates two changes.

    The comparison lines the two versions' blocks up in order, so the new table's
    "Leaf" cell is new, though the untouched table below holds the same word, and
    that table stays unmarked."""
    sectioned = PAGE.replace('<p id="b">Beta reads one way.</p>', SECTION).replace(
        '<p id="d">', f'{KEPT_TABLE}\n<p id="d">'
    )
    url = live_url(serve(sectioned))
    d = serve.page_dir
    # The page opens on the revision, so a rewrite that grows moves nothing on screen.
    revise(d, (SECTION, REWRITTEN), DELTA)
    page = open_page(browser, url)
    compare_with(page, 1)
    # The heading, two paragraphs and four cells, and the paragraph after the gap.
    expect(page.locator("main [data-lf-ins-block]")).to_have_count(8)
    expect(page.locator("#owners [data-lf-ins-block]")).to_have_count(0)
    expect(page.locator('.lf-margin-marker[data-lf-kinds~="change"]')).to_have_count(2)
    for expected in ("main h2", "#d", "main h2"):
        page.keyboard.press("h")
        expect(page.locator(expected)).to_be_focused()


@pytest.mark.parametrize(
    "fold",
    [
        '<details><summary>Gamma</summary><p id="c">Gamma reads one way.</p></details>',
        # A widget's own disclosure: the settled group's row controls its options.
        '<section id="ask"><h2 id="q">Gamma?</h2><lf-options id="pick" settled>'
        '<lf-option id="keep" selected>Keep it.</lf-option>'
        '<lf-option id="c">Gamma reads one way.</lf-option></lf-options></section>',
    ],
    ids=["details", "settled-options"],
)
def test_a_change_ends_where_a_disclosure_does(browser, serve, fold):
    """A change hidden in a closed disclosure and one just after it are two changes,
    so the one the reader can see keeps a margin entry of its own."""
    folded = PAGE.replace('<p id="c">Gamma stays as it was.</p>', fold)
    url = live_url(serve(folded))
    d = serve.page_dir
    # The page opens on the revision, so a rewrite that grows moves nothing on screen.
    revise(d, ("Gamma reads one way.", "Gamma reads another way."), DELTA)
    page = open_page(browser, url)
    compare_with(page, 1)
    expect(page.locator("main [data-lf-ins-block]")).to_have_count(2)
    expect(
        page.locator('[data-lf-margin-for="d"] [data-lf-kinds~="change"]')
    ).to_be_visible()


def test_a_closed_folds_line_marks_the_change_it_holds(browser, serve):
    """A closed disclosure's own line carries the bar of a change inside it, one it was
    given, or one a paragraph left, until the disclosure opens; and the walk opens what
    hides a change, a nested disclosure or a tab, and lands on it."""
    held = """<details id="fold"><summary id="line">Decisions</summary>
<p id="c">Gamma reads one way.</p><details id="inner"><summary>More</summary>
<p id="e">Epsilon reads one way.</p></details></details>
<details><summary id="still">Notes</summary><p>Nothing here changed.</p></details>
<details><summary id="cut">Cut</summary><p>Stays.</p><p>Goes.</p></details>
<lf-tabs id="tabs"><lf-tab id="one" label="One"><p>First.</p></lf-tab>
<lf-tab id="two" label="Two"><p id="f">Zeta reads one way.</p></lf-tab></lf-tabs>"""
    folded = PAGE.replace('<p id="c">Gamma stays as it was.</p>', held)
    url = live_url(serve(folded))
    revise(
        serve.page_dir,
        ("Gamma reads one way.", "Gamma reads another way."),
        ("Epsilon reads one way.", "Epsilon reads another way."),
        ("<p>Goes.</p>", ""),
        ("Zeta reads one way.", "Zeta reads another way."),
        DELTA,
    )
    page = open_page(browser, url)
    compare_with(page, 1)
    line = page.locator('.lf-change-bar[data-lf-for="line"]')
    expect(line).to_be_visible()
    expect(page.locator('.lf-change-bar[data-lf-for="cut"]')).to_be_visible()
    expect(page.locator('.lf-change-bar[data-lf-for="still"]')).to_have_count(0)
    page.keyboard.press("h")
    expect(page.locator("#c")).to_be_focused()
    expect(line).to_be_hidden()
    page.keyboard.press("h")
    expect(page.locator("#e")).to_be_focused()
    page.keyboard.press("h")
    expect(page.locator('.lf-change-bar[data-lf-for="cut"]')).to_be_hidden()
    for landed in ("#f", "#d", "#c"):
        page.keyboard.press("h")
        expect(page.locator(landed)).to_be_focused()


def test_a_changed_rows_entry_stands_on_that_row(browser, serve):
    """The entry of a change in a full row of a table stands on that row, though the
    unchanged row above it has room."""
    row = "Each rule here. A teammate sees what was just saved, and nobody but its owner sees one of the others."
    html = leaf_page(
        "Rows",
        """<style>#rows { width: 600px; font-size: 12px; line-height: 15px }</style>
<h1>Rows</h1><table id="rows"><tbody>
<tr><td>Renames</td><td id="above">Follows the table.</td></tr>
<tr><td>Tests</td><td id="changed">One rule.</td></tr>
</tbody></table>""",
    )
    url = live_url(serve(html))
    revise(serve.page_dir, ("One rule.", row))
    page = open_page(browser, url)
    resized(page, 640, 700)
    compare_with(page, 1)
    entry = page.locator('[data-lf-margin-for="changed"] [data-lf-kinds~="change"]')
    expect(entry).to_be_visible()
    rendered(page)
    box, own = entry.bounding_box(), page.locator("#changed").bounding_box()
    middle = box["y"] + box["height"] / 2
    assert own["y"] < middle < own["y"] + own["height"]


def test_a_paragraph_removed_is_a_change_at_its_gap(browser, serve):
    """A paragraph removed with nothing in its place is a change like any other: its bar
    is the change bar at zero blocks' length, in the gap; its entry, a raised press,
    stands by the block after the gap and outlines the gap under the pointer; the walk
    stops on the gap's stand-in rather than the unchanged block, ringing the gap, and
    Enter there opens the change's card; and the entry's press opens a card over what
    follows holding the words it took out, while the page under the card holds still."""
    url = live_url(serve(PAGE))
    d = serve.page_dir
    revise(
        d,
        ('<p id="c">Gamma stays as it was.</p>\n', ""),
        ("Alpha stays as it was.", "Alpha reads another way."),
    )
    page = open_page(browser, url)
    compare_with(page, 1)
    expect(page.locator("main [data-lf-ins-block]")).to_have_count(1)
    gap = page.locator('.lf-change-bar[data-lf-gap="before"][data-lf-for="d"]')
    expect(gap).to_have_count(1)
    between = page.evaluate(
        """() => {
          const box = (s) => document.querySelector(s).getBoundingClientRect();
          const [b, d, gap] = [box('#b'), box('#d'), box('.lf-change-bar[data-lf-gap]')];
          return gap.top >= b.bottom - 1 && gap.bottom <= d.top + 1 && gap.height > 0;
        }"""
    )
    assert between, "the removal's bar doesn't stand in the gap it left"
    removal = page.locator('[data-lf-margin-for="d"] [data-lf-kinds~="change"]')
    expect(removal).to_have_css("border-top-width", "2px")
    expect(removal).not_to_have_css("box-shadow", "none")
    page.keyboard.press("h")
    expect(page.locator("#a")).to_be_focused()
    page.keyboard.press("h")
    expect(
        page.get_by_role("button", name="1 paragraph removed since v1", exact=True)
    ).to_be_focused()
    expect(page.locator(".lf-change-ring")).to_be_visible()
    rendered(page)
    expect(page.locator(".lf-proxy-ring")).to_be_hidden()
    assert page.evaluate(
        """() => {
          const box = (s) => document.querySelector(s).getBoundingClientRect();
          const [b, d, ring] = [box('#b'), box('#d'), box('.lf-change-ring')];
          return ring.top <= b.bottom && ring.bottom >= d.top && ring.bottom < d.bottom;
        }"""
    ), "the walk's ring doesn't stand round the gap"
    page.keyboard.press("Enter")
    expect(page.locator("#lf-change-card del")).to_have_text("Gamma stays as it was.")
    page.keyboard.press("Escape")
    expect(page.locator("#lf-change-card")).to_have_count(0)
    page.keyboard.press("h")
    expect(page.locator("#a")).to_be_focused()
    focus.release_focus(page)

    removal.hover()
    outline = page.locator(".lf-change-outline")
    expect(outline).to_be_visible()
    assert page.evaluate(
        """() => {
          const box = (s) => document.querySelector(s).getBoundingClientRect();
          const [b, d, round] = [box('#b'), box('#d'), box('.lf-change-outline')];
          return round.top <= b.bottom && round.bottom >= d.top - 1;
        }"""
    ), "the outline doesn't stand round the gap"

    before = page.locator("#d").bounding_box()
    removal.click()
    card = page.locator("#lf-change-card")
    expect(card).to_be_visible()
    expect(removal).to_have_attribute("aria-expanded", "true")
    expect(card.locator(".lf-change-card-head")).to_have_text(
        re.compile(r"^1 paragraph removed · v1 → ")
    )
    expect(card.locator("del")).to_have_text("Gamma stays as it was.")
    assert page.locator("#d").bounding_box() == before
    page.keyboard.press("Escape")
    expect(card).to_have_count(0)


LONG = " ".join(["Lambda runs long."] * 400)
TALL = " ".join(["Mu runs on in its pane."] * 60)
FOLDED = leaf_page(
    "Since",
    f"""
<h1 id="t">Plan</h1>
<p id="a">Alpha stays.</p>
<p id="b">Beta goes.</p>
<details id="more"><summary id="s">More</summary>
<p id="first">The first goes.</p><p id="k">Kappa stays.</p><p id="last">The last goes.</p>
</details>
<p id="d">Delta reads one way.</p>
<lf-tabs id="views"><lf-tab id="notes" label="Notes"><p id="note">The only note goes.</p>
</lf-tab><lf-tab id="others" label="Others"><p id="other">Another stays.</p></lf-tab></lf-tabs>
<div id="pane" class="lf-scroll" style="max-height: 8rem; overflow-y: auto">
<p id="lead">The lead goes.</p><p id="tall">{TALL}</p></div>
<p id="long">{LONG}</p>
<p id="end">The end goes.</p>
""",
)
GAPS = """() => Object.fromEntries(
  [...document.querySelectorAll('.lf-change-bar[data-lf-gap]')].map((bar) => {
    const box = bar.getBoundingClientRect();
    return [`${bar.dataset.lfGap} ${bar.dataset.lfFor}`, [box.top, box.bottom]];
  }),
)"""
EDGES = """() => Object.fromEntries(['a', 'more', 's', 'k', 'notes'].map((id) => {
  const box = document.getElementById(id).getBoundingClientRect();
  return [id, [box.top, box.bottom]];
}))"""
RING = """() => {
  const box = document.querySelector('.lf-change-ring').getBoundingClientRect();
  return [box.top + scrollY, box.top >= 0 && box.bottom <= innerHeight];
}"""


WORDS_ANYWHERE = leaf_page(
    "Words anywhere",
    """
<h1 id="t">Results</h1>
<p id="a">Checkout climbs above 150 ms at triple.</p>
<div id="b"><b>2× to 3×</b><span>No result reported</span></div>
<p id="c">Nothing was reported at 2×.</p>
<h2 id="kept-1">Owners</h2>
<div id="wrap">Owner: <b>Ana</b>
<p id="inner">Ana reads the results on Monday.</p>
<p id="inner-kept">Bo reads them on Friday.</p>
<p id="inner-last">Di files them on Sunday.</p>
<p id="live">-</p></div>
<h2 id="kept-2">Steps</h2>
<ul><li id="step">Measure the baseline
<ul><li id="part">At double load.</li></ul></li></ul>
<h2 id="kept-3">Plan</h2>
<section id="holder"><style>#holder { color: inherit }</style>
<p id="only">The plan holds.</p>
<p id="field"><textarea aria-label="Note">Old note</textarea></p>
<div id="sizes"><select id="size" aria-label="Size"><option>Small</option></select></div>
</section>
<h2 id="kept-4">Risks</h2>
<div id="risks">Known risks
<p id="risk">A slow disk.</p></div>
<p id="last">That is all.</p>
<script>document.getElementById("live").textContent = "Read now";</script>
""",
)


def test_words_change_wherever_they_stand(browser, serve):
    """An element that holds words itself is a block of the comparison whatever its tag:
    a `div` of a bold label and a span, and a wrapper or list item with words beside the
    blocks inside it. Each block answers for its own words, so a wrapper and a paragraph
    in it that both change are one change, with a bar beside the words of each and each
    word on its card once; a change past an unchanged paragraph of the wrapper is another; and a paragraph's
    change leaves the wrapper round it unmarked."""
    url = live_url(serve(WORDS_ANYWHERE))
    revise(
        serve.page_dir,
        ("above 150 ms", "above 180 ms"),
        ("No result reported", "Climbs to 210 ms"),
        ("reported at 2×", "missing at 2×"),
        ("<b>Ana</b>", "<b>Cy</b>"),
        ("results on Monday", "results on Tuesday"),
        ("files them on Sunday", "files them on Saturday"),
        ("Measure the baseline", "Measure the floor"),
        ("color: inherit", "color: currentcolor"),
        ("The plan holds.", "The plan changes."),
        ("Old note", "New note"),
        ("<option>Small</option>", "<option>Small</option><option>Large</option>"),
        ('<p id="risk">A slow disk.</p>', ""),
    )
    page = open_page(browser, url)
    compare_with(page, 1)
    blocks = ["a", "b", "c", "wrap", "inner", "inner-last", "step", "only", "field"]
    expect(page.locator("main [data-lf-ins-block]")).to_have_count(10)
    assert marked_ids(page) == [*blocks, "sizes"]
    bars = page.locator(".lf-change-bar:not([data-lf-gap])")
    expect(bars).to_have_count(10)
    beside = bars.evaluate_all("""(bars) => Object.fromEntries(bars.map((bar) => {
      const { top, bottom } = bar.getBoundingClientRect();
      const lines = [...document.querySelectorAll("main p, main li, main div, main b")]
        .filter((line) => {
          const box = line.getBoundingClientRect();
          return box.top < bottom - 1 && box.bottom > top + 1;
        });
      return [bar.dataset.lfFor, lines.map((line) => line.id || line.localName)];
    }))""")
    assert set(beside) == {*blocks, "sizes"}
    assert beside["wrap"] == ["wrap", "b"]
    assert beside["inner"] == ["wrap", "inner"]
    assert beside["step"] == ["step"]
    # A paragraph taken out of the end of a wrapper leaves its gap at that end.
    expect(
        page.locator('.lf-change-bar[data-lf-gap="after"][data-lf-for="risks"]')
    ).to_have_count(1)
    for stop in ("#a", "#wrap", "#inner-last", "#step"):
        page.keyboard.press("h")
        expect(page.locator(stop)).to_be_focused()
    # The card reads the wrapper's own words, whatever a script wrote inside it.
    page.locator('[data-lf-margin-for="wrap"] [data-lf-kinds~="change"]').click()
    card = page.locator("#lf-change-card")
    expect(card.locator("ins")).to_have_text(["Cy", "Tuesday"])
    expect(card.locator("del")).to_have_text(["Ana", "Monday"])


def test_a_drawing_changes_as_its_source_does(browser, serve):
    """What the page draws from its source, such as a picture, a chart or a control, is
    marked where its author wrote it anew. One whose lines alone are broken differently,
    or whose file only the new revision's address serves, is unchanged, as is a slider
    that only the user moved, and what draws nothing is no change."""

    def drawing(width, name=""):
        return f'<svg {name} viewBox="0 0 9 9" width="60"><path d="M0 0H{width}V9z"/></svg>'

    picture = '<svg xmlns="http://www.w3.org/2000/svg" width="40" height="30"/>'
    before = leaf_page(
        "Drawn",
        f"""
<h1 id="t">Drawn</h1>
<figure>{drawing(3, 'id="drawn"')}</figure>
<p>One.</p>
<div>{drawing(5)}</div>
<p>Two.</p>
<div><img id="picture" src="/page/a.svg" alt="A"></div>
<p>Three.</p>
<div><img id="same" src="/page/b.svg" alt="B"></div>
<p id="line">A line with {drawing(4, 'id="inline"')} in it.</p>
<p>Between.</p>
<lf-chart id="chart"><pre>{{ariaLabel: "c", marks: [Plot.barY([3, 2])]}}</pre></lf-chart>
<p>Four.</p>
<lf-chart id="reflowed"><pre>{{ariaLabel: "r", marks: [Plot.barY([3, 2])]}}</pre></lf-chart>
<p>Five.</p>
<p>Set <label>Size <input id="size" type="range" min="0" max="9" value="2"></label></p>
<p>Six.</p>
<label>Weight <input id="moved" type="range" min="0" max="9" value="3"></label>
<p>Seven.</p>
<input type="hidden" value="off">
<svg width="0" height="0"><symbol id="icon"><path d="M0 0H1V9z"/></symbol></svg>
<p>Eight.</p>
<div style="display: flex">Source <picture id="sources"><source srcset="/page/b.svg"><img src="/page/b.svg" alt="S"></picture></div>
<p>Nine.</p>
<div style="text-align: center"><svg id="labelled" width="60" height="20"><title>Battery</title><text y="15">Low</text></svg></div>
""",
    )
    url = live_url(serve(before, page_files={"a.svg": picture, "b.svg": picture}))
    (serve.page_dir / "page" / "c.svg").write_text(picture)
    revise(
        serve.page_dir,
        ("M0 0H3V9z", "M0 0H8V9z"),
        ("M0 0H5V9z", "M0 0H7V9z"),
        ("/page/a.svg", "/page/c.svg"),
        ("M0 0H4V9z", "M0 0H6V9z"),
        ('"c", marks: [Plot.barY([3, 2])]', '"c", marks: [Plot.barY([3, 5])]'),
        ('"r", marks:', '"r",\n  marks:'),
        ('value="2"', 'value="7"'),
        ('value="off"', 'value="on"'),
        ("M0 0H1V9z", "M0 0H2V9z"),
        ('srcset="/page/b.svg"', 'srcset="/page/c.svg"'),
        (">Low<", ">High<"),
    )
    page = open_page(browser, url)
    page.locator("#moved").focus()
    page.keyboard.press("ArrowRight")
    expect(page.locator("#moved")).to_have_value("4")
    compare_with(page, 1)
    marked = page.locator("main [data-lf-ins-block]")
    expect(marked).to_have_count(8)
    assert marked_ids(page) == [
        "drawn",
        "",
        "picture",
        "inline",
        "chart",
        "size",
        "sources",
        "labelled",
    ]
    expect(page.locator(".lf-fp-field .lf-stops")).to_have_attribute(
        "aria-label", "8 changes since v1"
    )
    # Beside the line of one that stands among words, clear of the words before it.
    for name in ("inline", "size", "sources"):
        clear = page.locator(f"#{name}").evaluate(
            """target => {
              const line = target.closest('p, div');
              const bar = document.querySelector(`.lf-change-bar[data-lf-for="${target.id}"]`);
              return line.getBoundingClientRect().left - bar.getBoundingClientRect().right;
            }"""
        )
        assert clear >= 0, name
    # Beside a drawing alone in its line, whose own label is no word before it.
    apart = page.locator("#labelled").evaluate(
        """target => target.getBoundingClientRect().left -
          document.querySelector('.lf-change-bar[data-lf-for="labelled"]')
            .getBoundingClientRect().right"""
    )
    assert 0 <= apart < 30


def test_a_change_s_card_reads_it_in_order(browser, serve):
    """A change's card reads it in the order the reader met it: a paragraph the revision
    took out between two it edited stands struck between their word diffs, and a new
    paragraph reads as inserted. Assistive technology reaches the card as the entry's
    disclosure, and a redline taller than the window scrolls inside the card."""
    long = " ".join(["Beta reads one way."] * 400)
    url = live_url(serve(PAGE.replace("Beta reads one way.", long)))
    revise(
        serve.page_dir,
        ("Alpha stays as it was.", "Alpha reads another way."),
        (f'<p id="b">{long}</p>\n', ""),
        ("Gamma stays as it was.</p>", "Gamma reads another way.</p>\n<p>Epsilon.</p>"),
    )
    page = open_page(browser, url)
    compare_with(page, 1)
    entry = page.locator('[data-lf-margin-for="a"] [data-lf-kinds~="change"]')
    expect(entry).to_have_attribute("aria-expanded", "false")
    entry.click()
    card = page.get_by_role("group", name="2 paragraphs edited, 1 replaced by 1")
    expect(card).to_be_visible()
    expect(entry).to_have_attribute("aria-expanded", "true")
    # Opening a change card does not raise the resting Comment pill beside ⇄.
    expect(page.locator("[data-lf-rest]:not(leaf-floating-panel)")).to_have_count(0)
    lines = card.locator(".lf-change-card-block")
    expect(lines).to_have_count(4)
    expect(lines.nth(0).locator("del")).to_have_text("Alpha stays as it was.")
    expect(lines.nth(0).locator("ins")).to_have_text("Alpha reads another way.")
    expect(lines.nth(1).locator("del")).to_have_text(long)
    expect(lines.nth(2)).to_contain_text("Gamma")
    expect(lines.nth(3).locator("ins")).to_have_text("Epsilon.")
    assert card.evaluate(
        "card => card.offsetHeight <= innerHeight && card.scrollHeight > card.clientHeight"
    ), "the long redline doesn't scroll inside a card that fits the window"
    # One Escape closes the card while keeping Changes mode; clicking outside closes
    # it too; a further Escape exits Changes mode.
    page.keyboard.press("Escape")
    expect(card).to_have_count(0)
    expect(page.locator(".lf-change-bar")).not_to_have_count(0)
    entry.click()
    expect(card).to_be_visible()
    page.locator("#t").click()
    expect(card).to_have_count(0)
    expect(page.locator(".lf-change-bar")).not_to_have_count(0)
    page.keyboard.press("Escape")
    expect(page.locator(".lf-change-bar")).to_have_count(0)


def test_another_change_s_card_opens_at_its_start(browser, serve):
    """A card scrolled down its redline leaves its scroll behind: another change's card
    opens at its own head."""
    beta, delta = (" ".join([words] * 400) for words in (BETA[0], DELTA[0]))
    url = live_url(serve(PAGE.replace(BETA[0], beta).replace(DELTA[0], delta)))
    revise(serve.page_dir, (beta, BETA[1]), (delta, DELTA[1]))
    page = open_page(browser, url)
    compare_with(page, 1)
    card = page.locator("#lf-change-card")
    page.locator('[data-lf-margin-for="b"] [data-lf-kinds~="change"]').click()
    expect(card).to_be_visible()
    card.evaluate("card => { card.scrollTop = card.scrollHeight; }")
    assert card.evaluate("card => card.scrollTop") > 0, "the redline doesn't scroll"
    page.locator('[data-lf-margin-for="d"] [data-lf-kinds~="change"]').click()
    expect(card.locator("del")).to_have_text(delta)
    assert card.evaluate("card => card.scrollTop") == 0


def test_a_change_entry_a_revision_keeps_opens_the_change_as_compared_now(
    browser, serve
):
    """A revision elsewhere, as the agent's while the user compares, reads the
    comparison again. An entry whose change it leaves as it was opens that change's
    card as the comparison now holds it, so the entry says the card stands open."""
    url = live_url(serve(PAGE))
    revise(serve.page_dir, BETA)
    page = open_page(browser, url)
    compare_with(page, 1)
    entry = page.locator('[data-lf-margin-for="b"] [data-lf-kinds~="change"]')
    expect(entry).to_have_attribute("aria-expanded", "false")

    revise(serve.page_dir, DELTA)
    wait_for_revision(page, 3)
    expect(
        page.locator('[data-lf-margin-for="d"] [data-lf-kinds~="change"]')
    ).to_have_count(1)
    entry.click()
    expect(page.get_by_role("group", name="1 paragraph edited")).to_be_visible()
    expect(entry).to_have_attribute("aria-expanded", "true")


def _comment_on(d, section, words, revision=1, text="Say which way?"):
    return append_command(
        d,
        {
            "kind": "comment",
            "author": "user",
            "revision": revision,
            "text": text,
            "anchor": {"element": section, "quote": words},
        },
    )


def _start(d, item, text, ts=None):
    event = {"kind": "start", "author": "agent", "agent": "Claude", "item": item}
    if ts is None:
        return append_command(d, {**event, "text": text})
    # A start long past, as a turn that went quiet left it.
    return append_event(
        d,
        {**event, "text": text, "id": "stalled1", "ts": ts, "attention": False},
    )


def test_the_agent_at_work_on_a_passage_marks_its_place(browser, serve):
    url = live_url(serve(PAGE))
    d = serve.page_dir
    record_claim(d, ts=(datetime.now(UTC) - timedelta(hours=2)).isoformat())
    comment = _comment_on(d, "b", "Beta reads one way.")
    quiet = _comment_on(d, "d", "Delta reads one way.")
    page = open_page(browser, url)
    bars = page.locator(".lf-at-work-bar")
    # Delivered is not at work: the bar waits for the agent to start.
    expect(bars).to_have_count(0)
    # Work gone quiet is not shown as under way.
    long_ago = (datetime.now(UTC) - timedelta(hours=1)).isoformat()
    _start(d, quiet["id"], "Rewriting Delta", ts=long_ago)
    _start(d, comment["id"], "Rewriting Beta")
    expect(bars).to_have_count(1)
    expect(bars).to_have_attribute("data-lf-for", "b")
    assert startup_changes_in_place.gone_quiet(page) == 1, (
        "the quiet start was not read as work gone quiet"
    )
    # The bar stands in the margin beside its block and takes no room from it.
    beside = page.evaluate(
        """() => {
          const bar = document.querySelector('.lf-at-work-bar').getBoundingClientRect();
          const block = document.getElementById('b').getBoundingClientRect();
          return bar.right <= block.left && bar.top < block.bottom
            && bar.bottom > block.top;
        }"""
    )
    assert beside
    append_command(
        d,
        {
            "kind": "reply",
            "author": "agent",
            "agent": "Claude",
            "parent": comment["id"],
            "responds": comment["id"],
            "revision": 1,
            "text": "The other way.",
        },
    )
    expect(bars).to_have_count(0)


# How far the at-work bar's ends stand from its block's, in CSS pixels.
BAR_OFF = """() => {
  const bar = document.querySelector('.lf-at-work-bar').getBoundingClientRect();
  const block = document.getElementById('b').getBoundingClientRect();
  return Math.max(Math.abs(bar.top - block.top), Math.abs(bar.bottom - block.bottom));
}"""


def test_a_bar_follows_its_block_through_a_scroll_a_resize_and_paper(browser, serve):
    """The bar stands in the planes that carry its block, so a scroll moves it with the
    block with no pass of the bars' own; a resize that rewraps the block stands it again at the
    block's new height; and the page going to paper, where no chrome prints, and back
    leaves it beside its block."""
    words = " ".join(["Beta runs on as the agent rewrites it."] * 12)
    url = live_url(
        serve(
            leaf_page(
                "Since",
                f"""
<h1 id="t">Plan</h1>
<p id="a">Alpha stays as it was.</p>
<p id="b">Beta opens the paragraph. {words}</p>
<div style="height: 150vh"></div>
<p id="d">Delta closes the page.</p>
""",
            )
        )
    )
    d = serve.page_dir
    record_claim(d)
    page = open_page(browser, url)
    _start(d, _comment_on(d, "b", "Beta opens the paragraph.")["id"], "Rewriting Beta")
    expect(page.locator(".lf-at-work-bar")).to_have_count(1)
    rendered(page)
    assert page.evaluate(BAR_OFF) <= 1
    # A scroll brings no pass, so the frame after it shows where its anchor carried it.
    page.evaluate("() => scrollBy(0, 120)")
    one_frame(page)
    assert page.evaluate("() => scrollY") == 120
    assert page.evaluate(BAR_OFF) <= 1, "the bar didn't follow its block's scroll"
    tall = page.locator("#b").bounding_box()["height"]
    resized(page, 520, 800)
    assert page.locator("#b").bounding_box()["height"] > tall, (
        "the resize kept the wrap"
    )
    assert page.evaluate(BAR_OFF) <= 1, "the bar kept the block's old height"
    page.emulate_media(media="print")
    one_frame(page)
    page.emulate_media(media="screen")
    rendered(page)
    expect(page.locator(".lf-at-work-bar")).to_have_count(1)
    assert page.evaluate(BAR_OFF) <= 1


def test_a_task_running_on_an_element_marks_it(browser, serve):
    url = live_url(serve(PAGE))
    d = serve.page_dir
    record_claim(d)
    page = open_page(browser, url)
    task = append_command(
        d,
        {
            "kind": "task",
            "author": "agent",
            "agent": "Claude",
            "subject": {"kind": "element", "id": "c"},
            "title": "Rewrite Gamma",
        },
    )
    bars = page.locator(".lf-at-work-bar")
    # The page has taken in the task, which is open with nothing running on it yet.
    told(page)
    expect(bars).to_have_count(0)
    _start(d, task["id"], "Rewriting Gamma")
    expect(bars).to_have_count(1)
    expect(bars).to_have_attribute("data-lf-for", "c")


def test_the_bar_beside_a_list_item_stands_clear_of_its_marker(browser, serve):
    """The browser draws a list item's marker outside the item's box, in its list's
    inset, so the bar beside an item, or beside a block in one, stands beyond that
    inset rather than across the marker, as it does beside an item's block that a
    `display: contents` wrapper holds. An item in a list laid out as a grid of cards
    keeps its bar beside its own card."""
    url = live_url(
        serve(
            leaf_page(
                "List",
                """
<ul id="l">
  <li id="i">An item.</li>
  <li><p id="p">A paragraph in an item.</p></li>
  <li><div id="w" style="display: contents"><p>A wrapped paragraph.</p></div></li>
</ul>
<ul id="g" style="display: grid; grid-template-columns: 1fr 1fr; gap: 24px;
    list-style: none; padding: 0">
  <li id="g1">First card.</li>
  <li id="g2">Second card.</li>
</ul>
""",
            )
        )
    )
    d = serve.page_dir
    record_claim(d)
    page = open_page(browser, url)
    for section, words in (
        ("i", "An item."),
        ("p", "A paragraph in an item."),
        ("g2", "Second card."),
    ):
        _start(d, _comment_on(d, section, words)["id"], "Rewording it")
    # A task on the wrapper is about the wrapper itself, where a quote in it would be
    # about the paragraph holding the words.
    wrapper = {"kind": "element", "id": "w"}
    task = {"kind": "task", "author": "agent", "agent": "Claude", "title": "Reword it"}
    _start(d, append_command(d, {**task, "subject": wrapper})["id"], "Rewording it")
    expect(page.locator(".lf-at-work-bar")).to_have_count(4)
    placed = page.evaluate(
        """() => {
          const box = (s) => document.querySelector(s).getBoundingClientRect();
          const bar = (id) => box(`.lf-at-work-bar[data-lf-for="${id}"]`);
          const [list, first, second] = [box('#l'), box('#g1'), box('#g2')];
          return {
            clear: ['i', 'p', 'w'].map(
              (id) => [id, bar(id).right <= list.left && bar(id).left > 0],
            ),
            beside: bar('g2').right <= second.left && bar('g2').left > first.right,
          };
        }"""
    )
    for target, clear in placed["clear"]:
        assert clear, (
            f"#{target}'s bar stands off the list's start or across its marker"
        )
    assert placed["beside"], "a grid card's bar stands away from its own card"


def test_a_user_on_a_gap_s_stand_in_stays_there_through_a_revision(browser, serve):
    """A revision that arrives while the user compares versions reads the comparison
    again without taking it down first: a user the walk put on a removal gap's
    stand-in that the revision keeps stays on it, the gap ringed, and the gap's bar
    stands throughout."""
    url = live_url(serve(PAGE))
    revise(serve.page_dir, ('<p id="c">Gamma stays as it was.</p>\n', ""))
    page = open_page(browser, url)
    compare_with(page, 1)
    stand_in = page.get_by_role(
        "button", name="1 paragraph removed since v1", exact=True
    )
    expect(stand_in).to_have_count(1)
    page.keyboard.press("h")
    expect(stand_in).to_be_focused()
    expect(page.locator(".lf-change-ring")).to_be_visible()
    page.evaluate(
        """() => {
          window.lfGapLost = 0;
          new MutationObserver(() => {
            if (!document.querySelector('.lf-change-bar[data-lf-gap]')) window.lfGapLost++;
          }).observe(document.body, { childList: true, subtree: true });
        }"""
    )
    revise(serve.page_dir, ("Alpha stays as it was.", "Alpha reads another way."))
    wait_for_revision(page, 3)
    expect(page.locator("main [data-lf-ins-block]")).to_have_count(1)
    expect(stand_in).to_be_focused()
    expect(page.locator(".lf-change-ring")).to_be_visible()
    assert page.evaluate("window.lfGapLost") == 0, "the comparison went down"


def test_an_open_change_card_stays_open_through_a_revision_elsewhere(browser, serve):
    """A change's card the user reads stays open while the agent revises another
    paragraph: the comparison read again opens the same change's card."""
    url = live_url(serve(PAGE))
    revise(serve.page_dir, BETA)
    page = open_page(browser, url)
    compare_with(page, 1)
    entry = page.locator('[data-lf-margin-for="b"] [data-lf-kinds~="change"]')
    entry.click()
    card = page.get_by_role("group", name="1 paragraph edited")
    expect(card).to_be_visible()
    revise(serve.page_dir, DELTA)
    wait_for_revision(page, 3)
    expect(page.locator("main [data-lf-ins-block]")).to_have_count(2)
    expect(card).to_be_visible()
    expect(entry).to_have_attribute("aria-expanded", "true")


def test_words_typed_while_comparing_stay_through_a_revision(browser, serve):
    """A revision that keeps the passage a comment box is open on installs while the
    user compares versions, as it does when they don't: the words in the box and its
    caret stay, and the comparison reads the revision."""
    url = live_url(serve(PAGE))
    revise(serve.page_dir, BETA)
    page = open_page(browser, url)
    compare_with(page, 1)
    expect(page.locator("main [data-lf-ins-block]")).to_have_count(1)
    select_words(page, "#a")
    expect(
        page.get_by_role("group", name=re.compile("^Respond to “Alpha"))
    ).to_be_visible()
    page.keyboard.press("c")
    box = page.locator(".lf-response-control")
    words = "Keep this while the page changes."
    write(box, words)
    page.keyboard.press("Home")
    page.keyboard.press("ArrowRight")
    expect(box).to_have_js_property("selectionStart", 1)
    revise(serve.page_dir, DELTA)
    wait_for_revision(page, 3)
    expect(page.locator("main [data-lf-ins-block]")).to_have_count(2)
    expect(box).to_be_focused()
    expect(box).to_have_js_property("value", words)
    expect(box).to_have_js_property("selectionStart", 1)
