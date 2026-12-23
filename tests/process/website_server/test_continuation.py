"""What a hosted turn hands on when it ends, and a container that goes to the next: the
next owed move it reaches, and the failure answers for moves a continuation could not
start."""

import json
import os
import threading
from types import SimpleNamespace

import pytest
from interact_support import STATED_TIMEOUT, owed_answers
from interact_support import append_carried_log_record as append_event
from websockets.exceptions import ConnectionClosedError

from leaf.agents.thread import cmd_resolve
from leaf.base.event_reader import read_events
from leaf.log.observation_log import read_observations
from leaf_website import server as website_server
from process.website_server import accept_in_turn


def unfollowed_turn(harness, page_dir, *, following=None, event_ids=("first-event",)):
    """A turn whose own following is stood in for, to reach what comes after it.

    What a turn's ending hands on is the subject below, not how it ended, so these
    turns read no connection: `following` is what happens in place of the reading,
    and the default is a turn that ended without incident.
    """

    class FollowingTurn(website_server.HostedTurn):
        def follow(self):
            if following is not None:
                following()

    return FollowingTurn(
        harness,
        page_dir,
        "hosted-thread",
        {"id": "delivery-1", "batches": []},
        event_ids,
        "provider-turn",
        None,
        lifecycle={"generation": 1},
    )


def test_a_turn_follower_releases_its_seat_before_continuing(page_dir, monkeypatch):
    harness = website_server.WebsiteCodexHarness("codex")
    harness.following_threads.add("hosted-thread")
    rescans = []

    def next_event(target, *, excluding):
        assert "hosted-thread" not in harness.following_threads
        rescans.append((target, excluding))
        return None if "next-event" in excluding else "next-event"

    monkeypatch.setattr(website_server, "next_unaccepted_agent_event", next_event)
    continued = []

    def attach(target, event_id):
        assert "hosted-thread" not in harness.following_threads
        assert not any(
            row["type"] == "turn_following_ended" for row in read_observations(page_dir)
        )
        continued.append((target, event_id))
        return "hosted-thread"

    monkeypatch.setattr(harness, "attach", attach)
    harness._run_follow_turn(unfollowed_turn(harness, page_dir))

    assert rescans == [(page_dir, ("first-event",))]
    assert continued == [(page_dir, "next-event")]
    [ended] = [
        row
        for row in read_observations(page_dir)
        if row["type"] == "turn_following_ended"
    ]
    assert ended["completed"] is True


def test_continuation_reaches_the_next_move_when_the_named_one_settles(
    page_dir, monkeypatch
):
    """A scan names a candidate, not a handoff; settlement there owes the next scan."""
    first, second = [
        append_event(page_dir, {"kind": "comment", "author": "user", "text": text})
        for text in ("first", "second")
    ]
    harness = website_server.WebsiteCodexHarness("codex")
    scan = website_server.next_unaccepted_agent_event

    def settling_scan(target, *, excluding):
        named = scan(target, excluding=excluding)
        if named == first["id"]:
            cmd_resolve(target, first["id"])
        return named

    starts = []

    def start(target, process, event_id):
        starts.append(event_id)
        harness.following_threads.add("hosted-thread")
        return "hosted-thread"

    monkeypatch.setattr(website_server, "next_unaccepted_agent_event", settling_scan)
    monkeypatch.setattr(
        harness, "_ensure_server", lambda: SimpleNamespace(pid=os.getpid())
    )
    monkeypatch.setattr(harness, "_start_thread", start)
    harness._continue_page(page_dir, ())

    assert first["id"] not in website_server.pending_agent_inputs(page_dir)
    assert second["id"] in website_server.pending_agent_inputs(page_dir)
    assert starts == [second["id"]]


