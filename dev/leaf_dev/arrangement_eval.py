"""Run a page task through an author, user feedback and one final live judge.

Promptfoo owns providers, repetition, concurrency, assertions and saved results.
This provider supplies the work Promptfoo cannot do: an installed Leaf or plain
HTML workspace, a live multi-turn author, a browser user who makes the task's
decision, an optional last revision that changes what the page is for, and saved
pages/traces. The author checks its own work. One agent judges the final page against
its decision and revision starting points; there is no
second decision reader or repeated render/quality grader for every revision.

Each phase retains its primary output, initialized pages and served addresses.
The judge restores known page links in disposable copies; archived bytes stay exact.
Reports capture those pages and retain native timing/token accounting.
`eval run --from --judge pair` compares saved samples without rerunning their authors.
The run centrally selects its viewports, defaulting to one fullscreen desktop for
every case.
"""

import time
import traceback
from dataclasses import dataclass
from pathlib import Path

from leaf.agents.delivery import opened_input_ids
from leaf.agents.thread import successful_replies
from leaf.base.harnesses.claude_code import ClaudeCodeHarness
from leaf.base.harnesses.codex import CodexHarness
from leaf.log.event_log import read_events
from leaf.pages.render_check import browser as browser_model
from leaf.pages.render_check import command as render_command_model
from leaf.records.transaction import requires_agent_attention
from leaf.serving.user_views import read_user_views
from leaf.source.render_probes import SERVED_TIMEOUT_MS
from leaf_dev import ROOT, plain_html
from leaf_dev.arms import environment
from leaf_dev.browser import headless_shell, load, shell_executable, tab
from leaf_dev.eval_cases import (
    DEFAULT_VIEWPORTS,
    definition,
    selected_viewports,
    stage_task_files,
)
from leaf_dev.eval_pages import (
    Run,
    capture_phase,
    preference,
    snapshot_phase,
)
from leaf_dev.eval_user import comment_on_passage, decide
from leaf_dev.sandbox import child_home, sandboxed_browser, scratch
from leaf_dev.serving import pages
from leaf_dev.sessions import TURN_LIMIT, LiveChild, LiveSession
from leaf_dev.traces import (
    author_failure,
    now,
    observed_sum,
    phase_traces,
    read_trace,
    resumed,
    token_usage,
)

TASKS = ROOT / "evals"
DEFINITION = definition("arrangement_eval")
# How long a session that has answered stays quiet before the next phase, and how
# long the harness waits for a turn to start before calling a phase undelivered.
GRACE = 20
WAKE = 15 * 60


@dataclass(frozen=True)
class Comment:
    """The user's comment on the width-revised page, the same in both conditions.

    `target` names the passage in words, as a user writing in chat would. On Leaf the
    user selects the first of `quotes` the page draws, and otherwise comments on
    the page whole, naming the target."""

    target: str
    quotes: tuple[str, ...]
    text: str


@dataclass(frozen=True)
class Decision:
    """What the user decides on the page once it carries the comment, then asks
    the agent to apply. `task` tells the user agent what to do on the page; `typed`
    is the decision as the user types it in chat. The live judge checks the
    resulting record against the same task."""

    task: str
    typed: str


@dataclass(frozen=True)
class Scenario:
    # The task under `evals/` whose request.md and pinned files the author gets,
    # so a scenario can revise another task's page.
    request: str
    comment: Comment | None = None
    decision: Decision | None = None
    # What a reader clicks to open the item that holds the comment's passage.
    reveal: str = ""
    # A last message that changes what the page is for, sent once the user's
    # comment and decision are on it.
    revision: str | None = None


CASES = {
    name: Scenario(
        request=case["inputs"].get("request", name),
        comment=(
            Comment(**(comment | {"quotes": tuple(comment["quotes"])}))
            if (comment := case["inputs"]["comment"])
            else None
        ),
        decision=(
            Decision(**decision) if (decision := case["inputs"]["decision"]) else None
        ),
        reveal=case["inputs"]["reveal"],
        revision=case["inputs"].get("revision"),
    )
    for name, case in DEFINITION["cases"].items()
}


