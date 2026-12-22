"""Page activity: what the panel says the agent is doing, read from the status
declaration, the claim and its turn, the harness's own session record and pickups,
and the served state that dates it."""

import json
import os
import time
from datetime import datetime, timedelta

from click.testing import CliRunner
from interact_support import (
    _interaction_prompt_evidence,
    _start,
    activity_reading,
    append_carried_log_record,
    claim_page,
    clock_moves_on,
    consume_pending_input,
    declare_work,
    delivered,
    end_work,
    harness_says,
    heard_next,
    inlined,
    owed,
    page_state,
    record_claim,
    response_reference,
    said,
    served_state_error,
    serving,
    state_json,
    working,
    write_handover,
    yaml_document,
)
from interact_support import declare as declare_status

from leaf.agents import delivery as delivery_model
from leaf.agents import presence as presence_model
from leaf.agents import wake as wake_model
from leaf.base import claims as claims_model
from leaf.base import harness as harness_model
from leaf.base import leases as leases_model
from leaf.base import schema as schema_model
from leaf.base import service as service_model
from leaf.base import sessions as sessions_model
from leaf.base import standing as standing_model
from leaf.base import state as cleanup_model
from leaf.base.harnesses import claude_code as claude_code_model
from leaf.commands import cli as cli_model
from leaf.commands import hooks as hooks_model
from leaf.commands import session as session_model
from leaf.log import event_log as events_model
from leaf.pages import hosting as hosting_model
from leaf.records import activity as activity_model
from leaf.records import revisioning as revisioning_model
from leaf.records import transaction as transaction_model
from leaf.records.work_state import work_state
from leaf.serving.served_state import context as read_context
from leaf.serving.served_state import page as served_page


def test_a_claimant_inside_a_turn_is_here_between_two_waits(claimed):
    """A wait that ends to wake the session leaves no lease behind, but the turn it
    reaches, or opens, takes the input, so the status keeps reading ready rather
    than telling the user the agent is away. Once the turn has closed, it is away."""
    serving(claimed, 1)
    claim = service_model.page_claim(claimed)
    assert claim is not None
    sessions_model.open_session_turn(claim["id"])
    assert page_state(claimed)["listening"] is False
    assert activity_reading(claimed)["presence"] == "here"

    sessions_model.close_session_turn(claim["id"])
    assert activity_reading(claimed)["presence"] == "away"


def test_a_session_the_next_input_wakes_reads_here(page_dir, tmp_path):
    """With no watch after its turn ended, a session is away only if the nudge the
    next input gets (`ClaudeCodeHarness.nudge`) might not start a turn. A background
    job whose daemon retired its idle worker, and the watch with it, is resumed with
    that input as its prompt. A live session takes it from its socket as a turn
    where the user's settings accept other sessions' messages; elsewhere the message
    may wait behind a dialog."""
    job = tmp_path / "job"
    job.mkdir()
    cleanup_model.write_json(job / "state.json", {"sessionId": "s1"})
    record_claim(page_dir, job=str(job), turn_closed=cleanup_model.now_iso())
    assert activity_reading(page_dir)["presence"] == "here"

    sessions = claude_code_model.claude_code_sessions()
    sessions.mkdir(exist_ok=True)
    project = tmp_path / "project"
    (project / ".git").mkdir(parents=True)
    worker = {
        "pid": os.getpid(),
        "sessionId": "s1",
        "cwd": str(project / "src"),
        "messagingSocketPath": str(tmp_path / "peer.sock"),
    }
    cleanup_model.write_json(sessions / f"{os.getpid()}.json", worker)
    cleanup_model.write_json(sessions / f"{os.getpid()}.k.key", {"peerToken": "t"})
    assert activity_reading(page_dir)["presence"] == "away"

    cleanup_model.write_json(
        claude_code_model.claude_code_config() / "settings.json",
        {"crossSessionInbound": "accept"},
    )
    assert activity_reading(page_dir)["presence"] == "here"

    # A project can narrow the user's accept, from the repository's root too.
    (project / ".claude").mkdir()
    cleanup_model.write_json(
        project / ".claude" / "settings.local.json", {"crossSessionInbound": "hold"}
    )
    assert activity_reading(page_dir)["presence"] == "away"

    # Only the user's settings grant it.
    cleanup_model.write_json(
        project / ".claude" / "settings.local.json", {"crossSessionInbound": "accept"}
    )
    cleanup_model.write_json(
        claude_code_model.claude_code_config() / "settings.json", {}
    )
    assert activity_reading(page_dir)["presence"] == "away"


def test_direct_delivery_progress_does_not_become_page_activity(claimed, capsys):
    """Delivery stays exact interaction evidence while page activity continues to
    describe the claimant's availability and independently declared work."""
    serving(claimed, 1)
    declare_work(claimed, "an old task", ts="2020-01-01T00:00:00+00:00")
    comment = append_carried_log_record(
        claimed, {"kind": "comment", "author": "user", "text": "new input"}
    )

    assert session_model.cmd_wait(claimed) == 0
    delivered(capsys)
    activity = activity_reading(claimed)
    assert activity["state"] == "running"
    assert [(item["state"], item["taken_in"]) for item in activity["answers"]] == [
        ("waiting", True)
    ]
    agent_state = state_json(claimed)
    agent_activity = agent_state["activity"]
    assert (agent_activity["presence"], agent_activity["state"]) == (
        activity["presence"],
        activity["state"],
    )
    # The agent reading names each owed answer by its record's id beside the answer;
    # the move itself is listed once.
    [move] = owed(agent_state)
    assert [item["id"] for item in agent_activity["answers"]] == [move["task"]]
    assert move["subject"] == {"kind": "thread", "id": comment["id"]}
    assert "acknowledgments" not in page_state(claimed)["browser"]
    *_, pickup = (e for e in events_model.read_events(claimed) if e["kind"] == "pickup")
    claim = service_model.page_claim(claimed)
    assert claim is not None
    assert (pickup["phase"], pickup["session"], pickup["turn"]) == (
        "opened",
        claim["id"],
        claim["turn"],
    )

    end_work(claimed)
    assert activity_reading(claimed)["state"] == "running"

    sessions_model.close_session_turn(claim["id"])
    ended = activity_reading(claimed)
    assert ended["presence"] == "away"
    assert (ended["answers"][0]["state"], ended["answers"][0]["reason"]) == (
        "stalled",
        "stopped",
    )

    lease_path = leases_model.waiter_lease_path(claimed, claim["id"])
    assert lease_path is not None
    lease = leases_model.take_wait_lease(lease_path)
    assert lease
    append_carried_log_record(
        claimed,
        {
            "kind": "reply",
            "author": "agent",
            "parent": comment["id"],
            "responds": comment["id"],
            "text": "answered",
        },
    )
    settled = activity_reading(claimed)
    assert (settled["presence"], settled["state"]) == ("here", "idle")
    assert settled["answers"] == []
    leases_model.release_lease(lease)


