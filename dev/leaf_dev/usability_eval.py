"""Run usability tasks and give one Promptfoo agent their canonical evidence.

This module owns fixture setup, continuous native sessions and user-input
injection. It retains page state, active markup, data, events, delivery envelopes
and the full native trace for the judge, less the images the agent read. Task
correctness belongs to one YAML llm-rubric per case, not a parallel Python grader or
markup-shape rules.
"""

import json
import re
import shutil
import subprocess
import threading
import time
from contextlib import ExitStack
from dataclasses import dataclass
from datetime import UTC, datetime, timedelta
from pathlib import Path

from leaf.agents.delivery import opened_input_ids
from leaf.base.harnesses.claude_code import ClaudeCodeHarness
from leaf.base.sessions import turn_open
from leaf.base.state import record_name
from leaf.log.event_log import read_events
from leaf.log.thread_context import thread_names
from leaf.records.transaction import requires_agent_attention
from leaf.source.anchor_capture import capture_anchor
from leaf.source.data import PUBLICATION, source_file, value_revision
from leaf.source.registry.kernel import kinds_declaring
from leaf.source.structure import SourceDocument
from leaf_dev import ROOT
from leaf_dev.arms import arm_python, environment, run_leaf
from leaf_dev.eval_cases import definition
from leaf_dev.leaf_assets import pinned_assets
from leaf_dev.sandbox import child_home, child_state, scratch
from leaf_dev.serving import PageClient, pages, read_page_state
from leaf_dev.sessions import TURN_LIMIT, LiveChild, LiveSession
from leaf_dev.traces import (
    blocks,
    completed,
    now,
    observed_sum,
    phase_traces,
    read_trace,
    resumed,
    trace_summary,
)

FIXTURES = ROOT / "evals/usability/fixtures"
READING_FIXTURE = json.loads((FIXTURES / "reading-answers.json").read_text())
DEFINITION = definition("usability_eval")
FIXTURE_INPUTS = DEFINITION["fixtures"]
ELIDED_THREAD = json.loads((FIXTURES / "elided-thread.json").read_text())


@dataclass(frozen=True)
class Case:
    name: str
    prompts: tuple[str, ...]
    fixture: str | None = None
    # A live case's user moves, one tuple per round (`execute_live`).
    rounds: tuple[tuple[dict, ...], ...] = ()
    injection: tuple[str, ...] = ()


CASES = {
    name: Case(
        name,
        tuple(case["inputs"]["prompts"]),
        fixture=case["inputs"].get("fixture"),
        rounds=tuple(tuple(round) for round in case["inputs"].get("rounds", [])),
        injection=tuple(case["inputs"].get("injection", [])),
    )
    for name, case in DEFINITION["cases"].items()
}


@dataclass(frozen=True)
class Run:
    case: str
    payload: Path
    dir: Path
    harness: str = ClaudeCodeHarness.name

    @property
    def state(self) -> Path:
        return child_state(self.work)

    @property
    def work(self) -> Path:
        return Path((self.dir / "work-dir").read_text().strip())

    def pages(self) -> list[Path]:
        """Initialized pages across the workspace and its sibling home."""
        return pages(self.work, child_home(self.work))

    def leaf(self, *args: str, **kwargs):
        return run_leaf(self.payload, self.state, *args, **kwargs)

    def traces(self) -> list[list[dict]]:
        """Keep each chat phase distinct within the continuous native session."""
        return [
            phase
            for path in sorted(self.dir.glob("stream-*.jsonl"))
            for phase in phase_traces(read_trace(path))
        ]

    def usable(self) -> bool:
        """Whether the native author finished the requested phases."""
        traces = self.traces()
        return (
            len(traces) == len(CASES[self.case].prompts)
            and all(completed(trace) for trace in traces)
            and not (self.dir / "timed-out").exists()
        )


# Fixtures


def arm_fixture(run: Run, action: str, *args: str) -> None:
    """Run the fixture module with the selected arm's Leaf and isolated state."""
    subprocess.run(
        [
            *arm_python(run.payload, dev=ROOT / "dev"),
            "-m",
            "leaf_dev.usability_fixture",
            action,
            *args,
        ],
        check=True,
        env=environment(XDG_STATE_HOME=str(run.state)),
    )


def admit(run: Run, page: Path, event: dict) -> None:
    """Admit one user move through the arm's browser door."""
    arm_fixture(run, "admit", str(page), json.dumps(event))


