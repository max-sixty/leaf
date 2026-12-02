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

from leaf.agents.delivery import DELIVERY, READ_BYTES, reader_envelope
from leaf.base.harness import HARNESSES
from leaf.base.refusals import Refused
from leaf.base.service import is_preview
from leaf.base.state import state_home
from leaf.log.event_log import initialized, jsonl_line
from leaf.log.interaction_log import (
    distinct_observations,
    interaction_time,
    read_interactions,
)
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
    "page_repair",
    "fork_asked",
    "summary_fork",
    "thread_title_generated",
    "thread_title_failed",
    "thread_title_skipped",
    "render_pass",
    "hook_delivery",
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


def _tokens(rows: list[dict], keys: tuple[str, ...]) -> dict:
    """Sum only reported token counters and show how many calls supplied any."""
    totals: Counter[str] = Counter()
    observed = 0
    for row in rows:
        counts = {key: row[key] for key in keys if isinstance(row.get(key), int)}
        if counts:
            totals.update(counts)
            observed += 1
    return {"tokens": dict(totals), "usage_reported": observed}


def _fork_reading(rows: list[dict]) -> dict:
    return {
        "outcomes": dict(Counter(row["outcome"] for row in rows)),
        **_tokens([row.get("usage") or {} for row in rows], _TOKEN_KEYS),
        "elapsed_s": _elapsed(rows),
    }


def _elapsed(rows: list[dict]) -> dict:
    seconds = [row["elapsedMs"] / 1000 for row in rows if "elapsedMs" in row]
    return _compact_spread(spread(rows, seconds))


def _clerk_reading(pages: list[dict]) -> dict:
    """A check runs once over all held pages. Each page records its own effects
    with the same run id and model usage. A row without that id describes a
    page but cannot establish another model call."""
    runs: dict[str, list[dict]] = defaultdict(list)
    unidentified = 0
    page_runs = []
    for item in pages:
        records = item["turn_end_check"]
        for row in records:
            if run := row.get("run"):
                runs[run].append(row)
            else:
                unidentified += 1
        if records:
            page_runs.append({"page": item["summary"]["page"], "records": len(records)})
    counts: Counter[str] = Counter()
    forks, writers, timed = [], [], []
    for copies in runs.values():
        counts["runs"] += 1
        # One failed page makes the check incomplete even if it acted elsewhere.
        if any(r.get("failed") or r.get("error") or r.get("refused") for r in copies):
            outcome = "failed"
        elif any(r.get("wrote") or r.get("changed") or r.get("told") for r in copies):
            outcome = "acted"
        elif any(r.get("dropped") for r in copies):
            outcome = "dropped"
        else:
            outcome = "empty"
        counts[outcome] += 1
        forks.append(next((r["usage"] for r in copies if "usage" in r), {}))
        writer = next((r["writer"] for r in copies if "writer" in r), None)
        if writer is not None:
            writers.append(writer.get("usage") or {})
        timed.append(next((r for r in copies if "elapsedMs" in r), {}))
    return {
        "counts": dict(counts),
        "unidentified_page_records": unidentified,
        **_tokens(forks + writers, _TOKEN_KEYS),
        "model_calls": len(forks) + len(writers),
        "elapsed_s": _elapsed(timed),
        "top_pages": sorted(page_runs, key=lambda row: -row["records"])[:3],
    }