def _served_at(page, minutes=0):
    """The whole reading the server serves of the page `minutes` from now, held to its
    schema, so every standing these tests reach is one the schema names."""
    now = datetime.now().astimezone() + timedelta(minutes=minutes)
    events = events_model.read_events(page)
    state = served_page.read_served_page(
        read_context.read_page(page, events, now=now.isoformat())
    ).state
    assert (error := served_state_error(state)) is None, error
    return state


def _activity_at(page, minutes=0):
    """The page's activity as the server would read it `minutes` from now, read
    beside the whole reading it serves then (`_served_at`)."""
    _served_at(page, minutes)
    now = datetime.now().astimezone() + timedelta(minutes=minutes)
    return activity_reading(page, now.isoformat())


def _standing(item: dict) -> tuple:
    return item["state"], item["reason"]


def _overdue(activity: dict) -> int:
    """How many updates' tasks have stalled with the agent to act, which only the
    user's nudge moves (`standing.STRANDED`)."""
    return sum(
        item["state"] == "stalled" and item["reason"] in standing_model.STRANDED
        for item in activity["answers"]
    )


def test_a_registry_record_rewritten_in_place_is_read_again():
    """Claude Code rewrites a session's status in place, and `busy` is as long as
    `idle`, so a record is read again even where its size and modification time stay."""
    registry = claude_code_model.claude_code_sessions()
    registry.mkdir(parents=True, exist_ok=True)
    record = registry / "1.json"
    record.write_text(json.dumps({"sessionId": "s1", "status": "busy"}))
    before = record.stat()
    assert [r["status"] for r in claude_code_model.claude_code_registry()] == ["busy"]
    record.write_text(json.dumps({"sessionId": "s1", "status": "idle"}))
    os.utime(record, ns=(before.st_atime_ns, before.st_mtime_ns))
    assert [r["status"] for r in claude_code_model.claude_code_registry()] == ["idle"]


def test_claude_codes_own_record_adds_what_no_hook_sees(claimed, capsys, dead_pid):
    """Claude Code publishes each session's live status in its session registry,
    dated by its last change: `idle` (or `shell`, with a background command) once no
    turn runs, `waiting` while a turn holds a dialog open, `busy` otherwise. An
    interrupt runs no Stop hook, so an `idle` newer than everything that renewed the
    turn ends it at that moment, and a `waiting` newer than the turn's stamps is
    a dialog open now. `busy` never says a turn runs: the record keeps it across
    turn endings while background work runs. Without a word from the record the
    hook stamps answer, believed only while something renewed the turn within the
    working grace, so a delivered move no Stop closed cannot read working forever."""
    serving(claimed, 1)
    revisioning_model.activate_source(claimed)
    comment = append_carried_log_record(
        claimed, {"kind": "comment", "author": "user", "text": "Tighten the lede."}
    )
    hooks_model.cmd_hook(
        "claude-code", {"hook_event_name": "UserPromptSubmit", "session_id": "s1"}
    )
    context = json.loads(capsys.readouterr().out)["hookSpecificOutput"][
        "additionalContext"
    ]
    assert inlined(context)["acknowledge"] is None

    # The stamps answer, and nothing renews this turn past the grace; `busy` keeps
    # the page working but holds no move in the turn, and a record whose process
    # is gone changes nothing.
    harness_says("busy")
    harness_says("waiting", pid=dead_pid)
    assert _activity_at(claimed)["state"] == "running"
    unrenewed = _activity_at(claimed, 16)
    assert _standing(unrenewed["answers"][0]) == ("stalled", "quiet")

    # A dialog in the terminal is observed work the page announces, and holds the
    # turn on the user's answer there.
    harness_says("waiting")
    waiting = _activity_at(claimed)
    assert (
        waiting["state"],
        waiting["reason"],
        waiting["intervention"],
        waiting["observed_kind"],
    ) == ("running", None, "terminal", "terminal")
    assert _standing(waiting["answers"][0]) == ("waiting", "terminal")

    # Escape: the turn ended with no Stop hook, and the move it held reads Turn
    # ended at once, whether or not a command the turn ran goes on.
    for idle in ("shell", "idle"):
        harness_says(idle)
        claim_record = service_model.page_claim(claimed)
        assert claim_record is not None
        assert claim_record["turn_closed"] is None
        assert _standing(_activity_at(claimed)["answers"][0]) == (
            "stalled",
            "stopped",
        )

    # The next prompt renews the turn the interrupt left open, and the move it
    # holds is handled in it again.
    harness_says("busy")
    hooks_model.cmd_hook(
        "claude-code", {"hook_event_name": "UserPromptSubmit", "session_id": "s1"}
    )
    capsys.readouterr()
    renewed = _activity_at(claimed)
    assert renewed["state"] == "running"
    assert [(item["state"], item["taken_in"]) for item in renewed["answers"]] == [
        ("waiting", True)
    ]

    # A start the agent writes after that renews the turn, and the move it starts
    # stands through the next interrupt: the agent's word stands until it says
    # otherwise.
    harness_says("idle", ago=5)
    assert _start(claimed, comment["id"], "Cutting the lede").exit_code == 0
    assert _activity_at(claimed)["counts"]["running"] == 1

    # A dialog over work the turn has started holds that work, too, on the user's
    # answer in the terminal.
    harness_says("waiting")
    assert _standing(_activity_at(claimed)["answers"][0]) == (
        "running",
        "terminal",
    )
    harness_says("idle")
    ended = _activity_at(claimed)
    assert (
        ended["presence"],
        ended["state"],
        ended["reason"],
        ended["intervention"],
    ) == ("away", "running", None, None)
    assert _standing(ended["answers"][0]) == ("running", None)

    # A status the harness has no word on is no reading at all.
    harness_says("compacting")
    assert claude_code_model.ClaudeCodeHarness("s1", "Claude").live_turn() is None


