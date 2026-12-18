"""Worker reports, rosters, worktree evidence, version comparisons and the command hub's
goals and tasks, as the live page shows them."""

import re
from itertools import pairwise

import pytest
from click.testing import CliRunner
from interact_support import (
    append_command,
)
from playwright.sync_api import expect
from render_cases_interaction import (
    COMMAND_HUB_EXAMPLE,
    COMMAND_HUB_PAGE,
    REPORT_PAGE,
    ROSTER_PAGE,
    live_url,
)
from render_cases_navigation import source_revision
from render_harness import (
    compare_with,
    comparison_view,
    draft_control,
    holding,
    leaf_page,
    open_page,
    panel_field,
    panel_menu,
    press_draft_control,
    sending,
    stamp_page,
    told,
    wait_for_revision,
    write,
)

from leaf.commands import cli as cli_model
from leaf.log import event_log as events_model
from leaf.records import page_data as page_data_model
from leaf_dev.browser import devtools

pytestmark = pytest.mark.shifts_unsurveyed


def test_a_workers_report_paints_live_and_ends_at_the_version_that_answers_it(
    browser, serve
):
    """The agent channel, end to end in the browser: a `leaf page report`
    reaches the open page on the next poll and paints as provisional news — the status
    attribute moves, and Page Map identifies a Reported state rather than the user's change. Task status remains work
    state and never creates a user request. Then the version that answers the report
    by id takes the page back: replay skips a report the note named, so the overruling
    version's own state is what renders, with no provisional mark left on it. Last, the
    diff against the base version reads the base's state as the user saw it — report
    included — so the overrule marks as a change even though the two files spell the
    same status."""
    url = serve(REPORT_PAGE)
    d = serve.page_dir
    page = open_page(browser, live_url(url))
    # Nothing waits on the user.
    expect(page.locator(".lf-fp-leaf")).to_have_attribute(
        "aria-label", re.compile(r"^Menu · ")
    )

    sent = CliRunner().invoke(
        cli_model.cli,
        ["page", "report", str(d), "t-parser", "status", "value=review"],
    )
    assert sent.exit_code == 0, sent.output
    told(page)
    task = page.locator("#t-parser")
    expect(task).to_have_attribute("status", "review")
    expect(task).to_have_attribute("data-lf-reported", "1")
    expect(task).not_to_have_attribute("data-lf-user-override", "1")
    page.keyboard.press("g")
    page.keyboard.press("Shift+p")
    report_reading = page.get_by_role(
        "button", name=re.compile(r"^Show Reported state · ")
    )
    expect(report_reading).to_be_visible()
    page.keyboard.press("Escape")
    assert task.evaluate("el => getComputedStyle(el).outlineStyle") == "none"
    # The visible status line follows the reported attribute, so a user listening
    # hears the current state too.
    assert "review" in task.aria_snapshot()
    expect(page.locator(".lf-fp-leaf")).to_have_attribute(
        "aria-label", re.compile(r"^Menu · ")
    )

    # A second report supersedes the first: absolute values fold.
    sent = CliRunner().invoke(
        cli_model.cli,
        ["page", "report", str(d), "t-parser", "status", "value=done"],
    )
    assert sent.exit_code == 0, sent.output
    told(page)
    expect(task).to_have_attribute("status", "done")
    said = task.aria_snapshot()
    assert "done" in said and "review" not in said, said
    expect(page.locator(".lf-fp-leaf")).to_have_attribute(
        "aria-label", re.compile(r"^Menu · ")
    )

    # The overruling version: its markup keeps `active` and publishes typed report
    # settlements resolved from `overruled`, so replay stops them
    # and the document speaks again.
    v2 = REPORT_PAGE.replace(
        '<lf-test-task id="t-parser" status="active">',
        '<lf-test-task id="t-parser" status="active" overruled>',
    )
    stamp_page(d, v2, "not done yet")
    assert len(events_model.read_events(d)[-1]["settles"]) == 2
    wait_for_revision(page, 2)
    task = page.locator("#t-parser")
    expect(task).to_have_attribute("status", "active")
    expect(task).not_to_have_attribute("data-lf-reported", "1")

    # The diff's state half, mirror-image: v1's markup also said `active`, but
    # the user last saw v1 wearing the report's `done`, so the overrule is a
    # change since the base — the report-layered base state is what says so.
    compare_with(page)
    page.wait_for_function(
        "() => document.querySelectorAll('[data-lf-ins-block]').length > 0"
    )
    assert page.evaluate(
        "() => [...document.querySelectorAll('[data-lf-ins-block]')].map(e => e.id)"
    ) == ["t-parser"]


