"""Tests scheduled by the measured cost of their boundary."""

import re

from browser.startup.test_changes_in_place import (
    BETA,
    DELTA,
    PAGE,
    marked_ids,
    revise,
    revised,
    visibility,
    wait_for_seen,
)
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

from leaf.source.render_checks import rendered
from leaf_dev.browser import panel_tab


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
