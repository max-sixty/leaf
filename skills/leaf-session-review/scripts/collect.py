#!/usr/bin/env python3
"""Read-only collector over local Leaf state and agent harness transcripts.

Scans a time window (default: 14 days) across:
- Leaf state home (`pages/*/events.jsonl`, `pages/*/observations.jsonl`, `deliveries/*.json`)
- Local harness transcripts (Claude Code, Antigravity, Codex, Pi)

Prints a compact summary to stdout and writes the full JSON report (including
exact transcript paths and line numbers for qualitative inspection) to `--out`
or an auto-created temporary JSON file (use `--json` to print full JSON to stdout).

Uses only the Python standard library so any Leaf user can run it locally
without installing extra packages or CLI tools.
"""

from __future__ import annotations

import argparse
import json
import os
import re
import sqlite3
import statistics
import subprocess
import sys
import tempfile
from collections import Counter, defaultdict
from collections.abc import Sequence
from datetime import UTC, datetime, timedelta
from pathlib import Path
from typing import Any

LEAF_MARKER_RE = re.compile(
    rb"Leaf has new input|Leaf needs attention|This session holds the Leaf page|"
    rb"Leaf's turn-end check|leaf_delivery|leaf-delivery|leaf server start|"
    rb"leaf thread reply|leaf_leaf|mcp__leaf__"
)

OBS_FAST_RE = re.compile(
    rb'"type"\s*:\s*"(?:leaf_command|turn_end_check|fork_outcome|fork_asked|'
    rb"summary_fork|render_pass|watch|thread_title_generated|"
    rb'thread_title_failed|error|offline|click|toggle|wheel|session_start)"'
)

CC_SKIP_RE = re.compile(
    rb'"type"\s*:\s*"(?:api-request(?:-shape|-blob)?|file-history-snapshot|progress|queue-operation)"'
)

TEMP_PATH_MARKERS = ("/tmp/", "/var/folders/", "pytest")
TEMP_PROJECT_MARKERS = ("-tmp-", "private-tmp", "private-var-folders", "pytest")

TITLE_RE = re.compile(
    r"<(?:title|h1)[^>]*>(.*?)</(?:title|h1)>", re.IGNORECASE | re.DOTALL
)
TAG_STRIP_RE = re.compile(r"<[^>]+>")
DELIVERY_POINTER_RE = re.compile(r"Leaf has \d+ updates? from the user")
LEAF_SUBCMD_RE = re.compile(
    r"(?:^|(?:&&|\|\||[;\n(])\s*(?:[A-Z_][A-Z0-9_]*=\S+\s+)*)"
    r"(?:(?:\S*/)?bin/)?leaf\s+([a-z-]+(?:\s+[a-z-]+)?)"
)
PAGE_STATE_RE = re.compile(r"\bleaf\s+page\s+state\s+(\S+)(?:\s+(\S+))?")
DELIVERY_READ_JQ_RE = re.compile(r"\bleaf\s+delivery\s+read\b[^;\n]*\|\s*jq\b")
HEX_ID_RE = re.compile(r"\b[0-9a-f]{8}\b")
QUOTED_ID_RE = re.compile(r"'[0-9a-f]{8}'")
REFUSED_REASON_SUFFIX_RE = re.compile(r"\s*\(refused so that .*$", re.IGNORECASE)
LEAF_CHANGED_LINE_RE = re.compile(r'(?:^|\n)Leaf changed "')

PERMISSION_MARKERS = (
    "denied by the claude code auto mode classifier",
    "blocked by classifier",
    "permission denied",
    "operation not permitted",
    "read-only file system",
    "outside the sandbox",
    "sandbox blocked",
    "not in writable_roots",
)

EXPECTED_BANNER_PREFIXES = (
    "Latest edit not shown:",
    "Lost the connection",
)

# Inline hook envelope overhead: INLINE_OPENING (79B) + "\n\n```json\n" + "\n```" (14B)
INLINE_WRAPPER_BYTES = 93
CLAUDE_HOOK_CONTEXT_BYTES = 9_990
DELIVERY_READ_BYTES = 24_000


def parse_iso(value: str) -> datetime:
    raw = value.strip()
    if len(raw) == 10 and raw[4] == "-" and raw[7] == "-":
        return datetime.fromisoformat(raw).replace(tzinfo=UTC)
    dt = datetime.fromisoformat(raw.replace("Z", "+00:00"))
    return dt.replace(tzinfo=UTC) if dt.tzinfo is None else dt.astimezone(UTC)


def parse_event_ts(value: Any) -> float | None:
    if not isinstance(value, str) or not value:
        return None
    try:
        return parse_iso(value).timestamp()
    except ValueError:
        return None


def pct(values: Sequence[int | float], p: float) -> float:
    if not values:
        return 0.0
    ordered = sorted(values)
    idx = min(len(ordered) - 1, round((p / 100.0) * (len(ordered) - 1)))
    return float(ordered[idx])


def summarize_dist(
    values: Sequence[int | float], *, ndigits: int = 1
) -> dict[str, Any]:
    if not values:
        return {"n": 0}
    return {
        "n": len(values),
        "sum": round(sum(values), ndigits),
        "min": round(min(values), ndigits),
        "p50": round(pct(values, 50), ndigits),
        "p90": round(pct(values, 90), ndigits),
        "p95": round(pct(values, 95), ndigits),
        "max": round(max(values), ndigits),
        "mean": round(statistics.mean(values), ndigits),
    }


def file_matches_re(
    path: Path, pattern: re.Pattern[bytes], chunk_size: int = 524_288
) -> bool:
    """Stream-scan raw bytes with a compiled regex without loading huge files into RAM."""
    overlap = b""
    try:
        with path.open("rb") as fh:
            while chunk := fh.read(chunk_size):
                buf = overlap + chunk
                if pattern.search(buf):
                    return True
                overlap = buf[-64:]
    except OSError:
        return False
    return False


def open_dir_entries(path: Path) -> tuple[str, list[os.DirEntry[str]]]:
    """List directory entries while distinguishing missing vs permission-denied."""
    try:
        with os.scandir(path) as it:
            return "scanned", list(it)
    except FileNotFoundError:
        return "missing", []
    except PermissionError:
        return "unreadable", []
    except OSError:
        return "unreadable", []


def resolve_state_home(explicit: str | None) -> Path:
    if explicit:
        return Path(explicit).expanduser()
    xdg = os.environ.get("XDG_STATE_HOME")
    return (
        Path(xdg).expanduser() / "leaf"
        if xdg
        else Path.home() / ".local" / "state" / "leaf"
    )


def detect_leaf_version() -> str | None:
    plugin_bin = Path(__file__).resolve().parents[3] / "bin" / "leaf"
    candidates = ["leaf"] + ([str(plugin_bin)] if plugin_bin.is_file() else [])
    for launcher in candidates:
        try:
            proc = subprocess.run(
                [launcher, "--version"],
                capture_output=True,
                text=True,
                timeout=5,
                check=False,
            )
            if proc.returncode == 0 and proc.stdout.strip():
                return proc.stdout.strip()
        except (OSError, subprocess.SubprocessError):
            continue
    return None


def extract_page_title(page_dir: Path) -> str:
    idx = page_dir / "index.html"
    if not idx.is_file():
        return page_dir.name
    try:
        head = idx.read_text(encoding="utf-8", errors="replace")[:8192]
    except OSError:
        return page_dir.name
    match = TITLE_RE.search(head)
    if not match:
        return page_dir.name
    return " ".join(TAG_STRIP_RE.sub("", match.group(1)).split())[:90] or page_dir.name


def normalize_refusal(text: str) -> str:
    line = " ".join(text.strip().splitlines()[:1]).strip()
    line = REFUSED_REASON_SUFFIX_RE.sub("", line).strip()
    line = QUOTED_ID_RE.sub("'<id>'", line)
    line = HEX_ID_RE.sub("<id>", line)
    line = re.sub(r"/[^\s'\"`]+", "<path>", line)
    return line[:140].strip()


def is_leaf_skill_name(name: str) -> bool:
    """Match the shipped Leaf skill (`leaf`, `leaf:leaf`, `<ns>:leaf`), not `developing-leaf`."""
    low = name.strip().lower()
    return low in {"leaf", "leaf:leaf"} or low.endswith(":leaf")


