"""Pi as a harness: the one its environment implies, and Leaf's extension
(`hooks/pi.ts`) carrying a page's input into its runs.

`pi_driver.mjs` stands in for Pi around the extension, which calls the real
launcher, so these hold the extension and the hooks it calls together."""

import json

import pytest
from interact_support import (
    HELD_LEASES,
    append_carried_log_record,
    available_loopback_port,
    inlined,
    wait_for,
    write_record,
)
from leaf_support import (
    lock_is_held,
    page_state,
    read_events,
    run_leaf,
    session_file,
    session_lifecycle,
)
from process.test_interact_pi import (  # noqa: F401 (fixtures)
    pi_fixture,
    start_pi_fixture,
)

from leaf.base import leases as leases_model


def _listed_page(page_dir) -> dict:
    [entry] = [
        item
        for item in json.loads(run_leaf("page", "list").stdout)["pages"]
        if item["page"] == str(page_dir.resolve())
    ]
    return entry


@pytest.mark.parametrize(("role", "cancelled"), [("custom", False), ("user", True)])
def test_the_pi_extension_carries_a_comment_into_a_new_run(
    page_dir, pi, cancelled, role
):
    """The extension keeps the watch running from the session's start. A
    comment arriving while Pi is idle wakes the watch, and the extension starts a
    run with an unacknowledged notification. The accepted incoming message takes
    the whole delivery into context, using the same envelope as Claude Code. Ending the
    session ends the claim's lifetime."""
    listed = _listed_page(page_dir)
    assert (listed["harness"], listed["claim_session"]) == ("pi", "pi-s1")
    assert page_state(page_dir)["agent"] == "Pi"
    turn_record = session_lifecycle("pi-s1")
    assert turn_record is not None
    assert turn_record["owner"].get("pid") == pi.pid

    # A run with nothing pending: no context at its prompt, nothing that keeps it
    # going as it settles.
    assert pi.emit("before_agent_start") is None
    pi.emit("agent_start")
    assert pi.emit("agent_before_settle") is None
    pi.emit("agent_settled", idle=True)
    closed_turn = page_state(page_dir)["turn"]

    comment = append_carried_log_record(
        page_dir, {"kind": "comment", "author": "user", "text": "hi"}
    )
    sent = pi.message()
    # Pi starts a run when none is going, and steers the running one.
    assert sent["options"] == {"triggerTurn": True, "deliverAs": "steer"}
    assert page_state(page_dir)["user_unacknowledged"] == 1
    assert not any(event["kind"] == "pickup" for event in read_events(page_dir))
    assert pi.emit("before_agent_start") is None
    assert page_state(page_dir)["user_unacknowledged"] == 1
    pi.emit("agent_start")
    active = page_state(page_dir)
    assert active["turn"] != closed_turn and active["turn_closed"] is None
    assert active["user_unacknowledged"] == 1
    if cancelled:
        # An idle notification may become a queued steer when a user run
        # starts beside it. Clearing that notification has received no input.
        assert (
            pi.emit(
                "message_end",
                message={
                    "role": "user",
                    "content": [{"type": "text", "text": "cancelled"}],
                    "timestamp": 0,
                },
                aborted=True,
            )
            is None
        )
        assert pi.emit("turn_end", aborted=True) is None
        assert page_state(page_dir)["user_unacknowledged"] == 1
        pi.emit("agent_settled", idle=True)
        pi.message()
        assert page_state(page_dir)["user_unacknowledged"] == 1
        pi.emit("agent_start")
    assert pi.emit("message_end", message={"role": "assistant", "content": []}) is None
    assert (
        pi.emit(
            "message_end",
            message={"role": "custom", "customType": "other", "content": "other"},
        )
        is None
    )
    assert page_state(page_dir)["user_unacknowledged"] == 1
    incoming = (
        {
            "role": "custom",
            "customType": "leaf",
            "content": "Leaf: input",
            "display": True,
            "timestamp": 0,
        }
        if role == "custom"
        else {
            "role": "user",
            "content": [
                {"type": "text", "text": "user prompt"},
                {"type": "image", "mimeType": "image/png", "data": "image"},
            ],
            "timestamp": 0,
        }
    )
    accepted = pi.emit("message_end", message=incoming)["message"]
    assert accepted["role"] == incoming["role"]
    assert accepted["content"][:-1] == (
        [{"type": "text", "text": incoming["content"]}]
        if role == "custom"
        else incoming["content"]
    )
    delivery = inlined(accepted["content"][-1]["text"])
    assert pi.emit("turn_end") is None
    assert delivery["acknowledge"] is None
    [batch] = delivery["batches"]
    assert [event["id"] for event in batch["events"]] == [comment["id"]]
    assert page_state(page_dir)["user_unacknowledged"] == 0
    [workflow] = page_state(page_dir)["workflows"]
    assert (workflow["state"], workflow["taken_in"]) == ("waiting", True)

    pi.quit()
    assert page_state(page_dir)["session_alive"] is False