def test_a_coordinators_workers_keep_its_page_working(claimed, capsys):
    """Claude Code's record stays `busy` after a turn ends while the background
    subagents it left run. Until the record leaves `busy`, the page reads working,
    in the agent's last line, with the background observed beside it. The start's
    line stands once they end, a command alone being no observed work, and after a
    turn closes with nothing running: the agent's word stands until it says
    otherwise, and each later prompt lists the item it marked running."""
    serving(claimed, 1)
    revisioning_model.activate_source(claimed)
    comment = append_carried_log_record(
        claimed, {"kind": "comment", "author": "user", "text": "Compare the layouts."}
    )
    hooks_model.cmd_hook(
        "claude-code", {"hook_event_name": "UserPromptSubmit", "session_id": "s1"}
    )
    consume_pending_input("s1")
    follow_up = append_carried_log_record(
        claimed,
        {
            "kind": "reply",
            "author": "user",
            "parent": comment["id"],
            "text": "Keep the wide one in.",
        },
    )
    hooks_model.cmd_hook(
        "claude-code", {"hook_event_name": "UserPromptSubmit", "session_id": "s1"}
    )
    consume_pending_input("s1")
    harness_says("busy")
    assert (
        _start(claimed, comment["id"], "Workers are comparing layouts").exit_code == 0
    )
    prompt = {"hook_event_name": "UserPromptSubmit", "session_id": "s1"}
    stop = {"hook_event_name": "Stop", "session_id": "s1", "stop_hook_active": False}
    worker = {"id": "w1", "type": "subagent", "status": "running"}
    hooks_model.cmd_hook("claude-code", {**stop, "background_tasks": [worker]})
    capsys.readouterr()
    claim_record_2 = service_model.page_claim(claimed)
    assert claim_record_2 is not None
    assert claim_record_2["turn_closed"] is not None

    # While the session works in the background, the start's line stands, with
    # the step beside it.
    for minutes in (0, 10):
        ending = _activity_at(claimed, minutes)
        assert (
            ending["state"],
            ending["reason"],
            ending["detail"],
            ending["observed"],
        ) == (
            "running",
            None,
            "Workers are comparing layouts",
            activity_model.BACKGROUND_DETAIL,
        )
        # One reply answers both messages, so the one the ended turn took in beside
        # the started one waits with it and does not read stopped.
        assert {
            item["id"]: _standing(item)
            for item in _served_at(claimed, minutes)["workflows"]
        } == {comment["id"]: ("running", None), follow_up["id"]: ("waiting", None)}

    # The workers end and a command the turn left runs on: the start's line
    # stands, with nothing observed beside it.
    harness_says("shell")
    command = _activity_at(claimed, 10)
    assert (command["state"], command["detail"], command["observed"]) == (
        "running",
        "Workers are comparing layouts",
        "",
    )

    # The command's report opens a turn, which closes with nothing left running.
    harness_says("busy")
    hooks_model.cmd_hook("claude-code", prompt)
    hooks_model.cmd_hook("claude-code", {**stop, "background_tasks": []})
    capsys.readouterr()
    harness_says("idle")
    ended = _activity_at(claimed, 10)
    assert (
        ended["presence"],
        ended["state"],
        ended["detail"],
        ended["observed"],
    ) == ("away", "running", "Workers are comparing layouts", "")

    # A later turn's prompt names the follow-up as owed: the start on the first
    # message doesn't hold the newer one the thread's answer is addressed to.
    hooks_model.cmd_hook("claude-code", prompt)
    said = capsys.readouterr().out
    assert "user update with no answer" in said and follow_up["id"] in said
    harness_says("busy")
    [owed] = _activity_at(claimed, 10)["answers"]
    assert (owed["state"], owed["reason"]) == ("waiting", None)


def test_a_turn_claude_code_runs_reads_working_over_unstarted_to_dos(claimed):
    """Claude Code's record says `busy` of every turn it runs, so the page reads
    working while one runs, in Leaf's word until the agent starts an item: a task
    the agent opened and hasn't started doesn't make the page say the agent awaits
    the user, though the watch takes input all the while. The working grace ages
    only the stamps, so a long turn reads working past it. Once the turn ends, the
    page awaits the user."""
    serving(claimed, 1)
    revisioning_model.activate_source(claimed)
    sessions_model.open_session_turn("s1")
    harness_says("busy")
    opened = CliRunner().invoke(
        cli_model.cli, ["task", "create", str(claimed), "page", "--title", "Fit S"]
    )
    assert opened.exit_code == 0, opened.output
    lease_path = leases_model.waiter_lease_path(claimed, "s1")
    assert lease_path is not None
    lease = leases_model.take_wait_lease(lease_path)
    assert lease
    try:
        for minutes in (0, 20):
            running = _activity_at(claimed, minutes)
            assert (
                running["state"],
                running["detail"],
                running["observed_kind"],
                [own_task["start"] for own_task in running["own_tasks"]],
            ) == ("running", "", "working", [None])

        sessions_model.close_session_turn("s1")
        harness_says("idle")
        awaiting = _activity_at(claimed)
        assert (awaiting["presence"], awaiting["state"]) == ("here", "waiting")
    finally:
        leases_model.release_lease(lease)


def test_a_woken_session_reads_working_from_its_waking(claimed):
    """Claude Code calls a session busy as a comment wakes it, before any hook has
    opened the turn, so Leaf's record still says the last turn ended long ago. The page
    dates its Working by the waking, not by that ending, and doesn't call the new turn
    background work."""
    serving(claimed, 1)
    revisioning_model.activate_source(claimed)
    now = datetime.now().astimezone()
    record_claim(
        claimed,
        turn_opened=(now - timedelta(minutes=50)).isoformat(),
        turn_closed=(now - timedelta(minutes=46)).isoformat(),
    )
    harness_says("busy", ago=2)
    woken = _activity_at(claimed)
    assert (woken["state"], woken["observed_kind"], woken["observed"]) == (
        "running",
        "working",
        "",
    )
    assert now - datetime.fromisoformat(woken["ts"]) < timedelta(minutes=1)


def test_taking_the_page_ends_what_another_session_had_in_hand(claimed, monkeypatch):
    """A session dies at work and another takes the page. The dead session's line
    doesn't come back as what the page's agent is doing: the task it had in hand reads
    stopped, and is the new holder's to take up. A session that writes a line while
    another holds the page is a helper at work, which that holder publishing its claim
    again, as a prompt after a restart does, leaves standing."""
    serving(claimed, 1)
    revisioning_model.activate_source(claimed)
    working(claimed, "Reading the parser")
    assert _activity_at(claimed)["detail"] == "Reading the parser"
    sessions_model.end_session("s1")
    assert _activity_at(claimed)["presence"] == "gone"

    monkeypatch.setenv("CLAUDE_CODE_SESSION_ID", "s2")
    claim_page(claimed)
    taken = _activity_at(claimed)
    assert (taken["state"], taken["detail"]) == ("waiting", "")
    [left] = activity_model.due_own_tasks({"activity": taken})
    assert _standing(left) == ("stalled", "stopped")

    declare_work(claimed, "Checking the figures", session="s3")
    claim_page(claimed)
    helped = _activity_at(claimed)
    assert (helped["state"], helped["detail"]) == ("running", "Checking the figures")
    [unheard] = _activity_at(claimed, 16)["own_tasks"]
    assert _standing(unheard) == ("stalled", "quiet")


