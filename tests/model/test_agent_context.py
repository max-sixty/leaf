"""Unified regression catalogue of agent-facing context Leaf injects via code.

Reviews and diffs of agent-facing wording and context budgets read this one
snapshot: a top-level budget ledger covering real built delivery envelopes
(including `threads`, `events`, and `handling` byte splits), `$events.handling`
and `$events.answering` clause sizes (indexed without duplicating clause text
from `kernel-registry.json`), delivery framing and pointers, lifecycle hook
notices, Stop/prompt remedies, the lines that wake a session, and
background fork prompts.
"""

import importlib
import json
import re
from datetime import UTC, datetime, timedelta
from pathlib import Path

import click
from interact_support import (
    Json,
    Prose,
    append_carried_log_record,
    append_command,
    shipped_core_registry,
    stamp_version,
    yaml_document,
)

from leaf.agents import delivery as delivery_model
from leaf.agents import forks as forks_model
from leaf.agents import instructions as instructions_model
from leaf.agents import page_repair as page_repair_model
from leaf.agents import summary_fork as summary_fork_model
from leaf.agents import thread as thread_model
from leaf.agents import turn_end_check as turn_end_check_model
from leaf.agents import wake as wake_model
from leaf.base import machine as machine_model
from leaf.base import schema as schema_model
from leaf.base import state as state_model
from leaf.base.harness import HARNESSES, HOOK_HARNESSES, hook_harness
from leaf.base.harnesses import base as harness_base_model
from leaf.base.sessions import STATUS_RENEWAL
from leaf.commands import cli as cli_model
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
    due_own_tasks: list[dict] | None = None,
    running: list[dict] | None = None,
    unchecked: list[dict] | None = None,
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
            "turn": "turn-1",
        },
        pending=pending or [],
        batch=None,
        owed=owed or [],
        due_own_tasks=due_own_tasks or [],
        running=running or [],
        unchecked=unchecked or [],
        watched=watched,
        preview=False,
        unwritable=None,
        unready=None,
    )


