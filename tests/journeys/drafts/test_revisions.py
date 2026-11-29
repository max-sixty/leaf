"""Tests scheduled by the measured cost of their boundary."""

import os

import pytest
from browser.drafts import (
    editing_reply_page,
    editing_revision_source,
    replace_editing_document,
)
from browser.drafts.test_revisions import editing_read
from browser.threads import open_panel_thread
from playwright.sync_api import expect
from render_harness import (
    holding,
    open_page,
    panel_field,
    restarting,
    round_trip,
    stamp_page,
    stored_draft,
    told,
    wait_for_revision,
    write,
    write_draft_elsewhere,
)

from leaf.log import event_log as events_model
from leaf.pages import hosting as hosting_model
from leaf.pages import vendoring as vendoring_model
from leaf.records import revisioning as revisioning_model
from leaf.serving import event_endpoint as endpoint_model
from leaf.source.registry.storage import layer_packages
from leaf_dev.browser import PANEL_THREAD

pytestmark = pytest.mark.shifts_unsurveyed


def test_a_re_vendor_waits_for_the_reply_being_written(browser, serve):
    """A re-vendor replaces the page's server under a tab whose user is writing a
    reply. The tab hears the newer layer as a revision and holds it while the words are
    unsent, then follows it once they are sent, rather than reloading mid-keystroke."""
    serve(editing_revision_source("before"))
    page_dir = serve.page_dir
    with hosting_model.TemporaryPageServer(page_dir) as before:
        page = open_page(browser, before.url)
        page.locator("#passage").click(click_count=3)
        page.keyboard.press("c")
        write(page.locator(".lf-composer leaf-text"), "An anchored root.")
        page.keyboard.press("Control+Enter")
        round_trip(page)
        root = next(
            event["id"]
            for event in events_model.read_events(page_dir)
            if event["kind"] == "comment"
        )
        page.keyboard.press("c")
        editor = page.locator(".lf-margin-preview .lf-thread-reply leaf-text")
        words = "Half a thought the reload must not take"
        write(editor, words)
        birth = page.evaluate("performance.timeOrigin")
        # A newer layer: the page selects one more package. Its record names each
        # package copy relative to the page, and init resolves a path from where it
        # runs.
        newer = page_dir.parent / "newer-layer"
        newer.mkdir()
        (newer / "overrides.css").write_text("/* a newer layer */\n")
        held = tuple(
            "./" + os.path.relpath(page_dir / value)
            if value.startswith("./")
            else value
            for value in layer_packages(page_dir) or ()
        )
        vendoring_model.cmd_init(page_dir, (*held, "./" + os.path.relpath(newer)))
        revised = revisioning_model.activate_source(page_dir)
        assert revised.error is None
        with restarting(page):
            before.close()
            # `serve` ends it with its own server, once the test body's pages
            # have painted their last frame.
            serve.servers.append(
                hosting_model.TemporaryPageServer(
                    page_dir, token=before.token, port=before.port
                ).start()
            )
            # The tab has read the state naming the newer revision.
            told(page)
    # A second of news from the replaced server, which is where a token the tab
    # refused would have sent it to reload.
    for _ in range(4):
        with page.expect_response("**/api/news*"):
            pass
    assert page.evaluate("performance.timeOrigin") == birth
    expect(editor).to_be_focused()
    expect(editor).to_have_js_property("value", words)
    page.keyboard.press("Control+Enter")
    assert revised.revision is not None
    wait_for_revision(page, revised.revision)
    assert page.evaluate("performance.timeOrigin") != birth
    # Bookkeeping may follow delivery; make that order deterministic.
    accepted, _ = endpoint_model.accept_event(
        page_dir,
        {"kind": "seen", "revision": revised.revision},
    )
    assert accepted == 200
    replies = [
        event
        for event in events_model.read_events(page_dir)
        if event["kind"] == "reply" and event["parent"] == root
    ]
    assert len(replies) == 1
    assert replies[0]["author"] == "user"
    assert replies[0]["text"] == words


@pytest.mark.parametrize("engine", ["browser", "firefox_browser"])
def test_executable_revision_keeps_a_reply_where_it_was_written(request, serve, engine):
    """A reply the user writes in the floating panel's view of a thread goes on there,
    with its words and selection, through a revision that reloads the page, rather
    than moving into a card beside the thread's passage."""
    page = editing_reply_page(request.getfixturevalue(engine), serve)
    root = next(
        event["id"]
        for event in events_model.read_events(serve.page_dir)
        if event["kind"] == "comment"
    )
    page.keyboard.press("Escape")
    open_panel_thread(page, root)
    reply = panel_field(page)
    reply.focus()
    expect(reply).to_have_attribute("name", "reply")
    write(reply, "Words written in the panel's view.")
    reply.evaluate("el=>el.setSelectionRange(6,13,'backward')")
    before = editing_read(reply)
    replace_editing_document(page, serve)
    expect(page.locator(f'{PANEL_THREAD}[data-lf-thread="{root}"]')).to_be_visible()
    expect(reply).to_be_focused()
    assert editing_read(reply) == before
    expect(page.locator(".lf-margin-preview")).to_be_hidden()


@pytest.mark.parametrize("engine", ["browser", "firefox_browser"])
def test_executable_revision_whose_reply_another_tab_cleared_returns_to_the_entry(
    request, serve, engine
):
    """A revision that reloads the page while the user writes a reply, whose words
    another tab clears before the reload arrives, still returns the user to the entry:
    the thread they were in opens again, though no words are left to put back."""
    page = editing_reply_page(request.getfixturevalue(engine), serve)
    root = next(
        event["id"]
        for event in events_model.read_events(serve.page_dir)
        if event["kind"] == "comment"
    )
    editor = page.locator(".lf-margin-preview .lf-thread-reply leaf-text")
    expect(editor).to_be_focused()
    write(editor, "Words another tab clears.")
    reply = page.evaluate(
        "async()=> (await window.__lfCheckApi()).captureDraftEditing().context"
    )
    written = stored_draft(page, reply)
    assert written and written["text"] == "Words another tab clears."
    # The reload's document waits until the words are cleared, so it is served the
    # drafts as they stand then (runtime/records/drafts.js, `lf-drafts`).
    held = []

    def hold_reload(route):
        if route.request.resource_type == "document" and "_leaf-revision" in (
            route.request.url
        ):
            held.append(route)
        else:
            route.fallback()

    page.route("**/*", hold_reload)
    try:
        stamp_page(
            serve.page_dir, editing_revision_source("after"), "Change the module"
        )
        told(page)
        # Open latest, as `open_latest` runs it, without waiting on the reload it
        # starts, which waits here on the held document.
        page.evaluate(
            "async () => { void (await window.__lfCheckApi()).versionPicker.latest(); }"
        )
        holding(page, held, 1, "the reload's document")
        write_draft_elsewhere(page, reply, "", over=written)
        page.unroute("**/*", hold_reload)
        for route in held:
            route.continue_()
        held.clear()
        wait_for_revision(page, 2)
        expect(
            page.locator(f'.lf-page-thread[data-lf-thread="{root}"]')
        ).to_be_visible()
    finally:
        for route in held:
            route.continue_()