def test_a_comparison_retries_when_the_live_projection_advances(browser, serve):
    """The mapped revision and its state must describe the DOM in one reading.

    Hold the first projected base after the server has answered it, advance the open
    page with a report, and then deliver that stale base. The comparison asks again at
    the new sequence before painting; otherwise it marks the task as changed even though
    the same report stands on both the base and current documents.
    """
    url = serve(REPORT_PAGE)
    d = serve.page_dir
    stamp_page(
        d,
        REPORT_PAGE.replace("</main>", '<p id="new-copy">A new prose line.</p></main>'),
        "added prose",
    )
    page = open_page(browser, url.replace("v1.html", "v2.html"))
    held = []
    requests = []

    def hold_first_view(route):
        requests.append(route.request.url)
        if not held:
            held.append([route, None, False])
        else:
            route.continue_()

    page.route(comparison_view, hold_first_view)
    try:
        with page.expect_request(lambda request: comparison_view(request.url)):
            compare_with(page, 1)
        holding(page, held, 1, "the first comparison view")
        assert held, "the first comparison view was not held"
        held[0][1] = held[0][0].fetch()

        append_command(
            d,
            {
                "kind": "report",
                "author": "agent",
                "revision": 1,
                "widget": "t-parser",
                "verb": "status",
                "detail": {"value": "done"},
            },
        )
        told(page)
        expect(page.locator("#t-parser")).to_have_attribute("status", "done")

        with page.expect_request(lambda request: comparison_view(request.url)):
            held[0][0].fulfill(response=held[0][1])
            held[0][2] = True
        holding(page, requests, 2, "the retried comparison view")
        assert len(requests) >= 2, "the stale comparison view was not retried"
        expect(page.locator("#new-copy")).to_have_attribute("data-lf-ins-block", "")
        expect(page.locator("#t-parser")).not_to_have_attribute("data-lf-ins-block")
        versions = panel_menu(page, "versions")
        expect(versions.locator(".lf-fp-version[data-lf-current]")).to_contain_text(
            "v2"
        )
        expect(
            versions.get_by_role(
                "button", name=re.compile(r"\bHide changes since v1\b")
            )
        ).to_have_attribute("aria-pressed", "true")
        page.keyboard.press("Escape")
    finally:
        if held and not held[0][2]:
            held[0][0].fulfill(response=held[0][1])
        page.unroute(comparison_view)


def test_a_comparison_reaches_a_version_stamped_before_a_re_vendor(browser, serve):
    """A revision keeps the layer it captured, and comparing to it is not a re-vendor.

    `/api/view` and an immutable document are stamped with the captured generation of
    the revision they name, so after a re-vendor the base of a comparison legitimately
    answers for a layer the live page is no longer on. Running that answer through the
    delivery gate reads it as the page being re-vendored underneath the user, which it
    is not: the page refuses its own comparison, and the user is told the server is
    updating.
    """
    url = serve(REPORT_PAGE)
    d = serve.page_dir
    # The whole premise is that this second init really re-vendors. Were it ever refused,
    # the base of the comparison would not be foreign and the case would pass against the
    # runtime it exists to pin.
    revendored = CliRunner().invoke(
        cli_model.cli, ["page", "init", str(d)], catch_exceptions=False
    )
    assert revendored.exit_code == 0, revendored.output
    stamp_page(
        d,
        REPORT_PAGE.replace("</main>", '<p id="new-copy">A new prose line.</p></main>'),
        "added prose",
    )
    page = open_page(browser, url.replace("v1.html", "v2.html"))

    compare_with(page, 1)

    expect(page.locator("#new-copy")).to_have_attribute("data-lf-ins-block", "")
    expect(panel_field(page)).not_to_have_attribute(
        "placeholder", re.compile("Waiting for the server to finish updating")
    )


