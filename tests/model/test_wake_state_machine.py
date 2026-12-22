"""State machines for session/turn phases, delivery/reminder pickup, wake
backoff, server revival, and between-turn watch gating, plus cross-harness
interleaving regressions."""

from __future__ import annotations

import os
from concurrent.futures import ThreadPoolExecutor
from datetime import UTC, datetime, timedelta
from threading import Event

import pytest
from interact_support import (
    STATED_TIMEOUT,
    append_carried_log_record,
    clock_moves_on,
    harness_says,
    record_claim,
    serving,
)

from leaf.agents import delivery as delivery_model
from leaf.agents import presence as presence_model
from leaf.agents import wake as wake_model
from leaf.base import detached as detached_model
from leaf.base import service as service_model
from leaf.base import sessions as sessions_model
from leaf.base.detached import StartRefused
from leaf.base.harnesses import antigravity as antigravity_model
from leaf.base.harnesses import claude_code as claude_code_model
from leaf.base.harnesses.base import HOOK_TIMEOUT_S
from leaf.commands import hook_transport
from leaf.commands import hooks as hooks_model
from leaf.commands import session as session_model
from leaf.pages import hosting as hosting_model
from leaf.records import activity as activity_model
from leaf.records import revisioning as revisioning_model
from leaf.records.transaction import PageTransaction
from leaf.serving import page_listing_publisher


def test_session_phase_transitions_and_end_session_preserves_turn_closed(page_dir):
    """`session_phase` maps session records and claim readings (`service.claim_reading`,
    which omit `ended`) to one of four phases, refuses reopening a closed turn id,
    and `end_session` preserves an already-recorded `turn_closed` timestamp."""
    assert sessions_model.session_phase(None) is None

    # A session closed before naming a turn still enters `closed` (matching `turn_closed`).
    sid = "sess-phase-1"
    unstarted = sessions_model.write_session(
        sessions_model.new_session(sid, {"pid": os.getpid()})
    )
    assert sessions_model.session_phase(unstarted) == "unstarted"
    assert not sessions_model.turn_open(unstarted)
    assert not sessions_model.turn_closed(unstarted)

    assert sessions_model.close_session_turn(sid) is True
    closed_unnamed = sessions_model.session_record(sid)
    assert sessions_model.session_phase(closed_unnamed) == "closed"
    assert sessions_model.turn_closed(closed_unnamed)

    # Full `open -> closed -> ended` cycle with a held claim so the lifecycle
    # record stays readable after `end_session`.
    sid2 = "sess-phase-2"
    record_claim(page_dir, id=sid2)
    opened = sessions_model.prompt_turn(sid2, "t1")
    assert sessions_model.session_phase(opened) == "open"
    assert sessions_model.turn_open(opened, "t1")
    # Claim readings omit `ended` and must work with `session_phase`.
    claim_open = service_model.page_claim(page_dir)
    assert sessions_model.session_phase(claim_open) == "open"

    assert sessions_model.close_session_turn(sid2, "t1") is True
    closed = sessions_model.session_record(sid2)
    assert sessions_model.session_phase(closed) == "closed"
    assert sessions_model.turn_closed(closed, "t1")
    assert closed is not None
    first_close = closed["turn_closed"]

    # Re-opening the closed turn id is refused.
    with sessions_model.flocked(sessions_model.session_lock_path(sid2)):
        assert sessions_model.advance_turn(sid2, "t1", running=True) is None

    # Real `end_session` preserves `first_close` rather than overwriting `turn_closed`.
    sessions_model.end_session(sid2)
    ended = sessions_model.session_record(sid2)
    assert sessions_model.session_phase(ended) == "ended"
    assert ended is not None and ended["turn_closed"] == first_close


def test_a_generation_dates_its_beginning_and_turns_leave_it():
    """A session's lifecycle dates when its generation began (`began`), which no turn
    opening or closing moves, nor the end of the harness instance a living session
    outlives. A generation that takes up an ended session's id begins anew."""
    sid = "sess-began"
    first = sessions_model.write_session(
        sessions_model.new_session(sid, {"pid": os.getpid()})
    )
    began = first["began"]
    with sessions_model.flocked(sessions_model.session_lock_path(sid)):
        opened = sessions_model.advance_turn(sid, "t1", running=True)
    assert opened is not None and opened["began"] == began
    assert sessions_model.close_session_turn(sid)
    record = sessions_model.session_record(sid)
    assert record is not None and record["began"] == began

    sessions_model.write_session({**record, "owner": {"job": "/jobs/run"}})
    sessions_model.end_harness_instance(sid)
    suspended = sessions_model.session_record(sid)
    assert suspended is not None and sessions_model.session_live(suspended)
    assert suspended["began"] == began

    sessions_model.end_session(sid)
    taken_up = sessions_model.ensure_session(sid, {"pid": os.getpid()})
    assert taken_up["generation"] != first["generation"]
    assert taken_up["began"] > began