def test_a_turn_gone_silent_over_a_comment_does_not_await_the_user(page_dir):
    """Codex took a comment into its turn and has said nothing for longer than the
    working grace. Nothing shows the turn ended, so the page says how long it has been
    silent rather than that the agent awaits the user, though its adapter would take
    the next comment."""
    serving(page_dir, 1)
    revisioning_model.activate_source(page_dir)
    opened = (datetime.now().astimezone() - timedelta(minutes=20)).isoformat()
    comment = append_carried_log_record(
        page_dir,
        {"kind": "comment", "author": "user", "text": "Rework this", "ts": opened},
    )
    record_claim(page_dir, harness="codex", id="c1", agent="Codex", turn_opened=opened)
    with transaction_model.PageTransaction(page_dir) as page:
        delivery_model.record_pickup(page, [comment], session="c1", turn="turn-1")
    path = leases_model.waiter_lease_path(page_dir, "c1")
    assert path is not None
    lease = leases_model.take_wait_lease(path)
    try:
        silent = _activity_at(page_dir)
    finally:
        leases_model.release_lease(lease)
    assert (silent["presence"], silent["state"], silent["reason"]) == (
        "here",
        "stalled",
        "quiet",
    )
    assert datetime.fromisoformat(silent["ts"]) == datetime.fromisoformat(opened)


def test_away_asks_for_a_nudge_only_once_input_is_overdue(claimed, capsys):
    """With nothing taking input, a comment that has only just arrived is the
    session's next turn to take, and Leaf messages a Claude Code session as it
    arrives. The page asks the user to nudge the agent (`intervention` `"nudge"`) only
    once an owed move has stalled with the agent to act: one still unpicked past the
    pickup grace, or one a turn picked up and ended without answering."""
    serving(claimed, 1)
    revisioning_model.activate_source(claimed)

    def turn_ends():
        # The first Stop refuses to end the turn over the page's debts; the
        # repeated one lets it end.
        for repeated in (False, True):
            hooks_model.cmd_hook(
                "claude-code",
                {
                    "hook_event_name": "Stop",
                    "session_id": "s1",
                    "stop_hook_active": repeated,
                },
            )
        capsys.readouterr()

    consume_pending_input("s1")

    turn_ends()
    assert _activity_at(claimed, 3)["presence"] == "away"
    assert _overdue(_activity_at(claimed, 3)) == 0

    append_carried_log_record(
        claimed, {"kind": "comment", "author": "user", "text": "Still there?"}
    )
    fresh, late = _activity_at(claimed), _activity_at(claimed, 3)
    assert (fresh["presence"], _overdue(fresh), fresh["intervention"]) == (
        "away",
        0,
        None,
    )
    assert (late["presence"], _overdue(late), late["state"], late["intervention"]) == (
        "away",
        1,
        "stalled",
        "nudge",
    )
    # Claude Code writes no handover, so the ended turn is when it was last there.
    closed = service_model.page_claim(claimed)
    assert closed is not None and late["ts"] is not None
    assert datetime.fromisoformat(late["ts"]) == datetime.fromisoformat(
        closed["turn_closed"]
    )

    # Picked up by the next turn. A long, silent step past the working grace
    # leaves nothing to say the turn ended, so it asks for no nudge; the turn
    # ending without answering does.
    hooks_model.cmd_hook(
        "claude-code", {"hook_event_name": "UserPromptSubmit", "session_id": "s1"}
    )
    capsys.readouterr()
    consume_pending_input("s1")
    assert _overdue(_activity_at(claimed)) == 0
    assert _overdue(_activity_at(claimed, 16)) == 0
    turn_ends()
    stranded = _activity_at(claimed)
    assert (stranded["presence"], _overdue(stranded), stranded["intervention"]) == (
        "away",
        1,
        "nudge",
    )


def test_a_dialog_waiting_on_the_user_outlasts_the_working_grace():
    """A dialog in the agent's own window renews nothing until the user answers it,
    so the harness's word that one is open holds the turn however long ago its
    stamps were last renewed."""
    now = datetime.now().astimezone()
    old = (now - timedelta(minutes=30)).isoformat()
    present = {
        "handover": {"ts": old},
        "listening": True,
        "unanswered_wake": None,
        "session_alive": True,
        "live_turn": {"state": "terminal", "since": old},
        "claim_session": "session-1",
        "turn": "turn-1",
        "cursor": 0,
        "turn_opened": old,
        "turn_closed": None,
        "turn_takes_input": False,
        "input_reaches": True,
    }
    voice = {"author": "agent", "agent": "Agent", "session": "session-1"}
    events = [
        {
            "kind": "task",
            "id": "t1",
            "seq": 1,
            "ts": old,
            "subject": {"kind": "page"},
            "title": "Revise the page",
            **voice,
        },
        {
            "kind": "start",
            "id": "s1",
            "seq": 2,
            "ts": old,
            "item": "t1",
            "text": "Revising",
            "turn": "turn-1",
            **voice,
        },
    ]
    waiting = work_state(events, None, None, present, now.isoformat()).activity
    assert (
        waiting["state"],
        waiting["reason"],
        waiting["intervention"],
        waiting["observed_kind"],
    ) == (
        "running",
        None,
        "terminal",
        activity_model.TERMINAL,
    )


def test_queued_input_does_not_hide_fresh_work(claimed):
    serving(claimed, 1)
    working(claimed, "Revising the heading")
    comment = append_carried_log_record(
        claimed, {"kind": "comment", "author": "user", "text": "One more note"}
    )
    with transaction_model.PageTransaction(claimed) as transaction:
        delivery_model.record_pickup(transaction, [comment], phase="queued")

    activity = activity_reading(claimed)
    assert (activity["state"], activity["detail"]) == (
        "running",
        "Revising the heading",
    )
    # An owed answer counts once: no turn has taken this one in, so it is no second
    # answer among those waiting.
    assert activity["counts"] == {
        "running": 0,
        "waiting": 0,
        "stalled": 0,
        "undelivered": 1,
    }
    [owed_move] = activity["answers"]
    assert (owed_move["state"], owed_move["taken_in"], owed_move["queued"]) == (
        "waiting",
        False,
        True,
    )


def test_newer_pending_input_does_not_reclassify_page_work(claimed):
    serving(claimed, 1)
    working(claimed, "Revising the heading")

    append_carried_log_record(
        claimed, {"kind": "comment", "author": "user", "text": "One more note"}
    )

    activity = activity_reading(claimed)
    assert (activity["state"], activity["detail"]) == (
        "running",
        "Revising the heading",
    )
    assert activity["counts"]["undelivered"] == 1
    [owed_move] = activity["answers"]
    assert (owed_move["state"], owed_move["taken_in"], owed_move["queued"]) == (
        "waiting",
        False,
        False,
    )


