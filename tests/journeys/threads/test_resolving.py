"""Tests scheduled by the measured cost of their boundary."""

import pytest
from interact_support import append_carried_log_record
from playwright.sync_api import expect
from render_cases_interaction import (
    SEATED_OBLIGATION_LAYER,
    SEATED_OBLIGATION_PAGE,
    SEATED_OBLIGATION_WIDGETS,
)
from render_harness import expect_open_threads, open_page, round_trip, undo

pytestmark = pytest.mark.shifts_unsurveyed


@pytest.mark.parametrize("engine", ["browser", "firefox_browser"])
@pytest.mark.parametrize("existing_neighbors", [False, True])
def test_inline_resolution_moves_into_resolved_disclosure_immediately(
    engine, request, serve, existing_neighbors
):
    """Resolving an inline thread places it directly inside the closed Resolved
    disclosure and focuses its summary; opening the disclosure shows Reopen, and undo
    or a server refusal returns focus to the thread."""
    url = serve(
        SEATED_OBLIGATION_PAGE,
        layer_registry=SEATED_OBLIGATION_LAYER,
        layer_widgets=SEATED_OBLIGATION_WIDGETS,
    )

    def comment(text):
        return append_carried_log_record(
            serve.page_dir,
            {
                "kind": "comment",
                "author": "user",
                "revision": 1,
                "anchor": {"section": "jobs"},
                "text": text,
            },
        )["id"]

    if existing_neighbors:
        comment("Check the earlier job's timing.")
    root = comment("These jobs can share one visit.")
    if existing_neighbors:
        comment("Check the later job's timing.")
        settled = comment("The access arrangements are settled.")
        append_carried_log_record(
            serve.page_dir, {"kind": "resolve", "author": "user", "parent": settled}
        )
    page = open_page(request.getfixturevalue(engine), url)
    page.emulate_media(reduced_motion="no-preference")
    thread = page.locator(f'#jobs .lf-page-thread[data-lf-thread="{root}"]')
    summary = page.locator("#jobs .lf-resolved-summary")

    def resolve():
        if summary.count() and summary.evaluate("node => node.parentElement.open"):
            summary.press("Enter")
        thread.get_by_role("button", name="Resolve thread", exact=True).focus()
        page.keyboard.press("Enter")
        expect(thread).to_have_attribute("data-lf-resolved", "")
        expect(thread).to_be_hidden()
        expect(summary).to_be_focused()
        expect(summary).to_contain_text(
            "Resolved · 2 · " if existing_neighbors else "Resolved · These jobs"
        )
        expect(summary).to_contain_text("These jobs can share one visit")
        assert thread.evaluate(
            "node => node.parentElement.matches('details.lf-resolved-threads')"
        )

    resolve()
    round_trip(page)
    expect_open_threads(page, 2 if existing_neighbors else 0)
    summary.press("Enter")
    expect(thread.get_by_role("button", name="Reopen", exact=True)).to_be_visible()
    thread.get_by_role("button", name="Reopen", exact=True).click()
    round_trip(page)
    resolve()
    round_trip(page)
    undo(page)
    round_trip(page)
    expect(
        thread.get_by_role("button", name="Resolve thread", exact=True)
    ).to_be_visible()
    assert thread.evaluate("node => node.contains(document.activeElement)")

    held = []
    page.route("**/api/event", lambda route: held.append(route))
    with page.expect_request("**/api/event"):
        resolve()
    held.pop().fulfill(json={"ok": False, "final": True, "error": "Please retry."})
    # The refusal returns the user to the thread in its seat, not to another surface.
    page.wait_for_function(
        "node => node.contains(document.activeElement)", arg=thread.element_handle()
    )
    expect(
        thread.get_by_role("button", name="Resolve thread", exact=True)
    ).to_be_enabled()
    page.unroute("**/api/event")
