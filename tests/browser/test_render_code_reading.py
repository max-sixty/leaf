"""Reader code views retain source evidence while changing line presentation."""

import pytest
from in_page import copy_outcomes
from playwright.sync_api import expect
from render_cases_interaction import live_url
from render_harness import (
    allow_clipboard,
    consume_browser_errors,
    copied_text,
    leaf_page,
    open_page,
    over_plain_http,
    panel_menu,
    press_visible,
)

from leaf.source.render_probes import rendered


@pytest.mark.parametrize("gesture", ["click", "Enter"])
def test_code_copy_on_plain_http_machine_name(browser, serve, gesture):
    source = leaf_page(
        "Code copy over HTTP",
        "<h1>Code copy over HTTP</h1><pre><code>echo hello</code></pre>",
    )
    local_url = live_url(serve(source))
    context, remote_url = over_plain_http(browser, local_url)
    page = open_page(browser, remote_url, context=context)
    assert page.evaluate("!isSecureContext && navigator.clipboard === undefined")
    if gesture == "click":
        page.locator("pre").hover()
        page.get_by_role("button", name="Copy code", exact=True).click()
    else:
        page.locator("pre").focus()
        page.keyboard.press("Enter")
        expect(page.locator("pre")).to_be_focused()
    expect(page.locator(".lf-code-copy")).to_have_attribute(
        "data-lf-copy-status", "success"
    )

    page.goto(local_url)
    assert page.evaluate("navigator.clipboard.readText()") == "echo hello"


def test_sample_code_copy_keeps_its_clipboard_boundary(chromium_browser, serve):
    """Chromium denies the sample's Clipboard API write. Leaf's Copy control leaves
    the clipboard alone even though a sample script could still copy selected text
    (host/sample.ts)."""
    source = leaf_page(
        "Sample copy boundary",
        '<h1>Sample copy boundary</h1><lf-sample id="sample" label="Sample">'
        '<template id="sample-page" data-sample>'
        "<pre><code>private sample</code></pre></template></lf-sample>",
    )
    context = allow_clipboard(chromium_browser.new_context())
    page = open_page(chromium_browser, live_url(serve(source)), context=context)
    page.evaluate("navigator.clipboard.writeText('kept')")
    sample = page.frame_locator("#sample iframe")
    sample.locator("pre").hover()
    sample.get_by_role("button", name="Copy code", exact=True).click()
    assert page.evaluate("navigator.clipboard.readText()") == "kept"
    consume_browser_errors(page, "Permissions policy violation: The Clipboard API")


def open_keyboard_shortcuts(page):
    """Tap the Leaf icon, unfolding it first where it rests as the mark, then its
    menu's Keyboard shortcuts row: a finger's door to the command reference."""
    panel_menu(page, touch=True).locator('.lf-fp-item[data-lf-row="keyboard"]').tap()


def test_tab_from_a_message_s_pressed_copy_goes_back_to_its_code(browser, serve):
    """A press focuses a message's Copy. Tab or Shift+Tab from it goes back to the code
    block it copies, and the next Tab goes on from there, rather than from where Copy
    stands after the message's words."""
    from render_cases_interaction import PANEL_PAGE, panel_comment

    from browser.threads import append_agent_reply, open_panel_thread

    url = serve(PANEL_PAGE)
    root = panel_comment(serve.page_dir, "Which command?", {"element": "lede"})
    append_agent_reply(
        serve.page_dir, root, "Run this:\n\n```sh\necho hello\n```\n\nThen continue."
    )
    context = allow_clipboard(browser.new_context())
    page = open_page(browser, url, context=context)
    thread = open_panel_thread(page, root)
    block = thread.locator("pre")
    copy = thread.locator(".lf-code-copy")
    for key in ("Tab", "Shift+Tab"):
        block.hover()
        copy.click()
        expect(copy).to_be_focused()
        page.keyboard.press(key)
        expect(block).to_be_focused()