def _scan_one_page_events(
    evf: Path,
    slug: str,
    since_ts: float,
    until_ts: float,
    unanswered_cutoff_ts: float,
) -> dict[str, Any]:
    out: dict[str, Any] = {
        "sessions": set(),
        "event_kinds": Counter(),
        "user_event_kinds": Counter(),
        "lifetime_user_events": 0,
        "user_events": 0,
        "seen_events": 0,
        "comments": 0,
        "actions": 0,
        "undos": 0,
        "edits": 0,
        "design_comments": 0,
        "drawing_comments": 0,
        "reactions": 0,
        "revisions": 0,
        "versions": 0,
        "reanchor_section": 0,
        "reanchor_detached": 0,
        "render_events_with_findings": 0,
        "render_findings": 0,
        "event_errors": Counter(),
        "ephemeral_replies": 0,
        "spoken_replies": 0,
        "thread_lengths_all": [],
        "thread_lengths_spoken": [],
        "threads_elided_all": 0,
        "threads_elided_spoken": 0,
        "pickup_s": [],
        "first_feedback_s": [],
        "answer_s": [],
        "slow_pickups": [],
        "unanswered": [],
        "design_snippets": [],
    }
    if not evf.exists():
        return out

    parent_root: dict[str, str] = {}
    threads_all: dict[str, list[dict[str, Any]]] = {}
    threads_spoken: dict[str, list[dict[str, Any]]] = {}
    withdrawn_ids: set[str] = set()
    owed_msgs: dict[str, dict[str, Any]] = {}
    first_pickup_ts: dict[str, float] = {}
    first_start_ts: dict[str, float] = {}
    first_ephemeral_by_thread: dict[str, list[float]] = defaultdict(list)
    answers_by_id: dict[str, float] = {}
    agent_replies_by_thread: dict[str, list[float]] = defaultdict(list)
    agent_resolves_by_thread: dict[str, list[float]] = defaultdict(list)

    try:
        with evf.open("r", encoding="utf-8", errors="replace") as fh:
            for line in fh:
                try:
                    ev = json.loads(line)
                except json.JSONDecodeError:
                    continue
                if not isinstance(ev, dict):
                    continue
                kind = str(ev.get("kind") or "")
                ev_id = str(ev.get("id") or "")
                ev_ts = parse_event_ts(ev.get("ts"))
                in_window = ev_ts is not None and since_ts <= ev_ts <= until_ts
                author = ev.get("author")

                if author == "user" and kind not in ("read", "seen"):
                    out["lifetime_user_events"] += 1
                if ev.get("session") and in_window:
                    out["sessions"].add(str(ev["session"]))

                if kind == "comment" and ev_id:
                    parent_root[ev_id] = ev_id
                    threads_all[ev_id] = [ev]
                    threads_spoken[ev_id] = [ev]
                elif kind == "reply" and ev_id:
                    root = parent_root.get(str(ev.get("parent") or ""))
                    if root:
                        parent_root[ev_id] = root
                        threads_all[root].append(ev)
                        if not ev.get("ephemeral"):
                            threads_spoken[root].append(ev)
                elif kind == "undo" and ev.get("undoes"):
                    withdrawn_ids.add(str(ev["undoes"]))

                if (
                    kind == "pickup"
                    and ev.get("phase") == "opened"
                    and ev_ts is not None
                ):
                    for target in ev.get("events") or []:
                        tid = str(target)
                        if tid not in first_pickup_ts or ev_ts < first_pickup_ts[tid]:
                            first_pickup_ts[tid] = ev_ts
                elif kind == "start" and ev_ts is not None:
                    item = str(ev.get("item") or "")
                    if item and (
                        item not in first_start_ts or ev_ts < first_start_ts[item]
                    ):
                        first_start_ts[item] = ev_ts
                elif kind == "reply" and author == "agent" and ev_ts is not None:
                    root = parent_root.get(ev_id) or str(ev.get("parent") or "")
                    if ev.get("ephemeral"):
                        first_ephemeral_by_thread[root].append(ev_ts)
                    elif "failure" not in ev:
                        # Mirror `leaf.log.events.is_answer`: failure replies don't answer,
                        # and `responds` is a single string id (per kernel-registry.json).
                        agent_replies_by_thread[root].append(ev_ts)
                        resp = ev.get("responds")
                        if isinstance(resp, str) and resp:
                            if resp not in answers_by_id or ev_ts < answers_by_id[resp]:
                                answers_by_id[resp] = ev_ts
                elif (
                    kind == "resolve"
                    and author == "agent"
                    and ev_ts is not None
                    and ev.get("parent")
                ):
                    # Only agent resolves settle an owed update; user self-resolving
                    # an unanswered comment must not mask unanswered friction.
                    agent_resolves_by_thread[str(ev["parent"])].append(ev_ts)

                if not in_window:
                    continue

                out["event_kinds"][kind] += 1
                if kind == "activation":
                    out["revisions"] += 1
                elif kind == "note":
                    out["versions"] += 1
                elif kind == "seen":
                    out["seen_events"] += 1
                elif kind == "reanchor":
                    if ev.get("anchor") is None:
                        out["reanchor_detached"] += 1
                    else:
                        out["reanchor_section"] += 1
                elif kind == "render" and ev.get("findings"):
                    out["render_events_with_findings"] += 1
                    out["render_findings"] += len(ev["findings"])
                elif kind == "error":
                    out["event_errors"][str(ev.get("text") or "unknown")[:120]] += 1
                elif kind == "reply":
                    out[
                        "ephemeral_replies" if ev.get("ephemeral") else "spoken_replies"
                    ] += 1

                if author != "user":
                    continue
                if kind not in ("read", "seen"):
                    out["user_event_kinds"][kind] += 1
                    out["user_events"] += 1
                expects_attention = ev.get("attention", True) is not False
                if kind == "comment":
                    out["comments"] += 1
                    if ev.get("about") == "design":
                        out["design_comments"] += 1
                        txt = str(ev.get("text") or "")[:100]
                        if txt and len(out["design_snippets"]) < 3:
                            out["design_snippets"].append(txt)
                    if ev.get("drawing"):
                        out["drawing_comments"] += 1
                    if ev.get("emoji") or ev.get("token"):
                        out["reactions"] += 1
                    elif expects_attention and ev_id and ev_ts is not None:
                        owed_msgs[ev_id] = {
                            "id": ev_id,
                            "thread": ev_id,
                            "ts": ev_ts,
                            "text": str(ev.get("text") or "")[:90],
                        }
                elif kind == "reply":
                    if ev.get("emoji") or ev.get("token"):
                        out["reactions"] += 1
                    elif expects_attention and ev_id and ev_ts is not None:
                        root = parent_root.get(ev_id) or str(ev.get("parent") or "")
                        owed_msgs[ev_id] = {
                            "id": ev_id,
                            "thread": root,
                            "ts": ev_ts,
                            "text": str(ev.get("text") or "")[:90],
                        }
                elif kind == "action":
                    out["actions"] += 1
                elif kind == "undo":
                    out["undos"] += 1
                elif kind == "edit":
                    out["edits"] += 1
    except OSError:
        return out

    for tid, msgs in threads_all.items():
        msg_ts = [ts for m in msgs if (ts := parse_event_ts(m.get("ts"))) is not None]
        if not msg_ts or not any(since_ts <= ts <= until_ts for ts in msg_ts):
            continue
        all_len = len(msgs)
        spoken_len = len(threads_spoken.get(tid, []))
        out["thread_lengths_all"].append(all_len)
        out["thread_lengths_spoken"].append(spoken_len)
        if all_len > 8:
            out["threads_elided_all"] += 1
        if spoken_len > 8:
            out["threads_elided_spoken"] += 1

    for mid, info in owed_msgs.items():
        if mid in withdrawn_ids:
            continue
        sent_ts = info["ts"]
        thread = info["thread"]
        if mid in first_pickup_ts and first_pickup_ts[mid] >= sent_ts:
            dt_pickup = first_pickup_ts[mid] - sent_ts
            out["pickup_s"].append(dt_pickup)
            if dt_pickup > 60.0:
                out["slow_pickups"].append(
                    {
                        "page": slug,
                        "message_id": mid,
                        "pickup_s": round(dt_pickup, 1),
                        "text": info["text"],
                    }
                )

        ans_candidates = (
            (
                [answers_by_id[mid]]
                if mid in answers_by_id and answers_by_id[mid] >= sent_ts
                else []
            )
            + [r for r in agent_replies_by_thread.get(thread, ()) if r >= sent_ts]
            + [r for r in agent_resolves_by_thread.get(thread, ()) if r >= sent_ts]
        )
        ans_ts = min(ans_candidates) if ans_candidates else None

        fb_candidates = (
            (
                [first_start_ts[mid]]
                if mid in first_start_ts and first_start_ts[mid] >= sent_ts
                else []
            )
            + [e for e in first_ephemeral_by_thread.get(thread, ()) if e >= sent_ts]
            + ([ans_ts] if ans_ts is not None else [])
        )
        if fb_candidates:
            out["first_feedback_s"].append(min(fb_candidates) - sent_ts)

        if ans_ts is not None:
            out["answer_s"].append(ans_ts - sent_ts)
        elif sent_ts <= unanswered_cutoff_ts:
            out["unanswered"].append(
                {
                    "page": slug,
                    "page_path": str(evf.parent),
                    "message_id": mid,
                    "text": info["text"],
                    "picked_up": mid in first_pickup_ts,
                }
            )
    return out


def _scan_one_page_observations(
    obsf: Path,
    slug: str,
    since_ts: float,
    until_ts: float,
) -> dict[str, Any]:
    out: dict[str, Any] = {
        "sessions": set(),
        "cmd_counts": Counter(),
        "cmd_durations_ms": [],
        "cmd_refusals": Counter(),
        "cmd_refusal_examples": {},
        "clerk_outcomes": Counter(),
        "clerk_wrote": 0,
        "clerk_changed": 0,
        "clerk_told": 0,
        "clerk_uncached": [],
        "clerk_cache_read": [],
        "clerk_cache_create": [],
        "clerk_output": [],
        "clerk_findings": [],
        "line_fork_outcomes": Counter(),
        "line_fork_ms": [],
        "line_fork_uncached": [],
        "summary_fork_outcomes": Counter(),
        "summary_fork_uncached": [],
        "title_ok": 0,
        "title_fail": 0,
        "title_errors": Counter(),
        "render_pass_ms": [],
        "render_pass_findings": 0,
        "watch_endings": Counter(),
        "runtime_errors": Counter(),
        "expected_banners": Counter(),
        "offline": 0,
        "human_interactions": 0,
    }
    if not obsf.exists():
        return out

    headless_sessions: set[str] = set()
    try:
        with obsf.open("rb") as fh:
            for raw in fh:
                if not OBS_FAST_RE.search(raw):
                    continue
                try:
                    rec = json.loads(raw)
                except (json.JSONDecodeError, UnicodeDecodeError):
                    continue
                if not isinstance(rec, dict):
                    continue
                rtype = rec.get("type")
                if rtype == "session_start":
                    if "Headless" in str(rec.get("userAgent") or "") and rec.get(
                        "session"
                    ):
                        headless_sessions.add(str(rec["session"]))
                    continue
                rts = parse_event_ts(rec.get("ts"))
                if rts is not None and (rts < since_ts or rts > until_ts):
                    continue

                if rec.get("session") and rec.get("source") == "cli":
                    out["sessions"].add(str(rec["session"]))

                if rtype in ("click", "toggle", "wheel"):
                    if str(rec.get("session") or "") not in headless_sessions:
                        out["human_interactions"] += 1
                elif rtype == "leaf_command":
                    cmd_name = str(rec.get("command") or "?")
                    out["cmd_counts"][cmd_name] += 1
                    if isinstance(rec.get("durationMs"), (int, float)):
                        out["cmd_durations_ms"].append(float(rec["durationMs"]))
                    if rec.get("refused"):
                        key = (cmd_name, normalize_refusal(str(rec["refused"])))
                        out["cmd_refusals"][key] += 1
                        out["cmd_refusal_examples"].setdefault(
                            key,
                            {"page": slug, "session": str(rec.get("session") or "")},
                        )
                elif rtype == "turn_end_check":
                    if rec.get("failed"):
                        out["clerk_outcomes"]["failed"] += 1
                    elif rec.get("refused"):
                        out["clerk_outcomes"]["refused"] += 1
                    elif (
                        rec.get("asks")
                        or rec.get("findings")
                        or rec.get("wrote")
                        or rec.get("changed")
                    ):
                        out["clerk_outcomes"]["acted_or_flagged"] += 1
                    else:
                        out["clerk_outcomes"]["empty"] += 1
                    out["clerk_wrote"] += len(rec.get("wrote") or [])
                    out["clerk_changed"] += len(rec.get("changed") or [])
                    out["clerk_told"] += int(rec.get("told") or 0)
                    usage = rec.get("usage") or {}
                    if isinstance(usage.get("input_tokens"), int):
                        out["clerk_uncached"].append(usage["input_tokens"])
                    if isinstance(usage.get("cache_read_input_tokens"), int):
                        out["clerk_cache_read"].append(usage["cache_read_input_tokens"])
                    if isinstance(usage.get("cache_creation_input_tokens"), int):
                        out["clerk_cache_create"].append(
                            usage["cache_creation_input_tokens"]
                        )
                    if isinstance(usage.get("output_tokens"), int):
                        out["clerk_output"].append(usage["output_tokens"])
                    if len(out["clerk_findings"]) < 3:
                        for item in (rec.get("findings") or [])[:1]:
                            if isinstance(item, dict) and item.get("summary"):
                                out["clerk_findings"].append(
                                    {
                                        "page": slug,
                                        "kind": str(item.get("kind") or "?"),
                                        "summary": str(item["summary"])[:140],
                                    }
                                )
                elif rtype == "fork_outcome":
                    out["line_fork_outcomes"][str(rec.get("outcome") or "?")] += 1
                    if isinstance(rec.get("elapsedMs"), (int, float)):
                        out["line_fork_ms"].append(float(rec["elapsedMs"]))
                    usage = rec.get("usage") or {}
                    if isinstance(usage.get("input_tokens"), int):
                        out["line_fork_uncached"].append(usage["input_tokens"])
                elif rtype == "summary_fork":
                    out["summary_fork_outcomes"][str(rec.get("outcome") or "?")] += 1
                    usage = rec.get("usage") or {}
                    if isinstance(usage.get("input_tokens"), int):
                        out["summary_fork_uncached"].append(usage["input_tokens"])
                elif rtype == "thread_title_generated":
                    out["title_ok"] += 1
                elif rtype == "thread_title_failed":
                    out["title_fail"] += 1
                    err = (
                        f"{rec.get('error', '?')}: {str(rec.get('detail') or '')[:90]}"
                    )
                    out["title_errors"][" ".join(err.split())] += 1
                elif rtype == "render_pass":
                    if isinstance(rec.get("durationMs"), (int, float)):
                        out["render_pass_ms"].append(float(rec["durationMs"]))
                    if (rec.get("findings") or 0) > 0:
                        out["render_pass_findings"] += 1
                elif rtype == "watch":
                    out["watch_endings"][str(rec.get("ended") or "unknown")] += 1
                elif rtype == "error":
                    msg = str(rec.get("message") or "unknown")[:120]
                    if msg.startswith(EXPECTED_BANNER_PREFIXES):
                        out["expected_banners"][msg] += 1
                    else:
                        out["runtime_errors"][msg] += 1
                elif rtype == "offline":
                    out["offline"] += 1
    except OSError:
        return out
    return out


