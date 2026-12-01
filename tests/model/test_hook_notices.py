"""Regression snapshot of Leaf's non-delivery agent-facing hook notices.

Deliveries and Stop reminders have snapshots in `test_layer_contract.py`,
`test_hooks.py`, and `test_stop_guard.py`. This file snapshots the remaining
lifecycle notices Leaf injects into an agent's context — compaction reload,
turn-end clerk findings and asks, summary-fork notices, status reminders, and
lapsed-start hints — so wording and verbosity changes review in one diff.
"""

from datetime import UTC, datetime, timedelta
from pathlib import Path

from interact_support import yaml_document

from leaf.agents import clerk as clerk_model
from leaf.agents import summary_fork as summary_fork_model
from leaf.base.harness import hook_harness
from leaf.base.schema import SKILL_FILE
from leaf.base.sessions import STATUS_RENEWAL
from leaf.commands import hook_transport
from leaf.commands import hooks as hooks_model


class _FixedDatetime(datetime):
    @classmethod
    def now(cls, tz=None):
        fixed = datetime(2026, 11, 30, 12, 0, 0, tzinfo=UTC)
        return fixed if tz is None else fixed.astimezone(tz)


def _plan(page: Path, activity: dict) -> hook_transport.PagePlan:
    return hook_transport.PagePlan(
        page=page,
        claim={},
        lifecycle={},
        harness=hook_harness("claude-code", "s1"),
        state={"activity": activity},
        pending=[],
        batch=None,
        owed=[],
        stalled_todos=[],
        acknowledged=[],
        watched=False,
        preview=False,
        unwritable=None,
        unready=None,
    )


def _normalize(text: str, page: Path) -> str:
    return text.replace(str(page.resolve()), "<page>").replace(
        str(SKILL_FILE), "<skill>"
    )


def test_agent_sees_lifecycle_hook_notices(claimed, monkeypatch, snapshot):
    """Every non-delivery hook notice an agent can receive in context, verbatim."""
    monkeypatch.setattr(hook_transport, "datetime", _FixedDatetime)
    page = claimed.resolve()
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
        {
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
        {
            "state": "running",
            "reason": None,
            "ts": long_ago,
            "detail": None,
            "detail_source": None,
            "obligations": [{"id": "update:u1"}],
        },
    )

    notices = {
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
    }

    normalized = {key: _normalize(value, page) for key, value in notices.items()}
    snapshot.check(
        yaml_document(
            "Non-delivery lifecycle notices Leaf injects into an agent's context.",
            normalized,
        )
    )
