"""Where the time from a user's comment to the agent's reply went, read from the page's
log and the harness's record of the session.

A reply runs from the comment's admission to the reply's, both on the page server's
clock. `turn_phases` splits that span into:

- `busy`: the harness was already in a turn, which lasts until none of that turn's calls
  is out, or the turn ends;
- `delivery`: Leaf handing the comment over, until its `opened` pickup in the page's
  log. Where the agent ran tools before that pickup, as with Codex's queue, the harness
  had handed it a pointer to read. Delivery then ends when the harness took the pointer,
  and the tools are the agent's work;
- `model`, `tool` and `idle` in turn until the reply. A `tool` phase lasts until every
  call out has returned, and `idle` is the time between turns.

`reply_breakdown` adds the phases up and takes out Leaf's share, which is delivery, its
commands and its hooks. The hooks come out of the model and tool time, but the commands
only out of the tool time, so a command that runs on while the model works counts in
both.

`pickup_wait` names what ended the wait before the pickup.

All three read one form of record, which `claude_code_records` and
`claude_code_debug_records` make from Claude Code's files and the journey's modules from
the other harnesses' streams. Each record has a `received_at` and a `type`:

- `assistant` and `user`, whose content holds `tool_use` and `tool_result` parts;
- `turn_start`, with the `origin` of the turn where the harness names one, and
  `turn_end`;
- `model_response`, where a response ended, at its last tool call or after its calls
  returned, with its `outputTokens` where the harness reports them;
- where the harness reports them, `request` as it sent the model a request,
  `first_output` as the response began to arrive, and `leaf_hook` as one of Leaf's hooks
  ended, with its `ms`.

Without a `first_output`, a call's time is in `modelMs` but in neither `waitMs` nor
`generationMs`.
"""

import json
import re
import shlex
from datetime import datetime
from pathlib import Path

from leaf.base.harnesses.base import NUDGE_OPENING
from leaf.base.harnesses.claude_code import ClaudeCodeHarness
from leaf.base.state import PLUGIN_ROOT

CD_PREFIX = re.compile(r"^cd \S+ && ")
# The summary of the task notification Leaf's watch wakes Claude Code with.
LEAF_WAKE = next(
    hook["rewakeSummary"]
    for group in json.loads((PLUGIN_ROOT / "hooks" / "hooks.json").read_text())[
        "hooks"
    ]["Stop"]
    for hook in group["hooks"]
    if "rewakeSummary" in hook
)
# How many characters of each call a reading keeps.
SHOWN = 200


def instant(ts: str) -> float:
    return datetime.fromisoformat(ts).timestamp()


def call_label(part: dict) -> str:
    """What a `tool_use` part ran: its shell command, the `leaf` words a Leaf MCP tool
    ran, or the tool's name."""
    arguments = part["input"]
    if "command" in arguments:
        return CD_PREFIX.sub("", arguments["command"])
    if part["name"].startswith("mcp__leaf__") and "args" in arguments:
        return shlex.join(["leaf", *arguments["args"]])
    return part["name"]


