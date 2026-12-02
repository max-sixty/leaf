"""Survey local Leaf state over a time window for session review.

Reads only Leaf's own state home (`pages/` and `deliveries/`) through Leaf's
canonical readers (`page_timings`, `read_interactions`, `is_preview`, `DELIVERY`,
`HARNESSES`), plus pure path lookup via `Harness.transcript_path`. Parses no
external harness transcripts, scrubs no prose with regexes, and applies no
heuristic scoring weights: returns clean structured facts for the reviewing
agent to interpret alongside the linked primary transcripts and page logs.
"""

from __future__ import annotations

from collections import Counter, defaultdict
from datetime import UTC, datetime
from pathlib import Path
from typing import Any

from leaf.agents.delivery import DELIVERY, READ_BYTES, inline_context, reader_envelope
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
    "turn_end_ask",
    "summary_fork",
    "thread_title_failed",
    "render_pass",
)
_TOKEN_KEYS = (
    "input_tokens",
    "cache_read_input_tokens",
    "cache_creation_input_tokens",
    "output_tokens",
)
_PAGE_TOTAL_KEYS = (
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
    "cli_runs",
    "cli_refusals",
    "unanswered_inputs",
)


def _compact_spread(stats: dict) -> dict:
    return {
        "inputs": stats["inputs"],
        "observed": stats["observed"],
        "missing": stats["missing"],
        "p50": round(stats["p50_s"], 1) if stats["p50_s"] is not None else None,
        "p90": round(stats["p90_s"], 1) if stats["p90_s"] is not None else None,
        "max": round(stats["max_s"], 1) if stats["max_s"] is not None else None,
    }


def _value_spread(values: list[float]) -> dict:
    return _compact_spread(spread(values, values))


def _add_tokens(counter: Counter[str], row: dict) -> None:
    usage = row.get("usage") or {}
    for key in _TOKEN_KEYS:
        if isinstance(value := usage.get(key), int):
            counter[key] += value


def _touched_since(page_dir: Path, since_ts: float) -> bool:
    for name in ("events.jsonl", "observations.jsonl"):
        try:
            if (page_dir / name).stat().st_mtime >= since_ts:
                return True
        except OSError:
            continue
    return False


def _resolve_transcript(
    harness_name: str | None, session: str, recorded: str | None
) -> tuple[str | None, int | None]:
    path: Path | None = None
    if recorded and (candidate := Path(recorded)).is_file():
        path = candidate
    elif harness_name in HARNESSES:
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