def test_a_start_holds_until_its_generation_ends():
    """A start of the claimant's session holds through every close and interrupt of
    the generation that wrote it (`activity.start_holds`): the agent's word stands
    until it says otherwise. One a generation before the session's id was taken up
    again wrote holds nothing, and neither does any once the session ends. The
    harness's record still reads an interrupt as the turn's end (`claimant_turn`),
    whatever is written on the page after it, and only the claimant's own start renews
    its open turn."""
    base = datetime(2026, 12, 1, 10, 0, 0, tzinfo=UTC)

    def iso(mins: int) -> str:
        return (base + timedelta(minutes=mins)).isoformat()

    def present(**overrides):
        return {
            "session_alive": True,
            "claim_session": "s1",
            "turn": "t2",
            "turn_opened": iso(5),
            "turn_closed": None,
            "session_began": iso(4),
            "live_turn": None,
            "handover": {"ts": iso(0)},
            **overrides,
        }

    def holds(start_turn: str, minute: int, **overrides) -> bool:
        return activity_model.start_holds(
            {"turn": start_turn, "ts": iso(minute)}, present(**overrides)
        )

    assert holds("t1", 4)
    assert holds("t1", 4, turn_closed=iso(6))
    assert holds("t1", 4, live_turn={"state": "idle", "since": iso(6)})
    assert holds("t1", 4, turn="t3", turn_opened=iso(7))
    # Written before this generation began, as by the one an ended session's id had.
    assert not holds("t0", 3)
    # A start naming the current turn is this generation's whatever its stamp.
    assert holds("t2", 3)
    assert not holds("t1", 4, session_alive=False)

    for session in ("s1", "s2"):
        interrupted = activity_model.claimant_turn(
            present(live_turn={"state": "idle", "since": iso(7)}),
            [{"kind": "start", "session": session, "ts": iso(8)}],
            base + timedelta(minutes=9),
        )
        assert not interrupted.running
        assert interrupted.ended == base + timedelta(minutes=7)
        # With no word from the harness, the turn runs on past the working grace of its
        # opening only where the claimant wrote the start.
        unseen = activity_model.claimant_turn(
            present(),
            [{"kind": "start", "session": session, "ts": iso(8)}],
            base + timedelta(minutes=21),
        )
        assert (unseen.running, unseen.ended) == (session == "s1", None)
    owed = {
        "seq": 1,
        "handed_seq": 2,
        "started_by": [{"session": "s1", "turn": "t2", "seq": 3, "ts": iso(6)}],
    }
    assert activity_model.in_hand(
        owed, present(live_turn={"state": "idle", "since": iso(7)})
    )


def test_a_running_item_is_reminded_of_once_until_it_stops_running():
    """A session is reminded of an item once since it last moved
    (`delivery.reminded`). The start that sets an item running moves it; one that
    restates an item already running doesn't, so the running check asks once however
    often the agent restates it. A status change ends the running and moves the item,
    a `handover` ends every running item, and a new delivery of an update
    moves it, each so that the next start moves it again. Another session's reminder
    is no reminder to this one."""

    def reminder(seq: int, session: str = "s1") -> dict:
        return {
            "kind": "pickup",
            "phase": "opened",
            "seq": seq,
            "events": ["t"],
            "session": session,
        }

    def start(seq: int) -> dict:
        return {"kind": "start", "seq": seq, "item": "t"}

    def reminded(*events: dict) -> bool:
        return delivery_model.reminded(list(events), {"t"}, "s1")

    moved = {"kind": "task_status", "seq": 4, "item": "t", "state": "later"}
    declared = {"kind": "handover", "seq": 4}
    delivered = {
        "kind": "pickup",
        "phase": "opened",
        "seq": 4,
        "events": ["t"],
        "session": "s1",
        "refs": {"t": {"claim": "s1", "ref": "d:0:t"}},
    }
    assert not reminded()
    assert reminded(reminder(1))
    assert not reminded(reminder(1, session="s2"))
    assert not reminded(reminder(1), start(2))
    assert reminded(start(1), reminder(2))
    assert reminded(start(1), reminder(2), start(3), start(5))
    assert not reminded(start(1), reminder(2), moved)
    assert not reminded(start(1), reminder(2), delivered)
    assert reminded(start(1), reminder(2), declared)
    assert not reminded(start(1), reminder(2), declared, start(5))
    assert not reminded(start(1), reminder(2), moved, reminder(5), start(6))


def test_same_turn_stop_reminder_records_and_suppresses_double_wake(
    page_dir, monkeypatch, capsys
):
    """On an unwatched harness (Antigravity), delivering an update into turn T1
    records a ref-bearing `opened` pickup; when Stop #1 continues T1 with a
    reminder, `pick_up_acknowledged` records a distinct ref-less `opened` pickup
    so `reminded()` turns True and Stop #2 does not trigger a spurious wake."""
    sid = "agy-stop-remind-1"
    monkeypatch.delenv("CLAUDE_CODE_SESSION_ID", raising=False)
    monkeypatch.setenv("ANTIGRAVITY_CONVERSATION_ID", sid)
    record_claim(page_dir, id=sid, harness="antigravity", agent="Antigravity")
    serving(page_dir, 1)
    sessions_model.close_session_turn(sid)

    comment = append_carried_log_record(
        page_dir, {"kind": "comment", "author": "user", "text": "Needs a reply."}
    )
    hooks_model.cmd_hook(
        "antigravity",
        {"hookEventName": "PreInvocation", "conversationId": sid, "invocationNum": 0},
    )
    capsys.readouterr()

    with PageTransaction(page_dir) as page:
        assert delivery_model.reminded(page.events, {comment["id"]}, sid) is False

    hooks_model.cmd_hook(
        "antigravity",
        {
            "hookEventName": "Stop",
            "conversationId": sid,
            "terminationReason": "NO_TOOL_CALL",
        },
    )
    capsys.readouterr()

    with PageTransaction(page_dir) as page:
        assert delivery_model.reminded(page.events, {comment["id"]}, sid) is True
        assert (
            len(
                delivery_model.select_pickups(
                    page.events, phase="opened", input_id=comment["id"]
                )
            )
            == 2
        )

    sessions_model.close_session_turn(sid)
    with PageTransaction(page_dir) as page:
        assert wake_model.left_owed(page) is None