@pytest.mark.parametrize(
    "error",
    [
        RuntimeError("Codex App Server did not start a turn: refused"),
        # The connection's own class, which descends from `Exception` alone: a start
        # can fail on the handshake or a dropped socket before it reaches the turn,
        # and the user is owed the same failure answer either way.
        ConnectionClosedError(None, None),
    ],
    ids=["refused", "disconnected"],
)
def test_a_continuation_that_cannot_start_fails_the_move_it_was_for(
    page_dir, monkeypatch, capsys, error
):
    """A move that arrived while a turn was running is the container's to answer for.

    Its own request was answered `started` on the running turn's thread, so the
    Worker's dispatch is over and the `startup_failed` failure answer it writes when a start
    throws cannot reach this one. Nothing scans for the move again either — the scan
    that would find it is the one that just produced it — so a start that throws here
    leaves the user on a turn that never began unless this writes the failure answer.
    """
    comment = append_event(
        page_dir,
        {"kind": "comment", "author": "user", "text": "edit the page"},
    )
    harness = website_server.WebsiteCodexHarness("codex")
    harness.following_threads.add("hosted-thread")

    def attach(target, event_id):
        raise error

    monkeypatch.setattr(harness, "attach", attach)
    harness._run_follow_turn(unfollowed_turn(harness, page_dir))

    [answer] = [event for event in read_events(page_dir) if event["kind"] == "reply"]
    assert answer["responds"] == comment["id"]
    assert answer["failure"] == "startup_failed"
    assert "Send it again to retry" in answer["text"]
    [record] = [
        json.loads(line)
        for line in capsys.readouterr().out.splitlines()
        if json.loads(line)["event"] == "container_continuation_failure_answered"
    ]
    assert (record["eventId"], record["settled"]) == (comment["id"], True)


def test_a_move_queued_behind_one_that_could_not_start_is_reached_too(
    page_dir, monkeypatch
):
    """Failing a move the container could not start is not the end of the chain.

    Two messages sent during a turn are two tasks, both answered `started` on
    that turn's thread, and a start that fails gives back every move it carried. The
    ending is the only scan either gets: one that stopped at the first failure would
    leave the second with no delivery, no dispatch and nothing coming, which reads as
    `ready` until the user sends a third.
    """
    comments = [
        append_event(page_dir, {"kind": "comment", "author": "user", "text": text})
        for text in ("edit the page", "and the title")
    ]
    harness = website_server.WebsiteCodexHarness("codex")
    harness.following_threads.add("hosted-thread")
    attempted = []

    def attach(target, event_id):
        attempted.append(event_id)
        raise RuntimeError("Codex App Server did not start a turn: refused")

    monkeypatch.setattr(harness, "attach", attach)
    harness._run_follow_turn(unfollowed_turn(harness, page_dir))

    assert attempted == [comment["id"] for comment in comments]
    answers = [event for event in read_events(page_dir) if event["kind"] == "reply"]
    assert [answer["responds"] for answer in answers] == attempted
    assert {answer["failure"] for answer in answers} == {"startup_failed"}
    assert owed_answers(page_dir) == []


def test_a_follower_that_faults_still_hands_the_page_on(page_dir, monkeypatch):
    """The chain runs on what the page still owes, not on how the turn ended.

    A turn whose accounting throws — closing it re-reads the page, which its own work
    may have left unopenable — leaves exactly the moves outstanding that a clean one
    would. Gating the scan on a clean ending stranded them for the container's life.
    """
    comment = append_event(
        page_dir,
        {"kind": "comment", "author": "user", "text": "edit the page"},
    )
    harness = website_server.WebsiteCodexHarness("codex")
    harness.following_threads.add("hosted-thread")

    def fault():
        raise RuntimeError("closing the turn faulted")

    continued = []
    monkeypatch.setattr(
        harness, "attach", lambda target, event_id: continued.append(event_id)
    )

    with pytest.raises(RuntimeError, match="closing the turn faulted"):
        harness._run_follow_turn(unfollowed_turn(harness, page_dir, following=fault))

    assert continued == [comment["id"]]
    assert "hosted-thread" not in harness.following_threads
    [ended] = [
        row
        for row in read_observations(page_dir)
        if row["type"] == "turn_following_ended"
    ]
    assert ended["completed"] is False


def test_an_ending_on_an_unopenable_page_still_answers_every_move(
    page_dir, monkeypatch
):
    """The page a turn left unopenable is the one whose ending has the most to say.

    Closing the turn re-reads the source, so a turn whose own work broke `index.html`
    faults there — the named fault class that reaches the hand-on. The hand-on has to
    answer for every move on that page, and it can: what it needs is the log, which
    reads fine. Refusing the scan on activation instead put a start-door condition in
    front of it, and it fired before any move was named, so none was failed and
    the scan's complaint replaced the ending's own fault on the way out.
    """
    comments = [
        append_event(page_dir, {"kind": "comment", "author": "user", "text": text})
        for text in ("edit the page", "and the title")
    ]
    (page_dir / "index.html").write_text(
        "<!doctype html><html><body><main><section id='a'>hi</section></main>"
        "</body></html>"
    )
    harness = website_server.WebsiteCodexHarness("codex")
    harness.following_threads.add("hosted-thread")
    ending = ValueError("closing the turn faulted on the page it left")

    def fault():
        raise ending

    with pytest.raises(ValueError) as raised:
        harness._run_follow_turn(
            unfollowed_turn(harness, page_dir, following=fault, event_ids=())
        )

    # The ending's own fault, not the hand-on's complaint about the same page.
    assert raised.value is ending
    answers = [event for event in read_events(page_dir) if event["kind"] == "reply"]
    assert [answer["responds"] for answer in answers] == [
        comment["id"] for comment in comments
    ]
    assert {answer["failure"] for answer in answers} == {"startup_failed"}
    assert owed_answers(page_dir) == []


