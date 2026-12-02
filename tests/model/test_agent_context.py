"""Unified regression catalogue of agent-facing context Leaf injects via code.

Reviews and diffs of agent-facing wording and context budgets read this one
snapshot: a top-level budget ledger covering real built delivery envelopes
(including `threads`, `events`, and `handling` byte splits), `$events.handling`
and `$events.answering` clause sizes (indexed without duplicating clause text
from `kernel-registry.json`), delivery framing and pointers, lifecycle hook
notices, Stop/prompt remedies, between-turn wake and nudge lines, and
background fork prompts.
"""

import json
from datetime import UTC, datetime, timedelta
from pathlib import Path

from interact_support import (
    Json,
    Prose,
    append_carried_log_record,
    append_command,
    publish,
    shipped_core_registry,
    yaml_document,
)

from leaf.agents import clerk as clerk_model
from leaf.agents import delivery as delivery_model
from leaf.agents import forks as forks_model
from leaf.agents import summary_fork as summary_fork_model
from leaf.agents import thread as thread_model
from leaf.base import schema as schema_model
from leaf.base import state as state_model
from leaf.base.harness import hook_harness
from leaf.base.harnesses import antigravity as antigravity_model
from leaf.base.harnesses import base as harness_base_model
from leaf.base.harnesses import claude_code as claude_code_model
from leaf.base.sessions import STATUS_RENEWAL, mark_module
from leaf.commands import hook_transport
from leaf.commands import hooks as hooks_model
from leaf.commands import session as session_model
from leaf.records import transaction as transaction_model
from leaf.source.registry import contract as registry_contract


class _FixedDatetime(datetime):
    @classmethod
    def now(cls, tz=None):
        fixed = datetime(2026, 11, 30, 12, 0, 0, tzinfo=UTC)
        return fixed if tz is None else fixed.astimezone(tz)


def _plan(
    page: Path,
    harness,
    *,
    activity: dict | None = None,
    owed: list[dict] | None = None,
    stalled_todos: list[dict] | None = None,
    pending: list[dict] | None = None,
    watched: bool = False,
    listening: bool = False,
    status_state: str = "waiting",
) -> hook_transport.PagePlan:
    return hook_transport.PagePlan(
        page=page,
        claim={},
        lifecycle={},
        harness=harness,
        state={
            "activity": activity or {},
            "listening": listening,
            "status": {"state": status_state},
        },
        pending=pending or [],
        batch=None,
        owed=owed or [],
        stalled_todos=stalled_todos or [],
        acknowledged=[],
        watched=watched,
        preview=False,
        unwritable=None,
        unready=None,
    )


def _normalize(text: str, page: Path) -> str:
    return (
        text.replace(str(page.resolve()), "<page>")
        .replace(str(schema_model.SKILL_FILE), "<skill>")
        .replace(str(state_model.PLUGIN_ROOT), "<plugin-root>")
    )


def _opening(text: str, limit: int = 56) -> str:
    """First words of `text` up to `limit` chars without cutting mid-word."""
    words = text.split()
    out: list[str] = []
    for word in words:
        candidate = " ".join([*out, word])
        if out and len(candidate) > limit:
            break
        out.append(word)
    return " ".join(out)