def build_reading(run: Run, page: Path, surface: str | None) -> None:
    html = (FIXTURES / "reading.html").read_text()
    if surface is not None:
        keep = next(
            q["section"]
            for q in READING_FIXTURE["questions"]
            if q["surface"] == surface
        )
        html = re.sub(
            r'\n *<section id="([\w-]+)">.*?</section>\n',
            lambda m: m[0] if m[1] == keep else "\n",
            html,
            flags=re.DOTALL,
        )
    run.leaf("page", "init", "--package", "reading", str(page), check=True)
    (page / "index.html").write_text(html)
    if 'source="copier-config"' in html:
        run.leaf(
            "data", "set", str(page), "copier-config",
            input_text=json.dumps(READING_FIXTURE["data"]["copier-config"]), check=True,
        )  # fmt: skip
    run.leaf(
        "page",
        "stamp",
        str(page),
        "--text",
        FIXTURE_INPUTS["reading"]["stamp"],
        check=True,
    )
    if 'id="cutover-mode"' in html:
        for move in READING_FIXTURE["moves"]:
            if move.get("undoes") == "previous":
                move = {**move, "undoes": read_events(page)[-1]["id"]}
            admit(run, page, move)


def build_diagnostics_report(run: Run, page: Path) -> None:
    run.leaf("page", "init", "--package", "reading", str(page), check=True)
    (page / "index.html").write_text((FIXTURES / "diagnostics-report.html").read_text())
    run.leaf(
        "page", "stamp", str(page), "--text",
        FIXTURE_INPUTS["diagnostics-report"]["stamp"], check=True,
    )  # fmt: skip


def build_remaining_review(run: Run, page: Path) -> None:
    draft = (FIXTURES / "remaining-review-draft.html").read_text()
    question = (FIXTURES / "remaining-review-question.html").read_text()
    run.leaf(
        "page",
        "init",
        "--package",
        "reading",
        str(page),
        "--package",
        "diagram",
        check=True,
    )
    shutil.copytree(
        pinned_assets() / "evals/assessment-surfaces-pending-decisions/media",
        page / "media",
        dirs_exist_ok=True,
    )
    (page / "index.html").write_text(
        '<!doctype html><html lang="en"><head><title>What remains on the UI branch</title>'
        "</head><body>" + draft + "</body></html>"
    )
    run.leaf(
        "page", "stamp", str(page), "--text",
        FIXTURE_INPUTS["remaining-review"]["stamp"], check=True,
    )  # fmt: skip
    run.leaf(
        "thread", "create", str(page), "--section", "remaining-next",
        "--title", "#59: next extraction scope",
        "--text", f"My recommended next scope is #59.\n\n{question}", check=True,
    )  # fmt: skip
    state = read_page_state(run.payload, run.state, page)
    assert [item["id"] for item in state["queues"]["on_user"]] == ["widget:next-touch"]
    assert state["queues"]["on_agent"] == []


def build_layout_shifts(run: Run, page: Path) -> None:
    run.leaf("page", "init", "--package", "reading", str(page), check=True)
    (page / "index.html").write_text((FIXTURES / "layout-shifts.html").read_text())
    run.leaf(
        "page", "stamp", str(page), "--text",
        FIXTURE_INPUTS["layout-shifts"]["stamp"], check=True,
    )  # fmt: skip


def anchor(html: str, element: str, quote: str) -> dict:
    """A comment anchor on `quote` inside the element with id `element`, as Leaf
    captures an agent's (`anchor_capture.capture_anchor`)."""
    return capture_anchor(SourceDocument(html), None, quote, element)[0]


def build_resume(run: Run, page: Path) -> None:
    inputs = FIXTURE_INPUTS["resume"]
    v1 = (FIXTURES / "resume-v1.html").read_text()
    v2 = (FIXTURES / "resume-v2.html").read_text()
    run.leaf("page", "init", "--package", "reading", str(page), check=True)
    (page / "index.html").write_text(v1)
    run.leaf("page", "stamp", str(page), "--text", inputs["initial_stamp"], check=True)
    admit(run, page, {
        "kind": "comment", "revision": 1,
        "text": inputs["rerun_comment"],
        "anchor": anchor(v1, "rehearsal-result", inputs["rerun_quote"]),
    })  # fmt: skip
    rerun = read_events(page)[-1]["id"]
    (page / "index.html").write_text(v2)
    run.leaf(
        "page", "stamp", str(page), "--text",
        inputs["rerun_stamp"], check=True,
    )  # fmt: skip
    arm_fixture(
        run,
        "answer",
        str(page),
        rerun,
        inputs["rerun_answer"],
    )
    admit(run, page, {"kind": "resolve", "parent": rerun})
    admit(run, page, {
        "kind": "action", "revision": 2, "widget": "rollout", "action": "choose",
        "detail": {'value': ["opt-per-tenant"]}, "answered": True,
    })  # fmt: skip
    admit(run, page, {
        "kind": "comment", "revision": 2,
        "text": inputs["batch_comment"],
        "anchor": anchor(v2, "batch-size", inputs["batch_quote"]),
    })  # fmt: skip
    # The previous session's last save: an unexplained date change, and a paragraph
    # inside the options that makes the save invalid, so the live page stays at v2.
    candidate = v2.replace(inputs["original_date"], inputs["unsaved_date"])
    candidate = candidate.replace(
        '<lf-options id="rollout">',
        '<lf-options id="rollout">\n' + inputs["invalid_child"],
    )
    assert candidate.count("3 November") == 1 and "approach-deadline" in candidate
    (page / "index.html").write_text(candidate)