def test_codex_queued_and_redelivered_updates_do_not_stamp_false_reminders(
    page_dir, monkeypatch
):
    """Codex `queued` updates and transferred `redelivered` (`unreferenced`) updates
    must never record a false `opened` reminder."""
    # 1. Queued update is excluded from `plan.owed` and `pick_up_acknowledged`.
    sid = "codex-queued-1"
    monkeypatch.delenv("CLAUDE_CODE_SESSION_ID", raising=False)
    record_claim(page_dir, id=sid, harness="codex", agent="Codex")
    serving(page_dir, 1)
    sessions_model.prompt_turn(sid, "t-codex-1")

    queued_comment = append_carried_log_record(
        page_dir, {"kind": "comment", "author": "user", "text": "Queued for next turn."}
    )
    with PageTransaction(page_dir) as page:
        delivery_model.receive_passed(page, {queued_comment["id"]})
        delivery_model.record_pickup(
            page, [queued_comment], phase="queued", session=sid
        )

    plans = hook_transport.read_plans(sid)[0]
    assert len(plans) == 1
    assert plans[0].owed == []
    hook_transport.pick_up_acknowledged(sid, plans)
    with PageTransaction(page_dir) as page:
        assert (
            delivery_model.select_pickups(
                page.events, phase="opened", input_id=queued_comment["id"]
            )
            == []
        )

    # 2. Transferred `redelivered` (`unreferenced`) update from a previous owner
    # is excluded from `plan.owed` so Codex UserPromptSubmit does not
    # stamp an `opened` reminder before the batch is actually delivered.
    prior_sid = "prior-owner"
    record_claim(page_dir, id=prior_sid, harness="claude-code", agent="Claude Code")
    sessions_model.prompt_turn(prior_sid, "t-prior")
    transferred = append_carried_log_record(
        page_dir, {"kind": "comment", "author": "user", "text": "From prior session."}
    )
    with PageTransaction(page_dir) as page:
        work = presence_model.read_work(page_dir, page.events)
        batch = delivery_model.batch_data(page_dir, page, [transferred], work=work)
        frozen = delivery_model.freeze_delivery([batch])["batches"][0]
    delivery_model.receive_one(frozen, prior_sid)

    # Transfer page to Codex session `sid`.
    record_claim(page_dir, id=sid, harness="codex", agent="Codex")
    sessions_model.prompt_turn(sid, "t-codex-2")
    plans2 = hook_transport.read_plans(sid)[0]
    assert len(plans2) == 1
    assert all(item["input"] != transferred["id"] for item in plans2[0].owed)
    hook_transport.pick_up_acknowledged(sid, plans2)
    with PageTransaction(page_dir) as page:
        opened_by_codex = [
            p
            for p in delivery_model.select_pickups(
                page.events, phase="opened", input_id=transferred["id"]
            )
            if p["session"] == sid
        ]
        assert opened_by_codex == []


def test_turn_ending_distinguishes_open_from_closed_and_moves_on_renewal(
    page_dir, monkeypatch
):
    """`note_woken` stamped on a closed turn suppresses duplicate wakes for that
    ending, while closing an open turn or opening/renewing a turn moves
    `turn_ending` so post-close or post-renewal input can wake again."""
    sid = "agy-mark-1"
    monkeypatch.delenv("CLAUDE_CODE_SESSION_ID", raising=False)
    monkeypatch.setenv("ANTIGRAVITY_CONVERSATION_ID", sid)
    record_claim(page_dir, id=sid, harness="antigravity", agent="Antigravity")
    serving(page_dir, 1)

    sessions_model.prompt_turn(sid)
    open_claim = service_model.page_claim(page_dir)
    assert open_claim is not None
    mark_open = presence_model.turn_ending(open_claim)

    wake_model.note_woken(sid)
    sessions_model.close_session_turn(sid)

    closed_claim = service_model.page_claim(page_dir)
    assert closed_claim is not None
    mark_closed = presence_model.turn_ending(closed_claim)
    assert mark_closed != mark_open
    assert wake_model._woken_for(sid, mark_open)
    assert not wake_model._woken_for(sid, mark_closed)

    wake_model.note_woken(sid)
    assert wake_model._woken_for(sid, mark_closed)

    sessions_model.prompt_turn(sid)
    renewed = service_model.page_claim(page_dir)
    assert renewed is not None
    mark_renewed = presence_model.turn_ending(renewed)
    assert mark_renewed != mark_closed
    assert not wake_model._woken_for(sid, mark_renewed)


