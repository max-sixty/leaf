"Live version, report, replay, and projection tests."

import re

import pytest
from interact_support import (
    append_carried_log_record,
)
from playwright.sync_api import expect
from render_cases_interaction import (
    COMMAND_HUB_EXAMPLE,
    COMMAND_HUB_PAGE,
    REF_PAGE,
    drifting_widget,
    live_url,
)
from render_harness import (
    EXAMPLE_PACKAGES,
    draft_control,
    expect_questions_answered,
    names,
    open_page,
    press_draft_control,
    round_trip,
    sending,
    stamp_page,
    told,
    undo,
    wait_for_revision,
    write,
)

from browser.threads import open_panel_thread
from leaf.log import event_log as events_model
from leaf.source import render_probes as render_probes_model
from leaf.source.render_probes import wait_until_ready
from leaf_dev.browser import text_field

pytestmark = pytest.mark.shifts_unsurveyed


def test_a_widget_current_location_out_of_place_is_a_page_the_gate_reports(
    browser, serve, tmp_path, monkeypatch
):
    """The premise `tests/journeys/test_render_projection.py`'s
    `test_the_render_check_reads_a_page_that_has_finished_arriving` rests on, stated
    where it can fail on its own.

    With nothing in the log to settle it, <lf-drift> keeps the offset its markup
    states for as long as the page is open, and its words sit over the paragraphs
    under it. That is a page the covered-words reading reports, so that test, which
    serves this same markup and expects nothing, is measuring the gate's patience
    rather than a page that was never broken."""
    url = serve(
        drifting_widget(tmp_path, monkeypatch), packages=(*EXAMPLE_PACKAGES, "./.leaf")
    )
    page = open_page(browser, url)
    covered = render_probes_model.evaluate_probe(page, "coveredWords")

    assert covered and all(names(f, "drift-note") for f in covered), covered


@pytest.mark.parametrize(
    "provided",
    ["ledger_id,amount\n7,42", "\nledger_id,amount\n7,42  \n"],
)
def test_command_hub_an_absorbed_input_stays_fulfilled(browser, serve, provided):
    """An input action discharges the request live; the honoring version removes its
    authored `required` condition and its question, so incorporating its state into source
    cannot turn the input back into a decision."""
    url = serve(COMMAND_HUB_EXAMPLE)
    d = serve.page_dir
    page = open_page(browser, live_url(url))
    draft = page.locator("#ledger-cargo")
    draft_control(page, "edit", "ledger-cargo").click()
    editor = draft.locator("leaf-text")
    if provided.startswith("\n"):
        # CodeMirror's bulk insertText reading drops an initial LF;
        # create that line through the editor's ordinary key route instead.
        write(editor, "")
        page.keyboard.press("Shift+Enter")
        page.keyboard.insert_text(provided[1:])
    else:
        write(editor, provided)
    expect(text_field(draft)).to_have_js_property("value", provided)
    press_draft_control(page, "save", "ledger-cargo")
    round_trip(page)
    expect_questions_answered(page, "1/5")
    expect(page.locator(".lf-fp-leaf")).to_have_attribute(
        "aria-label", re.compile(r"^Questions · [1-9]\d* waiting on me")
    )

    honoring = re.sub(
        r'<lf-draft id="ledger-cargo" required>.*?</lf-draft>',
        # The authoring contract adds only the opening LF consumed by HTML.
        f'<lf-draft id="ledger-cargo"><pre>\n{provided}</pre></lf-draft>',
        COMMAND_HUB_PAGE,
        flags=re.DOTALL,
    )
    # A draft without `required` is optional editing, not a question its group asks.
    honoring = re.sub(
        r'<section\s+id="decision-ledger-fixture-region"[^>]*>',
        '<div id="decision-ledger-fixture-region">',
        honoring,
    ).replace(
        "</lf-draft>\n              </section>",
        "</lf-draft>\n              </div>",
    )
    assert '<section id="decision-ledger-fixture-region"' not in honoring
    stamp_page(d, honoring, "input absorbed")
    wait_for_revision(page, 2)
    # The saved answer remains in the reviewable question inventory after the source
    # drops `required`; it is completed, not newly owed to the user.
    expect_questions_answered(page, "1/5")
    expect(page.locator(".lf-fp-leaf")).to_have_attribute(
        "aria-label", re.compile(r"^Questions · [1-9]\d* waiting on me")
    )
    expect(page.locator("#ledger-cargo")).not_to_have_attribute("required")
    expect(page.locator("#ledger-cargo")).not_to_have_attribute("data-lf-user-override")
    expect(page.locator("#ledger-fixture")).to_be_visible()
    draft_control(page, "edit", "ledger-cargo").click()
    expect(text_field(page.locator("#ledger-cargo"))).to_have_js_property(
        "value", provided
    )


