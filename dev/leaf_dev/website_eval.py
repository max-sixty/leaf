"""Score the hosted agent's actual replies, including the progress lines users see.

The arm's WebsiteCodexHarness owns the model, instructions and delivery. A subprocess
imports it normally from the arm's worker directory, with a private login home. The
page's log holds the replies and progress lines the agent posted; the adapter's
private page diagnostics hold native status and follower completion. The evaluator
reads both without replacing the adapter's classes or lifecycle.
Promptfoo judges meaning, while fixed checks require completed exact-input replies.
Each turn's time to completion joins the metadata as `timings`, read from the
adapter's own records.
No Worker, browser or page-authoring task is needed for these response evals.
"""

import json
import os
import signal
import subprocess
import sys
import time
from pathlib import Path

from leaf_dev import ROOT
from leaf_dev.arms import arm_python, environment
from leaf_dev.eval_cases import definition
from leaf_dev.sandbox import (
    child_home,
    child_state,
    codex_home,
    codex_program,
    install_codex_plugin,
    scratch,
)
from leaf_dev.serving import build_source, serving, terminated
from leaf_dev.sessions import TURN_LIMIT

CASES = {
    name: tuple(case["inputs"]["questions"])
    for name, case in definition("website_eval")["cases"].items()
    if case["inputs"]
}


def expected_checks(case: str, *, condition: str = "leaf") -> list[str]:
    return ["completed", "replied", "page-unchanged"]


def execute_scenario(
    case: str,
    payload: Path,
    work: Path,
    *,
    harness: str = "codex",
    condition: str = "leaf",
) -> dict:
    """Run the arm's hosted adapter against the local login and a seeded page."""
    with scratch() as cwd:
        home, state, page = child_home(cwd), child_state(cwd), cwd / "page"
        build_source(payload, state, ROOT / "evals/website-replies/page.html", page)
        config = codex_home(
            home / ".codex", (payload / "worker/codex-config.toml").read_text()
        )
        env = environment(
            HOME=str(home),
            CODEX_HOME=str(config),
            XDG_STATE_HOME=str(state),
            LEAF_SITE_ROOT=str(page),
        )
        for key in (
            "OPENAI_API_KEY",
            "CODEX_API_KEY",
            "ANTHROPIC_API_KEY",
            "UV_PROJECT_ENVIRONMENT",
            "VIRTUAL_ENV",
        ):
            env.pop(key, None)
        install_codex_plugin(codex_program(), payload, cwd=cwd, env=env)
        with (
            serving(payload, state, page) as url,
            (work / "adapter.log").open("w") as log,
            subprocess.Popen(
                [
                    *arm_python(payload, dev=ROOT / "dev"),
                    "-m",
                    "leaf_dev.website_eval",
                ],
                stdin=subprocess.PIPE,
                text=True,
                stdout=log,
                stderr=subprocess.STDOUT,
                cwd=payload / "worker",
                env=env,
            ) as child,
        ):
            try:
                child.communicate(
                    json.dumps(
                        {
                            "case": case,
                            "page": str(page),
                            "url": url,
                            "work": str(work),
                        }
                    ),
                    timeout=TURN_LIMIT * len(CASES[case]) + 30,
                )
            finally:
                if child.poll() is None:
                    child.terminate()
                    child.wait()
            if child.returncode:
                raise subprocess.CalledProcessError(child.returncode, child.args)

        result = json.loads((work / "result.json").read_text())
        result["metadata"]["timings"] = turn_timings(work / "adapter.log")
        return result


def turn_timings(log: Path) -> list[dict]:
    """Each hosted turn's time to completion in milliseconds from its start, read
    from the adapter's own records (`HostedTurn.commit`)."""
    turns: dict[str, dict] = {}
    for line in log.read_text().splitlines():
        if not line.startswith('{"component":"leaf-agent"'):
            continue
        record = json.loads(line)
        if record["event"] != "turn_stream_completed":
            continue
        turns[record["turnId"]] = {
            "turn": record["turnId"],
            "completed_ms": record["durationMs"],
        }
    return list(turns.values())


