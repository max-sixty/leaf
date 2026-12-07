"""Tests for `leaf session-review` and harness transcript path lookup."""

from __future__ import annotations

import json
import os
from datetime import UTC, datetime
from pathlib import Path

from click.testing import CliRunner

from leaf.agents.delivery import DELIVERY, READ_BYTES, reader_envelope
from leaf.base.claims import CLAIM
from leaf.base.harnesses.antigravity import AntigravityHarness
from leaf.base.harnesses.claude_code import ClaudeCodeHarness
from leaf.base.harnesses.codex import CodexHarness
from leaf.base.harnesses.pi import PiHarness
from leaf.base.schema import PREVIEW_FILE
from leaf.base.service import PREVIEW
from leaf.base.state import state_home
from leaf.commands.cli import cli
from leaf.commands.session_review import review_sessions
from leaf.log.event_log import jsonl_line


def _write_jsonl(path: Path, rows: list[dict]) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_text("".join(json.dumps(row) + "\n" for row in rows), encoding="utf-8")


def _touch_page(page_dir: Path, events: list[dict], obs: list[dict]) -> None:
    page_dir.mkdir(parents=True, exist_ok=True)
    (page_dir / "index.html").write_text("<!doctype html><p>hi</p>", encoding="utf-8")
    _write_jsonl(page_dir / "events.jsonl", events)
    if obs:
        _write_jsonl(page_dir / "observations.jsonl", obs)