def scan_pages(
    state_home: Path,
    since_ts: float,
    until_ts: float,
    sources: dict[str, str],
) -> dict[str, Any]:
    status, entries = open_dir_entries(state_home / "pages")
    sources["leaf_pages"] = status
    if status != "scanned":
        return {"status": status}

    excluded_previews = 0
    active_pages = 0
    event_kinds: Counter[str] = Counter()
    user_event_kinds: Counter[str] = Counter()
    design_comments = drawing_comments = reaction_events = 0
    reanchor_section = reanchor_detached = render_events_with_findings = 0
    event_errors: Counter[str] = Counter()
    thread_lengths_all: list[int] = []
    thread_lengths_spoken: list[int] = []
    threads_elided_all = threads_elided_spoken = 0
    ephemeral_replies = spoken_replies = 0
    pickup_s: list[float] = []
    first_feedback_s: list[float] = []
    answer_s: list[float] = []
    slow_pickups_total = unanswered_total = 0
    slow_pickups: list[dict[str, Any]] = []
    unanswered_updates: list[dict[str, Any]] = []

    cmd_counts: Counter[str] = Counter()
    cmd_durations_ms: list[float] = []
    cmd_refusals_grouped: Counter[tuple[str, str]] = Counter()
    cmd_refusal_examples: dict[tuple[str, str], dict[str, str]] = {}
    clerk_outcomes: Counter[str] = Counter()
    clerk_wrote = clerk_changed = clerk_told = 0
    clerk_uncached: list[int] = []
    clerk_cache_read: list[int] = []
    clerk_cache_create: list[int] = []
    clerk_output: list[int] = []
    clerk_sample_findings: list[dict[str, str]] = []
    line_fork_outcomes: Counter[str] = Counter()
    line_fork_ms: list[float] = []
    line_fork_uncached: list[int] = []
    summary_fork_outcomes: Counter[str] = Counter()
    summary_fork_uncached: list[int] = []
    title_generated = title_failed = 0
    title_fail_errors: Counter[str] = Counter()
    render_pass_ms: list[float] = []
    render_pass_with_findings = 0
    watch_endings: Counter[str] = Counter()
    runtime_errors: Counter[str] = Counter()
    runtime_error_examples: dict[str, str] = {}
    expected_banners: Counter[str] = Counter()
    expected_banner_examples: dict[str, str] = {}
    offline_events = 0

    page_records: list[dict[str, Any]] = []
    unanswered_cutoff_ts = until_ts - 600.0

    for entry in entries:
        if not entry.is_dir():
            continue
        pdir = Path(entry.path)
        if (pdir / "preview.json").exists():
            excluded_previews += 1
            continue
        evf = pdir / "events.jsonl"
        obsf = pdir / "observations.jsonl"
        ev_mtime = evf.stat().st_mtime if evf.exists() else 0.0
        obs_mtime = obsf.stat().st_mtime if obsf.exists() else 0.0
        if max(ev_mtime, obs_mtime) < since_ts:
            continue

        active_pages += 1
        ev_r = _scan_one_page_events(
            evf, pdir.name, since_ts, until_ts, unanswered_cutoff_ts
        )
        obs_r = (
            _scan_one_page_observations(obsf, pdir.name, since_ts, until_ts)
            if obs_mtime >= since_ts
            else _scan_one_page_observations(
                pdir / "__missing__", pdir.name, since_ts, until_ts
            )
        )

        event_kinds.update(ev_r["event_kinds"])
        user_event_kinds.update(ev_r["user_event_kinds"])
        design_comments += ev_r["design_comments"]
        drawing_comments += ev_r["drawing_comments"]
        reaction_events += ev_r["reactions"]
        reanchor_section += ev_r["reanchor_section"]
        reanchor_detached += ev_r["reanchor_detached"]
        render_events_with_findings += ev_r["render_events_with_findings"]
        event_errors.update(ev_r["event_errors"])
        thread_lengths_all.extend(ev_r["thread_lengths_all"])
        thread_lengths_spoken.extend(ev_r["thread_lengths_spoken"])
        threads_elided_all += ev_r["threads_elided_all"]
        threads_elided_spoken += ev_r["threads_elided_spoken"]
        ephemeral_replies += ev_r["ephemeral_replies"]
        spoken_replies += ev_r["spoken_replies"]
        pickup_s.extend(ev_r["pickup_s"])
        first_feedback_s.extend(ev_r["first_feedback_s"])
        answer_s.extend(ev_r["answer_s"])
        slow_pickups_total += len(ev_r["slow_pickups"])
        if len(slow_pickups) < 25:
            slow_pickups.extend(ev_r["slow_pickups"][: 25 - len(slow_pickups)])
        unanswered_total += len(ev_r["unanswered"])
        if len(unanswered_updates) < 25:
            unanswered_updates.extend(
                ev_r["unanswered"][: 25 - len(unanswered_updates)]
            )

        cmd_counts.update(obs_r["cmd_counts"])
        cmd_durations_ms.extend(obs_r["cmd_durations_ms"])
        cmd_refusals_grouped.update(obs_r["cmd_refusals"])
        for k, ex in obs_r["cmd_refusal_examples"].items():
            cmd_refusal_examples.setdefault(k, ex)
        clerk_outcomes.update(obs_r["clerk_outcomes"])
        clerk_wrote += obs_r["clerk_wrote"]
        clerk_changed += obs_r["clerk_changed"]
        clerk_told += obs_r["clerk_told"]
        clerk_uncached.extend(obs_r["clerk_uncached"])
        clerk_cache_read.extend(obs_r["clerk_cache_read"])
        clerk_cache_create.extend(obs_r["clerk_cache_create"])
        clerk_output.extend(obs_r["clerk_output"])
        if len(clerk_sample_findings) < 10:
            clerk_sample_findings.extend(
                obs_r["clerk_findings"][: 10 - len(clerk_sample_findings)]
            )
        line_fork_outcomes.update(obs_r["line_fork_outcomes"])
        line_fork_ms.extend(obs_r["line_fork_ms"])
        line_fork_uncached.extend(obs_r["line_fork_uncached"])
        summary_fork_outcomes.update(obs_r["summary_fork_outcomes"])
        summary_fork_uncached.extend(obs_r["summary_fork_uncached"])
        title_generated += obs_r["title_ok"]
        title_failed += obs_r["title_fail"]
        title_fail_errors.update(obs_r["title_errors"])
        render_pass_ms.extend(obs_r["render_pass_ms"])
        render_pass_with_findings += obs_r["render_pass_findings"]
        watch_endings.update(obs_r["watch_endings"])
        for msg, cnt in obs_r["runtime_errors"].items():
            runtime_errors[msg] += cnt
            runtime_error_examples.setdefault(msg, pdir.name)
        for msg, cnt in obs_r["expected_banners"].items():
            expected_banners[msg] += cnt
            expected_banner_examples.setdefault(msg, pdir.name)
        offline_events += obs_r["offline"]

        page_refusals = sum(obs_r["cmd_refusals"].values())
        page_runtime_errors = sum(obs_r["runtime_errors"].values()) + sum(
            ev_r["event_errors"].values()
        )
        page_banners = sum(obs_r["expected_banners"].values())
        idx_bytes = (
            (pdir / "index.html").stat().st_size
            if (pdir / "index.html").exists()
            else 0
        )
        friction_score = (
            len(ev_r["unanswered"]) * 4
            + page_runtime_errors * 3
            + ev_r["design_comments"] * 3
            + ev_r["undos"] * 2
            + len(ev_r["slow_pickups"]) * 2
            + min(page_refusals, 6)
            + ev_r["reanchor_detached"]
            + min(page_banners, 2)
            + min(ev_r["render_findings"], 3)
        )
        page_records.append(
            {
                "slug": pdir.name,
                "path": str(pdir),
                "title": extract_page_title(pdir),
                "index_kb": round(idx_bytes / 1024, 1),
                "user_events": ev_r["user_events"],
                "lifetime_user_events": ev_r["lifetime_user_events"],
                "seen_events": ev_r["seen_events"],
                "human_interactions": obs_r["human_interactions"],
                "comments": ev_r["comments"],
                "actions": ev_r["actions"],
                "undos": ev_r["undos"],
                "edits": ev_r["edits"],
                "design_comments": ev_r["design_comments"],
                "design_snippets": ev_r["design_snippets"],
                "revisions": ev_r["revisions"],
                "versions": ev_r["versions"],
                "detached_reanchors": ev_r["reanchor_detached"],
                "unanswered": len(ev_r["unanswered"]),
                "slow_pickups": len(ev_r["slow_pickups"]),
                "cli_refusals": page_refusals,
                "runtime_errors": page_runtime_errors,
                "expected_banners": page_banners,
                "render_findings": ev_r["render_findings"],
                "median_reply_s": round(pct(ev_r["answer_s"], 50), 1)
                if ev_r["answer_s"]
                else None,
                "friction_score": friction_score,
                "sessions": sorted(ev_r["sessions"] | obs_r["sessions"])[:6],
            }
        )

    engagement_buckets: Counter[str] = Counter()
    for r in page_records:
        u = r["user_events"]
        if u > 15:
            engagement_buckets["deep_16_plus"] += 1
        elif u >= 4:
            engagement_buckets["moderate_4_to_15"] += 1
        elif u >= 1:
            engagement_buckets["light_1_to_3"] += 1
        elif r["lifetime_user_events"] > 0:
            engagement_buckets["prior_window_active"] += 1
        elif r["seen_events"] > 0 or r["human_interactions"] > 0:
            engagement_buckets["read_only_opened"] += 1
        else:
            engagement_buckets["unopened"] += 1

    high_friction = [
        r
        for r in sorted(
            page_records, key=lambda x: (-x["friction_score"], -x["user_events"])
        )
        if r["friction_score"] > 0
    ][:12]
    high_friction_slugs = {r["slug"] for r in high_friction[:6]}
    high_flow = [
        r
        for r in sorted(
            page_records,
            key=lambda x: (
                0 if (x["friction_score"] / max(1, x["user_events"])) <= 0.15 else 1,
                -(x["user_events"] * 2 + min(x["revisions"], 40)),
                x["median_reply_s"] if x["median_reply_s"] is not None else 9999.0,
            ),
        )
        if r["user_events"] >= 4
        and r["unanswered"] == 0
        and r["runtime_errors"] == 0
        and r["slug"] not in high_friction_slugs
        and (r["friction_score"] / max(1, r["user_events"])) <= 0.35
    ][:8]
    unopened_pages = [
        r
        for r in sorted(page_records, key=lambda x: (-x["index_kb"], -x["revisions"]))
        if r["lifetime_user_events"] == 0
        and r["seen_events"] == 0
        and r["human_interactions"] == 0
        and r["index_kb"] >= 2.0
    ][:8]
    read_only_pages = [
        r
        for r in sorted(
            page_records, key=lambda x: (-x["human_interactions"], -x["index_kb"])
        )
        if r["lifetime_user_events"] == 0
        and (r["seen_events"] > 0 or r["human_interactions"] > 0)
    ][:6]

    total_cmd_runs = sum(cmd_counts.values())
    total_cmd_refusals = sum(cmd_refusals_grouped.values())
    return {
        "active_pages": active_pages,
        "excluded_preview_pages": excluded_previews,
        "engagement_buckets": dict(engagement_buckets),
        "event_kinds": dict(event_kinds.most_common()),
        "user_event_kinds": dict(user_event_kinds.most_common()),
        "user_signals": {
            "design_comments": design_comments,
            "drawing_comments": drawing_comments,
            "reactions": reaction_events,
            "undos": user_event_kinds.get("undo", 0),
            "edits": user_event_kinds.get("edit", 0),
            "reanchor_survived_on_section": reanchor_section,
            "reanchor_detached": reanchor_detached,
            "render_events_with_findings": render_events_with_findings,
        },
        "threads": {
            "total_touched": len(thread_lengths_all),
            "ephemeral_replies": ephemeral_replies,
            "spoken_replies": spoken_replies,
            "elided_gt_8_all_msgs": threads_elided_all,
            "elided_gt_8_spoken_msgs": threads_elided_spoken,
            "length_spoken": summarize_dist(thread_lengths_spoken),
        },
        "responsiveness": {
            "pickup_s": summarize_dist(pickup_s),
            "first_feedback_s": summarize_dist(first_feedback_s),
            "answer_s": summarize_dist(answer_s),
            "slow_pickups_gt_60s": slow_pickups_total,
            "unanswered_gt_10m": unanswered_total,
            "slow_pickup_samples": slow_pickups[:10],
            "unanswered_samples": unanswered_updates[:10],
            "watch_endings": dict(watch_endings.most_common()),
        },
        "cli_commands": {
            "total_runs": total_cmd_runs,
            "total_refusals": total_cmd_refusals,
            "refusal_rate_pct": round(
                100.0 * total_cmd_refusals / max(1, total_cmd_runs), 2
            ),
            "duration_ms": summarize_dist(cmd_durations_ms),
            "top_commands": dict(cmd_counts.most_common(12)),
            "top_refusals": [
                {
                    "command": cmd,
                    "reason": reason,
                    "count": cnt,
                    "example": dict(cmd_refusal_examples[(cmd, reason)]),
                }
                for (cmd, reason), cnt in cmd_refusals_grouped.most_common(12)
            ],
        },
        "background_automation": {
            "clerk_turn_end_check": {
                "total_runs": sum(clerk_outcomes.values()),
                "outcomes": dict(clerk_outcomes),
                "wrote_items": clerk_wrote,
                "changed_items": clerk_changed,
                "told_items": clerk_told,
                "uncached_input_tokens": summarize_dist(clerk_uncached, ndigits=0),
                "cache_read_tokens": summarize_dist(clerk_cache_read, ndigits=0),
                "cache_creation_tokens": summarize_dist(clerk_cache_create, ndigits=0),
                "output_tokens": summarize_dist(clerk_output, ndigits=0),
                "sample_findings": clerk_sample_findings,
            },
            "line_fork": {
                "total_runs": sum(line_fork_outcomes.values()),
                "outcomes": dict(line_fork_outcomes),
                "elapsed_ms": summarize_dist(line_fork_ms, ndigits=0),
                "uncached_input_tokens": summarize_dist(line_fork_uncached, ndigits=0),
            },
            "summary_fork": {
                "total_runs": sum(summary_fork_outcomes.values()),
                "outcomes": dict(summary_fork_outcomes),
                "uncached_input_tokens": summarize_dist(
                    summary_fork_uncached, ndigits=0
                ),
            },
            "thread_titles": {
                "generated": title_generated,
                "failed": title_failed,
                "top_errors": dict(title_fail_errors.most_common(5)),
            },
            "render_pass": {
                "runs": len(render_pass_ms),
                "runs_with_findings": render_pass_with_findings,
                "duration_ms": summarize_dist(render_pass_ms, ndigits=0),
            },
        },
        "browser_health": {
            "offline_events": offline_events,
            "event_log_errors": dict(event_errors.most_common(8)),
            "runtime_errors": [
                {
                    "message": msg,
                    "count": cnt,
                    "example_page": runtime_error_examples[msg],
                }
                for msg, cnt in runtime_errors.most_common(10)
            ],
            "expected_banners": [
                {
                    "message": msg,
                    "count": cnt,
                    "example_page": expected_banner_examples[msg],
                }
                for msg, cnt in expected_banners.most_common(6)
            ],
        },
        "candidates": {
            "high_friction_pages": high_friction,
            "high_flow_pages": high_flow,
            "unopened_pages": unopened_pages,
            "read_only_pages": read_only_pages,
        },
    }