def test_wake_backoff_state_machine_exhaustion_and_stale_callback():
    """Consecutive wake failures escalate through `detached.retry_delay` to
    terminal `failed`, preserving attempt counts across retries, ignoring late
    failures from older turn endings, and resetting on a new turn ending."""
    ending = "t1@2026-12-01T10:00:00+00:00"
    state = None
    now = 1000.0

    for attempt in range(1, wake_model.MAX_WAKE_ATTEMPTS):
        assert wake_model.wake_due(state, ending, now) is True
        state = wake_model.mark_nudged(state, ending)
        assert state["state"] == "nudged"
        assert state["attempts"] == attempt - 1
        assert wake_model.wake_due(state, ending, now) is False

        # Late failure for a different ending is ignored.
        assert wake_model.mark_failed(state, "other@ts", now=now) is None

        expected_delay = detached_model.retry_delay(attempt)
        state = wake_model.mark_failed(state, ending, now=now)
        assert state is not None
        assert state["state"] == "backoff"
        assert state["attempts"] == attempt
        assert state["retry_at"] == now + expected_delay
        assert wake_model.wake_due(state, ending, now + expected_delay - 0.1) is False
        now += expected_delay

    # Final retry fails -> terminal `failed`, no retry_at, no further wakes.
    assert wake_model.wake_due(state, ending, now) is True
    state = wake_model.mark_nudged(state, ending)
    state = wake_model.mark_failed(state, ending, now=now)
    assert state == {
        "ending": ending,
        "state": "failed",
        "attempts": wake_model.MAX_WAKE_ATTEMPTS,
        "retry_at": None,
    }
    assert wake_model.wake_due(state, ending, now + 9999.0) is False

    # A new turn ending resets cleanly.
    next_ending = "t2@2026-12-01T10:05:00+00:00"
    assert wake_model.wake_due(state, next_ending, now) is True
    fresh = wake_model.mark_nudged(state, next_ending)
    assert fresh == {
        "ending": next_ending,
        "state": "nudged",
        "attempts": 0,
        "retry_at": None,
    }


def test_page_listing_publisher_backoff_retries_without_live_turn_and_never_spins(
    page_dir, monkeypatch
):
    """`PageListingPublisher.refresh()` drives due backoff retries even when `live_turn`
    is None (`agy` CLI / Desktop HTTP 401), escalates synchronous `nudge()`
    failures, clears stale backoff when nothing is owed, ignores backoff from an
    older turn ending, and never arms `self.transition <= now`."""
    sid = "agy-row-backoff-1"
    monkeypatch.delenv("CLAUDE_CODE_SESSION_ID", raising=False)
    monkeypatch.setenv("ANTIGRAVITY_CONVERSATION_ID", sid)
    record_claim(page_dir, id=sid, harness="antigravity", agent="Antigravity")
    serving(page_dir, 1)
    sessions_model.prompt_turn(sid)
    sessions_model.close_session_turn(sid)
    comment = append_carried_log_record(
        page_dir, {"kind": "comment", "author": "user", "text": "Wake me."}
    )

    # No GetConversation (`live_turn` is None, as on `agy` CLI or Desktop 401).
    monkeypatch.setattr(
        antigravity_model.AntigravityHarness, "live_turn", lambda self: None
    )
    now = [2000.0]
    monkeypatch.setattr(wake_model.time, "time", lambda: now[0])
    monkeypatch.setattr(page_listing_publisher.time, "time", lambda: now[0])

    # Put claim into `backoff` due at 2001.0 (attempt 1).
    claim = service_model.page_claim(page_dir)
    assert claim is not None
    mark = presence_model.turn_ending(claim)
    with PageTransaction(page_dir) as page:
        page.update_wake(
            {
                "ending": mark,
                "state": "backoff",
                "attempts": 1,
                "retry_at": 2001.0,
            }
        )

    publisher = page_listing_publisher.PageListingPublisher(page_dir, "srv-1")
    nudge_results: list[bool] = [False, True]
    calls = []

    def fake_nudge(self, line, **kw):
        calls.append(now[0])
        return nudge_results.pop(0)

    monkeypatch.setattr(antigravity_model.AntigravityHarness, "nudge", fake_nudge)

    # Before retry_at: no retry, transition scheduled strictly in the future.
    publisher.refresh()
    assert calls == []
    assert publisher.transition == 2001.0

    # At retry_at=2001.0, synchronous nudge failure (`False`) escalates to attempt 2
    # with future `retry_at = 2001.0 + retry_delay(2) = 2003.0` (never spins at 0.0).
    now[0] = 2001.0
    publisher.refresh()
    assert calls == [2001.0]
    after_sync_fail = service_model.page_claim(page_dir)
    assert after_sync_fail is not None
    assert after_sync_fail["wake"] == {
        "ending": mark,
        "state": "backoff",
        "attempts": 2,
        "retry_at": 2001.0 + detached_model.retry_delay(2),
    }
    assert publisher.transition == 2001.0 + detached_model.retry_delay(2)

    # At next retry_at, nudge succeeds even with `live_turn == None`.
    now[0] = after_sync_fail["wake"]["retry_at"]
    publisher.refresh()
    assert len(calls) == 2
    after_ok = service_model.page_claim(page_dir)
    assert after_ok is not None and after_ok["wake"]["state"] == "nudged"
    assert publisher.transition is None or publisher.transition > now[0]

    # When nothing is left to wake on the current ending, a due backoff clears itself.
    from leaf.agents import thread as thread_model

    with PageTransaction(page_dir) as page:
        delivery_model.receive_passed(page, {comment["id"]})
    thread_model.post_reply(
        page_dir, {"parent": comment["id"], "responds": comment["id"]}, "Answered"
    )
    with PageTransaction(page_dir) as page:
        page.update_wake(
            {
                "ending": mark,
                "state": "backoff",
                "attempts": 1,
                "retry_at": now[0],
            }
        )
    publisher.refresh()
    cleared = service_model.page_claim(page_dir)
    assert cleared is not None and "wake" not in cleared
    assert publisher.transition is None or publisher.transition > now[0]

    # A stale backoff from an older turn ending never arms `wake_retry_at` or spins.
    with PageTransaction(page_dir) as page:
        page.update_wake(
            {
                "ending": "old-turn@2026-12-01T00:00:00Z",
                "state": "backoff",
                "attempts": 1,
                "retry_at": 100.0,
            }
        )
    assert wake_model.wake_retry_at(service_model.page_claim(page_dir)) is None
    publisher.refresh()
    assert publisher.transition is None or publisher.transition > now[0]


