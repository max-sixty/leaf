"""Delivery trajectories on the shared live eval session.

The YAML owns scenarios and comments; the repair fixture owns its result check.
All cases use LiveSession and the response-times query. A fixed observation window
keeps unanswered inputs in the evidence; latency is diagnostic, not a pass threshold.
Promptfoo owns arms, repetitions and reports. Native traces belong to LiveSession.
"""

import json
import random
import shutil
import subprocess
import time
from datetime import UTC, datetime, timedelta
from pathlib import Path

from leaf_dev import ROOT
from leaf_dev.arms import run_leaf
from leaf_dev.eval_cases import definition
from leaf_dev.page_fixtures import copy_page_logs
from leaf_dev.page_io import CLAUDE_CODE, read_events, successful_replies
from leaf_dev.review_scenario import prepare
from leaf_dev.sandbox import child_state, scratch
from leaf_dev.serving import PageClient
from leaf_dev.sessions import LiveChild, LiveSession
from leaf_dev.traces import read_trace, token_usage, trace_summary

DEFINITION = definition("delivery_eval")
CASES = DEFINITION["cases"]


def ci_log(spec: dict) -> str:
    """A CI log of `spec`'s passing tests with its one failure among them, the same on
    every run, so every arm reads the same comment."""
    rng = random.Random(0)
    start = at = datetime(2026, 1, 1, 2, 14, tzinfo=UTC)
    rows = []
    for n in range(spec["passed"] + 1):
        at += timedelta(seconds=rng.randint(1, 5))
        result = (
            spec["failure"]
            if n == spec["failed_after"]
            else f"PASS tests/test_{rng.choice(spec['modules'])}.py"
            f"::test_{rng.choice(spec['tests'])}[{rng.choice(['sqlite', 'postgres'])}]"
            f" {rng.uniform(0.05, 4):.2f}s"
        )
        rows.append(f"{at:%H:%M:%S} {result}")
    elapsed = (at - start).total_seconds()
    return "\n".join(
        [*rows, f"== {spec['passed']} passed, 1 failed in {elapsed:.1f}s =="]
    )


def comments(case: str) -> list[dict]:
    inputs = CASES[case]["inputs"]
    if inputs.get("workload"):
        return DEFINITION["workload"]["comments"]
    log = ci_log(inputs["ci_log"])
    return [
        dict(comment, name=str(n), text=comment["text"].replace("{ci_log}", log))
        for n, comment in enumerate(inputs["comments"], 1)
    ]


def expected_checks(case: str, *, condition: str = "leaf") -> list[str]:
    return [
        "injected",
        *[f"replied-{comment['name']}" for comment in comments(case)],
        *[f"reached-{c['name']}" for c in comments(case) if "during" in c],
        *(["task-correct"] if CASES[case]["inputs"].get("workload") else []),
    ]


def operation_times(task: Path) -> dict[str, float]:
    """When the workload fixture first logged each operation."""
    log = task / "operations.jsonl"
    rows = map(json.loads, log.read_text().splitlines()) if log.exists() else ()
    times: dict[str, float] = {}
    for row in rows:
        times.setdefault(row["operation"], row["at"])
    return times


def capture_measurements(page: Path, injections: list[dict], until: datetime) -> dict:
    """The scenario's exact inputs, as `leaf-dev logs response-times` times them."""
    report = json.loads(
        subprocess.run(
            [
                str(ROOT / "dev" / "leaf-dev"),
                *("logs", "response-times", str(page), "--json"),
                *("--until", until.isoformat()),
            ],
            check=True,
            capture_output=True,
            text=True,
        ).stdout
    )
    ids = {row["input_id"] for row in injections}
    recorded = {row["input_id"]: row for row in report["samples"]}
    return {
        "observed_until": until.isoformat(),
        "samples": [
            recorded.get(
                row["input_id"],
                {"input_id": row["input_id"], "milestones": {}, "observed_for_s": None},
            )
            for row in injections
        ],
        "unrecorded_inputs": sorted(ids - recorded.keys()),
        "first_reply": report["summary"]["first_reply"],
        "answered": report["summary"]["answered"],
    }