def _title_reading(rows: list[dict]) -> dict:
    outcomes: Counter[str] = Counter()
    errors: Counter[str] = Counter()
    failures_by_harness: Counter[str] = Counter()
    for row in rows:
        match row["type"]:
            case "thread_title_generated":
                outcome = "written" if row["written"] else "unwritten"
            case "thread_title_skipped":
                outcome = "skipped"
            case "thread_title_failed":
                outcome = "failed"
                detail = row.get("code") or row.get("detail", "")
                errors[f"{row['error']}: {detail}"] += 1
                failures_by_harness[row.get("harness", "unknown")] += 1
        outcomes[outcome] += 1
    return {
        "outcomes": dict(outcomes),
        **_tokens(rows, ("inputTokens", "outputTokens")),
        "rate_limit_refusals": sum(row.get("refusals", 0) for row in rows),
        "failures_by_harness": dict(failures_by_harness),
        "errors": [{"error": err, "count": n} for err, n in errors.most_common()],
    }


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
    watches: list[dict] = []
    browser_errors: Counter[str] = Counter()
    commands: list[dict] = []
    model_rows: dict[str, list[dict]] = {
        "fork_asked": [],
        "turn_end_check": [],
        "page_repair": [],
        "fork_outcome": [],
        "summary_fork": [],
        "thread_title": [],
    }
    render_s: list[float] = []
    render_codes: Counter[str] = Counter()
    render_outcomes: Counter[str] = Counter()
    render_findings = 0
    render_told = 0
    hook_offers = []

    def note_session(
        sid: str | None,
        h_name: str | None,
        recorded_tp: str | None = None,
    ) -> None:
        if not sid:
            return
        if h_name:
            harnesses.add(h_name)
        item = sessions.setdefault(sid, {"harness": h_name, "transcript": recorded_tp})
        if h_name and not item["harness"]:
            item["harness"] = h_name
        if recorded_tp and not item["transcript"]:
            item["transcript"] = recorded_tp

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
        elif rtype == "leaf_command" and row["source"] == "cli":
            window_rows += 1
            ctx = row.get("context") or {}
            note_session(
                row.get("session"), ctx.get("harness"), ctx.get("transcript_path")
            )
            if harness is not None and ctx.get("harness") != harness:
                continue
            commands.append(row | {"page": str(page_dir)})
            counts["cli_runs"] += 1
            if "refused" in row:
                counts["cli_refusals"] += 1
        else:
            window_rows += 1
            if rtype == "error" and row.get("session") not in headless:
                counts["browser_error_notices"] += 1
                if msg := str(row.get("message") or "").splitlines()[:1]:
                    browser_errors[msg[0]] += 1
            elif rtype == "offline" and row.get("session") not in headless:
                counts["offline_events"] += 1
            elif rtype == "watch" and row["source"] == "cli":
                watches.append(row)
            elif (
                rtype
                in {
                    "turn_end_check",
                    "page_repair",
                    "fork_asked",
                    "fork_outcome",
                    "summary_fork",
                }
                and row["source"] == "cli"
            ):
                # These operations are Claude Code's conversation forks, and the
                # repair agent its hooks module starts for the turn-end check.
                note_session(row.get("session"), "claude-code")
                if harness in (None, "claude-code"):
                    model_rows[rtype].append(row)
            elif rtype.startswith("thread_title_") and row["source"] == "server":
                note_session(row.get("session"), row.get("harness"))
                if harness is None or harness == row.get("harness"):
                    model_rows["thread_title"].append(row)
            elif rtype == "hook_delivery" and row["source"] == "cli":
                note_session(row["session"], row["harness"])
                if harness is None or row["harness"] == harness:
                    hook_offers.append(row)
            elif rtype == "render_pass" and row["source"] == "cli":
                codes = row.get("findingCodes", [])
                render_codes.update(codes)
                render_outcomes[row.get("outcome", "unknown")] += 1
                if isinstance(ms := row.get("durationMs"), int | float):
                    render_s.append(float(ms) / 1000)
                if (row.get("outcome") == "read" and codes) or row.get("findings"):
                    render_findings += 1
                if isinstance(t := row.get("told"), int) and t > 0:
                    render_told += 1

    if window_rows == 0:
        return None

    samples = timings["samples"]
    unanswered = [
        sample
        for sample in samples
        if sample["owed"] and sample["superseded_by_edit"] is None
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
        "watches": watches,
        "browser_errors": browser_errors,
        "commands": commands,
        **model_rows,
        "render_s": render_s,
        "render_findings": render_findings,
        "render_codes": render_codes,
        "render_outcomes": render_outcomes,
        "render_told": render_told,
        "hook_offers": hook_offers,
    }


def _hook_offers(pages: list[dict]) -> dict:
    """Actual hook offers, counting an attempt mirrored to several pages once.
    Several offers of the same frozen envelope are separate attempts."""
    by_harness = defaultdict(list)
    for row in distinct_observations(
        row for page in pages for row in page["hook_offers"]
    ):
        by_harness[row["harness"]].append(row)
    return {
        name: {
            "offers": len(rows),
            "routes": dict(Counter(row["route"] for row in rows)),
            "pointer_reasons": dict(
                Counter(row["reason"] for row in rows if row["route"] == "pointer")
            ),
            "candidate_bytes": _value_spread([row["candidateBytes"] for row in rows]),
            "context_bytes": _value_spread([row["contextBytes"] for row in rows]),
        }
        for name, rows in sorted(by_harness.items())
    }


def _scan_deliveries(
    deliveries_dir: Path,
    *,
    pages_root: Path,
    since: datetime,
    until: datetime,
    preview_paths: set[str],
    included_sessions: set[str] | None,
) -> tuple[dict, int, int]:
    sizes: list[float] = []
    above_read = 0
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
        if batches and all(
            batch["page"] in preview_paths
            or not Path(batch["page"]).is_relative_to(pages_root)
            for batch in batches
        ):
            excluded += 1
            continue
        if included_sessions is not None and not any(
            batch["claim"] in included_sessions for batch in batches
        ):
            continue

        # This estimates today's CLI read of a frozen envelope. Only the hook
        # that composed an actual offer knows what it selected and how large it was.
        size = len(jsonl_line(reader_envelope(record)).encode("utf-8")) + 1
        sizes.append(size)
        above_read += size > READ_BYTES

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
            "current_reader_bytes": _value_spread(sizes),
            "current_read_bytes_limit": READ_BYTES,
            "above_current_read_bytes": above_read,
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
                picked.append(row)
                break
            if queue:
                remaining.append(queue)
        queues = remaining
    return picked


