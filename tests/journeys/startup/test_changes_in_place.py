"""Tests scheduled by the measured cost of their boundary."""

import re

from browser.startup.test_changes_in_place import (
    BETA,
    DELTA,
    PAGE,
    _comment_on,
    marked_ids,
    revise,
    revised,
    visibility,
    wait_for_seen,
)
from click.testing import CliRunner
from interact_support import response_reference
from playwright.sync_api import expect
from render_cases_interaction import live_url
from render_harness import (
    compare_with,
    expect_panel_says,
    open_page,
    panel_field,
    preview_parts,
    show_changes,
    stamp_page,
    wait_for_revision,
)

from leaf.commands import cli as cli_model
from leaf.source.render_checks import rendered
from leaf_dev.browser import panel_tab


def test_g_V_v_marks_what_changed_since_the_latest_version_and_takes_marks_off(
    browser, serve
):
    """`g V v` compares with the newest version older than the one being read, and
    takes any comparison off again, one another Compare in Versions started included,
    since Versions opens on the version compared with. The field's standing words say the
    comparison, and a notice that none is marked goes as soon as one marks some."""
    url = live_url(serve(PAGE))
    d = serve.page_dir
    page = open_page(browser, url)
    stamp_page(d, revised(PAGE, BETA), "rewrote Beta")
    wait_for_revision(page, 2)
    revise(d, DELTA)
    wait_for_revision(page, 3)
    marked = page.locator("main .lf-ins-block")
    # The arrivals' news passes first, so what follows is the presses' alone.
    expect(panel_field(page)).to_have_attribute("data-lf-says", "status")
    page.keyboard.press("h")
    expect_panel_says(page, "No changes marked")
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
    page.keyboard.press("Escape")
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
    expect(page.locator("main .lf-ins-block")).to_have_count(2)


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


def test_a_version_says_which_comments_it_was_saved_after(browser, serve):
    """Comparing a version with the one before it, each change's ⇄ entry says under
    what it did which of the user's comments waited while that version was saved,
    with the words each then had: not one the agent had answered before, wherever on
    the page it stands, and the change walk says the same to a listener. A comparison
    across several versions says nothing of it, since nothing knows which version made
    which change (features/change-provenance.js)."""
    url = live_url(serve(PAGE))
    d = serve.page_dir
    # The answered comment stands on the last paragraph. On `c` its entry would stand
    # 65 px under the title's ⇄ and the waiting comment's entry just above it, so no
    # place would hold the preview's lines clear of both, and it would cut the quote
    # (annotations/preview.js, `stand`).
    asked = _comment_on(
        d, "d", "Delta reads one way.", text="Beta first?\nIt reads one way."
    )
    stamp_page(d, revised(PAGE, BETA), "rewrote Beta")
    replied = CliRunner().invoke(
        cli_model.cli,
        [
            "thread",
            "reply",
            "--done",
            response_reference(d, asked),
            "--title",
            "Beta wording",
            "--text",
            "Beta reads another way now.",
        ],
    )
    assert replied.exit_code == 0, replied.output
    _comment_on(d, "t", "Plan", revision=2, text="Is the title right?")
    revise(d, ('<h1 id="t">Plan</h1>', '<h1 id="t">Plan for spring</h1>'))
    page = open_page(browser, url)
    wait_for_revision(page, 3)
    entries = page.locator('[data-lf-kinds~="change"]')
    compare_with(page)
    expect(entries).to_have_count(1)
    parts = preview_parts(entries.first)
    assert parts[-2:] == [
        "Draft saved while your comment waited:",
        "“Is the title right?”",
    ], parts
    page.keyboard.press("h")
    expect(page.locator(".lf-live")).to_contain_text(
        "Draft saved while your comment waited: “Is the title right?”"
    )
    compare_with(page, 1)
    page.keyboard.press("Escape")
    expect(entries).to_have_count(2)
    for at in range(2):
        assert not any("saved" in part for part in preview_parts(entries.nth(at)))