def test_review_sessions_summarizes_leaf_state_and_links_transcripts(
    tmp_path: Path, monkeypatch
):
    state_dir = state_home().resolve()
    pages_dir = state_dir / "pages"
    deliveries_dir = state_dir / "deliveries"
    claude_cfg = tmp_path / "claude"
    monkeypatch.setenv("CLAUDE_CONFIG_DIR", str(claude_cfg))

    sid = "11111111-2222-3333-4444-555555555555"
    old_sid = "99999999-2222-3333-4444-555555555555"
    transcript = claude_cfg / "projects" / "demo" / f"{sid}.jsonl"
    transcript.parent.mkdir(parents=True, exist_ok=True)
    transcript.write_text('{"type":"user"}\n', encoding="utf-8")

    offer = {
        "source": "cli",
        "type": "hook_delivery",
        "observation": "attempt-1",
        "ts": "2026-12-01T10:02:08+00:00",
        "session": sid,
        "harness": "claude-code",
        "delivery": "d100000000000001",
        "candidateBytes": 500,
        "contextBytes": 125,
        "route": "pointer",
        "reason": "deadline",
    }
    refused_command = {
        "source": "cli",
        "ts": "2026-12-01T10:01:40+00:00",
        "started": "2026-12-01T10:01:39+00:00",
        "type": "leaf_command",
        "command": "task start",
        "observation": "one-command",
        "exitCode": 1,
        "stdoutBytes": 123,
        "findingCodes": ["unowed-start"],
        "durationMs": 42.0,
        "session": sid,
        "refused": "'a1b2c3d4' is not an open to-do",
        "context": {"harness": "claude-code"},
    }
    engaged = pages_dir / "engaged-page"
    _touch_page(
        engaged,
        events=[
            {
                "id": "m0",
                "seq": 1,
                "ts": "2026-11-01T10:00:00+00:00",
                "kind": "comment",
                "author": "user",
                "attention": True,
                "text": "Old comment",
            },
            {
                "id": "r0",
                "seq": 2,
                "ts": "2026-11-01T10:00:30+00:00",
                "kind": "reply",
                "author": "agent",
                "parent": "m0",
                "responds": "m0",
                "text": "Old reply",
                "session": old_sid,
                "context": {"harness": "claude-code"},
            },
            {
                "id": "m1",
                "seq": 3,
                "ts": "2026-12-01T10:00:00+00:00",
                "kind": "comment",
                "author": "user",
                "attention": True,
                "text": "Change this",
                "about": "design",
                "drawing": {"file": "media/sketch.png"},
            },
            {
                "id": "p1",
                "seq": 4,
                "ts": "2026-12-01T10:01:30+00:00",
                "kind": "pickup",
                "author": "agent",
                "phase": "opened",
                "events": ["m1"],
                "session": sid,
                "context": {"harness": "claude-code"},
            },
            {
                "id": "r1",
                "seq": 5,
                "ts": "2026-12-01T10:02:00+00:00",
                "kind": "reply",
                "author": "agent",
                "parent": "m1",
                "responds": "m1",
                "text": "Done",
                "session": sid,
                "context": {"harness": "claude-code"},
            },
            {
                "id": "u1",
                "seq": 6,
                "ts": "2026-12-01T10:02:10+00:00",
                "kind": "undo",
                "author": "user",
                "undoes": "m1",
            },
            {
                "id": "re1",
                "seq": 7,
                "ts": "2026-12-01T10:02:20+00:00",
                "kind": "reanchor",
                "author": "page",
                "thread": "m1",
                "anchor": None,
            },
            {
                "id": "err1",
                "seq": 8,
                "ts": "2026-12-01T10:02:25+00:00",
                "kind": "error",
                "author": "page",
                "message": "boom",
            },
        ],
        obs=[
            offer,
            {
                **offer,
                "observation": "attempt-2",
                "route": "inline",
                "contextBytes": 500,
            },
            {
                "source": "client",
                "session": "tab-human",
                "page": "/",
                "sequence": 1,
                "ts": "2026-12-01T10:00:00+00:00",
                "type": "session_start",
                "userAgent": "Mozilla/5.0 Chrome/130",
            },
            refused_command,
            {
                "source": "cli",
                "ts": "2026-12-01T10:02:05+00:00",
                "type": "turn_end_check",
                "run": "check:10:02:05",
                "session": sid,
                "asks": [],
                "findings": [],
                "elapsedMs": 1200,
                "usage": {"input_tokens": 5000, "output_tokens": 50},
            },
            {
                "source": "cli",
                "ts": "2026-12-01T10:02:15+00:00",
                "type": "turn_end_check",
                "run": "check:10:02:15",
                "session": sid,
                "wrote": ["ask-1"],
                "elapsedMs": 1800,
                "usage": {"input_tokens": 6000, "output_tokens": 120},
                "writer": {"usage": {"input_tokens": 2000, "output_tokens": 400}},
            },
            {
                "source": "cli",
                "ts": "2026-12-01T10:02:20+00:00",
                "type": "turn_end_check",
                "run": "check:10:02:20",
                "session": sid,
                "error": "boom",
                "elapsedMs": 900,
            },
            {
                "source": "cli",
                "ts": "2026-12-01T10:02:30+00:00",
                "type": "watch",
                "session": sid,
                "started": "2026-12-01T10:00:00+00:00",
                "ended": "woke",
            },
        ],
    )

    _touch_page(
        pages_dir / "read-only-page",
        events=[],
        obs=[
            {
                "source": "client",
                "session": "tab-read",
                "page": "/",
                "sequence": 1,
                "ts": "2026-12-01T11:00:00+00:00",
                "type": "session_start",
                "userAgent": "Mozilla/5.0 Safari/605",
            },
            {
                "source": "client",
                "session": "tab-read",
                "page": "/",
                "sequence": 2,
                "ts": "2026-12-01T11:00:05+00:00",
                "type": "wheel",
            },
        ],
    )

    _touch_page(
        pages_dir / "unopened-page",
        events=[],
        obs=[
            offer,
            refused_command,
            {
                "source": "client",
                "session": "tab-bot",
                "page": "/",
                "sequence": 1,
                "ts": "2026-12-01T12:00:00+00:00",
                "type": "session_start",
                "userAgent": "HeadlessChrome/130",
            },
            {
                "source": "cli",
                "ts": "2026-12-01T12:00:01+00:00",
                "started": "2026-12-01T12:00:00+00:00",
                "type": "leaf_command",
                "command": "page check",
                "durationMs": 100.0,
                "session": sid,
                "context": {"harness": "claude-code"},
            },
        ],
    )

    preview = pages_dir / "preview-page"
    _touch_page(preview, events=[], obs=[])
    PREVIEW.write(
        preview / PREVIEW_FILE,
        {
            "example": "demo",
            "checkout": "base",
            "interaction": "user",
            "started": "2026-12-01T10:00:00Z",
            "input": {"source": "a" * 64, "authored": "b" * 64},
        },
    )

    deliveries_dir.mkdir(parents=True, exist_ok=True)
    assert ClaudeCodeHarness.hook_context_bytes is not None
    big_text = "x" * (ClaudeCodeHarness.hook_context_bytes + 500)
    in_window_ts = datetime(2026, 12, 1, 10, 1, tzinfo=UTC).timestamp()
    after_until_ts = datetime(2026, 12, 3, 10, 0, tzinfo=UTC).timestamp()
    real_delivery = {
        "id": "d100000000000001",
        "created_at": in_window_ts,
        "acknowledge": None,
        "batches": [
            {
                "page": str(engaged.resolve()),
                "claim": sid,
                "through_seq": 3,
                "events": [
                    {
                        "id": "m1",
                        "seq": 3,
                        "ts": "2026-12-01T10:00:00+00:00",
                        "kind": "comment",
                        "author": "user",
                        "revision": 1,
                        "attention": True,
                        "anchor": {"section": "intro"},
                        "text": big_text,
                        "subject": {"kind": "thread", "id": "m1"},
                        "threads": ["m1"],
                        "handling": [],
                    }
                ],
                "threads": [
                    {
                        "id": "m1",
                        "title": None,
                        "anchor": None,
                        "resolved": None,
                        "elided": {"messages": 3, "actions": 0},
                        "messages": [],
                        "summaries": [],
                        "actions": [],
                    }
                ],
                "handling": {},
            }
        ],
    }
    DELIVERY.write(deliveries_dir / "d100000000000001.json", real_delivery)
    DELIVERY.write(
        deliveries_dir / "d200000000000002.json",
        {
            "id": "d200000000000002",
            "created_at": in_window_ts,
            "acknowledge": None,
            "batches": [
                {
                    "page": str(preview.resolve()),
                    "claim": sid,
                    "through_seq": 1,
                    "events": [],
                    "threads": [],
                    "handling": {},
                }
            ],
        },
    )
    DELIVERY.write(
        deliveries_dir / "d300000000000003.json",
        {
            "id": "d300000000000003",
            "created_at": after_until_ts,
            "acknowledge": None,
            "batches": [
                {
                    "page": str(engaged.resolve()),
                    "claim": sid,
                    "through_seq": 3,
                    "events": [],
                    "threads": [],
                    "handling": {},
                }
            ],
        },
    )

    since = datetime(2026, 12, 1, 0, 0, tzinfo=UTC)
    until = datetime(2026, 12, 2, 0, 0, tzinfo=UTC)
    report = review_sessions(since=since, until=until)

    assert report["exclusions"]["preview_pages"] == 1
    assert report["exclusions"]["headless_browser_sessions"] == 1
    assert report["exclusions"]["excluded_deliveries"] == 1
    assert report["pages"]["active"] == 3
    assert (
        report["pages"]["engaged"],
        report["pages"]["read_only"],
        report["pages"]["unopened"],
    ) == (1, 1, 1)
    assert report["pages"]["totals"]["undos"] == 1
    assert report["pages"]["totals"]["design_comments"] == 1
    assert report["pages"]["totals"]["drawings"] == 1
    assert report["pages"]["totals"]["detached_reanchors"] == 1
    assert report["pages"]["totals"]["page_errors"] == 1
    assert report["pages"]["watch_endings"] == {"woke": 1}

    by_slug = {Path(p["page"]).name: p for p in report["pages"]["list"]}
    assert by_slug["read-only-page"]["human_visits"] == 1
    assert by_slug["engaged-page"]["max_opened_s"] == 90.0

    assert report["timings"]["inputs"] == 1
    assert report["timings"]["opened_s"]["p50"] == 90.0
    assert report["timings"]["answered_s"]["p50"] == 120.0
    assert report["timings"]["by_harness"]["claude-code"]["inputs"] == 1

    assert report["cli"]["total_runs"] == 2
    assert report["cli"]["total_refused"] == 1
    by_cmd = {row["command"]: row for row in report["cli"]["by_command"]}
    assert by_cmd["task start"]["refused"] == 1
    assert by_cmd["task start"]["exit_codes"] == {"1": 1}
    assert by_cmd["task start"]["stdout_bytes"]["observed"] == 1
    assert by_cmd["task start"]["stdout_bytes"]["max"] == 123
    assert by_cmd["task start"]["finding_codes"] == {"unowed-start": 1}
    assert by_cmd["page check"]["stdout_bytes"]["missing"] == 1
    assert by_cmd["task start"]["refused_by_harness"] == {"claude-code": 1}
    assert (
        by_cmd["task start"]["refusal_samples"][0]["refusal"]
        == "'a1b2c3d4' is not an open to-do"
    )

    assert report["automation"]["turn_end_check"]["counts"] == {
        "runs": 3,
        "empty": 1,
        "acted": 1,
        "failed": 1,
    }
    assert report["automation"]["turn_end_check"]["tokens"]["input_tokens"] == 13000
    assert report["automation"]["turn_end_check"]["top_pages"] == [
        {"page": str(engaged), "records": 3}
    ]

    expected_bytes = len(jsonl_line(reader_envelope(real_delivery)).encode()) + 1
    assert report["deliveries"]["count"] == 1
    assert report["deliveries"]["current_read_bytes_limit"] == READ_BYTES
    assert report["deliveries"]["current_reader_bytes"]["max"] == expected_bytes
    assert report["deliveries"]["above_current_read_bytes"] == 0
    [harness] = report["deliveries"]["hook_offers"]
    offers = report["deliveries"]["hook_offers"][harness]
    assert (harness, offers["offers"]) == ("claude-code", 2)
    assert offers["routes"] == {"pointer": 1, "inline": 1}
    assert offers["pointer_reasons"] == {"deadline": 1}
    assert offers["candidate_bytes"]["max"] == 500
    assert offers["context_bytes"]["max"] == 500
    assert report["deliveries"]["elided_threads"] == 1

    assert len(report["sessions"]) == 1
    sess = report["sessions"][0]
    assert sess["session"] == sid
    assert sess["harness"] == "claude-code"
    assert sess["user_inputs"] == 1
    assert sess["refusals"] == 1
    assert sess["transcript_path"] == str(transcript)
    assert sess["transcript_bytes"] == transcript.stat().st_size

    filtered = review_sessions(since=since, until=until, harness="codex")
    assert filtered["pages"]["active"] == 0
    assert filtered["pages"]["watch_endings"] == {}
    assert filtered["automation"]["turn_end_check"]["counts"] == {}
    assert filtered["deliveries"]["count"] == 0
    assert filtered["deliveries"]["hook_offers"] == {}
    assert filtered["exclusions"]["headless_browser_sessions"] == 0
    assert filtered["sessions"] == []


