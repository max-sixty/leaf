"""Reading, slicing, and accounting for normalized JSONL agent traces.

A trace is a child harness's normalized tool/turn evidence stream, written one JSON
record per line alongside driver annotations (`eval_phase`, `eval_send`, `eval_served`,
`eval_status`). It counts as completed when its closing `result` record succeeded
(`completed`). Unknown counters and costs stay None rather than defaulting to zero.
"""

import json
from collections.abc import Iterable
from datetime import datetime
from pathlib import Path
from typing import overload

from leaf_dev.arms import price_usage


def now() -> str:
    """The time a live driver stamps on each record as `received_at`."""
    return datetime.now().astimezone().isoformat()


def read_trace(stream: Path) -> list[dict]:
    """An unrun phase has no trace; malformed retained evidence still raises."""
    return (
        [json.loads(line) for line in stream.read_text().splitlines()]
        if stream.exists()
        else []
    )


def phase_traces(trace: list[dict]) -> list[list[dict]]:
    """A session's records split at the `eval_phase` marks its driver noted, each
    phase opening with its mark, and any records before the first mark a phase of
    their own."""
    phases: list[list[dict]] = []
    for record in trace:
        if record.get("type") == "eval_phase" or not phases:
            phases.append([])
        phases[-1].append(record)
    return phases


def trace_result(trace: list[dict]) -> dict:
    """The trace's closing `result` event, or {} when the child never finished."""
    return next((d for d in reversed(trace) if d.get("type") == "result"), {})


def blocks(trace: list[dict]):
    """Every content block of every message: tool calls, tool results, text."""
    for d in trace:
        message = d.get("message")
        content = message.get("content") if isinstance(message, dict) else None
        yield from (b for b in content or [] if isinstance(b, dict))


def completed(trace: list[dict]) -> bool:
    """Whether a trace counts: its model call reached a result that is not an
    error."""
    return trace_result(trace).get("is_error") is False


def author_failure(trace: list[dict]) -> str | None:
    """A failed native author is a provider error, not a page-quality judgment."""
    if completed(trace):
        return None
    result = trace_result(trace)
    error = result.get("error") or result.get("errors")
    return (
        f"Author did not complete: {json.dumps(error)}"
        if error
        else "Author did not complete; no successful closing result in the native trace"
    )


@overload
def observed_sum(values: Iterable[int | None]) -> int | None: ...


@overload
def observed_sum(values: Iterable[float | None]) -> float | None: ...


def observed_sum(values: Iterable[int | float | None]) -> int | float | None:
    """Sum complete measurements; absent or incomplete evidence stays unknown."""
    observed = list(values)
    if not observed or any(v is None for v in observed):
        return None
    return sum(v for v in observed if v is not None)


def token_counts(trace: list[dict]) -> dict[str, int | None]:
    """Count observed completed turns, preserving unknown counters independently.

    Harnesses emit non-overlapping `input_tokens`, `cache_read_input_tokens`, and
    `cache_creation_input_tokens`. Optional cache subdivisions add to a reported
    input counter, never stand in for one, and stay None when not reported.
    A missing result or missing usage cannot establish zero consumption.
    """
    usage = [
        record.get("usage") or {} for record in trace if record.get("type") == "result"
    ]
    return {
        "input_tokens": observed_sum(
            observed_sum(
                [
                    counts.get("input_tokens"),
                    counts.get("cache_creation_input_tokens") or 0,
                    counts.get("cache_read_input_tokens") or 0,
                ]
            )
            for counts in usage
        ),
        "cache_read_input_tokens": observed_sum(
            counts.get("cache_read_input_tokens") for counts in usage
        ),
        "cache_creation_input_tokens": observed_sum(
            counts.get("cache_creation_input_tokens") for counts in usage
        ),
        "output_tokens": observed_sum(counts.get("output_tokens") for counts in usage),
    }


def token_usage(
    summaries: Iterable[dict], *, include_total: bool = False
) -> dict[str, int]:
    """Aggregate trace summaries into Promptfoo's tokenUsage/tokensUsed shape,
    omitting unknown counters."""
    items = list(summaries)
    prompt = observed_sum(s.get("input_tokens") for s in items)
    completion = observed_sum(s.get("output_tokens") for s in items)
    cached = observed_sum(s.get("cache_read_input_tokens") for s in items)
    fields: dict[str, int | None] = {
        "prompt": prompt,
        "completion": completion,
        "cached": cached,
    }
    if include_total:
        fields["total"] = observed_sum([prompt, completion])
    return {key: value for key, value in fields.items() if value is not None}


def trace_summary(trace: list[dict]) -> dict:
    """Native completion and observed accounting, with unknown values left unknown.

    Takes `total_cost_usd` when the harness reports it (Claude Code), and otherwise
    sums `price_usage` across closing `result` records.
    """
    done = trace_result(trace)
    ended = [r for r in trace if r.get("type") == "result"]
    cost = done.get("total_cost_usd")
    if cost is None:
        cost = observed_sum(price_usage(r.get("usage"), r.get("model")) for r in ended)
    return {
        "completed": completed(trace),
        "turns": sum(r.get("num_turns", 0) for r in ended),
        "cost_usd": round(cost, 6) if cost is not None else None,
        "minutes": round(sum(r["duration_ms"] for r in ended) / 60000, 1)
        if ended and all("duration_ms" in r for r in ended)
        else None,
        **token_counts(trace),
        "reply": done.get("result") or "",
    }


def resumed(traces: list[list[dict]]) -> list[dict]:
    """The summaries of one session's successive phases, each costing only its own work.

    Claude Code's `total_cost_usd` is cumulative across turns of a session, so a phase
    carrying it reports its predecessors' cost too and its own is the difference.
    Codex and Antigravity record per-turn incremental usage, so their priced phase
    costs are already per-phase and are kept as computed.
    """
    before = 0.0
    phases = []
    for trace in traces:
        summary = trace_summary(trace)
        cumulative = trace_result(trace).get("total_cost_usd")
        if cumulative is not None:
            delta = max(0.0, round(cumulative - before, 6))
            summary = {**summary, "cost_usd": delta}
            before = max(before, cumulative)
        phases.append(summary)
    return phases
