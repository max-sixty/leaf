"""State machines for session/turn phases, delivery/reminder pickup, wake
backoff, server revival, and between-turn watch gating, plus cross-harness
interleaving regressions."""

from __future__ import annotations

import os
from datetime import UTC, datetime, timedelta

from interact_support import append_carried_log_record, record_claim, serving

from leaf.agents import delivery as delivery_model
from leaf.agents import presence as presence_model
from leaf.agents import wake as wake_model
from leaf.base import detached as detached_model
from leaf.base import service as service_model
from leaf.base import sessions as sessions_model
from leaf.base.detached import StartRefused
from leaf.base.harnesses import antigravity as antigravity_model
from leaf.base.harnesses.base import HOOK_TIMEOUT_S
from leaf.commands import hook_transport
from leaf.commands import hooks as hooks_model
from leaf.commands import session as session_model
from leaf.pages import hosting as hosting_model
from leaf.records import activity as activity_model
from leaf.records.transaction import PageTransaction
from leaf.serving import server_rows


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


def test_a_run_of_work_ends_only_at_a_close_with_nothing_running_on():
    """A session's run of work (`working_since`), within which a start from an earlier
    turn holds (`activity.start_holds`), begins as a turn opens and ends at the first
    close at which the harness doesn't say background work runs on. A turn opened over
    one no close ended, as Escape or a failed request ends one, carries its run on,
    since nothing said the work ended. The end of the harness instance the work ran in
    ends it, though the session lives on."""
    sid = "sess-run"
    sessions_model.write_session(sessions_model.new_session(sid, {"pid": os.getpid()}))

    def opened(turn: str, minute: int) -> str | None:
        at = f"2026-12-07T18:{minute:02}:00.000-08:00"
        with sessions_model.flocked(sessions_model.session_lock_path(sid)):
            record = sessions_model.advance_turn(
                sid, turn, running=True, observed_at=at
            )
        assert record is not None and record["turn_opened"] == at
        return record["working_since"]

    def closed(background: bool) -> str | None:
        assert sessions_model.close_session_turn(sid, background=background)
        record = sessions_model.session_record(sid)
        assert record is not None
        return record["working_since"]

    began = "2026-12-07T18:01:00.000-08:00"
    assert opened("t1", 1) == began
    assert closed(background=True) == began
    assert opened("t2", 2) == began

    assert closed(background=False) is None
    assert opened("t3", 3) == "2026-12-07T18:03:00.000-08:00"
    assert opened("t4", 4) == "2026-12-07T18:03:00.000-08:00"

    # A background job outlives the worker its turns ran in, and the background
    # work ran there too: the worker's end ends the run its last close carried.
    record = sessions_model.session_record(sid)
    assert record is not None
    sessions_model.write_session({**record, "lifetime": {"job": "/jobs/run"}})
    assert closed(background=True) == "2026-12-07T18:03:00.000-08:00"
    sessions_model.end_harness_instance(sid)
    ended = sessions_model.session_record(sid)
    assert ended is not None and sessions_model.session_live(ended)
    assert ended["working_since"] is None


def test_claimant_turn_and_escape_interrupt_releases_in_hand():
    """`in_hand` uses `WorkState.turn.ended` (`turn_ended`) so Escape interrupts
    release starts consistently with `_start_age` while unstarted sessions,
    quiet open turns, and multi-start renewals stay aligned."""
    base = datetime(2026, 12, 1, 10, 0, 0, tzinfo=UTC)

    def iso(mins: int) -> str:
        return (base + timedelta(minutes=mins)).isoformat()

    def present(**overrides):
        return {
            "session_alive": True,
            "claim_session": "s1",
            "turn": "t1",
            "turn_opened": iso(0),
            "turn_closed": None,
            "working_since": iso(0),
            "live_turn": None,
            "status": {"ts": iso(0)},
            **overrides,
        }

    unstarted_turn = activity_model.claimant_turn(
        present(
            turn=None, turn_opened=None, live_turn={"state": "idle", "since": iso(2)}
        ),
        None,
        base + timedelta(minutes=3),
    )
    assert not unstarted_turn.running and unstarted_turn.ended is None

    quiet_turn = activity_model.claimant_turn(
        present(), None, base + timedelta(minutes=20)
    )
    assert not quiet_turn.running and quiet_turn.ended is None

    interrupted = activity_model.claimant_turn(
        present(live_turn={"state": "idle", "since": iso(2)}),
        iso(1),
        base + timedelta(minutes=3),
    )
    assert not interrupted.running and interrupted.ended == base + timedelta(minutes=2)

    obligation = {
        "seq": 1,
        "delivery_seq": 2,
        "started_by": [{"session": "s1", "turn": "t1", "seq": 3, "ts": iso(1)}],
    }
    # Escape interrupt -> `interrupted.ended` releases start.
    assert (
        activity_model.in_hand(
            obligation,
            present(
                live_turn={"state": "idle", "since": iso(2)},
                turn_ended=interrupted.ended,
            ),
        )
        is False
    )
    # Multi-start renewal (`declared=iso(3) > idle.since=iso(2)`) -> `turn.ended is None` -> stays in hand.
    renewed_turn = activity_model.claimant_turn(
        present(live_turn={"state": "idle", "since": iso(2)}),
        iso(3),
        base + timedelta(minutes=4),
    )
    assert renewed_turn.ended is None
    assert (
        activity_model.in_hand(
            obligation,
            present(
                live_turn={"state": "idle", "since": iso(2)},
                turn_ended=renewed_turn.ended,
            ),
        )
        is True
    )