def _cli_report(commands: list[dict]) -> dict:
    by_command: dict[str, list[dict]] = defaultdict(list)
    for row in commands:
        by_command[row["command"]].append(row)

    summaries = []
    total_refused = 0
    for cmd, rows in sorted(by_command.items(), key=lambda entry: -len(entry[1])):
        refusals = [
            {
                "refusal": row["refused"].partition("\n")[0],
                "harness": (row.get("context") or {}).get("harness"),
                "session": row.get("session"),
                "page": row["page"],
            }
            for row in rows
            if "refused" in row
        ]
        total_refused += len(refusals)
        summaries.append(
            {
                "command": cmd,
                "runs": len(rows),
                "refused": len(refusals),
                "exit_codes": dict(
                    Counter(str(row["exitCode"]) for row in rows if "exitCode" in row)
                ),
                "finding_codes": dict(
                    Counter(
                        code for row in rows for code in row.get("findingCodes", ())
                    )
                ),
                "exceptions": dict(
                    Counter(row["exception"] for row in rows if "exception" in row)
                ),
                "duration_s": _compact_spread(
                    spread(
                        rows,
                        [
                            row["durationMs"] / 1000
                            for row in rows
                            if "durationMs" in row
                        ],
                    )
                ),
                "stdout_bytes": _compact_spread(
                    spread(
                        rows,
                        [row["stdoutBytes"] for row in rows if "stdoutBytes" in row],
                    )
                ),
                **(
                    {
                        "refused_by_harness": dict(
                            Counter(
                                row["harness"] or "unknown" for row in refusals
                            ).most_common()
                        ),
                        "refusal_samples": _sample_refusals(refusals),
                    }
                    if refusals
                    else {}
                ),
            }
        )
    return {
        "total_runs": len(commands),
        "total_refused": total_refused,
        "refusal_rate": round(total_refused / len(commands), 4) if commands else 0.0,
        "by_command": summaries,
    }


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

    deliveries, excluded_deliveries, unreadable_deliveries = _scan_deliveries(
        root / "deliveries",
        pages_root=pages_dir.resolve(),
        since=since,
        until=until,
        preview_paths=preview_paths,
        included_sessions={
            sid
            for page in kept
            for sid, session in page["sessions"].items()
            if session["harness"] == harness
        }
        if harness is not None
        else None,
    )

    deliveries["hook_offers"] = _hook_offers(kept)

    all_samples = [sample for item in kept for sample in item["samples"]]
    page_totals: Counter[str] = sum((item["counts"] for item in kept), Counter())
    engagement_counts = Counter(item["summary"]["engagement"] for item in kept)
    watch_endings = Counter(
        row["ended"]
        for row in distinct_observations(
            row for item in kept for row in item["watches"]
        )
    )
    browser_errors: Counter[str] = sum(
        (item["browser_errors"] for item in kept), Counter()
    )
    commands = list(
        distinct_observations(row for item in kept for row in item["commands"])
    )
    session_refusals = Counter(
        row.get("session") for row in commands if "refused" in row
    )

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
                    "refusals": session_refusals[sid],
                    "user_inputs": 0,
                    "recorded_transcript": info["transcript"],
                },
            )
            if info["harness"] and not entry["harness"]:
                entry["harness"] = info["harness"]
            if info["transcript"] and not entry["recorded_transcript"]:
                entry["recorded_transcript"] = info["transcript"]
            entry["pages"].add(page_str)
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

    samples_by_harness: dict[str, list[dict]] = defaultdict(list)
    for sample in all_samples:
        if h_name := _sample_harness(sample):
            samples_by_harness[h_name].append(sample)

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
    lines = [row for item in kept for row in item["fork_outcome"]]

    def rounds(kind: str) -> set:
        # A line fork's round is its page and newest input (forks._round).
        return {
            (item["summary"]["page"], row["session"], row["inputs"][-1])
            for item in kept
            for row in item[kind]
            if row.get("inputs")
        }

    asked = rounds("fork_asked")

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
        "cli": _cli_report(commands),
        "automation": {
            "turn_end_check": _clerk_reading(kept),
            "page_repair": _fork_reading(
                [row for item in kept for row in item["page_repair"]]
            ),
            "fork_outcome": {
                **_fork_reading(lines),
                "rounds_asked": len(asked),
                "asked_without_outcome": len(asked - rounds("fork_outcome")),
                "why": dict(Counter(row["why"] for row in lines if row.get("why"))),
            },
            "summary_fork": _fork_reading(
                [row for item in kept for row in item["summary_fork"]]
            ),
            "thread_title": _title_reading(
                [row for item in kept for row in item["thread_title"]]
            ),
            "render_pass": {
                "outcomes": dict(
                    sum((item["render_outcomes"] for item in kept), Counter())
                ),
                "finding_codes": dict(
                    sum((item["render_codes"] for item in kept), Counter())
                ),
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