def test_unheld_activity_drops_interaction_claims_from_the_same_reading(
    page_dir, monkeypatch
):
    """One held decision governs both the page and its interaction receipts."""
    serving(page_dir, 1)
    claim_page(page_dir)
    comment = append_carried_log_record(
        page_dir, {"kind": "comment", "author": "user", "text": "new input"}
    )
    claimed = _start(page_dir, comment["id"], "reading it")
    assert claimed.exit_code == 0, claimed.output
    followup = append_carried_log_record(
        page_dir,
        {
            "kind": "reply",
            "author": "user",
            "parent": comment["id"],
            "text": "one more detail",
        },
    )
    assert [
        (workflow["input"], workflow["state"])
        for workflow in page_state(page_dir)["workflows"]
    ] == [(comment["id"], "running"), (followup["id"], "waiting")]
    claims_model.remove_claim(claims_model.claim_path(page_dir))
    assert page_state(page_dir)["activity"]["presence"] == "gone"
    monkeypatch.setattr(
        read_context,
        "now_iso",
        lambda: (datetime.now().astimezone() + timedelta(minutes=20)).isoformat(),
    )

    state = page_state(page_dir)
    assert state["activity"]["presence"] == "gone"
    # Nothing in hand, each update reads from its delivery alone: unpicked past
    # the pickup grace.
    assert {
        item["input"]: (item["state"], item["reason"], item["taken_in"])
        for item in state["workflows"]
    } == {
        comment["id"]: ("stalled", "undelivered", False),
        followup["id"]: ("stalled", "undelivered", False),
    }
    # One answer is owed for the two, and its update hasn't stopped: it still awaits
    # delivery, and counts there alone.
    assert state["activity"]["counts"] == {
        "running": 0,
        "waiting": 0,
        "stalled": 0,
        "undelivered": 1,
    }
    assert all(
        (workflow["agent"], workflow["detail"]) == (None, None)
        for workflow in state["workflows"]
    )


def test_the_state_payload_carries_the_clock_its_timestamps_were_written_by(page_dir):
    """Every ts a seat dates is written here, while the user's `Date.now()` is
    another machine's opinion. The payload states the writer's clock so the reading is
    made against that one; without it a skewed laptop misreads every age on the page,
    in one direction and with nothing to give it away."""
    state = served_page.read_served_page(read_context.read_page(page_dir, [])).state
    written = datetime.fromisoformat(state["now"])
    assert abs((datetime.now().astimezone() - written).total_seconds()) < 60


def test_the_state_payload_says_when_it_was_taken(page_dir):
    """Two answers can cross on the wire, and nothing the log orders tells them apart
    when neither carries a new event. Each says when the server took it, so a tab
    keeps the later one whichever lands last."""
    first = served_page.read_served_page(read_context.read_page(page_dir, [])).state
    second = served_page.read_served_page(read_context.read_page(page_dir, [])).state
    assert first["taken"] < second["taken"]
    assert abs(time.time() - second["taken"]) < 60


def test_waiting_written_over_an_unanswered_move_names_it(claimed, snapshot):
    """`leaf page claim` (and `leaf server start`) activates source, returns the
    handoff summary (`on_user`, `on_agent`, `source_error`), and notes
    unanswered user updates so serving or claiming cannot pass for answering
    them. Once answered, the note clears."""
    append_carried_log_record(
        claimed, {"kind": "comment", "author": "user", "text": "hi"}
    )
    comment = events_model.read_events(claimed)[0]["id"]
    handoff = ["page", "claim", str(claimed)]

    early = CliRunner().invoke(cli_model.cli, handoff)
    assert early.exit_code == 0, early.output
    early_body = said(early.stdout)
    assert early_body["session"] == "s1"
    assert (
        early_body["on_user"],
        early_body["on_agent"],
        early_body["source_error"],
    ) == (
        0,
        1,
        None,
    )
    assert "findings" not in early_body
    assert heard_next() == [
        "Leaf's note on `leaf page claim`: 1 user update with no answer (`leaf "
        "thread reply <answer.ref>` with the `answer.ref` that `leaf wait "
        f"{claimed}` delivers for {comment}); serving or claiming the page does not "
        "answer them"
    ]

    replied = CliRunner().invoke(
        cli_model.cli,
        [
            "thread",
            "reply",
            "--done",
            response_reference(claimed, comment),
            "--text",
            "ok",
        ],
    )
    assert replied.exit_code == 0, replied.output
    settled = CliRunner().invoke(cli_model.cli, handoff)
    assert settled.stderr == ""
    settled_body = said(settled.stdout)
    assert "findings" not in settled_body
    assert heard_next() == []
    assert (
        settled_body["on_user"],
        settled_body["on_agent"],
        settled_body["source_error"],
    ) == (0, 0, None)
    snapshot.check(
        yaml_document(
            "Claiming a page names unanswered work until the reply settles it.",
            _interaction_prompt_evidence(
                claimed,
                {
                    moment: {
                        "exit": result.exit_code,
                        "status": said(result.stdout),
                    }
                    for moment, result in (
                        ("before reply", early),
                        ("after reply", settled),
                    )
                },
            ),
        )
    )

    # Handing off an already-open page appends no `handover` and preserves active starts.
    events_before = events_model.read_events(claimed)
    again = CliRunner().invoke(cli_model.cli, handoff)
    assert again.exit_code == 0, again.output
    assert events_model.read_events(claimed) == events_before

    # A page with an On Me question and an invalid saved edit surfaces both in
    # the handoff summary fields.
    append_carried_log_record(
        claimed,
        {
            "kind": "comment",
            "author": "agent",
            "title": "Decision",
            "text": "Pick one.",
            "question": True,
        },
    )
    (claimed / "index.html").write_text(
        "<html><body><lf-unknown></lf-unknown></body></html>"
    )
    broken = CliRunner().invoke(cli_model.cli, handoff)
    assert broken.exit_code == 0, broken.output
    broken_body = json.loads(broken.stdout)
    assert broken_body["on_user"] == 1
    assert broken_body["on_agent"] == 0
    assert broken_body["source_error"] is not None


def test_server_start_hands_off_session_pages_and_leaves_persistent_alone(
    claimed, monkeypatch
):
    """Session `leaf server start` folds in page handoff without clearing active
    starts; `--lifetime persistent` neither claims the page nor notes unanswered
    updates."""
    monkeypatch.setattr(
        hosting_model,
        "start_page",
        lambda directory, host, persistent, **_options: hosting_model.PageStart(
            "http://127.0.0.1:1/",
            service_model.page_claim(directory),
            directory,
            True,
        ),
    )
    runner = CliRunner()
    own_task = json.loads(
        runner.invoke(
            cli_model.cli, ["task", "create", str(claimed), "page", "--title", "Ship"]
        ).stdout
    )
    assert (
        runner.invoke(
            cli_model.cli,
            [
                "task",
                "status",
                str(claimed),
                own_task["id"],
                "running",
                "--text",
                "Going",
            ],
        ).exit_code
        == 0
    )
    events_before = events_model.read_events(claimed)
    started = runner.invoke(cli_model.cli, ["server", "start", str(claimed)])
    assert started.exit_code == 0, started.output
    body = json.loads(started.stdout)
    assert (body["url"], body["on_user"], body["on_agent"], body["source_error"]) == (
        "http://127.0.0.1:1/",
        0,
        1,
        None,
    )
    assert events_model.read_events(claimed) == events_before
    assert page_state(claimed)["activity"]["detail"] == "Going"
    assert heard_next() == []

    assert "next" not in body

    # A page served before it is written has no source to be wrong, so the start asks
    # only that the user get the URL.
    source = claimed / "index.html"
    markup = source.read_text()
    source.unlink()
    unwritten = runner.invoke(cli_model.cli, ["server", "start", str(claimed)])
    assert unwritten.exit_code == 0, unwritten.output
    unwritten_body = json.loads(unwritten.stdout)
    assert unwritten_body["source_error"] is None
    assert "Write the URL out for the user" in unwritten_body["next"]
    source.write_text(markup)

    # A persistent server skips handoff notes, both for `--lifetime persistent`
    # and for a bare-shell serve with no session.
    append_carried_log_record(
        claimed, {"kind": "comment", "author": "user", "text": "Check this"}
    )
    persistent = runner.invoke(
        cli_model.cli, ["server", "start", "--lifetime", "persistent", str(claimed)]
    )
    assert persistent.exit_code == 0, persistent.output
    persistent_body = json.loads(persistent.stdout)
    assert "on_user" not in persistent_body and "findings" not in persistent_body
    assert heard_next() == []

    for name in harness_model.IDENTITY_VARIABLES:
        monkeypatch.delenv(name, raising=False)
    bare = runner.invoke(cli_model.cli, ["server", "start", str(claimed)])
    assert bare.exit_code == 0, bare.output
    bare_body = json.loads(bare.stdout)
    assert "on_user" not in bare_body and "findings" not in bare_body


