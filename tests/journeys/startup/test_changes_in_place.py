"""Tests scheduled by the measured cost of their boundary."""

import re

from in_page import focus
from interact_support import wait_for
from model_folds import leaf_page
from playwright.sync_api import expect
from render_cases_interaction import live_url
from render_harness import (
    compare_with,
    expect_panel_says,
    open_page,
    panel_field,
    show_changes,
    stamp_page,
    wait_for_revision,
)

from leaf.log import event_log as events_model
from leaf.records import revisioning as revisioning_model
from leaf.source.render_probes import rendered, wait_until_ready
from leaf_dev.browser import panel_tab, scroll_settled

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


def test_g_V_v_marks_what_changed_since_the_latest_version_and_takes_marks_off(
    browser, serve
):
    """`g V v` compares with the newest version older than the one being read, and
    takes any comparison off again, one another Compare in Versions started included,
    since Versions opens on the version compared with. The field's standing words say the
    comparison, and Changes mode exposes a direct exit."""
    url = live_url(serve(PAGE))
    d = serve.page_dir
    page = open_page(browser, url)
    stamp_page(d, revised(PAGE, BETA), "rewrote Beta")
    wait_for_revision(page, 2)
    revise(d, DELTA)
    wait_for_revision(page, 3)
    marked = page.locator("main [data-lf-ins-block]")
    # The arrivals' news passes first, so what follows is the presses' alone.
    expect(panel_field(page)).to_have_attribute("data-lf-says", "status")
    # Since v2, not v1: only Delta changed. The field's standing words say the
    # comparison at once, and a listener hears it; no notice repeats them, read once
    # the press has drawn, while its notice's moment still stands.
    show_changes(page)
    expect(page.locator('.lf-change-bar[data-lf-for="d"]')).to_have_count(1)
    assert marked_ids(page) == ["d"]
    rendered(page)
    assert re.match(
        r"1 change since v2 · ", panel_field(page).get_attribute("placeholder") or ""
    ), panel_field(page).get_attribute("placeholder")
    expect(panel_field(page)).to_have_attribute("data-lf-says", "status")
    expect(page.locator(".lf-live")).to_have_text("1 change since v2")
    show_changes(page)
    expect(marked).to_have_count(0)
    # A screen reader hears the marks go.
    expect(page.locator(".lf-live")).to_have_text("Changes hidden")
    expect_panel_says(page, "since v2", says=False)
    compare_with(page, 1)
    expect(marked).to_have_count(2)
    show_changes(page)
    expect(marked).to_have_count(0)


def test_on_a_touchscreen_the_news_offers_no_press(browser, serve):
    """A touchscreen shows no keys, and a press's word alone at the field's end reads as
    status rather than a control, so the news offers no press there: Versions names the
    version the user last saw, beside its Compare."""
    url = live_url(serve(PAGE))
    d = serve.page_dir
    context = browser.new_context(
        viewport={"width": 390, "height": 844}, has_touch=True, is_mobile=True
    )
    page = open_page(browser, url, context=context)
    visibility(page, "hidden")
    wait_for_seen(d, [1], "leaving the page named no revision it showed")
    stamp_page(d, revised(PAGE, BETA), "rewrote Beta")
    revise(d, DELTA)

    visibility(page, "visible")
    expect(page.locator(".lf-live")).to_have_text("2 changes since v1")
    expect_panel_says(page, "2 changes since v1")
    expect(page.locator(".lf-fp-field .lf-compose-press")).to_have_count(0)
    page.locator(".lf-fp-leaf").tap()
    panel_tab(page, "Menu").tap()
    page.locator('.lf-fp-item[data-lf-row="versions"]').tap()
    page.get_by_role("button", name="Compare with v1 (last seen)").tap()
    expect(page.locator("main [data-lf-ins-block]")).to_have_count(2)


def test_news_s_press_goes_with_its_words_under_a_resting_pointer(browser, serve):
    """With the pointer parked on the panel, as after a return by Cmd-Tab, Show changes
    stands at the field's end while the news's words say what changed, and leaves with
    them, with no input between: news answers nothing the user did, and its words say
    why the end changed, so the panel holds no notice's press still."""
    url = live_url(serve(PAGE))
    d = serve.page_dir
    page = open_page(browser, url)
    visibility(page, "hidden")
    wait_for_seen(d, [1], "leaving the page named no revision it showed")
    stamp_page(d, revised(PAGE, BETA), "rewrote Beta")
    revise(d, DELTA)
    field = panel_field(page).bounding_box()
    assert field
    page.mouse.move(field["x"] + field["width"] / 2, field["y"] + field["height"] / 2)
    show = page.locator(".lf-fp-field .lf-compose-press", has_text="Show changes")

    visibility(page, "visible")
    expect_panel_says(page, "2 changes since v1")
    expect(show).to_have_count(1)
    expect_panel_says(page, "2 changes since v1", says=False)
    expect(show).to_have_count(0)