def _phases(
    records: list[dict], admitted: str, picked_up: str, replied: str
) -> list[tuple[str, float, float, list[str]]]:
    """The phases as (phase, since, until, calls) in seconds since the epoch."""
    start, began, end = instant(admitted), instant(picked_up), instant(replied)
    timed = [
        (instant(record["received_at"]), record)
        for record in records
        if instant(record["received_at"]) <= end
    ]

    def holds(record: dict, kind: str) -> bool:
        return record["type"] in ("assistant", "user") and any(
            part["type"] == kind for part in record["message"]["content"]
        )

    def first(after: float, until: float, *kinds: str) -> float | None:
        return next(
            (
                at
                for at, record in timed
                if after < at <= until
                and (record["type"] in kinds or any(holds(record, k) for k in kinds))
            ),
            None,
        )

    def drained(after: float, until: float) -> float:
        """The first tool boundary after `after` and by `until` where no call is
        out, or the turn's end, whichever comes first; `after` where neither does."""
        out: set[str] = set()
        for at, record in timed:
            if at > until:
                break
            if after < at and record["type"] == "turn_end":
                return at
            if record["type"] in ("turn_start", "turn_end"):
                # A call an interrupted turn left out is no longer running.
                out.clear()
            if record["type"] not in ("assistant", "user"):
                continue
            for part in record["message"]["content"]:
                if part["type"] == "tool_use":
                    out.add(part["id"])
                elif part["type"] == "tool_result":
                    out.discard(part["tool_use_id"])
                    if after < at and not out:
                        return at
        return after

    def turns_until(until: float) -> list[str]:
        return [
            record["type"]
            for at, record in timed
            if at <= until and record["type"] in ("turn_start", "turn_end")
        ]

    phases: list[tuple[str, float, float, list[str]]] = []
    boundary = start
    if turns_until(start)[-1:] == ["turn_start"]:
        boundary = drained(start, began)
        if boundary > start:
            phases.append(("busy", start, boundary, []))
        took = boundary if boundary > start else None
    else:
        took = first(start, began, "turn_start")
    idle = False
    if took is not None and first(took, began, "tool_use") is not None:
        # The agent worked before its pickup, so it had the comment from where the
        # harness took it, which may be the end of the busy turn.
        if took > boundary:
            phases.append(("delivery", boundary, took, []))
        began = took
        idle = turns_until(began)[-1:] == ["turn_end"]
    else:
        phases.append(("delivery", boundary, began, []))
    # The calls still out when the comment was picked up.
    out: dict[str, str] = {}
    for at, record in timed:
        if at > began:
            continue
        if record["type"] in ("turn_start", "turn_end"):
            out.clear()
        if record["type"] not in ("assistant", "user"):
            continue
        for part in record["message"]["content"]:
            if part["type"] == "tool_use":
                out[part["id"]] = call_label(part)
            elif part["type"] == "tool_result":
                out.pop(part["tool_use_id"], None)
    phase = "idle" if idle else "tool" if out else "model"
    since, pending, calls = began, set(out), list(out.values())
    for at, record in timed:
        if at <= began:
            continue
        if record["type"] == "turn_end" and phase != "idle":
            phases.append((phase, since, at, calls if phase == "tool" else []))
            phase, since, pending = "idle", at, set()
        elif record["type"] == "turn_start" and phase == "idle":
            phases.append(("idle", since, at, []))
            phase, since = "model", at
        if record["type"] not in ("assistant", "user"):
            continue
        for part in record["message"]["content"]:
            if part["type"] == "tool_use":
                if phase != "tool":
                    phases.append((phase, since, at, []))
                    phase, since, calls = "tool", at, []
                pending.add(part["id"])
                calls.append(call_label(part))
            elif part["type"] == "tool_result" and part["tool_use_id"] in pending:
                pending.remove(part["tool_use_id"])
                if not pending:
                    phases.append(("tool", since, at, calls))
                    phase, since = "model", at
    phases.append((phase, since, end, calls if phase == "tool" else []))
    return phases


def turn_phases(
    records: list[dict], admitted: str, picked_up: str | None, replied: str
) -> list[dict]:
    """The phases the module's header lists, in milliseconds from the admission. A
    comment never picked up has none."""
    if picked_up is None:
        return []
    start = instant(admitted)
    return [
        {
            "phase": phase,
            "startMs": round((since - start) * 1000),
            "ms": round((until - since) * 1000),
            **({"calls": [call[:SHOWN] for call in calls]} if phase == "tool" else {}),
        }
        for phase, since, until, calls in _phases(records, admitted, picked_up, replied)
    ]


def command_spans(
    commands: list[dict], start: float, end: float
) -> list[tuple[float, float]]:
    """When Leaf's `commands` records ran on a reply. `start` is the comment's
    admission, or where a working harness took it, and `end` is the reply's admission. A
    command that started before `start`, such as a page server's, is no part of the
    reply. The command that posts the reply exits after `end`, so its span stops
    there."""
    return [
        (began, min(instant(command["ts"]), end))
        for command in commands
        if start <= (began := instant(command["started"])) < end
    ]


