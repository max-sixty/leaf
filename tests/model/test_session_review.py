"""Tests for `leaf session-review` and harness transcript path lookup."""

from __future__ import annotations

import json
import os
from datetime import UTC, datetime
from pathlib import Path

from click.testing import CliRunner

from leaf.agents.delivery import DELIVERY, READ_BYTES, inline_context
from leaf.base.harnesses.antigravity import AntigravityHarness
from leaf.base.harnesses.claude_code import ClaudeCodeHarness
from leaf.base.harnesses.codex import CodexHarness
from leaf.base.harnesses.pi import PiHarness
from leaf.base.schema import PREVIEW_FILE
from leaf.base.service import PREVIEW
from leaf.commands.cli import cli
from leaf.commands.session_review import review_sessions


def _write_jsonl(path: Path, rows: list[dict]) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_text(
        "".join(json.dumps(row) + "\n" for row in rows),
        encoding="utf-8",
    )


def _touch_page(
    page_dir: Path, title: str, events: list[dict], obs: list[dict]
) -> None:
    page_dir.mkdir(parents=True, exist_ok=True)
    (page_dir / "index.html").write_text(
        f"<!doctype html><title>{title}</title><body><p>hi</p></body>",
        encoding="utf-8",
    )
    _write_jsonl(page_dir / "events.jsonl", events)
    if obs:
        _write_jsonl(page_dir / "observations.jsonl", obs)