def _read_page(
    page_dir: Path,
    *,
    since: datetime,
    until: datetime,
    message_kinds: frozenset[str],
    harness: str | None,
) -> dict[str, Any] | None:
    rows = read_interactions(page_dir, until=until, types=_OBS_TYPES, gaps=False)
    timings = page_timings(
        page_dir, since=since, until=until, records=lambda _: None, observations=rows
    )

    headless = {
        row["session"]
        for row in rows
        if row["type"] == "session_start" and "Headless" in row.get("userAgent", "")
    }
    harnesses: set[str] = set()
    sessions: dict[str, dict[str, Any]] = {}
    human_browsers: set[str] = set()
    lifetime_user_events = 0
    window_rows = 0

    counts: Counter[str] = Counter()
    watch_endings: Counter[str] = Counter()
    browser_errors: Counter[str] = Counter()
    cli_runs: Counter[str] = Counter()
    cli_refused: Counter[str] = Counter()
    cli_durations_s: dict[str, list[float]] = defaultdict(list)
    refusals: list[dict[str, str | None]] = []
    clerk: Counter[str] = Counter()
    clerk_tokens: Counter[str] = Counter()
    clerk_s: list[float] = []
    fork_outcomes: Counter[str] = Counter()
    fork_why: Counter[str] = Counter()
    fork_s: list[float] = []
    summary_outcomes: Counter[str] = Counter()
    summary_tokens: Counter[str] = Counter()
    title_failures: Counter[str] = Counter()
    render_s: list[float] = []
    render_findings = 0
    render_told = 0

    def note_session(
        sid: str | None,
        h_name: str | None,
        recorded_tp: str | None = None,
        *,
        refused: bool = False,
    ) -> None:
        if not sid:
            return
        if h_name:
            harnesses.add(h_name)
        item = sessions.setdefault(
            sid, {"harness": h_name, "transcript": recorded_tp, "refusals": 0}
        )
        if h_name and not item["harness"]:
            item["harness"] = h_name
        if recorded_tp and not item["transcript"]:
            item["transcript"] = recorded_tp
        if refused:
            item["refusals"] += 1

    for row in rows:
        in_window = interaction_time(row["ts"]) >= since
        rtype = row["type"]
        if rtype == "event":
            ev = row["event"]
            kind, author = ev.get("kind"), ev.get("author")
            if author == "user" and kind not in ("read", "seen", "receipt"):
                lifetime_user_events += 1
            if not in_window:
                continue
            window_rows += 1
            ctx = row.get("context") or {}
            note_session(
                ev.get("session"), ctx.get("harness"), ctx.get("transcript_path")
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
                human_browsers.add(bsess)
                if in_window:
                    window_rows += 1
        elif not in_window:
            continue
        elif rtype == "leaf_command":
            window_rows += 1
            ctx = row.get("context") or {}
            sid, h_name, refused = (
                row.get("session"),
                ctx.get("harness"),
                row.get("refused"),
            )
            note_session(
                sid, h_name, ctx.get("transcript_path"), refused=refused is not None
            )
            if harness is not None and h_name != harness:
                continue
            cmd = row.get("command") or "<unknown>"
            cli_runs[cmd] += 1
            counts["cli_runs"] += 1
            if isinstance(dur := row.get("durationMs"), int | float):
                cli_durations_s[cmd].append(float(dur) / 1000)
            if refused is not None:
                cli_refused[cmd] += 1
                counts["cli_refusals"] += 1
                refusals.append(
                    {
                        "command": cmd,
                        "refusal": str(refused).strip().splitlines()[0]
                        if str(refused).strip()
                        else "",
                        "harness": h_name,
                        "session": sid,
                        "page": str(page_dir),
                    }
                )
        else:
            window_rows += 1
            if rtype == "error" and row.get("session") not in headless:
                counts["browser_error_notices"] += 1
                if msg := str(row.get("message") or "").splitlines()[:1]:
                    browser_errors[msg[0]] += 1
            elif rtype == "offline" and row.get("session") not in headless:
                counts["offline_events"] += 1
            elif rtype == "watch":
                watch_endings[str(row.get("ended") or "unknown")] += 1
            elif rtype == "turn_end_check":
                clerk["runs"] += 1
                if row.get("failed") or row.get("error") or row.get("refused"):
                    clerk["failed"] += 1
                elif (row.get("asks") and not row.get("dropped")) or (
                    row.get("changed") or row.get("told")
                ):
                    clerk["acted"] += 1
                else:
                    clerk["empty"] += 1
                if isinstance(ms := row.get("elapsedMs"), int | float):
                    clerk_s.append(float(ms) / 1000)
                _add_tokens(clerk_tokens, row)
            elif rtype == "turn_end_ask":
                # The completion writing one of the check's asks, whose tokens are the
                # check's too.
                _add_tokens(clerk_tokens, row)
            elif rtype == "fork_outcome":
                fork_outcomes[str(row.get("outcome") or "unknown")] += 1
                if why := row.get("why"):
                    fork_why[str(why)] += 1
                if isinstance(ms := row.get("elapsedMs"), int | float):
                    fork_s.append(float(ms) / 1000)
            elif rtype == "summary_fork":
                summary_outcomes[str(row.get("outcome") or "unknown")] += 1
                _add_tokens(summary_tokens, row)
            elif rtype == "thread_title_failed":
                detail = row.get("code") or str(row.get("detail") or "")
                title_failures[f"{row.get('error', 'Error')}: {detail}"] += 1
            elif rtype == "render_pass":
                if isinstance(ms := row.get("durationMs"), int | float):
                    render_s.append(float(ms) / 1000)
                if isinstance(f := row.get("findings"), int) and f > 0:
                    render_findings += 1
                if isinstance(t := row.get("told"), int) and t > 0:
                    render_told += 1

    if window_rows == 0:
        return None

    samples = timings["samples"]
    unanswered = [
        sample
        for sample in samples
        if sample["superseded_by_edit"] is None
        and "answered" not in sample["milestones"]
        and "failure" not in sample["milestones"]
    ]
    counts["unanswered_inputs"] = len(unanswered)
    opened_s = [
        sample["milestones"]["opened"]["elapsed_s"]
        for sample in samples
        if "opened" in sample["milestones"]
    ]
    engagement = (
        "engaged"
        if lifetime_user_events > 0
        else "read_only"
        if human_browsers
        else "unopened"
    )
    return {
        "summary": {
            "page": str(page_dir),
            "engagement": engagement,
            "harnesses": sorted(harnesses),
            "sessions": sorted(sessions),
            "human_visits": len(human_browsers),
            "max_opened_s": round(max(opened_s), 1) if opened_s else None,
            "counts": {k: v for k, v in counts.items() if v},
        },
        "headless": len(headless),
        "counts": counts,
        "sessions": sessions,
        "samples": samples,
        "unanswered": unanswered,
        "watch_endings": watch_endings,
        "browser_errors": browser_errors,
        "cli_runs": cli_runs,
        "cli_refused": cli_refused,
        "cli_durations_s": cli_durations_s,
        "refusals": refusals,
        "clerk": clerk,
        "clerk_tokens": clerk_tokens,
        "clerk_s": clerk_s,
        "fork_outcomes": fork_outcomes,
        "fork_why": fork_why,
        "fork_s": fork_s,
        "summary_outcomes": summary_outcomes,
        "summary_tokens": summary_tokens,
        "title_failures": title_failures,
        "render_s": render_s,
        "render_findings": render_findings,
        "render_told": render_told,
    }


def _scan_deliveries(
    deliveries_dir: Path,
    *,
    pages_root: str,
    since: datetime,
    until: datetime,
    preview_paths: set[str],
    page_harnesses: dict[str, set[str]],
    included_pages: set[str] | None,
) -> tuple[dict, int, int]:
    capped = {
        name: cls
        for name, cls in HARNESSES.items()
        if cls.hook_context_bytes is not None
    }
    sizes: list[float] = []
    above_read = 0
    above_cap: Counter[str] = Counter()
    checked_by_harness: Counter[str] = Counter()
    elided_threads = 0
    elided_samples: list[dict] = []
    excluded = 0
    unreadable = 0
    since_ts = since.timestamp()

    if deliveries_dir.is_dir():
        try:
            entries = sorted(DELIVERY.glob(deliveries_dir))
        except OSError:
            entries = []
            unreadable += 1
    else:
        entries = []

    for path in entries:
        disk_path = DELIVERY.file(path)
        try:
            if disk_path.stat().st_mtime < since_ts:
                continue
            record = DELIVERY.read(path)
        except OSError:
            unreadable += 1
            continue
        if record is None:
            continue
        stamp = datetime.fromtimestamp(float(record["created_at"]), UTC)
        if stamp < since or stamp >= until:
            continue
        batches = record["batches"]
        batch_pages = [batch["page"] for batch in batches]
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

        inline = inline_context(record)
        sizes.append(float(len(inline.encode("utf-8"))))
        owners = set().union(*(page_harnesses.get(page, ()) for page in batch_pages))
        for name in owners:
            if cls := capped.get(name):
                checked_by_harness[name] += 1
                if not cls.fits_hook_context(inline):
                    above_cap[name] += 1
        if len(jsonl_line(reader_envelope(record)).encode("utf-8")) + 1 > READ_BYTES:
            above_read += 1

        for batch in batches:
            for thread in batch["threads"]:
                elided = thread["elided"]
                if elided["messages"] + elided["actions"] > 0:
                    elided_threads += 1
                    if len(elided_samples) < 10:
                        elided_samples.append(
                            {
                                "delivery": str(disk_path),
                                "page": batch["page"],
                                "elided": elided,
                            }
                        )

    return (
        {
            "count": len(sizes),
            "bytes": _value_spread(sizes),
            "read_bytes_limit": READ_BYTES,
            "above_read_bytes": above_read,
            "above_harness_inline_cap": {
                name: {
                    "limit": capped[name].hook_context_bytes,
                    "checked": checked_by_harness[name],
                    "count": above_cap[name],
                }
                for name in sorted(checked_by_harness)
            },
            "elided_threads": elided_threads,
            "elided_samples": elided_samples,
        },
        excluded,
        unreadable,
    )


def _sample_refusals(rows: list[dict[str, str | None]], limit: int = 5) -> list[dict]:
    """Pick up to `limit` distinct refusal lines, rotating across harnesses so one
    alphabetically earlier harness does not hide another's refusals."""
    by_harness: dict[str, list[dict[str, str | None]]] = defaultdict(list)
    for row in rows:
        by_harness[row.get("harness") or "unknown"].append(row)
    seen: set[str] = set()
    picked: list[dict] = []
    queues = [list(items) for _, items in sorted(by_harness.items())]
    while queues and len(picked) < limit:
        remaining = []
        for queue in queues:
            while queue and len(picked) < limit:
                row = queue.pop(0)
                line = str(row.get("refusal") or "")
                if line in seen:
                    continue
                seen.add(line)
                picked.append({k: v for k, v in row.items() if k != "command"})
                break
            if queue:
                remaining.append(queue)
        queues = remaining
    return picked


def _sample_harness(sample: dict) -> str | None:
    if (opened := sample["milestones"].get("opened")) and opened.get("harness"):
        return str(opened["harness"])
    for actor in sample["agent_sessions"].values():
        if actor.get("harness"):
            return str(actor["harness"])
    return None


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

    preview_paths: set[str] = set()
    outside_window = 0
    unreadable_pages = 0
    kept: list[dict[str, Any]] = []

    if pages_dir.is_dir():
        try:
            page_entries = sorted(p for p in pages_dir.iterdir() if p.is_dir())
        except OSError:
            page_entries = []
            unreadable_pages += 1
    else:
        page_entries = []

    for page_dir in page_entries:
        resolved = page_dir.resolve()
        if is_preview(resolved):
            preview_paths.add(str(resolved))
            continue
        if not initialized(resolved):
            continue
        if not _touched_since(resolved, since_ts):
            outside_window += 1
            continue
        try:
            reading = _read_page(
                resolved,
                since=since,
                until=until,
                message_kinds=message_kinds,
                harness=harness,
            )
        except (OSError, ValueError, ArtifactError):
            unreadable_pages += 1
            continue
        if reading is None:
            outside_window += 1
            continue
        if harness is not None and harness not in reading["summary"]["harnesses"]:
            continue
        kept.append(reading)

    page_harnesses = {
        item["summary"]["page"]: set(item["summary"]["harnesses"]) for item in kept
    }
    included_pages = set(page_harnesses)
    deliveries, excluded_deliveries, unreadable_deliveries = _scan_deliveries(
        root / "deliveries",
        pages_root=str(pages_dir.resolve()),
        since=since,
        until=until,
        preview_paths=preview_paths,
        page_harnesses=page_harnesses,
        included_pages=included_pages if harness is not None else None,
    )

    all_samples = [sample for item in kept for sample in item["samples"]]
    page_totals: Counter[str] = sum((item["counts"] for item in kept), Counter())
    engagement_counts = Counter(item["summary"]["engagement"] for item in kept)
    watch_endings: Counter[str] = sum(
        (item["watch_endings"] for item in kept), Counter()
    )
    browser_errors: Counter[str] = sum(
        (item["browser_errors"] for item in kept), Counter()
    )
    cli_runs: Counter[str] = sum((item["cli_runs"] for item in kept), Counter())
    cli_refused: Counter[str] = sum((item["cli_refused"] for item in kept), Counter())
    cli_durations_s: dict[str, list[float]] = defaultdict(list)
    refusals_by_cmd: dict[str, list[dict[str, str | None]]] = defaultdict(list)
    for item in kept:
        for cmd, values in item["cli_durations_s"].items():
            cli_durations_s[cmd].extend(values)
        for refusal in item["refusals"]:
            refusals_by_cmd[str(refusal["command"])].append(refusal)

    sessions_index: dict[str, dict[str, Any]] = {}
    for item in kept:
        page_str = item["summary"]["page"]
        for sid, info in item["sessions"].items():
            entry = sessions_index.setdefault(
                sid,
                {
                    "session": sid,
                    "harness": info["harness"],
                    "pages": set(),
                    "refusals": 0,
                    "user_inputs": 0,
                    "recorded_transcript": info["transcript"],
                },
            )
            if info["harness"] and not entry["harness"]:
                entry["harness"] = info["harness"]
            if info["transcript"] and not entry["recorded_transcript"]:
                entry["recorded_transcript"] = info["transcript"]
            entry["pages"].add(page_str)
            entry["refusals"] += info["refusals"]
        for sample in item["samples"]:
            for sid in {
                actor.get("session")
                for actor in sample["agent_sessions"].values()
                if actor.get("session")
            }:
                if sid in sessions_index:
                    sessions_index[sid]["user_inputs"] += 1

    sessions: list[dict[str, Any]] = []
    for entry in sessions_index.values():
        if harness is not None and entry["harness"] != harness:
            continue
        tp, size = _resolve_transcript(
            entry["harness"], entry["session"], entry["recorded_transcript"]
        )
        sessions.append(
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
    sessions.sort(
        key=lambda s: (-s["user_inputs"], -s["refusals"], -(s["transcript_bytes"] or 0))
    )

    page_list = sorted(
        (item["summary"] for item in kept),
        key=lambda p: (
            -p["counts"].get("user_messages", 0),
            -p["counts"].get("cli_refusals", 0),
            p["page"],
        ),
    )
    unanswered = [
        {
            "page": sample["page"],
            "input_id": sample["input_id"],
            "admitted_at": sample["admitted_at"],
            "opened": "opened" in sample["milestones"],
        }
        for item in kept
        for sample in item["unanswered"]
    ]
    total_runs = sum(cli_runs.values())
    total_refused = sum(cli_refused.values())

    samples_by_harness: dict[str, list[dict]] = defaultdict(list)
    for sample in all_samples:
        if h_name := _sample_harness(sample):
            samples_by_harness[h_name].append(sample)

    clerk_top_pages = sorted(
        (
            {
                "page": item["summary"]["page"],
                "runs": item["clerk"]["runs"],
                "input_tokens": item["clerk_tokens"]["input_tokens"],
            }
            for item in kept
            if item["clerk"]["runs"]
        ),
        key=lambda row: (-row["input_tokens"], -row["runs"]),
    )[:3]
    render_top_pages = sorted(
        (
            {
                "page": item["summary"]["page"],
                "runs": len(item["render_s"]),
                "total_s": round(sum(item["render_s"]), 1),
                "told_agent": item["render_told"],
            }
            for item in kept
            if item["render_s"]
        ),
        key=lambda row: -row["total_s"],
    )[:3]
    title_failures_by_harness: Counter[str] = Counter()
    for item in kept:
        if fail_count := sum(item["title_failures"].values()):
            owners = item["summary"]["harnesses"]
            label = owners[0] if len(owners) == 1 else "+".join(owners) or "unknown"
            title_failures_by_harness[label] += fail_count

    return {
        "window": {
            "since": since.isoformat(),
            "until": until.isoformat(),
            "leaf_version": provenance_label(payload_provenance()),
            "state_home": str(root),
            "harness_filter": harness,
        },
        "exclusions": {
            "preview_pages": len(preview_paths),
            "outside_window_pages": outside_window,
            "headless_browser_sessions": sum(item["headless"] for item in kept),
            "excluded_deliveries": excluded_deliveries,
            "unreadable_pages": unreadable_pages,
            "unreadable_deliveries": unreadable_deliveries,
        },
        "pages": {
            "active": len(kept),
            "engaged": engagement_counts["engaged"],
            "read_only": engagement_counts["read_only"],
            "unopened": engagement_counts["unopened"],
            "totals": {key: page_totals[key] for key in _PAGE_TOTAL_KEYS},
            "watch_endings": dict(watch_endings.most_common()),
            "browser_errors": [
                {"message": msg, "count": count}
                for msg, count in browser_errors.most_common()
            ],
            "list": page_list,
        },
        "timings": {
            "inputs": len(all_samples),
            "opened_s": _compact_spread(distribution(all_samples, "opened")),
            "started_s": _compact_spread(distribution(all_samples, "started")),
            "first_reply_s": _compact_spread(distribution(all_samples, "first_reply")),
            "send_to_visible_s": _compact_spread(
                distribution(all_samples, "send_to_visible")
            ),
            "answered_s": _compact_spread(distribution(all_samples, "answered")),
            "leaf_commands_s": _compact_spread(
                spread(
                    all_samples,
                    [
                        r["leaf_commands_s"]
                        for r in all_samples
                        if r["leaf_commands_s"] is not None
                    ],
                )
            ),
            "by_harness": {
                h_name: {
                    "inputs": len(rows),
                    "opened_s": _compact_spread(distribution(rows, "opened")),
                    "first_reply_s": _compact_spread(distribution(rows, "first_reply")),
                    "answered_s": _compact_spread(distribution(rows, "answered")),
                }
                for h_name, rows in sorted(samples_by_harness.items())
            },
            "unanswered": unanswered,
        },
        "cli": {
            "total_runs": total_runs,
            "total_refused": total_refused,
            "refusal_rate": round(total_refused / total_runs, 4) if total_runs else 0.0,
            "by_command": [
                {
                    "command": cmd,
                    "runs": runs,
                    "refused": cli_refused[cmd],
                    "duration_s": _value_spread(cli_durations_s[cmd]),
                    **(
                        {
                            "refused_by_harness": dict(
                                Counter(
                                    r.get("harness") or "unknown"
                                    for r in refusals_by_cmd[cmd]
                                ).most_common()
                            ),
                            "refusal_samples": _sample_refusals(refusals_by_cmd[cmd]),
                        }
                        if refusals_by_cmd[cmd]
                        else {}
                    ),
                }
                for cmd, runs in cli_runs.most_common()
            ],
        },
        "automation": {
            "turn_end_check": {
                "counts": dict(sum((item["clerk"] for item in kept), Counter())),
                "tokens": dict(sum((item["clerk_tokens"] for item in kept), Counter())),
                "elapsed_s": _value_spread(
                    [v for item in kept for v in item["clerk_s"]]
                ),
                "top_pages": clerk_top_pages,
            },
            "fork_outcome": {
                "outcomes": dict(
                    sum(
                        (item["fork_outcomes"] for item in kept), Counter()
                    ).most_common()
                ),
                "why": dict(
                    sum((item["fork_why"] for item in kept), Counter()).most_common()
                ),
                "elapsed_s": _value_spread(
                    [v for item in kept for v in item["fork_s"]]
                ),
            },
            "summary_fork": {
                "outcomes": dict(
                    sum(
                        (item["summary_outcomes"] for item in kept), Counter()
                    ).most_common()
                ),
                "tokens": dict(
                    sum((item["summary_tokens"] for item in kept), Counter())
                ),
            },
            "thread_title_failed": {
                "total": sum(title_failures_by_harness.values()),
                "by_harness": dict(title_failures_by_harness.most_common()),
                "errors": [
                    {"error": err, "count": count}
                    for err, count in sum(
                        (item["title_failures"] for item in kept), Counter()
                    ).most_common()
                ],
            },
            "render_pass": {
                "with_findings": sum(item["render_findings"] for item in kept),
                "told_agent": sum(item["render_told"] for item in kept),
                "duration_s": _value_spread(
                    [v for item in kept for v in item["render_s"]]
                ),
                "top_pages": render_top_pages,
            },
        },
        "deliveries": deliveries,
        "sessions": sessions,
    }