def test_a_restored_page_starts_an_update_once_and_fails_it_the_next_time(
    page_dir, tmp_path, monkeypatch
):
    """A container's turn had the comment, says the log it left, and nothing else of that
    container is in the next one. That one starts the comment, once the page store holds
    that it has, and the one after says no answer is coming."""
    comment = append_event(
        page_dir, {"kind": "comment", "author": "user", "text": "edit the page"}
    )
    prepared = website_server.prepare_codex_delivery(
        page_dir, website_server.website_harness("hosted-thread", os.getpid())
    )
    accept_in_turn(prepared, "hosted-thread")
    assert website_server.pending_agent_inputs(page_dir) == {
        comment["id"]: "hosted-thread"
    }
    steps = []

    def store():
        [marked] = [e for e in read_events(page_dir) if e.get("phase") == "queued"]
        steps.append(("stored", *marked["events"]))

    def restored(container):
        steps.clear()
        monkeypatch.setenv("XDG_STATE_HOME", str(tmp_path / container))
        harness = website_server.WebsiteCodexHarness("codex")
        monkeypatch.setattr(
            harness,
            "attach",
            lambda _, move: steps.append(("started", move)) or "hosted-thread",
        )
        harness._continue_page(page_dir, (), frozenset({comment["id"]}), store)
        return steps

    assert restored("second") == [
        ("stored", comment["id"]),
        ("started", comment["id"]),
    ]
    assert [answer["input"] for answer in owed_answers(page_dir)] == [comment["id"]]

    assert restored("third") == []
    [answer] = [event for event in read_events(page_dir) if event["kind"] == "reply"]
    assert (answer["responds"], answer["failure"]) == (comment["id"], "startup_failed")
    assert owed_answers(page_dir) == []


def test_a_restored_update_whose_mark_the_page_store_refuses_does_not_start(
    page_dir, monkeypatch
):
    """An update started with its mark unstored could end container after container."""
    comment = append_event(
        page_dir, {"kind": "comment", "author": "user", "text": "edit the page"}
    )
    harness = website_server.WebsiteCodexHarness("codex")
    started = []
    monkeypatch.setattr(harness, "attach", lambda _, move: started.append(move))

    def refuse():
        raise OSError("page store unavailable")

    harness._continue_page(page_dir, (), frozenset({comment["id"]}), refuse)

    assert started == []
    [answer] = [event for event in read_events(page_dir) if event["kind"] == "reply"]
    assert (answer["responds"], answer["failure"]) == (comment["id"], "startup_failed")


def test_a_comment_sent_to_the_container_after_a_loss_keeps_its_own_retry(
    page_dir, monkeypatch
):
    """The second container can't start the comment it restored, and goes on to one sent
    to it meanwhile, which no container has lost. So when that container goes too, the
    third starts the later comment again."""
    first = append_event(
        page_dir, {"kind": "comment", "author": "user", "text": "edit the page"}
    )
    later = []
    starts = []
    reached = threading.Event()

    def attach(_, move):
        marked = [
            each
            for event in read_events(page_dir)
            if event.get("phase") == "queued"
            for each in event["events"]
        ]
        starts.append((move, marked))
        if move == first["id"]:
            comment = {"kind": "comment", "author": "user", "text": "and the title"}
            later.append(append_event(page_dir, comment)["id"])
            raise RuntimeError("Codex App Server did not start a turn: refused")
        reached.set()
        return "hosted-thread"

    def next_container():
        starts.clear()
        reached.clear()
        harness = website_server.WebsiteCodexHarness("codex")
        monkeypatch.setattr(harness, "attach", attach)
        harness.take_up(page_dir, lambda: None)
        assert reached.wait(STATED_TIMEOUT)
        return starts

    assert next_container() == [(first["id"], [first["id"]]), (later[0], [first["id"]])]
    assert next_container() == [(later[0], [first["id"], later[0]])]
    assert [
        (event["responds"], event["failure"])
        for event in read_events(page_dir)
        if event["kind"] == "reply"
    ] == [(first["id"], "startup_failed")]
