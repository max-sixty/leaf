"""Survey local Leaf state over a time window for session review.

Reads only Leaf's own state home (`pages/` and `deliveries/`) through Leaf's
canonical readers (`page_timings`, `read_interactions`, `delivery`, `HARNESSES`),
plus pure transcript path lookup via `Harness.transcript_path`. Parses no
harness transcript contents and matches no Leaf prose with regexes: the
reviewing agent reads the linked primary transcripts and page logs directly.
"""

from __future__ import annotations

import json
import re
import statistics
from collections import Counter, defaultdict
from datetime import UTC, datetime
from pathlib import Path
from typing import Any

from leaf.agents.delivery import READ_BYTES, inline_context, reader_envelope
from leaf.base.harness import HARNESSES
from leaf.base.refusals import Refused
from leaf.base.service import is_preview
from leaf.base.state import state_home
from leaf.log.event_log import initialized, jsonl_line
from leaf.log.interaction_log import interaction_time, read_interactions
from leaf.records.page_timings import (
    TIMING_OBSERVATIONS,
    distribution,
    page_timings,
    spread,
)
from leaf.source.capture_refusals import ArtifactError
from leaf.source.layer import payload_provenance, provenance_label
from leaf.source.registry.kernel import kinds_declaring

_OBS_TYPES = (
    *TIMING_OBSERVATIONS,
    "session_start",
    "click",
    "wheel",
    "error",
    "offline",
    "turn_end_check",
    "summary_fork",
    "thread_title_failed",
    "render_pass",
)
_TITLE_RE = re.compile(r"<title[^>]*>(.*?)</title>", re.IGNORECASE | re.DOTALL)
_PATH_RE = re.compile(r"(?:/[^\s'\",;:)\]]+){2,}")
_UUID_RE = re.compile(
    r"\b[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\b"
)
_QUOTED_HEX_RE = re.compile(r"'[0-9a-f]{6,}'")
_HEX_RE = re.compile(r"\b[0-9a-f]{12,}\b")
_ID_RE = re.compile(r"\b[a-z]{1,4}-[0-9a-f]{6,}\b")
_SLOW_PICKUP_S = 60.0
_MAX_CANDIDATES = 15
_MAX_SESSIONS = 30
_MAX_GROUPS = 20
_TOKEN_KEYS = (
    "input_tokens",
    "cache_read_input_tokens",
    "cache_creation_input_tokens",
    "output_tokens",
)


def _page_title(page_dir: Path) -> str | None:
    try:
        head = (page_dir / "index.html").read_text(encoding="utf-8", errors="replace")[
            :4096
        ]
    except OSError:
        return None
    match = _TITLE_RE.search(head)
    return " ".join(match.group(1).split()) if match else None


def _normalize_refusal(text: str) -> str:
    first = text.strip().splitlines()[0] if text.strip() else ""
    cleaned = _PATH_RE.sub("<path>", first)
    cleaned = _UUID_RE.sub("<uuid>", cleaned)
    cleaned = _QUOTED_HEX_RE.sub("'<id>'", cleaned)
    cleaned = _ID_RE.sub("<id>", cleaned)
    cleaned = _HEX_RE.sub("<hex>", cleaned)
    return cleaned[:160]


def _clerk_outcome(row: dict) -> str:
    if row.get("failed") or row.get("error"):
        return "failed"
    if row.get("refused"):
        return "refused"
    if row.get("wrote") or row.get("changed") or row.get("told"):
        return "acted"
    if row.get("dropped"):
        return "dropped"
    return "empty"


def _percentiles(values: list[float]) -> dict:
    if not values:
        return {"count": 0, "p50": None, "p90": None, "max": None}
    q = (
        statistics.quantiles(values, n=100, method="inclusive")
        if len(values) > 1
        else values * 99
    )
    return {
        "count": len(values),
        "p50": round(statistics.median(values), 1),
        "p90": round(q[89], 1),
        "max": round(max(values), 1),
    }


def _compact_spread(stats: dict) -> dict:
    return {
        "inputs": stats["inputs"],
        "observed": stats["observed"],
        "missing": stats["missing"],
        "p50_s": round(stats["p50_s"], 1) if stats["p50_s"] is not None else None,
        "p90_s": round(stats["p90_s"], 1) if stats["p90_s"] is not None else None,
        "max_s": round(stats["max_s"], 1) if stats["max_s"] is not None else None,
    }