def covered(spans: list[tuple[float, float]]) -> float:
    """The seconds the union of `spans` covers, so overlapping ones count once."""
    total, reached = 0.0, float("-inf")
    for since, until in sorted(spans):
        if until > reached:
            total += until - max(since, reached)
            reached = until
    return total


def leaf_commands_ms(commands: list[dict], since: str, replied: str) -> int:
    """The elapsed time Leaf's commands took on a reply from `since`, where the
    harness took the comment (`command_spans`)."""
    spans = command_spans(commands, instant(since), instant(replied))
    return round(covered(spans) * 1000)


def reply_breakdown(
    records: list[dict],
    commands: list[dict],
    admitted: str,
    picked_up: str | None,
    replied: str,
) -> dict | None:
    """Where the whole reply went, in milliseconds, or None for a comment never picked
    up. `commands` are the `leaf_command` records of the session's `leaf` commands.

    `leafHooksMs` is the hooks' time beyond delivery and the commands. `harnessMs` is
    the model phases' time before each request was sent, such as other plugins' hooks
    take. `modelCalls` has one entry for each model response, or for each model phase
    where the harness reports no responses. A response's tool calls can run while it
    still streams, so one response may span several model phases. Where its first output
    is timed, the phases after its first count as generation."""
    if picked_up is None:
        return None
    phases = _phases(records, admitted, picked_up, replied)

    def times(kind: str) -> list[float]:
        return sorted(
            instant(record["received_at"])
            for record in records
            if record["type"] == kind
        )

    requests, outputs = times("request"), times("first_output")
    tokens = {
        instant(record["received_at"]): record.get("outputTokens")
        for record in records
        if record["type"] == "model_response"
    }
    ends = sorted(tokens)

    def ms(seconds: float) -> int:
        return round(seconds * 1000)

    def total(*kinds: str) -> int:
        return ms(
            sum(until - since for phase, since, until, _ in phases if phase in kinds)
        )

    took = next(
        (until for phase, _, until, _ in phases if phase == "busy"), instant(admitted)
    )
    spans = command_spans(commands, took, instant(replied))
    hooks = [
        (end - record["ms"] / 1000, end)
        for record in records
        if record["type"] == "leaf_hook"
        and took <= (end := instant(record["received_at"])) <= instant(replied)
    ]

    def uncovered(since: float, until: float, by: list[tuple[float, float]]) -> float:
        """The seconds of [since, until] that none of `by` covers."""
        inside = [
            (max(a, since), min(b, until)) for a, b in by if a < until and b > since
        ]
        return (until - since) - covered(inside)

    def free(since: float, until: float) -> float:
        """The seconds of [since, until] none of Leaf's hooks took."""
        return uncovered(since, until, hooks)

    harness = wait = generation = unsplit = 0.0
    model_calls: list[dict] = []
    response: float | None = None
    for phase, since, until, calls in phases:
        if phase == "model":
            ended = next((at for at in ends if at >= until), None)
            if model_calls and ended is not None and ended == response:
                call = model_calls[-1]
                if "generationMs" in call:
                    call["generationMs"] += ms(free(since, until))
                    generation += free(since, until)
                else:
                    unsplit += free(since, until)
            else:
                call: dict = {"ms": 0}
                sent = next((at for at in requests if since < at <= until), None)
                start = sent if sent is not None else since
                first = next((at for at in outputs if start < at <= until), None)
                if sent is not None:
                    call["harnessMs"] = ms(free(since, sent))
                    harness += free(since, sent)
                if first is None:
                    unsplit += free(start, until)
                else:
                    call["waitMs"] = ms(free(start, first))
                    call["generationMs"] = ms(free(first, until))
                    wait += free(start, first)
                    generation += free(first, until)
                if ended is not None and tokens[ended] is not None:
                    call["outputTokens"] = tokens[ended]
                call["calls"] = []
                model_calls.append(call)
            call["ms"] += ms(until - since)
            response = ended
        elif phase == "tool" and model_calls:
            model_calls[-1]["calls"].extend(call[:SHOWN] for call in calls)
    delivering = [
        (since, until) for phase, since, until, _ in phases if phase == "delivery"
    ]
    # The tool time Leaf's commands and hooks didn't cover, phase by phase.
    other_tools = sum(
        uncovered(since, until, spans + hooks)
        for phase, since, until, _ in phases
        if phase == "tool"
    )
    leaf = covered(spans + hooks + delivering)
    produced = [call["outputTokens"] for call in model_calls if "outputTokens" in call]
    return {
        "wholeMs": ms(instant(replied) - instant(admitted)),
        "leafMs": ms(leaf),
        "busyMs": total("busy"),
        "deliveryMs": total("delivery"),
        "leafCommandsMs": ms(covered(spans)),
        "leafHooksMs": ms(leaf - covered(spans + delivering)),
        "harnessMs": ms(harness),
        "modelMs": ms(wait + generation + unsplit),
        "waitMs": ms(wait),
        "generationMs": ms(generation),
        "otherToolsMs": ms(other_tools),
        "idleMs": total("idle"),
        "outputTokens": sum(produced) if produced else None,
        "modelCalls": model_calls,
        "phases": turn_phases(records, admitted, picked_up, replied),
    }