def test_page_revival_state_machine_and_multipass_watch(
    tmp_path, initialized_page, monkeypatch
):
    """A page whose revival fails or dies again enters `lost` and does not
    re-trigger revival on subsequent ticks (both in `step_revival` and in a
    multi-page `Watch`), while an `unserved` page may take its first revival
    once a service file appears and an external start recovers `lost` to `healthy`."""
    state = session_model.PageRevival()

    # Unserved page reads as lost, then takes its first revival once service appears.
    state, revive = session_model.step_revival(
        state,
        watching=True,
        service_exists=False,
        service_enabled=False,
        now=5.0,
        server_running=lambda: False,
    )
    assert state.phase == "unserved" and state.is_lost and not revive

    state, revive = session_model.step_revival(
        state,
        watching=True,
        service_exists=True,
        service_enabled=True,
        now=10.0,
        server_running=lambda: False,
    )
    assert revive is True
    assert state.check_at == 10.0 + session_model.REVIVAL_CHECK_S

    # Revival fails -> `lost`.
    state = session_model.revival_outcome(state, started=False)
    assert state.phase == "lost" and state.is_lost

    # Later tick past `check_at` with server still down must NOT respawn.
    state, revive = session_model.step_revival(
        state,
        watching=True,
        service_exists=True,
        service_enabled=True,
        now=20.0,
        server_running=lambda: False,
    )
    assert revive is False and state.phase == "lost"

    # External `leaf server start` brings server back -> `healthy`.
    state, revive = session_model.step_revival(
        state,
        watching=True,
        service_exists=True,
        service_enabled=True,
        now=30.0,
        server_running=lambda: True,
    )
    assert revive is False and state.phase == "healthy" and not state.is_lost

    # Multi-page Watch integration: page A stays healthy while page B's revival
    # is refused; subsequent passes past `REVIVAL_CHECK_S` must not call
    # `start_server` on page B again.
    page_a = initialized_page(tmp_path / "a", ())
    page_b = initialized_page(tmp_path / "b", ())
    for p in (page_a, page_b):
        serving(p, 1)
    starts = []

    def fake_running(p):
        return p.resolve() == page_a.resolve()

    def fake_start(p, **_kw):
        starts.append(p.resolve())
        raise StartRefused("port busy")

    monkeypatch.setattr(session_model, "running_server", fake_running)
    monkeypatch.setattr(hosting_model, "start_server", fake_start)
    clock = [100.0]
    monkeypatch.setattr(session_model.time, "monotonic", lambda: clock[0])

    watch = session_model.Watch(None, pages=(page_a, page_b))
    try:
        assert watch.acquire()
        list(watch.tick())
        assert starts == [page_b.resolve()]
        # Advance past REVIVAL_CHECK_S: page B is `lost`, must NOT retry `start_server`.
        clock[0] += session_model.REVIVAL_CHECK_S + 1.0
        ticks = list(watch.tick())
        assert starts == [page_b.resolve()]
        by_page = {t.page_dir.resolve(): t for t in ticks}
        assert not by_page[page_a.resolve()].lost
        assert by_page[page_b.resolve()].lost
    finally:
        watch.release()