def test_a_workers_note_reaches_its_row_and_ends_at_the_version_that_absorbs_it(
    browser, serve
):
    """A worker reads the report in force on its agent-written verb from its own
    `state`: the state it reports and the report's note draw on its row as the report
    lands, marked reported, and the version that writes the reported state into its
    markup absorbs the report, leaving the row as that version wrote it."""
    page = open_page(browser, live_url(serve(ROSTER_PAGE)))
    d = serve.page_dir
    wren = page.locator("#ag-wren")
    expect(wren.locator(".lf-state")).to_have_text("working")
    expect(wren.locator(".lf-doing")).to_have_count(0)

    sent = CliRunner().invoke(
        cli_model.cli,
        [
            "page",
            "report",
            str(d),
            "ag-wren",
            "state",
            "value=waiting",
            "text=rebasing onto main",
        ],
    )
    assert sent.exit_code == 0, sent.output
    told(page)
    expect(wren).to_have_attribute("state", "waiting")
    expect(wren.locator(".lf-doing")).to_have_text("rebasing onto main")
    expect(wren).to_have_attribute("data-lf-reported", "1")

    absorbing = ROSTER_PAGE.replace(
        '<lf-test-worker id="ag-wren" state="working">',
        '<lf-test-worker id="ag-wren" state="waiting">',
    )
    assert absorbing != ROSTER_PAGE
    stamp_page(d, absorbing, "absorbing")
    wait_for_revision(page, 2)
    wren = page.locator("#ag-wren")
    expect(wren).not_to_have_attribute("data-lf-reported", "1")
    expect(wren).to_have_attribute("state", "waiting")
    expect(wren.locator(".lf-doing")).to_have_count(0)


def report_state(page_dir, worker, value, text):
    """Log `worker`'s report of `value`, noted `text`."""
    sent = CliRunner().invoke(
        cli_model.cli,
        [
            "page",
            "report",
            str(page_dir),
            worker,
            "state",
            f"value={value}",
            f"text={text}",
        ],
    )
    assert sent.exit_code == 0, sent.output


def test_coverage_waits_for_the_reported_widgets_own_preparation(browser, serve):
    """The page counts a report as applied once the widget it moves has drawn it,
    preparation included: work under way inside that widget holds the count, and
    work inside another widget does not."""
    page = open_page(browser, serve(ROSTER_PAGE))
    d = serve.page_dir
    body = page.locator("body")
    report_state(d, "ag-wren", "working", "first report")
    told(page)
    expect(page.locator("#ag-wren .lf-doing")).to_have_text("first report")
    expect(body).to_have_attribute("data-lf-applied", "1")
    page.evaluate(
        """async () => {
          const {readApplicationPresentation} = await window.__lfCheckApi();
          const {PendingTaskEvent} = await window.__lfLibImport('pending-task.js');
          // Said from inside a worker, the work is that worker's preparation.
          const prepare = (worker) => {
            const work = Promise.withResolvers();
            worker.querySelector('strong').dispatchEvent(new PendingTaskEvent(work.promise));
            return work.resolve;
          };
          window.__resumeWren = prepare(document.getElementById('ag-wren'));
          window.__resumeFinch = prepare(document.getElementById('ag-finch'));
          window.__preparing = (id) => readApplicationPresentation().pending
            .some((region) => region.startsWith(`widget:${id}:render`));
        }""",
    )
    report_state(d, "ag-wren", "idle", "held report")
    expect(page.locator("#ag-wren")).to_have_attribute("state", "idle")
    assert page.evaluate("window.__preparing('ag-wren')")
    expect(body).to_have_attribute("data-lf-applied", "1")
    page.evaluate("window.__resumeWren()")
    expect(body).to_have_attribute("data-lf-applied", "2")
    assert page.evaluate("window.__preparing('ag-finch')"), (
        "an unrelated widget's preparation must not hold the report's coverage"
    )
    page.evaluate("window.__resumeFinch()")


