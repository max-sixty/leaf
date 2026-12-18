"""Public work projections keep task identity apart from page-owned dashboards."""

import json
import re
from datetime import datetime, timedelta

import pytest
from browser.threads import open_panel_thread
from click.testing import CliRunner
from model_folds import leaf_page
from playwright.sync_api import expect
from render_cases_interaction import COMMAND_HUB_EXAMPLE, live_url
from render_harness import (
    open_page,
    page_registry,
    refuse,
    sending,
    stamp_page,
    told,
    wait_for_revision,
    write,
)

from leaf.commands import cli as cli_model
from leaf.log.event_log import read_events
from leaf.records import page_data as page_data_model
from leaf.source.passages import page_passages
from leaf.source.render_probes import wait_until_ready
from leaf.source.structure import SourceDocument
from leaf_dev.browser import ticked

pytestmark = pytest.mark.shifts_unsurveyed


@pytest.mark.watch_shifts
def test_atlas_report_waits_behind_a_stationary_refresh_control(
    browser, serve, monkeypatch
):
    # The two sources have distinct timestamps on one clock the journey controls.
    start = datetime.fromisoformat("2026-08-25T12:00:00-07:00")
    refreshed_at = (start - timedelta(seconds=5)).isoformat()
    reported_at = start.isoformat()
    monkeypatch.setattr("leaf.log.event_log.now_iso", lambda: reported_at)
    monkeypatch.setattr(
        "leaf.serving.served_state.context.now_iso", lambda: reported_at
    )
    context = browser.new_context(viewport={"width": 1200, "height": 900})
    context.clock.set_fixed_time(start)
    page = open_page(browser, live_url(serve(COMMAND_HUB_EXAMPLE)), context=context)
    # The status is part of the summary's hit area, including at phone widths.
    # A native form output here consumes activation instead of opening details.
    page.locator("#w-1 .atlas-worker-state").click()
    expect(
        page.locator("#w-1 details:has(> summary .atlas-worker-state)")
    ).to_have_attribute("open", "")
    expect(page.locator("#ground-corpus .atlas-task-state")).to_have_text("done")
    latest = page.get_by_role("button", name="Show latest", exact=True)
    tree = page.locator("#tree-w-1")
    tree.locator("summary").click()
    observed = tree.locator("lf-age")
    expect(observed).to_have_attribute("datetime", "2026-08-21T11:42:00-07:00")
    expect(observed).to_have_text(re.compile(r"\d+d ago"))
    # The first update after arrival holds the worktree while its evidence is read.
    # Revealing it replaces the shared clock subscription even when the old age
    # would otherwise stay unchanged for another day.
    observed.scroll_into_view_if_needed()
    worktrees = json.loads(COMMAND_HUB_EXAMPLE.with_suffix(".data.json").read_text())[
        "atlas-worktrees"
    ]
    worktrees["tree-w-1"]["observedAt"] = refreshed_at
    page_data_model.cmd_data_set(serve.page_dir, "atlas-worktrees", worktrees)
    told(page)
    expect(observed).to_have_text(re.compile(r"\d+d ago"))
    expect(latest).to_be_enabled()
    latest.click()
    expect(observed).to_have_text("just now")
    expect(observed).to_have_attribute("datetime", refreshed_at)

    observed.scroll_into_view_if_needed()
    worktrees["tree-w-2"]["head"] = "neighbor-revised"
    page_data_model.cmd_data_set(serve.page_dir, "atlas-worktrees", worktrees)
    told(page)
    expect(tree.locator("[data-atlas-pending]")).to_have_count(0)

    # The worker has reported no note yet, so its remit stands first in its body.
    report = page.locator("#w-1 .atlas-worker-report")
    remit = page.locator("#w-1").get_by_text("Parser area owner")
    expect(report).to_have_count(0)
    remit.scroll_into_view_if_needed()
    box = remit.bounding_box()
    result = CliRunner().invoke(
        cli_model.cli,
        [
            "page",
            "report",
            str(serve.page_dir),
            "w-1",
            "state",
            "value=working",
            "text=" + "Expanded report. " * 50,
        ],
    )
    assert result.exit_code == 0, result.output
    told(page)
    expect(page.locator("#w-1")).to_have_attribute("state", "working")
    expect(report).to_have_count(0)
    after = remit.bounding_box()
    assert abs(after["y"] - box["y"]) < 1
    expect(latest).to_be_enabled()
    latest.click()
    expect(report).to_contain_text("Expanded report.")
    expect(latest).to_be_disabled()

    # Finish the input rendering before advancing only the clock. The newly revealed
    # age advances while the native details stays open.
    page.evaluate("() => window.lfShiftsJudged()")
    page.route("**/api/state*", refuse)
    page.clock.set_fixed_time(start + timedelta(minutes=5))
    ticked(page)
    ticked(page)
    expect(observed).to_have_text("5m ago")
    expect(tree.locator("details")).to_have_attribute("open", "")
    expect(observed).to_have_attribute("datetime", refreshed_at)