def test_only_what_moves_an_item_makes_it_news_again():
    """A session is reminded of an item once since it last moved. Its own words in the
    turn that has just closed over it, with no work running on, are its answer rather
    than a move. Any other start is one, as is a status change, and so is a reminder
    another session was given no reminder to this one."""

    def reminder(seq: int, session: str = "s1") -> dict:
        return {
            "kind": "pickup",
            "phase": "opened",
            "seq": seq,
            "events": ["t"],
            "session": session,
        }

    def start(seq: int, **turn: str) -> dict:
        return {"kind": "start", "seq": seq, "item": "t", **turn}

    def reminded(*events: dict, ended: str | None = None) -> bool:
        return delivery_model.reminded(list(events), {"t"}, "s1", ended=ended)

    assert not reminded()
    assert reminded(reminder(1))
    assert not reminded(reminder(1, session="s2"))
    assert reminded(reminder(1), start(2, turn="t2"), ended="t2")
    assert not reminded(reminder(1), start(2, turn="t2"))
    assert not reminded(reminder(1), start(2, turn="t1"), ended="t2")
    # A worker outside any turn of the session's names none.
    assert not reminded(reminder(1), start(2))
    assert not reminded(reminder(1), start(2), ended="t2")
    moved = {"kind": "task_status", "seq": 2, "item": "t", "state": "waiting"}
    assert not reminded(reminder(1), moved, ended="t2")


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
                delivery_model.pickup_receipts(
                    page.events, phase="opened", input_id=comment["id"]
                )
            )
            == 2
        )
        rec = sessions_model.session_record(sid)
        assert rec is not None
        assert (
            delivery_model.record_pickup(
                page,
                [comment],
                phase="opened",
                session=sid,
                turn=rec["turn"],
                reminder=True,
            )
            is None
        )

    sessions_model.close_session_turn(sid)
    with PageTransaction(page_dir) as page:
        assert wake_model.left_owed(page) is None