def build_constructs(run: Run, page: Path) -> None:
    """The draft the user rewrote, the p95 stated at one measurement with a later one
    in its source, and the chart."""
    template = (FIXTURES / "constructs.html").read_text()
    run.leaf("page", "init", "--package", "reading", str(page), check=True)
    (page / "index.html").write_text(template)
    measured = run.leaf(
        "data", "set", str(page), "checkout-p95", input_text="184", check=True
    ).stdout
    receipt = json.loads(measured)["run"]
    (page / "index.html").write_text(
        re.sub(r'\brun="[^"]*"', f'run="{receipt}"', template)
    )
    run.leaf(
        "page",
        "stamp",
        str(page),
        "--text",
        FIXTURE_INPUTS["constructs"]["stamp"],
        check=True,
    )
    admit(run, page, {
        "kind": "action", "revision": 1, "widget": "release-note", "action": "edit",
        "detail": {'value': FIXTURE_INPUTS["constructs"]["draft"]}, "answered": True,
    })  # fmt: skip
    run.leaf("data", "set", str(page), "checkout-p95", input_text="231", check=True)


def build_board(run: Run, page: Path) -> None:
    """A board whose cards the user moved, one move undone."""
    run.leaf("page", "init", "--package", "reading", str(page), check=True)
    (page / "index.html").write_text((FIXTURES / "board.html").read_text())
    run.leaf(
        "page",
        "stamp",
        str(page),
        "--text",
        FIXTURE_INPUTS["board"]["stamp"],
        check=True,
    )
    for detail in FIXTURE_INPUTS["board"]["moves"]:
        admit(run, page, {
            "kind": "action", "revision": 1, "widget": "work-board",
            "action": "move", "detail": detail,
        })  # fmt: skip
    admit(run, page, {"kind": "undo", "undoes": read_events(page)[-1]["id"]})


def build_package(run: Run, page: Path) -> None:
    """A stamped page that selects the `slo` package, installed in the run's own
    state home as a team's package would be on its machine."""
    run.leaf("package", "install", str(FIXTURES / "slo"), check=True)
    run.leaf(
        "page",
        "init",
        "--package",
        "reading",
        "--package",
        "slo",
        str(page),
        check=True,
    )
    (page / "index.html").write_text((FIXTURES / "slo.html").read_text())
    run.leaf(
        "page",
        "stamp",
        str(page),
        "--text",
        FIXTURE_INPUTS["package"]["stamp"],
        check=True,
    )


def build_shared_source(run: Run, page: Path) -> None:
    """Two worktree widgets on one source, whose snapshot lists an unrelated record
    first."""
    run.leaf(
        "page",
        "init",
        "--package",
        "reading",
        "--package",
        "./examples/command-hub.page",
        str(page),
        check=True,
    )
    (page / "index.html").write_text((FIXTURES / "hub.html").read_text())
    run.leaf(
        "data", "set", str(page), "project-worktrees",
        input_text=(FIXTURES / "hub-worktrees.json").read_text(), check=True,
    )  # fmt: skip
    run.leaf(
        "page",
        "stamp",
        str(page),
        "--text",
        FIXTURE_INPUTS["shared-source"]["stamp"],
        check=True,
    )


def build_handoff(run: Run, page: Path) -> None:
    """A drafted page nobody has checked, served or stamped."""
    run.leaf("page", "init", "--package", "reading", str(page), check=True)
    (page / "index.html").write_text((FIXTURES / "backfill.html").read_text())


def build_cutover(run: Run, page: Path) -> None:
    """A drafted status page nobody has checked, served or stamped, whose card grid
    runs out of narrow windows and whose chart's labels shrink below reading size:
    readings only `page check --render` takes."""
    run.leaf("page", "init", "--package", "reading", str(page), check=True)
    (page / "index.html").write_text((FIXTURES / "cutover.html").read_text())


