"""A reader can inspect and copy a page without changing the page being inspected."""

import json

from model_folds import leaf_page
from playwright.sync_api import expect
from render_cases_interaction import live_url
from render_harness import (
    consume_browser_errors,
    holding,
    http_error_console,
    open_page,
    panel_control,
    panel_menu,
    panel_view,
    stamp_page,
    wait_for_revision,
)

# A sample's frame takes its child page's height (host/sample.js), and the leaf's menu
# opens inside that frame, so a child a few lines tall leaves the menu a sliver of a
# view with About this page out of reach. The child takes the room the menu needs.
MENU_ROOM = '<div style="height:24rem"></div>'


def test_page_diagnostics_reads_and_copies_the_opening_view(browser, serve, subtests):
    source = leaf_page(
        "Inspection",
        '<h1 id="heading">Inspect this page</h1>'
        '<details id="evidence"><summary>Evidence</summary><p>Kept closed</p></details>'
        '<p id="last">The page stays in place.</p>',
        head="<style>#last { color: var(--lf-muted); }</style>",
    )
    page = open_page(browser, serve(source, packages=()))
    page.context.grant_permissions(["clipboard-read", "clipboard-write"])
    requests = []
    page.on("request", lambda request: requests.append(request.url))
    before = page.locator("main").evaluate(
        "el => ({html:el.innerHTML,top:el.getBoundingClientRect().top,scroll:scrollY})"
    )
    assert (
        page.evaluate(
            "performance.getEntriesByType('resource').filter(entry => entry.name.includes('api/inspect')).length"
        )
        == 0
    )
    panel_control(page, "inspection").click()
    dialog = page.get_by_role("dialog", name="About this page", exact=True)
    expect(dialog).to_be_visible()
    expect(dialog).to_contain_text("Source captured for r1")
    expect(page.locator("#evidence")).not_to_have_attribute("open", "")
    expect(
        dialog.get_by_role("button", name="Close About this page", exact=True)
    ).to_be_focused()
    assert len([url for url in requests if "api/inspect" in url]) == 1

    dialog.get_by_role("button", name="Copy diagnostics", exact=True).click()
    page.wait_for_function(
        "navigator.clipboard.readText().then(text => text.startsWith('{'))"
    )
    report = json.loads(page.evaluate("navigator.clipboard.readText()"))
    assert report["basis"]["revision"] == 1
    assert report["css"]["page"]["declarations"] == 1
    assert report["current_view"]["revision"] == 1
    assert report["current_view"]["observed_at"]
    identity = report["current_view"]["identity"]
    assert identity["delivery"]["runtime"]
    assert identity["layer"]["fingerprint"]
    assert "t=" not in identity["url"]
    assert identity["browser"]["user_agent"] == page.evaluate("navigator.userAgent")
    assert report["current_view"]["checks"]["identity"] == identity
    assert report["current_view"]["checks"] is not None, report["current_view"].get(
        "unavailable"
    )
    assert (
        report["current_view"]["checks"]["reading"]["checks"]["horizontal_overflow_px"]
        == 0
    )
    assert not report["source_pending"]

    page.keyboard.press("Escape")
    expect(dialog).not_to_be_visible()
    expect(page.locator(".lf-fp-leaf")).to_be_focused()
    assert (
        page.locator("main").evaluate(
            "el => ({html:el.innerHTML,top:el.getBoundingClientRect().top,scroll:scrollY})"
        )
        == before
    )
    panel_control(page, "inspection").click()
    expect(dialog).to_contain_text("Source captured for r1")
    expect(
        dialog.get_by_role("button", name="Copy diagnostics", exact=True)
    ).to_be_visible()
    assert len([url for url in requests if "api/inspect" in url]) == 2
    # The same dialog combines the page's identity, which copies as text of its own.
    with subtests.test("Leaf version"):
        version = dialog.get_by_label("Leaf version", exact=True)
        expect(version).to_contain_text("Revision")
        dirty = version.locator("dt", has_text="Dirty").locator("+ dd")
        if dirty.count():
            assert dirty.text_content() in ("Yes", "No")
        fp = version.locator("dt", has_text="Fingerprint").locator(
            "+ dd .lf-inspection-fact-value"
        )
        expect(fp).to_have_text(identity["layer"]["fingerprint"])
        fp.hover()
        version.get_by_role("button", name="Copy Fingerprint", exact=True).click()
        page.wait_for_function(
            "expected => navigator.clipboard.readText().then(text => text === expected)",
            arg=identity["layer"]["fingerprint"],
        )
        dialog.get_by_role("button", name="Copy Leaf version", exact=True).click()
        page.wait_for_function(
            "navigator.clipboard.readText().then(text => text.startsWith('Leaf layer'))"
        )
        copied = page.evaluate("navigator.clipboard.readText()")
        assert "revision: 1" in copied
    with subtests.test("rendering environment"):
        pre = dialog.locator('[aria-label="rendering environment"]')
        expect(pre.locator("code.language-json")).not_to_have_attribute(
            "data-lf-syntax", "json"
        )
        dialog.get_by_text("Rendering environment", exact=True).click()
        expect(pre.locator("code.language-json")).to_have_attribute(
            "data-lf-syntax", "json"
        )
        copy_env = dialog.get_by_role(
            "button", name="Copy rendering environment", exact=True
        )
        pre_box = pre.bounding_box()
        copy_box = copy_env.bounding_box()
        assert pre_box and copy_box
        assert copy_box["x"] >= pre_box["x"]
        assert copy_box["y"] >= pre_box["y"]
        assert copy_box["x"] + copy_box["width"] <= pre_box["x"] + pre_box["width"]
        copy_env.click()
        page.wait_for_function(
            "navigator.clipboard.readText().then(text => text.startsWith('{'))"
        )
        copied_env = json.loads(page.evaluate("navigator.clipboard.readText()"))
        assert copied_env["delivery"]["runtime"]
    page.keyboard.press("Escape")
    expect(dialog).not_to_be_visible()