def test_a_comment_a_finished_wake_did_not_bring_reads_as_unanswered(claimed):
    """Leaf wakes Claude Code for a comment, and Claude goes idle again without the
    comment, as while Leaf's hooks fail. The page doesn't say that Claude awaits, though
    a watch runs, and an error the page logs afterward changes nothing. While the wake
    is on its way, once Claude takes the comment in, and as soon as a turn of Leaf's
    opens, it does."""
    serving(claimed, 1)
    revisioning_model.activate_source(claimed)
    claim = service_model.page_claim(claimed)
    assert claim is not None
    lease_path = leases_model.waiter_lease_path(claimed, claim["id"])
    assert lease_path is not None
    lease = leases_model.take_wait_lease(lease_path)
    assert lease
    try:
        harness_says("idle")
        comment = append_carried_log_record(
            claimed, {"kind": "comment", "author": "user", "text": "Shorten this"}
        )
        clock_moves_on()
        wake_model.note_woken("s1")
        assert activity_reading(claimed)["presence"] == "here"

        clock_moves_on()
        harness_says("idle")
        assert activity_reading(claimed)["presence"] == "away"
        append_carried_log_record(
            claimed, {"kind": "error", "author": "page", "text": "a widget threw"}
        )
        assert activity_reading(claimed)["presence"] == "away"
        assert _activity_at(claimed, 3)["intervention"] == "nudge"

        with transaction_model.PageTransaction(claimed) as page:
            delivery_model.record_pickup(page, [comment], phase="opened")
        assert activity_reading(claimed)["presence"] == "here"

        append_carried_log_record(
            claimed, {"kind": "comment", "author": "user", "text": "And this"}
        )
        clock_moves_on()
        wake_model.note_woken("s1")
        clock_moves_on()
        harness_says("idle")
        assert activity_reading(claimed)["presence"] == "away"
        clock_moves_on()
        sessions_model.prompt_turn("s1")
        assert activity_reading(claimed)["presence"] == "here"
    finally:
        leases_model.release_lease(lease)


def test_state_reports_whether_the_owning_session_still_exists(claimed, dead_pid):
    """The status's one hard fact: a claim outlives its session, the owning pid
    doesn't."""
    assert page_state(claimed)["session_alive"] is True
    record_claim(claimed, pid=dead_pid)
    assert page_state(claimed)["session_alive"] is False


def test_a_process_free_publication_keeps_input_without_claimant_facts(claimed):
    """Captured host delivery retains the log but cannot publish a sleeping process."""
    comment = append_carried_log_record(
        claimed, {"kind": "comment", "author": "user", "text": "Keep this input"}
    )
    claim = service_model.page_claim(claimed)
    assert claim is not None
    lease_path_7 = leases_model.waiter_lease_path(claimed, claim["id"])
    assert lease_path_7 is not None
    assert claim is not None
    lease = leases_model.take_wait_lease(lease_path_7)
    assert lease
    try:
        live = presence_model.presence(claimed, [comment])
        assert live["listening"]
        assert claim is not None
        assert live["claim_session"] == claim["id"]
        captured = presence_model.presence(claimed, [comment], process=False)
        assert captured["cursor"] == live["cursor"]
        assert captured["user_unacknowledged"] == live["user_unacknowledged"] == 1
        assert captured["handover"] == {}
        assert captured["agent"] == schema_model.UNNAMED_AGENT
        assert not captured["listening"]
        for field in (
            "session_alive",
            "live_turn",
            "claim_session",
            "session_name",
            "turn",
            "turn_closed",
            "turn_opened",
            "session_cwd",
        ):
            assert captured[field] is None
        assert not captured["turn_takes_input"]
    finally:
        leases_model.release_lease(lease)