def test_review_counts_model_calls_across_pages():
    state_dir = state_home().resolve()
    since = datetime(2026, 12, 1, tzinfo=UTC)
    until = datetime(2026, 12, 2, tzinfo=UTC)
    cli = {"source": "cli", "ts": since.isoformat(), "session": "s1"}
    check = {
        **cli,
        "type": "turn_end_check",
        "run": "check:one",
        "usage": {"input_tokens": 15},
    }
    title = {
        "source": "server",
        "ts": since.isoformat(),
        "session": "s1",
        "harness": "claude-code",
    }
    _touch_page(
        state_dir / "pages/a",
        [],
        [
            check,
            {**cli, "type": "turn_end_check"},
            {**cli, "type": "fork_asked", "inputs": ["m1"]},
            {**cli, "type": "fork_asked", "inputs": ["m2"]},
            {
                **cli,
                "type": "fork_outcome",
                "inputs": ["m2"],
                "outcome": "dropped",
                "usage": {"output_tokens": 9},
            },
            {
                **title,
                "type": "thread_title_generated",
                "written": False,
                "outputTokens": 8,
            },
            {**title, "type": "thread_title_skipped"},
            {
                **title,
                "type": "thread_title_failed",
                "error": "RateLimited",
                "refusals": 2,
            },
        ],
    )
    _touch_page(state_dir / "pages/b", [], [{**check, "wrote": ["m1"]}])
    report = review_sessions(since=since, until=until)["automation"]
    check = report["turn_end_check"]
    assert check["counts"] == {"runs": 1, "acted": 1}
    assert check["unidentified_page_records"] == 1
    assert check["tokens"] == {"input_tokens": 15}
    assert (check["usage_reported"], check["model_calls"]) == (1, 1)
    line = report["fork_outcome"]
    assert line["tokens"] == {"output_tokens": 9}
    assert (line["rounds_asked"], line["asked_without_outcome"]) == (2, 1)
    titles = report["thread_title"]
    assert titles["outcomes"] == {"unwritten": 1, "skipped": 1, "failed": 1}
    assert titles["tokens"] == {"outputTokens": 8}
    assert titles["failures_by_harness"] == {"claude-code": 1}
    assert titles["rate_limit_refusals"] == 2