def test_worktree_identity_does_not_follow_the_missing_evidence_placeholder(
    browser, serve
):
    source = leaf_page(
        "worktree identity",
        '<lf-test-roster id="team"><lf-test-worker id="worker" state="working">'
        '<strong>Worker</strong><lf-test-tree id="proof" source="atlas-worktrees">'
        "</lf-test-tree></lf-test-worker></lf-test-roster>",
    )
    url = serve(source)
    record = {
        "branch": "proof",
        "base": "main",
        "head": "abc123",
        "ahead": 1,
        "behind": 0,
        "additions": 3,
        "deletions": 1,
        "commits": 1,
        "tests": "passing",
        "observedAt": "2026-09-25T10:00:00-07:00",
    }
    page_data_model.cmd_data_set(serve.page_dir, "atlas-worktrees", {"proof": record})
    page = open_page(browser, url)
    datum = page.locator('#proof [data-lf-datum="proof"]')
    seen = source_revision(serve.page_dir, "atlas-worktrees")
    anchor = {
        "element": "proof",
        "datum": "proof",
        "source": "atlas-worktrees",
        "source_revision": seen,
        "identity": "proof",
    }

    def status():
        return page.evaluate(
            """anchor => window.__lfCheckApi()
              .then(({resolveAnchor}) => resolveAnchor(anchor)?.status)""",
            anchor,
        )

    expect(datum).to_have_attribute("data-lf-identity", "proof")
    assert status() == "exact"
    page_data_model.cmd_data_set(serve.page_dir, "atlas-worktrees", {})
    expect(datum).not_to_have_attribute("data-lf-identity")
    assert status() == "outdated"
    page_data_model.cmd_data_set(
        serve.page_dir, "atlas-worktrees", {"proof": {**record, "head": "def456"}}
    )
    expect(datum).to_have_attribute("data-lf-identity", "proof")
    assert status() == "exact"


def test_an_atlas_worker_shows_a_report_logged_before_the_page_opened(browser, serve):
    """A report the log already holds as the page opens is the worker's reading, not
    news to hold back: the opened worker shows its note, and Show latest has nothing
    to release."""
    url = serve(COMMAND_HUB_EXAMPLE)
    append_command(
        serve.page_dir,
        {
            "kind": "report",
            "author": "agent",
            "revision": 1,
            "widget": "w-1",
            "verb": "state",
            "detail": {"value": "working", "text": "Parsing entity declarations."},
        },
    )
    page = open_page(browser, url)
    page.locator("#w-1 .atlas-worker-state").click()
    expect(page.locator("#w-1 .atlas-worker-report")).to_have_text(
        "Parsing entity declarations."
    )
    expect(page.get_by_role("button", name="Show latest", exact=True)).to_be_disabled()


def test_command_goal_can_pause_after_an_ordinary_thread_started(browser, serve):
    """A normal note does not consume the goal's stronger pause door. The user
    can start a later held thread, whose root remains the one atomic hold fact."""
    page = open_page(browser, serve(COMMAND_HUB_EXAMPLE))
    d = serve.page_dir
    goal = page.locator("#goal-parser")
    comment = goal.locator(".atlas-task-comment")
    seat = goal.locator(".atlas-task-threads")
    box = seat.locator(".lf-response-control")
    comment.click()
    write(box, "Keep parsing; this is only a note.")
    with sending(page, "the note"):
        page.keyboard.press("Enter")

    # The box gave way to the note's thread, and the row offers it again.
    comment.click()
    write(box, "Finish the hunk, then park.")
    with sending(page, "the held send"):
        seat.get_by_role("button", name="Send & pause", exact=True).click()

    roots = [
        event for event in events_model.read_events(d) if event["kind"] == "comment"
    ]
    assert [(event["text"], event.get("holds")) for event in roots] == [
        ("Keep parsing; this is only a note.", None),
        ("Finish the hunk, then park.", "goal-parser"),
    ]