def _distinct_clauses(registry: dict) -> tuple[dict[str, dict], dict[str, int]]:
    """Index every distinct `$events.handling` and `$events.answering` clause
    by size and trigger without duplicating clause text from `kernel-registry.json`,
    plus typical per-event totals for common user inputs."""
    grouped: dict[str, dict] = {}
    for bucket in ("handling", "answering"):
        for kind, clauses in registry["$events"][bucket].items():
            for clause in clauses:
                text = clause["text"]
                entry = grouped.setdefault(
                    text,
                    {
                        "chars": len(text),
                        "applies_to": [],
                        "when": [],
                        "opening": _opening(text),
                    },
                )
                label = f"{bucket}.{kind}"
                if label not in entry["applies_to"]:
                    entry["applies_to"].append(label)
                when = Json(clause["when"]) if "when" in clause else "always"
                if when not in entry["when"]:
                    entry["when"].append(when)

    named = {
        f"c{index:02d}": item for index, item in enumerate(grouped.values(), start=1)
    }

    typical_events = {
        "comment_untitled": {
            "kind": "comment",
            "thread": {"title": None},
            "answer": {"kind": "reply"},
        },
        "reply_titled": {
            "kind": "reply",
            "thread": {"title": "Rollout"},
            "answer": {"kind": "reply"},
        },
        "reaction_on_reply": {
            "kind": "reply",
            "emoji": "👍",
            "thread": {"title": "Rollout"},
            "answer": {"kind": "reply"},
        },
        "action_page_obligation": {
            "kind": "action",
            "meaning": {"scope": "page"},
            "answer": {"kind": "markup"},
        },
        "action_in_thread": {
            "kind": "action",
            "meaning": {"scope": "thread"},
            "answer": {"kind": "reply"},
        },
        "resolve": {"kind": "resolve"},
        "edit_rewrite": {
            "kind": "edit",
            "text": "Updated wording",
            "thread": {"title": "Rollout"},
            "answer": {"kind": "reply"},
        },
    }
    typical_chars = {
        name: sum(
            len(clause["text"])
            for clause in registry_contract.event_clauses(event, registry)
        )
        for name, event in typical_events.items()
    }
    return named, typical_chars


def _measure_envelope(
    page: Path, batch_events: list[dict], delivery_id: str
) -> dict[str, int]:
    """Freeze a real delivery envelope for `batch_events` on `page` and measure
    its serialized size (exact `json_block.json_block`) broken down by section."""
    with transaction_model.PageTransaction(page) as txn:
        raw_batch = delivery_model.batch_data(page, txn, batch_events)
    env = delivery_model.freeze_delivery(
        [raw_batch],
        delivery_id=delivery_id,
        created_at=1790096400.0,
    )
    [handled] = env["batches"]
    # Normalize variable-length path, claim id, and timestamps for stable byte counts.
    handled["page"] = "<page>"
    handled["claim"] = "claim-0000"
    for thread in handled.get("threads", ()):
        for msg in thread.get("messages", ()):
            if "ts" in msg:
                msg["ts"] = "2026-11-30T12:00:00.000Z"
        for summary in thread.get("summaries", ()):
            if "id" in summary:
                summary["id"] = "sum00001"
    for event in handled.get("events", ()):
        if "ts" in event:
            event["ts"] = "2026-11-30T12:00:00.000Z"
        if isinstance(event.get("answer"), dict) and "ref" in event["answer"]:
            event["answer"]["ref"] = event["answer"]["ref"].replace(str(page), "<page>")
    inline = delivery_model.inline_context(env)

    def section_bytes(value: object) -> int:
        return len(json.dumps(value, ensure_ascii=False, indent=1).encode())

    return {
        "total_bytes": len(inline.encode()),
        "handling_bytes": section_bytes(handled.get("handling", {})),
        "threads_bytes": section_bytes(handled.get("threads", [])),
        "events_bytes": section_bytes(handled.get("events", [])),
    }