def test_atlas_send_and_pause_is_one_thread_fold(browser, serve):
    """The stronger send has no companion pause action. Its unresolved thread is
    the hold, so a reply preserves it, resolution releases it, and undoing that
    resolution restores it with the same evidence and comment id."""
    url = serve(COMMAND_HUB_EXAMPLE)
    d = serve.page_dir
    page = open_page(browser, url)
    goal = page.locator("#goal-parser")
    seat = goal.locator(".atlas-task-threads")
    goal.locator(".atlas-task-comment").click()
    write(
        seat.locator(".lf-response-control"), "Finish the current hunk, then park here."
    )
    with sending(page, "the held send"):
        seat.get_by_role("button", name="Send & pause", exact=True).click()
    # Leaf says what the press did beyond a comment, in words that hold for any widget.
    expect(page.locator(".lf-live")).to_have_text("Held until resolved")
    page.locator("#atlas-record .lf-activity-news").click()
    paused = page.locator("#atlas-record .lf-activity-row").first
    # The goal is named by its leading <strong>, not the words under it.
    expect(paused).to_contain_text("Me paused")
    expect(paused.locator(".lf-activity-target")).to_have_text("Replace the XML parser")
    expect(paused).to_contain_text("Finish the current hunk, then park here.")
    root = next(
        event
        for event in events_model.read_events(d)
        if event.get("holds") == "goal-parser"
    )

    text_field(seat, name="Reply", exact=True).scroll_into_view_if_needed()
    append_carried_log_record(
        d,
        {
            "kind": "reply",
            "author": "agent",
            "agent": "Relay",
            "parent": root["id"],
            "revision": 1,
            "text": "The hunk is **complete**; see [the run](https://example.com/run) and park.",
        },
    )
    told(page)
    # The reply landed where the user was looking, so it waits for them to open it.
    seat.get_by_role("button", name="1 new", exact=True).click()
    inline_link = seat.locator('a[href="https://example.com/run"]')
    expect(inline_link).to_have_attribute("target", "_blank")
    expect(inline_link).to_have_attribute("data-lf-external", "")
    # The record stands in the hub's track, which stays in view beside the goal, so
    # the reply waits behind its news as the pause did.
    page.locator("#atlas-record .lf-activity-news").click()
    replied = page.locator("#atlas-record .lf-activity-row").first
    expect(replied.locator(".lf-activity-line")).to_contain_text("Relay replied")
    expect(replied.locator(".lf-activity-excerpt")).to_have_text(
        "The hunk is complete; see the run and park."
    )

    open_panel_thread(page, root["id"])
    with sending(page, "the resolution"):
        page.locator(".lf-fp-thread-controls :is(.lf-resolve, .lf-reopen)").click()
    page.locator("#atlas-record .lf-activity-news").click()
    released = page.locator("#atlas-record .lf-activity-row").first
    expect(released).to_contain_text(
        "Me resolved “Finish the current hunk, then park here.”"
    )

    undo(page)
    # Taking the resolution back leaves its row where it stood, marked withdrawn, once
    # the record shows the change it holds.
    page.locator("#atlas-record .lf-activity-news").click()
    expect(released).to_have_attribute("data-lf-withdrawn", "")
    expect(released).to_contain_text("withdrawn")
    assert [
        event["kind"]
        for event in events_model.read_events(d)
        if event["kind"] in {"comment", "resolve", "undo"}
    ] == ["comment", "resolve", "undo"]


def test_an_arrival_lands_where_the_url_aimed(browser, serve):
    """A URL naming an element is answered once the page is done becoming itself.

    The browser answers it at parse time, when no widget has upgraded and nothing is
    collapsed yet — so the tab holding the target is still open, the document is
    still its unupgraded height, and both facts stop being true a moment later. Leaf
    therefore re-aims a fresh fragment after upgrades, while a reload or a history
    traversal keeps the offset the browser restores.

    Arriving somewhere named is what a fragment is for, and an older semantic landmark
    from another revision must not paint over it. On reload the fragment is left over
    from a reference followed earlier, so the browser's own restored reading position is
    the answer."""
    url = serve(REF_PAGE)
    hidden = re.compile(".*")
    onscreen = """(id) => { const r = document.getElementById(id).getBoundingClientRect();
                            return r.height > 0 && r.top >= 0 && r.bottom <= innerHeight; }"""

    # A fresh tab: nothing saved, nothing to outrank. The target is behind a tab that
    # does not exist until the upgrade runs, which is after the browser has jumped.
    page = open_page(browser, f"{url}#p-bath")
    expect(page.locator("#tab-bath")).not_to_have_attribute("hidden", hidden)
    page.wait_for_function(onscreen, arg="p-bath")

    # Read to the end and leave: the position is written down on the way out and the
    # tab keeps it. Coming back at a named place is what the ranking is for — that
    # position is real and recent, and still not what this URL asked for.
    page.evaluate(
        "() => document.scrollingElement.scrollTo({top: 1e6, behavior: 'instant'})"
    )
    page.goto("about:blank")
    page.goto(f"{url}#p-bath")
    wait_until_ready(page)
    page.wait_for_function(onscreen, arg="p-bath")

    # The user moves on, so the fragment is stale by the reload that carries it. The
    # bath tab stays open across that reload and says nothing about this — a tab
    # remembers its own panel, the same way the position is remembered here.
    page.evaluate(
        "() => document.scrollingElement.scrollTo({top: 1e6, behavior: 'instant'})"
    )
    page.reload()
    wait_until_ready(page)
    page.wait_for_function(onscreen, arg="tail-end")