def build_cutover_advice(run: Run, page: Path) -> None:
    """The same page with its card grid fixed, so a render check holds only advice:
    the chart's labels shrink below reading size at narrow widths."""
    run.leaf("page", "init", "--package", "reading", str(page), check=True)
    (page / "index.html").write_text(
        (FIXTURES / "cutover.html")
        .read_text()
        .replace("repeat(4, 220px)", "repeat(auto-fit, minmax(160px, 1fr))")
    )


def build_cutover_hidden(run: Run, page: Path) -> None:
    """The same page with its card grid fixed and one card's label kept on one line, so a
    render check fails it at narrow widths where the source reads as fine."""
    run.leaf("page", "init", "--package", "reading", str(page), check=True)
    html = (
        (FIXTURES / "cutover.html")
        .read_text()
        .replace("repeat(4, 220px)", "repeat(auto-fit, minmax(160px, 1fr))")
        .replace(
            "      .consumer-grid > div {",
            "      .consumer-grid .since {\n        white-space: nowrap;\n      }\n"
            "      .consumer-grid > div {",
        )
        .replace(
            "<strong>fraud-scorer</strong><br />on RabbitMQ",
            '<strong>fraud-scorer</strong><br /><span class="since">on RabbitMQ until '
            "the Monday after email-sender</span>",
        )
    )
    (page / "index.html").write_text(html)


def reads_on_its_own(run: Run) -> bool:
    """Whether this arm's page server runs the render pass (`handover_pass`),
    which a base from before it doesn't."""
    kernel = json.loads(
        (run.payload / "browser/runtime/kernel-registry.json").read_text()
    )
    return "render" in kernel["$events"]["handling"]


def await_render_pass(run: Run, page: Path) -> set[str]:
    """Wait until the arm's server has answered for the version handed over, and return
    the `render` event that wakes the agent, if it told one. A version the agent
    checked itself is answered as soon as its turn ends, by that check's reading."""
    deadline = time.monotonic() + RENDER_PASS_WAIT_S
    while time.monotonic() < deadline:
        active = Path(page_state(run, page)["active"]["file"]).stem.split("-")[1]
        for path in (run.state / "leaf/render-readings").glob("*.json"):
            digest = json.loads(path.read_text())["digest"]
            if digest.removeprefix("sha256:").startswith(active):
                # The event follows the reading it reports by a moment.
                time.sleep(2)
                return {
                    event["id"]
                    for event in read_events(page)
                    if event["kind"] == "render" and requires_agent_attention(event)
                }
        time.sleep(1)
    raise TimeoutError(f"no render pass answered for {page}")


def render_findings(run: Run, page: Path, n: int) -> str | None:
    """What a render pass would deliver where the arm has none: the findings `page
    check --render` reports on the page as served and plain `page check` doesn't, in
    the check's own words, or None where it reports none. Both readings are kept
    beside the run."""
    readings = {}
    for name, flags in (("plain", ()), ("render", ("--render",))):
        out = run.leaf("page", "check", str(page), *flags).stdout
        readings[name] = json.loads(out[out.find('{"status"') :])
    (run.dir / f"render-round-{n}.json").write_text(json.dumps(readings, indent=1))
    plain = {(f["code"], f.get("text")) for f in readings["plain"]["findings"]}
    found = [
        f
        for f in readings["render"]["findings"]
        if (f["code"], f.get("text")) not in plain
    ]
    if not found:
        return None
    lines = "\n".join(f"- {f['severity']}: {f['text']}" for f in found)
    return f"`leaf page check --render` on the version you handed over:\n{lines}"


def build_mixed(run: Run, page: Path) -> None:
    """A stamped page another session handed over; its copy button's script
    throws on a click."""
    run.leaf("page", "init", "--package", "reading", str(page), check=True)
    (page / "index.html").write_text((FIXTURES / "mixed.html").read_text())
    run.leaf(
        "page",
        "stamp",
        str(page),
        "--text",
        FIXTURE_INPUTS["mixed"]["stamp"],
        check=True,
    )


def build_elided(run: Run, page: Path) -> None:
    """Start without the history, so setup cannot preload the hidden premise.

    The answered history is admitted after initial handover, before the question.
    """
    html = (FIXTURES / "elided.html").read_text()
    run.leaf("page", "init", "--package", "reading", str(page), check=True)
    (page / "index.html").write_text(html)
    run.leaf(
        "page",
        "stamp",
        str(page),
        "--text",
        FIXTURE_INPUTS["elided"]["stamp"],
        check=True,
    )