def _resolve_transcript(
    harness_name: str | None, session: str, recorded: str | None
) -> tuple[str | None, int | None]:
    path: Path | None = None
    if recorded:
        candidate = Path(recorded)
        if candidate.is_file():
            path = candidate
    if path is None and harness_name in HARNESSES:
        try:
            path = HARNESSES[harness_name].transcript_path(session)
        except OSError:
            path = None
    if path is None:
        return None, None
    try:
        return str(path), path.stat().st_size
    except OSError:
        return str(path), None


def _record_page_session(
    page_harnesses: set[str],
    page_sessions: dict[str, dict[str, Any]],
    sid: str | None,
    h_name: str | None,
    recorded_tp: str | None = None,
    *,
    refused: bool = False,
) -> None:
    if not sid:
        return
    if h_name:
        page_harnesses.add(h_name)
    item = page_sessions.setdefault(
        sid, {"harness": h_name, "transcript": recorded_tp, "refusals": 0}
    )
    if h_name and not item["harness"]:
        item["harness"] = h_name
    if recorded_tp and not item["transcript"]:
        item["transcript"] = recorded_tp
    if refused:
        item["refusals"] += 1


def _page_touched_in_window(page_dir: Path, since_ts: float) -> bool:
    for name in ("events.jsonl", "observations.jsonl"):
        candidate = page_dir / name
        try:
            if candidate.is_file() and candidate.stat().st_mtime >= since_ts:
                return True
        except OSError:
            continue
    return False


def _delivery_timestamp(raw: object) -> datetime | None:
    if isinstance(raw, int | float) and not isinstance(raw, bool):
        return datetime.fromtimestamp(float(raw), UTC)
    if isinstance(raw, str):
        try:
            return interaction_time(raw)
        except ValueError:
            return None
    return None


def _scan_deliveries(
    state_dir: Path,
    *,
    since: datetime,
    until: datetime,
    preview_paths: set[str],
    included_pages: set[str] | None,
) -> tuple[dict, int, int]:
    deliveries_dir = state_dir / "deliveries"
    pages_root = str((state_dir / "pages").resolve())
    sizes: list[float] = []
    above_read = 0
    capped_harnesses = {
        name: cls
        for name, cls in HARNESSES.items()
        if cls.hook_context_bytes is not None
    }
    above_harness_cap: Counter[str] = Counter()
    elided_threads = 0
    elided_samples: list[dict] = []
    excluded = 0
    unreadable = 0
    since_ts = since.timestamp()

    def empty(unreadable_count: int) -> tuple[dict, int, int]:
        return (
            {
                "count": 0,
                "bytes": _percentiles([]),
                "read_bytes_limit": READ_BYTES,
                "above_read_bytes": 0,
                "above_harness_inline_cap": {
                    name: {"limit": cls.hook_context_bytes, "count": 0}
                    for name, cls in sorted(capped_harnesses.items())
                },
                "elided_threads": 0,
                "elided_samples": [],
            },
            0,
            unreadable_count,
        )

    if not deliveries_dir.is_dir():
        return empty(0)
    try:
        entries = sorted(deliveries_dir.glob("*.json"))
    except OSError:
        return empty(1)

    for path in entries:
        try:
            if path.stat().st_mtime < since_ts:
                continue
            record = json.loads(path.read_text(encoding="utf-8"))
        except (OSError, ValueError):
            unreadable += 1
            continue
        if not isinstance(record, dict):
            continue
        stamp = _delivery_timestamp(record.get("created_at"))
        if stamp is None or stamp < since or stamp >= until:
            continue
        batches = record.get("batches") or []
        batch_pages = [
            str(batch.get("page", "")) for batch in batches if isinstance(batch, dict)
        ]
        if batch_pages and all(
            page in preview_paths or not page.startswith(pages_root)
            for page in batch_pages
        ):
            excluded += 1
            continue
        if included_pages is not None and not any(
            page in included_pages for page in batch_pages
        ):
            continue

        payload = {k: v for k, v in record.items() if k != "format"}
        inline = inline_context(payload)
        sizes.append(float(len(inline.encode("utf-8"))))
        for harness_name, cls in capped_harnesses.items():
            if not cls.fits_hook_context(inline):
                above_harness_cap[harness_name] += 1
        if "id" in payload and "acknowledge" in payload:
            read_bytes = len(jsonl_line(reader_envelope(payload)).encode("utf-8")) + 1
            if read_bytes > READ_BYTES:
                above_read += 1

        for batch in batches:
            if not isinstance(batch, dict):
                continue
            threads = batch.get("threads") or []
            thread_iter = threads.values() if isinstance(threads, dict) else threads
            for thread in thread_iter:
                if not isinstance(thread, dict):
                    continue
                elided = thread.get("elided")
                if not isinstance(elided, dict):
                    continue
                dropped = (elided.get("messages") or 0) + (elided.get("actions") or 0)
                if dropped > 0:
                    elided_threads += 1
                    if len(elided_samples) < 10:
                        elided_samples.append(
                            {
                                "delivery": str(path),
                                "page": batch.get("page"),
                                "elided": elided,
                            }
                        )

    return (
        {
            "count": len(sizes),
            "bytes": _percentiles(sizes),
            "read_bytes_limit": READ_BYTES,
            "above_read_bytes": above_read,
            "above_harness_inline_cap": {
                name: {
                    "limit": cls.hook_context_bytes,
                    "count": above_harness_cap[name],
                }
                for name, cls in sorted(capped_harnesses.items())
            },
            "elided_threads": elided_threads,
            "elided_samples": elided_samples,
        },
        excluded,
        unreadable,
    )