@pytest.mark.parametrize("owner", ["atlas", "private"])
def test_work_status_is_a_generated_browser_passage(browser, serve, owner):
    """Mutable generated status has exact browser anchors without authored context."""
    if owner == "atlas":
        plan, task = "lf-atlas-plan", "lf-atlas-task"
        package = COMMAND_HUB_EXAMPLE.parent / "command-hub.page"
        packages = (package, "diff")
    else:
        plan, task, packages = "lf-test-plan", "lf-test-task", None
    source = leaf_page(
        "Status words",
        f'<{plan} id="plan"><{task} id="goal" status="blocked">'
        f"<strong>Current goal</strong> Waiting on brackets.</{task}></{plan}>",
    )
    page = open_page(browser, live_url(serve(source, packages=packages)))

    def check_generated_status(markup, status, *, reported=False):
        registry = page_registry(page)
        file_reading = page_passages(SourceDocument(markup), registry)
        lo, hi = file_reading.spans["goal"]
        file_words = file_reading.text[lo:hi]
        assert status not in file_words, file_words
        line = page.locator("#goal :is(.work-state, .atlas-task-state)")
        expect(line).to_have_count(1)
        expect(line).to_have_text(status)
        assert page.locator("#goal").aria_snapshot().count(status) == 1
        # The quiet word stands before the author's children, in the outlet a view
        # holds them in where it has one (records/native-content.js, `quietWord`).
        if reported:
            assert status not in page.locator("#goal .lf-quiet").inner_text()
        else:
            expect(page.locator("#goal .lf-quiet")).to_have_count(0)
        captured = line.evaluate("""async el => {
          const {readAtom, says} = await window.__lfWidgetApi();
          const {anchorForRange, resolveAnchor} = await window.__lfCheckApi();
          const range = document.createRange(); range.selectNodeContents(el);
          const anchor = anchorForRange(range);
          const resolved = resolveAnchor(anchor);
          return {words: says(readAtom, el), anchor, kind: resolved?.kind, exact: resolved?.exact};
        }""")
        assert captured == {
            "words": status,
            "anchor": {"element": "goal", "quote": status, "prefix": "", "suffix": ""},
            "kind": "passage",
            "exact": True,
        }

    def comment_on_status(status):
        page.locator("#goal :is(.work-state, .atlas-task-state)").evaluate("""el => {
          const range = document.createRange(); range.selectNodeContents(el);
          const selection = getSelection(); selection.removeAllRanges();
          selection.addRange(range);
          document.dispatchEvent(new MouseEvent('mouseup', {bubbles: true}));
        }""")
        page.keyboard.press("c")
        write(
            page.locator(".lf-anchored-comment-box-draft leaf-text"),
            f"Discuss {status} status",
        )
        with sending(page, f"the comment on generated {status} status"):
            page.keyboard.press("ControlOrMeta+Enter")
        [comment] = [
            event
            for event in read_events(serve.page_dir)
            if event["kind"] == "comment"
            and event["text"] == f"Discuss {status} status"
        ]
        assert comment["anchor"] == {
            "element": "goal",
            "quote": status,
            "prefix": "",
            "suffix": "",
        }
        page.keyboard.press("Escape")
        return comment

    def check_thread_quotes(comments):
        # Resolve the admitted historical coordinates, not a newly recaptured range.
        resolved = page.evaluate(
            """async anchors => {
          const {resolveAnchor} = await window.__lfCheckApi();
          return anchors.map(anchor => {
            const found = resolveAnchor(anchor);
            return {quote: anchor.quote, exact: found?.exact ?? false};
          });
        }""",
            [comment["anchor"] for comment in comments],
        )
        assert resolved == [
            {
                "quote": comment["anchor"]["quote"],
                "exact": comment["anchor"]["quote"] == "active",
            }
            for comment in comments
        ]

    check_generated_status(source, "blocked")
    blocked = comment_on_status("blocked")
    reported = CliRunner().invoke(
        cli_model.cli,
        ["page", "report", str(serve.page_dir), "goal", "status", "value=active"],
    )
    assert reported.exit_code == 0, reported.output
    told(page)
    check_generated_status(source, "active", reported=True)
    active = comment_on_status("active")
    check_thread_quotes([blocked, active])
    revised = source.replace('status="blocked"', 'status="active"')
    revision = stamp_page(serve.page_dir, revised, "The goal is active")
    wait_for_revision(page, revision["revision"])
    check_generated_status(revised, "active")
    check_thread_quotes([blocked, active])
    page.reload()
    wait_until_ready(page)
    check_generated_status(revised, "active")
    check_thread_quotes([blocked, active])
    # Each thread's view quotes what it was about, the one whose words the revision
    # took away standing on the task, its words marked as changed.
    for comment, said, status in (
        (blocked, "blocked", "Changed"),
        (active, "active", None),
    ):
        head = open_panel_thread(page, comment["id"]).locator(".lf-thread-quote-head")
        expect(head.locator(".lf-thread-quote")).to_have_text(said)
        assert head.get_attribute("data-lf-detached") is None
        if status:
            expect(head.locator(".lf-anchor-status")).to_have_text(status)
        else:
            expect(head.locator(".lf-anchor-status")).to_have_count(0)
    assert [
        event for event in read_events(serve.page_dir) if event["kind"] == "comment"
    ] == [blocked, active]
    assert not [
        event for event in read_events(serve.page_dir) if event["kind"] == "reanchor"
    ]