def test_watch_gate_startup_grace_later_turn_and_dropped_prompt():
    """`WatchGate` holds pre-existing input during startup grace, wakes on fresh
    arrival or turn close, suppresses wakes while a later turn runs, wakes at
    once on an Escape-interrupted later turn, and gives a dropped queued prompt
    or closed later turn `SUCCESSOR_S` for a successor watch to take over."""
    gate = session_model.WatchGate(
        interrupted=False,
        at_prompt=False,
        followed="t1",
        began_epoch=100.0,
        settled_monotonic=100.0 + HOOK_TIMEOUT_S,
    )
    open_t1 = {"turn": "t1", "turn_opened": "2026-12-01T10:00:00Z", "turn_closed": None}
    closed_t1 = {**open_t1, "turn_closed": "2026-12-01T10:00:05Z"}
    open_t2 = {"turn": "t2", "turn_opened": "2026-12-01T10:01:00Z", "turn_closed": None}

    assert (
        gate.should_wake(
            open_t1,
            [95.0],
            now_monotonic=101.0,
            live_turn=lambda: None,
            prompt_dropped=lambda _t: False,
        )
        is False
    )
    assert (
        gate.should_wake(
            open_t1,
            [100.0],
            now_monotonic=101.0,
            live_turn=lambda: None,
            prompt_dropped=lambda _t: False,
        )
        is True
    )
    assert (
        gate.should_wake(
            closed_t1,
            [95.0],
            now_monotonic=101.0,
            live_turn=lambda: None,
            prompt_dropped=lambda _t: False,
        )
        is True
    )
    assert (
        gate.should_wake(
            open_t2,
            [105.0],
            now_monotonic=105.0,
            live_turn=lambda: {"state": "busy"},
            prompt_dropped=lambda _t: False,
        )
        is False
    )
    assert (
        gate.should_wake(
            open_t2,
            [105.0],
            now_monotonic=105.0,
            live_turn=lambda: {"state": "idle"},
            prompt_dropped=lambda _t: False,
        )
        is True
    )
    assert (
        gate.should_wake(
            open_t2,
            [105.0],
            now_monotonic=200.0,
            live_turn=lambda: {"state": "idle"},
            prompt_dropped=lambda _t: True,
        )
        is False
    )
    assert (
        gate.should_wake(
            open_t2,
            [105.0],
            now_monotonic=200.0 + session_model.SUCCESSOR_S + 0.1,
            live_turn=lambda: {"state": "idle"},
            prompt_dropped=lambda _t: True,
        )
        is True
    )
    # A closed later turn waits `SUCCESSOR_S` from its close for Stop's successor
    # watch, and input that arrives after that, as when an API error ended the turn
    # and no watch followed, wakes the session at the first look.
    for since_close, wakes in ((1.0, False), (session_model.SUCCESSOR_S + 1.0, True)):
        closed = datetime.now(UTC) - timedelta(seconds=since_close)
        gate2 = session_model.WatchGate(
            interrupted=False,
            at_prompt=True,
            followed=None,
            began_epoch=100.0,
            settled_monotonic=100.0 + HOOK_TIMEOUT_S,
        )
        assert (
            gate2.should_wake(
                {**open_t2, "turn_closed": closed.isoformat()},
                [105.0],
                now_monotonic=300.0,
                live_turn=lambda: None,
                prompt_dropped=lambda _t: False,
            )
            is wakes
        )


def test_multi_page_wake_nudges_once_per_turn_ending_across_held_pages(
    tmp_path, initialized_page, monkeypatch
):
    """When one session holds several pages on the same ended turn, waking from
    `wake_session` or event admission nudges once by checking sibling claims,
    without writing `nudged` onto siblings so a sibling's failed nudge never
    strands another page."""
    from leaf.records.revisioning import activate_source
    from leaf.serving import event_endpoint

    sid = "agy-multi-wake-1"
    monkeypatch.delenv("CLAUDE_CODE_SESSION_ID", raising=False)
    monkeypatch.setenv("ANTIGRAVITY_CONVERSATION_ID", sid)
    page_a = initialized_page(tmp_path / "a", ())
    page_b = initialized_page(tmp_path / "b", ())
    for page in (page_a, page_b):
        (page / "index.html").write_text(
            f"<!doctype html><html><head><title>{page.name}</title></head>"
            "<body><main><p>hello</p></main></body></html>"
        )
        activate_source(page)
        record_claim(page, id=sid, harness="antigravity", agent="Antigravity")
        serving(page, 1)
    sessions_model.prompt_turn(sid, "t1")
    sessions_model.close_session_turn(sid, "t1")

    append_carried_log_record(
        page_a, {"kind": "comment", "author": "user", "text": "Comment on A."}
    )
    append_carried_log_record(
        page_b, {"kind": "comment", "author": "user", "text": "Comment on B."}
    )

    nudges: list[str] = []
    callbacks: list = []

    def fake_nudge(self, line, *, title, on_failure=None):
        nudges.append(line().partition(" has new input")[0][-1])
        callbacks.append(on_failure)
        return True

    monkeypatch.setattr(antigravity_model.AntigravityHarness, "nudge", fake_nudge)

    wake_model.wake_session(sid)
    assert nudges == ["a"]
    claim_a = service_model.page_claim(page_a)
    claim_b = service_model.page_claim(page_b)
    assert claim_a is not None and claim_b is not None
    assert claim_a["wake"]["state"] == "nudged"
    assert "wake" not in claim_b
    assert wake_model.wake_pending_page(page_b) is False
    assert nudges == ["a"]

    # If A's async nudge fails into backoff, A waits that out, though the session has
    # gone idle since and input has arrived. B is not pinned `nudged` and can wake.
    with monkeypatch.context() as failing:
        idle = (datetime.now(UTC) + timedelta(seconds=1)).isoformat()
        failing.setattr(wake_model.time, "time", lambda: 1000.0)
        failing.setattr(
            antigravity_model.AntigravityHarness,
            "live_turn",
            lambda self: {"state": "idle", "since": idle},
        )
        callbacks[-1](1, "transport down")
        _comment(page_a)
        assert wake_model.wake_pending_page(page_a) is False
        assert wake_model.wake_pending_page(page_b) is True
    assert nudges == ["a", "b"]

    # A new turn ending resets; admission on A suppresses a duplicate nudge on B.
    sessions_model.prompt_turn(sid, "t2")
    sessions_model.close_session_turn(sid, "t2")
    nudges.clear()
    status_a, body_a = event_endpoint.accept_event(
        page_a, {"kind": "comment", "revision": 1, "text": "Second turn on A."}
    )
    status_b, body_b = event_endpoint.accept_event(
        page_b, {"kind": "comment", "revision": 1, "text": "Second turn on B."}
    )
    assert (status_a, status_b) == (200, 200), (body_a, body_b)
    assert nudges == ["a"]