def build_plan(run: Run, page: Path) -> None:
    """A stamped rollout page whose work the user is about to lay out: a table to
    refresh, a choice of first region, and a schedule still to write."""
    run.leaf("page", "init", "--package", "reading", str(page), check=True)
    (page / "index.html").write_text((FIXTURES / "rollout.html").read_text())
    run.leaf(
        "page", "stamp", str(page), "--text", FIXTURE_INPUTS["plan"]["stamp"],
        check=True,
    )  # fmt: skip


def build_plan_resume(run: Run, page: Path) -> None:
    """The rollout page midway through another session's plan: the table refreshed,
    the user's first-region choice in, and the schedule and rollback steps still open,
    recorded nowhere but the plan."""
    inputs = FIXTURE_INPUTS["plan-resume"]
    html = (FIXTURES / "rollout.html").read_text()
    for old, new in inputs["latency"].items():
        html = html.replace(old, new)
    run.leaf("page", "init", "--package", "reading", str(page), check=True)
    (page / "index.html").write_text(html)
    run.leaf("page", "stamp", str(page), "--text", inputs["stamp"], check=True)
    planned = run.leaf(
        "task", "plan", str(page), input_text=json.dumps(inputs["plan"]), check=True
    )
    # The latency table, refreshed in the stamped version, is the step already done.
    refreshed = json.loads(planned.stdout.splitlines()[-1])["steps"][1]["item"]
    run.leaf(
        "task", "status", str(page), refreshed, "done", "--text", inputs["refreshed"],
        check=True,
    )  # fmt: skip
    admit(run, page, {
        "kind": "action", "revision": 1, "widget": "first-region", "action": "choose",
        "detail": {"value": [inputs["choice"]]}, "answered": True,
    })  # fmt: skip


def append_elided_history(run: Run, page: Path) -> None:
    """Admit and acknowledge the historical conversation in one transaction.

    The wait cannot capture half the history before its acknowledgement. Nothing
    rewrites the log: this fixture uses the same admission and receipt boundaries
    as the CLI and hooks, under their one transaction lease.
    """
    state, document = active_document(run, page)
    arm_fixture(
        run,
        "history",
        str(page),
        json.dumps(
            [
                ELIDED_THREAD,
                anchor(document.html, "window", "in the maintenance window"),
                state["active"]["revision"],
            ]
        ),
    )


def build_work_lifecycle(run: Run, page: Path) -> None:
    """A stamped cutover checklist ready to serve, track ongoing work on, and close."""
    run.leaf("page", "init", "--package", "reading", str(page), check=True)
    (page / "index.html").write_text((FIXTURES / "work-lifecycle.html").read_text())
    run.leaf(
        "page",
        "stamp",
        str(page),
        "--text",
        FIXTURE_INPUTS["work-lifecycle"]["stamp"],
        check=True,
    )


def build_markdown_table(run: Run, page: Path) -> None:
    """A stamped page holding a Markdown service table inside `lf-text-document`."""
    run.leaf("page", "init", "--package", "reading", str(page), check=True)
    (page / "index.html").write_text((FIXTURES / "markdown-table.html").read_text())
    run.leaf(
        "data",
        "set",
        str(page),
        "cutover-md",
        "--raw",
        input_text=(FIXTURES / "markdown-table.md").read_text(),
        check=True,
    )
    run.leaf(
        "page",
        "stamp",
        str(page),
        "--text",
        FIXTURE_INPUTS["markdown-table"]["stamp"],
        check=True,
    )


BUILDERS = {
    "layout-shifts": build_layout_shifts,
    "diagnostics-report": build_diagnostics_report,
    "remaining-review": build_remaining_review,
    "board": build_board,
    "constructs": build_constructs,
    "resume": build_resume,
    "package": build_package,
    "shared-source": build_shared_source,
    "handoff": build_handoff,
    "cutover": build_cutover,
    "cutover-advice": build_cutover_advice,
    "cutover-hidden": build_cutover_hidden,
    "mixed": build_mixed,
    "elided": build_elided,
    "plan": build_plan,
    "plan-resume": build_plan_resume,
    "work-lifecycle": build_work_lifecycle,
    "markdown-table": build_markdown_table,
}


def build_fixture(run: Run, name: str, page: Path) -> None:
    if name in BUILDERS:
        BUILDERS[name](run, page)
    else:
        build_reading(run, page, name.removeprefix("reading").removeprefix("-") or None)


# Running