def test_harness_transcript_paths(tmp_path: Path, monkeypatch):
    agy_dir = tmp_path / "agy"
    agy_log = (
        agy_dir
        / "brain"
        / "agy-conv-1"
        / ".system_generated"
        / "logs"
        / "transcript_full.jsonl"
    )
    agy_log.parent.mkdir(parents=True, exist_ok=True)
    agy_log.write_text("{}\n", encoding="utf-8")
    monkeypatch.setenv("ANTIGRAVITY_APP_DATA_DIR", str(agy_dir))
    assert AntigravityHarness.transcript_path("agy-conv-1") == agy_log

    codex_dir = tmp_path / "codex"
    codex_sid = "019a0000-0000-7000-8000-000000000001"
    rollout = (
        codex_dir / "sessions" / "2026" / "12" / "01" / f"rollout-{codex_sid}.jsonl"
    )
    rollout.parent.mkdir(parents=True, exist_ok=True)
    rollout.write_text("{}\n", encoding="utf-8")
    monkeypatch.setenv("CODEX_HOME", str(codex_dir))
    assert CodexHarness.transcript_path(codex_sid) == rollout

    pi_dir = tmp_path / "pi"
    pi_log = pi_dir / "sessions" / "proj" / "2026-12-01_pi-sess-1.jsonl"
    pi_log.parent.mkdir(parents=True, exist_ok=True)
    pi_log.write_text("{}\n", encoding="utf-8")
    monkeypatch.setenv("PI_CODING_AGENT_DIR", str(pi_dir))
    assert PiHarness.transcript_path("pi-sess-1") == pi_log


