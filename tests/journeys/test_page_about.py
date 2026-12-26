"""Tests scheduled by the measured cost of their boundary."""

from model_folds import leaf_page
from playwright.sync_api import expect
from render_harness import (
    allow_clipboard,
    consume_browser_errors,
    open_page,
    panel_control,
)

# A sample's frame takes its child page's height (host/sample.js), and the Leaf menu
# opens inside that frame, so a child a few lines tall leaves the menu a sliver of a
# view with About this page out of reach. The child takes the room the menu needs.
MENU_ROOM = '<div style="height:24rem"></div>'


def test_about_in_a_sample_keeps_the_words_a_refused_copy_leaves(
    chromium_browser, serve
):
    """Chromium's clipboard permissions policy denies the write in the sample.
    Firefox lets the sample write, so the refusal never happens there (#10165)."""
    source = leaf_page(
        "Copy host",
        "<h1>Parent</h1>"
        '<lf-sample id="practice" label="Nested page"><template id="practice-source" data-sample>'
        "<h1>Child</h1><p>Clipboard access is restricted here.</p>"
        f"{MENU_ROOM}</template></lf-sample>",
    )
    page = open_page(chromium_browser, serve(source))
    allow_clipboard(page.context)
    sample = page.locator("#practice")
    expect(sample).to_have_attribute("data-lf-load-state", "ready")
    child = sample.locator("iframe").element_handle().content_frame()
    before = page.evaluate("scrollY")
    panel_control(child, "about").click()
    dialog = child.get_by_role("dialog", name="About this page", exact=True)
    copy = dialog.get_by_role("button", name="Copy report", exact=True)
    copy.click()
    expect(copy).to_have_attribute("data-lf-copy-status", "error")
    consume_browser_errors(
        page, "Permissions policy violation: The Clipboard API has been blocked"
    )
    dialog.locator("pre").click(click_count=3, position={"x": 5, "y": 5})
    assert "protocol" in child.evaluate("getSelection().toString()")
    page.keyboard.press("Escape")
    expect(dialog).to_have_count(0)
    expect(child.locator(".lf-fp-leaf")).to_be_focused()
    assert page.evaluate("scrollY") == before