def test_input_during_a_run_is_picked_up_only_once_pi_takes_it(page_dir, pi):
    """A move reads Picked up once its delivery is in the session's context. Pi
    queues a steer behind a running tool and Escape clears that queue, so input
    arriving during a run waits for the run's next turn end; a run stopped
    before then never took it, and a fresh watch hands it into a new run."""
    pi.emit("before_agent_start")
    pi.emit("agent_start")
    closed_watches = pi.closed_watches
    comment = append_carried_log_record(
        page_dir, {"kind": "comment", "author": "user", "text": "during a tool"}
    )
    wait_for(
        lambda: lock_is_held(session_file("pi-s1", "wait")),
        lambda live: not live,
        failure="the watch did not wake on the comment",
    )

    wait_for(
        lambda: pi.closed_watches > closed_watches,
        bool,
        failure="the watch notification did not finish",
    )

    def seen() -> bool:
        [workflow] = page_state(page_dir)["workflows"]
        return workflow["taken_in"]

    interrupted_turn = page_state(page_dir)["turn"]
    assert not seen()
    # Pi emits a turn boundary for the cancelled tool before agent_settled.
    # That boundary still has the old aborted signal and cannot take input.
    assert pi.emit("turn_end", aborted=True) is None
    assert not seen()
    assert page_state(page_dir)["turn"] == interrupted_turn
    pi.emit("agent_settled", idle=True)
    assert pi.delivered(until=comment["id"]) == [comment["id"]]
    assert page_state(page_dir)["turn"] != interrupted_turn
    assert seen()


def test_a_reload_keeps_the_pi_session_and_its_watch(page_dir, pi):
    """`/reload` shuts the extension down and loads it again in the same session,
    so the session's claims stand and the reloaded extension watches them."""
    pi.reload()
    assert page_state(page_dir)["session_alive"] is True
    comment = append_carried_log_record(
        page_dir, {"kind": "comment", "author": "user", "text": "after reload"}
    )
    assert pi.delivered(until=comment["id"]) == [comment["id"]]


def test_the_pi_watch_restarts_a_session_server_that_died(page_dir, pi):
    """The watch the extension runs revives the session's server as `leaf wait`
    would. The server it starts must serve as the Pi session the hook names,
    though nothing in the hook's environment names that session."""
    leases_model.release_lease(HELD_LEASES.pop())
    write_record(
        page_dir / "service.json",
        {
            "host": "127.0.0.1",
            "bind": "127.0.0.1",
            "port": available_loopback_port(),
            "enabled": True,
            "lifetime": "session",
        },
    )
    wait_for(
        lambda: page_state(page_dir)["server"],
        bool,
        failure="the Pi watch never restarted the dead session server",
    )
    listed = _listed_page(page_dir)
    assert (listed["harness"], listed["claim_session"]) == ("pi", "pi-s1")


def test_input_arriving_as_a_tui_run_ends_waits_for_a_run_of_its_own(page_dir, pi):
    """In the TUI a watch follows each run, so the Stop hook hands no input over
    and the run settles on the answer it wrote; the watch then starts a run that
    takes the input (`hook_transport`)."""
    pi.emit("before_agent_start")
    pi.emit("agent_start")
    comment = append_carried_log_record(
        page_dir, {"kind": "comment", "author": "user", "text": "one more"}
    )
    assert pi.emit("agent_before_settle") is None
    pi.emit("agent_settled", idle=True)
    assert comment["id"] in pi.delivered(comment["id"])


def test_an_escape_leaves_input_handed_to_the_run_for_the_next_prompt(page_dir, pi):
    """Input handed to a run the user then stops with Escape is not handed to a
    new run of its own (`session.watch_between_turns`). The Escape settles the
    run without going on from there, and the watch the extension starts then
    closes the turn. The hook confirmed the input as it handed it over, so the
    user's next prompt carries it as a move still owed its answer, picked up
    again in that run."""
    pi.emit("before_agent_start")
    pi.emit("agent_start")
    comment = append_carried_log_record(
        page_dir, {"kind": "comment", "author": "user", "text": "handed over"}
    )
    # The watch wakes, and the run's next turn end adds the delivery to the
    # session and keeps the run going to read it.
    handed = wait_for(
        lambda: pi.emit("turn_end"), bool, failure="no turn end took the input"
    )
    assert handed["continue"] is True
    [entry] = handed["entries"]
    [batch] = inlined(entry["content"])["batches"]
    assert [event["id"] for event in batch["events"]] == [comment["id"]]
    ref = batch["events"][0]["answer"]["ref"]
    pi.emit("agent_settled", idle=True)

    wait_for(
        lambda: page_state(page_dir)["turn_closed"],
        bool,
        failure="the Escape left the turn open",
    )

    assert pi.emit("before_agent_start", idle=True) is None
    pi.emit("agent_start")
    continued = pi.emit("turn_end")
    [entry] = continued["entries"]
    assert f"`leaf thread reply {ref}`" in entry["content"]
    *_, pickup = (e for e in read_events(page_dir) if e["kind"] == "pickup")
    assert (pickup["kind"], pickup["events"], pickup["turn"]) == (
        "pickup",
        [comment["id"]],
        page_state(page_dir)["turn"],
    )