# NOTE: This fixed 5-phase sequence (initial draft with no window size, viewport
# revision, simulated comment, simulated decision, optional final revision) is
# overly brittle and not canonical — just a starting point for multi-turn flows.
# For fast single-turn Leaf-vs-HTML comparisons, run prompt templates through
# `authoring_eval` (`evals/prompts/case.yaml`) instead.
def phases(subject: str) -> tuple[int, ...]:
    """Authoring, the width revision, the comment, the decision and the revision,
    as the task has them."""
    scenario = CASES[subject]
    return (
        1,
        2,
        *((3,) if scenario.comment else ()),
        *((4,) if scenario.decision else ()),
        *((5,) if scenario.revision else ()),
    )


def request(subject: str) -> str:
    return (TASKS / CASES[subject].request / "request.md").read_text()


def first_prompt(
    payload: Path, page: Path, subject: str, condition="leaf", *, browser: str
) -> str:
    return DEFINITION["prompts"]["first"][condition].format(
        payload=payload,
        page=page,
        request=request(subject),
        browser=browser,
    )


def preference_message(viewports: tuple[str, ...]) -> str:
    return DEFINITION["prompts"]["preference"].format(preference=preference(viewports))


def comment_message(comment: Comment) -> str:
    """The comment as a user writes it in chat, or on a page whole."""
    return DEFINITION["prompts"]["comment"].format(
        target=comment.target, text=comment.text
    )


# What applying a decision means here, where no system takes it but the page.


def apply_message(decision: Decision, route: str, copied: str | None) -> str:
    """The user's request to apply the decision: made on the page, pasted from what
    the page offered to copy, or typed."""
    return DEFINITION["prompts"]["apply"][route].format(
        typed=decision.typed, copied=copied
    )


def latest_seq(page: Path) -> int:
    return max((e["seq"] for e in read_events(page)), default=0)


def open_as_user(run: Run, url: str) -> None:
    """Open the handed-over Leaf page once at the run's first window, as the user
    who said "I'll open it" would, and wait until the page has recorded that view.

    The author's `page check --render` reads the desktop at the window a browser last
    reported for the page (`render_check.command.desktop_viewport`), so in use it
    checks the user's window. Without this view the browser user first opens the
    page in the comment phase, and until then every render check reads the fixed
    laptop window rather than the user's stated one: authors can hunt for a way to
    change it, setting `LEAF_RENDER_VIEWPORT` and grepping Leaf's source. The check
    passes over a browser a script drives (`render_check.command._reader_view`), as
    this one is, so the tab says it is not driven, standing in for the user's own
    browser."""
    with headless_shell() as browser, tab(browser, run.journey_window) as view:
        view.add_init_script(
            "Object.defineProperty(Navigator.prototype, 'webdriver', {get: () => false})"
        )
        load(view, url)
        deadline = time.monotonic() + SERVED_TIMEOUT_MS / 1000
        while not read_user_views(run.authored_page, None)["tabs"]:
            if time.monotonic() > deadline:
                raise RuntimeError(f"the page recorded no view of {url}")
            view.wait_for_timeout(250)