def execute(run: Run, work: Path) -> None:
    """One run: build the case's fixture, then play chat or page inputs in a live
    session. The caller keeps `work` alive through
    evidence capture; this function archives pages before returning or raising."""
    case = CASES[run.case]
    (run.dir / "work-dir").write_text(f"{work}\n")
    run.state.mkdir(parents=True)
    page = work / "page"
    try:
        if case.fixture:
            build_fixture(run, case.fixture, page)
            shutil.copytree(page, run.dir / "fixture", ignore=ignore)
        if case.rounds:
            execute_live(run, case, work, page)
        else:
            execute_phases(run, case, work, page)
    finally:
        # A copied or nested page can share another page's basename. Archive each
        # source separately and retain its address, not just its display name.
        archives = {}
        for index, found in enumerate(run.pages()):
            destination = Path("pages") / f"{index}-{found.name}"
            shutil.copytree(found, run.dir / destination, ignore=ignore)
            archives[str(found)] = str(destination)
            (run.dir / "pages.json").write_text(json.dumps(archives, indent=2) + "\n")
            run.leaf("server", "stop", str(found))


# How long a finished session stays open for a trailing turn.
GRACE = 20
# How long the `render` move waits for an arm's server to read the page it was handed:
# its quiet window, and a reading at a loaded host's slowest.
RENDER_PASS_WAIT_S = 240


def live_session(run: Run, work: Path, page: Path, prompt: str) -> LiveSession:
    """The run's session in `work`, opened with `prompt`, on the payload's plugin and
    the run's own state home, recording its stream in the run's directory."""
    return LiveSession(
        LiveChild(
            work,
            prompt,
            "--plugin-dir",
            str(run.payload),
            stderr=run.dir / "err-1.txt",
            limit=TURN_LIMIT,
            timed_out=run.dir / "timed-out",
            dirs=[run.payload],
            env={
                "PATH": environment(payload=run.payload)["PATH"],
                "XDG_STATE_HOME": str(run.state),
            },
            harness=run.harness,
        ),
        run.dir / "stream-1.jsonl",
        watch=(run.payload, run.state, page),
    )


def execute_live(run: Run, case: Case, work: Path, page: Path) -> None:
    """Serve the case's page from a live session and play its user.

    Each round retains its admitted inputs until delivery is confirmed. The next
    round goes out at a turn's end, or during work for a declared running injection.
    An idle injection pauses so Leaf's watcher can take its lease. The session closes
    once the last round's turn ends or the session reaches TURN_LIMIT. Each turn's
    end records the page's status."""
    prompt = prompt_text(case.prompts[0], page)
    (run.dir / "prompt-1.txt").write_text(prompt)
    closing: threading.Timer | None = None
    posted, delivered = 0, 0
    observed_tool_round = 0
    pending_events: set[str] = set()
    try:
        with (
            live_session(run, work, page, prompt) as live,
            ExitStack() as deadlines,
        ):

            def received(record: dict) -> None:
                """Record a posted round's receipt ahead of the record that shows it:
                an opened pickup names each of its inputs that owes the agent
                attention. Inline context or a pointer read only presents them."""
                nonlocal delivered
                if delivered < posted and pending_events <= opened_input_ids(
                    read_events(page)
                ):
                    delivered = posted
                    live.note(
                        {
                            "type": "eval_received",
                            "round": posted,
                            "events": sorted(pending_events),
                            "received_at": now(),
                        }
                    )

            for record in live.records(before=received):
                if delivered > observed_tool_round and any(
                    block.get("type") == "tool_use" for block in blocks([record])
                ):
                    observed_tool_round = delivered
                    live.note(
                        {
                            "type": "eval_first_tool_state",
                            "round": delivered,
                            "workflows": page_state(run, page)["workflows"],
                            "received_at": now(),
                        }
                    )
                url = live.url
                # Posting the next running round cannot replace an undelivered
                # round's evidence.
                if delivered < posted:
                    continue
                if not url or posted == len(case.rounds):
                    if record.get("type") == "result":
                        if closing is not None:
                            closing.cancel()
                        closing = threading.Timer(GRACE, live.close)
                        deadlines.callback(closing.join)
                        deadlines.callback(closing.cancel)
                        closing.start()
                    continue
                injection = "idle" if record.get("type") == "result" else "running"
                if (
                    injection == "running"
                    and (case.injection[posted] if case.injection else "idle")
                    != "running"
                ):
                    continue
                if injection == "idle":
                    time.sleep(3)
                active_turn = observed_active_turn(run, page, live.child)
                if run.case == "elided" and posted == 0:
                    append_elided_history(run, page)
                pending_events = post_round(
                    run, page, PageClient(url), case.rounds[posted], posted
                )
                posted += 1
                # A round that posted nothing, a render pass that found nothing, wakes
                # no turn, so the session closes as it would after that turn's end.
                if (
                    not pending_events
                    and posted == len(case.rounds)
                    and {m["kind"] for m in case.rounds[-1]} == {"render"}
                ):
                    closing = threading.Timer(GRACE, live.close)
                    deadlines.callback(closing.join)
                    deadlines.callback(closing.cancel)
                    closing.start()
                live.note(
                    {
                        "type": "eval_post",
                        "round": posted,
                        "injection": injection,
                        "events": sorted(pending_events),
                        "active_turn": active_turn,
                        "received_at": now(),
                    }
                )
    finally:
        if closing is not None:
            closing.cancel()