def test_the_activity_a_claim_its_turn_and_their_silence_come_to(
    page_dir, dead_pid, monkeypatch
):
    """The status may claim no more than the page directory can prove. A watch that
    has stopped must read differently from a watch with nothing to report, and a page
    nothing is behind differently from either, without reading as a fault: a
    persistent page spends the night that way. This walks one page through each
    declaration, claim and turn the status tells apart; what each reading says is
    `tests/runtime/activity-words.test.mjs`'s."""
    d = page_dir
    # Leaf brings the session its input, though no hook has run to say so.
    claude = "leaf.base.harnesses.claude_code.ClaudeCodeHarness"
    monkeypatch.setattr(f"{claude}.input_reaches", lambda harness: True)
    append_carried_log_record(
        d, {"kind": "comment", "author": "user", "revision": 1, "text": "Comment 0."}
    )

    def declare(
        state,
        detail="",
        *,
        agent="Claude",
        quiet_for=0,
        turn_ended=None,
        session_pid=None,
        claimed=True,
    ):
        """`quiet_for` ages the declaration; `turn_ended` says how long ago the Stop
        hook watched the turn behind it end. Separate seconds, because the case the
        second exists for is a start that is not old at all. `working` is a start on
        the page's own task, in the claimant's voice, with a `waiting` status of the
        same age beside it; anything else ends that task and writes the status. The
        answer is the page's agent and activity once they are written."""
        ts = datetime.now().astimezone() - timedelta(seconds=quiet_for)
        end_work(d)
        if claimed:
            record_claim(
                d,
                id="s",
                pid=session_pid or os.getpid(),
                agent=agent,
                turn_closed=None
                if turn_ended is None
                else (
                    datetime.now().astimezone() - timedelta(seconds=turn_ended)
                ).isoformat(timespec="seconds"),
            )
        else:
            claims_model.CLAIM.remove(claims_model.claim_path(d))
        declare_status(d, ts=ts.isoformat(timespec="seconds"))
        if state == "working":
            declare_work(
                d,
                detail,
                ts=ts.isoformat(timespec="seconds"),
                **({"session": "s"} if claimed else {}),
            )
        state = page_state(d)
        return state["agent"], state["activity"]

    def minutes_old(activity):
        return round(
            (datetime.now().astimezone() - datetime.fromisoformat(activity["ts"]))
            / timedelta(minutes=1)
        )

    def owed_moves():
        """The updates' tasks as activity reads them, with what only Python holds:
        whether a harness queue has each, and whether the claimant's running turn
        took it in."""
        return [
            (item["queued"], item["handling"])
            for item in activity_reading(d)["answers"]
        ]

    agent, activity = declare("working", "revising the plan")
    assert (agent, activity["state"], activity["detail"]) == (
        "Claude",
        "running",
        "revising the plan",
    )
    assert activity["counts"]["undelivered"] == 1
    assert owed_moves() == [(False, False)]
    # A claim still believed but minutes old is dated by its own word.
    _, activity = declare("working", "revising the plan", quiet_for=5 * 60)
    assert (activity["state"], minutes_old(activity)) == ("running", 5)

    [first_comment] = [
        event for event in events_model.read_events(d) if event["kind"] == "comment"
    ]
    with transaction_model.PageTransaction(d) as transaction:
        delivery_model.record_pickup(transaction, [first_comment], phase="queued")
    _, activity = declare("working", "revising the plan")
    assert activity["state"] == "running"
    assert activity["counts"]["undelivered"] == 1
    assert owed_moves() == [(True, False)]

    # Picked up into the claimant's open turn before the agent has said anything: the
    # page is working, on the comment the turn picked up.
    with transaction_model.PageTransaction(d) as transaction:
        delivery_model.record_pickup(
            transaction, [first_comment], phase="opened", session="s", turn="turn-1"
        )
    # Fresh page work keeps its own sentence beside the comment the turn picked up.
    _, activity = declare("working", "revising the plan")
    assert (activity["state"], activity["detail"]) == ("running", "revising the plan")
    assert activity["counts"]["undelivered"] == 0
    assert owed_moves() == [(False, True)]
    _, activity = declare("open")
    assert (activity["state"], activity["detail"]) == ("running", "")
    assert owed_moves() == [(False, True)]

    append_carried_log_record(
        d,
        {
            "kind": "reply",
            "author": "agent",
            "parent": first_comment["id"],
            "responds": first_comment["id"],
            "text": "Handled before the next turn.",
        },
    )
    lease_path_8 = leases_model.waiter_lease_path(d, "s")
    assert lease_path_8 is not None
    lease = leases_model.take_wait_lease(lease_path_8)
    assert lease
    try:
        declare("working", "revising the plan")
        append_carried_log_record(
            d, {"kind": "comment", "author": "user", "text": "A later update."}
        )
        # A newer user input keeps its own pending delivery while the page's fresh
        # work declaration continues to describe what the agent is doing overall.
        activity = activity_reading(d)
        assert (activity["state"], activity["detail"]) == (
            "running",
            "revising the plan",
        )
        assert activity["counts"]["undelivered"] == 1

        # The claimant's own start stands however long ago it was said, dated by its
        # word: it goes neither quiet in its turn nor stops as the turn ends, and a
        # live watcher doesn't turn it into an invitation.
        _, activity = declare("working", "revising the plan", quiet_for=20 * 60)
        assert (
            activity["presence"],
            activity["state"],
            activity["reason"],
            minutes_old(activity),
        ) == ("here", "running", None, 20)
        assert activity["detail"] == "revising the plan"
        for quiet_for in (6 * 60, 60):
            _, activity = declare(
                "working", "revising the plan", quiet_for=quiet_for, turn_ended=30
            )
            assert (
                activity["presence"],
                activity["state"],
                activity["reason"],
                minutes_old(activity),
            ) == ("here", "running", None, round(quiet_for / 60))

        # Waiting on the user, with input on its way.
        _, activity = declare("open")
        assert (activity["presence"], activity["state"], activity["detail"]) == (
            "here",
            "waiting",
            "",
        )
        assert activity["counts"]["undelivered"] == 1
    finally:
        leases_model.release_lease(lease)

    # No watcher, but Claude checked in moments ago, so it is between turns; and with
    # nobody listening and the turn over, an update that has only just arrived still
    # reads away, since the session's next turn takes it.
    _, activity = declare("open")
    assert (activity["presence"], activity["state"], activity["intervention"]) == (
        "away",
        "waiting",
        None,
    )
    # Between turns, the agent's word that it is at work stands.
    _, activity = declare(
        "working", "running the migration", quiet_for=6 * 60, turn_ended=5 * 60
    )
    assert (
        activity["presence"],
        activity["state"],
        activity["reason"],
        activity["intervention"],
    ) == ("away", "running", None, None)

    # Once an update has waited past the pickup grace with nothing to carry it and
    # nothing in hand, the remedy is the user's, dated since nobody has been there.
    append_carried_log_record(
        d,
        {
            "kind": "comment",
            "author": "user",
            "text": "Still there?",
            "ts": (datetime.now().astimezone() - timedelta(minutes=3)).isoformat(
                timespec="seconds"
            ),
        },
    )
    _, activity = declare("open", quiet_for=6 * 60, turn_ended=5 * 60)
    assert (
        activity["presence"],
        activity["state"],
        activity["reason"],
        activity["intervention"],
        minutes_old(activity),
    ) == ("away", "stalled", "undelivered", "nudge", 5)
    assert _overdue(activity_reading(d)) == 1

    # Claude's own status gets a far longer rope: with no turn closed, the same
    # silence is just a long turn.
    _, activity = declare("working", "running the migration", quiet_for=10 * 60)
    assert activity["state"] == "running"

    # A dead session needs no timeout: the owning pid is gone, so the claim it left has
    # nothing behind it however lately it was written.
    _, activity = declare("working", "running the migration", session_pid=dead_pid)
    assert activity["presence"] == "gone"

    # Nothing holds the page (never claimed, or claim dropped with no live waiter):
    # even a start written moments ago reads gone immediately, with no active detail.
    agent, activity = declare("working", "running the migration", claimed=False)
    assert (agent, activity["presence"], activity["detail"]) == (
        "Agent",
        "gone",
        "",
    )

    agent, activity = declare("working", "revising the plan", agent="Codex")
    assert (agent, activity["state"]) == ("Codex", "running")