def scan_deliveries(
    state_home: Path,
    since_ts: float,
    until_ts: float,
    sources: dict[str, str],
) -> dict[str, Any]:
    status, entries = open_dir_entries(state_home / "deliveries")
    sources["leaf_deliveries"] = status
    if status != "scanned":
        return {"status": status}

    excluded_temp = 0
    totals: list[int] = []
    handling_bytes: list[int] = []
    threads_bytes: list[int] = []
    events_bytes: list[int] = []
    over_9990 = over_9990_without_handling = over_24000 = 0
    elided_threads = total_threads = ephemeral_in_digest = summarized_still_verbatim = 0
    anchor_types: Counter[str] = Counter()
    clause_bytes: Counter[str] = Counter()
    clause_counts: Counter[str] = Counter()

    for entry in entries:
        if not entry.name.endswith(".json"):
            continue
        try:
            st = entry.stat()
        except OSError:
            continue
        if st.st_mtime < since_ts or st.st_mtime > until_ts:
            continue
        try:
            data = json.loads(
                Path(entry.path).read_text(encoding="utf-8", errors="replace")
            )
        except (OSError, json.JSONDecodeError):
            continue
        if not isinstance(data, dict) or not isinstance(data.get("batches"), list):
            continue
        pages = [
            str(b.get("page") or "") for b in data["batches"] if isinstance(b, dict)
        ]
        if any(any(m in pg for m in TEMP_PATH_MARKERS) for pg in pages):
            excluded_temp += 1
            continue

        # Match Leaf's actual serialization: `json_block` uses `indent=1` for inline hook
        # deliveries (`hook_context_bytes = 9_990`), and `jsonl_line` uses compact JSON for
        # `READ_BYTES = 24_000`.
        inline_bytes = len(
            json.dumps(data, ensure_ascii=False, indent=1).encode("utf-8")
        )
        compact_bytes = len(
            json.dumps(data, ensure_ascii=False, separators=(",", ":")).encode("utf-8")
        )
        totals.append(inline_bytes)
        if inline_bytes + INLINE_WRAPPER_BYTES > CLAUDE_HOOK_CONTEXT_BYTES:
            over_9990 += 1
        if compact_bytes > DELIVERY_READ_BYTES:
            over_24000 += 1

        h_b = t_b = e_b = 0
        for batch in data["batches"]:
            if not isinstance(batch, dict):
                continue
            h_obj = batch.get("handling") or {}
            t_obj = batch.get("threads") or []
            e_obj = batch.get("events") or []
            h_b += len(json.dumps(h_obj, ensure_ascii=False, indent=1).encode("utf-8"))
            t_b += len(json.dumps(t_obj, ensure_ascii=False, indent=1).encode("utf-8"))
            e_b += len(json.dumps(e_obj, ensure_ascii=False, indent=1).encode("utf-8"))

            if isinstance(h_obj, dict):
                for text in h_obj.values():
                    if isinstance(text, str):
                        prefix = text[:72]
                        clause_counts[prefix] += 1
                        clause_bytes[prefix] += len(text.encode("utf-8"))

            for thread in t_obj:
                if not isinstance(thread, dict):
                    continue
                total_threads += 1
                if (thread.get("elided") or {}).get("messages", 0) > 0:
                    elided_threads += 1
                covered = {
                    mid
                    for s in (thread.get("summaries") or [])
                    if isinstance(s, dict)
                    for mid in (s.get("covers") or [])
                }
                for msg in thread.get("messages") or []:
                    if not isinstance(msg, dict):
                        continue
                    if msg.get("ephemeral"):
                        ephemeral_in_digest += 1
                    elif msg.get("id") in covered:
                        summarized_still_verbatim += 1

            for ev in e_obj:
                if not isinstance(ev, dict) or ev.get("kind") != "comment":
                    continue
                anchor = ev.get("anchor")
                if not anchor:
                    anchor_types[
                        "page_with_viewing" if ev.get("viewing") else "page_no_viewing"
                    ] += 1
                elif isinstance(anchor, dict) and anchor.get("quote"):
                    anchor_types[
                        "quote_with_context"
                        if (anchor.get("prefix") or anchor.get("suffix"))
                        else "quote_only"
                    ] += 1
                elif isinstance(anchor, dict) and anchor.get("part"):
                    anchor_types["section_and_part"] += 1
                elif isinstance(anchor, dict) and anchor.get("section"):
                    anchor_types["section_only"] += 1
                else:
                    anchor_types["other_anchor"] += 1

        if (
            inline_bytes + INLINE_WRAPPER_BYTES > CLAUDE_HOOK_CONTEXT_BYTES
            and (inline_bytes + INLINE_WRAPPER_BYTES - h_b) <= CLAUDE_HOOK_CONTEXT_BYTES
        ):
            over_9990_without_handling += 1
        handling_bytes.append(h_b)
        threads_bytes.append(t_b)
        events_bytes.append(e_b)

    total_sum = max(1, sum(totals))
    return {
        "deliveries_in_window": len(totals),
        "excluded_temp_deliveries": excluded_temp,
        "total_bytes": summarize_dist(totals, ndigits=0),
        "byte_shares_pct": {
            "handling": round(100.0 * sum(handling_bytes) / total_sum, 1),
            "threads": round(100.0 * sum(threads_bytes) / total_sum, 1),
            "events": round(100.0 * sum(events_bytes) / total_sum, 1),
        },
        "spills_over_9990": over_9990,
        "spills_avoided_without_handling": over_9990_without_handling,
        "spills_over_24000": over_24000,
        "digest_threads_total": total_threads,
        "digest_threads_elided": elided_threads,
        "ephemeral_msgs_in_digests": ephemeral_in_digest,
        "summarized_msgs_still_verbatim": summarized_still_verbatim,
        "comment_anchors": dict(anchor_types.most_common()),
        "top_handling_clauses": [
            {"prefix": k, "count": clause_counts[k], "total_kb": round(v / 1024, 1)}
            for k, v in clause_bytes.most_common(8)
        ],
    }


def classify_hook_text(text: str) -> list[tuple[str, int]]:
    """Classify all Leaf notices present in one hook_additional_context string."""
    encoded = len(text.encode("utf-8"))
    cats: list[str] = []
    if "Leaf has new input for your turn." in text:
        cats.append("delivery_inline")
    if DELIVERY_POINTER_RE.search(text):
        cats.append("delivery_pointer")
    if "This session holds the Leaf page" in text:
        cats.append("compact_reload_notice")
    if "Leaf needs attention:" in text:
        cats.append("needs_attention")
    if "Leaf's turn-end check" in text or LEAF_CHANGED_LINE_RE.search(text):
        cats.append("clerk_finding")
    if "From your last reply, Leaf" in text:
        cats.append("clerk_ask")
    if "Leaf summarized" in text or "Leaf's fork couldn't summarize" in text:
        cats.append("summary_fork_notice")
    if "Leaf: your status on" in text or "has shown no status line" in text:
        cats.append("status_reminder")
    if not cats:
        return []
    share = round(encoded / len(cats))
    return [(cat, share) for cat in cats]


def extract_tool_result_text(content: Any) -> str:
    if isinstance(content, str):
        return content
    if isinstance(content, list):
        return "\n".join(
            item["text"]
            for item in content
            if isinstance(item, dict) and isinstance(item.get("text"), str)
        )
    return ""


def _parse_inline_delivery_payload(text: str) -> dict[str, Any] | None:
    match = re.search(r"```json\n(.*?)\n```", text, re.DOTALL)
    if not match:
        return None
    try:
        parsed = json.loads(match.group(1))
    except json.JSONDecodeError:
        return None
    return parsed if isinstance(parsed, dict) else None