@pytest.mark.parametrize("left", ["closed", "open"])
def test_a_wake_nothing_answered_leaves_the_next_comment_to_wake_again(
    claimed, interactive, monkeypatch, capsys, left
):
    """Leaf's hooks fail in the turn a wake opens, so no turn of Leaf's follows, whether
    they broke between turns or during one. While that wake may still be on its way,
    comments wait for it. Once Claude has gone idle again, those that came after it wake
    Claude once more, together, with how to get them, and so does the next. A wake is
    never repeated for the same comments, or a broken hook would wake Claude without
    end."""
    from leaf.serving import event_endpoint

    nudged = []
    monkeypatch.setattr(
        claude_code_model.ClaudeCodeHarness,
        "nudge",
        lambda harness, line, **_kw: nudged.append(line()) or True,
    )
    revisioning_model.activate_source(claimed)
    serving(claimed, 1)
    server = page_listing_publisher.PageListingPublisher(claimed, "fixture-server")

    def comment(text: str) -> None:
        clock_moves_on()
        status, body = event_endpoint.accept_event(
            claimed, {"kind": "comment", "revision": 1, "text": text}
        )
        assert status == 200, body

    def claude(status: str) -> None:
        clock_moves_on()
        harness_says(status)
        server.live_until = 0
        server.refresh()

    for event in ("UserPromptSubmit", *(["Stop"] if left == "closed" else [])):
        hooks_model.cmd_hook(
            "claude-code", {"hook_event_name": event, "session_id": "s1"}
        )
    claude("idle")
    comment("First.")
    assert len(nudged) == 1
    comment("Sent while the wake is on its way.")
    claude("busy")
    comment("Sent while Claude runs.")
    assert len(nudged) == 1
    claude("idle")
    assert len(nudged) == 2
    assert "leaf wait" not in nudged[0]
    assert f"`leaf wait {claimed}` hands it to you" in nudged[1]
    assert "“First.”, “Sent while the wake is on its way.” and" in nudged[1]

    claude("busy")
    claude("idle")
    assert len(nudged) == 2
    comment("Sent after both.")
    assert len(nudged) == 3

    claude("busy")
    claude("idle")
    monkeypatch.setattr(
        claude_code_model.ClaudeCodeHarness, "input_reaches", lambda harness: False
    )
    comment("Sent where Leaf's hooks never ran.")
    assert nudged[3].count("leaf wait") == 1
    capsys.readouterr()


@pytest.fixture
def two_pages(tmp_path, claimed, interactive, initialized_page, monkeypatch):
    """Two pages of one idle Claude Code session in which Leaf's hooks fail. A wake puts
    the page it is for in `nudged` and runs `sending` before it is recorded."""
    pages = [claimed, initialized_page(tmp_path / "b", ())]
    record_claim(pages[1])
    for page in pages:
        serving(page, 1)
    sessions_model.prompt_turn("s1")
    sessions_model.close_session_turn("s1")
    nudged, sending = [], []

    def nudge(_harness, line, **_kw):
        said = line()
        nudged.append(next(page for page in pages if f"{page} has new" in said))
        for step in sending:
            step()
        return True

    monkeypatch.setattr(claude_code_model.ClaudeCodeHarness, "nudge", nudge)
    clock_moves_on()
    harness_says("idle")
    return pages, nudged, sending


def _comment(page):
    clock_moves_on()
    comment = append_carried_log_record(
        page, {"kind": "comment", "author": "user", "text": "Shorten this."}
    )
    clock_moves_on()
    return comment


@pytest.mark.parametrize("arrives", ["before the wake", "as it is sent"])
def test_a_wake_that_brought_nothing_leaves_another_page_its_own(two_pages, arrives):
    """A wake for the first page's comment stands for the second page's too, until
    Claude goes idle with neither. The second page's then wakes Claude, though nothing
    newer has arrived there, and neither page wakes it twice for one comment."""
    (first, second), nudged, sending = two_pages
    if arrives == "before the wake":
        _comment(second)
    else:
        sending.append(lambda: _comment(second))
    _comment(first)
    assert wake_model.wake_pending_page(first) is True
    sending.clear()
    assert wake_model.wake_pending_page(second) is False

    clock_moves_on()
    harness_says("idle")
    assert wake_model.wake_pending_page(second) is True
    clock_moves_on()
    harness_says("idle")
    assert wake_model.wake_pending_page(first) is False
    assert wake_model.wake_pending_page(second) is False
    assert nudged == [first, second]


def test_a_nudge_counts_its_wake_by_the_input_a_watch_would(two_pages):
    """An answered comment wakes nobody, though it is the page's newest input. A nudge
    counts by the comment still waiting, as a watch does, so the two share that comment's
    limit (`session.MAX_INPUT_WAKES`) rather than each starting the other's count again."""
    (first, _), nudged, _ = two_pages
    waiting, answered = _comment(first), _comment(first)
    append_carried_log_record(
        first,
        {
            "kind": "reply",
            "author": "agent",
            "agent": "Claude",
            "parent": answered["id"],
            "responds": answered["id"],
            "text": "Shortened.",
        },
    )
    assert wake_model.wake_pending_page(first) is True
    assert sessions_model.input_wakes("s1", str(first), waiting["id"]) == 1
    clock_moves_on()
    harness_says("idle")
    assert wake_model.wake_pending_page(first) is False
    assert nudged == [first]