def _typical_envelope_budgets(page: Path) -> dict[str, dict[str, int]]:
    """Measure real built delivery envelopes for three common turns, including
    a thread with superseded progress lines and a summary so digest pruning
    shows directly in the budget ledger."""
    publish(page)
    comment = append_carried_log_record(
        page,
        {
            "id": "c0000001",
            "kind": "comment",
            "author": "user",
            "anchor": {"section": "plan"},
            "text": "Should we gate the rollout behind a flag first?",
        },
    )
    comment_budget = _measure_envelope(page, [comment], "1111111100000001")

    # Build a multi-turn thread with dead ephemeral progress and a summary.
    append_carried_log_record(
        page,
        {
            "id": "r0000001",
            "kind": "reply",
            "author": "agent",
            "parent": comment["id"],
            "ephemeral": True,
            "text": "Checking the flag rollout config.",
        },
    )
    answer1 = append_carried_log_record(
        page,
        {
            "id": "r0000002",
            "kind": "reply",
            "author": "agent",
            "parent": comment["id"],
            "text": "Yes, gating behind a flag keeps rollback instant.",
        },
    )
    append_carried_log_record(
        page,
        {
            "id": "r0000003",
            "kind": "reply",
            "author": "user",
            "parent": comment["id"],
            "text": "What about the migration timing?",
        },
    )
    append_carried_log_record(
        page,
        {
            "id": "r0000004",
            "kind": "reply",
            "author": "agent",
            "parent": comment["id"],
            "ephemeral": True,
            "text": "Drafting the migration timeline.",
        },
    )
    append_carried_log_record(
        page,
        {
            "id": "r0000005",
            "kind": "reply",
            "author": "agent",
            "parent": comment["id"],
            "text": "The migration can run after one clean day on the flag.",
        },
    )
    thread_model.cmd_summarize(
        page,
        comment["id"],
        answer1["id"],
        "Agreed to gate rollout behind a flag for instant rollback.",
    )
    followup = append_carried_log_record(
        page,
        {
            "id": "r0000006",
            "kind": "reply",
            "author": "user",
            "parent": comment["id"],
            "text": "Sounds good — add that date to the plan.",
        },
    )
    reply_budget = _measure_envelope(page, [followup], "1111111100000002")

    append_carried_log_record(
        page,
        {
            "id": "r0000007",
            "kind": "reply",
            "author": "agent",
            "parent": comment["id"],
            "responds": followup["id"],
            "text": "Added the migration date to the plan.",
        },
    )
    resolved = append_carried_log_record(
        page,
        {
            "id": "res00001",
            "kind": "resolve",
            "author": "user",
            "parent": comment["id"],
        },
    )
    resolve_budget = _measure_envelope(page, [resolved], "1111111100000004")

    action = append_command(
        page,
        {
            "id": "a0000001",
            "kind": "action",
            "author": "user",
            "revision": 1,
            "widget": "plan-choice",
            "action": "choose",
            "detail": {"value": ["flag-first"]},
            "answered": True,
        },
    )
    action_budget = _measure_envelope(page, [action], "1111111100000003")
    return {
        "comment_single": comment_budget,
        "reply_with_dead_progress_and_summary": reply_budget,
        "resolve_only": resolve_budget,
        "action_page_obligation": action_budget,
    }