def test_session_review_cli_and_unreadable_page():
    state_dir = state_home().resolve()
    bad_page = state_dir / "pages" / "unreadable"
    _touch_page(bad_page, events=[], obs=[])
    os.chmod(bad_page / "events.jsonl", 0o000)
    try:
        res = CliRunner().invoke(
            cli,
            ["session-review", "--since", "2026-01-01", "--until", "2099-01-01"],
        )
        assert res.exit_code == 0, res.output
        assert json.loads(res.output)["exclusions"]["unreadable_pages"] == 1
    finally:
        os.chmod(bad_page / "events.jsonl", 0o600)


def test_review_sessions_unanswered_aligns_with_thread_settlement():
    """`unanswered_inputs` follows `events.settle` and `events.owed_turns`."""
    state_dir = state_home().resolve()
    page = state_dir / "pages" / "settlement-page"
    seq = 0

    def ev(kind: str, identity: str, minute: int, **fields) -> dict:
        nonlocal seq
        seq += 1
        return {
            "id": identity,
            "seq": seq,
            "ts": f"2026-12-01T10:{minute:02d}:00+00:00",
            "kind": kind,
            "author": "user",
            "attention": True,
            **fields,
        }

    _touch_page(
        page,
        events=[
            # Thread 1: two user messages settled by one agent reply naming the newer id.
            ev("comment", "c1", 0, text="First thought."),
            ev("reply", "r1", 1, parent="c1", text="Second thought."),
            ev(
                "reply",
                "a1",
                2,
                author="agent",
                attention=False,
                parent="c1",
                responds="r1",
                text="Answered both.",
            ),
            # Thread 2: user 👍 reaction settled quietly with --no-reply.
            ev("comment", "c2", 3, text="Looks good?"),
            ev(
                "reply",
                "a2",
                4,
                author="agent",
                attention=False,
                parent="c2",
                responds="c2",
                text="Yes.",
            ),
            ev("reply", "rx2", 5, parent="a2", emoji="👍"),
            ev(
                "reply",
                "nr2",
                6,
                author="agent",
                attention=False,
                parent="a2",
                responds="rx2",
                no_reply=True,
            ),
            # Thread 3: undone reaction and non-attention reaction are not unanswered.
            ev("comment", "c3", 7, text="Check this."),
            ev(
                "reply",
                "a3",
                8,
                author="agent",
                attention=False,
                parent="c3",
                responds="c3",
                text="Checked.",
            ),
            ev("reply", "rx3", 9, parent="a3", emoji="👍"),
            ev("undo", "u3", 10, undoes="rx3"),
            ev("comment", "rx_quiet", 11, attention=False, emoji="👍"),
            # Thread 4: agent resolve answers for the thread.
            ev("comment", "c4", 12, text="Never mind."),
            ev("resolve", "res4", 13, author="agent", attention=False, parent="c4"),
            # Thread 5: unanswered edited message counts once (the latest edit).
            ev("comment", "c5", 14, text="Initial draft."),
            ev("edit", "e5", 15, message="c5", base="c5", text="Revised ask."),
            # Thread 6: undone edit leaves the original message still owed.
            ev("comment", "c6", 16, text="Original ask."),
            ev("edit", "e6", 17, message="c6", base="c6", text="Typo edit."),
            ev("undo", "u6", 18, undoes="e6"),
            # Thread 7: user resolve does not settle what the agent owes.
            ev("comment", "c7", 19, text="Still waiting."),
            ev("resolve", "res7", 20, attention=False, parent="c7"),
        ],
        obs=[],
    )

    report = review_sessions(
        since=datetime(2026, 12, 1, 0, 0, tzinfo=UTC),
        until=datetime(2026, 12, 2, 0, 0, tzinfo=UTC),
    )
    assert report["pages"]["totals"]["unanswered_inputs"] == 3
    assert [row["input_id"] for row in report["timings"]["unanswered"]] == [
        "e5",
        "c6",
        "c7",
    ]