def test_codex_queued_redelivered_and_aborted_stop_do_not_stamp_false_reminders(
    page_dir, monkeypatch, capsys
):
    """Codex `queued` updates, transferred `redelivered` (`unreferenced`) updates,
    and a Codex `Stop` that exits early when `offer_hook_delivery` returns None
    must never record a false `opened` reminder."""
    from leaf.agents import codex as codex_model

    # 1. Queued update is excluded from `plan.acknowledged` and `pick_up_acknowledged`.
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
    assert plans[0].acknowledged == []
    hook_transport.pick_up_acknowledged(sid, plans)
    with PageTransaction(page_dir) as page:
        assert (
            delivery_model.pickup_receipts(
                page.events, phase="opened", input_id=queued_comment["id"]
            )
            == []
        )

    # 2. Transferred `redelivered` (`unreferenced`) update from a previous owner
    # is excluded from `plan.acknowledged` so Codex UserPromptSubmit does not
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
    assert all(item["input"] != transferred["id"] for item in plans2[0].acknowledged)
    hook_transport.pick_up_acknowledged(sid, plans2)
    with PageTransaction(page_dir) as page:
        opened_by_codex = [
            p
            for p in delivery_model.pickup_receipts(
                page.events, phase="opened", input_id=transferred["id"]
            )
            if p["session"] == sid
        ]
        assert opened_by_codex == []

    # 3. Codex `Stop` where `offer_hook_delivery` returns None and `repeated=True`
    # aborts cleanly (returns `ended=True`) without stamping a reminder for
    # already-owed updates.
    monkeypatch.setattr(
        codex_model, "offer_hook_delivery", lambda s, exp, received=True: (None, exp)
    )
    # Give `sid` its own owed update (with ref) AND a new pending comment so
    # `batches` is the sole reason `stop_continues(..., repeated=True)` enters.
    with PageTransaction(page_dir) as page:
        work = presence_model.read_work(page_dir, page.events)
        batch = delivery_model.batch_data(page_dir, page, [transferred], work=work)
        frozen2 = delivery_model.freeze_delivery([batch])["batches"][0]
    delivery_model.receive_one(frozen2, sid)
    append_carried_log_record(
        page_dir, {"kind": "comment", "author": "user", "text": "Pending on Stop."}
    )
    expected = sessions_model.session_record(sid)
    harness = service_model.page_claim(page_dir)
    assert harness is not None
    from leaf.base.harness import claim_harness

    codex_harness = claim_harness(harness)
    assert codex_harness is not None
    ended, _ = hook_transport.carry_turn(
        codex_harness,
        "Stop",
        sid,
        {"turn_id": "t-codex-2", "stop_hook_active": True},
        expected,
        started=0.0,
        unserved=[],
    )
    assert ended is True
    assert capsys.readouterr().out == ""
    with PageTransaction(page_dir) as page:
        assert delivery_model.reminded(page.events, {transferred["id"]}, sid) is False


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
    assert wake_model.wake_due(closed_claim.get("wake"), mark_closed, 1000.0) is True

    wake_model.note_woken(sid)
    after_woken = service_model.page_claim(page_dir)
    assert after_woken is not None
    assert wake_model.wake_due(after_woken.get("wake"), mark_closed, 1000.0) is False

    sessions_model.prompt_turn(sid)
    renewed = service_model.page_claim(page_dir)
    assert renewed is not None
    mark_renewed = presence_model.turn_ending(renewed)
    assert mark_renewed != mark_closed
    assert wake_model.wake_due(renewed.get("wake"), mark_renewed, 1000.0) is True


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


def test_row_publisher_backoff_retries_without_live_turn_and_never_spins(
    page_dir, monkeypatch
):
    """`RowPublisher.refresh()` drives due backoff retries even when `live_turn`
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
    monkeypatch.setattr(server_rows.time, "time", lambda: now[0])

    # Put claim into `backoff` due at 2001.0 (attempt 1).
    claim = service_model.page_claim(page_dir)
    assert claim is not None
    mark = presence_model.turn_ending(claim)
    with PageTransaction(page_dir) as page:
        page.update_wake(
            lambda _cur: {
                "ending": mark,
                "state": "backoff",
                "attempts": 1,
                "retry_at": 2001.0,
            }
        )

    publisher = server_rows.RowPublisher(page_dir, "srv-1")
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
            lambda _cur: {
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
            lambda _cur: {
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
    or closed later turn `HOOK_TIMEOUT_S` for a successor watch to take over."""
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
    closed_t2 = {**open_t2, "turn_closed": "2026-12-01T10:01:05Z"}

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
            now_monotonic=200.0 + HOOK_TIMEOUT_S + 0.1,
            live_turn=lambda: {"state": "idle"},
            prompt_dropped=lambda _t: True,
        )
        is True
    )
    # Closed later turn (`t2`) waits `HOOK_TIMEOUT_S` for Stop's successor watch.
    gate2 = session_model.WatchGate(
        interrupted=False,
        at_prompt=False,
        followed="t1",
        began_epoch=100.0,
        settled_monotonic=100.0 + HOOK_TIMEOUT_S,
    )
    assert (
        gate2.should_wake(
            closed_t2,
            [105.0],
            now_monotonic=300.0,
            live_turn=lambda: None,
            prompt_dropped=lambda _t: False,
        )
        is False
    )
    assert (
        gate2.should_wake(
            closed_t2,
            [105.0],
            now_monotonic=300.0 + HOOK_TIMEOUT_S + 0.1,
            live_turn=lambda: None,
            prompt_dropped=lambda _t: False,
        )
        is True
    )


def test_multi_page_wake_nudges_once_per_turn_ending_across_owned_pages(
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

    # If A's async nudge fails into backoff, B is not pinned `nudged` and can wake.
    callbacks[-1](1, "transport down")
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