def test_an_ended_pickup_keeps_the_invitation_the_agent_declared(page_dir):
    """A comment a turn picked up and ended without answering is still owed, but it is
    on its way to nobody, so a `waiting` the agent writes after the turn reads as its
    request to the user rather than as input it is listening for."""
    comment = append_carried_log_record(
        page_dir,
        {"kind": "comment", "author": "user", "revision": 1, "text": "Comment 0."},
    )
    claim = record_claim(page_dir, id="s", pid=os.getpid(), agent="Claude")
    lease_path_9 = leases_model.waiter_lease_path(page_dir, "s")
    assert lease_path_9 is not None
    lease = leases_model.take_wait_lease(lease_path_9)
    assert lease
    try:
        with transaction_model.PageTransaction(page_dir) as transaction:
            delivery_model.record_pickup(transaction, [comment])
            sessions_model.close_session_turn(claim["id"])
        revisioning_model.activate_source(page_dir)
        write_handover(page_dir)
        state = page_state(page_dir)
    finally:
        leases_model.release_lease(lease)
    activity = state["activity"]
    assert (activity["presence"], activity["state"], activity["detail"]) == (
        "here",
        "waiting",
        "",
    )
    assert activity["counts"]["undelivered"] == 0
    [view] = state["browser"]["views"].values()
    assert [item["kind"] for item in view["on_lists"]["on_agent"]] == ["task"]


def test_an_update_its_turn_left_blocks_an_undeclared_page_on_the_user(claimed):
    """With no declaration at all, an update a turn took in and was seen to end over
    is one only the user's nudge moves: the page reads it stopped, dated by that
    ending."""
    comment = append_carried_log_record(
        claimed, {"kind": "comment", "author": "user", "text": "Tighten the lede."}
    )
    claim = service_model.page_claim(claimed)
    assert claim is not None
    with transaction_model.PageTransaction(claimed) as transaction:
        delivery_model.record_pickup(
            transaction, [comment], session=claim["id"], turn=claim["turn"]
        )
    sessions_model.close_session_turn(claim["id"])
    ended = service_model.page_claim(claimed)
    assert ended is not None and ended["turn_closed"]

    activity = activity_reading(claimed)
    assert (
        activity["state"],
        activity["reason"],
        activity["intervention"],
    ) == ("stalled", "stopped", "nudge")
    assert datetime.fromisoformat(activity["ts"]) == datetime.fromisoformat(
        ended["turn_closed"]
    )


def test_newer_page_work_takes_the_activity_from_an_older_thread_start(page_dir):
    """The page's activity says the agent's latest word about what it is doing: a
    start on the page's own task after a start on a thread's comment replaces the
    thread's line there, while the thread keeps its own on its workflow."""
    comment = append_carried_log_record(
        page_dir,
        {"kind": "comment", "author": "user", "revision": 1, "text": "Why?"},
    )
    record_claim(page_dir, id="s", pid=os.getpid(), agent="Claude")
    with transaction_model.PageTransaction(page_dir) as transaction:
        delivery_model.record_pickup(transaction, [comment])
    started = CliRunner().invoke(
        cli_model.cli,
        [
            "task",
            "status",
            str(page_dir),
            comment["id"],
            "running",
            "--text",
            "reading the traces",
        ],
    )
    assert started.exit_code == 0, started.output
    activity = activity_reading(page_dir)
    assert (activity["state"], activity["detail"]) == ("running", "reading the traces")
    assert activity["detail_source"]["item"] == comment["id"]

    task = working(page_dir, "drafting v2")
    state = page_state(page_dir)
    assert (state["activity"]["state"], state["activity"]["detail"]) == (
        "running",
        "drafting v2",
    )
    assert state["activity"]["detail_source"] == {
        "event_id": task["id"],
        "item": task["item"],
    }
    [workflow] = [w for w in state["workflows"] if w["input"] == comment["id"]]
    assert workflow["state"] == "running"


def test_a_claim_closed_before_its_first_turn_still_names_what_it_owes():
    """A session record can close before it names a turn, as when a close reaches a
    session Leaf has only seen through its transcript. The served reading's phase is
    `sessions.turn_closed`'s, so the answers such a claim owes are left owed, and
    named, as after any other closed turn."""
    owed = {
        "seq": 1,
        "queued": False,
        "input": "e1",
        "answer": {"kind": "reply", "ref": "t1"},
        "handed_seq": 1,
        "delivery_session": "s1",
        "delivery_turn": None,
        "started_by": [],
    }
    state = {
        "activity": {"answers": [owed]},
        "cursor": 1,
        "claim_session": "s1",
        "session_alive": True,
        "turn": None,
        "turn_closed": "2026-10-28T12:00:00+00:00",
    }
    assert activity_model.answers_left(state) == [owed]


def test_deferred_own_tasks_read_idle_while_due_ones_read_waiting(claimed):
    """Deferred `later` own tasks remain open on On Agent without making the page's
    headline read `waiting`; a due own task switches the headline back to `waiting`."""
    serving(claimed, 1)
    revisioning_model.activate_source(claimed)
    append_carried_log_record(
        claimed,
        {
            "kind": "task",
            "author": "agent",
            "subject": {"kind": "page"},
            "title": "Revisit later",
            "state": "later",
        },
    )
    idle = activity_reading(claimed)
    assert (idle["state"], idle["reason"], idle["intervention"]) == ("idle", None, None)

    append_carried_log_record(
        claimed,
        {
            "kind": "task",
            "author": "agent",
            "subject": {"kind": "page"},
            "title": "Follow up now",
            "state": "waiting",
        },
    )
    due = activity_reading(claimed)
    assert (due["state"], due["reason"], due["intervention"]) == ("waiting", None, None)


def test_stalled_own_task_keeps_nudge_and_unheld_updates_expose_reclaim(
    claimed, dead_pid
):
    """An own task another session let go quiet doesn't speak for the page: a comment
    nobody has picked up gives the page its own reason and its nudge, and owed updates on
    an unheld page expose `intervention: "reclaim"` directly."""
    serving(claimed, 1)
    revisioning_model.activate_source(claimed)
    claim = service_model.page_claim(claimed)
    assert claim is not None
    old = (datetime.now().astimezone() - timedelta(minutes=25)).isoformat()
    task = append_carried_log_record(
        claimed,
        {
            "kind": "task",
            "author": "agent",
            "agent": "Agent",
            "session": "other-session",
            "ts": old,
            "subject": {"kind": "page"},
            "title": "Other session work",
        },
    )
    append_carried_log_record(
        claimed,
        {
            "kind": "start",
            "author": "agent",
            "agent": "Agent",
            "session": "other-session",
            "ts": old,
            "item": task["id"],
            "text": "Working elsewhere",
        },
    )
    append_carried_log_record(
        claimed,
        {
            "kind": "comment",
            "author": "user",
            "ts": old,
            "text": "Still waiting?",
        },
    )
    sessions_model.close_session_turn(claim["id"])

    away = activity_reading(claimed)
    assert (away["presence"], away["state"], away["reason"], away["intervention"]) == (
        "away",
        "stalled",
        "undelivered",
        "nudge",
    )

    record_claim(claimed, id=claim["id"], pid=dead_pid)
    gone = activity_reading(claimed)
    assert (gone["presence"], gone["state"], gone["reason"], gone["intervention"]) == (
        "gone",
        "stalled",
        "undelivered",
        "reclaim",
    )