def test_post_action_pickup_does_not_inflate_opened_timings():
    """When an agent answers or starts an unacked pointer delivery via `answer.ref`
    and a stale `pickup(opened)` arrives much later, `page_timings` leaves `opened`
    missing rather than reporting hours of fake pickup lag or inverting
    `leaf_commands_s`."""
    state_dir = state_home().resolve()
    page = state_dir / "pages" / "unacked-reply"
    sid = "11111111-2222-3333-4444-555555555555"
    _touch_page(
        page,
        events=[
            # Input 1: answered in 10s, stale pickup recorded 2 hours later.
            {
                "id": "c1",
                "seq": 1,
                "ts": "2026-12-01T10:00:00+00:00",
                "kind": "comment",
                "author": "user",
                "attention": True,
                "text": "Quick fix",
            },
            {
                "id": "a1",
                "seq": 2,
                "ts": "2026-12-01T10:00:10+00:00",
                "kind": "reply",
                "author": "agent",
                "parent": "c1",
                "responds": "c1",
                "text": "Done.",
                "session": sid,
                "context": {"harness": "claude-code"},
            },
            # Input 2: started in 5s, stale pickup recorded 2 hours later.
            {
                "id": "c2",
                "seq": 3,
                "ts": "2026-12-01T10:01:00+00:00",
                "kind": "comment",
                "author": "user",
                "attention": True,
                "text": "Second ask",
            },
            {
                "id": "s2",
                "seq": 4,
                "ts": "2026-12-01T10:01:05+00:00",
                "kind": "reply",
                "author": "agent",
                "parent": "c2",
                "ephemeral": True,
                "start": {"item": "c2"},
                "text": "Checking.",
                "session": sid,
                "context": {"harness": "claude-code"},
            },
            {
                "id": "p_late",
                "seq": 5,
                "ts": "2026-12-01T12:00:00+00:00",
                "kind": "pickup",
                "author": "agent",
                "phase": "opened",
                "events": ["c1", "c2"],
                "session": sid,
                "context": {"harness": "claude-code"},
            },
            # Input 3: normal pickup before answer (15s).
            {
                "id": "c3",
                "seq": 6,
                "ts": "2026-12-01T12:01:00+00:00",
                "kind": "comment",
                "author": "user",
                "attention": True,
                "text": "Normal ask",
            },
            {
                "id": "p3",
                "seq": 7,
                "ts": "2026-12-01T12:01:15+00:00",
                "kind": "pickup",
                "author": "agent",
                "phase": "opened",
                "events": ["c3"],
                "session": sid,
                "context": {"harness": "claude-code"},
            },
            {
                "id": "a3",
                "seq": 8,
                "ts": "2026-12-01T12:01:30+00:00",
                "kind": "reply",
                "author": "agent",
                "parent": "c3",
                "responds": "c3",
                "text": "Handled.",
                "session": sid,
                "context": {"harness": "claude-code"},
            },
        ],
        obs=[
            {
                "started": "2026-12-01T10:00:07.500+00:00",
                "ts": "2026-12-01T10:00:08+00:00",
                "source": "cli",
                "type": "leaf_command",
                "command": "thread reply",
                "durationMs": 500,
                "session": sid,
                "context": {"harness": "claude-code"},
            }
        ],
    )

    report = review_sessions(
        since=datetime(2026, 12, 1, 0, 0, tzinfo=UTC),
        until=datetime(2026, 12, 2, 0, 0, tzinfo=UTC),
    )
    opened = report["timings"]["opened_s"]
    assert opened["inputs"] == 3
    assert opened["observed"] == 1
    assert opened["missing"] == 2
    assert opened["max"] == 15.0
    assert report["timings"]["leaf_commands_s"]["observed"] == 2
    assert report["timings"]["leaf_commands_s"]["max"] == 0.5