def _normalize(text: str, page: Path) -> str:
    return (
        text.replace(str(page.resolve()), "<page>")
        .replace(str(schema_model.SKILL_FILE), "<skill>")
        .replace(str(machine_model.settings_path()), "<config>")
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
        "action_page_question": {
            "kind": "action",
            "meaning": {"scope": "page"},
            "answer": {"kind": "status"},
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
    """Build a real delivery envelope for `batch_events` on `page` and measure
    its serialized size (exact `json_block.json_block`) broken down by section."""
    with transaction_model.PageTransaction(page) as txn:
        raw_batch = delivery_model.batch_data(page, txn, batch_events)
    captured = delivery_model.handled(
        raw_batch, delivery_model._registry(page), delivery_id, 0
    )
    env = delivery_model.DELIVERY.stored(
        delivery_model.envelope(delivery_id, 1790096400.0, [captured])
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
    inline = delivery_model.inline_context(delivery_model.confirmed_envelope(env))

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
    a thread with superseded progress messages and a summary so digest pruning
    shows directly in the budget ledger."""
    stamp_version(page)
    # Admitted, so the comment records the element its anchor names (`about`).
    comment = append_command(
        page,
        {
            "id": "c0000001",
            "kind": "comment",
            "author": "user",
            "revision": 1,
            "anchor": {"element": "plan"},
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
            "thread": comment["id"],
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
            "verb": "choose",
            "detail": {"value": ["flag-first"]},
            "answered": True,
        },
    )
    action_budget = _measure_envelope(page, [action], "1111111100000003")
    return {
        "comment_single": comment_budget,
        "reply_with_dead_progress_and_summary": reply_budget,
        "resolve_only": resolve_budget,
        "action_page_question": action_budget,
    }


_CATALOGUE_SECTIONS = (
    "budget_summary",
    "delivery_clauses_index",
    "delivery_framing",
    "lifecycle_notices",
    "remedies",
    "wakes",
    "fork_prompts",
)
# Hook events registered in harness configs / Pi extension that manage turn or
# session lifetime without injecting agent-facing context.
_NON_CONTEXT_HOOK_EVENTS = frozenset({"PreToolUse", "SessionEnd", "Interrupt"})
_NON_CONTEXT_PI_EVENTS = frozenset(
    {"session_start", "session_shutdown", "tool_result", "agent_start", "agent_settled"}
)
# `_hook_bounds_take_the_suites_deadline` (interact_support.py) raises
# `CONFIRM_WITHIN` to `STATED_TIMEOUT` during each test; capture its shipped
# value at import time so the map check reads what production runs.
_SHIPPED_CONFIRM_WITHIN = hook_transport.CONFIRM_WITHIN
_REPO_ROOT = Path(__file__).resolve().parents[2]
_AGENT_CONTEXT_MAP = _REPO_ROOT / "src" / "leaf" / "agent-context.md"


def _section_text(markdown: str, heading: str) -> str:
    """Return the body of `## <heading>` up to the next `## ` heading."""
    match = re.search(
        rf"^## {re.escape(heading)}\n(.*?)(?=^## |\Z)",
        markdown,
        flags=re.MULTILINE | re.DOTALL,
    )
    assert match is not None, f"missing section ## {heading} in {_AGENT_CONTEXT_MAP}"
    return match.group(1)


def _markdown_table_rows(section: str) -> list[list[str]]:
    """Parse data rows (excluding header and divider) from the first Markdown
    table in `section`."""
    lines = [
        line.strip() for line in section.splitlines() if line.strip().startswith("|")
    ]
    assert len(lines) >= 3, f"expected Markdown table in section:\n{section}"
    rows: list[list[str]] = []
    for line in lines[2:]:
        cells = [cell.strip().strip("`") for cell in line.strip("|").split("|")]
        rows.append(cells)
    return rows


def _format_bound(value: object) -> str:
    if isinstance(value, timedelta):
        total = value.total_seconds()
        if total >= 60 and total % 60 == 0:
            return f"{int(total // 60)}m"
        assert total == int(total), f"expected whole-second timedelta, got {value!r}"
        return f"{int(total)}s"
    if isinstance(value, float):
        assert value == int(value), f"expected whole-second float, got {value!r}"
        return f"{int(value)}s"
    if isinstance(value, int) and not isinstance(value, bool):
        return str(value)
    raise AssertionError(f"unsupported bound constant type: {value!r}")


def _resolve_cli_command(invocation: str) -> None:
    """Verify that a backticked `leaf <group> <subcommand> ...` string names an
    actual Click command path under `cli_model.cli`."""
    tokens = [
        token
        for token in invocation.split()[1:]
        if not token.startswith("<") and not token.startswith("-")
    ]
    assert tokens, f"empty leaf CLI invocation: {invocation!r}"
    ctx = click.Context(cli_model.cli)
    cmd: click.Command | None = cli_model.cli
    for token in tokens:
        assert isinstance(cmd, click.Group), (
            f"{invocation!r}: {token!r} follows non-group command"
        )
        cmd = cmd.get_command(ctx, token)
        assert cmd is not None, f"{invocation!r}: unknown subcommand {token!r}"


def test_agent_context_map_matches_code():
    """`src/leaf/agent-context.md` stays in step with harness hook limits,
    named bound constants, registered context-carrying hooks (including Pi),
    catalogue sections, CLI pull commands, and referenced repository paths."""
    text = _AGENT_CONTEXT_MAP.read_text(encoding="utf-8")

    # 1. Harness hook limits table matches HOOK_HARNESSES live attributes,
    #    each registration file registers that harness, and non-hook HARNESSES
    #    (`EmbeddedHarness`) are accounted for.
    harness_section = _section_text(text, "Harness hook limits")
    harness_rows = _markdown_table_rows(harness_section)
    documented_harnesses: dict[str, tuple[str, str, str]] = {}
    for name, limit, ack, reg_path in harness_rows:
        assert name not in documented_harnesses, f"duplicate harness row {name!r}"
        documented_harnesses[name] = (limit, ack, reg_path)
    assert set(documented_harnesses) == set(HOOK_HARNESSES)
    for name, cls in HOOK_HARNESSES.items():
        limit, ack, reg_path = documented_harnesses[name]
        expected_limit = (
            "none" if cls.hook_context_bytes is None else str(cls.hook_context_bytes)
        )
        assert limit == expected_limit, (
            f"{name}: hook_context_bytes is {expected_limit}, map says {limit}"
        )
        assert ack == cls.delivery_ack, (
            f"{name}: delivery_ack is {cls.delivery_ack}, map says {ack}"
        )
        reg_file = _REPO_ROOT / reg_path
        assert reg_file.exists(), f"missing hook file {reg_path}"
        reg_text = reg_file.read_text(encoding="utf-8")
        assert (
            f"--harness {name}" in reg_text or f'"--harness", "{name}"' in reg_text
        ), f"{reg_path} does not register harness {name!r}"
    extra_harnesses = set(HARNESSES) - set(HOOK_HARNESSES)
    assert extra_harnesses == {"embedded"}
    assert "`EmbeddedHarness`" in harness_section

    # 2. Every constant listed in Bounds resolves to its live value.
    bound_rows = _markdown_table_rows(_section_text(text, "Bounds"))
    documented_bounds: dict[str, str] = {}
    for symbol, documented_value, _desc in bound_rows:
        assert symbol not in documented_bounds, f"duplicate bound row {symbol!r}"
        documented_bounds[symbol] = documented_value
    assert documented_bounds, "Bounds table must list named constants"
    for symbol, documented_value in documented_bounds.items():
        module_name, attr_name = symbol.rsplit(".", 1)
        module = importlib.import_module(module_name)
        live_value = (
            _SHIPPED_CONFIRM_WITHIN
            if symbol == "leaf.commands.hook_transport.CONFIRM_WITHIN"
            else getattr(module, attr_name)
        )
        assert documented_value == _format_bound(live_value), (
            f"{symbol}: live value is {_format_bound(live_value)}, map says {documented_value}"
        )

    # 3. `Hook events` lines in Delivery paths match every context-carrying hook
    #    event registered across JSON hook configs, Claude Code's module and
    #    `hooks/pi.ts` (two-way).
    delivery_paths = _section_text(text, "Delivery paths")
    registered_events: set[str] = set()
    for rel_path, key in (
        ("hooks/hooks.json", "hooks"),
        ("hooks/codex.json", "hooks"),
        ("hooks.json", "leaf"),
    ):
        payload = json.loads((_REPO_ROOT / rel_path).read_text(encoding="utf-8"))
        registered_events.update(payload[key].keys())
    module_text = (_REPO_ROOT / "hooks" / "claude-code.ts").read_text(encoding="utf-8")
    registered_events.update(re.findall(r'on\("classic\.([^"]+)"', module_text))
    pi_text = (_REPO_ROOT / "hooks" / "pi.ts").read_text(encoding="utf-8")
    pi_events = set(re.findall(r'pi\.on\("([^"]+)"', pi_text))
    assert pi_events, "expected pi.on(...) registrations in hooks/pi.ts"
    expected_hook_events = (registered_events - _NON_CONTEXT_HOOK_EVENTS) | (
        pi_events - _NON_CONTEXT_PI_EVENTS
    )
    hook_event_blocks = re.findall(
        r"^- \*\*Hook events\*\*:\s*(.*?)(?=^- \*\*|\Z)",
        delivery_paths,
        flags=re.MULTILINE | re.DOTALL,
    )
    documented_hook_events = {
        token
        for block in hook_event_blocks
        for token in re.findall(r"`([^`]+)`", block)
    }
    assert documented_hook_events == expected_hook_events, (
        f"documented hook events {sorted(documented_hook_events)} != "
        f"registered context hooks {sorted(expected_hook_events)}"
    )

    # 4. Budget and wording review bullets match `_CATALOGUE_SECTIONS` (two-way).
    review_section = _section_text(text, "Budget and wording review")
    documented_sections = re.findall(
        r"^- `([^`]+)`:", review_section, flags=re.MULTILINE
    )
    assert documented_sections == list(_CATALOGUE_SECTIONS)

    # 5. Every backticked repository path exists and every `leaf <cmd>` resolves.
    path_prefixes = ("src/", "browser/", "hooks/", "skills/", "tests/", "worker/")
    cited_code = re.findall(r"`([^`]+)`", text)
    repo_paths = {
        item
        for item in cited_code
        if " " not in item and (item == "hooks.json" or item.startswith(path_prefixes))
    }
    assert repo_paths, "expected cited repo paths in agent-context.md"
    for rel_path in sorted(repo_paths):
        assert (_REPO_ROOT / rel_path).exists(), (
            f"cited path {rel_path!r} in {_AGENT_CONTEXT_MAP} does not exist"
        )
    cli_invocations = {item for item in cited_code if item.startswith("leaf ")}
    assert cli_invocations, "expected cited `leaf ...` CLI commands in agent-context.md"
    for invocation in sorted(cli_invocations):
        _resolve_cli_command(invocation)


def test_agent_context_catalogue(claimed, monkeypatch, snapshot):
    """Unified catalogue of code-injected agent context, registry clause sizes,
    and real delivery envelope budgets in one reviewable diff."""
    monkeypatch.setattr(hook_transport, "datetime", _FixedDatetime)
    monkeypatch.setattr(wake_model, "datetime", _FixedDatetime)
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
        "pointer_context_one": delivery_model.pointer_context(
            {"id": "1111111122222222", "batches": [{"page": str(page), "events": [{}]}]}
        ),
        "pointer_context_many": delivery_model.pointer_context(
            {
                "id": "1111111122222222",
                "batches": [{"page": str(page), "events": [{}, {}]}],
            }
        ),
        "pointer_xml": delivery_model.delivery_pointer_xml("1111111122222222"),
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
            "answers": [],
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
            "answers": [{"id": "u1"}],
        },
    )

    config_path = machine_model.settings_path()
    config_path.parent.mkdir(parents=True, exist_ok=True)
    config_path.write_text("instructions = 'Load the leaf-preferences skill.'\n")
    try:
        compact_with_instructions = hooks_model.reload_skill("s1") or ""
    finally:
        config_path.unlink()

    lifecycle_notices = {
        "session_start_compact": hooks_model.reload_skill("s1") or "",
        "session_start_compact_with_instructions": compact_with_instructions,
        "turn_end_check_found_fixed": turn_end_check_model._found(
            str(page),
            stale_item,
            "s1",
            True,
            [{"old": "dark.", "new": "behind a flag."}],
        ),
        "turn_end_check_found_unfixed_current": turn_end_check_model._found(
            str(page), stale_item, "s1", current=True
        ),
        "turn_end_check_found_unfixed_earlier": turn_end_check_model._found(
            str(page), stale_item, "s1", current=False
        ),
        "turn_end_check_found_overtaken": turn_end_check_model._found(
            str(page),
            {
                "kind": "overtaken",
                "summary": "Your reply in 'Rollout window' gives 12 hosts; the run "
                "you quoted counted 11.",
                "quote": "The rollout reaches 12 hosts.",
            },
            "s1",
            current=True,
        ),
        "turn_end_check_told_new_thread": turn_end_check_model._told(
            str(page),
            "Rollout window",
            "Should we roll out Tuesday or Wednesday?",
            "Ship dark.",
            {
                "kind": "comment",
                "id": "m1",
                "anchor": {"quote": "Ship dark."},
                "question": True,
            },
            again="",
            found=[],
        ),
        "turn_end_check_told_again_widget": turn_end_check_model._told(
            str(page),
            "Rollout window",
            "Pick a window below.",
            "",
            {"kind": "reply", "id": "m2"},
            again="message:m1",
            found=[],
        ),
        "turn_end_check_unasked": turn_end_check_model._unasked(
            str(page),
            "Rollout window",
            "<script>bad()</script>",
            ValueError("script tags are not allowed"),
        ),
        "turn_end_check_owed": turn_end_check_model._owed(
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
    due_plan = _plan(
        page,
        claude,
        due_own_tasks=[{"id": "t1", "prompt": {"text": "Rebuild the banner"}}],
        watched=True,
    )
    forty_minutes_ago = (_FixedDatetime.now(UTC) - timedelta(minutes=40)).isoformat()
    running = [
        {
            "id": "u1",
            "ids": {"u1"},
            "text": "A worker is checking the diff",
            "ts": forty_minutes_ago,
            "answer": {
                "kind": "reply",
                "parent": "u1",
                "responds": "u1",
                "ref": "<delivery>:0:u1",
            },
        }
    ]
    remedies = {
        "attention_opening": hook_transport.ATTENTION_OPENING,
        "answer_instruction": schema_model.ANSWER_INSTRUCTION,
        "owed_update": hook_transport.remedies([owed_plan])[0][0],
        "due_promise": hook_transport.remedies([due_plan])[0][0],
        "running_list": hook_transport.remedies(
            [_plan(page, claude, running=running, watched=True)]
        )[0][0],
        "running_check": hook_transport.remedies(
            [_plan(page, claude, unchecked=running, watched=True)]
        )[0][0],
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

    # 5. What wakes a session between turns, by a watch or a nudge.
    asked = append_carried_log_record(
        page, {"kind": "comment", "author": "user", "text": "Add the camera first."}
    )
    owed_update = {
        "input": asked["id"],
        "answer": {"kind": "reply", "ref": "<delivery>:0:c1"},
    }
    active_todo = {"id": "t1", "prompt": {"text": "Rebuild the banner"}}
    with transaction_model.PageTransaction(page) as txn:
        wakes = {
            "wake_input": wake_model.input_line(txn, [asked]),
            "wake_owed_update": wake_model.left_line(
                txn, wake_model.Left([owed_update], [], [])
            ),
            "wake_due_task": wake_model.left_line(
                txn, wake_model.Left([], [active_todo], [])
            ),
            "wake_running_check": wake_model.left_line(
                txn, wake_model.Left([], [], running)
            ),
        }

    # 6. Background fork prompts (static overhead + prompt templates).
    guidance_blocks = instructions_model.guidance(turn_end_check_model.GUIDANCE)
    sample_page_block = turn_end_check_model._block(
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
        "page_repair_prompt": page_repair_model.prompt(
            Path("<page>"),
            [
                {
                    "kind": "stale",
                    "page": "<page>",
                    "summary": "The page says the backfill runs nightly; it moved "
                    "to Tuesdays.",
                    "quote": "The backfill moves to Tuesdays.",
                    "edit": None,
                }
            ],
        ),
        "turn_end_check_static_overhead_chars": {
            "turn_end_check_md": len(
                turn_end_check_model.REFERENCE.read_text().strip()
            ),
            "guidance_paragraphs": {
                f"{name}: {opening}": len(block)
                for (name, opening), block in zip(
                    turn_end_check_model.GUIDANCE, guidance_blocks, strict=True
                )
            },
            "answer_form": len(turn_end_check_model.answer_form()),
            "writer_system": len(
                turn_end_check_model.writer({"asks": [], "findings": []}, None, {})[
                    "request"
                ]["system"]
            ),
            "total_static_chars": (
                len(turn_end_check_model.REFERENCE.read_text().strip())
                + sum(len(b) for b in guidance_blocks)
                + len(turn_end_check_model.answer_form())
            ),
        },
        "turn_end_check_found_kinds": dict(turn_end_check_model.FOUND),
        "turn_end_check_answer_form": turn_end_check_model.answer_form(),
        "turn_end_check_page_block_sample": sample_page_block,
    }

    # Normalize paths across string dictionaries.
    def norm_map(items: dict[str, str]) -> dict[str, Prose]:
        return {k: Prose(_normalize(v, page)) for k, v in items.items()}

    norm_framing = norm_map(delivery_framing)
    norm_notices = norm_map(lifecycle_notices)
    norm_remedies = norm_map(remedies)
    norm_wakes = norm_map(wakes)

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
        "wakes_chars": {k: len(str(v)) for k, v in norm_wakes.items()},
        "fork_prompts_static_chars": {
            "line_fork_idle": len(fork_prompts["line_fork_idle"]),
            "line_fork_running": len(fork_prompts["line_fork_running"]),
            "summary_fork": len(fork_prompts["summary_fork"]),
            "turn_end_check_static_without_page_text": fork_prompts[
                "turn_end_check_static_overhead_chars"
            ]["total_static_chars"],
        },
    }

    catalogue = {
        "budget_summary": budget_summary,
        "delivery_clauses_index": clauses,
        "delivery_framing": norm_framing,
        "lifecycle_notices": norm_notices,
        "remedies": norm_remedies,
        "wakes": norm_wakes,
        "fork_prompts": {
            **fork_prompts,
            "line_fork_idle": Prose(fork_prompts["line_fork_idle"]),
            "line_fork_running": Prose(fork_prompts["line_fork_running"]),
            "summary_fork": Prose(fork_prompts["summary_fork"]),
            "turn_end_check_answer_form": Prose(
                fork_prompts["turn_end_check_answer_form"]
            ),
            "turn_end_check_page_block_sample": Prose(
                fork_prompts["turn_end_check_page_block_sample"]
            ),
        },
    }
    assert tuple(catalogue) == _CATALOGUE_SECTIONS

    snapshot.check(
        yaml_document(
            "Catalogue of agent-facing context Leaf generates or indexes, with budgets.",
            catalogue,
        )
    )