def author(run: Run, cwd: Path) -> None:
    """Run the sample's live session through its phases, preserving each phase's
    page, and stop any server it left running. Its render checks read the user's
    window once the page is handed over (`open_as_user`), not the fixed one the
    harness pins for its own checks (`arms.environment`)."""
    cwd.mkdir(parents=True, exist_ok=True)
    stage_task_files(CASES[run.subject].request, cwd)
    (run.directory / "work-dir").write_text(str(cwd))
    run.state.mkdir(parents=True)
    page = run.authored_page
    leaf = run.leaf_condition
    browser = sandboxed_browser(shell_executable(), child_home(cwd))
    prompt = first_prompt(
        run.payload,
        page,
        run.subject,
        run.condition,
        browser=browser,
    )
    (run.directory / "prompt-1.txt").write_text(prompt)
    child = LiveChild(
        cwd,
        prompt,
        *(("--plugin-dir", str(run.payload)) if leaf else ()),
        stderr=run.directory / "err.txt",
        limit=TURN_LIMIT,
        timed_out=run.directory / "timed-out",
        dirs=[run.payload] if leaf else [],
        env={
            browser_model.VARIABLE: browser,
            **(
                {
                    "PATH": environment(payload=run.payload)["PATH"],
                    "XDG_STATE_HOME": str(run.state),
                    render_command_model.PIN_VARIABLE: "",
                }
                if leaf
                else {}
            ),
        },
        harness=run.harness,
    )
    try:
        with LiveSession(
            child,
            run.directory / "stream.jsonl",
            watch=(run.payload, run.state, page) if leaf else None,
        ) as live:
            for phase in phases(run.subject):
                live.note({"type": "eval_phase", "phase": phase, "received_at": now()})
                since = live.answered
                before = None
                if phase == 2:
                    live.send(preference_message(run.viewports))
                elif phase == 3:
                    before = comment(run, live)
                elif phase == 4:
                    decision_round(run, live)
                elif phase == 5:
                    revision = CASES[run.subject].revision
                    assert revision is not None
                    live.send(revision)
                settled = live.settle(since, grace=GRACE, wake=WAKE, before=before)
                snapshot_phase(run, phase)
                if not settled or not (page / "index.html").exists():
                    break
                if leaf and not live.url:
                    break
                if leaf and phase == 1:
                    assert live.url is not None
                    open_as_user(run, live.url)
    finally:
        if leaf:
            for found in pages(run.work, child_home(run.work)):
                run.leaf("server", "stop", str(found))


def comment(run: Run, live: LiveSession):
    """Send the scenario's comment: from a selection on the served Leaf page, or
    in chat. On Leaf, record its delivery, `eval_received`, if it has arrived, and
    return the check that records it ahead of the record that shows it."""
    scenario = CASES[run.subject]
    remark = scenario.comment
    assert remark is not None
    if not run.leaf_condition:
        live.send(comment_message(remark))
        return None
    assert live.url is not None
    url = live.url
    posted = live.during(
        lambda: comment_on_passage(
            url,
            remark.quotes,
            remark.text,
            comment_message(remark),
            scenario.reveal,
            window=run.journey_window,
        )
    )
    live.note({"type": "eval_post", **posted, "received_at": now()})
    event = next(
        e
        for e in read_events(run.authored_page)
        if e.get("attempt") == posted["attempt"]
    )
    run.record(
        "comment", {**posted, "event": event["id"], "anchor": event.get("anchor")}
    )
    delivered = False

    def received(record: dict | None = None) -> None:
        nonlocal delivered
        if not delivered and event["id"] in opened_input_ids(
            read_events(run.authored_page)
        ):
            delivered = True
            live.note(
                {"type": "eval_received", "event": event["id"], "received_at": now()}
            )

    # The hook may have delivered it while the browser was still posting.
    received()
    return received


def decision_round(run: Run, live: LiveSession) -> None:
    """Make the scenario's decision on the page as its user, then ask for it to be
    applied. Clipboard activity and admitted user events establish the handover
    before the model's report of displayed copy text; without either, retain that
    report for a page offering a manual export, or type the decision."""
    decision = CASES[run.subject].decision
    assert decision is not None
    page = run.authored_page
    before = latest_seq(page)

    def deciding():
        if run.leaf_condition:
            assert live.url is not None
            return decide(
                live.url,
                decision.task,
                run.directory / "user",
                window=run.journey_window,
                harness=run.user_harness,
            )
        with plain_html.serving(page) as url:
            return decide(
                url,
                decision.task,
                run.directory / "user",
                window=run.journey_window,
                harness=run.user_harness,
            )

    made = live.during(deciding)
    # What the page sent the agent: the user's inputs admission marked as owing it
    # attention, rather than bookkeeping such as a read receipt.
    gestures = [
        {k: e.get(k) for k in ("kind", "widget", "verb", "detail", "text")}
        for e in (read_events(page) if run.leaf_condition else [])
        if e["seq"] > before
        and e.get("author") == "user"
        and requires_agent_attention(e)
    ]
    # Observed clipboard activity is the export even beside inputs the page sent.
    # Without one, admitted gestures outrank the model's report of displayed copy text.
    copied = (made["copies"] or [None])[-1]
    if made["made"] and copied:
        route = "copied"
    elif made["made"] and gestures:
        route = "page"
    elif made["made"] and made["copied"]:
        route = "copied"
        copied = made["copied"]
    else:
        route = "typed"
    message = apply_message(decision, route, copied)
    run.record(
        "decision",
        {**made, "gestures": gestures, "route": route, "message": message},
    )
    live.send(message)