def test_a_wait_that_ends_with_input_is_the_wake_for_it(two_pages, monkeypatch, capsys):
    """While Leaf's hooks fail, Claude waits in the background, and the wait's end wakes
    it. The page's server, which may look before Claude's turn starts, sends no wake of
    its own for that comment."""
    (first, _), nudged, _ = two_pages
    _comment(first)
    assert wake_model.wake_pending_page(first) is True
    harness_says("idle")
    _comment(first)
    monkeypatch.delenv("LEAF_DELIVERS")
    assert session_model.cmd_wait(first) == 0
    assert wake_model.wake_pending_page(first) is False
    assert nudged == [first]
    capsys.readouterr()


def test_two_pages_send_one_wake_after_one_nothing_answered(two_pages, monkeypatch):
    """Both pages' servers see Claude go idle with a comment newer than its last wake.
    While the first sends, the second is already past everything it reads before it
    takes the session's lock."""
    (first, second), nudged, sending = two_pages
    _comment(first)
    assert wake_model.wake_pending_page(first) is True
    _comment(first)
    _comment(second)
    harness_says("idle")

    waiting, reading = Event(), wake_model.claimant_reading

    def read(page_dir, events):
        present = reading(page_dir, events)
        if page_dir == second:
            waiting.set()
        return present

    monkeypatch.setattr(wake_model, "claimant_reading", read)
    with ThreadPoolExecutor(max_workers=1) as executor:
        other = []

        def second_wakes():
            sending.clear()
            other.append(executor.submit(wake_model.wake_pending_page, second))
            assert waiting.wait(STATED_TIMEOUT)

        sending.append(second_wakes)
        assert wake_model.wake_pending_page(first) is True
        assert other[0].result(timeout=STATED_TIMEOUT) is False
    assert nudged == [first, first]


def _fold_case():
    """A page's log folded with a live claimant in turn 1, as `work_state` reads it,
    with helpers to write its events by the minute."""
    from leaf.records.work_state import work_state

    def at(minute: int) -> str:
        return (
            datetime(2026, 12, 12, tzinfo=UTC) + timedelta(minutes=minute)
        ).isoformat()

    present = {
        "session_alive": True,
        "claim_session": "s",
        "turn": "1",
        "turn_opened": at(0),
        "turn_closed": None,
        "session_began": at(0),
        "live_turn": None,
        "handover": {},
        "cursor": 99,
        "listening": True,
        "unanswered_wake": None,
        "turn_takes_input": True,
        "input_reaches": True,
        "input_wakes": False,
    }

    def event(kind: str, seq: int, **fields) -> dict:
        return {
            "kind": kind,
            "seq": seq,
            "id": f"e{seq}",
            "ts": at(seq),
            "author": "agent",
            "revision": 1,
            **fields,
        }

    def pickup(seq: int, item: str, *, ref: bool = True) -> dict:
        refs = {"refs": {item: {"claim": "s", "ref": f"d:{item}"}}} if ref else {}
        return event(
            "pickup",
            seq,
            author="page",
            events=[item],
            session="s",
            turn="1",
            phase="opened",
            **refs,
        )

    def start(seq: int, item: str, text: str) -> dict:
        return event("start", seq, session="s", turn="1", item=item, text=text)

    def fold(events: list[dict], now: int = 30, **overrides):
        return work_state(events, None, None, {**present, **overrides}, at(now))

    return event, pickup, start, fold, at


def test_a_reminder_leaves_the_start_it_names_standing():
    """Recording a reminder of an update in hand, as the running check does, is no
    delivery of it: the start written before it still holds the update
    (`workflows.handed_over`, `activity.in_hand`), and the check isn't due again."""
    event, pickup, start, fold, at = _fold_case()
    asked = event("comment", 1, author="user", text="why?")
    events = [asked, pickup(2, "e1"), start(3, "e1", "checking")]
    state = fold(events, turn_closed=at(4)).activity_state()
    [item] = activity_model.marked_running(state)
    assert item["id"] == "e1"
    reminded = [*events, pickup(5, "e1", ref=False)]
    work = fold(reminded, turn_closed=at(4))
    [workflow] = work.workflows
    assert (workflow["state"], workflow["reason"]) == ("running", None)
    state = work.activity_state()
    assert [item["id"] for item in activity_model.marked_running(state)] == ["e1"]
    assert delivery_model.reminded(reminded, item["ids"], "s")


def test_a_correction_stays_owed_however_the_agent_restates_its_start():
    """A correction that reaches the agent while it works is the newest input in its
    thread, which the thread's answer is addressed to. A start on the first message,
    restated or not, doesn't hold it (`workflows.handed_over`), so the correction stays
    owed until the agent answers or starts it, rather than reading On it under the old
    line."""
    event, pickup, start, fold, at = _fold_case()
    events = [
        event("comment", 1, author="user", text="why?"),
        pickup(2, "e1"),
        start(3, "e1", "checking"),
        event("reply", 6, author="user", parent="e1", text="Actually cancel it."),
        pickup(7, "e6"),
    ]
    restated = [*events, start(8, "e1", "still checking")]
    for log in (events, restated):
        state = fold(log, turn_closed=at(9)).activity_state()
        assert [item["input"] for item in activity_model.turn_answers(state)] == ["e6"]
        assert activity_model.marked_running(state) == []
    started = [*restated, start(10, "e6", "cancelling")]
    state = fold(started, turn_closed=at(11)).activity_state()
    assert activity_model.turn_answers(state) == []
    [item] = activity_model.marked_running(state)
    assert (item["id"], item["text"]) == ("e6", "cancelling")