def test_page_diagnostics_retry_keeps_a_way_out_while_pending(browser, serve):
    page = open_page(
        browser, serve(leaf_page("Inspection", "<h1>Inspect</h1>"), packages=())
    )
    held = []

    def inspect(route):
        held.append(route)
        if len(held) == 1:
            route.fulfill(
                status=503,
                content_type="application/json",
                body='{"error":"Inspection paused"}',
            )

    page.route("**/api/inspect?*", inspect)
    panel_control(page, "inspection").click()
    dialog = page.get_by_role("dialog", name="About this page", exact=True)
    expect(dialog).to_contain_text("Inspection paused")
    consume_browser_errors(page, http_error_console(503))
    dialog.get_by_role("button", name="Retry source inspection").click()
    holding(page, held, 2, "the inspection retry")
    expect(
        dialog.get_by_role("button", name="Close About this page", exact=True)
    ).to_be_focused()
    expect(dialog).to_contain_text("Reading source…")
    page.keyboard.press("Escape")
    expect(dialog).not_to_be_visible()
    expect(page.locator(".lf-fp-leaf")).to_be_focused()
    held[-1].abort("aborted")


def test_diagnostics_does_not_navigate_a_new_revision(browser, serve):
    source = leaf_page(
        "Revision",
        "<h1>Before</h1>"
        '<div id="arrangement" style="display:grid;grid-template-columns:1fr 1fr">'
        "<p>First</p><p>Second</p></div>",
    )
    page = open_page(browser, live_url(serve(source, packages=())))
    panel_control(page, "inspection").click()
    dialog = page.get_by_role("dialog", name="About this page", exact=True)
    show = (
        dialog.get_by_role("listitem")
        .filter(has_text="<div id=arrangement>:")
        .get_by_role("button", name="Show on page", exact=True)
    )
    expect(show).to_have_count(1)
    stamp_page(serve.page_dir, source.replace("Before", "After"), "Revised heading")
    wait_for_revision(page, 2)
    page.evaluate(
        """() => {
          window.__lfFocusEvents = [];
          document.querySelector(".lf-inspection-dialog")?.addEventListener(
            "click",
            () => {
              const push = (e) => window.__lfFocusEvents.push(e.type);
              document.addEventListener("focusin", push);
              document.addEventListener("focusout", push);
            },
            { capture: true, once: true },
          );
        }"""
    )
    show.click()
    expect(dialog).to_be_visible()
    expect(dialog).to_contain_text("This location changed")
    expect(show).to_be_focused()
    assert page.evaluate("window.__lfFocusEvents") == []
    page.keyboard.press("Escape")


def test_page_diagnostics_focuses_close_and_handles_scripted_close(browser, serve):
    """About focuses Close on open and cleans up on scripted `dialog.close()`."""
    url = serve(leaf_page("About modal", "<p>Body words.</p>"), packages=())
    attempts = 0

    def inspect(route):
        nonlocal attempts
        attempts += 1
        if attempts == 1:
            route.fulfill(status=503, body="temporary failure")
        else:
            route.continue_()

    page = open_page(browser, url)
    page.route("**/api/inspect?*", inspect)

    panel_control(page, "inspection").click()
    dialog = page.get_by_role("dialog", name="About this page", exact=True)
    close_button = dialog.get_by_role(
        "button", name="Close About this page", exact=True
    )
    expect(dialog).to_be_visible()
    expect(dialog.get_by_role("button", name="Retry source inspection")).to_be_visible()
    consume_browser_errors(page, http_error_console(503))
    expect(close_button).to_be_focused()

    close_button.click()
    expect(dialog).to_have_count(0)

    panel_control(page, "inspection").click()
    expect(dialog).to_be_visible()
    expect(dialog.get_by_text("Source captured for", exact=False)).to_be_visible()
    page.evaluate("() => document.querySelector('.lf-inspection-dialog')?.close()")
    expect(dialog).to_have_count(0)


def test_page_diagnostics_chunk_load_failure_surfaces_error_and_retries(browser, serve):
    """A failed lazy import of `page-inspection.js` hits `AboutView`'s `fallback`,
    raises the recoverable menu error, and lets reopening About succeed once healthy."""
    url = serve(leaf_page("About chunk fallback", "<p>Body words.</p>"), packages=())
    chunk_requests = 0

    def fail_first_chunk(route):
        nonlocal chunk_requests
        chunk_requests += 1
        if chunk_requests == 1:
            route.abort("failed")
        else:
            route.continue_()

    page = open_page(browser, url)
    page.route("**/runtime/panel/page-inspection.js", fail_first_chunk)

    panel_control(page, "inspection").click()
    consume_browser_errors(page, "net::ERR_FAILED")
    expect(page.locator(".lf-inspection-dialog")).to_have_count(0)
    errors_row = panel_menu(page).locator('[data-lf-row="errors"]')
    expect(errors_row.locator(".lf-fp-error-dot")).to_be_visible()
    errors_row.click()
    expect(
        page.locator(panel_view("errors")).locator(".lf-fp-error").first
    ).to_contain_text("About this page could not open")
    page.keyboard.press("Escape")
    panel_control(page, "inspection").click()
    dialog = page.get_by_role("dialog", name="About this page", exact=True)
    expect(dialog).to_be_visible()
    dialog.get_by_role("button", name="Close About this page", exact=True).click()
    expect(dialog).to_have_count(0)