def _scan_claude_session(
    fpath: Path,
    state_home_str: str,
    since_ts: float,
    until_ts: float,
) -> dict[str, Any]:
    res: dict[str, Any] = {
        "is_cli": False,
        "title": "",
        "hook_bytes": Counter(),
        "hook_counts": Counter(),
        "cli_outputs": defaultdict(list),
        "hook_b": 0,
        "cli_b": 0,
        "ctx_b": 0,
        "deliveries": 0,
        "pointer_deliveries": 0,
        "page_state_after": 0,
        "page_state_elided": 0,
        "index_html_after": 0,
        "delivery_read": 0,
        "delivery_read_jq": 0,
        "status_acted": 0,
        "status_ignored": 0,
        "dup_digest_b": 0,
        "total_digest_b": 0,
        "compactions": [],
        "reload_notices": 0,
        "perm_blocks": [],
        "error_streaks": [],
    }
    tool_use_map: dict[str, tuple[str, str]] = {}
    seen_msg_ids: set[str] = set()
    pending_delivery: dict[str, Any] | None = None
    pending_compact: dict[str, Any] | None = None
    pending_status = False
    pending_status_msg_id: str | None = None
    saw_assistant_after_status = False
    consecutive_leaf_errors = 0

    def _flush_pending_status_ignored() -> None:
        nonlocal pending_status, pending_status_msg_id, saw_assistant_after_status
        if pending_status and saw_assistant_after_status:
            res["status_ignored"] += 1
            pending_status = False
            pending_status_msg_id = None
            saw_assistant_after_status = False

    try:
        with fpath.open("rb") as fh:
            for lineno, raw in enumerate(fh, 1):
                if CC_SKIP_RE.search(raw[:160]):
                    continue
                try:
                    obj = json.loads(raw)
                except (json.JSONDecodeError, UnicodeDecodeError):
                    continue
                if not isinstance(obj, dict):
                    continue

                if obj.get("entrypoint") == "cli":
                    res["is_cli"] = True
                if obj.get("type") == "ai-title" and obj.get("aiTitle"):
                    res["title"] = str(obj["aiTitle"])[:80]

                rec_ts = parse_event_ts(obj.get("timestamp"))
                if rec_ts is not None and (rec_ts < since_ts or rec_ts > until_ts):
                    continue

                if obj.get("subtype") == "compact_boundary":
                    seen_msg_ids.clear()
                    meta = obj.get("compactMetadata") or {}
                    # Merge into an immediately preceding pre-boundary SessionStart:compact notice
                    if (
                        pending_compact is not None
                        and pending_compact.get("trigger") == "pre-boundary-hook"
                        and pending_compact["tools_after"] == 0
                    ):
                        pending_compact["line"] = lineno
                        pending_compact["timestamp"] = obj.get("timestamp")
                        pending_compact["trigger"] = meta.get("trigger")
                        pending_compact["pre_tokens"] = meta.get("preTokens")
                    else:
                        pending_compact = {
                            "file": str(fpath),
                            "session": fpath.stem[:12],
                            "title": res["title"],
                            "line": lineno,
                            "timestamp": obj.get("timestamp"),
                            "trigger": meta.get("trigger"),
                            "pre_tokens": meta.get("preTokens"),
                            "leaf_in_invoked_skills": False,
                            "had_reload_notice": False,
                            "reread_skill_or_ref": False,
                            "tools_after": 0,
                        }
                        res["compactions"].append(pending_compact)
                    continue

                rtype = obj.get("type")
                if rtype == "attachment":
                    att = obj.get("attachment") or {}
                    atype = att.get("type")
                    if atype == "invoked_skills":
                        names = [
                            str(s.get("name") or "")
                            for s in (att.get("skills") or [])
                            if isinstance(s, dict)
                        ]
                        if (
                            pending_compact is not None
                            and pending_compact["tools_after"] == 0
                        ):
                            if any(is_leaf_skill_name(n) for n in names):
                                pending_compact["leaf_in_invoked_skills"] = True
                    elif atype == "hook_additional_context":
                        contents = att.get("content") or []
                        if isinstance(contents, str):
                            contents = [contents]
                        for text in contents:
                            if not isinstance(text, str):
                                continue
                            res["ctx_b"] += len(text.encode("utf-8"))
                            for cat, nb in classify_hook_text(text):
                                res["hook_bytes"][cat] += nb
                                res["hook_counts"][cat] += 1
                                res["hook_b"] += nb
                            if "This session holds the Leaf page" in text:
                                res["reload_notices"] += 1
                                if (
                                    pending_compact is not None
                                    and pending_compact["tools_after"] <= 1
                                ):
                                    pending_compact["had_reload_notice"] = True
                                else:
                                    pending_compact = {
                                        "file": str(fpath),
                                        "session": fpath.stem[:12],
                                        "title": res["title"],
                                        "line": lineno,
                                        "timestamp": obj.get("timestamp"),
                                        "trigger": "pre-boundary-hook",
                                        "pre_tokens": None,
                                        "leaf_in_invoked_skills": False,
                                        "had_reload_notice": True,
                                        "reread_skill_or_ref": False,
                                        "tools_after": 0,
                                    }
                                    res["compactions"].append(pending_compact)
                            if "Leaf has new input for your turn." in text:
                                res["deliveries"] += 1
                                elided = False
                                payload = _parse_inline_delivery_payload(text)
                                if payload:
                                    for batch in payload.get("batches") or []:
                                        if not isinstance(batch, dict):
                                            continue
                                        for th in batch.get("threads") or []:
                                            if not isinstance(th, dict):
                                                continue
                                            if (th.get("elided") or {}).get(
                                                "messages", 0
                                            ) > 0:
                                                elided = True
                                            for item in th.get("messages") or []:
                                                if not isinstance(item, dict):
                                                    continue
                                                mb = len(
                                                    json.dumps(
                                                        item, ensure_ascii=False
                                                    ).encode("utf-8")
                                                )
                                                res["total_digest_b"] += mb
                                                mid = item.get("id")
                                                if mid in seen_msg_ids:
                                                    res["dup_digest_b"] += mb
                                                elif mid:
                                                    seen_msg_ids.add(str(mid))
                                        for ev in batch.get("events") or []:
                                            if isinstance(ev, dict) and ev.get("id"):
                                                seen_msg_ids.add(str(ev["id"]))
                                pending_delivery = {
                                    "elided": elided,
                                    "counted_state": False,
                                    "counted_index": False,
                                    "steps": 0,
                                }
                            if DELIVERY_POINTER_RE.search(text):
                                res["pointer_deliveries"] += 1
                            if (
                                "Leaf: your status on" in text
                                or "has shown no status line" in text
                            ):
                                _flush_pending_status_ignored()
                                pending_status = True
                                pending_status_msg_id = None
                                saw_assistant_after_status = False

                elif rtype == "assistant":
                    msg_obj = obj.get("message") or {}
                    msg_id = str(msg_obj.get("id") or "") or None
                    content = msg_obj.get("content") or []
                    if not isinstance(content, list):
                        continue
                    tool_uses = [
                        b
                        for b in content
                        if isinstance(b, dict) and b.get("type") == "tool_use"
                    ]
                    if pending_status:
                        # Claude Code writes thinking, text, and tool_use blocks of one
                        # response as separate assistant lines sharing `message.id`.
                        if (
                            saw_assistant_after_status
                            and pending_status_msg_id is not None
                            and msg_id is not None
                            and msg_id != pending_status_msg_id
                        ):
                            _flush_pending_status_ignored()
                    if pending_status:
                        acted = any(
                            b.get("name") == "Bash"
                            and "leaf task start"
                            in str((b.get("input") or {}).get("command") or "")
                            for b in tool_uses
                        )
                        if acted:
                            res["status_acted"] += 1
                            pending_status = False
                            pending_status_msg_id = None
                            saw_assistant_after_status = False
                        else:
                            saw_assistant_after_status = True
                            if pending_status_msg_id is None and msg_id is not None:
                                pending_status_msg_id = msg_id

                    for blk in tool_uses:
                        tid = str(blk.get("id") or "")
                        tname = str(blk.get("name") or "")
                        tinp = blk.get("input") or {}
                        detail = ""
                        if tname == "Bash":
                            detail = str(tinp.get("command") or "")
                            if "leaf delivery read" in detail:
                                res["delivery_read"] += 1
                                if DELIVERY_READ_JQ_RE.search(detail):
                                    res["delivery_read_jq"] += 1
                            if pending_delivery is not None:
                                if (
                                    PAGE_STATE_RE.search(detail)
                                    and not pending_delivery["counted_state"]
                                ):
                                    res["page_state_after"] += 1
                                    if pending_delivery["elided"]:
                                        res["page_state_elided"] += 1
                                    pending_delivery["counted_state"] = True
                                if (
                                    "leaf thread reply" in detail
                                    and "--ephemeral" not in detail
                                ):
                                    pending_delivery = None
                        elif tname == "Read":
                            detail = str(tinp.get("file_path") or "")
                            if (
                                pending_delivery is not None
                                and detail.endswith("/index.html")
                                and not pending_delivery["counted_index"]
                            ):
                                res["index_html_after"] += 1
                                pending_delivery["counted_index"] = True
                            if pending_compact is not None and (
                                "skills/leaf/" in detail or "leaf/SKILL.md" in detail
                            ):
                                pending_compact["reread_skill_or_ref"] = True
                        elif tname == "Skill":
                            detail = str(tinp.get("skill") or "")
                            if pending_compact is not None and is_leaf_skill_name(
                                detail
                            ):
                                pending_compact["reread_skill_or_ref"] = True
                        elif tname in ("Write", "Edit"):
                            detail = str(tinp.get("file_path") or "")
                        elif "leaf" in tname.lower():
                            detail = json.dumps(tinp, ensure_ascii=False)[:120]
                        tool_use_map[tid] = (tname, detail)

                        if pending_compact is not None:
                            pending_compact["tools_after"] += 1
                            if pending_compact["tools_after"] >= 5:
                                pending_compact = None
                        if pending_delivery is not None:
                            pending_delivery["steps"] += 1
                            if pending_delivery["steps"] >= 5:
                                pending_delivery = None

                elif rtype == "user":
                    _flush_pending_status_ignored()
                    content = (obj.get("message") or {}).get("content")
                    if isinstance(content, str):
                        res["ctx_b"] += len(content.encode("utf-8"))
                    elif isinstance(content, list):
                        for blk in content:
                            if (
                                not isinstance(blk, dict)
                                or blk.get("type") != "tool_result"
                            ):
                                continue
                            rtext = extract_tool_result_text(blk.get("content"))
                            rlen = len(rtext.encode("utf-8"))
                            res["ctx_b"] += rlen
                            tid = str(blk.get("tool_use_id") or "")
                            if tid not in tool_use_map:
                                continue
                            tname, detail = tool_use_map[tid]
                            m_leaf = (
                                LEAF_SUBCMD_RE.search(detail)
                                if tname == "Bash"
                                else None
                            )
                            is_leaf_mcp = tname.startswith(("mcp__leaf__", "leaf_leaf"))
                            is_leaf_call = (
                                bool(m_leaf)
                                or is_leaf_mcp
                                or (
                                    tname in ("Write", "Edit", "Read")
                                    and (
                                        state_home_str in detail
                                        or "/.local/state/leaf/" in detail
                                    )
                                )
                            )
                            if m_leaf:
                                subcmd = m_leaf.group(1)
                                parts = subcmd.split()
                                if parts[0] in ("wait", "hook", "mcp"):
                                    subcmd = parts[0]
                                elif len(parts) == 2 and parts[1].startswith(
                                    ("/", "-")
                                ):
                                    subcmd = parts[0]
                                res["cli_outputs"][subcmd].append(rlen)
                                res["cli_b"] += rlen
                                if blk.get("is_error"):
                                    consecutive_leaf_errors += 1
                                    if (
                                        consecutive_leaf_errors == 2
                                        and len(res["error_streaks"]) < 5
                                    ):
                                        res["error_streaks"].append(
                                            {
                                                "file": str(fpath),
                                                "session": fpath.stem[:12],
                                                "line": lineno,
                                                "command": detail[:120],
                                                "error": rtext[:160],
                                            }
                                        )
                                else:
                                    consecutive_leaf_errors = 0
                            elif tname == "Read" and "skills/leaf/" in detail:
                                res["cli_outputs"]["Read:leaf_skill_or_ref"].append(
                                    rlen
                                )
                                res["cli_b"] += rlen

                            if is_leaf_call and blk.get("is_error"):
                                low = rtext.lower()
                                if any(pm in low for pm in PERMISSION_MARKERS):
                                    res["perm_blocks"].append(
                                        {
                                            "file": str(fpath),
                                            "session": fpath.stem[:12],
                                            "line": lineno,
                                            "tool": tname,
                                            "target": detail[:120],
                                            "snippet": rtext[:160],
                                        }
                                    )
                elif (
                    obj.get("subtype") == "turn_duration"
                    or "interruptedMessageId" in obj
                ):
                    _flush_pending_status_ignored()
    except OSError:
        return res
    _flush_pending_status_ignored()
    return res