def test_agent_context_catalogue(claimed, monkeypatch, snapshot):
    """Unified catalogue of code-injected agent context, registry clause sizes,
    and real delivery envelope budgets in one reviewable diff."""
    monkeypatch.setattr(hook_transport, "datetime", _FixedDatetime)
    page = claimed.resolve()
    registry = shipped_core_registry()

    # 1. Distinct delivery clauses (indexed without copying text) + real envelopes.
    clauses, typical_clause_chars = _distinct_clauses(registry)
    assert all(item["chars"] > 0 for item in clauses.values())
    typical_envelopes = _typical_envelope_budgets(page)

    # 2. Delivery framing, pointers, and acknowledgement instructions.
    claude = hook_harness("claude-code", "s1")
    codex = hook_harness("codex", "s1")
    antigravity = hook_harness("antigravity", "s1")
    embedded = harness_base_model.EmbeddedHarness("s1", "Codex", pid=1)
    delivery_framing = {
        "inline_opening": delivery_model.INLINE_OPENING,
        "pointer_opening_one": hook_transport.pointer_opening(
            {"id": "<delivery>", "batches": [{"page": str(page), "events": [{}]}]}
        ),
        "pointer_opening_many": hook_transport.pointer_opening(
            {"id": "<delivery>", "batches": [{"page": str(page), "events": [{}, {}]}]}
        ),
        "pointer_xml": delivery_model.delivery_pointer_prompt("1111111122222222"),
        "pointer_acknowledgement": delivery_model.pointer_acknowledgement(
            "1111111122222222"
        ),
        "wait_ack_claude": session_model.wait_acknowledgement(claude, page)(
            "1111111122222222"
        ),
        "wait_ack_codex": session_model.wait_acknowledgement(codex, page)(
            "1111111122222222"
        ),
        "wait_ack_bare": session_model.wait_acknowledgement(None, page)(
            "1111111122222222"
        ),
    }

    # 3. Non-delivery lifecycle hook notices.
    stale_item = {
        "kind": "stale",
        "summary": "The page says the rollout ships dark, but your turn shipped it behind a flag.",
        "quote": "Shipped the rollout behind the new flag.",
    }
    long_ago = (
        _FixedDatetime.now(UTC) - STATUS_RENEWAL - timedelta(minutes=2)
    ).isoformat()
    plan_with_line = _plan(
        page,
        claude,
        activity={
            "state": "running",
            "reason": None,
            "ts": long_ago,
            "detail": "Running integration tests",
            "detail_source": {"item": "u1"},
            "obligations": [],
        },
    )
    plan_without_line = _plan(
        page,
        claude,
        activity={
            "state": "running",
            "reason": None,
            "ts": long_ago,
            "detail": None,
            "detail_source": None,
            "obligations": [{"id": "update:u1"}],
        },
    )
    mark_module("s1", 1)
    unloaded = claude.unloaded_module()
    assert unloaded is not None

    lifecycle_notices = {
        "session_start_compact": hooks_model.reload_skill("s1") or "",
        "clerk_found_fixed": clerk_model._found(
            str(page),
            stale_item,
            "s1",
            current=True,
            fixed={"old": "dark.", "new": "behind a flag."},
        ),
        "clerk_found_unfixed_current": clerk_model._found(
            str(page), stale_item, "s1", current=True, fixed=None
        ),
        "clerk_found_unfixed_earlier": clerk_model._found(
            str(page), stale_item, "s1", current=False, fixed=None
        ),
        "clerk_told_new_thread": clerk_model._told(
            str(page),
            "Rollout window",
            "Should we roll out Tuesday or Wednesday?",
            "Ship dark.",
            {
                "kind": "comment",
                "id": "m1",
                "anchor": {"quote": "Ship dark."},
                "obligation": True,
            },
            again="",
            found=[],
        ),
        "clerk_told_again_widget": clerk_model._told(
            str(page),
            "Rollout window",
            "Pick a window below.",
            "",
            {"kind": "reply", "id": "m2"},
            again="message:m1",
            found=[],
        ),
        "clerk_unasked": clerk_model._unasked(
            str(page),
            "Rollout window",
            "<script>bad()</script>",
            ValueError("script tags are not allowed"),
        ),
        "clerk_owed": clerk_model._owed(
            str(page),
            "Rollout window",
            "message:m1",
            ValueError("thread t1 has an unanswered user message"),
        ),
        "summary_fork_told": summary_fork_model._told(
            page,
            {
                "thread": "t1",
                "id": "sum1",
                "from": "m1",
                "through": "m4",
                "text": "Agreed to ship behind a flag and defer the schema cleanup.",
            },
        ),
        "summary_fork_handed": summary_fork_model._handed(
            page,
            {"thread": "t1", "from": "m1", "through": "m4"},
            "fork timed out",
        ),
        "status_reminder_with_line": hook_transport.status_reminders([plan_with_line])[
            0
        ],
        "status_reminder_without_line": hook_transport.status_reminders(
            [plan_without_line]
        )[0],
        "restart_lapsed": hook_transport.restart(
            [{"started_by": [{"item": "u1"}, {"item": "u2"}]}]
        ),
        "unloaded_module": unloaded["systemMessage"],
    }

    # 4. Stop / prompt remedies across harnesses.
    owed_plan = _plan(
        page,
        claude,
        owed=[
            {
                "input": "c1",
                "answer": {
                    "kind": "reply",
                    "parent": "c1",
                    "responds": "c1",
                    "ref": "<delivery>:0:c1",
                },
                "started_by": [],
            }
        ],
        watched=True,
    )
    stalled_plan = _plan(
        page,
        claude,
        stalled_todos=[{"id": "t1", "prompt": {"text": "Rebuild the banner"}}],
        watched=True,
    )
    remedies = {
        "attention_opening": hook_transport.ATTENTION_OPENING,
        "answer_instruction": schema_model.ANSWER_INSTRUCTION,
        "owed_update": hook_transport.remedies([owed_plan])[0][0],
        "stalled_todo": hook_transport.remedies([stalled_plan])[0][0],
        "unpicked_claude": hook_transport.remedies(
            [_plan(page, claude, pending=[{"id": "c1"}])]
        )[0][0],
        "unpicked_codex_listening": hook_transport.remedies(
            [_plan(page, codex, pending=[{"id": "c1"}], listening=True)]
        )[0][0],
        "unpicked_codex_unwatched": hook_transport.remedies(
            [_plan(page, codex, pending=[{"id": "c1"}], listening=False)]
        )[0][0],
        "nothing_listening_codex_listening": hook_transport.remedies(
            [_plan(page, codex, listening=True)]
        )[0][0],
        "nothing_listening_codex_unwatched": hook_transport.remedies(
            [_plan(page, codex, listening=False)]
        )[0][0],
        "unpicked_antigravity": hook_transport.remedies(
            [_plan(page, antigravity, pending=[{"id": "c1"}])]
        )[0][0],
        "unpicked_embedded": hook_transport.remedies(
            [_plan(page, embedded, pending=[{"id": "c1"}])]
        )[0][0],
    }

    # 5. Between-turn wakes and unwatched nudges.
    captured_nudges: dict[str, str] = {}
    monkeypatch.setattr(
        claude_code_model,
        "message_claude_code_session",
        lambda _sid, text: (
            captured_nudges.__setitem__("nudge_claude_input", text) or True
        ),
    )
    claude.nudge(page, lambda: "The user wrote “Add the camera first.”")

    for kind in ("input", "owed", "stalled"):
        monkeypatch.setattr(
            antigravity_model,
            "antigravity_send_message",
            lambda _sid, text, *, title="", on_failure=None, k=kind: (
                captured_nudges.__setitem__(
                    f"nudge_antigravity_{k}", f"[{title}] {text}"
                )
                or True
            ),
        )
        antigravity.nudge(
            page,
            lambda: "The user wrote “Add the camera first.”",
            kind=kind,
        )

    wakes_and_nudges = {
        "wake_input_with_quote": session_model.wake_line(
            page, "input", "The user wrote “Add the camera first.”"
        ),
        "wake_input_bare": session_model.wake_line(page, "input", ""),
        "wake_owed": session_model.wake_line(page, "owed", ""),
        "wake_stalled_todo": session_model.wake_line(
            page, "owed", "", stalled_todo_only=True
        ),
        "wake_told": session_model.wake_line(page, "told", ""),
        **captured_nudges,
    }

    # 6. Background fork prompts (static overhead + prompt templates).
    guidance_blocks = clerk_model.guidance()
    sample_page_block = clerk_model._block(
        {
            "title": "Rollout plan",
            "path": "<page>",
            "on_me": ["decision: Ship Tuesday or Wednesday?"],
            "held": [],
            "asked": [],
            "started": [
                {
                    "item": "u1",
                    "about": 'the user\'s message in thread "Rollout"',
                    "line": "checking the tests",
                }
            ],
            "text": "Rollout plan\nThe backfill moves to Tuesdays.",
        }
    )
    fork_prompts = {
        "line_fork_idle": forks_model.line_prompt("<thread-json>", []),
        "line_fork_running": forks_model.line_prompt(
            "<thread-json>", [{"tool": "Bash", "input": {"command": "pytest"}}]
        ),
        "summary_fork": summary_fork_model.prompt(
            "<thread-json>", {"from": "m1", "through": "m4"}
        ),
        "clerk_static_overhead_chars": {
            "turn_end_check_md": len(clerk_model.REFERENCE.read_text().strip()),
            "guidance_paragraphs": {
                f"{name}: {opening}": len(block)
                for (name, opening), block in zip(
                    clerk_model.GUIDANCE, guidance_blocks, strict=True
                )
            },
            "answer_form": len(clerk_model.answer_form()),
            "writer_system": len(
                clerk_model.writer(
                    dict.fromkeys(("page", "title", "text", "passage"), ""), None
                )["request"]["system"]
            ),
            "total_static_chars": (
                len(clerk_model.REFERENCE.read_text().strip())
                + sum(len(b) for b in guidance_blocks)
                + len(clerk_model.answer_form())
            ),
        },
        "clerk_found_kinds": dict(clerk_model.FOUND),
        "clerk_answer_form": clerk_model.answer_form(),
        "clerk_page_block_sample": sample_page_block,
    }

    # Normalize paths across string dictionaries.
    def norm_map(items: dict[str, str]) -> dict[str, Prose]:
        return {k: Prose(_normalize(v, page)) for k, v in items.items()}

    norm_framing = norm_map(delivery_framing)
    norm_notices = norm_map(lifecycle_notices)
    norm_remedies = norm_map(remedies)
    norm_wakes = norm_map(wakes_and_nudges)

    # Top-level budget summary for at-a-glance PR review.
    budget_summary = {
        "typical_delivery_envelope_bytes": typical_envelopes,
        "delivery_clauses_distinct_count": len(clauses),
        "delivery_clauses_distinct_total_chars": sum(
            item["chars"] for item in clauses.values()
        ),
        "typical_event_clause_chars": typical_clause_chars,
        "delivery_framing_chars": {k: len(str(v)) for k, v in norm_framing.items()},
        "lifecycle_notices_chars": {k: len(str(v)) for k, v in norm_notices.items()},
        "remedies_chars": {k: len(str(v)) for k, v in norm_remedies.items()},
        "wakes_and_nudges_chars": {k: len(str(v)) for k, v in norm_wakes.items()},
        "fork_prompts_static_chars": {
            "line_fork_idle": len(fork_prompts["line_fork_idle"]),
            "line_fork_running": len(fork_prompts["line_fork_running"]),
            "summary_fork": len(fork_prompts["summary_fork"]),
            "clerk_static_without_page_text": fork_prompts[
                "clerk_static_overhead_chars"
            ]["total_static_chars"],
        },
    }

    snapshot.check(
        yaml_document(
            "Catalogue of agent-facing context Leaf generates or indexes, with budgets.",
            {
                "budget_summary": budget_summary,
                "delivery_clauses_index": clauses,
                "delivery_framing": norm_framing,
                "lifecycle_notices": norm_notices,
                "remedies": norm_remedies,
                "wakes_and_nudges": norm_wakes,
                "fork_prompts": {
                    **fork_prompts,
                    "line_fork_idle": Prose(fork_prompts["line_fork_idle"]),
                    "line_fork_running": Prose(fork_prompts["line_fork_running"]),
                    "summary_fork": Prose(fork_prompts["summary_fork"]),
                    "clerk_answer_form": Prose(fork_prompts["clerk_answer_form"]),
                    "clerk_page_block_sample": Prose(
                        fork_prompts["clerk_page_block_sample"]
                    ),
                },
            },
        )
    )