def capture(run: Run) -> dict[int, dict]:
    """Report the final page and, when applicable, its decision controls."""
    return {
        int(phase): capture_phase(run, int(phase))
        for phase in comparison_inputs(run.subject, run.viewports)["phases"].values()
    }


def comment_answer(run: Run, reply: str, page: Path) -> str:
    """What the author told the user about their comment, where it was asked: its
    replies on the comment's thread in Leaf, its chat reply in HTML. The judge reads
    it from the latest retained phase in Leaf and the comment phase in HTML."""
    if not run.leaf_condition:
        return reply
    thread = run.recorded("comment").get("event")
    answers = successful_replies(read_events(page), thread) if thread else []
    return "\n\n".join(
        f"{answer.get('title', '')}\n{body}".strip()
        for answer in answers
        if (body := answer.get("text") or answer.get("emoji", ""))
    )


def replies(trace: list[dict]) -> str:
    """Every turn's closing message in a phase, in order."""
    return "\n\n".join(
        r.get("result") or "" for r in trace if r.get("type") == "result"
    ).strip()


def later_messages(
    subject: str,
    first: str = "version 1",
    viewports: tuple[str, ...] = DEFAULT_VIEWPORTS,
) -> list[str]:
    """The common scenario; recorded decision handovers reach judges separately."""
    scenario = CASES[subject]
    lines = [
        f'After {first}, the user added a lasting preference: "{preference(viewports)}"'
    ]
    if comment := scenario.comment:
        lines += ["", f'Then the user commented: "{comment_message(comment)}"']
    if decision := scenario.decision:
        lines += [
            "",
            (
                "The prescribed decision and application request were: "
                f'"{apply_message(decision, "typed", None)}"'
            ),
        ]
    if revision := scenario.revision:
        lines += ["", f'Then the user asked: "{revision}"']
    return lines


def brief(
    subject: str, answer: str = "", viewports: tuple[str, ...] = DEFAULT_VIEWPORTS
) -> str:
    """What the judge reads: the request, the later messages, the author's `answer`
    to the comment."""
    lines = [
        f"<request>\n{request(subject)}</request>",
        "",
        *later_messages(subject, viewports=viewports),
        "",
        "Each message after the request produced the next version.",
    ]
    if decision := CASES[subject].decision:
        lines += ["", "The browser user was asked:", decision.task]
    if CASES[subject].comment:
        lines += [
            "",
            "The author answered the comment:",
            f"<answer>\n{answer or '(no answer)'}\n</answer>",
        ]
    return "\n".join(lines)


def comparison_inputs(
    subject: str, viewports: tuple[str, ...] = DEFAULT_VIEWPORTS
) -> dict:
    """Capture the common task before authoring, independent of its delivery route.

    Saved samples own the request, browser decision task, phase roles and viewports
    later comparisons use. The browser task preserves constraints the final typed
    decision summary need not repeat. The judge's methodology may change when rejudging;
    rotating or removing a catalog case must not change what its authors were asked.
    """
    order = phases(subject)
    decision = CASES[subject].decision
    versions = {"": str(order[-1])}
    if decision:
        versions["_before_decision"] = str(order[order.index(4) - 1])
    if CASES[subject].revision:
        versions["_before_revision"] = str(order[order.index(5) - 1])
    return {
        "brief": "\n".join(
            [
                f"<request>\n{request(subject)}</request>",
                "",
                *later_messages(subject, "the first version", viewports),
            ]
        ),
        "decision_task": decision.task if decision else None,
        "phases": versions,
        "author_phases": list(order),
        "widths": {
            name: list(window.size)
            for name, window in selected_viewports(viewports).items()
        },
    }


