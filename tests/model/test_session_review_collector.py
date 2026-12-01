"""Contract tests for the shipped `leaf-session-review` collector script."""

from __future__ import annotations

import json
import os
import stat
import subprocess
import sys
from datetime import UTC, datetime, timedelta
from pathlib import Path

from interact_support import PLUGIN_ROOT

COLLECT = PLUGIN_ROOT / "skills" / "leaf-session-review" / "scripts" / "collect.py"


def _write_jsonl(path: Path, records: list[dict]) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_text(
        "".join(json.dumps(r) + "\n" for r in records),
        encoding="utf-8",
    )


def test_collector_summarizes_pages_deliveries_and_harnesses(tmp_path):
    """Running `collect.py` over isolated state and harness stores honors Leaf's
    event schema (`responds` string, failure replies, user self-resolve,
    `attention: false`), filters previews/temp deliveries/non-CLI runs, keeps
    append-only transcripts modified after `--until`, handles combined hooks and
    pre-boundary compaction notices, and detects unreadable stores."""
    now = datetime(2026, 12, 1, 12, 0, tzinfo=UTC)
    t0 = now - timedelta(hours=2)
    t1 = t0 + timedelta(seconds=90)  # slow pickup (>60s)
    t2 = t0 + timedelta(seconds=120)
    old = now - timedelta(days=30)

    state_home = tmp_path / "state" / "leaf"
    pages = state_home / "pages"

    # 1. Active high-friction page
    active = pages / "alpha-review"
    active.mkdir(parents=True)
    (active / "index.html").write_text(
        "<html><head><title>Alpha Review</title></head><body><h1>Alpha</h1></body></html>"
    )
    _write_jsonl(
        active / "events.jsonl",
        [
            {
                "id": "c1",
                "kind": "comment",
                "author": "user",
                "text": "Fix this",
                "ts": t0.isoformat(),
            },
            {
                "id": "k1",
                "kind": "comment",
                "author": "user",
                "token": "keep",
                "attention": False,
                "ts": t0.isoformat(),
            },
            {
                "id": "p1",
                "kind": "pickup",
                "phase": "opened",
                "events": ["c1"],
                "ts": t1.isoformat(),
            },
            # Failure reply must NOT count as answering c1
            {
                "id": "rf1",
                "kind": "reply",
                "author": "agent",
                "parent": "c1",
                "responds": "c1",
                "failure": "timeout",
                "text": "failed",
                "ts": (t1 + timedelta(seconds=5)).isoformat(),
            },
            # Real answer (`responds` is a string per kernel-registry.json)
            {
                "id": "r1",
                "kind": "reply",
                "author": "agent",
                "parent": "c1",
                "responds": "c1",
                "text": "Done",
                "ts": t2.isoformat(),
            },
            # Unanswered comment that the USER self-resolves — must still count as unanswered
            {
                "id": "c2",
                "kind": "comment",
                "author": "user",
                "text": "Still open",
                "ts": (t0 + timedelta(minutes=5)).isoformat(),
            },
            {
                "id": "res_u",
                "kind": "resolve",
                "author": "user",
                "parent": "c2",
                "ts": (t0 + timedelta(minutes=7)).isoformat(),
            },
            {
                "id": "u1",
                "kind": "undo",
                "author": "user",
                "undoes": "nonexistent",
                "ts": (t0 + timedelta(minutes=6)).isoformat(),
            },
        ],
    )
    _write_jsonl(
        active / "observations.jsonl",
        [
            {"ts": t0.isoformat(), "type": "pointermove", "x": 1},
            {
                "ts": t1.isoformat(),
                "source": "cli",
                "type": "leaf_command",
                "command": "task start",
                "durationMs": 210.0,
                "session": "11111111-1111-1111-1111-111111111111",
                "refused": "'deadbeef' is neither an open to-do (refused so that each write acts on the item)",
            },
            {
                "ts": t2.isoformat(),
                "source": "cli",
                "type": "leaf_command",
                "command": "task start",
                "durationMs": 190.0,
                "session": "11111111-1111-1111-1111-111111111111",
                "refused": "'cafebabe' is neither an open to-do",
            },
            {
                "ts": t2.isoformat(),
                "source": "cli",
                "type": "turn_end_check",
                "asks": [],
                "findings": [],
                "usage": {"input_tokens": 5000, "cache_read_input_tokens": 20000},
            },
            {
                "ts": t2.isoformat(),
                "type": "error",
                "message": "Latest edit not shown: it failed its check (see Versions)",
            },
            {
                "ts": t2.isoformat(),
                "type": "error",
                "message": "TypeError: widget crashed",
            },
        ],
    )

    # 2. High-flow clean contrast page
    smooth = pages / "smooth-flow"
    smooth.mkdir(parents=True)
    (smooth / "index.html").write_text("<html><title>Smooth Flow</title></html>")
    _write_jsonl(
        smooth / "events.jsonl",
        [
            {"id": "a1", "kind": "action", "author": "user", "ts": t0.isoformat()},
            {
                "id": "a2",
                "kind": "action",
                "author": "user",
                "ts": (t0 + timedelta(seconds=5)).isoformat(),
            },
            {
                "id": "a3",
                "kind": "comment",
                "author": "user",
                "text": "Looks great",
                "ts": (t0 + timedelta(seconds=10)).isoformat(),
            },
            {
                "id": "p2",
                "kind": "pickup",
                "phase": "opened",
                "events": ["a3"],
                "ts": (t0 + timedelta(seconds=14)).isoformat(),
            },
            {
                "id": "r2",
                "kind": "reply",
                "author": "agent",
                "parent": "a3",
                "responds": "a3",
                "text": "Updated",
                "ts": (t0 + timedelta(seconds=25)).isoformat(),
            },
            {
                "id": "a4",
                "kind": "action",
                "author": "user",
                "ts": (t0 + timedelta(seconds=30)).isoformat(),
            },
        ],
    )

    # 3. Read-only opened page vs truly unopened page
    readonly = pages / "readonly-audit"
    readonly.mkdir(parents=True)
    (readonly / "index.html").write_text(
        "<html><title>Read Only</title></html>" + ("x" * 3000)
    )
    _write_jsonl(
        readonly / "events.jsonl",
        [{"id": "act1", "kind": "activation", "ts": t0.isoformat()}],
    )
    _write_jsonl(
        readonly / "observations.jsonl",
        [
            {
                "ts": t0.isoformat(),
                "type": "session_start",
                "session": "human-tab",
                "userAgent": "Mozilla/5.0",
            },
            {"ts": t1.isoformat(), "type": "wheel", "session": "human-tab"},
        ],
    )

    unopened = pages / "never-opened"
    unopened.mkdir(parents=True)
    (unopened / "index.html").write_text(
        "<html><title>Unopened</title></html>" + ("x" * 3000)
    )
    _write_jsonl(
        unopened / "events.jsonl",
        [{"id": "act2", "kind": "activation", "ts": t0.isoformat()}],
    )

    # 4. Preview page must be excluded
    preview = pages / "dev-preview"
    preview.mkdir(parents=True)
    (preview / "preview.json").write_text("{}")
    _write_jsonl(
        preview / "events.jsonl",
        [{"id": "x1", "kind": "comment", "author": "user", "ts": t0.isoformat()}],
    )

    # 5. Deliveries: one real, one temp (excluded)
    deliv_dir = state_home / "deliveries"
    deliv_dir.mkdir(parents=True)
    real_deliv = deliv_dir / "d1.json"
    real_deliv.write_text(
        json.dumps(
            {
                "batches": [
                    {
                        "page": "/Users/alice/.local/state/leaf/pages/alpha-review",
                        "handling": {"comment": "Answer the comment"},
                        "threads": [
                            {
                                "messages": [
                                    {"id": "m1", "ephemeral": True, "text": "working"}
                                ],
                                "elided": {"messages": 2},
                            }
                        ],
                        "events": [{"kind": "comment", "anchor": {"section": "s1"}}],
                    }
                ]
            }
        )
    )
    temp_deliv = deliv_dir / "d2.json"
    temp_deliv.write_text(
        json.dumps({"batches": [{"page": "/tmp/pytest-foo/page", "events": []}]})
    )
    os.utime(real_deliv, (t1.timestamp(), t1.timestamp()))
    os.utime(temp_deliv, (t1.timestamp(), t1.timestamp()))

    # 6. Claude Code store:
    # - pre-boundary SessionStart:compact notice merged into following compact_boundary
    # - combined hook_additional_context with both delivery AND status reminder
    # - text-only turn counts as ignoring status reminder
    # - second compaction with only `developing-leaf` (must NOT count as leaf_in_invoked)
    # - mtime AFTER `--until` (must STILL be scanned!)
    claude_dir = tmp_path / "claude"
    proj = claude_dir / "projects" / "-Users-dev-repo"
    cc_session = proj / "11111111-1111-1111-1111-111111111111.jsonl"
    _write_jsonl(
        cc_session,
        [
            {
                "type": "ai-title",
                "aiTitle": "Alpha session",
                "timestamp": t0.isoformat(),
            },
            {
                "type": "attachment",
                "attachment": {
                    "type": "hook_additional_context",
                    "content": ["This session holds the Leaf page alpha-review"],
                },
                "timestamp": t0.isoformat(),
            },
            {
                "type": "system",
                "entrypoint": "cli",
                "subtype": "compact_boundary",
                "compactMetadata": {"trigger": "auto", "preTokens": 300000},
                "timestamp": t0.isoformat(),
            },
            {
                "type": "attachment",
                "attachment": {
                    "type": "invoked_skills",
                    "skills": [{"name": "leaf:leaf"}],
                },
                "timestamp": t0.isoformat(),
            },
            # Combined hook: inline delivery + status reminder in one string
            {
                "type": "attachment",
                "attachment": {
                    "type": "hook_additional_context",
                    "content": [
                        'Leaf has new input for your turn.\n\n```json\n{"batches":[]}\n```\nLeaf: your status on alpha-review has read "working" for 2 min.'
                    ],
                },
                "timestamp": t1.isoformat(),
            },
            # Text-only assistant turn -> counts as ignoring status reminder once turn moves on
            {
                "type": "assistant",
                "message": {
                    "id": "msg_ignore",
                    "content": [{"type": "text", "text": "Thinking..."}],
                },
                "timestamp": t1.isoformat(),
            },
            # Second status reminder followed by split thinking + tool_use sharing message.id -> MUST count as acted
            {
                "type": "attachment",
                "attachment": {
                    "type": "hook_additional_context",
                    "content": [
                        'Leaf: your status on alpha-review has read "working" for 2 min.'
                    ],
                },
                "timestamp": t1.isoformat(),
            },
            {
                "type": "assistant",
                "message": {
                    "id": "msg_act",
                    "content": [{"type": "thinking", "thinking": "update status"}],
                },
                "timestamp": t1.isoformat(),
            },
            {
                "type": "assistant",
                "message": {
                    "id": "msg_act",
                    "content": [
                        {
                            "type": "tool_use",
                            "id": "tu_start",
                            "name": "Bash",
                            "input": {
                                "command": "leaf task start /p c1 --text working"
                            },
                        }
                    ],
                },
                "timestamp": t1.isoformat(),
            },
            # Non-error grep mentioning src/leaf and "permission denied" -> must NOT count
            {
                "type": "assistant",
                "message": {
                    "content": [
                        {
                            "type": "tool_use",
                            "id": "tu1",
                            "name": "Bash",
                            "input": {"command": "grep permission src/leaf/foo.py"},
                        }
                    ]
                },
                "timestamp": t1.isoformat(),
            },
            {
                "type": "user",
                "message": {
                    "content": [
                        {
                            "type": "tool_result",
                            "tool_use_id": "tu1",
                            "is_error": False,
                            "content": "permission denied",
                        }
                    ]
                },
                "timestamp": t1.isoformat(),
            },
            # Actual error on leaf command -> MUST count
            {
                "type": "assistant",
                "message": {
                    "content": [
                        {
                            "type": "tool_use",
                            "id": "tu2",
                            "name": "Bash",
                            "input": {"command": "leaf server start /p"},
                        }
                    ]
                },
                "timestamp": t2.isoformat(),
            },
            {
                "type": "user",
                "message": {
                    "content": [
                        {
                            "type": "tool_result",
                            "tool_use_id": "tu2",
                            "is_error": True,
                            "content": "denied by the Claude Code auto mode classifier",
                        }
                    ]
                },
                "timestamp": t2.isoformat(),
            },
            # Second compaction has ONLY `developing-leaf`
            {
                "type": "system",
                "subtype": "compact_boundary",
                "compactMetadata": {"trigger": "manual", "preTokens": 250000},
                "timestamp": t2.isoformat(),
            },
            {
                "type": "attachment",
                "attachment": {
                    "type": "invoked_skills",
                    "skills": [{"name": "developing-leaf"}],
                },
                "timestamp": t2.isoformat(),
            },
            {
                "type": "system",
                "subtype": "compact_boundary",
                "timestamp": old.isoformat(),
            },
        ],
    )
    # Set mtime strictly AFTER `--until` to verify active append-only transcripts are still scanned
    future_ts = (now + timedelta(hours=1)).timestamp()
    os.utime(cc_session, (future_ts, future_ts))

    sdk_session = proj / "22222222-2222-2222-2222-222222222222.jsonl"
    _write_jsonl(
        sdk_session,
        [
            {"type": "system", "entrypoint": "sdk-cli", "timestamp": t0.isoformat()},
            {
                "type": "user",
                "message": {"content": "Leaf has new input"},
                "timestamp": t0.isoformat(),
            },
        ],
    )
    os.utime(sdk_session, (t2.timestamp(), t2.timestamp()))

    # 7. Codex store: unrelated tool output must NOT count as delivery or perm block
    codex_dir = tmp_path / "codex"
    codex_file = codex_dir / "sessions" / "2026" / "12" / "01" / "rollout.jsonl"
    _write_jsonl(
        codex_file,
        [
            {
                "timestamp": t0.isoformat(),
                "type": "response_item",
                "payload": {"type": "message", "content": "Leaf has new input"},
            },
            {
                "timestamp": t0.isoformat(),
                "type": "response_item",
                "payload": {
                    "type": "function_call",
                    "call_id": "c_other",
                    "name": "shell",
                    "arguments": "rg leaf_delivery docs/",
                },
            },
            {
                "timestamp": t0.isoformat(),
                "type": "response_item",
                "payload": {
                    "type": "function_call_output",
                    "call_id": "c_other",
                    "output": "leaf_delivery permission denied in docs",
                },
            },
            {
                "timestamp": t1.isoformat(),
                "type": "response_item",
                "payload": {
                    "type": "function_call",
                    "call_id": "c_leaf",
                    "name": "leaf:run",
                    "arguments": "page check /p",
                },
            },
            {
                "timestamp": t1.isoformat(),
                "type": "response_item",
                "payload": {
                    "type": "function_call_output",
                    "call_id": "c_leaf",
                    "output": "outside the sandbox: permission denied",
                },
            },
            {
                "timestamp": t1.isoformat(),
                "type": "event_msg",
                "payload": {"type": "turn_aborted"},
            },
        ],
    )
    os.utime(codex_file, (t1.timestamp(), t1.timestamp()))

    # 8. Unreadable Pi sessions dir -> must report `pi=unreadable` and emit WARNING
    pi_dir = tmp_path / "pi"
    pi_sessions = pi_dir / "sessions"
    pi_sessions.mkdir(parents=True)
    pi_sessions.chmod(0)

    out_json = tmp_path / "report.json"
    env = {
        **os.environ,
        "HOME": str(tmp_path / "empty-home"),
        "CLAUDE_CONFIG_DIR": str(claude_dir),
        "CODEX_HOME": str(codex_dir),
        "PI_CODING_AGENT_DIR": str(pi_dir),
    }
    try:
        proc = subprocess.run(
            [
                sys.executable,
                str(COLLECT),
                "--state-home",
                str(state_home),
                "--since",
                (now - timedelta(days=7)).isoformat(),
                "--until",
                now.isoformat(),
                "--out",
                str(out_json),
            ],
            env=env,
            capture_output=True,
            text=True,
            check=False,
        )
    finally:
        pi_sessions.chmod(stat.S_IRWXU)

    assert proc.returncode == 0, proc.stderr
    assert "Leaf session review scan:" in proc.stdout
    assert "WARNING: unreadable sources" in proc.stdout
    assert "pi=unreadable" in proc.stdout

    report = json.loads(out_json.read_text(encoding="utf-8"))
    assert report["meta"]["sources"]["pi"] == "unreadable"

    pages_r = report["pages"]
    assert pages_r["active_pages"] == 4
    assert pages_r["excluded_preview_pages"] == 1
    assert pages_r["responsiveness"]["slow_pickups_gt_60s"] == 1
    # c1 answered at t2 (120s), NOT at rf1 (95s, failure reply)
    assert pages_r["responsiveness"]["answer_s"]["max"] == 120.0
    # c2 was self-resolved by user, so it stays unanswered; k1 had attention:false
    assert pages_r["responsiveness"]["unanswered_gt_10m"] == 1
    assert pages_r["responsiveness"]["unanswered_samples"][0]["message_id"] == "c2"
    # Refusals merge and carry direct transcript path from session join
    assert pages_r["cli_commands"]["total_refusals"] == 2
    assert len(pages_r["cli_commands"]["top_refusals"]) == 1
    assert pages_r["cli_commands"]["top_refusals"][0]["example"]["transcript"] == str(
        cc_session
    )
    assert len(pages_r["browser_health"]["runtime_errors"]) == 1
    assert len(pages_r["browser_health"]["expected_banners"]) == 1
    assert [p["slug"] for p in pages_r["candidates"]["high_friction_pages"]] == [
        "alpha-review"
    ]
    assert pages_r["candidates"]["high_friction_pages"][0]["transcripts"] == [
        str(cc_session)
    ]
    assert [p["slug"] for p in pages_r["candidates"]["high_flow_pages"]] == [
        "smooth-flow"
    ]
    assert [p["slug"] for p in pages_r["candidates"]["read_only_pages"]] == [
        "readonly-audit"
    ]
    assert [p["slug"] for p in pages_r["candidates"]["unopened_pages"]] == [
        "never-opened"
    ]

    deliv_r = report["deliveries"]
    assert deliv_r["deliveries_in_window"] == 1
    assert deliv_r["excluded_temp_deliveries"] == 1
    assert deliv_r["ephemeral_msgs_in_digests"] == 1

    cc_r = report["transcripts"]["claude_code"]
    assert cc_r["cli_sessions_with_leaf"] == 1
    assert cc_r["excluded_non_cli_runs"] == 1
    # Pre-boundary notice merged cleanly into first compact_boundary (no ghost duplicate!)
    assert cc_r["compactions"]["boundaries_in_leaf_sessions"] == 2
    assert len(cc_r["compactions"]["samples"]) == 2
    assert cc_r["compactions"]["samples"][0]["had_reload_notice"] is True
    assert cc_r["compactions"]["leaf_in_invoked_skills"] == 1
    assert cc_r["compactions"]["leaf_missing_from_invoked_skills"] == 1
    # Combined hook counted both delivery_inline and status_reminder;
    # first reminder ignored by text-only turn, second acted on across split thinking+tool_use
    assert cc_r["hook_categories"]["delivery_inline"]["count"] == 1
    assert cc_r["hook_categories"]["status_reminder"]["count"] == 2
    assert cc_r["status_reminders"]["acted_immediately"] == 1
    assert cc_r["status_reminders"]["ignored_immediately"] == 1
    assert cc_r["permission_and_sandbox_blocks"]["count"] == 1

    cdx_r = report["transcripts"]["codex"]
    assert cdx_r["jsonl_sessions_with_leaf"] == 1
    assert cdx_r["deliveries_seen"] == 1
    assert cdx_r["turn_aborted"] == 1
    assert cdx_r["permission_and_sandbox_blocks"]["count"] == 1