WAIT_CAUSES = ("working", "woken", "nudged", "prompted", "other", "started")
ORIGIN_CAUSES = {"leaf_wake": "woken", "leaf_nudge": "nudged", "human": "prompted"}


def pickup_wait(records: list[dict], admitted: str, picked_up: str) -> dict:
    """What a comment waited on from its admission to its opened pickup, with the wait
    in milliseconds and the `missedTurns` that ended in it without taking the comment.
    The `cause` is:

    - `working`: a turn was running at the admission and took the comment at a
      tool boundary, after the `calls` out in the wait;
    - `woken`: Leaf's watch woke the idle session;
    - `nudged`: Leaf's nudge started the turn;
    - `prompted`: the user's own prompt started the turn, so nothing of Leaf's
      woke the session first;
    - `other`: something else started the turn, such as a background task ending, or the
      harness doesn't say what did;
    - `started`: the session's records begin after the admission, so a session
      that took the page later picked it up.
    """
    start, end = instant(admitted), instant(picked_up)
    timed = [(instant(record["received_at"]), record) for record in records]
    turns = [
        (at, record)
        for at, record in timed
        if record["type"] in ("turn_start", "turn_end")
    ]
    missed = sum(
        record["type"] == "turn_end" for at, record in turns if start < at < end
    )
    took = next((record for at, record in reversed(turns) if at <= end), None)
    running = [record for at, record in turns if at <= start][-1:]
    wait = {"ms": round((end - start) * 1000), "missedTurns": missed}
    if not timed or timed[0][0] > start:
        return {**wait, "cause": "started"}
    if running and running[0]["type"] == "turn_start" and not missed:
        # The calls out at any moment of the wait.
        out: dict[str, str] = {}
        calls = []
        for at, record in timed:
            if at > end or record["type"] not in ("assistant", "user"):
                continue
            for part in record["message"]["content"]:
                if part["type"] == "tool_use":
                    out[part["id"]] = call_label(part)[:SHOWN]
                elif part["type"] == "tool_result" and part["tool_use_id"] in out:
                    label = out.pop(part["tool_use_id"])
                    if at >= start:
                        calls.append(label)
        calls.extend(out.values())
        return {**wait, "cause": "working", "calls": calls}
    origin = took.get("origin") if took and took["type"] == "turn_start" else None
    return {**wait, "cause": ORIGIN_CAUSES.get(origin, "other"), "origin": origin}


def claude_code_transcript(session: str) -> list[dict] | None:
    """Claude Code's transcript of `session`, or None where it is not on disk."""
    path = claude_code_transcript_path(session)
    return None if path is None else transcript_records(path)


def claude_code_transcript_path(session: str) -> Path | None:
    """Where Claude Code keeps `session`'s transcript, or None where it is not on
    disk."""
    return ClaudeCodeHarness.transcript_path(session)


def transcript_records(path: Path) -> list[dict]:
    """The records of the Claude Code transcript at `path`, one JSON object a line.
    Claude Code's strings can hold U+2028 and U+2029 raw, which `splitlines` would split
    on. The bytes after the last newline are a record it is still writing."""
    written, _, _ = path.read_bytes().rpartition(b"\n")
    return [json.loads(line) for line in written.decode().split("\n") if line]