def grade(
    case: str, turns: list[dict], statuses: list[str], *, unchanged: bool
) -> dict[str, bool]:
    """Partial execution and failure receipts cannot establish successful replies."""
    count = len(CASES[case])
    return {
        "completed": len(turns) == count
        and len(statuses) == count
        and all(status == "completed" for status in statuses),
        "replied": len(turns) == count
        and all(len(turn["replies"]) == 1 for turn in turns),
        "page-unchanged": unchanged,
    }


def run_hosted() -> None:
    """The isolated child, importing the arm's production hosted implementation."""
    from leaf import __file__ as leaf_source
    from leaf.agents.thread import successful_replies
    from leaf.log.event_log import read_events
    from leaf.log.interaction_log import read_interactions
    from leaf_dev.review_scenario import post
    from leaf_website import server as website_server

    try:
        kinds = website_server.HOSTED_TURN_RECORDS
    except AttributeError as error:
        raise RuntimeError(
            "This arm does not produce hosted-turn diagnostics; it cannot run the "
            "hosted reply experiment. Select an arm with producer-owned evidence."
        ) from error
    request = json.load(sys.stdin)
    os.environ.setdefault("LEAF_AGENT", website_server.WEBSITE_AGENT)
    page, work = Path(request["page"]), Path(request["work"])
    original = (page / "index.html").read_bytes()
    (work / "runtime.json").write_text(
        json.dumps(
            {
                "python": sys.executable,
                "leaf": leaf_source,
                "website": website_server.__file__,
                "leaf_command": website_server.LEAF_COMMAND,
                "leaf_root": subprocess.run(
                    [website_server.LEAF_COMMAND, "--root"],
                    text=True,
                    capture_output=True,
                    check=True,
                ).stdout.strip(),
            },
            indent=2,
        )
        + "\n"
    )
    replies, inputs = [], []
    agent = website_server.WebsiteCodexHarness(log_path=work / "codex.log")
    signal.signal(signal.SIGTERM, terminated)
    try:
        for number, question in enumerate(CASES[request["case"]]):
            event = post(request["url"], f"website-{number}", question)
            inputs.append(event)
            agent.attach(page, event)
            deadline = time.monotonic() + TURN_LIMIT
            while not any(
                record["type"] == kinds["following"] and record.get("eventId") == event
                for record in read_interactions(page)
            ):
                if time.monotonic() >= deadline:
                    break
                time.sleep(0.1)
            else:
                replies.append(
                    {
                        "question": question,
                        "replies": successful_replies(read_events(page), event),
                    }
                )
                continue
            # A timeout remains incomplete evidence for the fixed grade.
            break
    finally:
        agent.close()
        (work / "events.jsonl").write_text((page / "events.jsonl").read_text())
    records = [
        record for record in read_interactions(page) if record.get("eventId") in inputs
    ]
    (work / "observations.jsonl").write_text((page / "observations.jsonl").read_text())
    ended = {
        record["turnId"]: record["completed"]
        for record in records
        if record["type"] == kinds["following"]
    }
    statuses = [
        record["status"]
        for record in records
        if record["type"] == kinds["terminal"] and ended.get(record["turnId"])
    ]
    # The progress lines the agent posted for each input (`--ephemeral`), each
    # carrying the input it took in hand (`thread.post_reply`).
    progress = [
        {"text": event.get("text")}
        for event in read_events(page)
        if event["kind"] == "reply"
        and event.get("ephemeral")
        and event.get("start", {}).get("item") in inputs
    ]
    output = {
        "model": website_server.HOSTED_MODEL,
        "turns": replies,
        "progress": progress,
    }
    response = {
        "output": json.dumps(output),
        "metadata": {
            "model": website_server.HOSTED_MODEL,
            "checks": grade(
                request["case"],
                replies,
                statuses,
                unchanged=original == (page / "index.html").read_bytes(),
            ),
        },
    }
    (work / "result.json").write_text(json.dumps(response, indent=2) + "\n")


if __name__ == "__main__":
    run_hosted()