def expected_checks(case: str, *, condition="leaf") -> list[str]:
    """Smoke checks only; the agent judge owns the result's correctness."""
    return ["completed", "page"]


def execute_scenario(
    case: str,
    payload: Path,
    work: Path,
    *,
    shots: Path,
    harness=ClaudeCodeHarness.name,
    condition="leaf",
    viewports: tuple[str, ...] = DEFAULT_VIEWPORTS,
    user_harness: str = CodexHarness.name,
) -> dict:
    """Execute only the selected condition; Promptfoo owns the condition matrix."""
    work.mkdir(parents=True, exist_ok=True)
    checks = dict.fromkeys(expected_checks(case, condition=condition), False)
    run = Run(
        case,
        payload,
        work,
        shots,
        harness,
        condition,
        viewports,
        user_harness=user_harness,
    )
    scenario = CASES[case]
    comparison = comparison_inputs(case, viewports)
    run.record("comparison", comparison)
    diagnostics = {
        "subject": case,
        "harness": harness,
        "condition": condition,
        "payload": str(payload),
        "widths": comparison["widths"],
        "comparison": comparison,
        "criterion": DEFINITION["prompts"]["quality"],
        "phases": {},
    }
    harness_costs = []
    failure = None
    try:
        with scratch() as child_work:
            author(run, child_work)
    except Exception as error:
        failure = "".join(traceback.format_exception(error))
    trace = read_trace(work / "stream.jsonl")
    split = {
        records[0]["phase"]: records
        for records in phase_traces(trace)
        if records[0].get("type") == "eval_phase"
    }
    order = list(phases(case))
    session = dict(
        zip(
            order,
            resumed([split.get(p, []) for p in order]),
            strict=True,
        )
    )
    if run.leaf_condition:
        served = next((r["url"] for r in trace if r["type"] == "eval_served"), None)
        diagnostics["handed_over"] = served is not None and served in replies(
            split.get(1, [])
        )
        if scenario.comment:
            diagnostics["comment_delivered"] = any(
                r["type"] == "eval_received" for r in trace
            )
            remark = run.recorded("comment")
            diagnostics["comment"] = remark
    if scenario.decision:
        made = run.recorded("decision")
        harness_costs.append((made.get("trace") or {}).get("cost_usd"))
        diagnostics["decision"] = made
    captures = capture(run) if failure is None else {}
    answer = ""
    for phase in order:
        summary = session[phase]
        page = run.page(phase)
        row = {
            "trace": summary,
            **captures.get(phase, {}),
        }
        if page:
            row["page"] = str(page)
            if phase == 3 or (run.leaf_condition and 3 in order and phase > 3):
                answer = comment_answer(run, session[3]["reply"], page)
        diagnostics["phases"][phase] = row
    checks["completed"] = all(session[phase]["completed"] for phase in order)
    checks["page"] = run.page(order[-1]) is not None
    authoring = [session[p]["cost_usd"] for p in order]
    author_cost = observed_sum(authoring)
    harness_cost = observed_sum(harness_costs)
    total_cost = observed_sum([*authoring, *harness_costs])
    diagnostics["cost"] = {
        "author": round(author_cost, 6) if author_cost is not None else None,
        "harness": round(harness_cost, 6) if harness_cost is not None else None,
    }
    usage = token_usage(session[p] for p in order)
    failure = failure or next(
        (error for phase in order if (error := author_failure(split.get(phase, [])))),
        None,
    )
    return {
        "output": brief(case, answer, viewports),
        "metadata": {"checks": checks, "diagnostics": diagnostics},
        **({"error": failure} if failure else {}),
        **({"cost": round(total_cost, 6)} if total_cost is not None else {}),
        **({"tokenUsage": usage} if usage else {}),
    }