def test_coming_back_says_how_much_changed_and_g_V_v_marks_it(browser, serve):
    """Leaving says which revision the user saw. Coming back after the agent revised
    says how much changed since the version they last saw and marks nothing, offering
    Show changes with `g V v` at the field's end. Versions names that version last seen
    and opens on it, so `g V v` marks those changes, though a newer version
    stands between. While Versions stands, the news offers no press, since there `v`
    compares whichever version the user is on."""
    url = live_url(serve(PAGE))
    d = serve.page_dir
    page = open_page(browser, url)
    marked = page.locator("main [data-lf-ins-block]")
    visibility(page, "hidden")
    wait_for_seen(d, [1], "leaving the page named no revision it showed")
    stamp_page(d, revised(PAGE, BETA), "rewrote Beta")
    revise(d, DELTA)

    visibility(page, "visible")
    expect(page.locator(".lf-live")).to_have_text("2 changes since v1")
    expect_panel_says(page, "2 changes since v1 · Show changes g V v")
    expect(marked).to_have_count(0)
    page.keyboard.press("g")
    page.keyboard.press("Shift+V")
    expect(page.locator(".lf-fp-version > .lf-fp-item:focus")).to_have_accessible_name(
        re.compile(r"^v1 \(last seen\)")
    )
    # While Versions stands, its `v` compares the version the user is on, so the news
    # offers no keys there.
    expect_panel_says(page, "2 changes since v1")
    expect_panel_says(page, "Show changes", says=False)
    page.keyboard.press("v")
    expect(marked).to_have_count(2)
    assert marked_ids(page) == ["b", "d"]
    # Once the comparison stands, the news that the press would show it goes with it,
    # read once the press has drawn, well before its moment would end.
    rendered(page)
    assert "Show changes" not in (panel_field(page).get_attribute("placeholder") or "")


def test_a_page_with_no_version_counts_from_the_last_visit(browser, serve):
    """Coming back to a page nobody has stamped says how much changed since the user's
    last visit. Versions lists that visit, and still lists it once they have looked away
    and reloaded, by then as an earlier one. A comparison with a visit follows them, so
    each return marks what changed since they left, and a return to nothing new names the
    visit it still compares with an earlier one."""
    url = live_url(serve(PAGE))
    d = serve.page_dir
    (d / "events.jsonl").write_text("")
    assert revise(d) == 1
    page = open_page(browser, url)
    marked = page.locator("main [data-lf-ins-block]")
    visibility(page, "hidden")
    wait_for_seen(d, [1], "leaving the page named no revision it showed")
    revise(d, BETA)
    visibility(page, "visible")
    expect(page.locator(".lf-live")).to_have_text("1 change since your last visit")

    visibility(page, "hidden")
    wait_for_seen(d, [1, 2], "leaving the page named no revision it showed")
    page.reload()
    wait_until_ready(page)
    page.keyboard.press("g")
    page.keyboard.press("Shift+V")
    page.get_by_role("button", name="Compare with An earlier visit").click()
    expect(marked).to_have_count(1)
    assert marked_ids(page) == ["b"]

    visibility(page, "hidden")
    revise(d, DELTA)
    visibility(page, "visible")
    expect(marked).to_have_count(1)
    expect(page.locator("#d[data-lf-ins-block]")).to_be_visible()
    page.keyboard.press("g")
    page.keyboard.press("Shift+V")
    hide = page.get_by_role("button", name="Hide changes since")
    expect(hide).to_have_accessible_name("Hide changes since Your last visit")

    visibility(page, "hidden")
    wait_for_seen(d, [1, 2, 3], "leaving the page named no revision it showed")
    visibility(page, "visible")
    expect(hide).to_have_accessible_name("Hide changes since An earlier visit")
    hide.click()
    expect(marked).to_have_count(0)

    visibility(page, "hidden")
    revise(d, ("Gamma stays as it was.", "Gamma moved after all."))
    visibility(page, "visible")
    expect(page.locator(".lf-live")).to_have_text("1 change since your last visit")