def test_task_hierarchy_is_accessible_through_reports_and_revisions(browser, serve):
    """The listening reader gets the same parents as the visible task nesting.

    Read Chrome's native accessibility tree: Playwright's DOM-based name calculator
    does not yet read ariaLabelledByElements, although Chrome exposes those names to
    assistive technology. A report repaints row metadata; a revision changes titles.
    Neither may flatten the groups or retain the previous title as their name.
    """
    path = [
        "One clean shadow week",
        "Replace the XML parser",
        "Declarations and entities",
        "CDATA edge cases",
    ]
    leaf_id = "parser-cdata"
    page = open_page(browser, live_url(serve(COMMAND_HUB_EXAMPLE)))
    session = devtools(page)

    def hierarchy(expected):
        nodes = session.send("Accessibility.getFullAXTree")["nodes"]
        by_id = {node["nodeId"]: node for node in nodes}
        groups = {
            node.get("name", {}).get("value"): node
            for node in nodes
            if node.get("role", {}).get("value") == "group"
        }
        assert all(name in groups for name in expected), groups.keys()
        for parent, child in pairwise(expected):
            ancestor = by_id[groups[child]["parentId"]]
            while ancestor.get("role", {}).get("value") != "group":
                ancestor = by_id[ancestor["parentId"]]
            assert ancestor["nodeId"] == groups[parent]["nodeId"]
        return groups

    hierarchy(path)
    sent = CliRunner().invoke(
        cli_model.cli,
        ["page", "report", str(serve.page_dir), leaf_id, "status", "value=done"],
    )
    assert sent.exit_code == 0, sent.output
    told(page)
    leaf = page.locator(f"#{leaf_id}")
    expect(leaf).to_have_attribute("status", "done")
    hierarchy(path)
    assert "done" in leaf.aria_snapshot()

    # Naming references the title node, so a revision's replacement title is what
    # the group says. The command root also reads its current label after patching.
    changed = (
        COMMAND_HUB_PAGE.replace(path[-1], "Verify the final corpus")
        .replace(path[0], "Ready for the shadow week")
        .replace('<strong slot="name">w-1</strong>', "<strong>w-1</strong>")
    )
    changed_path = ["Ready for the shadow week", *path[1:-1], "Verify the final corpus"]
    stamp_page(serve.page_dir, changed, "Clarify the plan's current titles")
    wait_for_revision(page, 2)
    groups = hierarchy(changed_path)
    assert path[-1] not in groups
    assert path[0] not in groups
    summary = page.locator("#w-1 summary:has(.atlas-worker-state)")
    expect(page.locator("#w-1 [data-lf-authored] > strong")).not_to_have_attribute(
        "slot", "name"
    )
    expect(summary).to_contain_text("w-1")
    summary.click()
    expect(
        page.locator("#w-1 details:has(> summary .atlas-worker-state)")
    ).to_have_attribute("open", "")
    hierarchy(changed_path)


def test_atlas_input_is_trimmed_before_it_enters_the_record(browser, serve):
    """The replica cargo is visible in the real editor before Save. Trimming it
    changes the one payload that enters the log, leaves a receipt naming the input,
    and releases that input row without claiming the dependent work completed."""
    url = serve(COMMAND_HUB_EXAMPLE)
    d = serve.page_dir
    page = open_page(browser, url)
    draft = page.locator("#ledger-cargo")
    draft_control(page, "edit", "ledger-cargo").click()
    editor = draft.locator("leaf-text")
    write(
        editor,
        "ledger_id,customer_name,billing_email,amount\n7,Alice,a@example.test,42",
    )
    assert not [
        event
        for event in events_model.read_events(d)
        if event.get("widget") == "ledger-cargo"
    ]
    write(
        editor,
        "ledger_id,customer_name,billing_email,amount\n7,[redacted],[redacted],42",
    )
    with sending(page, "the saved edit"):
        press_draft_control(page, "save", "ledger-cargo")

    edit = next(
        event
        for event in reversed(events_model.read_events(d))
        if event.get("widget") == "ledger-cargo"
    )
    assert "Alice" not in edit["detail"]["value"]
    assert "a@example.test" not in edit["detail"]["value"]
    assert edit["detail"]["value"].count("[redacted]") == 2
    page.locator("#atlas-record .lf-activity-news").click()
    saved = page.locator("#atlas-record .lf-activity-row").first
    expect(saved).to_contain_text("Me edited")
    expect(saved.locator('a[href="#ledger-cargo"]')).to_have_count(1)
    expect(page.locator("#ledger-variance")).to_have_attribute("status", "planned")