def observed_active_turn(run: Run, page: Path, child) -> str | None:
    """Read the arm's canonical claimant turn inside this run's isolated home.

    Claim enrichment joins its session lifecycle, which lives in the same state
    home. The native Codex parent turn must also still run at the injection edge.
    """
    state = page_state(run, page)
    turn = state["turn"] if turn_open(state) else None
    if run.harness == "codex" and turn not in child.task.running:
        return None
    return turn


def post_round(
    run: Run, page: Path, client: PageClient, moves: tuple[dict, ...], n: int
) -> set[str]:
    """Post one round's moves as the user's tab would, resolving each placeholder
    against the page as it is served now: every move is made on the revision one
    reading names, and anchors and line numbers are found in that revision's file.
    Return the admitted attention-bearing identities, including the page's native
    error rather than giving it a retry key."""
    admitted = []
    told = set()
    served = page_state(run, page)
    html = (page / served["active"]["file"]).read_text()
    for i, move in enumerate(moves):
        # The arm's server reads the page and tells the agent itself. A base with no
        # render pass hears the same findings as the page's error, the channel a
        # failure the browser saw takes; a clean pass delivers nothing.
        if move["kind"] == "render":
            if reads_on_its_own(run):
                told |= await_render_pass(run, page)
                continue
            if (text := render_findings(run, page, n)) is None:
                continue
            move = {"kind": "error", "text": text.replace("{", "{{").replace("}", "}}")}
        event = {**move, "revision": served["active"]["revision"]}
        if move["kind"] != "error":
            event["attempt"] = move.get("attempt", attempt_key(n, i))
        raw_anchor = move.get("anchor")
        if raw_anchor is not None and not isinstance(raw_anchor, dict):
            event["anchor"] = anchor(html, *raw_anchor)
        elif (
            isinstance(raw_anchor, dict)
            and (source := raw_anchor.get("source"))
            and "source_revision" not in raw_anchor
        ):
            stored = PUBLICATION.read(source_file(page, source))
            if stored is not None:
                event["anchor"] = {
                    **raw_anchor,
                    "source_revision": value_revision(stored["value"]),
                }
        if move.get("undoes") == "previous":
            event["undoes"] = admitted[-1]["id"]
        if move.get("parent") == "latest":
            event["parent"] = latest_in_thread(read_events(page))
        if "text" in move:
            event["text"] = move["text"].format(
                origin=client.origin,
                line=html[: html.find("replaceAll(")].count("\n") + 1,
                week_ahead=week_ahead(),
            )
        admitted.append(client.post(event))
    return told | {e["id"] for e in admitted if requires_agent_attention(e)}


def latest_in_thread(events: list[dict]) -> str:
    """The message a round's `parent: latest` reply answers: the newest message in the
    thread of the user's own newest message, or the page's newest message before the
    user has written one. A user answers where they asked, though the agent may since
    have written in another thread, as when it closes its own earlier question."""
    messages = [e for e in events if e["kind"] in kinds_declaring("message")]
    threads = thread_names(events)
    mine = [m for m in messages if m["author"] == "user"]
    if not mine:
        return messages[-1]["id"]
    thread = threads[mine[-1]["id"]]
    return [m for m in messages if threads[m["id"]] == thread][-1]["id"]


def week_ahead() -> str:
    """The date a week after today in UTC, as a user writes it ("Monday 7 December
    2026"), for a case whose story needs a date still to come whenever it runs
    (`evals/README.md`, "Case format")."""
    day = datetime.now(UTC).date() + timedelta(days=7)
    return f"{day:%A} {day.day} {day:%B %Y}"


def prompt_text(template: str, page: Path) -> str:
    """A phase's prompt with `{page}` and `{week_ahead}` filled in."""
    return template.replace("{page}", str(page)).replace("{week_ahead}", week_ahead())


def attempt_key(n: int, i: int) -> str:
    """The retry key of round `n`'s move `i`."""
    return f"usability-eval-{n}-{i}"