def scan_claude_code(
    state_home: Path,
    since_ts: float,
    until_ts: float,
    sources: dict[str, str],
    session_files: dict[str, str],
) -> dict[str, Any]:
    config_dir = Path(
        os.environ.get("CLAUDE_CONFIG_DIR") or (Path.home() / ".claude")
    ).expanduser()
    status, proj_entries = open_dir_entries(config_dir / "projects")
    sources["claude_code"] = status
    if status != "scanned":
        return {"status": status}

    candidate_files: list[Path] = []
    excluded_temp_dirs = 0
    for proj in proj_entries:
        if not proj.is_dir():
            continue
        if any(m in proj.name for m in TEMP_PROJECT_MARKERS):
            excluded_temp_dirs += 1
            continue
        p_status, items = open_dir_entries(Path(proj.path))
        if p_status != "scanned":
            continue
        for item in items:
            if not item.name.endswith(".jsonl") or not item.is_file():
                continue
            try:
                st = item.stat()
            except OSError:
                continue
            # Append-only transcripts can receive writes after `--until`; only gate on `< since_ts`.
            if st.st_mtime < since_ts:
                continue
            p = Path(item.path)
            if file_matches_re(p, LEAF_MARKER_RE):
                candidate_files.append(p)

    state_home_str = str(state_home)
    excluded_non_cli = 0
    hook_cat_bytes: Counter[str] = Counter()
    hook_cat_counts: Counter[str] = Counter()
    cli_output_sizes: dict[str, list[int]] = defaultdict(list)
    compaction_incidents: list[dict[str, Any]] = []
    compactions_with_reload_notice = 0
    post_delivery_total = post_delivery_pointer = 0
    post_delivery_page_state = post_delivery_page_state_elided = (
        post_delivery_index_html
    ) = 0
    delivery_read_total = delivery_read_piped_jq = 0
    status_rem_acted = status_rem_ignored = 0
    dup_digest_bytes = total_digest_bytes = 0
    perm_blocks_total = 0
    permission_blocks: list[dict[str, Any]] = []
    cli_error_streaks: list[dict[str, Any]] = []
    sessions: list[dict[str, Any]] = []

    for fpath in candidate_files:
        r = _scan_claude_session(fpath, state_home_str, since_ts, until_ts)
        if not r["is_cli"]:
            excluded_non_cli += 1
            continue
        session_files[fpath.stem] = str(fpath)
        hook_cat_bytes.update(r["hook_bytes"])
        hook_cat_counts.update(r["hook_counts"])
        for k, vals in r["cli_outputs"].items():
            cli_output_sizes[k].extend(vals)
        compaction_incidents.extend(r["compactions"])
        compactions_with_reload_notice += r["reload_notices"]
        post_delivery_total += r["deliveries"]
        post_delivery_pointer += r["pointer_deliveries"]
        post_delivery_page_state += r["page_state_after"]
        post_delivery_page_state_elided += r["page_state_elided"]
        post_delivery_index_html += r["index_html_after"]
        delivery_read_total += r["delivery_read"]
        delivery_read_piped_jq += r["delivery_read_jq"]
        status_rem_acted += r["status_acted"]
        status_rem_ignored += r["status_ignored"]
        dup_digest_bytes += r["dup_digest_b"]
        total_digest_bytes += r["total_digest_b"]
        perm_blocks_total += len(r["perm_blocks"])
        if len(permission_blocks) < 20:
            permission_blocks.extend(r["perm_blocks"][: 20 - len(permission_blocks)])
        if len(cli_error_streaks) < 15:
            cli_error_streaks.extend(r["error_streaks"][: 15 - len(cli_error_streaks)])

        boundaries_n = sum(
            1 for c in r["compactions"] if c.get("trigger") != "pre-boundary-hook"
        )
        sessions.append(
            {
                "session": fpath.stem[:12],
                "file": str(fpath),
                "project": fpath.parent.name,
                "title": r["title"],
                "deliveries": r["deliveries"],
                "compactions": boundaries_n,
                "permission_blocks": len(r["perm_blocks"]),
                "leaf_hook_kb": round(r["hook_b"] / 1024, 1),
                "leaf_cli_kb": round(r["cli_b"] / 1024, 1),
                "total_ctx_kb": round(r["ctx_b"] / 1024, 1),
                "leaf_share_pct": round(
                    100.0 * (r["hook_b"] + r["cli_b"]) / max(1, r["ctx_b"]), 1
                ),
            }
        )

    real_boundaries = [
        c for c in compaction_incidents if c.get("trigger") != "pre-boundary-hook"
    ]
    compactions_leaf_in_invoked = sum(
        1 for c in real_boundaries if c["leaf_in_invoked_skills"]
    )
    compactions_leaf_missing_invoked = (
        len(real_boundaries) - compactions_leaf_in_invoked
    )
    compactions_followed_by_reread = sum(
        1 for c in compaction_incidents if c["reread_skill_or_ref"]
    )
    rem_total = status_rem_acted + status_rem_ignored

    sessions.sort(key=lambda s: (-s["leaf_hook_kb"], -s["compactions"]))
    return {
        "cli_sessions_with_leaf": len(sessions),
        "excluded_non_cli_runs": excluded_non_cli,
        "excluded_temp_project_dirs": excluded_temp_dirs,
        "hook_categories": {
            k: {
                "count": hook_cat_counts[k],
                "total_kb": round(v / 1024, 1),
                "avg_bytes": round(v / max(1, hook_cat_counts[k])),
            }
            for k, v in hook_cat_bytes.most_common()
        },
        "compactions": {
            "boundaries_in_leaf_sessions": len(real_boundaries),
            "leaf_in_invoked_skills": compactions_leaf_in_invoked,
            "leaf_missing_from_invoked_skills": compactions_leaf_missing_invoked,
            "reload_notices_sent": compactions_with_reload_notice,
            "followed_by_skill_reread": compactions_followed_by_reread,
            "samples": compaction_incidents[:15],
        },
        "post_delivery": {
            "inline_deliveries": post_delivery_total,
            "pointer_deliveries": post_delivery_pointer,
            "called_page_state": post_delivery_page_state,
            "called_page_state_when_elided": post_delivery_page_state_elided,
            "read_index_html": post_delivery_index_html,
            "delivery_read_calls": delivery_read_total,
            "delivery_read_piped_to_jq": delivery_read_piped_jq,
            "digest_dup_pct": round(
                100.0 * dup_digest_bytes / max(1, total_digest_bytes), 1
            ),
        },
        "status_reminders": {
            "acted_immediately": status_rem_acted,
            "ignored_immediately": status_rem_ignored,
            "compliance_pct": round(100.0 * status_rem_acted / rem_total, 1)
            if rem_total
            else None,
        },
        "permission_and_sandbox_blocks": {
            "count": perm_blocks_total,
            "samples": permission_blocks[:10],
        },
        "cli_error_streaks": cli_error_streaks[:10],
        "top_cli_outputs_by_bytes": {
            k: summarize_dist(v, ndigits=0)
            for k, v in sorted(cli_output_sizes.items(), key=lambda kv: -sum(kv[1]))[
                :10
            ]
        },
        "top_sessions": sessions[:15],
    }


def _read_agy_summaries(root: Path) -> dict[str, dict[str, Any]]:
    db = root / "conversation_summaries.db"
    if not db.is_file():
        return {}
    out: dict[str, dict[str, Any]] = {}
    try:
        conn = sqlite3.connect(f"file:{db}?mode=ro", uri=True, timeout=2.0)
        try:
            rows = conn.execute(
                "SELECT conversation_id, parent_conversation_id, title, workspace_uris "
                "FROM conversation_summaries"
            ).fetchall()
            for cid, parent, title, ws in rows:
                out[str(cid)] = {
                    "is_subagent": bool(parent),
                    "title": str(title or "")[:80],
                    "workspace": str(ws or "")[:120],
                }
        finally:
            conn.close()
    except sqlite3.Error:
        pass
    return out


def scan_antigravity(
    since_ts: float,
    until_ts: float,
    sources: dict[str, str],
    session_files: dict[str, str],
) -> dict[str, Any]:
    roots = [
        ("desktop", Path.home() / ".gemini" / "antigravity"),
        ("cli", Path.home() / ".gemini" / "antigravity-cli"),
    ]
    scanned_roots: list[tuple[str, Path, list[os.DirEntry[str]]]] = []
    unreadable_any = False
    for name, root in roots:
        st, entries = open_dir_entries(root / "brain")
        if st == "scanned":
            scanned_roots.append((name, root, entries))
        elif st == "unreadable":
            unreadable_any = True
            sources[f"antigravity_{name}"] = "unreadable"

    if not scanned_roots:
        sources["antigravity"] = "unreadable" if unreadable_any else "missing"
        return {"status": sources["antigravity"]}
    sources["antigravity"] = "scanned"

    hook_bytes: Counter[str] = Counter()
    hook_counts: Counter[str] = Counter()
    checkpoints_total = error_messages_total = 0
    conversations: list[dict[str, Any]] = []
    checkpoint_samples: list[dict[str, Any]] = []

    for surface, root, conv_entries in scanned_roots:
        summaries = _read_agy_summaries(root)
        for entry in conv_entries:
            if not entry.is_dir():
                continue
            logs_dir = Path(entry.path) / ".system_generated" / "logs"
            tpath = logs_dir / "transcript_full.jsonl"
            if not tpath.is_file():
                tpath = logs_dir / "transcript.jsonl"
            if not tpath.is_file():
                continue
            try:
                st = tpath.stat()
            except OSError:
                continue
            if st.st_mtime < since_ts:
                continue
            if not file_matches_re(tpath, LEAF_MARKER_RE):
                continue

            cid = entry.name
            session_files[cid] = str(tpath)
            meta = summaries.get(cid, {})
            conv_hook_b = conv_deliveries = conv_checkpoints = conv_errors = 0

            try:
                with tpath.open("rb") as fh:
                    for lineno, raw in enumerate(fh, 1):
                        if (
                            b'"SYSTEM_MESSAGE"' not in raw
                            and b'"CHECKPOINT"' not in raw
                            and b'"ERROR_MESSAGE"' not in raw
                        ):
                            continue
                        try:
                            obj = json.loads(raw)
                        except (json.JSONDecodeError, UnicodeDecodeError):
                            continue
                        rts = parse_event_ts(obj.get("created_at"))
                        if rts is not None and (rts < since_ts or rts > until_ts):
                            continue
                        rtype = obj.get("type")
                        if rtype == "CHECKPOINT":
                            conv_checkpoints += 1
                            checkpoints_total += 1
                            if len(checkpoint_samples) < 12:
                                checkpoint_samples.append(
                                    {
                                        "surface": surface,
                                        "conversation": cid[:12],
                                        "title": meta.get("title", ""),
                                        "file": str(tpath),
                                        "line": lineno,
                                    }
                                )
                        elif rtype == "ERROR_MESSAGE":
                            conv_errors += 1
                            error_messages_total += 1
                        elif rtype == "SYSTEM_MESSAGE":
                            text = str(obj.get("content") or "")
                            if "Leaf has new input" in text:
                                conv_deliveries += 1
                            for cat, nb in classify_hook_text(text):
                                hook_bytes[cat] += nb
                                hook_counts[cat] += 1
                                conv_hook_b += nb
            except OSError:
                continue

            conversations.append(
                {
                    "surface": surface,
                    "conversation": cid[:12],
                    "is_subagent": meta.get("is_subagent", False),
                    "title": meta.get("title", ""),
                    "file": str(tpath),
                    "deliveries": conv_deliveries,
                    "checkpoints": conv_checkpoints,
                    "errors": conv_errors,
                    "leaf_hook_kb": round(conv_hook_b / 1024, 1),
                }
            )

    conversations.sort(
        key=lambda c: (-c["deliveries"], -c["leaf_hook_kb"], -c["checkpoints"])
    )
    root_convs = [c for c in conversations if not c["is_subagent"]]
    return {
        "conversations_with_leaf": len(conversations),
        "root_conversations_with_leaf": len(root_convs),
        "checkpoints_in_leaf_conversations": checkpoints_total,
        "error_messages_in_leaf_conversations": error_messages_total,
        "hook_categories": {
            k: {"count": hook_counts[k], "total_kb": round(v / 1024, 1)}
            for k, v in hook_bytes.most_common()
        },
        "checkpoint_samples": checkpoint_samples,
        "top_conversations": conversations[:12],
    }