def test_a_removal_stands_in_the_part_of_the_page_it_left(browser, serve):
    """A block removed with nothing in its place stands in the gap it left, in the part
    of the page it stood in: the paragraph before a `details` stands before the
    `details`, not inside it; the last paragraph of the `details` stands inside it,
    after the block it followed, even where the paragraph after the `details` was
    rewritten and a new element wraps them both; and a tab's only paragraph stands in
    that tab, which counts it. The walk stops on each gap's stand-in, two gaps beside
    one block included, and rings the gap, bringing it into view past a block taller
    than the window or inside a scroller, and opening a `details` only for a gap inside
    it. Each of the two entries beside one block outlines its own gap."""
    url = live_url(serve(FOLDED))
    revise(
        serve.page_dir,
        ('<p id="b">Beta goes.</p>\n', ""),
        ('<p id="first">The first goes.</p>', ""),
        ('<p id="last">The last goes.</p>', ""),
        ("Delta reads one way.</p>", "Delta reads another way.</p></div>"),
        ('<details id="more">', '<div id="wrap"><details id="more">'),
        ('<p id="note">The only note goes.</p>', ""),
        ('<p id="lead">The lead goes.</p>', ""),
        ('\n<p id="end">The end goes.</p>', ""),
    )
    page = open_page(browser, url)
    pane = page.locator("#pane")
    pane.evaluate("pane => { pane.scrollTop = pane.scrollHeight; }")
    compare_with(page, 1)
    notes = page.locator('[aria-controls="notes"]')
    expect(notes).to_have_accessible_description("1 change")
    expect(page.locator('[aria-controls="others"]')).to_have_accessible_description("")
    rendered(page)

    stops = []
    for _ in range(8):
        page.keyboard.press("h")
        rendered(page)
        scroll_settled(page)
        on_block = page.evaluate(
            "() => document.activeElement.matches('.lf-change-gap')"
            " ? '' : document.activeElement.id"
        )
        stops.append(on_block or page.evaluate(RING))
        if len(stops) == 1:
            expect(page.locator("#more")).not_to_have_attribute("open", "")
        if len(stops) == 6:
            assert pane.evaluate("pane => pane.scrollTop") < 20, "the pane kept its gap"
    assert stops[3] == "d", stops
    gaps_walked = [stop for stop in stops if stop != "d"]
    tops = [top for top, _ in gaps_walked]
    assert tops[:6] == sorted(tops[:6]) and len(set(tops[:6])) == 6, stops
    assert tops[6] == tops[0], "the walk didn't come round to the first gap"
    assert all(shown for _, shown in gaps_walked), (
        f"a gap the walk is on is out of view: {stops}"
    )
    expect(page.locator("#more")).to_have_attribute("open", "")
    focus.release_focus(page)

    # A bar stands only while its block is near the window.
    page.evaluate("() => scrollTo(0, 0)")
    scroll_settled(page)
    rendered(page)
    near = ["after k", "before k", "before more", "in notes"]
    for gap in near:
        side, at = gap.split()
        expect(
            page.locator(f'[data-lf-gap="{side}"][data-lf-for="{at}"]')
        ).to_be_attached()
    gaps, edges = page.evaluate(GAPS), page.evaluate(EDGES)
    assert set(near) <= set(gaps), gaps
    a, more, summary, kappa, notes = (
        edges[key] for key in ("a", "more", "s", "k", "notes")
    )
    # Each bar stands between the boxes on either side of its gap, or in its element.
    assert a[1] - 1 <= gaps["before more"][0] and gaps["before more"][1] <= more[0] + 1
    assert summary[1] - 1 <= gaps["before k"][0] and gaps["before k"][1] <= kappa[0] + 1
    assert kappa[1] - 1 <= gaps["after k"][0] and gaps["after k"][1] <= more[1] + 1
    assert notes[0] - 1 <= gaps["in notes"][0]

    outline = page.locator(".lf-change-outline:not(.lf-change-ring)")
    entries = page.locator('[data-lf-margin-for="k"] [data-lf-kinds~="change"]')
    expect(entries).to_have_count(2)
    tops = []
    for index in range(2):
        entries.nth(index).hover()
        expect(outline).to_be_visible()
        tops.append(outline.bounding_box()["y"])
    assert tops[0] != tops[1], "both entries outline the same gap"