def test_a_finger_copies_a_listing_in_one_tap(webkit_browser, serve):
    """A listing's Copy stands in view before any tap, and only a tap on it copies: one on
    the last line above it, or on the words after the listing, copies nothing."""
    text = "x" * 200
    context = webkit_browser.new_context(
        viewport={"width": 390, "height": 844},
        has_touch=True,
        is_mobile=True,
        permissions=["clipboard-read"],
    )
    page = open_page(
        webkit_browser,
        serve(
            leaf_page(
                "Listings",
                f"""<h1 id="t">Listings</h1>
<lf-code id="code"><pre>{text}</pre></lf-code>
<p id="after-code">{"After the code. " * 6}</p>
<lf-text-document id="document" label="notes.txt"><pre>{text}</pre></lf-text-document>
<p id="after-document">{"After the document. " * 6}</p>""",
            )
        ),
        context=context,
    )
    for listing, line in (
        ("code", ".lf-code-line"),
        ("document", ".lf-text-document-run > *"),
    ):
        copy = page.locator(f"#{listing}").get_by_role("button", name="Copy code")
        expect(copy.locator("xpath=..")).to_have_css("opacity", "1")
        mark = copy.bounding_box()
        last = page.locator(f"#{listing} {line}").last.bounding_box()
        after = page.locator(f"#after-{listing}").bounding_box()
        copy_outcomes.hear(copy)
        for y in (last["y"] + last["height"] - 1, after["y"] + 1):
            page.touchscreen.tap(mark["x"] + mark["width"] / 2, y)
            rendered(page)
        press_visible(page, copy, touch=True)
        copy_outcomes.count.wait(page)
        assert copy_outcomes.count(page) == 1
        assert page.evaluate("navigator.clipboard.readText()") == text


@pytest.mark.parametrize("surface", ["panel", "margin"])
def test_thread_code_block_copies_just_its_source(browser, serve, surface):
    from render_cases_interaction import PANEL_PAGE, panel_comment

    from browser.threads import append_agent_reply, open_panel_thread

    url = serve(PANEL_PAGE)
    root = panel_comment(serve.page_dir, "Which command?", {"element": "lede"})
    append_agent_reply(
        serve.page_dir, root, "Run this:\n\n```sh\necho hello\n```\n\nThen continue."
    )
    context = allow_clipboard(browser.new_context(has_touch=True))
    page = open_page(browser, url, context=context)
    if surface == "panel":
        thread = open_panel_thread(page, root)
    else:
        page.locator(".lf-margin-marker").first.click()
        thread = page.locator(".lf-margin-preview .lf-page-thread")
    block = thread.locator("pre")
    expect(block).to_have_text("echo hello\n")
    block.hover()
    copy = thread.locator(".lf-code-copy")
    expect(copy).to_have_count(1)
    assert copy.evaluate("e => getComputedStyle(e).positionAnchor") == block.evaluate(
        "e => getComputedStyle(e).anchorName"
    )
    assert copy.evaluate(
        "e => {const r=e.getBoundingClientRect();return e.contains(document.elementFromPoint(r.x+r.width/2,r.y+r.height/2))}"
    )
    expect(copy).to_have_accessible_name("Copy code")
    assert copied_text(copy) == "echo hello\n"
    expect(thread).to_be_visible()
    # Touch reveals the same control, then copies only this source.
    page.evaluate("navigator.clipboard.writeText('reset')")
    block.tap()
    assert copied_text(copy, copy.tap) == "echo hello\n"
    # Tab reaches the source's stop; Enter keeps the thread open and copies it.
    block.click()
    page.keyboard.press("Shift+Tab")
    page.keyboard.press("Tab")
    expect(block).to_be_focused()
    page.evaluate("navigator.clipboard.writeText('reset')")
    assert copied_text(copy, lambda: page.keyboard.press("Enter")) == "echo hello\n"
    expect(thread).to_be_visible()
