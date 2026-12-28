"""Score the hosted agent's actual replies, including the progress messages users see.

The arm's `worker/server` owns the model, instructions and delivery. Each scenario
runs the arm's Bun website server against a one-page site manifest and a private login
home, posting questions and starting turns over its HTTP routes. The page's log holds
the replies and progress messages a visitor reads; the page's observations hold native
status and follower completion. Promptfoo judges meaning, while fixed checks require
completed exact-input replies. Each turn's time to completion joins the metadata as
`timings`, read from the server's own records.
"""

import json
import os
import subprocess
import time
import urllib.request
from pathlib import Path

from leaf_dev import ROOT
from leaf_dev.arms import environment, scrub_api_keys
from leaf_dev.eval_cases import definition
from leaf_dev.page_fixtures import copy_page_logs
from leaf_dev.page_io import read_events, read_observations, successful_replies
from leaf_dev.review_scenario import post
from leaf_dev.sandbox import (
    child_home,
    child_state,
    codex_home,
    codex_program,
    install_codex_plugin,
    scratch,
)
from leaf_dev.serving import build_source
from leaf_dev.sessions import TURN_LIMIT
from leaf_dev.website import (
    AGENT_START_PATH,
    HOSTED_PACKAGE,
    HOSTED_TURN_RECORDS,
    SITE_MANIFEST,
    WEBSITE_AGENT,
    hosted_model,
    logged,
    ready_origin,
    serve_site,
    serving,
)

CASES = {
    name: tuple(case["inputs"]["questions"])
    for name, case in definition("website_eval")["cases"].items()
    if case["inputs"]
}


def expected_checks(case: str, *, condition: str = "leaf") -> list[str]:
    return ["completed", "replied"]


def _write_single_page_manifest(site: Path) -> None:
    manifest = {
        "release": "0" * 64,
        "scope": "1.1",
        "drafts_format": "drafts",
        "routes": {"layer": [], "session": [], "files": []},
        "pages": {
            "/": {
                "directory": "page",
                "assets": f"/_leaf-release/{'0' * 64}/root",
                "kind": "example",
                "layer": "layer",
                "state": "/_leaf/state/root.json",
                "states": {},
                "revisions": [],
                "title": "Hosted eval page",
                "description": "Hosted agent reply evaluation.",
                "image": "/media/card.png",
            }
        },
    }
    target = site / SITE_MANIFEST
    target.parent.mkdir(parents=True, exist_ok=True)
    target.write_text(json.dumps(manifest), encoding="utf-8")


def _start_turn(origin: str, event_id: str) -> None:
    request = urllib.request.Request(
        f"{origin}{AGENT_START_PATH}",
        data=json.dumps({"event": event_id}).encode(),
        headers={"Content-Type": "application/json"},
    )
    with urllib.request.urlopen(request, timeout=60) as response:
        response.read()


def execute_scenario(
    case: str,
    payload: Path,
    work: Path,
    *,
    harness: str = "codex",
    condition: str = "leaf",
) -> dict:
    """Run the arm's hosted server against the local login and a seeded page."""
    with scratch() as cwd:
        home, state = child_home(cwd), child_state(cwd)
        site = cwd / "site"
        page = site / "page"
        build_source(
            payload,
            state,
            ROOT / "evals/website-replies/page.html",
            page,
            os.path.relpath(payload / HOSTED_PACKAGE, ROOT),
        )
        _write_single_page_manifest(site)
        config = codex_home(
            home / ".codex", (payload / "worker/codex-config.toml").read_text()
        )
        env = scrub_api_keys(
            environment(
                HOME=str(home),
                CODEX_HOME=str(config),
                XDG_STATE_HOME=str(state),
                LEAF_SITE_ROOT=str(site),
                LEAF_AGENT=WEBSITE_AGENT,
            )
        )
        env.pop("UV_PROJECT_ENVIRONMENT", None)
        env.pop("VIRTUAL_ENV", None)
        install_codex_plugin(codex_program(), payload, cwd=cwd, env=env)

        model = hosted_model(payload)
        before = (page / "index.html").read_text()
        leaf_bin = payload / "bin" / "leaf"
        (work / "runtime.json").write_text(
            json.dumps(
                {
                    "server": str(payload / "worker" / "server" / "main.ts"),
                    "leaf_command": str(leaf_bin),
                    "leaf_root": subprocess.run(
                        [str(leaf_bin), "--root"],
                        text=True,
                        capture_output=True,
                        check=True,
                    ).stdout.strip()
                    if leaf_bin.is_file()
                    else str(payload),
                },
                indent=2,
            )
            + "\n"
        )

        adapter_log = work / "adapter.log"
        replies: list[dict] = []
        inputs: list[str] = []
        try:
            with (
                logged(adapter_log) as log_output,
                serving(
                    [*serve_site(payload), "--port", "0", "--site-root", str(site)],
                    log_output,
                    lambda: ready_origin(
                        adapter_log, "container_http_ready", "/health"
                    ),
                    30,
                    cwd=payload,
                    env=env,
                ) as origin,
            ):
                for number, question in enumerate(CASES[case]):
                    event = post(origin, f"website-{number}", question)
                    inputs.append(event)
                    _start_turn(origin, event)
                    deadline = time.monotonic() + TURN_LIMIT
                    while not any(
                        record["type"] == HOSTED_TURN_RECORDS["following"]
                        and record.get("eventId") == event
                        for record in read_observations(page)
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
            copy_page_logs(page, work)

        records = [
            record
            for record in read_observations(page)
            if record.get("eventId") in inputs
        ]
        ended = {
            record["turnId"]: record["completed"]
            for record in records
            if record["type"] == HOSTED_TURN_RECORDS["following"]
        }
        statuses = [
            record["status"]
            for record in records
            if record["type"] == HOSTED_TURN_RECORDS["terminal"]
            and ended.get(record["turnId"])
        ]
        progress = [
            {"text": event.get("text")}
            for event in read_events(page)
            if event["kind"] == "reply"
            and event.get("ephemeral")
            and event.get("start", {}).get("item") in inputs
        ]
        output = {
            "model": model,
            "turns": replies,
            "progress": progress,
            "page": {"before": before, "after": (page / "index.html").read_text()},
        }
        result = {
            "output": json.dumps(output),
            "metadata": {
                "model": model,
                "checks": grade(case, replies, statuses),
                "timings": turn_timings(adapter_log),
            },
        }
        (work / "result.json").write_text(json.dumps(result, indent=2) + "\n")
        return result


def turn_timings(log: Path) -> list[dict]:
    """Each hosted turn's time to completion in milliseconds from its start, read
    from the server's own records (`HostedTurn`)."""
    turns: dict[str, dict] = {}
    if not log.is_file():
        return []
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


def grade(case: str, turns: list[dict], statuses: list[str]) -> dict[str, bool]:
    """Partial execution and failure answers cannot establish successful replies."""
    count = len(CASES[case])
    return {
        "completed": len(turns) == count
        and len(statuses) == count
        and all(status == "completed" for status in statuses),
        "replied": len(turns) == count
        and all(len(turn["replies"]) == 1 for turn in turns),
    }