def test_review_sessions_summarizes_leaf_state_and_links_transcripts(
    tmp_path: Path, monkeypatch
):
    state_dir = tmp_path / "state"
    pages_dir = state_dir / "pages"
    deliveries_dir = state_dir / "deliveries"
    claude_cfg = tmp_path / "claude"
    monkeypatch.setenv("CLAUDE_CONFIG_DIR", str(claude_cfg))

    sid = "11111111-2222-3333-4444-555555555555"
    old_sid = "99999999-2222-3333-4444-555555555555"
    transcript = claude_cfg / "projects" / "demo" / f"{sid}.jsonl"
    transcript.parent.mkdir(parents=True, exist_ok=True)
    transcript.write_text('{"type":"user"}\n', encoding="utf-8")

    # 1. Active engaged page with an out-of-window historical event, timings,
    #    drawing comment, refusals, clerk runs (empty/acted/error), and errors.
    engaged = pages_dir / "engaged-page"
    _touch_page(
        engaged,
        "Engaged Page",
        events=[
            {
                "id": "m0",
                "seq": 1,
                "ts": "2026-11-01T10:00:00+00:00",
                "kind": "comment",
                "author": "user",
                "attention": True,
                "text": "Old comment before window",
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
                "text": "Please change this",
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
                "target": "m1",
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
            {
                "source": "client",
                "session": "tab-human",
                "page": "/",
                "sequence": 1,
                "ts": "2026-12-01T10:00:00+00:00",
                "type": "session_start",
                "userAgent": "Mozilla/5.0 Chrome/130",
            },
            {
                "source": "cli",
                "ts": "2026-12-01T10:01:40+00:00",
                "started": "2026-12-01T10:01:39+00:00",
                "type": "leaf_command",
                "command": "task start",
                "durationMs": 42.0,
                "session": sid,
                "refused": "'a1b2c3d4' is neither an open to-do of yours",
                "context": {"harness": "claude-code"},
            },
            {
                "source": "cli",
                "ts": "2026-12-01T10:01:45+00:00",
                "started": "2026-12-01T10:01:44+00:00",
                "type": "leaf_command",
                "command": "task start",
                "durationMs": 38.0,
                "session": sid,
                "refused": "'deadbeef' is neither an open to-do of yours",
                "context": {"harness": "claude-code"},
            },
            {
                "source": "cli",
                "ts": "2026-12-01T10:02:05+00:00",
                "type": "turn_end_check",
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
                "session": sid,
                "wrote": ["ask-1"],
                "elapsedMs": 1800,
                "usage": {"input_tokens": 6000, "output_tokens": 120},
            },
            {
                "source": "cli",
                "ts": "2026-12-01T10:02:20+00:00",
                "type": "turn_end_check",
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

    # 2. Read-only page (1 human browser session with multiple scroll events).
    _touch_page(
        pages_dir / "read-only-page",
        "Read Only",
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
            {
                "source": "client",
                "session": "tab-read",
                "page": "/",
                "sequence": 3,
                "ts": "2026-12-01T11:00:06+00:00",
                "type": "wheel",
            },
        ],
    )

    # 3. Unopened page (only headless browser visit).
    _touch_page(
        pages_dir / "unopened-page",
        "Unopened",
        events=[],
        obs=[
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

    # 4. Preview page written via Leaf's canonical PREVIEW record (excluded).
    preview = pages_dir / "preview-page"
    _touch_page(preview, "Preview", events=[], obs=[])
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

    # 5. Deliveries written via Leaf's canonical DELIVERY record:
    #    - d1: in-window, real page, elided thread, > ClaudeCode hook cap
    #    - d2: in-window, preview-only (excluded)
    #    - d3: after `until` cutoff (excluded by window bound)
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
                        "detached_from": None,
                        "rewritten_from": None,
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
    report = review_sessions(since=since, until=until, state_dir=state_dir)

    assert report["exclusions"]["preview_pages"] == 1
    assert report["exclusions"]["headless_browser_sessions"] == 1
    assert report["exclusions"]["excluded_deliveries"] == 1
    assert report["pages"]["active"] == 3
    assert report["pages"]["engaged"] == 1
    assert report["pages"]["read_only"] == 1
    assert report["pages"]["unopened"] == 1
    assert report["pages"]["totals"]["undos"] == 1
    assert report["pages"]["totals"]["design_comments"] == 1
    assert report["pages"]["totals"]["drawings"] == 1
    assert report["pages"]["totals"]["detached_reanchors"] == 1
    assert report["pages"]["totals"]["page_errors"] == 1
    assert report["pages"]["watch_endings"] == {"woke": 1}
    assert report["candidates"]["read_only_pages"][0]["human_visits"] == 1

    # Timings delegated to page_timings (90s pickup -> slow pickup sample).
    assert report["timings"]["inputs"] == 1
    assert report["timings"]["opened"]["p50_s"] == 90.0
    assert report["timings"]["answered"]["p50_s"] == 120.0
    assert len(report["timings"]["slow_pickups"]) == 1

    # Refusals grouped across distinct hex IDs.
    assert report["cli"]["total_runs"] == 3
    assert report["cli"]["total_refused"] == 2
    assert len(report["cli"]["refusal_groups"]) == 1
    assert report["cli"]["refusal_groups"][0]["count"] == 2
    assert "'<id>'" in report["cli"]["refusal_groups"][0]["refusal"]

    # Clerk outcomes derived from clerk.py's actual fields (including error).
    assert report["automation"]["turn_end_check"]["outcomes"] == {
        "empty": 1,
        "acted": 1,
        "failed": 1,
    }
    assert report["automation"]["turn_end_check"]["tokens"]["input_tokens"] == 11000

    # Deliveries: only d1 in [since, until), measured via canonical helpers.
    expected_bytes = len(inline_context(real_delivery).encode("utf-8"))
    assert report["deliveries"]["count"] == 1
    assert report["deliveries"]["read_bytes_limit"] == READ_BYTES
    assert report["deliveries"]["bytes"]["max"] == float(expected_bytes)
    assert report["deliveries"]["above_read_bytes"] == 0
    assert report["deliveries"]["above_harness_inline_cap"]["claude-code"]["count"] == 1
    assert report["deliveries"]["elided_threads"] == 1

    # Only in-window session linked (old_sid from November stays out).
    assert report["sessions_total"] == 1
    sess = report["sessions"][0]
    assert sess["session"] == sid
    assert sess["harness"] == "claude-code"
    assert sess["user_inputs"] == 1
    assert sess["refusals"] == 2
    assert sess["transcript_path"] == str(transcript)
    assert sess["transcript_bytes"] == transcript.stat().st_size

    # Harness filter isolates all counters (no cross-harness leakage).
    filtered = review_sessions(
        since=since, until=until, harness="codex", state_dir=state_dir
    )
    assert filtered["pages"]["active"] == 0
    assert filtered["pages"]["watch_endings"] == {}
    assert filtered["automation"]["turn_end_check"]["total"] == 0
    assert filtered["deliveries"]["count"] == 0
    assert filtered["exclusions"]["headless_browser_sessions"] == 0
    assert filtered["sessions_total"] == 0


def test_harness_transcript_paths(tmp_path: Path, monkeypatch):
    # Antigravity via ANTIGRAVITY_APP_DATA_DIR
    agy_dir = tmp_path / "agy"
    agy_sid = "agy-conv-1"
    agy_log = (
        agy_dir
        / "brain"
        / agy_sid
        / ".system_generated"
        / "logs"
        / "transcript_full.jsonl"
    )
    agy_log.parent.mkdir(parents=True, exist_ok=True)
    agy_log.write_text("{}\n", encoding="utf-8")
    monkeypatch.setenv("ANTIGRAVITY_APP_DATA_DIR", str(agy_dir))
    assert AntigravityHarness.transcript_path(agy_sid) == agy_log

    # Codex via CODEX_HOME rollout file
    codex_dir = tmp_path / "codex"
    codex_sid = "019a0000-0000-7000-8000-000000000001"
    rollout = (
        codex_dir / "sessions" / "2026" / "12" / "01" / f"rollout-{codex_sid}.jsonl"
    )
    rollout.parent.mkdir(parents=True, exist_ok=True)
    rollout.write_text("{}\n", encoding="utf-8")
    monkeypatch.setenv("CODEX_HOME", str(codex_dir))
    assert CodexHarness.transcript_path(codex_sid) == rollout

    # Pi via PI_CODING_AGENT_DIR
    pi_dir = tmp_path / "pi"
    pi_sid = "pi-sess-1"
    pi_log = pi_dir / "sessions" / "proj" / f"2026-12-01_{pi_sid}.jsonl"
    pi_log.parent.mkdir(parents=True, exist_ok=True)
    pi_log.write_text("{}\n", encoding="utf-8")
    monkeypatch.setenv("PI_CODING_AGENT_DIR", str(pi_dir))
    assert PiHarness.transcript_path(pi_sid) == pi_log


def test_session_review_cli_and_unreadable_page(tmp_path: Path, monkeypatch):
    state_dir = tmp_path / "state"
    bad_page = state_dir / "pages" / "unreadable"
    _touch_page(bad_page, "Secret", events=[], obs=[])
    os.chmod(bad_page / "events.jsonl", 0o000)
    monkeypatch.setenv("XDG_STATE_HOME", str(tmp_path))
    monkeypatch.setattr("leaf.commands.session_review.state_home", lambda: state_dir)
    try:
        runner = CliRunner()
        res = runner.invoke(
            cli,
            [
                "session-review",
                "--since",
                "2026-01-01",
                "--until",
                "2099-01-01",
            ],
        )
        assert res.exit_code == 0, res.output
        payload = json.loads(res.output)
        assert payload["exclusions"]["unreadable_pages"] == 1
    finally:
        os.chmod(bad_page / "events.jsonl", 0o600)