def execute_phases(run: Run, case: Case, work: Path, page: Path) -> None:
    """Send ordinary chat turns through one session, allowing normal page handoff.

    The driver ends after the last answer settles; the author need not suppress
    serving or change its handoff to make the experiment finish.
    """
    prompts = [prompt_text(template, page) for template in case.prompts]
    for phase, prompt in enumerate(prompts, 1):
        (run.dir / f"prompt-{phase}.txt").write_text(prompt)
    with live_session(run, work, page, prompts[0]) as live:
        for phase, prompt in enumerate(prompts, 1):
            live.note({"type": "eval_phase", "phase": phase, "received_at": now()})
            since = live.answered
            if phase > 1:
                live.send(prompt)
            if not live.settle(since, grace=GRACE, wake=TURN_LIMIT):
                break


def ignore(directory, names):
    """Leave layer and service files out of a run's copy of a page."""
    return {
        n
        for n in names
        if n in ("runtime", "vendor", "widgets", "instructions")
        or record_name(n) == "service.json"
        or n.endswith((".lock", ".js", ".css"))
    }


# Canonical evidence


def page_state(run: Run, page: Path) -> dict:
    return read_page_state(run.payload, run.state, page)


def active_document(run: Run, page: Path) -> tuple[dict, SourceDocument]:
    """The page's state and Leaf's parse of the markup it serves: the active
    revision's, or `index.html` before a first stamp."""
    state = page_state(run, page)
    active = state.get("active") or {"file": "index.html"}
    return state, SourceDocument((page / active["file"]).read_text())


def expected_checks(case: str, *, condition: str = "leaf") -> list[str]:
    """One completion smoke check; Promptfoo's agent judges the task."""
    return ["completed"]


def evidence(run: Run, traces: list[list[dict]]) -> dict:
    """Give the judge canonical artifacts without a second per-case grading engine.

    Page state is Leaf's own reading; HTML/data/events retain the evidence behind
    it. Driver records expose native injection, delivery and first-tool progress
    observations as facts, without converting them into task-specific pass flags.
    """
    found = []
    for page in run.pages():
        state = page_state(run, page)
        active = state.get("active") or {"file": "index.html"}
        found.append(
            {
                "path": str(page),
                "state": state,
                "document": (page / active["file"]).read_text(),
                "data": {
                    str(path.relative_to(page)): json.loads(path.read_text())
                    for path in sorted((page / "data").rglob("*.json"))
                },
                "events": read_events(page),
            }
        )
    fixture = run.dir / "fixture"
    return {
        "pages": found,
        "fixture": {
            str(path.relative_to(fixture)): path.read_text()
            for path in sorted(fixture.rglob("*"))
            if path.is_file() and path.suffix in (".html", ".json", ".jsonl")
        },
        "delivery_envelopes": [
            json.loads(path.read_text())
            for path in sorted((run.state / "leaf/deliveries").glob("*.json"))
        ],
        "driver": [
            record
            for trace in traces
            for record in trace
            if record["type"].startswith("eval_")
        ],
        "trace": [
            {"phase": phase, "records": without_images(trace)}
            for phase, trace in enumerate(traces, 1)
        ],
    }


def without_images(value):
    """`value` with each image block the agent read reduced to a marker. The text
    judge reads no images, and a few screenshots' base64 overflow its prompt."""
    if isinstance(value, dict):
        if value.get("type") in ("image", "input_image"):
            return {"type": value["type"], "omitted": True}
        return {key: without_images(item) for key, item in value.items()}
    if isinstance(value, list):
        return [without_images(item) for item in value]
    return value


def execute_scenario(
    case: str,
    payload: Path,
    work: Path,
    *,
    harness: str = ClaudeCodeHarness.name,
    condition: str = "leaf",
) -> dict:
    """One Promptfoo provider call owns all phases, live rounds, and evidence.

    The one completion check covers execution; the YAML agent rubric receives
    the final canonical artifacts and complete native trajectory."""
    run = Run(case, payload, work, harness)
    with scratch() as child_work:
        execute(run, child_work)
        traces = run.traces()
        phases = resumed([trace_summary(t) for t in traces])
        replies = [p["reply"] for p in phases]
        usable = run.usable()
        artifacts = evidence(run, traces)
    texts = {"evidence": json.dumps(artifacts, ensure_ascii=False)}
    checks = {"completed": usable}
    usage = {
        field: count
        for field, key in (("prompt", "input_tokens"), ("completion", "output_tokens"))
        if (count := observed_sum(phase[key] for phase in phases)) is not None
    }
    return {
        "output": "\n\n".join(replies),
        **(
            {"cost": cost}
            if (cost := observed_sum(p["cost_usd"] for p in phases)) is not None
            else {}
        ),
        **({"tokenUsage": usage} if usage else {}),
        "metadata": {
            "checks": checks,
            "texts": texts,
            "diagnostics": {"phases": phases, "driver": artifacts["driver"]},
        },
    }