def execute_scenario(
    case: str,
    payload: Path,
    work: Path,
    *,
    harness: str = CLAUDE_CODE,
    condition: str = "leaf",
) -> dict:
    moves = comments(case)
    workload = DEFINITION["workload"] if CASES[case]["inputs"].get("workload") else None
    observation = DEFINITION["observation_seconds"]
    checks = dict.fromkeys(expected_checks(case), False)
    diagnostics, texts, injections = {}, {}, []
    with scratch() as cwd:
        state = child_state(cwd)
        page = cwd / "page"
        prepare(payload, state, page)
        if workload:
            source = ROOT / "evals" / workload["fixture"]
            shutil.copytree(source, cwd / "suite_lab")
        cutoff = datetime.now(UTC)
        try:
            with LiveSession(
                LiveChild(
                    cwd,
                    DEFINITION["prompts"]["initial"],
                    "--plugin-dir",
                    str(payload),
                    stderr=work / "stderr.txt",
                    limit=300 + observation,
                    timed_out=work / "timed-out",
                    dirs=[payload],
                    env={"XDG_STATE_HOME": str(state)},
                    harness=harness,
                ),
                work / "stream.jsonl",
                watch=(payload, state, page),
            ) as live:
                try:
                    preparing = True
                    started = None
                    setup_deadline = time.monotonic() + 300
                    for record in live.records(idle=0.1):
                        if started is None and time.monotonic() >= setup_deadline:
                            raise TimeoutError(
                                "The scenario never reached its injection condition"
                            )
                        if not live.url:
                            continue
                        if workload and preparing:
                            if record and record.get("type") == "result":
                                live.send(workload["prompt"])
                                preparing = False
                            continue
                        if started is None:
                            ready = (
                                (cwd / "suite_lab/operations.jsonl").exists()
                                if workload
                                else live.running or live.answered > 0
                            )
                            if not ready:
                                continue
                            started = time.monotonic()
                            cutoff = datetime.now(UTC) + timedelta(seconds=observation)
                        elapsed = time.monotonic() - started
                        if elapsed >= observation:
                            break
                        if len(injections) == len(moves):
                            continue
                        move = moves[len(injections)]
                        ready = (
                            (
                                move["during"][0] in operation_times(cwd / "suite_lab")
                                if "during" in move
                                else elapsed >= move["after_seconds"]
                            )
                            if workload
                            else not live.running
                            and time.monotonic() - live.heard >= 3
                            and (
                                not injections
                                or successful_replies(
                                    read_events(page), injections[-1]["input_id"]
                                )
                            )
                        )
                        if not ready:
                            continue
                        # The log admits a retry key of 16 to 128 characters, and a
                        # comment's name may be a single character.
                        event = PageClient(live.url).post(
                            {
                                "kind": "comment",
                                "attempt": f"delivery-eval-comment-{move['name']}",
                                "text": move["text"],
                                **(
                                    {"anchor": move["anchor"]}
                                    if "anchor" in move
                                    else {}
                                ),
                            }
                        )
                        injection = {
                            "name": move["name"],
                            "input_id": event["id"],
                            "turn_active": live.running,
                        }
                        injections.append(injection)
                        live.note(
                            {
                                "type": "eval_post",
                                **injection,
                                "received_at": event["ts"],
                            }
                        )
                finally:
                    cutoff = min(cutoff, datetime.now(UTC))
                    shutil.copy(page / "index.html", work / "index.html")
                    texts["page"] = (work / "index.html").read_text()
                    if workload:
                        shutil.copytree(cwd / "suite_lab", work / "task")
                        diagnostics["task_snapshot_at"] = datetime.now(UTC).isoformat()
        except BaseException as error:
            diagnostics["error"] = f"{type(error).__name__}: {error}"
            raise
        finally:
            try:
                diagnostics["injections"] = injections
                diagnostics["timings"] = capture_measurements(page, injections, cutoff)
                checks["injected"] = len(injections) == len(moves) and all(
                    workload is not None or not row["turn_active"] for row in injections
                )
                events = [
                    e
                    for e in read_events(page)
                    if datetime.fromisoformat(e["ts"]) <= cutoff
                ]
                opened = {
                    sample["input_id"]: sample["milestones"].get("opened")
                    for sample in diagnostics["timings"]["samples"]
                }
                for row, move in zip(injections, moves, strict=False):
                    replies = successful_replies(events, row["input_id"])
                    texts[row["name"]] = "\n\n".join(
                        body
                        for reply in replies
                        if (body := reply.get("text") or reply.get("emoji", ""))
                    )
                    checks[f"replied-{row['name']}"] = bool(replies)
                    if "during" in move:
                        # The agent took the comment before the operation it was
                        # posted during had ended.
                        ended = operation_times(work / "task").get(move["during"][1])
                        at = opened[row["input_id"]]
                        checks[f"reached-{row['name']}"] = at is not None and (
                            ended is None
                            or datetime.fromisoformat(at["at"]).timestamp() < ended
                        )
                copy_page_logs(page, work)
                if workload:
                    checked = subprocess.run(
                        [
                            "python3",
                            str(source.parent / "check.py"),
                            str(work / "task"),
                            str(cutoff.timestamp()),
                        ],
                        capture_output=True,
                        text=True,
                        timeout=10,
                        check=False,
                    )
                    checks["task-correct"] = checked.returncode == 0
                    diagnostics["task_result"] = {
                        "exit_code": checked.returncode,
                        "stdout": checked.stdout,
                        "stderr": checked.stderr,
                    }
            finally:
                (work / "diagnostics.json").write_text(
                    json.dumps(diagnostics, indent=2)
                )
                run_leaf(payload, state, "server", "stop", str(page))
    summary = trace_summary(read_trace(work / "stream.jsonl"))
    usage = token_usage([summary])
    return {
        "output": json.dumps(texts),
        **({"cost": summary["cost_usd"]} if summary["cost_usd"] is not None else {}),
        **({"tokenUsage": usage} if usage else {}),
        "metadata": {"checks": checks, "diagnostics": diagnostics, "texts": texts},
    }