def test_review_sessions_includes_claimed_pages_outside_pages_dir(tmp_path: Path):
    """Pages claimed outside `<state-home>/pages/` (such as under a custom
    `XDG_STATE_HOME` or an explicit workspace path) are surveyed alongside
    `pages/`, deduplicated, with previews excluded and missing claims left untouched."""
    state_dir = state_home().resolve()
    claims_dir = state_dir / "claims"
    deliveries_dir = state_dir / "deliveries"
    claims_dir.mkdir(parents=True, exist_ok=True)
    deliveries_dir.mkdir(parents=True, exist_ok=True)

    sid = "11111111-2222-3333-4444-555555555555"
    ts = "2026-12-01T10:00:00+00:00"
    in_window_ts = datetime(2026, 12, 1, 10, 1, tzinfo=UTC).timestamp()

    def write_claim(name: str, page: Path) -> Path:
        path = claims_dir / f"{name}.json"
        CLAIM.write(
            path,
            {
                "page": str(page),
                "ts": ts,
                "id": sid,
                "generation": "gen-1",
                "acquisition": "acq-1",
                "harness": "claude-code",
                "agent": "Claude",
                "cwd": str(tmp_path),
            },
        )
        return CLAIM.file(path)

    # 1. Claimed real page outside state_dir/pages/ (e.g. ~/.local/state/leaf/pages/...
    #    when XDG_STATE_HOME points elsewhere, or a workspace page).
    external = tmp_path / "other-home" / "external-report"
    _touch_page(
        external,
        events=[
            {
                "id": "m1",
                "seq": 1,
                "ts": ts,
                "kind": "comment",
                "author": "user",
                "attention": True,
                "text": "Check this.",
            },
            {
                "id": "r1",
                "seq": 2,
                "ts": "2026-12-01T10:00:30+00:00",
                "kind": "reply",
                "author": "agent",
                "parent": "m1",
                "responds": "m1",
                "text": "Done.",
                "session": sid,
                "context": {"harness": "claude-code"},
            },
        ],
        obs=[],
    )
    write_claim("ext", external.resolve())

    # 2. Claimed page inside state_dir/pages/ must not be double-counted.
    inside = state_dir / "pages" / "inside-page"
    _touch_page(
        inside,
        events=[],
        obs=[
            {
                "source": "client",
                "session": "tab-read",
                "page": "/",
                "sequence": 1,
                "ts": ts,
                "type": "session_start",
                "userAgent": "Mozilla/5.0 Safari/605",
            }
        ],
    )
    write_claim("inside", inside.resolve())

    # 3. Claimed preview page outside state_dir/pages/ must be excluded with its delivery.
    ext_preview = tmp_path / "previews" / "demo"
    _touch_page(ext_preview, events=[], obs=[])
    PREVIEW.write(
        ext_preview / PREVIEW_FILE,
        {
            "example": "demo",
            "checkout": "base",
            "interaction": "user",
            "started": ts,
            "input": {"source": "a" * 64, "authored": "b" * 64},
        },
    )
    write_claim("preview", ext_preview.resolve())

    # 4. Claim naming a deleted page is ignored without mutating claims/.
    gone_claim = write_claim("gone", tmp_path / "deleted-page")

    for did, target in (
        ("d100000000000001", external.resolve()),
        ("d200000000000002", ext_preview.resolve()),
        ("d300000000000003", (tmp_path / "deleted-preview").resolve()),
    ):
        DELIVERY.write(
            deliveries_dir / f"{did}.json",
            {
                "id": did,
                "created_at": in_window_ts,
                "acknowledge": None,
                "batches": [
                    {
                        "page": str(target),
                        "claim": sid,
                        "through_seq": 1,
                        "events": [],
                        "threads": [],
                        "handling": {},
                    }
                ],
            },
        )

    report = review_sessions(
        since=datetime(2026, 12, 1, 0, 0, tzinfo=UTC),
        until=datetime(2026, 12, 2, 0, 0, tzinfo=UTC),
    )
    assert report["pages"]["active"] == 2
    assert {p["page"] for p in report["pages"]["list"]} == {
        str(external.resolve()),
        str(inside.resolve()),
    }
    assert report["exclusions"]["preview_pages"] == 1
    assert report["deliveries"]["count"] == 1
    assert report["exclusions"]["excluded_deliveries"] == 2
    assert gone_claim.exists()