def _iter_jsonl_scandir(
    root: Path,
    since_ts: float,
    since_ym: tuple[int, int] | None = None,
) -> tuple[str, list[Path]]:
    """Walk JSONL files using os.scandir, surfacing PermissionError at the root."""
    status, root_entries = open_dir_entries(root)
    if status != "scanned":
        return status, []

    matched: list[Path] = []
    unreadable_sub = False

    def walk(
        entries: list[os.DirEntry[str]], depth: int, ymd_prefix: tuple[int, ...]
    ) -> None:
        nonlocal unreadable_sub
        for entry in entries:
            if entry.is_dir(follow_symlinks=False):
                if since_ym is not None and entry.name.isdigit() and depth < 2:
                    val = int(entry.name)
                    nxt = (*ymd_prefix, val)
                    if len(nxt) == 1 and val < since_ym[0]:
                        continue
                    if len(nxt) == 2 and nxt < since_ym:
                        continue
                else:
                    nxt = ymd_prefix
                sub_status, sub_entries = open_dir_entries(Path(entry.path))
                if sub_status == "unreadable":
                    unreadable_sub = True
                elif sub_status == "scanned":
                    walk(sub_entries, depth + 1, nxt)
            elif entry.name.endswith(".jsonl"):
                try:
                    st = entry.stat()
                except OSError:
                    continue
                if st.st_mtime >= since_ts:
                    matched.append(Path(entry.path))

    walk(root_entries, 0, ())
    return ("unreadable" if unreadable_sub and not matched else "scanned"), matched


def _is_codex_leaf_call(name: str, args_text: str, state_home_str: str) -> bool:
    if "leaf" in name.lower():
        return True
    if state_home_str in args_text or "/.local/state/leaf/" in args_text:
        return True
    return bool(LEAF_SUBCMD_RE.search(args_text))


def scan_codex(
    state_home: Path,
    since_dt: datetime,
    since_ts: float,
    until_ts: float,
    sources: dict[str, str],
) -> dict[str, Any]:
    codex_home = Path(
        os.environ.get("CODEX_HOME") or (Path.home() / ".codex")
    ).expanduser()
    home_status, _ = open_dir_entries(codex_home)
    if home_status != "scanned":
        sources["codex"] = home_status
        return {"status": home_status}

    desktop_dbs = sorted(codex_home.glob("thread_history_*.sqlite"))
    all_paths: list[Path] = []
    scanned_any = False
    unreadable_any = False
    for sub, ym in (
        ("sessions", (since_dt.year, since_dt.month)),
        ("archived_sessions", None),
    ):
        st, found = _iter_jsonl_scandir(codex_home / sub, since_ts, since_ym=ym)
        if st == "scanned":
            scanned_any = True
            all_paths.extend(found)
        elif st == "unreadable":
            unreadable_any = True

    if not scanned_any and not desktop_dbs:
        sources["codex"] = "unreadable" if unreadable_any else "missing"
        return {"status": sources["codex"]}
    sources["codex"] = (
        "unreadable" if (unreadable_any and not scanned_any) else "scanned"
    )

    state_home_str = str(state_home)
    rollouts: list[dict[str, Any]] = []
    deliveries_total = turn_aborted_total = compactions_total = perm_blocks_total = 0
    perm_blocks: list[dict[str, Any]] = []

    for path in all_paths:
        if not file_matches_re(path, LEAF_MARKER_RE):
            continue

        deliv = aborted = compacted = 0
        sess_perm_blocks: list[dict[str, Any]] = []
        leaf_call_ids: dict[str, str] = {}
        try:
            with path.open("rb") as fh:
                for lineno, raw in enumerate(fh, 1):
                    interesting = (
                        b"Leaf has new input" in raw
                        or b"leaf_delivery" in raw
                        or b"<leaf-delivery" in raw
                        or b'"turn_aborted"' in raw
                        or b'"context_compacted"' in raw
                        or b'"type":"compacted"' in raw
                        or b'"function_call"' in raw
                        or b'"custom_tool_call"' in raw
                        or b'"function_call_output"' in raw
                        or b'"custom_tool_call_output"' in raw
                    )
                    if not interesting:
                        continue
                    try:
                        obj = json.loads(raw)
                    except (json.JSONDecodeError, UnicodeDecodeError):
                        continue
                    rts = parse_event_ts(obj.get("timestamp"))
                    if rts is not None and (rts < since_ts or rts > until_ts):
                        continue

                    payload = (
                        obj.get("payload")
                        if isinstance(obj.get("payload"), dict)
                        else {}
                    )
                    ptype = str(payload.get("type") or "")
                    if ptype in ("function_call", "custom_tool_call"):
                        cid = str(payload.get("call_id") or payload.get("id") or "")
                        cname = str(payload.get("name") or "")
                        cargs = str(
                            payload.get("arguments") or payload.get("input") or ""
                        )
                        if cid and _is_codex_leaf_call(cname, cargs, state_home_str):
                            leaf_call_ids[cid] = f"{cname}:{cargs[:100]}"
                    elif ptype in ("function_call_output", "custom_tool_call_output"):
                        cid = str(payload.get("call_id") or payload.get("id") or "")
                        out_str = str(payload.get("output") or "")
                        if payload.get("name") == "leaf_delivery" or (
                            cid in leaf_call_ids
                            and "leaf_delivery" in leaf_call_ids[cid]
                        ):
                            deliv += 1
                        if cid in leaf_call_ids:
                            low = out_str.lower()
                            if any(pm in low for pm in PERMISSION_MARKERS):
                                sess_perm_blocks.append(
                                    {
                                        "file": str(path),
                                        "line": lineno,
                                        "call": leaf_call_ids[cid],
                                        "snippet": out_str[:160],
                                    }
                                )
                    elif ptype == "message":
                        msg_text = str(payload.get("content") or "")
                        if (
                            "Leaf has new input" in msg_text
                            or "<leaf-delivery" in msg_text
                        ):
                            deliv += 1
                    elif ptype == "turn_aborted":
                        aborted += 1
                    if obj.get("type") == "compacted" or ptype == "context_compacted":
                        compacted += 1
        except OSError:
            continue

        if deliv == 0 and aborted == 0 and compacted == 0 and not sess_perm_blocks:
            continue
        deliveries_total += deliv
        turn_aborted_total += aborted
        compactions_total += compacted
        perm_blocks_total += len(sess_perm_blocks)
        if len(perm_blocks) < 10:
            perm_blocks.extend(sess_perm_blocks[: 10 - len(perm_blocks)])
        rollouts.append(
            {
                "file": str(path),
                "deliveries": deliv,
                "turn_aborted": aborted,
                "compactions": compacted,
                "permission_blocks": len(sess_perm_blocks),
            }
        )

    rollouts.sort(
        key=lambda r: (-r["deliveries"], -r["permission_blocks"], -r["turn_aborted"])
    )
    return {
        "jsonl_sessions_with_leaf": len(rollouts),
        "deliveries_seen": deliveries_total,
        "turn_aborted": turn_aborted_total,
        "compactions": compactions_total,
        "permission_and_sandbox_blocks": {
            "count": perm_blocks_total,
            "samples": perm_blocks,
        },
        "desktop_sqlite_present": [str(p) for p in desktop_dbs],
        "top_sessions": rollouts[:12],
    }


def scan_pi(
    since_ts: float,
    sources: dict[str, str],
) -> dict[str, Any]:
    pi_root = Path(
        os.environ.get("PI_CODING_AGENT_DIR") or (Path.home() / ".pi" / "agent")
    ).expanduser()
    status, paths = _iter_jsonl_scandir(pi_root / "sessions", since_ts)
    sources["pi"] = status
    if status != "scanned":
        return {"status": status}

    matched: list[dict[str, Any]] = []
    for path in paths:
        if file_matches_re(path, LEAF_MARKER_RE):
            try:
                size_kb = round(path.stat().st_size / 1024, 1)
            except OSError:
                size_kb = 0.0
            matched.append({"file": str(path), "size_kb": size_kb})

    matched.sort(key=lambda m: -m["size_kb"])
    return {"sessions_with_leaf": len(matched), "top_sessions": matched[:10]}


def attach_transcript_paths(
    pages: dict[str, Any], session_files: dict[str, str]
) -> None:
    """Enrich refusal examples and candidate pages with direct transcript file paths."""
    if not session_files or "cli_commands" not in pages:
        return
    for ref in pages["cli_commands"].get("top_refusals") or []:
        ex = ref.get("example")
        if isinstance(ex, dict) and ex.get("session") in session_files:
            ex["transcript"] = session_files[ex["session"]]
    cands = pages.get("candidates") or {}
    for bucket in (
        "high_friction_pages",
        "high_flow_pages",
        "unopened_pages",
        "read_only_pages",
    ):
        for rec in cands.get(bucket) or []:
            files = [
                session_files[sid]
                for sid in rec.get("sessions") or []
                if sid in session_files
            ]
            if files:
                rec["transcripts"] = files