def ends_turn(record: dict) -> bool:
    """Whether a Claude Code transcript record ends a turn. An interrupted turn writes
    no `turn_duration` record."""
    return record.get("subtype") == "turn_duration" or "interruptedMessageId" in record


def claude_code_records(native: list[dict]) -> list[dict]:
    """The transcript records `native` in the form the module's header describes.

    Claude Code writes each content block of a response as a record of its own, all with
    the response's message id, and the last one holds the response's whole usage. The
    input that starts a turn carries `turnPosition`, which a compaction's summary copies
    without starting one.

    `origin` is Claude Code's `turnOrigin`, except `leaf_wake` for the task notification
    Leaf's watch wakes the session with and `leaf_nudge` for Leaf's nudge. A nudge that
    resumes a background job arrives as the job's prompt, which Claude Code calls
    `human`."""
    records = []
    responses: dict[str, dict] = {}
    for record in native:
        if ends_turn(record):
            records.append({"type": "turn_end", "received_at": record["timestamp"]})
        if record.get("type") not in ("user", "assistant") or "message" not in record:
            continue
        message, at = record["message"], record["timestamp"]
        content = message["content"]
        if isinstance(content, str):
            content = [{"type": "text", "text": content}]
        if "turnPosition" in record and not record.get("isCompactSummary"):
            start = {"type": "turn_start", "received_at": at}
            text = "".join(part.get("text", "") for part in content)
            if f"<summary>{LEAF_WAKE}</summary>" in text:
                start["origin"] = "leaf_wake"
            elif NUDGE_OPENING in text:
                start["origin"] = "leaf_nudge"
            elif origin := record.get("turnOrigin"):
                start["origin"] = origin
            records.append(start)
        records.append(
            {"type": record["type"], "message": {"content": content}, "received_at": at}
        )
        if record["type"] == "assistant" and "id" in message:
            responses[message["id"]] = {"type": "model_response", "received_at": at}
            if (usage := message.get("usage")) is not None:
                responses[message["id"]]["outputTokens"] = usage["output_tokens"]
    records.extend(responses.values())
    return sorted(records, key=lambda record: instant(record["received_at"]))


# Lines of Claude Code's debug log (`--debug-file`).
REQUEST_LINE = re.compile(r"^(\S+) \[DEBUG\] \[API REQUEST\] \S+ .*source=(\S+)")
FIRST_BYTE_LINE = re.compile(
    r"^(\S+) \[DEBUG\] \[API:timing\] first byte after (\d+)ms"
)
LEAF_HOOK_LINE = re.compile(
    r"^(\S+) \[DEBUG\] Hooks: (\S+) .*\(plugin leaf@[^)]*\) finished with status "
    r"\d+ \((\d+)ms\)"
)
MAIN_THREAD = "repl_main_thread"
# How far apart, in seconds, a first byte's stated request and a logged one may be.
SAME_REQUEST = 0.02


def claude_code_debug_records(log: str) -> list[dict]:
    """The main thread's requests and their first outputs, and Leaf's hooks, from
    Claude Code's debug log. Other sources' requests, such as a prompt suggestion's, run
    beside the main thread's, and a first byte names no source, so it is matched to a
    request by the time it says that request was sent."""
    records, sent = [], []
    for line in log.splitlines():
        if match := REQUEST_LINE.match(line):
            if match[2] == MAIN_THREAD:
                sent.append(instant(match[1]))
                records.append({"type": "request", "received_at": match[1]})
        elif match := FIRST_BYTE_LINE.match(line):
            asked = instant(match[1]) - int(match[2]) / 1000
            if any(abs(at - asked) <= SAME_REQUEST for at in sent):
                records.append({"type": "first_output", "received_at": match[1]})
        elif match := LEAF_HOOK_LINE.match(line):
            records.append(
                {
                    "type": "leaf_hook",
                    "event": match[2],
                    "ms": int(match[3]),
                    "received_at": match[1],
                }
            )
    return records
