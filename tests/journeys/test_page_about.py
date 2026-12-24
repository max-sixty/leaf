"""Tests scheduled by the measured cost of their boundary."""

from model_folds import leaf_page
from playwright.sync_api import expect
from render_cases_interaction import live_url
from render_harness import (
    allow_clipboard,
    consume_browser_errors,
    open_page,
    over_plain_http,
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
    facts = dialog.get_by_label("Page version", exact=True)
    dialog.get_by_role("button", name="Copy Page version", exact=True).click()
    expect(
        dialog.locator('.lf-about-row-head [data-lf-copy-status="error"]')
    ).to_have_accessible_name("Page version not copied · select the text to copy")
    consume_browser_errors(
        page, "Permissions policy violation: The Clipboard API has been blocked"
    )
    facts.get_by_text("Protocol", exact=True).click(click_count=3)
    assert "Protocol" in child.evaluate("getSelection().toString()")
    page.keyboard.press("Escape")
    expect(dialog).to_have_count(0)
    expect(child.locator(".lf-fp-leaf")).to_be_focused()
    assert page.evaluate("scrollY") == before


def test_about_copy_on_plain_http_machine_name(browser, serve):
    local_url = live_url(
        serve(leaf_page("About over HTTP", "<h1>Page details</h1>"), packages=())
    )
    context, remote_url = over_plain_http(browser, local_url)
    page = open_page(browser, remote_url, context=context)
    assert page.evaluate("!isSecureContext && navigator.clipboard === undefined")
    panel_control(page, "about").click()
    dialog = page.get_by_role("dialog", name="About this page", exact=True)
    dialog.get_by_role("button", name="Copy Leaf version", exact=True).click()
    page.keyboard.press("Escape")
    page.goto(local_url)
    assert page.evaluate("navigator.clipboard.readText()").startswith("Leaf version\n")