def format_summary(report: dict[str, Any]) -> str:
    meta = report["meta"]
    lines: list[str] = [
        f"Leaf session review scan: {meta['since'][:10]} to {meta['until'][:10]} "
        f"(installed: {meta['leaf_version'] or 'unknown'})",
        "Sources: " + ", ".join(f"{k}={v}" for k, v in meta["sources"].items()),
    ]
    unreadable = [k for k, v in meta["sources"].items() if v == "unreadable"]
    if unreadable:
        lines.append(
            "WARNING: unreadable sources (permission denied / sandboxed): "
            + ", ".join(unreadable)
        )

    pages = report.get("pages", {})
    if "active_pages" in pages:
        eb = pages["engagement_buckets"]
        us = pages["user_signals"]
        resp = pages["responsiveness"]
        cli = pages["cli_commands"]
        auto = pages["background_automation"]
        lines.append("")
        lines.append(
            f"Pages: {pages['active_pages']} active (excluded {pages['excluded_preview_pages']} previews) | "
            f"unopened={eb.get('unopened', 0)}, read_only={eb.get('read_only_opened', 0)}, "
            f"prior_active={eb.get('prior_window_active', 0)}, light={eb.get('light_1_to_3', 0)}, "
            f"mod={eb.get('moderate_4_to_15', 0)}, deep={eb.get('deep_16_plus', 0)}"
        )
        lines.append(
            f"User signals: comments={pages['user_event_kinds'].get('comment', 0)}, "
            f"replies={pages['user_event_kinds'].get('reply', 0)}, "
            f"actions={pages['user_event_kinds'].get('action', 0)}, "
            f"undos={us['undos']}, edits={us['edits']}, design={us['design_comments']}, "
            f"drawings={us['drawing_comments']}, detached_reanchors={us['reanchor_detached']}"
        )
        p_s, fb_s, a_s = resp["pickup_s"], resp["first_feedback_s"], resp["answer_s"]
        lines.append(
            f"Latency: pickup p50={p_s.get('p50', '-')}s p90={p_s.get('p90', '-')}s (n={p_s.get('n', 0)}) | "
            f"first-feedback p50={fb_s.get('p50', '-')}s p90={fb_s.get('p90', '-')}s | "
            f"answer p50={a_s.get('p50', '-')}s p90={a_s.get('p90', '-')}s | "
            f"slow_pickups(>60s)={resp['slow_pickups_gt_60s']}, unanswered(>10m)={resp['unanswered_gt_10m']}"
        )
        lines.append(
            f"CLI: {cli['total_runs']} runs, {cli['total_refusals']} refused ({cli['refusal_rate_pct']}%), "
            f"duration p50={cli['duration_ms'].get('p50', '-')}ms p90={cli['duration_ms'].get('p90', '-')}ms"
        )
        for ref in cli["top_refusals"][:5]:
            lines.append(
                f"  refusal x{ref['count']} [{ref['command']}]: {ref['reason']}"
            )

        ck, lf, sf, tt = (
            auto["clerk_turn_end_check"],
            auto["line_fork"],
            auto["summary_fork"],
            auto["thread_titles"],
        )
        lines.append(
            f"Background forks: clerk={ck['total_runs']} ({ck['outcomes']}, "
            f"uncached={ck['uncached_input_tokens'].get('sum', 0):,.0f} tok) | "
            f"line_fork={lf['total_runs']} ({lf['outcomes']}) | "
            f"summary_fork={sf['total_runs']} ({sf['outcomes']}, "
            f"uncached={sf['uncached_input_tokens'].get('sum', 0):,.0f} tok) | "
            f"titles ok={tt['generated']} fail={tt['failed']}"
        )
        bh = pages["browser_health"]
        rt_n = sum(e["count"] for e in bh["runtime_errors"])
        bn_n = sum(e["count"] for e in bh["expected_banners"])
        if rt_n or bn_n or bh["event_log_errors"]:
            lines.append(
                f"Browser health: {rt_n} runtime errors, {sum(bh['event_log_errors'].values())} log errors, "
                f"{bn_n} expected edit/offline banners, {bh['offline_events']} offline events"
            )
            for err in bh["runtime_errors"][:3]:
                lines.append(
                    f"  runtime error x{err['count']} ({err['example_page']}): {err['message']}"
                )

    deliv = report.get("deliveries", {})
    if "deliveries_in_window" in deliv:
        sh = deliv["byte_shares_pct"]
        lines.append("")
        lines.append(
            f"Deliveries: {deliv['deliveries_in_window']} real (excluded {deliv['excluded_temp_deliveries']} temp) | "
            f"bytes p50={deliv['total_bytes'].get('p50', '-')} p90={deliv['total_bytes'].get('p90', '-')} | "
            f"shares handling={sh['handling']}% threads={sh['threads']}% events={sh['events']}% | "
            f"spills(>9990B)={deliv['spills_over_9990']} (avoided_wo_handling={deliv['spills_avoided_without_handling']})"
        )
        lines.append(
            f"Digests & anchors: elided_threads={deliv['digest_threads_elided']}/{deliv['digest_threads_total']}, "
            f"ephemeral_in_digest={deliv['ephemeral_msgs_in_digests']}, "
            f"summarized_verbatim={deliv['summarized_msgs_still_verbatim']}, "
            f"anchors={deliv['comment_anchors']}"
        )

    tr = report.get("transcripts", {})
    cc = tr.get("claude_code", {})
    if "cli_sessions_with_leaf" in cc:
        comp, pd, sr = cc["compactions"], cc["post_delivery"], cc["status_reminders"]
        rem_pct = (
            f"{sr['compliance_pct']}%" if sr["compliance_pct"] is not None else "n/a"
        )
        lines.append("")
        lines.append(
            f"Claude Code: {cc['cli_sessions_with_leaf']} CLI Leaf sessions "
            f"(excluded {cc['excluded_non_cli_runs']} non-CLI) | "
            f"compactions={comp['boundaries_in_leaf_sessions']} "
            f"(leaf_in_invoked={comp['leaf_in_invoked_skills']}, missing={comp['leaf_missing_from_invoked_skills']}, "
            f"reload_notices={comp['reload_notices_sent']}, rereads={comp['followed_by_skill_reread']})"
        )
        lines.append(
            f"  post-delivery: inline={pd['inline_deliveries']}, ptr={pd['pointer_deliveries']}, "
            f"page_state={pd['called_page_state']} (elided={pd['called_page_state_when_elided']}), "
            f"read_index={pd['read_index_html']}, delivery_read_jq={pd['delivery_read_piped_to_jq']}/{pd['delivery_read_calls']}, "
            f"digest_dup={pd['digest_dup_pct']}% | "
            f"status_rem_compliance={rem_pct} ({sr['acted_immediately']}/{sr['acted_immediately'] + sr['ignored_immediately']}) | "
            f"perm_blocks={cc['permission_and_sandbox_blocks']['count']}"
        )

    agy = tr.get("antigravity", {})
    if "conversations_with_leaf" in agy:
        lines.append(
            f"Antigravity: {agy['conversations_with_leaf']} Leaf convs ({agy['root_conversations_with_leaf']} root) | "
            f"checkpoints={agy['checkpoints_in_leaf_conversations']}, errors={agy['error_messages_in_leaf_conversations']}"
        )

    cdx = tr.get("codex", {})
    if "jsonl_sessions_with_leaf" in cdx:
        lines.append(
            f"Codex: {cdx['jsonl_sessions_with_leaf']} JSONL Leaf sessions | "
            f"deliveries={cdx['deliveries_seen']}, turn_aborted={cdx['turn_aborted']}, "
            f"compactions={cdx['compactions']}, perm_blocks={cdx['permission_and_sandbox_blocks']['count']}"
        )

    pi = tr.get("pi", {})
    if "sessions_with_leaf" in pi:
        lines.append(f"Pi: {pi['sessions_with_leaf']} Leaf sessions")

    if "candidates" in pages:
        lines.append("")
        lines.append("Top high-friction pages to inspect:")
        for p in pages["candidates"]["high_friction_pages"][:6]:
            lines.append(
                f"  - {p['slug']} ({p['title'][:50]}): score={p['friction_score']} "
                f"[unans={p['unanswered']} err={p['runtime_errors']} banner={p['expected_banners']} "
                f"design={p['design_comments']} undo={p['undos']} ref={p['cli_refusals']} slow={p['slow_pickups']}] path={p['path']}"
            )
        lines.append("Top high-flow contrast pages to inspect:")
        for p in pages["candidates"]["high_flow_pages"][:5]:
            lines.append(
                f"  - {p['slug']} ({p['title'][:50]}): user_ev={p['user_events']} "
                f"rev={p['revisions']} med_reply={p['median_reply_s']}s path={p['path']}"
            )
        if pages["candidates"]["unopened_pages"]:
            lines.append(
                "Largest unopened pages (zero lifetime events/scrolls/clicks):"
            )
            for p in pages["candidates"]["unopened_pages"][:4]:
                lines.append(
                    f"  - {p['slug']} ({p['title'][:50]}): {p['index_kb']} KB, rev={p['revisions']} path={p['path']}"
                )

    return "\n".join(lines)


def main() -> int:
    parser = argparse.ArgumentParser(
        description="Collect local Leaf state and agent transcript signals for session review."
    )
    parser.add_argument(
        "--days", type=int, default=14, help="Lookback window in days (default: 14)."
    )
    parser.add_argument(
        "--since", help="Explicit ISO start date/timestamp (overrides --days)."
    )
    parser.add_argument(
        "--until", help="Explicit ISO end date/timestamp (default: now)."
    )
    parser.add_argument(
        "--state-home",
        help="Override Leaf state home (default: $XDG_STATE_HOME/leaf or ~/.local/state/leaf).",
    )
    parser.add_argument(
        "--harness",
        choices=("all", "claude-code", "codex", "antigravity", "pi"),
        default="all",
        help="Restrict transcript scanning to one harness.",
    )
    parser.add_argument(
        "--out", help="Write full JSON report to PATH (defaults to a temp JSON file)."
    )
    parser.add_argument(
        "--json",
        dest="as_json",
        action="store_true",
        help="Print full JSON to stdout instead of the summary.",
    )
    args = parser.parse_args()

    now = datetime.now(UTC)
    until_dt = parse_iso(args.until) if args.until else now
    since_dt = (
        parse_iso(args.since) if args.since else (until_dt - timedelta(days=args.days))
    )
    if since_dt >= until_dt:
        print("error: --since must precede --until", file=sys.stderr)
        return 2

    since_ts = since_dt.timestamp()
    until_ts = until_dt.timestamp()
    state_home = resolve_state_home(args.state_home)
    sources: dict[str, str] = {}
    session_files: dict[str, str] = {}

    pages = scan_pages(state_home, since_ts, until_ts, sources)
    deliveries = scan_deliveries(state_home, since_ts, until_ts, sources)

    transcripts: dict[str, Any] = {}
    if args.harness in ("all", "claude-code"):
        transcripts["claude_code"] = scan_claude_code(
            state_home, since_ts, until_ts, sources, session_files
        )
    if args.harness in ("all", "antigravity"):
        transcripts["antigravity"] = scan_antigravity(
            since_ts, until_ts, sources, session_files
        )
    if args.harness in ("all", "codex"):
        transcripts["codex"] = scan_codex(
            state_home, since_dt, since_ts, until_ts, sources
        )
    if args.harness in ("all", "pi"):
        transcripts["pi"] = scan_pi(since_ts, sources)

    attach_transcript_paths(pages, session_files)

    report = {
        "meta": {
            "since": since_dt.isoformat(),
            "until": until_dt.isoformat(),
            "days": round((until_ts - since_ts) / 86400.0, 2),
            "state_home": str(state_home),
            "leaf_version": detect_leaf_version(),
            "sources": sources,
        },
        "pages": pages,
        "deliveries": deliveries,
        "transcripts": transcripts,
    }

    if args.as_json:
        if args.out:
            out_path = Path(args.out).expanduser()
            out_path.parent.mkdir(parents=True, exist_ok=True)
            out_path.write_text(json.dumps(report, indent=2), encoding="utf-8")
        print(json.dumps(report, indent=2))
    else:
        if args.out:
            out_path = Path(args.out).expanduser()
            out_path.parent.mkdir(parents=True, exist_ok=True)
            out_path.write_text(json.dumps(report, indent=2), encoding="utf-8")
        else:
            with tempfile.NamedTemporaryFile(
                mode="w",
                encoding="utf-8",
                prefix="leaf-session-review-",
                suffix=".json",
                delete=False,
            ) as tmp:
                json.dump(report, tmp, indent=2)
                out_path = Path(tmp.name)
        print(format_summary(report))
        print(f"\nFull JSON report written to: {out_path}")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