def review_sessions(
    *,
    since: datetime,
    until: datetime,
    harness: str | None = None,
    state_dir: Path | None = None,
) -> dict:
    """Summarize Leaf's local state over `[since, until)` with links to sessions."""
    if harness is not None and harness not in HARNESSES:
        valid = ", ".join(sorted(HARNESSES))
        raise Refused(f"unknown harness {harness!r}; choose one of: {valid}")
    if since >= until:
        raise Refused("--since must precede --until")

    root = (state_dir or state_home()).resolve()
    pages_dir = root / "pages"
    message_kinds = kinds_declaring("message")
    since_ts = since.timestamp()

    preview_pages = 0
    preview_paths: set[str] = set()
    outside_window_pages = 0
    unreadable_pages = 0
    headless_browser_sessions = 0
    included_pages: set[str] = set()

    all_timing_rows: list[dict] = []
    page_totals: Counter[str] = Counter()
    watch_endings: Counter[str] = Counter()
    browser_error_groups: Counter[str] = Counter()

    cli_runs: Counter[str] = Counter()
    cli_refused: Counter[str] = Counter()
    cli_durations: dict[str, list[float]] = defaultdict(list)
    refusal_groups: dict[str, dict] = {}

    clerk_outcomes: Counter[str] = Counter()
    clerk_tokens: Counter[str] = Counter()
    clerk_ms: list[float] = []
    fork_outcomes: Counter[str] = Counter()
    fork_why: Counter[str] = Counter()
    fork_ms: list[float] = []
    summary_outcomes: Counter[str] = Counter()
    summary_tokens: Counter[str] = Counter()
    title_failures: Counter[str] = Counter()
    render_ms: list[float] = []
    render_findings = 0
    render_told = 0

    sessions_index: dict[str, dict[str, Any]] = {}
    page_summaries: list[dict] = []

    if pages_dir.is_dir():
        try:
            page_entries = sorted(p for p in pages_dir.iterdir() if p.is_dir())
        except OSError:
            page_entries = []
            unreadable_pages += 1
    else:
        page_entries = []

    def merge_session(
        sid: str,
        h_name: str | None,
        page_str: str,
        recorded_tp: str | None,
        refusals: int,
    ) -> None:
        entry = sessions_index.setdefault(
            sid,
            {
                "session": sid,
                "harness": h_name,
                "pages": set(),
                "refusals": 0,
                "user_inputs": 0,
                "recorded_transcript": recorded_tp,
            },
        )
        if h_name and not entry["harness"]:
            entry["harness"] = h_name
        if recorded_tp and not entry["recorded_transcript"]:
            entry["recorded_transcript"] = recorded_tp
        entry["pages"].add(page_str)
        entry["refusals"] += refusals

    for page_dir in page_entries:
        resolved = page_dir.resolve()
        page_str = str(resolved)
        if is_preview(resolved):
            preview_pages += 1
            preview_paths.add(page_str)
            continue
        if not initialized(resolved):
            continue
        if not _page_touched_in_window(resolved, since_ts):
            outside_window_pages += 1
            continue
        try:
            rows = read_interactions(
                resolved, until=until, types=_OBS_TYPES, gaps=False
            )
            timings = page_timings(
                resolved,
                since=since,
                until=until,
                records=lambda _: None,
                observations=rows,
            )
        except (OSError, ValueError, ArtifactError):
            unreadable_pages += 1
            continue

        headless = {
            row["session"]
            for row in rows
            if row["type"] == "session_start" and "Headless" in row.get("userAgent", "")
        }

        page_harnesses: set[str] = set()
        page_sessions: dict[str, dict[str, Any]] = {}
        human_browser_sessions: set[str] = set()
        lifetime_user_events = 0
        window_rows = 0
        counts: Counter[str] = Counter()

        p_watch: Counter[str] = Counter()
        p_browser_errors: Counter[str] = Counter()
        p_cli_runs: Counter[str] = Counter()
        p_cli_refused: Counter[str] = Counter()
        p_cli_durations: dict[str, list[float]] = defaultdict(list)
        p_refusals: list[tuple[str, str, str | None]] = []
        p_clerk_outcomes: Counter[str] = Counter()
        p_clerk_tokens: Counter[str] = Counter()
        p_clerk_ms: list[float] = []
        p_fork_outcomes: Counter[str] = Counter()
        p_fork_why: Counter[str] = Counter()
        p_fork_ms: list[float] = []
        p_summary_outcomes: Counter[str] = Counter()
        p_summary_tokens: Counter[str] = Counter()
        p_title_failures: Counter[str] = Counter()
        p_render_ms: list[float] = []
        p_render_findings = 0
        p_render_told = 0

        for row in rows:
            stamp = interaction_time(row["ts"])
            in_window = stamp >= since
            rtype = row["type"]
            if rtype == "event":
                ev = row["event"]
                kind = ev.get("kind")
                author = ev.get("author")
                if author == "user" and kind not in ("read", "seen", "receipt"):
                    lifetime_user_events += 1
                if not in_window:
                    continue
                window_rows += 1
                ctx = row.get("context") or {}
                _record_page_session(
                    page_harnesses,
                    page_sessions,
                    ev.get("session"),
                    ctx.get("harness"),
                    ctx.get("transcript_path"),
                )
                if author == "user":
                    if kind in message_kinds:
                        counts["user_messages"] += 1
                        if ev.get("drawing"):
                            counts["drawings"] += 1
                    elif kind == "action":
                        counts["user_actions"] += 1
                    elif kind == "undo":
                        counts["undos"] += 1
                    elif kind == "edit":
                        counts["edits"] += 1
                    if ev.get("about") == "design":
                        counts["design_comments"] += 1
                elif kind == "reanchor" and ev.get("anchor") is None:
                    counts["detached_reanchors"] += 1
                elif kind == "error":
                    counts["page_errors"] += 1
            elif rtype in ("session_start", "click", "wheel"):
                bsess = row.get("session")
                if bsess and bsess not in headless:
                    human_browser_sessions.add(bsess)
                    if in_window:
                        window_rows += 1
            elif not in_window:
                continue
            elif rtype == "leaf_command":
                window_rows += 1
                ctx = row.get("context") or {}
                sid = row.get("session")
                h_name = ctx.get("harness")
                refused = row.get("refused")
                _record_page_session(
                    page_harnesses,
                    page_sessions,
                    sid,
                    h_name,
                    ctx.get("transcript_path"),
                    refused=refused is not None,
                )
                if harness is not None and h_name != harness:
                    continue
                cmd = row.get("command") or "<unknown>"
                p_cli_runs[cmd] += 1
                if isinstance(dur := row.get("durationMs"), int | float):
                    p_cli_durations[cmd].append(float(dur))
                if refused is not None:
                    p_cli_refused[cmd] += 1
                    counts["cli_refusals"] += 1
                    p_refusals.append((_normalize_refusal(str(refused)), cmd, sid))
            else:
                window_rows += 1
                if rtype == "error":
                    if row.get("session") in headless:
                        continue
                    counts["browser_error_notices"] += 1
                    msg = str(row.get("message") or "").splitlines()[0][:140]
                    if msg:
                        p_browser_errors[msg] += 1
                elif rtype == "offline":
                    if row.get("session") not in headless:
                        counts["offline_events"] += 1
                elif rtype == "watch":
                    p_watch[str(row.get("ended") or "unknown")] += 1
                elif rtype == "turn_end_check":
                    p_clerk_outcomes[_clerk_outcome(row)] += 1
                    if isinstance(ms := row.get("elapsedMs"), int | float):
                        p_clerk_ms.append(float(ms))
                    usage = row.get("usage") or {}
                    for k in _TOKEN_KEYS:
                        if isinstance(v := usage.get(k), int):
                            p_clerk_tokens[k] += v
                elif rtype == "fork_outcome":
                    p_fork_outcomes[str(row.get("outcome") or "unknown")] += 1
                    if why := row.get("why"):
                        p_fork_why[str(why)] += 1
                    if isinstance(ms := row.get("elapsedMs"), int | float):
                        p_fork_ms.append(float(ms))
                elif rtype == "summary_fork":
                    p_summary_outcomes[str(row.get("outcome") or "unknown")] += 1
                    usage = row.get("usage") or {}
                    for k in _TOKEN_KEYS:
                        if isinstance(v := usage.get(k), int):
                            p_summary_tokens[k] += v
                elif rtype == "thread_title_failed":
                    label = (
                        f"{row.get('error', 'Error')}: "
                        f"{row.get('code') or str(row.get('detail', ''))[:100]}"
                    )
                    p_title_failures[label] += 1
                elif rtype == "render_pass":
                    if isinstance(ms := row.get("durationMs"), int | float):
                        p_render_ms.append(float(ms))
                    if isinstance(f := row.get("findings"), int) and f > 0:
                        p_render_findings += 1
                    if isinstance(t := row.get("told"), int) and t > 0:
                        p_render_told += 1

        if window_rows == 0:
            outside_window_pages += 1
            continue
        if harness is not None and harness not in page_harnesses:
            continue

        included_pages.add(page_str)
        headless_browser_sessions += len(headless)
        watch_endings += p_watch
        browser_error_groups += p_browser_errors
        cli_runs += p_cli_runs
        cli_refused += p_cli_refused
        for cmd, durs in p_cli_durations.items():
            cli_durations[cmd].extend(durs)
        for key, cmd, sid in p_refusals:
            group = refusal_groups.setdefault(
                key,
                {
                    "refusal": key,
                    "count": 0,
                    "commands": Counter(),
                    "sessions": set(),
                    "sample_pages": [],
                },
            )
            group["count"] += 1
            group["commands"][cmd] += 1
            if sid:
                group["sessions"].add(sid)
            if page_str not in group["sample_pages"] and len(group["sample_pages"]) < 5:
                group["sample_pages"].append(page_str)
        clerk_outcomes += p_clerk_outcomes
        clerk_tokens += p_clerk_tokens
        clerk_ms.extend(p_clerk_ms)
        fork_outcomes += p_fork_outcomes
        fork_why += p_fork_why
        fork_ms.extend(p_fork_ms)
        summary_outcomes += p_summary_outcomes
        summary_tokens += p_summary_tokens
        title_failures += p_title_failures
        render_ms.extend(p_render_ms)
        render_findings += p_render_findings
        render_told += p_render_told

        for sid, info in page_sessions.items():
            merge_session(
                sid, info["harness"], page_str, info["transcript"], info["refusals"]
            )

        samples = timings["samples"]
        all_timing_rows.extend(samples)
        slow_count = 0
        unanswered_count = 0
        for sample in samples:
            for sid in {
                actor.get("session")
                for actor in sample["agent_sessions"].values()
                if actor.get("session")
            }:
                if sid in sessions_index:
                    sessions_index[sid]["user_inputs"] += 1
            opened = sample["milestones"].get("opened")
            if opened and opened["elapsed_s"] >= _SLOW_PICKUP_S:
                slow_count += 1
            if (
                sample["superseded_by_edit"] is None
                and "answered" not in sample["milestones"]
                and "failure" not in sample["milestones"]
            ):
                unanswered_count += 1

        counts["slow_pickups"] = slow_count
        counts["unanswered_inputs"] = unanswered_count
        for key, value in counts.items():
            page_totals[key] += value

        if lifetime_user_events > 0:
            engagement = "engaged"
        elif human_browser_sessions:
            engagement = "read_only"
        else:
            engagement = "unopened"
        page_totals[f"pages_{engagement}"] += 1

        friction_score = (
            counts["cli_refusals"] * 2
            + counts["page_errors"] * 4
            + counts["browser_error_notices"]
            + counts["undos"] * 2
            + counts["design_comments"] * 3
            + counts["detached_reanchors"] * 3
            + slow_count * 2
            + unanswered_count * 3
        )
        flow_score = counts["user_messages"] + counts["user_actions"]

        page_summaries.append(
            {
                "page": page_str,
                "title": _page_title(resolved),
                "engagement": engagement,
                "harnesses": sorted(page_harnesses),
                "sessions": sorted(page_sessions),
                "human_visits": len(human_browser_sessions),
                "counts": dict(counts),
                "friction_score": friction_score,
                "flow_score": flow_score,
            }
        )

    deliveries_summary, excluded_deliveries, unreadable_deliveries = _scan_deliveries(
        root,
        since=since,
        until=until,
        preview_paths=preview_paths,
        included_pages=included_pages if harness is not None else None,
    )

    slow_pickups = sorted(
        (
            {
                "page": row["page"],
                "input_id": row["input_id"],
                "admitted_at": row["admitted_at"],
                "elapsed_s": round(row["milestones"]["opened"]["elapsed_s"], 1),
                "session": row["milestones"]["opened"].get("session"),
                "harness": row["milestones"]["opened"].get("harness"),
            }
            for row in all_timing_rows
            if "opened" in row["milestones"]
            and row["milestones"]["opened"]["elapsed_s"] >= _SLOW_PICKUP_S
        ),
        key=lambda item: -item["elapsed_s"],
    )[:_MAX_CANDIDATES]

    unanswered = [
        {
            "page": row["page"],
            "input_id": row["input_id"],
            "admitted_at": row["admitted_at"],
            "opened": "opened" in row["milestones"],
        }
        for row in all_timing_rows
        if row["superseded_by_edit"] is None
        and "answered" not in row["milestones"]
        and "failure" not in row["milestones"]
    ][:_MAX_CANDIDATES]

    resolved_sessions: list[dict[str, Any]] = []
    for entry in sessions_index.values():
        if harness is not None and entry["harness"] != harness:
            continue
        tp, size = _resolve_transcript(
            entry["harness"], entry["session"], entry["recorded_transcript"]
        )
        resolved_sessions.append(
            {
                "session": entry["session"],
                "harness": entry["harness"],
                "pages": sorted(entry["pages"]),
                "refusals": entry["refusals"],
                "user_inputs": entry["user_inputs"],
                "transcript_path": tp,
                "transcript_bytes": size,
            }
        )
    resolved_sessions.sort(
        key=lambda s: (
            -(s["refusals"] * 5 + s["user_inputs"] + len(s["pages"]) * 2),
            -(s["transcript_bytes"] or 0),
        )
    )

    high_friction = [
        {k: v for k, v in p.items() if k not in ("friction_score", "flow_score")}
        for p in sorted(
            (p for p in page_summaries if p["friction_score"] > 0),
            key=lambda p: (-p["friction_score"], -p["flow_score"]),
        )[:_MAX_CANDIDATES]
    ]
    high_flow = [
        {k: v for k, v in p.items() if k not in ("friction_score", "flow_score")}
        for p in sorted(
            (
                p
                for p in page_summaries
                if p["engagement"] == "engaged" and p["flow_score"] >= 3
            ),
            key=lambda p: (p["friction_score"], -p["flow_score"]),
        )[:10]
    ]
    read_only = [
        {k: v for k, v in p.items() if k not in ("friction_score", "flow_score")}
        for p in sorted(
            (p for p in page_summaries if p["engagement"] == "read_only"),
            key=lambda p: -p["human_visits"],
        )[:10]
    ]
    unopened = [
        {k: v for k, v in p.items() if k not in ("friction_score", "flow_score")}
        for p in page_summaries
        if p["engagement"] == "unopened"
    ][:10]

    total_cli_runs = sum(cli_runs.values())
    total_cli_refused = sum(cli_refused.values())

    return {
        "window": {
            "since": since.isoformat(),
            "until": until.isoformat(),
            "leaf_version": provenance_label(payload_provenance()),
            "state_home": str(root),
            "harness_filter": harness,
        },
        "exclusions": {
            "preview_pages": preview_pages,
            "outside_window_pages": outside_window_pages,
            "headless_browser_sessions": headless_browser_sessions,
            "excluded_deliveries": excluded_deliveries,
            "unreadable_pages": unreadable_pages,
            "unreadable_deliveries": unreadable_deliveries,
        },
        "pages": {
            "active": len(page_summaries),
            "engaged": page_totals["pages_engaged"],
            "read_only": page_totals["pages_read_only"],
            "unopened": page_totals["pages_unopened"],
            "totals": {
                key: page_totals[key]
                for key in (
                    "user_messages",
                    "user_actions",
                    "undos",
                    "edits",
                    "design_comments",
                    "drawings",
                    "detached_reanchors",
                    "page_errors",
                    "browser_error_notices",
                    "offline_events",
                )
            },
            "watch_endings": dict(watch_endings.most_common()),
            "browser_error_groups": [
                {"message": msg, "count": count}
                for msg, count in browser_error_groups.most_common(10)
            ],
        },
        "timings": {
            "inputs": len(all_timing_rows),
            "opened": _compact_spread(distribution(all_timing_rows, "opened")),
            "started": _compact_spread(distribution(all_timing_rows, "started")),
            "first_reply": _compact_spread(
                distribution(all_timing_rows, "first_reply")
            ),
            "send_to_visible": _compact_spread(
                distribution(all_timing_rows, "send_to_visible")
            ),
            "answered": _compact_spread(distribution(all_timing_rows, "answered")),
            "leaf_commands": _compact_spread(
                spread(
                    all_timing_rows,
                    [
                        r["leaf_commands_s"]
                        for r in all_timing_rows
                        if r["leaf_commands_s"] is not None
                    ],
                )
            ),
            "slow_pickups": slow_pickups,
            "unanswered": unanswered,
        },
        "cli": {
            "total_runs": total_cli_runs,
            "total_refused": total_cli_refused,
            "refusal_rate": round(total_cli_refused / total_cli_runs, 4)
            if total_cli_runs
            else 0.0,
            "by_command": [
                {
                    "command": cmd,
                    "runs": runs,
                    "refused": cli_refused[cmd],
                    "ms": _percentiles(cli_durations[cmd]),
                }
                for cmd, runs in cli_runs.most_common(20)
            ],
            "refusal_groups": [
                {
                    "refusal": g["refusal"],
                    "count": g["count"],
                    "commands": dict(g["commands"].most_common()),
                    "sessions": sorted(g["sessions"])[:10],
                    "sample_pages": g["sample_pages"],
                }
                for g in sorted(refusal_groups.values(), key=lambda g: -g["count"])[
                    :_MAX_GROUPS
                ]
            ],
        },
        "automation": {
            "turn_end_check": {
                "total": sum(clerk_outcomes.values()),
                "outcomes": dict(clerk_outcomes.most_common()),
                "tokens": dict(clerk_tokens),
                "elapsed_ms": _percentiles(clerk_ms),
            },
            "fork_outcome": {
                "total": sum(fork_outcomes.values()),
                "outcomes": dict(fork_outcomes.most_common()),
                "why": dict(fork_why.most_common()),
                "elapsed_ms": _percentiles(fork_ms),
            },
            "summary_fork": {
                "total": sum(summary_outcomes.values()),
                "outcomes": dict(summary_outcomes.most_common()),
                "tokens": dict(summary_tokens),
            },
            "thread_title_failed": {
                "total": sum(title_failures.values()),
                "errors": [
                    {"error": err, "count": count}
                    for err, count in title_failures.most_common(10)
                ],
            },
            "render_pass": {
                "total": len(render_ms),
                "with_findings": render_findings,
                "told_agent": render_told,
                "duration_ms": _percentiles(render_ms),
            },
        },
        "deliveries": deliveries_summary,
        "candidates": {
            "high_friction_pages": high_friction,
            "high_flow_pages": high_flow,
            "read_only_pages": read_only,
            "unopened_pages": unopened,
        },
        "sessions": resolved_sessions[:_MAX_SESSIONS],
        "sessions_total": len(resolved_sessions),
    }
