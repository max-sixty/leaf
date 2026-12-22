"""The prompt and Stop hooks as a delivery route: opening and closing the session's
turn on every page it holds, handing pending input over inline or as a pointer, and
confirming what they hand over within their deadline."""

import contextlib
import fcntl
import json
import os
import re
import shutil
import threading
import time
from datetime import datetime, timedelta
from pathlib import Path
from types import SimpleNamespace

import pytest
from click.testing import CliRunner
from interact_support import (
    COMMAND_HUB_PACKAGE,
    PAGE,
    PAGE_GROUP,
    STATED_TIMEOUT,
    _interaction_prompt_evidence,
    acknowledged_through,
    activity_reading,
    append_carried_log_record,
    append_command,
    available_loopback_port,
    claim_page,
    continued,
    declare_work,
    delivered,
    delivered_ref,
    drop_claim,
    entered_contexts,
    fixture_service,
    freeze_events,
    fresh_process,
    handed_over,
    heard_next,
    held_by_pi,
    hooks_ran_another_leaf,
    inlined,
    last_deliverable_seq,
    leaf,
    owed_answers,
    package_path,
    page_state,
    receive_through,
    record_claim,
    said,
    serving,
    stamp_version,
    vendored_at_another_protocol,
    wait_for,
    working,
    yaml_document,
)
from interact_support import declare as declare_status
from model_folds import leaf_page

from leaf.agents import agent_queue as agent_queue_model
from leaf.agents import codex as codex_model
from leaf.agents import completions as completions_model
from leaf.agents import delivery as delivery_model
from leaf.agents import presence as presence_model
from leaf.agents import thread as thread_model
from leaf.agents import wake as wake_model
from leaf.agents.presence import read_work
from leaf.base import claims as claims_model
from leaf.base import harness as harness_model
from leaf.base import leases as leases_model
from leaf.base import machine as machine_model
from leaf.base import schema as schema_model
from leaf.base import server as server_model
from leaf.base import service as service_model
from leaf.base import sessions as sessions_model
from leaf.base import state as cleanup_model
from leaf.base.harnesses import claude_code as claude_code_model
from leaf.base.json_block import read_json_block
from leaf.base.refusals import PageUnreadable, Refused
from leaf.commands import cli as cli_model
from leaf.commands import hook_transport as hook_transport_model
from leaf.commands import hooks as hooks_model
from leaf.commands import session as session_model
from leaf.log import event_log as events_model
from leaf.log import file_changes as file_changes_model
from leaf.log.observation_log import read_observations
from leaf.pages import hosting as hosting_model
from leaf.pages import packages as packages_model
from leaf.pages import vendoring as vendoring_model
from leaf.records import event_contracts as event_contracts_model
from leaf.records import transaction as transaction_model
from leaf.records import work_state as work_state_model
from leaf.records.revisioning import activate_source
from leaf.serving import page_listing_publisher as publisher_model
from leaf.source.registry.storage import LAYER, layer_record, write_layer


def handed(page_dir, input_id: str) -> bool:
    """Whether a hook handed `input_id` into a turn: its opened pickup, which the page
    shows as Delivered whether or not a later hook has confirmed it."""
    return bool(
        delivery_model.select_pickups(
            events_model.read_events(page_dir), phase="opened", input_id=input_id
        )
    )


def left_owed_ids(page_dir: Path) -> list[str]:
    """The ids of what the watch would wake the session for on `page_dir`, as the
    turn the claimant closed left it owed or running (`wake.left_owed`)."""
    with transaction_model.PageTransaction(page_dir) as page:
        left = wake_model.left_owed(page)
    if left is None:
        return []
    return (
        [item["input"] for item in left.updates]
        + [own_task["id"] for own_task in left.own_tasks]
        + [item["id"] for item in left.running]
    )


def test_pages_follower_without_held_pages_does_not_open_a_watcher(
    claimed, monkeypatch, capsys
):
    sessions_model.end_session("s1")
    assert claims_model.held_claims("s1")
    assert transaction_model.held_pages("s1") == []

    def unexpected_watcher(*_args, **_kwargs):
        raise AssertionError("a session with no held pages opened a watcher")

    monkeypatch.setattr(file_changes_model, "FileChanges", unexpected_watcher)
    hooks_model.cmd_pages({"session_id": "s1"})
    nothing = {"pages": [], "do": [], "waiting": False}
    assert json.loads(capsys.readouterr().out) == nothing


def test_pages_follower_reads_its_pages_on_its_timer(claimed, monkeypatch, capsys):
    """The per-session page list follows claims on its timer: a page the session no
    longer holds leaves the list at the next presence read, which ends the follower
    once the session holds none. It lists too whether anything waits for the turn's
    next step, such as a comment no hook has handed over."""

    serving(claimed, 1)
    publisher_model.PageListingPublisher(claimed, "fixture-server").refresh()
    sessions_model.take_status_check("s1")

    def comment():
        append_carried_log_record(
            claimed, {"kind": "comment", "author": "user", "text": "hi"}
        )

    def release():
        sessions_model.end_session("s1")

    news = iter([comment])
    monkeypatch.setattr(file_changes_model, "wait", lambda *_: next(news, release)())
    hooks_model.cmd_pages({"session_id": "s1"})
    first, commented, *_, last = map(json.loads, capsys.readouterr().out.splitlines())
    assert len(first["pages"]) == 1
    assert first["pages"][0]["page_key"] == cleanup_model.page_key(claimed)
    assert (first["waiting"], commented["waiting"]) == (False, True)
    assert last == {"pages": [], "do": [], "waiting": False}


@pytest.mark.parametrize("preview", [False, True], ids=["page", "preview"])
def test_a_page_listings_on_me_leaves_out_a_developer_previews_asks(claimed, preview):
    """A page listing counts the asks On Me holds, which the session's name, its
    Claude Code band and `leaf page list` read. A developer preview's listing counts
    none, since its asks are test material, while its own On Me still lists them."""
    stamp_version(claimed)
    append_carried_log_record(
        claimed,
        {
            "kind": "comment",
            "author": "agent",
            "revision": 1,
            "title": "Runner image",
            "text": "Should the runner image pin its Node version?",
            "question": True,
        },
    )
    if preview:
        service_model.PREVIEW.write(
            claimed / schema_model.PREVIEW_FILE,
            {
                "example": "review-a-plan",
                "checkout": "leaf",
                "interaction": "user",
                "started": "2026-12-13T00:00:00+00:00",
                "input": {"source": "s", "authored": "a"},
            },
        )
    serving(claimed, 1)
    publisher_model.PageListingPublisher(claimed, "fixture-server").refresh()
    [(_, listing)] = presence_model.live_pages({claimed.resolve()})
    assert [item["title"] for item in listing["on_user_items"]] == (
        [] if preview else ["Runner image"]
    )
    assert len(page_state(claimed)["browser"]["views"]["1"]["on_lists"]["on_user"]) == 1


@pytest.mark.parametrize(
    ("name", "on_me", "restarting", "first", "last"),
    [
        ("Fix the build", 2, False, "🍃2 Fix the build", None),
        ("🍃1 Fix the build", 0, False, "Fix the build", "Fix the build"),
        ("🍃2 Fix the build", 2, True, None, "Fix the build"),
    ],
    ids=["counted", "cleared", "restarting"],
)
def test_pages_follower_lists_the_name_that_shows_on_me(
    claimed, monkeypatch, capsys, name, on_me, restarting, first, last
):
    """Under Claude Code the follower lists the name the session takes to show how
    much is On Me on its pages, only where its name must change, down to the name
    without Leaf's count once the session holds no page. A page whose server has
    published no row yet, as after a restart, leaves the name as it is."""
    record = claude_code_model.claude_code_sessions() / f"{os.getpid()}.json"
    record.parent.mkdir(parents=True, exist_ok=True)
    cleanup_model.write_json(
        record,
        {
            "pid": os.getpid(),
            "sessionId": "s1",
            "status": "idle",
            "statusUpdatedAt": int(time.time() * 1000),
            "name": name,
        },
    )
    leaf = {
        "page_key": "k",
        "url": "http://127.0.0.1:1/?t=k",
        "title": "Release",
        "on_user_items": [
            {
                "id": f"widget:q{i}",
                "kind": "widget",
                "title": None,
                "target": None,
                "thread": None,
            }
            for i in range(on_me)
        ],
        "threads": {"open": 0, "unread": 0},
        "activity": {},
    }
    if restarting:
        serving(claimed, 1)
    else:
        monkeypatch.setattr(
            presence_model, "live_pages", lambda _held: [(claimed, leaf)]
        )

    def release(_marks, _timeout):
        sessions_model.end_session("s1")

    monkeypatch.setattr(file_changes_model, "wait", release)
    hooks_model.cmd_pages({"session_id": "s1"})
    listed, released = map(json.loads, capsys.readouterr().out.splitlines())
    assert listed.get("title") == first
    expected_leaf = {
        **{k: v for k, v in leaf.items() if k != "on_user_items"},
        "on_user": on_me,
        "on_user_names": [],
        "preview": False,
    }
    assert listed["pages"] == ([] if restarting else [expected_leaf])
    nothing = {"pages": [], "do": [], "waiting": False}
    assert released == {**nothing, **({"title": last} if last else {})}


def test_pages_follower_lists_completions_whatever_its_pages_show(
    claimed, monkeypatch, capsys
):
    """The follower lists each completion a page server asks of the session though
    it lists none of the session's pages, as when the agent closed the page whose
    thread the request titles (`completions`)."""
    replied = []
    asking = threading.Thread(
        target=lambda: replied.append(
            completions_model.ask("s1", {"prompt": "Name it"}, timeout=STATED_TIMEOUT)
        )
    )
    asking.start()
    [request] = wait_for(
        lambda: completions_model.pending("s1"), bool, failure="nothing was asked"
    )

    def release(_marks, _timeout):
        sessions_model.end_session("s1")

    monkeypatch.setattr(file_changes_model, "wait", release)
    hooks_model.cmd_pages({"session_id": "s1"})
    listed, *_released = map(json.loads, capsys.readouterr().out.splitlines())
    [instruction] = listed["do"]
    assert (listed["pages"], instruction["do"], instruction["request"]) == (
        [],
        "complete",
        {"prompt": "Name it"},
    )
    assert instruction["basis"] == {"kind": "completion", "completion": request["id"]}
    completions_model.replied("s1", {**instruction, "text": "Named"})
    asking.join()
    assert replied == [{"text": "Named"}]


def test_pi_pages_follower_lists_completions_without_claude_module_or_forks(
    page_dir, monkeypatch, capsys
):
    """Under Pi, `cmd_pages` carries completions only: it skips Claude Code's
    module tracking (even if CLAUDE_PID is inherited) and emits no line forks."""
    record_claim(page_dir, id="pi-s1", harness="pi", agent="Pi")
    monkeypatch.setenv("CLAUDE_PID", "4242")
    append_carried_log_record(
        page_dir, {"kind": "comment", "author": "user", "text": "hello"}
    )
    replied = []
    asking = threading.Thread(
        target=lambda: replied.append(
            completions_model.ask(
                "pi-s1", {"prompt": "Name it"}, timeout=STATED_TIMEOUT
            )
        )
    )
    asking.start()
    [request] = wait_for(
        lambda: completions_model.pending("pi-s1"), bool, failure="nothing was asked"
    )

    def release(_marks, _timeout):
        sessions_model.end_session("pi-s1")

    monkeypatch.setattr(file_changes_model, "wait", release)
    hooks_model.cmd_pages({"session_id": "pi-s1"}, harness="pi")
    [listed] = map(json.loads, capsys.readouterr().out.splitlines())
    [instruction] = listed["do"]
    assert (listed["pages"], instruction["do"], instruction["request"]) == (
        [],
        "complete",
        {"prompt": "Name it"},
    )
    assert instruction["basis"] == {"kind": "completion", "completion": request["id"]}
    completions_model.replied(
        "pi-s1", {**instruction, "text": "Named", "model": "openai-codex/gpt-6.1-sol"}
    )
    asking.join()
    assert replied == [{"text": "Named", "model": "openai-codex/gpt-6.1-sol"}]


def test_the_follower_hears_a_completion_as_it_is_asked():
    """The follower's subscription to the session's requests wakes it as one is
    written, rather than at its next presence read (`completions.watch`)."""
    heard = completions_model.watch("s1")
    mark = heard.mark()
    # Asked for longer than the wake may take, so it is still there to answer.
    asking = threading.Thread(
        target=completions_model.ask,
        args=("s1", {"prompt": "Name it"}),
        kwargs={"timeout": 2 * STATED_TIMEOUT},
    )
    asking.start()
    woke = heard.wait(mark, STATED_TIMEOUT)
    [instruction] = wait_for(
        lambda: completions_model.listed("s1"), bool, failure="nothing was asked"
    )
    completions_model.replied("s1", {**instruction, "text": "{}"})
    asking.join()
    heard.close()
    assert woke, "the request woke nothing"


def test_the_stop_hook_records_the_ending_of_the_turn_behind_a_claim(claimed, capsys):
    """A `working` claim is written by a model's turn, and a turn can end at any token
    without running anything — so nothing writes its close, and the page was left to
    find an abandoned claim by outwaiting a clock. The Stop hook is the harness
    watching that same moment, which is what these hooks are for.

    It stamps whether or not it has a nudge to make, and ahead of both of the guard's
    early returns: a turn that ends with nothing outstanding is exactly the turn that
    walks away from a `working` claim. The stamp is provenance and lands on the claim
    record rather than in a status — what the agent said it was doing stays the
    agent's to write, which is the line SessionEnd already draws."""
    working(claimed, "reading the reconnect traces")
    claim_record = service_model.page_claim(claimed)
    assert claim_record is not None
    assert claim_record["turn_closed"] is None
    events = events_model.read_events(claimed)
    assert presence_model.presence(claimed, events)["turn_closed"] is None

    # A live watcher: the guard has nothing to say, and the ending is recorded anyway.
    session = service_model.page_claim(claimed)
    assert session is not None
    lease_path = leases_model.waiter_lease_path(claimed, session["id"])
    assert lease_path is not None
    assert session is not None
    lease = leases_model.take_wait_lease(lease_path)
    assert lease
    hooks_model.cmd_hook("claude-code", {"hook_event_name": "Stop", "session_id": "s1"})
    assert capsys.readouterr().out == ""
    claim_record_2 = service_model.page_claim(claimed)
    assert claim_record_2 is not None
    closed = claim_record_2["turn_closed"]
    assert closed
    assert presence_model.presence(claimed, events)["turn_closed"] == closed
    # And what the agent said it was doing is untouched by the observation of it:
    # its word stands past the turn's ending.
    activity = page_state(claimed)["activity"]
    assert (
        activity["presence"],
        activity["state"],
        activity["reason"],
        activity["detail"],
    ) == ("here", "running", None, "reading the reconnect traces")

    # Re-entry after a block stands the guard down before it would speak; the stamp is
    # the turn's own and is taken on that ending too.
    hooks_model.cmd_hook(
        "claude-code",
        {"hook_event_name": "Stop", "session_id": "s1", "stop_hook_active": True},
    )
    assert capsys.readouterr().out == ""
    claim_record_3 = service_model.page_claim(claimed)
    assert claim_record_3 is not None
    reentered_closed = claim_record_3["turn_closed"]
    assert reentered_closed >= closed

    # Another session's turn ending says nothing about a page that is not one of its
    # own — the stamp names when this claim's turn ended or it means nothing.
    hooks_model.cmd_hook("claude-code", {"hook_event_name": "Stop", "session_id": "s2"})
    claim_record_4 = service_model.page_claim(claimed)
    assert claim_record_4 is not None
    assert claim_record_4["turn_closed"] == reentered_closed
    leases_model.release_lease(lease)


@held_by_pi
def test_receiving_a_batch_observes_the_session_turn_on_every_owned_page(
    claimed, tmp_path, capsys
):
    """The turn is the session's, not the delivering page's. The Stop hook closes it
    across every page the session holds, so the delivery that answers it has to reach
    the same set: a session holding two leaves would otherwise leave the sibling
    stamped through a turn that is demonstrably running, and two minutes later that
    leaf tells its own user the agent left when its turn ended.

    The sibling here never speaks — the batch is the other page's, and the wait ends
    on the first page that delivers. That is exactly the page whose stamp nothing else
    would clear."""
    sibling = tmp_path / "sibling"
    vendoring_model.cmd_init(sibling)
    working(claimed, "answering the first comment")
    working(sibling, "reading the sibling")
    serving(claimed, 1)
    serving(sibling, 2)
    claim_page(sibling)
    hooks_model.cmd_hook(
        "pi",
        {"hook_event_name": "Stop", "session_id": "s1", "stop_hook_active": True},
    )
    capsys.readouterr()
    claim_record_5 = service_model.page_claim(claimed)
    assert claim_record_5 is not None
    assert claim_record_5["turn_closed"]
    claim_record_6 = service_model.page_claim(sibling)
    assert claim_record_6 is not None
    assert claim_record_6["turn_closed"]

    append_carried_log_record(
        claimed, {"kind": "comment", "id": "c1", "author": "user", "text": "one"}
    )
    sessions_model.prompt_turn("s1")
    assert session_model.cmd_wait() == 0
    delivered(capsys)
    claim_record_7 = service_model.page_claim(claimed)
    assert claim_record_7 is not None
    assert claim_record_7["turn_closed"] is None
    claim_record_8 = service_model.page_claim(sibling)
    assert claim_record_8 is not None
    assert claim_record_8["turn_closed"] is None

    # A page another session holds is not this turn's to speak for.
    others = tmp_path / "others"
    vendoring_model.cmd_init(others)
    working(others, "another session's page")
    serving(others, 3)
    claim_page(others)
    claim = service_model.page_claim(others)
    assert claim is not None
    record_claim(
        others, **{**claim, "id": "s2", "turn_closed": "2026-01-01T00:00:00+00:00"}
    )
    append_carried_log_record(
        claimed, {"kind": "comment", "id": "c2", "author": "user", "text": "two"}
    )
    # The Stop hook delivers this one into the running turn itself.
    hooks_model.cmd_hook("pi", {"hook_event_name": "Stop", "session_id": "s1"})
    reason = continued(capsys.readouterr().out)
    [batch] = inlined(reason)["batches"]
    assert [event["id"] for event in batch["events"]] == ["c2"]
    claim_record_9 = service_model.page_claim(others)
    assert claim_record_9 is not None
    assert claim_record_9["turn_closed"] == "2026-01-01T00:00:00+00:00"
    drop_claim(sibling)
    drop_claim(others)


def test_the_prompt_hook_opens_the_turn_on_every_page_the_session_holds(
    claimed, tmp_path, capsys
):
    """A delivery is not the only observable opening, and it is not the one the
    panel sends the user to. The `quiet` status says to nudge in the terminal;
    a user who does that answers where no batch is written, so no transport ever
    hands one over and nothing would clear the stamp — the page would go on telling
    them to do the thing they just did.

    `UserPromptSubmit` is the literal mirror of the `Stop` branch that stamps the
    ending: same sweep over `held_pages`, same place ahead of the early returns,
    same session scope."""
    sibling = tmp_path / "sibling"
    vendoring_model.cmd_init(sibling)
    working(claimed, "answering the first comment")
    working(sibling, "reading the sibling")
    serving(claimed, 1)
    serving(sibling, 2)
    claim_page(sibling)
    hooks_model.cmd_hook(
        "claude-code",
        {"hook_event_name": "Stop", "session_id": "s1", "stop_hook_active": True},
    )
    capsys.readouterr()
    claim_record_10 = service_model.page_claim(claimed)
    assert claim_record_10 is not None
    assert claim_record_10["turn_closed"]
    claim_record_11 = service_model.page_claim(sibling)
    assert claim_record_11 is not None
    assert claim_record_11["turn_closed"]

    handover_before = handed_over(claimed)
    hooks_model.cmd_hook(
        "claude-code", {"hook_event_name": "UserPromptSubmit", "session_id": "s1"}
    )
    capsys.readouterr()
    claim_record_12 = service_model.page_claim(claimed)
    assert claim_record_12 is not None
    assert claim_record_12["turn_closed"] is None
    claim_record_13 = service_model.page_claim(sibling)
    assert claim_record_13 is not None
    assert claim_record_13["turn_closed"] is None
    # Only the stamp moves: what the agent said it was doing stays the agent's.
    assert handed_over(claimed) == handover_before

    # Another session's prompt says nothing about this one's pages.
    hooks_model.cmd_hook(
        "claude-code",
        {"hook_event_name": "Stop", "session_id": "s1", "stop_hook_active": True},
    )
    capsys.readouterr()
    claim_record_14 = service_model.page_claim(claimed)
    assert claim_record_14 is not None
    closed = claim_record_14["turn_closed"]
    assert closed
    hooks_model.cmd_hook(
        "claude-code", {"hook_event_name": "UserPromptSubmit", "session_id": "s2"}
    )
    capsys.readouterr()
    claim_record_15 = service_model.page_claim(claimed)
    assert claim_record_15 is not None
    assert claim_record_15["turn_closed"] == closed
    drop_claim(sibling)


@held_by_pi
def test_a_named_wait_does_not_invent_turn_entry(claimed, capsys):
    """Naming a held page observes it without reopening an ended session turn.

    That ownership action does not acknowledge the output: the batch remains
    pending, and no pickup is recorded until the Stop hook of a turn hands the
    delivery over.
    """
    working(claimed, "answering the first comment")
    hooks_model.cmd_hook(
        "pi",
        {"hook_event_name": "Stop", "session_id": "s1", "stop_hook_active": True},
    )
    capsys.readouterr()
    claim_record_16 = service_model.page_claim(claimed)
    assert claim_record_16 is not None
    assert claim_record_16["turn_closed"]

    serving(claimed, 1)
    append_carried_log_record(
        claimed, {"kind": "comment", "id": "c1", "author": "user", "text": "one"}
    )
    handover_before = handed_over(claimed)

    assert session_model.cmd_wait(claimed) == 0
    capsys.readouterr()
    claim_record_17 = service_model.page_claim(claimed)
    assert claim_record_17 is not None
    assert claim_record_17["turn_closed"]
    assert handed_over(claimed) == handover_before
    assert acknowledged_through(claimed) == 0
    assert not any(
        event["kind"] == "pickup" for event in events_model.read_events(claimed)
    )

    sessions_model.prompt_turn("s1")
    # The Stop hook carries the batch into the turn it holds open, asked again
    # for the same turn or not.
    hooks_model.cmd_hook(
        "pi",
        {"hook_event_name": "Stop", "session_id": "s1", "stop_hook_active": True},
    )
    reason = continued(capsys.readouterr().out)
    [batch] = inlined(reason)["batches"]
    assert [event["id"] for event in batch["events"]] == ["c1"]
    claim_record_18 = service_model.page_claim(claimed)
    assert claim_record_18 is not None
    assert claim_record_18["turn_closed"] is None

    # A batch this session never took says nothing about its turn: the successor
    # that delivers it is the one whose turn opened.
    hooks_model.cmd_hook(
        "pi",
        {"hook_event_name": "Stop", "session_id": "s1", "stop_hook_active": True},
    )
    capsys.readouterr()
    claim_record_19 = service_model.page_claim(claimed)
    assert claim_record_19 is not None
    closed = claim_record_19["turn_closed"]
    assert closed
    append_carried_log_record(
        claimed, {"kind": "comment", "id": "c2", "author": "user", "text": "two"}
    )
    sessions_model.open_session_turn("s2")
    claim_record_20 = service_model.page_claim(claimed)
    assert claim_record_20 is not None
    assert claim_record_20["turn_closed"] == closed


def test_a_stop_leaves_input_arriving_at_the_end_to_a_turn_of_its_own(
    claimed, interactive, capsys
):
    """Where a watch follows the turn, its Stop hands no input over. Continuing the
    turn would have the agent write one more message, and Claude Code's focus view
    shows a turn's final message alone, so the reply to that input would stand in
    place of the answer the turn had written. The turn ends on its answer, and the
    watch, which wakes once the turn closes, gives the input a turn whose prompt
    hook hands it over."""
    claim_record_21 = service_model.page_claim(claimed)
    assert claim_record_21 is not None
    turn = claim_record_21["turn"]
    comment = append_carried_log_record(
        claimed, {"kind": "comment", "author": "user", "text": "and this?"}
    )

    hooks_model.cmd_hook("claude-code", {"hook_event_name": "Stop", "session_id": "s1"})
    assert capsys.readouterr().out == ""
    claim_record_22 = service_model.page_claim(claimed)
    assert claim_record_22 is not None
    assert claim_record_22["turn_closed"]
    assert acknowledged_through(claimed) < comment["seq"]

    hooks_model.cmd_hook(
        "claude-code", {"hook_event_name": "UserPromptSubmit", "session_id": "s1"}
    )
    context = json.loads(capsys.readouterr().out)["hookSpecificOutput"][
        "additionalContext"
    ]
    [batch] = inlined(context)["batches"]
    assert [event["id"] for event in batch["events"]] == [comment["id"]]
    claim = service_model.page_claim(claimed)
    assert claim is not None
    assert claim["turn"] != turn
    *_, pickup = (e for e in events_model.read_events(claimed) if e["kind"] == "pickup")
    assert (pickup["kind"], pickup["turn"]) == ("pickup", claim["turn"])


@held_by_pi
def test_a_stop_that_hands_over_input_keeps_the_turn_open(claimed, capsys):
    """Under `pi --print` no watch follows the run, so input that arrives as the
    turn ends goes into that same turn: the Stop that hands it over continues it,
    and the turn it hands the input to is the one still running, not closed, and
    not closed and reopened as another. The repeated Stop that follows with
    nothing new is the turn really ending."""
    session = service_model.page_claim(claimed)
    assert session is not None
    lease_path_2 = leases_model.waiter_lease_path(claimed, session["id"])
    assert lease_path_2 is not None
    assert session is not None
    lease = leases_model.take_wait_lease(lease_path_2)
    assert lease
    comment = append_carried_log_record(
        claimed, {"kind": "comment", "author": "user", "text": "and this?"}
    )

    hooks_model.cmd_hook("pi", {"hook_event_name": "Stop", "session_id": "s1"})
    answer = json.loads(capsys.readouterr().out)
    envelope = inlined(continued(answer))
    [batch] = envelope["batches"]
    assert [event["id"] for event in batch["events"]] == [comment["id"]]
    claim = service_model.page_claim(claimed)
    assert claim is not None
    assert (claim["turn"], claim["turn_closed"]) == (session["turn"], None)
    *_, pickup = (e for e in events_model.read_events(claimed) if e["kind"] == "pickup")
    assert (pickup["kind"], pickup["turn"]) == ("pickup", session["turn"])

    hooks_model.cmd_hook(
        "pi",
        {"hook_event_name": "Stop", "session_id": "s1", "stop_hook_active": True},
    )
    assert capsys.readouterr().out == ""
    claim_record_23 = service_model.page_claim(claimed)
    assert claim_record_23 is not None
    assert claim_record_23["turn_closed"]
    leases_model.release_lease(lease)


@held_by_pi
def test_a_repeated_stop_is_held_open_only_by_the_users_input(claimed, capsys):
    """A repeated Stop takes the user's input into the turn, and nothing else. A
    page's own errors and a worker's reports arrive unpaced, so a turn that
    blocked on each would never end; they stay pending for the next turn, and go
    in with the user's move when one arrives."""
    error = append_carried_log_record(
        claimed, {"kind": "error", "author": "page", "text": "a widget threw"}
    )
    repeated = {"hook_event_name": "Stop", "session_id": "s1", "stop_hook_active": True}

    hooks_model.cmd_hook("pi", repeated)
    assert capsys.readouterr().out == ""
    assert acknowledged_through(claimed) == 0
    assert [
        event["id"]
        for event in transaction_model.unacknowledged(
            events_model.read_events(claimed), 0
        )
    ] == [error["id"]]

    comment = append_carried_log_record(
        claimed, {"kind": "comment", "author": "user", "text": "is it broken?"}
    )
    sessions_model.prompt_turn("s1")
    hooks_model.cmd_hook("pi", repeated)
    answer = json.loads(capsys.readouterr().out)
    envelope = inlined(continued(answer))
    [batch] = envelope["batches"]
    assert [event["id"] for event in batch["events"]] == [error["id"], comment["id"]]
    assert handed(claimed, error["id"]) and handed(claimed, comment["id"])
    assert acknowledged_through(claimed) == last_deliverable_seq(claimed)
    hooks_model.cmd_hook("pi", repeated)
    assert capsys.readouterr().out == ""


def test_a_page_that_changed_hands_before_its_ack_keeps_its_input(
    claimed, tmp_path, monkeypatch, capsys
):
    """The hook records a delivery only for the pages its session still holds as it
    records, and hands over inline only what it recorded: a pointer in its place
    would leave opened pickups the next hook confirms though the model read none of
    them. A page another session took after capture keeps its input pending, and
    once this session holds it again, its next hook hands that input over."""
    moved = tmp_path / "a-moved"  # ahead of `claimed` in the walk's path order
    shutil.copytree(claimed, moved)
    claim_page(moved)
    comments = {
        page: append_carried_log_record(
            page, {"kind": "comment", "author": "user", "text": f"on {page.name}"}
        )
        for page in (moved, claimed)
    }
    freeze = hook_transport_model.freeze_delivery

    def freeze_then_transfer(batches, **kwargs):
        delivery = freeze(batches, **kwargs)
        monkeypatch.setenv("CLAUDE_CODE_SESSION_ID", "s2")
        claim_page(moved)
        monkeypatch.setenv("CLAUDE_CODE_SESSION_ID", "s1")
        return delivery

    monkeypatch.setattr(hook_transport_model, "freeze_delivery", freeze_then_transfer)
    hooks_model.cmd_hook(
        "claude-code", {"hook_event_name": "UserPromptSubmit", "session_id": "s1"}
    )
    [batch] = inlined(
        json.loads(capsys.readouterr().out)["hookSpecificOutput"]["additionalContext"]
    )["batches"]
    assert (batch["page"], [event["id"] for event in batch["events"]]) == (
        str(claimed),
        [comments[claimed]["id"]],
    )
    [offer] = read_observations(claimed, types=("hook_delivery",))
    [copy] = read_observations(moved, types=("hook_delivery",))
    assert copy == offer
    assert offer["route"] == "inline" and offer["omittedPages"] == [str(moved)]
    assert offer["contextBytes"] < offer["candidateBytes"]
    claim_record_24 = service_model.page_claim(moved)
    assert claim_record_24 is not None
    assert claim_record_24["id"] == "s2"
    assert acknowledged_through(moved) == 0
    assert all(e["kind"] != "pickup" for e in events_model.read_events(moved))
    assert handed(claimed, comments[claimed]["id"])
    # The turn reads it, and its next tool boundary confirms it.
    hooks_model.cmd_hook(
        "claude-code", {"hook_event_name": "PostToolBatch", "session_id": "s1"}
    )
    assert capsys.readouterr().out == ""
    assert acknowledged_through(claimed) >= comments[claimed]["seq"]

    monkeypatch.setattr(hook_transport_model, "freeze_delivery", freeze)
    claim_page(moved)
    hooks_model.cmd_hook(
        "claude-code", {"hook_event_name": "UserPromptSubmit", "session_id": "s1"}
    )
    again = inlined(
        json.loads(capsys.readouterr().out)["hookSpecificOutput"]["additionalContext"]
    )
    [batch] = again["batches"]
    assert (batch["page"], [event["id"] for event in batch["events"]]) == (
        str(moved),
        [comments[moved]["id"]],
    )
    assert handed(moved, comments[moved]["id"])


def test_input_too_large_for_the_turn_goes_as_a_pointer_its_reader_confirms(
    claimed, capsys, monkeypatch
):
    """Claude Code replaces a hook context over its limit with a preview, so
    confirming it on handover would confirm what the model never read. Input that
    large goes as a pointer instead: the hook confirms nothing, and the reader
    confirms after every part reaches its context."""
    harness = claude_code_model.ClaudeCodeHarness
    assert harness.hook_context_bytes is not None
    comment = append_carried_log_record(
        claimed,
        {"kind": "comment", "author": "user", "text": "x" * harness.hook_context_bytes},
    )

    hooks_model.cmd_hook(
        "claude-code", {"hook_event_name": "UserPromptSubmit", "session_id": "s1"}
    )
    context = json.loads(capsys.readouterr().out)["hookSpecificOutput"][
        "additionalContext"
    ]
    assert harness.fits_hook_context(context)
    [delivery_id] = re.findall(r'<leaf-delivery id="(\w+)"', context)
    # The pointer reads as the user's input waiting, like an inline delivery: it
    # opens on how many updates it holds and from which page, and asks to be read
    # before answering.
    opening = context.splitlines()[0]
    assert "1 update" in opening and str(claimed) in opening
    assert f"leaf delivery read {delivery_id}" in opening
    assert acknowledged_through(claimed) == 0
    assert all(e["kind"] != "pickup" for e in events_model.read_events(claimed))

    # Confirmed by reading the pointer: the session's watch is the background Stop
    # hook's, which a wait the model ran would only take the lease from.
    monkeypatch.setattr("leaf.log.observation_log.launched", time.time)
    read = CliRunner().invoke(cli_model.cli, ["delivery", "read", delivery_id])
    assert read.exit_code == 0, read.output
    confirmed = json.loads(read.output)
    assert confirmed["ack"] == "confirmed"
    assert confirmed["acknowledge"] is None
    assert "findings" not in confirmed
    [acknowledged] = heard_next()
    assert acknowledged.startswith(
        f"Leaf's note on `leaf delivery read` ({delivery_id}): "
        f"delivery {delivery_id} acknowledged"
    )
    command = read_observations(claimed, types=("leaf_command",))[-1]
    assert command["command"] == "delivery read"
    assert command["stdoutBytes"] == len(read.stdout_bytes) > 0
    [batch] = confirmed["batches"]
    assert [event["id"] for event in batch["events"]] == [comment["id"]]
    assert acknowledged_through(claimed) == last_deliverable_seq(claimed)


def test_a_pointer_is_handed_once_per_turn_until_its_reader_confirms(claimed, capsys):
    """A pointer leaves its input unconfirmed, so a later tool boundary of the same
    turn would freeze that input again and point at it under a new id: the model
    read the same input twice, two to four times a turn. A tool boundary carries
    only new input, so it hands nothing from a page whose pointer this turn has
    not confirmed, and the page's later input follows once the reader confirms."""
    prompt = {"hook_event_name": "UserPromptSubmit", "session_id": "s1"}
    boundary = {"hook_event_name": "PostToolBatch", "session_id": "s1"}
    assert claude_code_model.ClaudeCodeHarness.hook_context_bytes is not None
    large = append_carried_log_record(
        claimed,
        {
            "kind": "comment",
            "author": "user",
            "text": "x" * claude_code_model.ClaudeCodeHarness.hook_context_bytes,
        },
    )
    hooks_model.cmd_hook("claude-code", prompt)
    context = json.loads(capsys.readouterr().out)["hookSpecificOutput"][
        "additionalContext"
    ]
    [delivery_id] = re.findall(r'<leaf-delivery id="(\w+)"', context)

    later = append_carried_log_record(
        claimed, {"kind": "comment", "author": "user", "text": "And this"}
    )
    hooks_model.cmd_hook("claude-code", boundary)
    assert capsys.readouterr().out == ""
    assert acknowledged_through(claimed) < large["seq"]

    confirmed = CliRunner().invoke(cli_model.cli, ["delivery", "ack", delivery_id])
    assert confirmed.exit_code == 0, confirmed.output
    assert acknowledged_through(claimed) == large["seq"]
    hooks_model.cmd_hook("claude-code", boundary)
    context = json.loads(capsys.readouterr().out)["hookSpecificOutput"][
        "additionalContext"
    ]
    [batch] = inlined(context)["batches"]
    assert [event["id"] for event in batch["events"]] == [later["id"]]

    # A new turn's prompt hands over again whatever a pointer left unconfirmed.
    assert claude_code_model.ClaudeCodeHarness.hook_context_bytes is not None
    unread = append_carried_log_record(
        claimed,
        {
            "kind": "comment",
            "author": "user",
            "text": "y" * claude_code_model.ClaudeCodeHarness.hook_context_bytes,
        },
    )
    hooks_model.cmd_hook("claude-code", boundary)
    [pointed] = re.findall(
        r'<leaf-delivery id="(\w+)"',
        json.loads(capsys.readouterr().out)["hookSpecificOutput"]["additionalContext"],
    )
    sessions_model.close_session_turn("s1")
    hooks_model.cmd_hook("claude-code", prompt)
    # The delivery leads; reminders of the answers owed follow it.
    again, *_ = re.findall(
        r'<leaf-delivery id="(\w+)"',
        json.loads(capsys.readouterr().out)["hookSpecificOutput"]["additionalContext"],
    )
    assert again != pointed
    [batch] = delivery_model.read_delivery(again)["batches"]
    assert [event["id"] for event in batch["events"]] == [unread["id"]]


def test_a_prompt_that_reopens_the_turn_lets_its_tool_boundary_point_again(
    claimed, capsys, monkeypatch
):
    """Escape drops a prompt with its hook's pointer, and Claude Code submits it
    again into the same turn. Whether or not that prompt's own hook hands the input
    over, the pointer the dropped one carried reached no model, so the reopened
    turn's tool boundary points at the input again."""
    assert claude_code_model.ClaudeCodeHarness.hook_context_bytes is not None
    append_carried_log_record(
        claimed,
        {
            "kind": "comment",
            "author": "user",
            "text": "x" * claude_code_model.ClaudeCodeHarness.hook_context_bytes,
        },
    )

    def handed_a_pointer() -> bool:
        context = json.loads(capsys.readouterr().out)["hookSpecificOutput"]
        return bool(
            re.findall(r'<leaf-delivery id="(\w+)"', context["additionalContext"])
        )

    hooks_model.cmd_hook(
        "claude-code", {"hook_event_name": "UserPromptSubmit", "session_id": "s1"}
    )
    assert handed_a_pointer()
    turn_record = sessions_model.session_record("s1")
    assert turn_record is not None
    turn = turn_record["turn"]
    # `turn_opened` counts milliseconds, so the reopening is dated a moment later.
    reopened = (
        datetime.fromisoformat(turn_record["turn_opened"]) + timedelta(milliseconds=1)
    ).isoformat(timespec="milliseconds")
    with monkeypatch.context() as clock:
        clock.setattr(sessions_model, "now_iso", lambda: reopened)
        sessions_model.prompt_turn("s1")
    turn_record_2 = sessions_model.session_record("s1")
    assert turn_record_2 is not None
    assert turn_record_2["turn"] == turn
    hooks_model.cmd_hook(
        "claude-code", {"hook_event_name": "PostToolBatch", "session_id": "s1"}
    )
    assert handed_a_pointer()


def test_pi_takes_input_of_any_size_inline(page_dir, monkeypatch, capsys):
    """Leaf's Pi extension adds a hook's context to the session at any size, so
    input too large for Claude Code's context reaches Pi's whole and confirmed."""
    for name in harness_model.IDENTITY_VARIABLES:
        monkeypatch.delenv(name, raising=False)
    monkeypatch.setenv("PI_SESSION_ID", "s1")
    monkeypatch.setenv("LEAF_PI_PID", str(os.getpid()))
    claim_page(page_dir)
    assert claude_code_model.ClaudeCodeHarness.hook_context_bytes is not None
    text = "x" * claude_code_model.ClaudeCodeHarness.hook_context_bytes
    comment = append_carried_log_record(
        page_dir, {"kind": "comment", "author": "user", "text": text}
    )

    hooks_model.cmd_hook("pi", {"hook_event_name": "Stop", "session_id": "s1"})
    [batch] = inlined(continued(capsys.readouterr().out))["batches"]
    assert [(event["id"], event["text"]) for event in batch["events"]] == [
        (comment["id"], text)
    ]
    assert acknowledged_through(page_dir) == last_deliverable_seq(page_dir)


def test_claude_codes_turn_confirms_what_its_hooks_hand_over(claimed, capsys):
    """Claude Code's prompt hook runs as every turn begins, including the one a
    background wait's ending opens, and its PostToolBatch hook between steps; each hands
    the turn the whole pending delivery inline, so the move reads Delivered as the
    hook hands it over, the envelope names no acknowledgement, and the model runs
    none. Claude Code reads that output only once the hook exits and may still drop
    it, so the next hook records the ack of what the transcript shows reached
    the model's context; until then nothing offers the move again."""
    working(claimed, "revising")
    comment = append_carried_log_record(
        claimed, {"kind": "comment", "author": "user", "text": "hi"}
    )
    assert page_state(claimed)["user_unacknowledged"] == 1
    [workflow] = page_state(claimed)["workflows"]
    assert (workflow["state"], workflow["taken_in"]) == ("waiting", False)
    # A running wait changes nothing: it only wakes the session.
    session = service_model.page_claim(claimed)
    assert session is not None
    lease_path_3 = leases_model.waiter_lease_path(claimed, session["id"])
    assert lease_path_3 is not None
    assert session is not None
    lease = leases_model.take_wait_lease(lease_path_3)
    assert lease
    hooks_model.cmd_hook(
        "claude-code", {"hook_event_name": "UserPromptSubmit", "session_id": "s1"}
    )
    context = json.loads(capsys.readouterr().out)["hookSpecificOutput"][
        "additionalContext"
    ]
    leases_model.release_lease(lease)
    payload = inlined(context)
    assert payload["acknowledge"] is None
    [batch] = payload["batches"]
    assert [event["id"] for event in batch["events"]] == [comment["id"]]
    [workflow] = page_state(claimed)["workflows"]
    assert (workflow["state"], workflow["taken_in"]) == ("waiting", True)
    assert page_state(claimed)["user_unacknowledged"] == 1
    with transaction_model.PageTransaction(claimed) as page:
        assert delivery_model.deliverable(page) == []
    *_, pickup = (e for e in events_model.read_events(claimed) if e["kind"] == "pickup")
    claim = service_model.page_claim(claimed)
    assert (pickup["kind"], pickup["phase"], pickup["events"]) == (
        "pickup",
        "opened",
        [comment["id"]],
    )
    assert claim is not None
    assert (pickup["session"], pickup["turn"]) == (claim["id"], claim["turn"])

    # Input that arrives during the turn enters it at its next tool boundary.
    later = append_carried_log_record(
        claimed, {"kind": "comment", "author": "user", "text": "one more"}
    )
    hooks_model.cmd_hook(
        "claude-code", {"hook_event_name": "PostToolBatch", "session_id": "s1"}
    )
    boundary = json.loads(capsys.readouterr().out)["hookSpecificOutput"]
    assert boundary["hookEventName"] == "PostToolBatch"
    later_delivery = inlined(boundary["additionalContext"])
    assert later_delivery["acknowledge"] is None
    [batch] = later_delivery["batches"]
    assert [event["id"] for event in batch["events"]] == [later["id"]]
    # The boundary confirmed the prompt's handover and left its own to the next hook.
    assert acknowledged_through(claimed) == comment["seq"]
    *_, pickup = (e for e in events_model.read_events(claimed) if e["kind"] == "pickup")
    assert (pickup["kind"], pickup["events"], pickup["turn"]) == (
        "pickup",
        [later["id"]],
        claim["turn"],
    )
    hooks_model.cmd_hook("claude-code", {"hook_event_name": "Stop", "session_id": "s1"})
    capsys.readouterr()
    assert page_state(claimed)["user_unacknowledged"] == 0


def save_letter(page_dir: Path, words: str) -> dict:
    """The user's edit of a draft that asks nothing, on a page given one."""
    source = page_dir / "index.html"
    if "lf-draft" not in source.read_text():
        source.write_text(
            PAGE.replace(
                "</section>",
                '<lf-draft id="letter"><pre>Pay by 8 January.</pre></lf-draft></section>',
            )
        )
        stamp_version(page_dir)
    return append_command(
        page_dir,
        {
            "kind": "action",
            "author": "user",
            "revision": 1,
            "widget": "letter",
            "verb": "edit",
            "detail": {"value": words},
            "answered": True,
        },
    )


def test_the_transcript_confirms_a_change_that_went_after_the_last_comment(
    claimed, capsys, monkeypatch
):
    """The user comments and then saves the letter while a tool runs, and its boundary
    hands over both, which the letter's mark then says was delivered. Once the
    transcript shows them, the ack passes the edit as well as the comment, so the agent
    hears of it once, and hears if the user takes it back."""
    contexts = []
    monkeypatch.setattr(
        claude_code_model.ClaudeCodeHarness,
        "entered_context",
        lambda harness, payload, marker: contexts,
    )

    def boundary() -> list[str]:
        hooks_model.cmd_hook(
            "claude-code", {"hook_event_name": "PostToolBatch", "session_id": "s1"}
        )
        context = json.loads(capsys.readouterr().out)["hookSpecificOutput"][
            "additionalContext"
        ]
        contexts.append(context)
        [batch] = inlined(context)["batches"]
        return [event["id"] for event in batch["events"]]

    def comment(text: str) -> dict:
        return append_carried_log_record(
            claimed, {"kind": "comment", "author": "user", "text": text}
        )

    def mark() -> tuple[str, str, bool]:
        [letter] = [
            workflow
            for workflow in page_state(claimed)["workflows"]
            if workflow["subject"] == {"kind": "widget", "id": "letter"}
        ]
        return letter["input"], letter["state"], letter["taken_in"]

    first = save_letter(claimed, "Pay by 13 January.")
    asked = comment("Thanks, please send it.")
    second = save_letter(claimed, "Pay by 15 January.")
    assert mark() == (second["id"], "waiting", False)
    assert boundary() == [asked["id"], second["id"]]
    assert mark() == (second["id"], "waiting", True)
    again = comment("Is it sent?")
    assert boundary() == [again["id"]]
    assert acknowledged_through(claimed) == second["seq"]

    undo = append_command(
        claimed,
        {"kind": "undo", "author": "user", "undoes": second["id"], "answered": True},
    )
    last = comment("I put the date back.")
    assert mark() == (first["id"], "waiting", False)
    assert boundary() == [first["id"], undo["id"], last["id"]]
    assert mark() == (first["id"], "waiting", True)


def test_a_saved_draft_alone_wakes_no_claude_code_session(
    claimed, interactive, monkeypatch, capsys
):
    """Nothing asks for the agent, so no hook hands the edit over, no Stop holds the
    turn, the watch after it ends without a wake, and the server sends no nudge."""
    serving(claimed, 1)
    save_letter(claimed, "Pay by 13 January.")
    for event in ("PostToolBatch", "Stop"):
        hooks_model.cmd_hook(
            "claude-code", {"hook_event_name": event, "session_id": "s1"}
        )
        assert capsys.readouterr().out == ""
    nudged = []
    monkeypatch.setattr(
        claude_code_model.ClaudeCodeHarness,
        "nudge",
        lambda harness, line, **_kw: nudged.append(line()) or True,
    )
    runs = iter([True])
    monkeypatch.setattr(
        claude_code_model.ClaudeCodeHarness,
        "process_runs",
        lambda harness: next(runs, False),
    )
    monkeypatch.setattr(
        session_model.Watch, "await_news", lambda watch, mark, timeout=0: False
    )
    stop = {"hook_event_name": "Stop", "session_id": "s1"}
    assert hooks_model.cmd_watch("claude-code", stop) is None
    wake_model.wake_pending_page(claimed)
    assert nudged == []


def prompt_watch(
    prompt_id: str, monkeypatch
) -> tuple[threading.Thread, list, threading.Event]:
    """Start the watch Claude Code's prompt registration starts in the background, and
    return once its first pass has read the pages, with the list its wake lands in
    and an event each pass sets as it goes back to waiting."""
    passed = threading.Event()
    await_news = session_model.Watch.await_news

    def after_a_pass(watch, mark, *args, **kwargs):
        passed.set()
        return await_news(watch, mark, *args, **kwargs)

    monkeypatch.setattr(session_model.Watch, "await_news", after_a_pass)
    outcome = []
    payload = {
        "hook_event_name": "UserPromptSubmit",
        "session_id": "s1",
        "prompt_id": prompt_id,
    }
    watch = threading.Thread(
        target=lambda: outcome.append(hooks_model.cmd_watch("claude-code", payload))
    )
    watch.start()
    assert passed.wait(STATED_TIMEOUT), "the prompt's watch never read the pages"
    return watch, outcome, passed


@pytest.mark.parametrize("prompt", ["queued", "typed"])
def test_a_prompt_escape_dropped_is_handed_its_input_again_after_one_wake(
    claimed, interactive, context_record, monkeypatch, capsys, prompt
):
    """Escape while another plugin's prompt hook still runs drops the whole prompt,
    Leaf's context with it, after Leaf's hook has handed its delivery over, and the
    transcript shows none of it. Claude Code's record then reads idle, so the turn
    reads ended and what it was handed is input again: an update that owes a reply,
    one that owes none, and the draft the user had saved before them, which only goes
    along with input.

    Claude Code submits a queued prompt, such as a watch's wake, again under a prompt
    id of its own (46 ms after the Escape at 2.1.316). That prompt's hook hands the
    input over again, and its watch takes over from the dropped prompt's. So the
    dropped prompt's watch wakes nobody, even when a write to the page, such as a
    thread's new title, makes it look in the moment before that submission; its wake
    would open a second turn for input the first had taken. A typed prompt goes back
    to the composer, where nothing submits it, so that watch wakes the session once
    no successor has come within the hooks' time, and the woken prompt is handed the
    input again. Once the transcript shows it, the next hook confirms."""
    saved = save_letter(claimed, "Pay by 13 January.")
    asked = append_carried_log_record(
        claimed, {"kind": "comment", "author": "user", "text": "which ships first?"}
    )
    withdrawn = append_carried_log_record(
        claimed, {"kind": "comment", "author": "user", "text": "never mind"}
    )
    resolve = append_carried_log_record(
        claimed, {"kind": "resolve", "author": "user", "thread": withdrawn["id"]}
    )
    serving(claimed, 1)
    sessions_model.record_hook_seen("s1")
    live = {
        "state": "busy",
        "since": datetime.now().astimezone().isoformat(),
    }
    monkeypatch.setattr(
        claude_code_model.ClaudeCodeHarness, "live_turn", lambda harness: dict(live)
    )

    def handed_over(prompt_id: str) -> list[str]:
        hooks_model.cmd_hook(
            "claude-code",
            {
                "hook_event_name": "UserPromptSubmit",
                "session_id": "s1",
                "prompt_id": prompt_id,
            },
        )
        context = json.loads(capsys.readouterr().out)["hookSpecificOutput"][
            "additionalContext"
        ]
        [batch] = inlined(context)["batches"]
        return [event["id"] for event in batch["events"]]

    def retitled(title: str) -> None:
        """Write a thread title, which moves the log without adding input."""
        append_carried_log_record(
            claimed,
            {
                "kind": "thread_title",
                "author": "agent",
                "agent": "Claude",
                "session": "s1",
                "thread": asked["id"],
                "title": title,
            },
        )

    updates = [saved["id"], asked["id"], withdrawn["id"], resolve["id"]]
    context_record.dropped = {"p1"}
    assert handed_over("p1") == updates
    # While the turn runs, its prompt's watch wakes nobody.
    watch, outcome, passed = prompt_watch("p1", monkeypatch)
    assert outcome == []

    live.update(state="idle", since=datetime.now().astimezone().isoformat())
    with transaction_model.PageTransaction(claimed) as page:
        assert [event["id"] for event in delivery_model.deliverable(page)] == updates
    passed.clear()
    retitled("Which ships first")
    wait_for(
        lambda: passed.is_set() or not watch.is_alive(),
        bool,
        failure="the watch never looked again",
    )
    assert outcome == [], "the dropped prompt's watch woke the session"

    if prompt == "queued":
        live.update(state="busy", since=datetime.now().astimezone().isoformat())
        assert handed_over("p2") == updates
        successor = session_model.Watch(harness_model.session_harness())
        assert successor.acquire(supersede=True)
        try:
            watch.join(timeout=STATED_TIMEOUT)
            assert outcome == [None]
        finally:
            successor.release()
    else:
        # No grace left: the dropped prompt's successor is already overdue.
        monkeypatch.setattr(session_model, "SUCCESSOR_S", 0)
        retitled("Which ships first, and when")
        watch.join(timeout=STATED_TIMEOUT)
        [woke] = outcome
        assert woke.startswith(f"{claimed} has new input")
        assert acknowledged_through(claimed) == 0
        assert handed_over("p2") == updates
    hooks_model.cmd_hook(
        "claude-code",
        {"hook_event_name": "PreToolUse", "session_id": "s1", "prompt_id": "p2"},
    )
    assert acknowledged_through(claimed) == resolve["seq"]


def test_input_that_never_enters_the_conversation_wakes_the_session_twice(
    claimed, interactive, context_record, monkeypatch
):
    """A wake opens a turn, which the user pays for, and that turn's prompt hook hands
    over the comment it was for. Where the comment never enters the conversation, each
    turn ends with it still waiting. So it opens two turns and then waits. Newer input
    opens two of its own, and input that does enter counts against none that follows."""

    class NothingToWakeFor(Exception):
        """The watch read its page whole and went on to wait for news."""

    def waits(*_args, **_kwargs):
        raise NothingToWakeFor

    monkeypatch.setattr(session_model.Watch, "await_news", waits)
    serving(claimed, 1)
    ran = []

    def hook(event: str) -> None:
        payload = {"hook_event_name": event, "session_id": "s1"}
        hooks_model.cmd_hook("claude-code", {**payload, "prompt_id": f"p{len(ran)}"})

    def comment_opens(text: str, *, enters: bool) -> int:
        """How many turns a comment opens before the watch finds nothing to wake for."""
        append_carried_log_record(
            claimed, {"kind": "comment", "author": "user", "text": text}
        )
        opened = 0
        stop = {"hook_event_name": "Stop", "session_id": "s1"}
        try:
            while woke := hooks_model.cmd_watch("claude-code", stop):
                # A turn answers nothing, so Leaf also reminds it of what it was handed.
                opened += "has new input" in woke
                assert opened < 5, "the watch goes on waking the session"
                ran.append(text)
                if not enters:
                    context_record.dropped.add(f"p{len(ran)}")
                hook("UserPromptSubmit")
                hook("Stop")
        except NothingToWakeFor:
            return opened
        raise AssertionError("the watch ended without waking the session")

    hook("UserPromptSubmit")
    hook("Stop")
    assert comment_opens("first", enters=False) == 2
    assert comment_opens("second", enters=False) == 2
    for text in ("third", "fourth", "fifth"):
        assert comment_opens(text, enters=True) == 1


def test_the_server_nudges_a_first_claiming_turn_escape_left_unwatched(
    claimed, interactive, monkeypatch
):
    """The turn that first claims a page started its prompt's watch before the
    session held one, so that watch ended at once (`hooks.cmd_watch`), and Escape
    ends the turn with no Stop hook to start another. The page's server reads the
    turn interrupted in Claude Code's record and messages the session for the
    comment that arrived meanwhile. While a watch holds the lease it sends nothing,
    since that watch wakes the session itself."""
    serving(claimed, 1)
    live = {
        "state": "busy",
        "since": datetime.now().astimezone().isoformat(),
    }
    monkeypatch.setattr(
        claude_code_model.ClaudeCodeHarness, "live_turn", lambda harness: dict(live)
    )
    nudged = []
    monkeypatch.setattr(
        claude_code_model.ClaudeCodeHarness,
        "nudge",
        lambda harness, line, **_kw: nudged.append(line()) or True,
    )
    append_carried_log_record(
        claimed, {"kind": "comment", "author": "user", "text": "which ships first?"}
    )
    server = publisher_model.PageListingPublisher(claimed, "fixture-server")
    server.refresh()
    assert nudged == []

    live.update(state="idle", since=datetime.now().astimezone().isoformat())
    lease_path_4 = leases_model.waiter_lease_path(claimed, "s1")
    assert lease_path_4 is not None
    lease = leases_model.take_wait_lease(lease_path_4)
    server.live_until = 0
    server.refresh()
    assert nudged == []

    leases_model.release_lease(lease)
    server.live_until = 0
    server.refresh()
    assert nudged == [
        f"leaf wake: {claimed} has new input, which arrives with this message. "
        "The user wrote “which ships first?”"
    ]


def test_claude_codes_transcript_says_which_handovers_reached_the_model(tmp_path):
    """Claude Code writes a `hook_additional_context` record once a hook's output
    joins the conversation (the shape below is 2.1.310's), and none for a prompt
    Escape dropped. A reminder, another hook's context, a record still being written
    and a missing transcript show nothing."""
    delivery = {"batches": [{"events": [{"id": "e1"}, {"id": "e2"}]}]}
    inline = "\n".join([delivery_model.inline_context(delivery), "Leaf needs"])
    records = [
        {"type": "user", "promptId": "p1", "message": {"content": "hi"}},
        {
            "type": "attachment",
            "attachment": {
                "type": "hook_additional_context",
                "content": [inline],
                "hookName": "PostToolBatch",
            },
        },
        {
            "type": "attachment",
            "attachment": {
                "type": "hook_additional_context",
                "content": ["Leaf needs attention: e3 is owed"],
            },
        },
    ]
    transcript = tmp_path / "session.jsonl"
    # The last record is still being written, so it ends partway through.
    being_written = json.dumps({**records[1], "uuid": "late"}).replace("e2", "e4")
    transcript.write_text(
        "".join(json.dumps(record) + "\n" for record in records)
        + being_written[: being_written.index("e4") + 5]
    )
    entered = claude_code_model.claude_code_entered
    opening = delivery_model.INLINE_OPENING
    assert entered(transcript, opening) == [inline]
    assert entered(tmp_path / "missing.jsonl", opening) == []
    (tmp_path / "empty.jsonl").write_text("")
    assert entered(tmp_path / "empty.jsonl", opening) == []
    assert (
        claude_code_model.ClaudeCodeHarness.hook_payload(
            {"hook_event_name": "Stop", "prompt_id": "p1"}
        )["turn_id"]
        == "p1"
    )


def test_claude_codes_transcript_says_which_prompts_escape_dropped(tmp_path):
    """Claude Code writes a prompt's record, which names its `promptId`, once the
    prompt's hooks let it through, and nothing of a prompt Escape dropped while they
    ran (the shape below is 2.1.316's). A record that only mentions a prompt's id,
    such as a tool's output, doesn't show it ran. A missing or empty transcript, or a
    payload naming none, can't tell, so no prompt reads as dropped there."""
    transcript = tmp_path / "session.jsonl"
    records = [
        {"type": "user", "promptId": "p1", "message": {"content": "hi"}},
        {
            "type": "user",
            "promptId": "p3",
            "message": {"content": [{"type": "tool_result", "content": "p2 ended"}]},
        },
    ]
    transcript.write_text("".join(json.dumps(record) + "\n" for record in records))
    dropped = claude_code_model.claude_code_prompt_dropped
    assert [dropped(transcript, prompt) for prompt in ("p1", "p2", "p3")] == [
        False,
        True,
        False,
    ]
    assert not dropped(tmp_path / "missing.jsonl", "p2")
    (tmp_path / "empty.jsonl").write_text("")
    assert not dropped(tmp_path / "empty.jsonl", "p2")
    harness = claude_code_model.ClaudeCodeHarness("s1", "Claude")
    assert harness.prompt_dropped({"transcript_path": str(transcript)}, "p2")
    assert not harness.prompt_dropped({}, "p2")


def test_an_ack_never_passes_a_handover_the_transcript_does_not_show(
    claimed, interactive, monkeypatch, capsys
):
    """A Claude Code before 2.1.196 names no turn in its hooks, so the prompt it
    submits again after Escape dropped one renews Leaf's turn rather than opening
    another, and the comment handed into the dropped prompt still reads as awaiting
    its ack. A comment the next tool boundary hands over then reaches the
    transcript alone. The cursor passes an input only with every one before it, so
    the ack stops short of the dropped comment, and once the turn ends that
    comment is input again rather than received unseen."""
    shown: set[str] = set()
    monkeypatch.setattr(
        claude_code_model.ClaudeCodeHarness,
        "entered_context",
        lambda harness, payload, marker: entered_contexts(harness, shown),
    )

    def hook(event: str) -> str:
        hooks_model.cmd_hook(
            "claude-code", {"hook_event_name": event, "session_id": "s1"}
        )
        return capsys.readouterr().out

    dropped = append_carried_log_record(
        claimed, {"kind": "comment", "author": "user", "text": "which ships first?"}
    )
    assert dropped["id"] in hook("UserPromptSubmit")
    # Escape drops that prompt, and Claude Code submits it again.
    hook("UserPromptSubmit")
    later = append_carried_log_record(
        claimed, {"kind": "comment", "author": "user", "text": "one more"}
    )
    assert later["id"] in hook("PostToolBatch")
    shown.add(later["id"])
    hook("PostToolBatch")
    assert acknowledged_through(claimed) < dropped["seq"]

    hook("Stop")
    with transaction_model.PageTransaction(claimed) as page:
        assert dropped["id"] in [
            event["id"] for event in delivery_model.deliverable(page)
        ]


def test_a_step_opens_a_claude_code_turn_no_prompt_hook_named(claimed, capsys):
    """A claim's new lifetime mints a turn before any hook names one, and a prompt
    the user types while a turn runs gets its prompt hook at once under that turn's
    `prompt_id`, after which Escape submits it as a turn of its own under a new one
    (Claude Code 2.1.310). Either way the next step names a turn no prompt hook did,
    and it opens that turn, so its tool boundaries hand over input and its Stop hook
    closes it rather than passing over a turn Leaf does not know."""

    def hook(event: str, prompt: str) -> str:
        hooks_model.cmd_hook(
            "claude-code",
            {"hook_event_name": event, "session_id": "s1", "prompt_id": prompt},
        )
        return capsys.readouterr().out

    turn_record_5 = sessions_model.session_record("s1")
    assert turn_record_5 is not None
    assert not turn_record_5["provider"]
    hook("PostToolBatch", "p9")
    turn_record_6 = sessions_model.session_record("s1")
    assert turn_record_6 is not None
    assert turn_record_6["turn"] == "p9"
    hook("Stop", "p9")
    turn_record_7 = sessions_model.session_record("s1")
    assert turn_record_7 is not None
    assert turn_record_7["turn_closed"] is not None

    hook("UserPromptSubmit", "p10")
    # Typed while p10 runs; Escape ends p10 and the typed prompt runs as p11.
    hook("UserPromptSubmit", "p10")
    comment = append_carried_log_record(
        claimed, {"kind": "comment", "author": "user", "text": "which ships first?"}
    )
    assert comment["id"] in hook("PostToolBatch", "p11")
    turn_record_8 = sessions_model.session_record("s1")
    assert turn_record_8 is not None
    assert turn_record_8["turn"] == "p11"
    hook("Stop", "p11")
    turn_record_9 = sessions_model.session_record("s1")
    assert turn_record_9 is not None
    assert turn_record_9["turn_closed"] is not None


def test_a_claude_code_turn_run_under_a_closed_prompt_hears_its_input(claimed, capsys):
    """Another session's message that opens a turn as a Stop ends runs under the
    prompt of the turn before it (Claude Code 2.1.330), whose turn Leaf holds closed.
    Its tool boundaries and the prompt hook a wake joining it runs still hand over
    the input waiting, and its Stop closes it, each time Claude Code runs another
    turn under that prompt."""

    def hook(event: str) -> str:
        hooks_model.cmd_hook(
            "claude-code",
            {"hook_event_name": event, "session_id": "s1", "prompt_id": "p1"},
        )
        return capsys.readouterr().out

    hook("UserPromptSubmit")
    hook("Stop")
    for event in ("PostToolBatch", "UserPromptSubmit"):
        record = sessions_model.session_record("s1")
        assert record is not None and record["turn_closed"] is not None
        comment = append_carried_log_record(
            claimed, {"kind": "comment", "author": "user", "text": "which first?"}
        )
        assert comment["id"] in hook(event)
        record = sessions_model.session_record("s1")
        assert record is not None and record["turn_closed"] is None
        receive_through(claimed, comment["seq"])
        hook("Stop")


def test_a_tool_boundary_reminds_the_agent_of_a_status_line_left_standing(
    claimed, capsys
):
    """Each renewal interval, a tool boundary tells the agent how long its status
    line has stood once that reaches the interval, naming the command that
    restates it. A page put down to wait for the user shows no status line, so it
    is never reminded however long it waits."""

    def hook(event: str) -> str:
        hooks_model.cmd_hook(
            "claude-code",
            {"hook_event_name": event, "session_id": "s1", "prompt_id": "p1"},
        )
        return capsys.readouterr().out

    stood = datetime.now().astimezone() - timedelta(minutes=3)

    def check_due():
        sessions_model.SESSION_RUNTIME.write(
            cleanup_model.session_file("s1", sessions_model.RUNTIME_SUFFIX),
            {
                **(sessions_model.session_runtime("s1") or {}),
                "status_checked_at": stood.timestamp(),
            },
        )

    hook("UserPromptSubmit")
    start = declare_work(claimed, "reading the traces", session="s1")
    assert hook("PostToolBatch") == ""

    declare_work(
        claimed,
        "reading the traces",
        ts=stood.isoformat(timespec="seconds"),
        session="s1",
    )
    # Checked a moment ago, when the line was fresh: the next check is due later.
    assert hook("PostToolBatch") == ""
    check_due()
    context = json.loads(hook("PostToolBatch"))["hookSpecificOutput"][
        "additionalContext"
    ]
    assert '"reading the traces" for 3 min' in context
    assert f"leaf task status {claimed} {start['item']} running" in context
    assert hook("PostToolBatch") == ""

    declare_status(claimed, ts=stood.isoformat(timespec="seconds"), session="s1")
    assert activity_reading(claimed)["state"] != "running"
    check_due()
    assert hook("PostToolBatch") == ""


def test_a_busy_turn_is_reminded_of_a_missing_line_only_where_it_owes_an_answer(
    claimed, capsys
):
    """Claude Code says busy of a session for the whole of its turn, and every page
    the session holds reads working by it. A page the agent owes no answer is not
    asking for a line, so its tool boundaries stay quiet however long the turn
    runs, even with an open task the agent may have left for later while it works
    elsewhere. Once the page holds an update the agent owes, a boundary asks the
    agent to say what it is doing."""

    def hook(event: str) -> str:
        hooks_model.cmd_hook(
            "claude-code",
            {"hook_event_name": event, "session_id": "s1", "prompt_id": "p1"},
        )
        return capsys.readouterr().out

    registry = claude_code_model.claude_code_sessions()
    registry.mkdir(parents=True, exist_ok=True)
    cleanup_model.write_json(
        registry / f"{os.getpid()}.json",
        {
            "pid": os.getpid(),
            "sessionId": "s1",
            "status": "busy",
            "statusUpdatedAt": int(time.time() * 1000),
        },
    )
    stood = datetime.now().astimezone() - timedelta(minutes=3)

    def check_due():
        sessions_model.SESSION_RUNTIME.write(
            cleanup_model.session_file("s1", sessions_model.RUNTIME_SUFFIX),
            {
                **(sessions_model.session_runtime("s1") or {}),
                "status_checked_at": stood.timestamp(),
            },
        )

    hook("UserPromptSubmit")
    assert hook("PostToolBatch") == ""
    claim = service_model.page_claim(claimed)
    assert claim is not None
    record_claim(
        claimed, **{**claim, "turn_opened": stood.isoformat(timespec="seconds")}
    )
    assert activity_reading(claimed)["state"] == "running"
    check_due()
    assert hook("PostToolBatch") == ""

    opened = CliRunner().invoke(
        cli_model.cli, ["task", "create", str(claimed), "page", "--title", "Fit S"]
    )
    assert opened.exit_code == 0, opened.output
    check_due()
    assert hook("PostToolBatch") == ""

    append_carried_log_record(
        claimed, {"kind": "comment", "author": "user", "text": "Fit S too."}
    )
    check_due()
    context = json.loads(hook("PostToolBatch"))["hookSpecificOutput"][
        "additionalContext"
    ]
    assert f"Leaf: {claimed} has shown no status line from you for 3 min" in context


def test_a_tool_boundary_with_nothing_new_answers_from_the_log(
    claimed, monkeypatch, capsys
):
    """Claude Code waits for the tool-boundary hook before every model call, and
    nearly every boundary finds nothing to carry. Folding each page to find that
    out took most of the hook's half second, so a boundary reads its pages' logs
    first and folds them only for input past a cursor. A comment arriving later
    still reaches the turn at the next boundary."""
    folded = []
    read_plans = hook_transport_model.read_plans
    monkeypatch.setattr(
        hook_transport_model,
        "read_plans",
        lambda session, deadline, **kw: (
            folded.append(session) or read_plans(session, deadline, **kw)
        ),
    )

    def hook(event: str) -> str:
        hooks_model.cmd_hook(
            "claude-code",
            {"hook_event_name": event, "session_id": "s1", "prompt_id": "p1"},
        )
        return capsys.readouterr().out

    hook("UserPromptSubmit")
    # The session's first boundary checks its status lines, which reads its pages.
    hook("PostToolBatch")
    folded.clear()
    assert hook("PostToolBatch") == ""
    assert folded == []

    comment = append_carried_log_record(
        claimed, {"kind": "comment", "author": "user", "text": "which ships first?"}
    )
    assert comment["id"] in hook("PostToolBatch")
    assert folded == ["s1"]


def test_a_boundary_handover_escape_kept_is_never_handed_over_twice(
    claimed, interactive, context_record, monkeypatch, capsys
):
    """Escape during a tool boundary's hooks keeps that boundary's context, so the
    transcript shows the comment the boundary handed over, and the turn ends with
    no later hook (Claude Code 2.1.308 and 2.1.310). The watch the turn's prompt
    started wakes the session once Claude Code reads the turn ended, since the
    comment may not have reached the model. The woken prompt's hook confirms what
    the transcript shows first, so it names the comment as owed rather than handing
    the delivery over again."""
    serving(claimed, 1)
    sessions_model.record_hook_seen("s1")
    live = {
        "state": "busy",
        "since": datetime.now().astimezone().isoformat(),
    }
    monkeypatch.setattr(
        claude_code_model.ClaudeCodeHarness, "live_turn", lambda harness: dict(live)
    )
    hooks_model.cmd_hook(
        "claude-code",
        {"hook_event_name": "UserPromptSubmit", "session_id": "s1", "prompt_id": "p1"},
    )
    capsys.readouterr()
    watch, outcome, _ = prompt_watch("p1", monkeypatch)
    asked = append_carried_log_record(
        claimed, {"kind": "comment", "author": "user", "text": "which ships first?"}
    )
    hooks_model.cmd_hook(
        "claude-code",
        {"hook_event_name": "PostToolBatch", "session_id": "s1", "prompt_id": "p1"},
    )
    boundary = json.loads(capsys.readouterr().out)["hookSpecificOutput"]
    assert asked["id"] in boundary["additionalContext"]

    assert outcome == []
    live.update(state="idle", since=datetime.now().astimezone().isoformat())
    append_carried_log_record(
        claimed, {"kind": "error", "author": "page", "text": "moves the log"}
    )
    watch.join(timeout=STATED_TIMEOUT)
    [woke] = outcome
    assert woke.startswith(f"{claimed} has new input")

    hooks_model.cmd_hook(
        "claude-code",
        {"hook_event_name": "UserPromptSubmit", "session_id": "s1", "prompt_id": "p2"},
    )
    reminder = json.loads(capsys.readouterr().out)["hookSpecificOutput"][
        "additionalContext"
    ]
    assert acknowledged_through(claimed) == asked["seq"]
    assert asked["id"] in reminder
    # The widget error that moved the log goes inline; the comment only as owed.
    [batch] = inlined(reminder)["batches"]
    assert asked["id"] not in [event["id"] for event in batch["events"]]


def test_a_turn_ends_on_its_answer_and_a_turn_of_its_own_names_what_it_owes(
    claimed, interactive, capsys
):
    """Claude Code's focus view shows a turn's last message alone, so a Stop that
    continued a turn over an unanswered comment had the agent's note about it stand
    in place of the answer the turn had written. Where a watch follows the turn,
    Stop lets it end, and the watch wakes a turn of its own whose prompt names the
    owed answer. That prompt is the reminder on record, so a turn that ends owing
    the same answer again wakes nothing more."""
    serving(claimed, 1)
    asked = append_carried_log_record(
        claimed, {"kind": "comment", "author": "user", "text": "which ships first?"}
    )
    prompt = {"hook_event_name": "UserPromptSubmit", "session_id": "s1"}
    stop = {"hook_event_name": "Stop", "session_id": "s1"}

    hooks_model.cmd_hook("claude-code", prompt)
    capsys.readouterr()
    assert left_owed_ids(claimed) == []
    hooks_model.cmd_hook("claude-code", stop)
    assert capsys.readouterr().out == ""
    claim_record_25 = service_model.page_claim(claimed)
    assert claim_record_25 is not None
    assert claim_record_25["turn_closed"]
    assert left_owed_ids(claimed) == [asked["id"]]

    woke = hooks_model.cmd_watch("claude-code", stop)
    assert woke is not None
    assert woke.startswith(f"{claimed}: your turn left 1 user update with no answer")
    assert asked["id"] in woke
    hooks_model.cmd_hook("claude-code", prompt)
    reminder = json.loads(capsys.readouterr().out)["hookSpecificOutput"]
    assert asked["id"] in reminder["additionalContext"]
    assert left_owed_ids(claimed) == []

    hooks_model.cmd_hook("claude-code", stop)
    assert capsys.readouterr().out == ""
    claim_record_26 = service_model.page_claim(claimed)
    assert claim_record_26 is not None
    assert claim_record_26["turn_closed"]
    assert left_owed_ids(claimed) == []


def _running_listed(item: str) -> str:
    """The words a prompt lists `item` in as the one item the agent marked running."""
    return (
        f"1 item you marked running reads On it until you answer or settle it: {item}"
    )


def test_a_start_stands_across_turns_and_the_watch_asks_once_what_carries_it(
    claimed, interactive, monkeypatch, capsys
):
    """A start is the agent's word that it has the message in hand, which stands until
    it says otherwise, whatever the harness reports of background work and through an
    interrupt (`activity.start_holds`). The first time a turn closes on it, the watch
    asks once what carries it (`wake.left_owed`). Saying so in the turn that wakes
    asks nothing more, and each prompt lists the message among what the agent marked
    running. A turn for another thread's message and Escape leave it as it was."""
    serving(claimed, 1)
    live = {"state": "busy", "since": datetime.now().astimezone().isoformat()}
    monkeypatch.setattr(
        claude_code_model.ClaudeCodeHarness, "live_turn", lambda harness: dict(live)
    )
    asked = append_carried_log_record(
        claimed,
        {"kind": "comment", "author": "user", "text": "What does the lease allow?"},
    )
    prompt = {"hook_event_name": "UserPromptSubmit", "session_id": "s1"}
    fork = {"id": "a1", "type": "subagent", "status": "running"}
    stop = {"hook_event_name": "Stop", "session_id": "s1", "background_tasks": [fork]}

    def standing() -> tuple[str, str | None]:
        [workflow] = [
            item
            for item in activity_reading(claimed)["workflows"]
            if item["input"] == asked["id"]
        ]
        return workflow["state"], workflow["reason"]

    def says(line: str) -> None:
        said = CliRunner().invoke(
            cli_model.cli,
            ["task", "status", str(claimed), asked["id"], "running", "--text", line],
        )
        assert said.exit_code == 0, said.output

    def context() -> str:
        return json.loads(capsys.readouterr().out)["hookSpecificOutput"][
            "additionalContext"
        ]

    hooks_model.cmd_hook("claude-code", prompt)
    capsys.readouterr()
    says("A fork reads the lease")
    hooks_model.cmd_hook("claude-code", stop)
    assert capsys.readouterr().out == ""
    assert left_owed_ids(claimed) == [asked["id"]]
    woke = hooks_model.cmd_watch("claude-code", stop)
    assert woke is not None
    assert woke.startswith(
        f"{claimed}: your turn left 1 item marked running: {asked['id']}"
    )
    assert left_owed_ids(claimed) == []

    # The woken turn says what carries the message, which asks nothing more.
    hooks_model.cmd_hook("claude-code", prompt)
    assert _running_listed(asked["id"]) in context()
    says("A fork reads the lease and reports back")
    hooks_model.cmd_hook("claude-code", {**stop, "background_tasks": []})
    capsys.readouterr()
    assert left_owed_ids(claimed) == []
    assert standing() == ("running", None)

    # A turn for a message in another thread hands that one over and lists the
    # started one, and Escape leaves it as the agent said.
    other = append_carried_log_record(
        claimed, {"kind": "comment", "author": "user", "text": "Shorten the intro."}
    )
    hooks_model.cmd_hook("claude-code", prompt)
    said = context()
    assert other["id"] in said and _running_listed(asked["id"]) in said
    live.update(state="idle", since=datetime.now().astimezone().isoformat())
    assert standing() == ("running", None)


def test_a_compaction_between_turns_keeps_a_start_in_hand(
    claimed, interactive, monkeypatch, capsys
):
    """A compaction between turns runs no turn, though its SessionStart names the
    prompt it ran under, as a `/compact`'s does, and no Stop follows it. So the turn
    the background work's report opens still reads the start in hand, and its prompt
    lists it among what the agent marked running, as without a compaction."""
    serving(claimed, 1)
    monkeypatch.setattr(
        claude_code_model.ClaudeCodeHarness,
        "live_turn",
        lambda harness: {
            "state": "busy",
            "since": datetime.now().astimezone().isoformat(),
        },
    )
    asked = append_carried_log_record(
        claimed,
        {"kind": "comment", "author": "user", "text": "Is the fix clear to land?"},
    )
    hooks_model.cmd_hook(
        "claude-code",
        {"hook_event_name": "UserPromptSubmit", "session_id": "s1", "prompt_id": "p1"},
    )
    capsys.readouterr()
    started = CliRunner().invoke(
        cli_model.cli,
        ["task", "status", str(claimed), asked["id"], "running", "--text", "Reviewing"],
    )
    assert started.exit_code == 0, started.output
    review = {"id": "b1", "type": "local_bash", "status": "running"}
    hooks_model.cmd_hook(
        "claude-code",
        {
            "hook_event_name": "Stop",
            "session_id": "s1",
            "prompt_id": "p1",
            "background_tasks": [review],
        },
    )
    hooks_model.cmd_hook(
        "claude-code",
        {
            "hook_event_name": "SessionStart",
            "session_id": "s1",
            "source": "compact",
            "prompt_id": "p-compact",
        },
    )
    capsys.readouterr()

    # The review's report opens the next turn.
    hooks_model.cmd_hook(
        "claude-code",
        {"hook_event_name": "UserPromptSubmit", "session_id": "s1", "prompt_id": "p2"},
    )
    assert _running_listed(asked["id"]) in capsys.readouterr().out
    [workflow] = [
        item
        for item in activity_reading(claimed)["workflows"]
        if item["input"] == asked["id"]
    ]
    assert (workflow["state"], workflow["reason"]) == ("running", None)


@pytest.mark.parametrize("running", ["busy", "shell", "idle"])
def test_a_start_stands_through_a_turn_that_ends_with_no_stop(
    claimed, interactive, capsys, running
):
    """Escape or a failed request ends a turn with no Stop, and the start the turn
    wrote stands whatever Claude Code's record reads after it: `busy` while an agent
    works, `shell` while a command runs, or `idle`. The next prompt lists it among
    what the agent marked running, and the first close after asks once what carries
    it."""
    serving(claimed, 1)
    registry = claude_code_model.claude_code_sessions()
    registry.mkdir(parents=True, exist_ok=True)

    def harness_says(status: str) -> None:
        # Dated past every stamp so far, as a move of the record is.
        cleanup_model.write_json(
            registry / f"{os.getpid()}.json",
            {
                "pid": os.getpid(),
                "sessionId": "s1",
                "status": status,
                "statusUpdatedAt": int(time.time() * 1000) + 1,
            },
        )

    def standing() -> tuple[str, str | None]:
        [workflow] = [
            item
            for item in activity_reading(claimed)["workflows"]
            if item["input"] == asked["id"]
        ]
        return workflow["state"], workflow["reason"]

    def prompted(prompt_id: str) -> str:
        hooks_model.cmd_hook(
            "claude-code",
            {
                "hook_event_name": "UserPromptSubmit",
                "session_id": "s1",
                "prompt_id": prompt_id,
            },
        )
        return capsys.readouterr().out

    harness_says("busy")
    asked = append_carried_log_record(
        claimed,
        {"kind": "comment", "author": "user", "text": "Which tests cover the lease?"},
    )
    prompted("p1")
    started = CliRunner().invoke(
        cli_model.cli,
        [
            *("task", "status", str(claimed), asked["id"]),
            *("running", "--text", "A fork looks"),
        ],
    )
    assert started.exit_code == 0, started.output

    # The turn ends with no Stop, and the user's next prompt opens another.
    harness_says(running)
    assert standing() == ("running", None)
    assert left_owed_ids(claimed) == []
    harness_says("busy")
    assert _running_listed(asked["id"]) in prompted("p2")
    assert standing() == ("running", None)

    hooks_model.cmd_hook(
        "claude-code",
        {
            "hook_event_name": "Stop",
            "session_id": "s1",
            "prompt_id": "p2",
            "background_tasks": [],
        },
    )
    harness_says("idle")
    assert standing() == ("running", None)
    assert left_owed_ids(claimed) == [asked["id"]]


@pytest.mark.parametrize("kind", ["update", "task"])
def test_a_wake_for_owed_work_is_never_followed_by_another_for_its_own_turn(
    claimed, interactive, monkeypatch, capsys, kind
):
    """The wake names what the closed turn left owed, with what the agent can do about
    it, and records the reminder itself. So the turn it opens brings no second wake for
    the item when it ends, where its prompt hook recorded nothing. Starting the item
    sets it running, which the next close asks about once; saying again that it runs,
    as of a wait Leaf can't see, asks nothing more."""
    serving(claimed, 1)
    prompt = {"hook_event_name": "UserPromptSubmit", "session_id": "s1"}
    stop = {"hook_event_name": "Stop", "session_id": "s1", "background_tasks": []}
    owed = (
        append_carried_log_record(
            claimed, {"kind": "comment", "author": "user", "text": "Did CI pass?"}
        )
        if kind == "update"
        else append_carried_log_record(
            claimed,
            {
                "kind": "task",
                "author": "agent",
                "subject": {"kind": "page"},
                "title": "Land the fix",
            },
        )
    )["id"]

    def turn(*, starts: bool = False) -> None:
        hooks_model.cmd_hook("claude-code", prompt)
        if starts:
            said_so = CliRunner().invoke(
                cli_model.cli,
                [
                    *("task", "status", str(claimed), owed),
                    *("running", "--text", "Waiting on CI"),
                ],
            )
            assert said_so.exit_code == 0, said_so.output
        hooks_model.cmd_hook("claude-code", stop)
        capsys.readouterr()

    if kind == "update":
        # Its delivery, before any hook records nothing.
        turn()
    monkeypatch.setattr(
        hook_transport_model, "pick_up_acknowledged", lambda *_args, **_kw: None
    )
    if kind == "task":
        turn()
    woke = hooks_model.cmd_watch("claude-code", stop)
    assert woke is not None and owed in woke
    if kind == "update":
        assert "The user wrote “Did CI pass?”" in woke
    else:
        assert "`on_hold --text" in woke

    turn()
    assert left_owed_ids(claimed) == []
    turn(starts=True)
    assert left_owed_ids(claimed) == [owed]
    woke = hooks_model.cmd_watch("claude-code", stop)
    assert woke is not None and f"marked running: {owed}" in woke
    turn(starts=True)
    assert left_owed_ids(claimed) == []
    turn()
    assert left_owed_ids(claimed) == []


def test_a_reminder_a_superseded_watch_recorded_is_still_said(
    claimed, interactive, monkeypatch
):
    """A wake records its reminder as it gives it, so a watch that another supersedes
    in that moment still says it: its successor, reading the reminder given, would
    say nothing."""
    serving(claimed, 1)
    own_task = append_carried_log_record(
        claimed,
        {
            "kind": "task",
            "author": "agent",
            "subject": {"kind": "page"},
            "title": "Land the fix",
        },
    )["id"]
    sessions_model.close_session_turn("s1")
    stop = {"hook_event_name": "Stop", "session_id": "s1"}

    def superseded(page, left):
        wake_model.record_reminder(page, left)
        monkeypatch.setattr(session_model.Watch, "holds", lambda _watch: False)

    monkeypatch.setattr(session_model, "record_reminder", superseded)
    woke = hooks_model.cmd_watch("claude-code", stop)
    assert woke is not None and own_task in woke
    assert left_owed_ids(claimed) == []


def test_a_new_owner_hears_a_to_do_its_predecessor_was_reminded_of(
    claimed, interactive, monkeypatch, capsys
):
    """A reminder is the session's that was given it. A session that takes the page
    over is told at its first prompt of a waiting task nothing has in hand, though
    the page's last owner was reminded of it and left it."""
    serving(claimed, 1)
    own_task = append_carried_log_record(
        claimed,
        {
            "kind": "task",
            "author": "agent",
            "subject": {"kind": "page"},
            "title": "Land the fix",
        },
    )["id"]
    sessions_model.close_session_turn("s1")
    woke = hooks_model.cmd_watch(
        "claude-code", {"hook_event_name": "Stop", "session_id": "s1"}
    )
    assert woke is not None and own_task in woke

    drop_claim(claimed)
    monkeypatch.setenv("CLAUDE_CODE_SESSION_ID", "s2")
    claim_page(claimed)
    hooks_model.cmd_hook(
        "claude-code", {"hook_event_name": "UserPromptSubmit", "session_id": "s2"}
    )
    assert own_task in capsys.readouterr().out


def test_a_start_written_before_the_page_was_held_is_asked_about_once(
    page_dir, monkeypatch, interactive, capsys
):
    """A start the session wrote before it held the page is its word as any start of
    the session's is: the first close after it asks once what carries its task,
    and later turns, whose prompts list it, ask nothing more."""
    monkeypatch.setenv("CLAUDE_CODE_SESSION_ID", "s1")
    monkeypatch.setenv("CLAUDE_PID", str(os.getpid()))
    serving(page_dir, 1)
    prompt = {"hook_event_name": "UserPromptSubmit", "session_id": "s1"}
    stop = {"hook_event_name": "Stop", "session_id": "s1", "background_tasks": []}

    hooks_model.cmd_hook("claude-code", prompt)
    created = CliRunner().invoke(
        cli_model.cli,
        [
            *("task", "create", str(page_dir), "page", "--title", "Write it"),
            *("--status", "running", "--text", "Writing"),
        ],
    )
    assert created.exit_code == 0, created.output
    own_task = json.loads(created.output.strip().splitlines()[-1])["id"]
    claim_page(page_dir)
    hooks_model.cmd_hook("claude-code", stop)
    capsys.readouterr()

    assert left_owed_ids(page_dir) == [own_task]
    # A prompt that lists the task spends no check.
    hooks_model.cmd_hook("claude-code", prompt)
    assert _running_listed(own_task) in capsys.readouterr().out
    hooks_model.cmd_hook("claude-code", stop)
    capsys.readouterr()
    assert left_owed_ids(page_dir) == [own_task]
    woke = hooks_model.cmd_watch("claude-code", stop)
    assert woke is not None and f"marked running: {own_task}" in woke
    hooks_model.cmd_hook("claude-code", prompt)
    assert _running_listed(own_task) in capsys.readouterr().out
    hooks_model.cmd_hook("claude-code", stop)
    capsys.readouterr()
    assert left_owed_ids(page_dir) == []


def test_progress_resets_idle_wake_reminder_and_due_tasks_wake_once(
    claimed, interactive, monkeypatch, capsys
):
    """An update's task reminded once and then started is asked about once more, at the
    first close on it, however often it was named before; a started task likewise.
    A waiting task that isn't running wakes once via `left_owed` until resumed,
    deferred (`later`), held (`on_hold`), or ended."""
    serving(claimed, 1)
    live = {
        "state": "busy",
        "since": datetime.now().astimezone().isoformat(),
    }
    monkeypatch.setattr(
        claude_code_model.ClaudeCodeHarness, "live_turn", lambda harness: dict(live)
    )
    prompt = {"hook_event_name": "UserPromptSubmit", "session_id": "s1"}
    stop = {"hook_event_name": "Stop", "session_id": "s1"}

    # 1. An update's task reminded once, then started, is asked about once at the first
    # close on it, and its start stands past the turn.
    asked = append_carried_log_record(
        claimed, {"kind": "comment", "author": "user", "text": "Run the audit."}
    )
    hooks_model.cmd_hook("claude-code", prompt)
    capsys.readouterr()
    hooks_model.cmd_hook("claude-code", stop)
    capsys.readouterr()
    assert left_owed_ids(claimed) == [asked["id"]]
    # First reminder turn opens and records ref-less pickup, then starts the work.
    hooks_model.cmd_hook("claude-code", prompt)
    capsys.readouterr()
    started = CliRunner().invoke(
        cli_model.cli,
        [
            "task",
            "status",
            str(claimed),
            asked["id"],
            "running",
            "--text",
            "Round 2 audit",
        ],
    )
    assert started.exit_code == 0, started.output
    audit = {"id": "audit", "type": "subagent", "status": "running"}
    hooks_model.cmd_hook("claude-code", {**stop, "background_tasks": [audit]})
    assert left_owed_ids(claimed) == [asked["id"]]
    assert hooks_model.cmd_watch("claude-code", stop) is not None
    hooks_model.cmd_hook("claude-code", prompt)
    hooks_model.cmd_hook("claude-code", {**stop, "background_tasks": []})
    capsys.readouterr()
    live.update(state="idle", since=datetime.now().astimezone().isoformat())
    assert left_owed_ids(claimed) == []

    # 2. A started task is asked about once at the first close on it; moving it to
    # `on_hold` or `later` stops all future wakes.
    reply = thread_model.post_reply(
        claimed,
        {"parent": asked["id"], "responds": asked["id"]},
        "Starting a follow-up.",
        task="Run full replay suite",
    )
    tid = reply["id"]
    live.update(state="busy", since=datetime.now().astimezone().isoformat())
    hooks_model.cmd_hook("claude-code", prompt)
    capsys.readouterr()
    assert (
        CliRunner()
        .invoke(
            cli_model.cli,
            [
                "task",
                "status",
                str(claimed),
                tid,
                "running",
                "--text",
                "Running replay worker",
            ],
        )
        .exit_code
        == 0
    )
    hooks_model.cmd_hook("claude-code", {**stop, "background_tasks": [audit]})
    capsys.readouterr()
    live.update(state="idle", since=datetime.now().astimezone().isoformat())
    assert left_owed_ids(claimed) == [tid]
    woke = hooks_model.cmd_watch("claude-code", stop)
    assert woke is not None
    assert woke.startswith(f"{claimed}: your turn left 1 item marked running: {tid}")
    assert "leaf task status" in woke
    live.update(state="busy", since=datetime.now().astimezone().isoformat())
    hooks_model.cmd_hook("claude-code", prompt)
    assert _running_listed(tid) in capsys.readouterr().out

    # If the reminded turn ignores it and ends, it does not wake a second time.
    hooks_model.cmd_hook("claude-code", stop)
    capsys.readouterr()
    live.update(state="idle", since=datetime.now().astimezone().isoformat())
    assert left_owed_ids(claimed) == []

    # Starting again and then moving to `on_hold` clears the start so
    # it stays parked and never wakes.
    live.update(state="busy", since=datetime.now().astimezone().isoformat())
    hooks_model.cmd_hook("claude-code", prompt)
    capsys.readouterr()
    assert (
        CliRunner()
        .invoke(
            cli_model.cli,
            ["task", "status", str(claimed), tid, "running", "--text", "Retry"],
        )
        .exit_code
        == 0
    )
    assert (
        CliRunner()
        .invoke(
            cli_model.cli,
            ["task", "status", str(claimed), tid, "on_hold", "--text", "CI runner"],
        )
        .exit_code
        == 0
    )
    hooks_model.cmd_hook("claude-code", stop)
    capsys.readouterr()
    live.update(state="idle", since=datetime.now().astimezone().isoformat())
    assert left_owed_ids(claimed) == []

    # 3. Unstarted waiting tasks wake once; `later` tasks never wake; promoting
    # `later` -> `active` wakes once.
    live.update(state="busy", since=datetime.now().astimezone().isoformat())
    hooks_model.cmd_hook("claude-code", prompt)
    capsys.readouterr()
    active_todo = json.loads(
        CliRunner()
        .invoke(
            cli_model.cli,
            ["task", "create", str(claimed), "page", "--title", "Unstarted active"],
        )
        .output.strip()
        .splitlines()[-1]
    )
    later_todo = json.loads(
        CliRunner()
        .invoke(
            cli_model.cli,
            [
                "task",
                "create",
                str(claimed),
                "page",
                "--title",
                "Deferred later",
                "--status",
                "later",
            ],
        )
        .output.strip()
        .splitlines()[-1]
    )
    hooks_model.cmd_hook("claude-code", stop)
    capsys.readouterr()
    live.update(state="idle", since=datetime.now().astimezone().isoformat())
    assert left_owed_ids(claimed) == [active_todo["id"]]

    # Deferring the waiting task silences it; promoting the later task wakes it.
    live.update(state="busy", since=datetime.now().astimezone().isoformat())
    hooks_model.cmd_hook("claude-code", prompt)
    capsys.readouterr()
    assert (
        CliRunner()
        .invoke(
            cli_model.cli, ["task", "status", str(claimed), active_todo["id"], "later"]
        )
        .exit_code
        == 0
    )
    assert (
        CliRunner()
        .invoke(
            cli_model.cli, ["task", "status", str(claimed), later_todo["id"], "waiting"]
        )
        .exit_code
        == 0
    )
    hooks_model.cmd_hook("claude-code", stop)
    capsys.readouterr()
    live.update(state="idle", since=datetime.now().astimezone().isoformat())
    assert left_owed_ids(claimed) == [later_todo["id"]]


def test_a_prompt_reopens_the_acknowledged_move_it_carries_into_the_new_turn(
    claimed, capsys
):
    """The prompt hook's reminder is delivery evidence, not only prose.

    An unanswered move acknowledged in an earlier turn enters the next turn through
    additional context. Its pickup and page activity therefore advance to that new
    turn together instead of continuing to report only the turn that ended.
    """
    asked = append_carried_log_record(
        claimed, {"kind": "comment", "author": "user", "text": "still working on it?"}
    )
    receive_through(claimed, last_deliverable_seq(claimed))
    hooks_model.cmd_hook("claude-code", {"hook_event_name": "Stop", "session_id": "s1"})
    assert capsys.readouterr().out == ""
    claim_record_27 = service_model.page_claim(claimed)
    assert claim_record_27 is not None
    assert claim_record_27["turn_closed"]

    hooks_model.cmd_hook(
        "claude-code", {"hook_event_name": "UserPromptSubmit", "session_id": "s1"}
    )
    prompt = json.loads(capsys.readouterr().out)
    assert asked["id"] in prompt["hookSpecificOutput"]["additionalContext"]
    claim = service_model.page_claim(claimed)
    activity = activity_reading(claimed)
    assert activity["state"] == "running"
    [owed_move] = activity["answers"]
    assert claim is not None
    assert owed_move["delivery_turn"] == claim["turn"]
    assert (owed_move["state"], owed_move["reason"], owed_move["taken_in"]) == (
        "waiting",
        None,
        True,
    )


def test_a_compaction_sends_the_agent_back_to_the_skill(claimed, capsys):
    """A compaction removes the Leaf instructions the agent had read, whose rules,
    such as putting every question for the user on On Me, it follows while it holds
    a page. The SessionStart after one names the skill to read again; no other start
    or prompt does."""

    def start_context(source: str) -> str:
        hooks_model.cmd_hook(
            "claude-code",
            {"hook_event_name": "SessionStart", "session_id": "s1", "source": source},
        )
        out = capsys.readouterr().out
        return json.loads(out)["hookSpecificOutput"]["additionalContext"] if out else ""

    skill = str(schema_model.SKILL_FILE)
    assert schema_model.SKILL_FILE.is_file()
    assert skill in start_context("compact")
    assert skill not in start_context("resume")
    hooks_model.cmd_hook(
        "claude-code", {"hook_event_name": "UserPromptSubmit", "session_id": "s1"}
    )
    assert skill not in capsys.readouterr().out

    # Configured `instructions` inline on compaction (ignoring unknown keys); an
    # invalid config.toml is omitted so the hook exits cleanly instead of pausing
    # Claude Code's module.
    config = machine_model.settings_path()
    config.parent.mkdir(parents=True)
    config.write_text(
        "instructions = 'Prefer ui for technical reviews.'\n"
        "instruction = 'typo'\n"
        "future = { enabled = true }\n"
    )
    compact = start_context("compact")
    assert str(config) in compact
    assert "Prefer ui for technical reviews." in compact
    assert "typo" not in compact
    for invalid in ("instructions = [\n", "instructions = 123\n"):
        config.write_text(invalid)
        fallback = start_context("compact")
        assert skill in fallback
        assert str(config) not in fallback


def test_agent_sees_the_complete_interaction_recovery(claimed, capsys, snapshot):
    """The real hook and CLI outputs, from the move's arrival through settlement:
    the Stop hook's watch wakes the session, and the prompt hook of the turn that
    opens hands the move over. That turn ends without answering it, so the watch
    wakes another, whose prompt names the answer it owes."""
    page = claimed
    source = PAGE.replace(PAGE_GROUP, '<lf-options id="choice">')
    (page / "index.html").write_text(source)
    stamp_version(page)
    observations = {}

    def hook(name):
        hooks_model.cmd_hook(
            "claude-code", {"hook_event_name": name, "session_id": "s1"}
        )
        output = capsys.readouterr().out
        return json.loads(output) if output else None

    def idle():
        result = CliRunner().invoke(cli_model.cli, ["page", "close", str(page)])
        return {
            "exit": result.exit_code,
            "stdout": said(result.stdout),
        }

    # The turn ends over the page, and Leaf watches it from here.
    assert hook("Stop") is None
    sent = append_carried_log_record(
        page,
        {
            "kind": "comment",
            "author": "user",
            "revision": 1,
            "text": "Add the camera first.",
        },
    )
    observations["idle before pickup"] = idle()
    serving(page, 1)
    observations["the watch wakes the session"] = hooks_model.cmd_watch(
        "claude-code", {"hook_event_name": "Stop", "session_id": "s1"}
    )
    # The context is an instruction line, a blank line and the delivery's block, then
    # what the turn owes; shown apart so the delivery reads as data.
    context = hook("UserPromptSubmit")["hookSpecificOutput"]["additionalContext"]
    instruction, _, rest = context.partition("\n\n")
    envelope, attention = read_json_block(rest)
    observations["delivered at prompt"] = {
        "instruction": instruction,
        "delivery": envelope,
        "attention": attention,
    }
    assert envelope["batches"][0]["events"][0]["id"] == sent["id"]
    session = service_model.page_claim(page)
    assert session is not None
    lease_path_5 = leases_model.waiter_lease_path(page, session["id"])
    assert lease_path_5 is not None
    assert session is not None
    lease = leases_model.take_wait_lease(lease_path_5)
    assert lease
    try:
        # The turn ends on its own answer, and the watch wakes a turn of its own
        # whose prompt names what the comment is owed.
        observations["acknowledged at stop"] = hook("Stop")
        observations["the watch wakes the session to remind it"] = (
            hooks_model.cmd_watch(
                "claude-code", {"hook_event_name": "Stop", "session_id": "s1"}
            )
        )
        observations["reminded at prompt"] = hook("UserPromptSubmit")
        observations["idle before answer"] = idle()
        result = CliRunner().invoke(
            cli_model.cli,
            [
                "thread",
                "reply",
                "--done",
                envelope["batches"][0]["events"][0]["answer"]["ref"],
                "--text",
                "I will add the camera first.",
            ],
        )
        assert result.exit_code == 0, result.output
        observations["answer"] = (
            json.loads(result.output)
            if result.output.startswith("{")
            else result.output
        )
        observations["answered at stop"] = hook("Stop")
    finally:
        leases_model.release_lease(lease)
    snapshot.check(
        yaml_document(
            "Complete agent-facing outputs through real hooks, wait and thread reply commands.\n"
            "Only page paths, event/delivery/attempt, turn and claim identities, and timestamps are normalized.\n"
            "A null hook output means the turn can end without a reminder.",
            _interaction_prompt_evidence(
                page,
                json.loads(
                    json.dumps(observations).replace(envelope["id"], "<delivery>")
                ),
            ),
        )
    )


@held_by_pi
def test_prompt_and_stop_reuse_the_original_unanswered_delivery(claimed, capsys):
    """A reminder recovers immutable input without capturing it again."""
    asked = append_carried_log_record(
        claimed, {"kind": "comment", "author": "user", "text": "why B?"}
    )
    receive_through(claimed, asked["seq"])
    ref = delivered_ref(claimed, asked["id"])
    original = delivery_model.delivery_path(ref.partition(":")[0])
    captured = delivery_model.DELIVERY.file(original).read_bytes()
    deliveries = set(original.parent.glob("*.json"))
    for name in ("UserPromptSubmit", "UserPromptSubmit", "Stop"):
        hooks_model.cmd_hook("pi", {"hook_event_name": name, "session_id": "s1"})
        output = json.loads(capsys.readouterr().out)
        context = output["hookSpecificOutput"]["additionalContext"]
        assert re.findall(r'<leaf-delivery id="(\w+)"', context) == [original.stem]
        assert set(original.parent.glob("*.json")) == deliveries
        assert delivery_model.DELIVERY.file(original).read_bytes() == captured
        assert delivered_ref(claimed, asked["id"]) == ref


def test_a_new_owners_prompt_delivers_the_update_its_predecessor_left_unanswered(
    claimed, capsys, monkeypatch
):
    """An update the previous owner received and left unanswered comes to the new
    owner with its other input, at a reference the new owner can answer through."""
    asked = append_carried_log_record(
        claimed, {"kind": "comment", "author": "user", "text": "why B?"}
    )
    receive_through(claimed, asked["seq"])
    original = delivered_ref(claimed, asked["id"])
    with transaction_model.PageTransaction(claimed) as page:
        page.take_claim(claude_code_model.ClaudeCodeHarness("s2", "Claude"))
    assert (
        "ref"
        not in read_work(claimed, events_model.read_events(claimed)).answer_by_input[
            asked["id"]
        ]
    )
    monkeypatch.setenv("CLAUDE_CODE_SESSION_ID", "s2")
    fresh = [
        append_carried_log_record(
            claimed, {"kind": "comment", "author": "user", "text": text}
        )
        for text in ("why C?", "why D?")
    ]
    captured = freeze_events(claimed, fresh)
    sessions_model.open_session_turn("s2")
    delivery_model.receive(captured, "s2")

    sessions_model.prompt_turn("s2")
    hooks_model.cmd_hook(
        "claude-code", {"hook_event_name": "UserPromptSubmit", "session_id": "s2"}
    )
    output = json.loads(capsys.readouterr().out)
    context = output["hookSpecificOutput"]["additionalContext"]
    assert re.findall(r'<leaf-delivery id="(\w+)"', context) == [captured["id"]]
    handed = inlined(context)
    assert handed["id"] != original.partition(":")[0]
    [batch] = delivery_model.read_delivery(handed["id"])["batches"]
    assert [event["id"] for event in batch["events"]] == [asked["id"]]
    ref = delivered_ref(claimed, asked["id"])
    assert ref.startswith(f"{handed['id']}:")
    assert all(
        delivered_ref(claimed, event["id"]).startswith(f"{captured['id']}:")
        for event in fresh
    )
    reply = CliRunner().invoke(
        cli_model.cli,
        [
            "thread",
            "reply",
            "--done",
            ref,
            "--text",
            "Because.",
        ],
    )
    assert reply.exit_code == 0, reply.output
    assert asked["id"] not in {item["input"] for item in owed_answers(claimed)}


def test_hook_snapshot_serializes_ack_and_reply(claimed, monkeypatch):
    """An ack and a reply cannot cross between the hook's log and cursor reading."""
    asked = append_carried_log_record(
        claimed, {"kind": "comment", "author": "user", "text": "why B?"}
    )
    [batch] = [
        plan.batch for plan in hook_transport_model.read_plans("s1")[0] if plan.batch
    ]
    [frozen] = delivery_model.freeze_delivery([batch])["batches"]
    projected = presence_model.read_work
    lock_proved = threading.Event()
    errors = []
    writers = []

    def read_while_settlement_waits(page_dir, events):
        if writers:
            # The settlement's own readings, and the hook's after the first.
            return projected(page_dir, events)

        def settle():
            try:
                with open(page_dir / schema_model.EVENTS_FILE, "r+b") as held:
                    try:
                        fcntl.flock(held, fcntl.LOCK_EX | fcntl.LOCK_NB)
                    except BlockingIOError:
                        lock_proved.set()
                    else:
                        errors.append(
                            "an ack could enter between hook log and cursor reads"
                        )
                        lock_proved.set()
                delivery_model.receive_one(frozen, "s1")
                thread_model.post_reply(
                    page_dir,
                    {"parent": asked["id"], "responds": asked["id"]},
                    "Because B preserves the invariant",
                )
            except Exception as error:
                errors.append(error)

        writer = threading.Thread(target=settle, daemon=True)
        writers.append(writer)
        writer.start()
        assert lock_proved.wait(timeout=STATED_TIMEOUT), (
            "the settlement writer never tried the held lock"
        )
        return projected(page_dir, events)

    monkeypatch.setattr(presence_model, "read_work", read_while_settlement_waits)
    plans = hook_transport_model.read_plans("s1")[0]
    for writer in writers:
        writer.join(timeout=STATED_TIMEOUT)
        assert not writer.is_alive()
    assert not errors
    assert not plans[0].owed
    assert [event["id"] for event in plans[0].pending] == [asked["id"]]
    with transaction_model.PageTransaction(claimed) as page:
        assert not projected(claimed, page.events).answers
        assert page.cursor >= asked["seq"]


def test_prompt_pickup_does_not_restamp_a_response_settled_after_planning(claimed):
    asked = append_carried_log_record(
        claimed, {"kind": "comment", "author": "user", "text": "Already handled"}
    )
    [batch] = [
        plan.batch for plan in hook_transport_model.read_plans("s1")[0] if plan.batch
    ]
    [frozen] = delivery_model.freeze_delivery([batch])["batches"]
    delivery_model.receive_one(frozen, "s1")
    plans = hook_transport_model.read_plans("s1")[0]
    assert plans[0].owed
    thread_model.post_reply(
        claimed, {"parent": asked["id"], "responds": asked["id"]}, "Handled"
    )
    before = events_model.read_events(claimed)
    hook_transport_model.pick_up_acknowledged("s1", plans)
    assert events_model.read_events(claimed) == before


@held_by_pi
def test_newer_prompt_supersedes_hook_policy_before_effects(
    claimed, monkeypatch, capsys
):
    sessions_model.prompt_turn("s1")
    append_carried_log_record(
        claimed, {"kind": "comment", "author": "user", "text": "For the new prompt"}
    )
    # At its terminal, where a watch follows the turn.
    monkeypatch.setenv("LEAF_PI_WATCH", "1")
    policy = hook_transport_model.stop_continues
    newer = []

    def supersede(plans, handing, **policy_input):
        newer.append(sessions_model.prompt_turn("s1"))
        return policy(plans, handing, **policy_input)

    monkeypatch.setattr(hook_transport_model, "stop_continues", supersede)
    hooks_model.cmd_hook("pi", {"hook_event_name": "Stop", "session_id": "s1"})
    assert capsys.readouterr().out == ""
    assert sessions_model.session_record("s1") == newer[0]
    assert not any(
        event["kind"] == "pickup" for event in events_model.read_events(claimed)
    )
    assert acknowledged_through(claimed) == 0


def test_a_hook_stopped_before_its_ack_has_confirmed_nothing(
    claimed, tmp_path, monkeypatch, capsys
):
    """A harness discards the output of a hook it stops, and reads it only once the
    hook exits, so a hook stopped as it begins confirming has handed nothing over
    and confirmed nothing, and the next hook hands the same input over again."""
    sibling = tmp_path / "sibling"
    vendoring_model.cmd_init(sibling)
    claim_page(sibling)
    for page in (claimed, sibling):
        append_carried_log_record(
            page, {"kind": "comment", "author": "user", "text": "Please answer"}
        )
    receive = hook_transport_model.receive_held

    def stopped_before_ack(delivery, session_id, expected, **_):
        raise SystemExit("the harness's timeout")

    monkeypatch.setattr(hook_transport_model, "receive_held", stopped_before_ack)
    with pytest.raises(SystemExit):
        hooks_model.cmd_hook(
            "claude-code", {"hook_event_name": "UserPromptSubmit", "session_id": "s1"}
        )
    assert capsys.readouterr().out == ""
    assert all(acknowledged_through(page) == 0 for page in (claimed, sibling))

    monkeypatch.setattr(hook_transport_model, "receive_held", receive)
    hooks_model.cmd_hook(
        "claude-code", {"hook_event_name": "UserPromptSubmit", "session_id": "s1"}
    )
    retry = inlined(
        json.loads(capsys.readouterr().out)["hookSpecificOutput"]["additionalContext"]
    )
    assert [len(batch["events"]) for batch in retry["batches"]] == [1, 1]
    assert all(
        handed(page, event["id"])
        for batch in retry["batches"]
        for page in [Path(batch["page"])]
        for event in batch["events"]
    )


def test_a_hook_confirms_nothing_into_a_turn_that_replaced_its_own(
    claimed, monkeypatch, capsys
):
    """A hook reads its session's lifecycle once, and its ack follows that reading.
    A prompt that opens a newer turn in between leaves the input to that turn's
    own hook: the older one confirms nothing and hands what it read to its reader."""
    comment = append_carried_log_record(
        claimed, {"kind": "comment", "author": "user", "text": "Please answer"}
    )
    receive = hook_transport_model.receive_held

    def prompted_first(delivery, session_id, expected, **kwargs):
        sessions_model.close_session_turn(session_id)
        assert sessions_model.prompt_turn(session_id) != expected
        return receive(delivery, session_id, expected, **kwargs)

    monkeypatch.setattr(hook_transport_model, "receive_held", prompted_first)
    hooks_model.cmd_hook(
        "claude-code", {"hook_event_name": "UserPromptSubmit", "session_id": "s1"}
    )
    context = json.loads(capsys.readouterr().out)["hookSpecificOutput"][
        "additionalContext"
    ]
    assert re.findall(r'<leaf-delivery id="(\w+)"', context)
    assert acknowledged_through(claimed) < comment["seq"]
    assert all(e["kind"] != "pickup" for e in events_model.read_events(claimed))


def test_a_watch_delivers_nothing_from_a_page_its_leaf_cannot_write(claimed):
    """Input on a page a newer Leaf vendored waits for a Leaf that can write the
    page: no ack could be recorded for it here, so a watch that delivered it
    woke the session again on every pass, and a Codex watch offered it as a new turn
    each time. The prompt still names the page and the Leaf that frees it."""
    append_carried_log_record(
        claimed, {"kind": "comment", "author": "user", "text": "Please answer"}
    )
    vendored_at_another_protocol(claimed, newer=True)

    def delivered(reading):
        pytest.fail(f"{reading.page_dir} delivered input its Leaf cannot ack")

    watch = session_model.Watch(harness_model.session_harness())
    try:
        assert watch.acquire()
        ticks = list(watch.tick())
        session_model.read_watch_pass(watch, None, delivered)
    finally:
        watch.release()
    assert [tick.batch for tick in ticks if tick.page_dir == claimed] == [[]]


def test_a_prompt_reminds_of_debt_on_a_page_its_leaf_cannot_write(claimed, capsys):
    """A prompt records the entry of acknowledged, unanswered updates into its turn
    as a pickup. On a page a newer Leaf vendored, which this Leaf may neither write
    nor take back, it records nothing and still reminds the turn of what it owes,
    naming why, rather than failing the hook and handing the turn nothing. With
    nothing to record that it reminded the turn, the watch wakes no turn for the
    update there, since one would come again after every turn it woke."""
    asked = append_carried_log_record(
        claimed, {"kind": "comment", "author": "user", "text": "still working?"}
    )
    receive_through(claimed, last_deliverable_seq(claimed))
    sessions_model.close_session_turn("s1")

    assert left_owed_ids(claimed) == [asked["id"]]
    vendored_at_another_protocol(claimed, newer=True)
    assert left_owed_ids(claimed) == []
    logged = events_model.read_events(claimed)

    hooks_model.cmd_hook(
        "claude-code", {"hook_event_name": "UserPromptSubmit", "session_id": "s1"}
    )
    context = json.loads(capsys.readouterr().out)["hookSpecificOutput"][
        "additionalContext"
    ]
    assert "page protocol" in context
    [reminder] = re.findall(r'<leaf-delivery id="(\w+)"', context)
    [batch] = delivery_model.read_delivery(reminder)["batches"]
    assert [event["id"] for event in batch["events"]] == [asked["id"]]
    assert events_model.read_events(claimed) == logged


def test_a_prompt_re_vendors_a_page_an_older_leaf_vendored_and_hands_over_its_input(
    claimed, capsys
):
    """A plugin update that bumps the page protocol leaves the session's page on the
    older Leaf's layer. The first prompt under the new Leaf re-vendors it, keeping its
    log, and hands over the input waiting there, so the user's comment reaches the
    turn with nothing asked of the agent first."""
    activate_source(claimed)
    comment = append_carried_log_record(
        claimed, {"kind": "comment", "author": "user", "text": "Please answer"}
    )
    vendored_at_another_protocol(claimed)

    hooks_model.cmd_hook(
        "claude-code", {"hook_event_name": "UserPromptSubmit", "session_id": "s1"}
    )
    context = json.loads(capsys.readouterr().out)["hookSpecificOutput"][
        "additionalContext"
    ]
    assert context.startswith(delivery_model.INLINE_OPENING)
    assert "page protocol" not in context
    assert handed(claimed, comment["id"])
    assert event_contracts_model.write_refusal(claimed) is None


def logged_under_an_older_protocol(page_dir: Path) -> None:
    """Leave `page_dir` as a protocol bump that changed how a kind is logged leaves
    an older page: at the older protocol, its log holding a reply whose task is a
    bare title, where this Leaf logs an object. Renewal keeps the log, and every
    fold of it then fails on that reply."""
    activate_source(page_dir)
    asked = append_carried_log_record(
        page_dir, {"kind": "comment", "author": "user", "text": "Please answer"}
    )
    events_model.append_event(
        page_dir,
        {
            "kind": "reply",
            "author": "agent",
            "parent": asked["id"],
            "responds": asked["id"],
            "text": "On it.",
            "task": "Answer the question",
            "attention": False,
        },
    )
    vendored_at_another_protocol(page_dir)


def holding_a_readable_sibling(tmp_path: Path) -> tuple[Path, dict]:
    """A second page the session holds, with a comment waiting for the agent."""
    sibling = tmp_path / "sibling"
    vendoring_model.cmd_init(sibling)
    claim_page(sibling)
    waiting = append_carried_log_record(
        sibling, {"kind": "comment", "author": "user", "text": "And this one?"}
    )
    return sibling, waiting


def handover_logged_without_its_ts(page_dir: Path) -> None:
    """Leave `page_dir`'s log holding a `handover` event with no `ts`, which the
    page's presence reads before any fold of its work does."""
    events_model.append_event(
        page_dir,
        {"kind": "handover", "author": "agent", "attention": False},
    )
    log = page_dir / "events.jsonl"
    lines = [json.loads(line) for line in log.read_text().splitlines() if line.strip()]
    lines[-1].pop("ts", None)
    log.write_text("".join(json.dumps(line) + "\n" for line in lines))


def ack_logged_without_its_through(page_dir: Path) -> None:
    """Leave `page_dir`'s log holding an `ack` with no `through`, which the
    page's cursor reads, as every hook's first look at the page does."""
    events_model.append_event(
        page_dir, {"kind": "ack", "author": "page", "attention": False}
    )


def replaced_logged_without_its_ranks(page_dir: Path) -> None:
    """Leave `page_dir` as protocol 75's bump left a page an earlier Leaf wrote, at
    the older protocol: its log holding an activation whose `replaced` has no
    `ranks`. Every fold of the log reads them, the one renewal takes to check the
    page's source under the new layer included."""
    stamp_version(page_dir)
    events_model.append_event(
        page_dir,
        {
            "kind": "activation",
            "author": "page",
            "revision": 1,
            "replaced": {"asked": [], "ids": [], "bindings": {}},
            "attention": False,
        },
    )
    vendored_at_another_protocol(page_dir)


def logged_under_a_renamed_type(page_dir: Path) -> None:
    """Leave `page_dir` as protocol 76's bump left a page an earlier Leaf wrote, at
    the older protocol: its log holding a `todo_status`, the type 76 renamed
    `task_status`. Every reading skips a type it doesn't know, so the task that
    status finished would read as open again."""
    events_model.append_event(
        page_dir,
        {
            "kind": "todo_status",
            "author": "agent",
            "task": "462fa574",
            "state": "done",
            "attention": False,
        },
    )
    vendored_at_another_protocol(page_dir)


def said_on_a_version_the_log_lacks(page_dir: Path) -> None:
    """Leave `page_dir` as protocol 91's bump left a page whose one version an earlier
    Leaf put live with no event: the user's comment names version 1, a number the
    source as it stands now would otherwise take, whatever has been saved since."""
    events_model.append_event(
        page_dir,
        {
            "kind": "comment",
            "author": "user",
            "revision": 1,
            "text": "Why?",
            "attention": True,
        },
    )
    vendored_at_another_protocol(page_dir)


@pytest.mark.parametrize(
    ("broken", "reason"),
    [
        (logged_under_an_older_protocol, "TypeError"),
        (replaced_logged_without_its_ranks, "KeyError"),
        (handover_logged_without_its_ts, "KeyError"),
        (ack_logged_without_its_through, "KeyError"),
        (
            logged_under_a_renamed_type,
            "its log holds events of types this Leaf doesn't know: todo_status",
        ),
        (
            said_on_a_version_the_log_lacks,
            "this Leaf finds no files for r1, a revision its log names",
        ),
    ],
)
def test_a_hook_names_a_page_it_cant_read_and_carries_on_with_the_rest(
    claimed, tmp_path, capsys, broken, reason
):
    """A page whose log this Leaf can't read, as one an update renewed over a log of
    an older shape, failed every hook that read it, and so paused every Leaf launch
    in the session until a reload, which met the same page again. Now the hooks skip
    it, whichever of the page's readings fails: the prompt hands over the session's
    other pages' input and tells the agent which page it can't read and why, so the
    agent can sort it out, and the tool boundary and Stop hooks run as well."""
    broken(claimed)
    sibling, waiting = holding_a_readable_sibling(tmp_path)

    hooks_model.cmd_hook(
        "claude-code", {"hook_event_name": "UserPromptSubmit", "session_id": "s1"}
    )
    context = json.loads(capsys.readouterr().out)["hookSpecificOutput"][
        "additionalContext"
    ]
    assert f"{claimed}: Leaf can't read the page: {reason}" in context
    assert f"leaf page events {claimed}" in context
    assert f"Move {claimed} to an unused name" in context
    assert handed(sibling, waiting["id"])
    hook_transport_model.new_input("s1")
    for event in ("PostToolBatch", "Stop"):
        hooks_model.cmd_hook(
            "claude-code", {"hook_event_name": event, "session_id": "s1"}
        )
    capsys.readouterr()

    released = CliRunner().invoke(cli_model.cli, ["page", "release", str(claimed)])
    assert released.exit_code == 0, released.output
    assert json.loads(released.output) == {"session": "s1"}
    hooks_model.cmd_hook(
        "claude-code", {"hook_event_name": "UserPromptSubmit", "session_id": "s1"}
    )
    assert str(claimed) not in capsys.readouterr().out


def test_a_page_an_update_left_unreadable_is_named_once_with_its_server_down(
    claimed, capsys
):
    """The prompt that would start the page's server again finds it can't read the
    page, and so does the reading of the session's pages after it. The agent hears of
    the page once."""
    said_on_a_version_the_log_lacks(claimed)
    fixture_service(claimed, available_loopback_port(), "session")

    hooks_model.cmd_hook(
        "claude-code", {"hook_event_name": "UserPromptSubmit", "session_id": "s1"}
    )
    context = json.loads(capsys.readouterr().out)["hookSpecificOutput"][
        "additionalContext"
    ]
    assert context.count("Leaf can't read the page") == 1
    assert server_model.running_server(claimed) is None


VERDICT = COMMAND_HUB_PACKAGE.parent / "verdict"


def verdict_asks_by_no_verb_it_has(copy: Path) -> None:
    """Leave a registry that merges, and fails whatever reads the widget's question."""
    path = copy / "registry.json"
    declared = json.loads(path.read_text())
    declared["lf-verdict"]["awaits"] = {"value": "nope"}
    path.write_text(json.dumps(declared))


def verdict_clause_malformed(copy: Path) -> None:
    """Leave a registry that merges, and fails only the reading of a comment's
    handling."""
    path = copy / "registry.json"
    declared = json.loads(path.read_text())
    declared["$events"] = {"handling": {"comment": 3}}
    path.write_text(json.dumps(declared))


def ask_verdict(page_dir: Path, verdict: str) -> dict:
    """A held page that asks the `verdict` package's question, and what the user said
    there."""
    vendoring_model.cmd_init(page_dir, ("reading", verdict))
    asks = (
        '<lf-group id="g" label="Ship?"><lf-verdict id="call"></lf-verdict></lf-group>'
    )
    (page_dir / "index.html").write_text(leaf_page("Release", asks))
    stamp_version(page_dir)
    claim_page(page_dir)
    comment = {"author": "user", "revision": 1, "kind": "comment", "text": "Why?"}
    return append_command(page_dir, comment)


def prompted(capsys) -> str:
    """What the prompt hook, in a process of its own, adds to the turn it opens."""
    with fresh_process():
        hooks_model.cmd_hook(
            "claude-code", {"hook_event_name": "UserPromptSubmit", "session_id": "s1"}
        )
    output = json.loads(capsys.readouterr().out)["hookSpecificOutput"]
    return output["additionalContext"]


@pytest.mark.parametrize(
    ("damage", "installed", "named"),
    [
        (shutil.rmtree, False, "verdict' is not a directory"),
        (verdict_asks_by_no_verb_it_has, False, "<lf-verdict>"),
        (verdict_clause_malformed, False, "handling"),
        (shutil.rmtree, True, "installed package 'verdict' has lost"),
    ],
)
def test_a_prompt_names_a_broken_package_and_hands_its_page_over_once_repaired(
    claimed, tmp_path, capsys, damage, installed, named
):
    """A package a page selects can go missing or break after `page init` checked it.
    The prompt then says which page it broke and how to repair it, and hands over what
    the user said on the session's other pages. Repaired as that says, the page's own
    messages arrive at the next prompt."""
    broken = tmp_path / "broken"
    if installed:
        packages_model.cmd_package_install(VERDICT)
        copy = (machine_model.package_store() / "names" / "verdict").resolve()
        sent = ask_verdict(broken, "verdict")
    else:
        copy = broken / schema_model.PACKAGES_DIR / "verdict"
        sent = ask_verdict(broken, package_path(VERDICT))
    elsewhere = append_carried_log_record(
        claimed, {"kind": "comment", "author": "user", "text": "And this one?"}
    )
    damage(copy)

    context = prompted(capsys)
    [line] = [line for line in context.splitlines() if f"- {broken}: " in line]
    assert "Leaf can't read the page" in line
    assert named in line
    assert "leaf page init --package" in line and "leaf package install" in line
    assert handed(claimed, elsewhere["id"])
    assert not handed(broken, sent["id"])

    if installed:
        packages_model.cmd_package_install(VERDICT)
    else:
        with fresh_process():
            vendoring_model.cmd_init(broken, ("reading", package_path(VERDICT)))
    assert "Leaf can't read the page" not in prompted(capsys)
    assert handed(broken, sent["id"])


def test_a_fault_in_leaf_reads_as_one_on_a_page_whose_packages_hold(
    claimed, tmp_path, capsys, monkeypatch
):
    """A reading that fails for a reason of Leaf's own is named as that, rather than
    sending the agent to repair a package. A broken sheet there fails no reading."""
    page = tmp_path / "sound"
    ask_verdict(page, package_path(VERDICT))
    (page / schema_model.PACKAGES_DIR / "verdict" / "theme.css").write_text("p }")

    def faulty(*_args):
        raise ValueError("a fault of Leaf's")

    monkeypatch.setattr(work_state_model, "work_state", faulty)
    context = prompted(capsys)
    assert f"{page}: Leaf can't read the page: ValueError: a fault of Leaf's" in context
    assert "leaf page init --package" not in context


def test_a_page_without_its_versions_is_an_earlier_leafs_not_a_broken_packages(
    page_dir,
):
    """A page an earlier Leaf wrote can fail a reading before Leaf looks for its
    versions' files. The packages those versions select can't be read then, which is no
    sign that one broke."""
    stamp_version(page_dir)
    for stored in (page_dir / schema_model.REVISIONS_DIR).iterdir():
        stored.unlink()

    with fresh_process(), pytest.raises(PageUnreadable) as refused:
        with transaction_model.reading_page(page_dir):
            raise KeyError("ranks")
    assert "Leaf can't read the page: KeyError: 'ranks'" in str(refused.value)
    assert f"Move {page_dir} to an unused name" in str(refused.value)


def renewed_over_an_older_log(page_dir: Path) -> None:
    logged_under_an_older_protocol(page_dir)
    vendoring_model.renew_layer(page_dir, harness_model.session_harness())


def left_without_its_package(page_dir: Path) -> None:
    ask_verdict(page_dir, package_path(VERDICT))
    shutil.rmtree(page_dir / schema_model.PACKAGES_DIR / "verdict")


def left_with_a_malformed_clause(page_dir: Path) -> None:
    ask_verdict(page_dir, package_path(VERDICT))
    verdict_clause_malformed(page_dir / schema_model.PACKAGES_DIR / "verdict")


@pytest.mark.parametrize(
    "broken",
    [renewed_over_an_older_log, left_without_its_package, left_with_a_malformed_clause],
)
def test_the_watch_and_the_pages_follower_skip_a_page_they_cant_read(
    claimed, tmp_path, monkeypatch, capsys, broken
):
    """The watch between turns and the pages follower read every page the session
    holds too, so a page this Leaf can't read leaves them running for the rest: the
    watch delivers the other page's input."""
    broken(claimed)
    with fresh_process():
        assert codex_model.waiting_delivery("s1") is None
    sibling, waiting = holding_a_readable_sibling(tmp_path)

    delivered = []
    watch = session_model.Watch(harness_model.session_harness())
    try:
        assert watch.acquire()
        with fresh_process():
            session_model.read_watch_pass(
                watch,
                None,
                lambda tick: delivered.append(
                    session_model.delivery_record(tick, watch.harness)
                ),
            )
    finally:
        watch.release()
    [batch] = delivered[0]["batches"]
    assert batch["page"] == str(sibling)
    assert [event["id"] for event in batch["events"]] == [waiting["id"]]

    def release(_marks, _timeout):
        sessions_model.end_session("s1")

    monkeypatch.setattr(file_changes_model, "wait", release)
    hooks_model.cmd_pages({"session_id": "s1"})
    capsys.readouterr()


@pytest.mark.parametrize(
    "broken", [left_without_its_package, left_with_a_malformed_clause]
)
def test_a_wait_says_what_repairs_the_page_it_was_to_watch(claimed, tmp_path, broken):
    """A wait refuses a page it is given and can't read, whatever waits on the session's
    other pages. One given no page refuses once it has no other left to watch."""
    page = tmp_path / "waited"
    broken(page)
    serving(page, 1)
    comment = append_carried_log_record(
        claimed, {"kind": "comment", "author": "user", "text": "And this one?"}
    )

    def refusal(*named) -> str:
        with fresh_process():
            refused = leaf("wait", *named)
        assert refused.exit_code == 1, refused.output
        return json.loads(refused.stdout)["error"]

    assert "leaf page init --package" in refusal(page)
    waited = leaf("wait")
    [batch] = json.loads(waited.stdout)["batches"]
    assert [event["id"] for event in batch["events"]] == [comment["id"]]
    drop_claim(claimed)
    assert "leaf page init --package" in refusal()


@pytest.mark.parametrize(
    ("ending", "wakes"),
    [(sessions_model.close_session_turn, True), (sessions_model.end_session, False)],
    ids=["turn-closes", "session-ends"],
)
def test_a_waking_line_wakes_a_session_whose_every_page_is_unreadable(
    claimed, interactive, monkeypatch, ending, wakes
):
    """A server following the session's new copy of Leaf that can't read the page
    it renews queues the session a line saying why, which wakes the session while
    it is idle (`vendoring.follow_copy`). Where that page is the only one the
    session holds, the watch between turns has no page left to read, and it still
    waits for the Stop hook beside it to close the turn and wakes for the line,
    rather than leaving it for the user's next prompt. A session that ends instead,
    as `/clear` ends one in a process that goes on, is not woken."""
    sessions_model.record_hook_seen("s1")
    logged_under_an_older_protocol(claimed)
    vendoring_model.renew_layer(claimed, harness_model.session_harness())
    told = f"{claimed}: Leaf can't read the page"
    wake_model.queue_waking("s1", [told])
    await_news = session_model.Watch.await_news
    waits = []

    def the_turn_ends_during_the_first_wait(watch, mark, *args, **kwargs):
        assert not waits, "the watch passed over the line once the turn had ended"
        waits.append(mark)
        ending("s1")
        return await_news(watch, mark, *args, **kwargs)

    monkeypatch.setattr(
        session_model.Watch, "await_news", the_turn_ends_during_the_first_wait
    )

    woke = hooks_model.cmd_watch(
        "claude-code", {"hook_event_name": "Stop", "session_id": "s1"}
    )

    # One wait: the first pass, with the turn still open, did not wake.
    assert (woke, len(waits)) == (told if wakes else None, 1)
    # The wake said the line, so no later turn's end wakes for it again.
    assert agent_queue_model.waking("s1") == ([] if wakes else [told])


def test_a_session_wide_nudge_skips_a_page_it_cant_read(claimed, tmp_path, monkeypatch):
    """A harness that doesn't watch between turns nudges every page its session
    holds once Stop closes the turn, and a watch nudges them once it lets go of the
    lease. A page this Leaf can't read leaves that nudge reaching the rest."""
    logged_under_an_older_protocol(claimed)
    vendoring_model.renew_layer(claimed, harness_model.session_harness())
    sibling, _waiting = holding_a_readable_sibling(tmp_path)
    nudged = []
    monkeypatch.setattr(
        wake_model, "wake_page", lambda page: nudged.append(page.page_dir)
    )

    wake_model.wake_session("s1")

    assert nudged == [sibling]


def test_a_claim_holds_its_page_only_while_its_session_lives(claimed, monkeypatch):
    """Whether a claim holds its page comes from its session's record alone: one
    naming a harness this Leaf doesn't know holds its page only while its session
    lives. So once the session ended, a terminal initializes the page."""
    path = claims_model.CLAIM.file(claims_model.claim_path(claimed))
    stored = json.loads(path.read_text())
    stored["harness"] = "a-harness-a-later-leaf-named"
    sessions_model.end_session("s1")
    path.write_text(json.dumps(stored))
    monkeypatch.delenv("CLAUDE_CODE_SESSION_ID")

    assert service_model.held_elsewhere(claimed, None) is None
    assert vendoring_model.cmd_init(claimed, ())["packages"] == []


def test_only_the_holding_session_changes_a_held_page(claimed, monkeypatch):
    """A page a live session holds is served and re-initialized only by that
    session, with its server down as up: a bare shell neither renews it nor
    initializes it, and its own first serve of the page is refused too. The
    holding session initializes it."""
    vendored_at_another_protocol(claimed)
    with monkeypatch.context() as bare:
        bare.delenv("CLAUDE_CODE_SESSION_ID")
        assert (
            vendoring_model.renew_layer(claimed, harness_model.session_harness())
            is None
        )
        for command in (
            lambda: vendoring_model.cmd_init(claimed),
            lambda: vendoring_model.cmd_init(claimed, dry_run=True),
            lambda: hosting_model.cmd_serve(claimed, harness=None, acquire=True),
        ):
            with pytest.raises(Refused, match="is held by session s1"):
                command()
    refusal = event_contracts_model.write_refusal(claimed)
    assert refusal is not None and refusal.code == "foreign-layer"

    assert vendoring_model.cmd_init(claimed)["packages"]
    assert event_contracts_model.write_refusal(claimed) is None


def run_on_page(page_dir: Path, *command: str):
    """Run a `leaf` command of two words, then `page_dir`, then the rest."""
    return CliRunner().invoke(
        cli_model.cli, [*command[:2], str(page_dir), *command[2:]]
    )


@pytest.mark.parametrize(
    "command",
    [
        ("server", "start"),
        ("page", "init"),
        ("page", "claim"),
        ("task", "create", "page", "--title", "Look into it"),
    ],
    ids=lambda command: " ".join(command[:2]),
)
def test_a_later_leaf_leaves_a_held_page_the_sessions_hooks_read(
    claimed, tmp_path, command
):
    """An agent can run a later Leaf than its session's hooks do on the page it holds,
    such as its checkout's. Were that Leaf to take the page to its own protocol, the
    hooks could no longer read it and would stop handing over the user's comments,
    so each command that would is refused, naming the launcher to run instead. Once the
    session's hooks run this Leaf, as after a reload, it renews the page."""
    hooks_ran_another_leaf("s1", tmp_path / "copy")
    vendored_at_another_protocol(claimed)
    recorded = (claimed / schema_model.LAYER_FILE).read_bytes()

    refused = run_on_page(claimed, *command)
    assert refused.exit_code == 1
    assert f"`{tmp_path}/copy/bin/leaf`" in json.loads(refused.stdout)["error"]
    assert (claimed / schema_model.LAYER_FILE).read_bytes() == recorded

    sessions_model.record_hook_seen("s1")
    vendoring_model.renew_layer(claimed, harness_model.session_harness())
    assert event_contracts_model.write_refusal(claimed) is None


@pytest.mark.parametrize("command", ["server start", "server run", "page claim"])
def test_a_later_leaf_takes_no_page_its_sessions_hooks_cant_read(
    claimed, tmp_path, monkeypatch, command
):
    """A page the session doesn't hold is lost to its hooks as surely when a later Leaf
    takes it for the session. The refusal comes before the page is renewed, served or
    taken from the session that holds it."""
    monkeypatch.setenv("CLAUDE_CODE_SESSION_ID", "s2")
    hooks_ran_another_leaf("s2", tmp_path / "copy")
    vendored_at_another_protocol(claimed)
    recorded = (claimed / schema_model.LAYER_FILE).read_bytes()
    claim = service_model.page_claim(claimed)

    refused = run_on_page(claimed, *command.split())
    assert refused.exit_code == 1
    assert f"`{tmp_path}/copy/bin/leaf`" in json.loads(refused.stdout)["error"]
    assert (claimed / schema_model.LAYER_FILE).read_bytes() == recorded
    assert server_model.read_service(claimed) is None
    assert service_model.page_claim(claimed) == claim


def test_a_later_leaf_takes_no_page_it_just_made(claimed, tmp_path):
    """A page made by a later Leaf needs no renewal, so only taking it is refused."""
    assert run_on_page(claimed, "page", "release").exit_code == 0
    hooks_ran_another_leaf("s1", tmp_path / "copy")

    assert run_on_page(claimed, "server", "start").exit_code == 1
    assert server_model.read_service(claimed) is None
    assert service_model.page_claim(claimed) is None


def test_a_session_claims_no_page_a_newer_leaf_made(claimed, monkeypatch):
    """The Leaf the session's hooks run can't read a page a newer Leaf made, so its
    `page claim` leaves the page with the session that holds it."""
    monkeypatch.setenv("CLAUDE_CODE_SESSION_ID", "s2")
    vendored_at_another_protocol(claimed, newer=True)

    assert run_on_page(claimed, "page", "claim").exit_code == 1
    held = service_model.page_claim(claimed)
    assert held is not None and held["id"] == "s1"


@pytest.mark.parametrize("hooks", ["at this protocol", "since removed"])
def test_a_copy_not_known_to_be_older_shares_the_sessions_pages(
    claimed, tmp_path, hooks
):
    """Hooks read any page at their own protocol, whichever copy wrote it, so an agent
    working on Leaf runs its checkout's on the pages its session holds. A copy that is
    gone, as Claude Code removes one it replaced, hands nothing over and holds no page
    back."""
    copy = tmp_path / "copy"
    if hooks == "at this protocol":
        hooks_ran_another_leaf("s1", copy, older=False)
    else:
        sessions_model.record_hook_seen("s1", copy)
    vendored_at_another_protocol(claimed)

    claimed_again = run_on_page(claimed, "page", "claim")
    assert claimed_again.exit_code == 0, claimed_again.output
    assert event_contracts_model.write_refusal(claimed) is None


def test_a_later_leaf_renews_a_page_the_session_doesnt_hold(claimed, tmp_path):
    """Hooks read only the pages their session holds, so any Leaf renews a scratch page
    nobody holds, as one a checkout made before it merged main."""
    assert run_on_page(claimed, "page", "release").exit_code == 0
    hooks_ran_another_leaf("s1", tmp_path / "copy")
    vendored_at_another_protocol(claimed)

    assert vendoring_model.renew_layer(claimed, harness_model.session_harness()) is None
    assert event_contracts_model.write_refusal(claimed) is None


def test_a_developer_preview_moves_to_its_checkouts_protocol(claimed, tmp_path):
    """A preview runs the checkout's Leaf whatever the session's hooks run, so its
    watcher's `page init` still takes it to the checkout's protocol after a merge, and
    its server still claims it."""
    hooks_ran_another_leaf("s1", tmp_path / "copy")
    vendored_at_another_protocol(claimed)
    mark_preview(claimed)

    assert vendoring_model.cmd_init(claimed)["packages"]
    assert event_contracts_model.write_refusal(claimed) is None
    claim_page(claimed)


def test_a_prompt_captures_again_an_update_whose_delivery_an_older_leaf_wrote(
    claimed, capsys
):
    """An update an older Leaf delivered and the turn has not answered owes its
    answer through the reference that delivery printed, which this Leaf cannot
    read once the page protocol moved. So the update has no usable reference, and
    the prompt delivers it again rather than pointing the turn at a delivery it can
    neither read nor reply through."""
    asked = append_carried_log_record(
        claimed, {"kind": "comment", "author": "user", "text": "still working?"}
    )
    receive_through(claimed, last_deliverable_seq(claimed))
    old = delivered_ref(claimed, asked["id"]).partition(":")[0]
    written = delivery_model.delivery_path(old)
    envelope = json.loads(
        delivery_model.DELIVERY.file(written).read_text(encoding="utf-8")
    )
    delivery_model.DELIVERY.remove(written)
    cleanup_model.write_json(
        written.with_name(f"{written.stem}@0{written.suffix}"),
        {**envelope, "format": "leaf-delivery/0"},
    )
    sessions_model.close_session_turn("s1")

    hooks_model.cmd_hook(
        "claude-code", {"hook_event_name": "UserPromptSubmit", "session_id": "s1"}
    )
    context = json.loads(capsys.readouterr().out)["hookSpecificOutput"][
        "additionalContext"
    ]
    assert old not in context
    handed = inlined(context)["id"]
    [batch] = delivery_model.read_delivery(handed)["batches"]
    assert [event["id"] for event in batch["events"]] == [asked["id"]]
    # Its pickup records the new ref, so no later hook hands it over again.
    assert delivered_ref(claimed, asked["id"]).startswith(f"{handed}:")
    with transaction_model.PageTransaction(claimed) as page:
        assert delivery_model.deliverable(page) == []


def test_a_hook_renews_no_page_another_session_took_after_it_listed_its_pages(
    claimed, monkeypatch
):
    """A hook lists its session's pages and then re-vendors each, and another session
    can take one in between. The re-vendor is then that session's to make, under its
    own Leaf, so this hook leaves the page as it found it."""
    sessions_model.record_hook_seen("s1", cleanup_model.PLUGIN_ROOT)
    vendored_at_another_protocol(claimed)
    recorded = (claimed / schema_model.LAYER_FILE).read_bytes()
    monkeypatch.setenv("CLAUDE_CODE_SESSION_ID", "s2")
    claim_page(claimed)
    monkeypatch.setattr(hook_transport_model, "held_pages", lambda _: [claimed])

    assert hook_transport_model.read_plans("s1") == ([], [])
    assert (claimed / schema_model.LAYER_FILE).read_bytes() == recorded


def mark_preview(page_dir: Path) -> None:
    """Make the page a developer preview, as `leaf-dev preview` records one."""
    service_model.PREVIEW.write(
        page_dir / schema_model.PREVIEW_FILE,
        {
            "example": "triage-board",
            "checkout": "base",
            "interaction": "user",
            "started": "2026-11-29T12:00:00Z",
            "input": {"source": "a" * 64, "authored": "b" * 64},
        },
    )


def test_renew_held_skips_developer_previews(claimed):
    """A hook reading a session's pages never re-initializes a developer preview
    (`service.is_preview`) at an older protocol, so `leaf-dev preview --base --user`
    keeps its chosen runtime and protocol."""
    sessions_model.record_hook_seen("s1", cleanup_model.PLUGIN_ROOT)
    vendored_at_another_protocol(claimed)
    mark_preview(claimed)
    recorded = (claimed / schema_model.LAYER_FILE).read_bytes()

    assert vendoring_model.renew_held(claimed, "s1") is None
    assert (claimed / schema_model.LAYER_FILE).read_bytes() == recorded


def copied_without_its_versions(page_dir: Path) -> None:
    """Leave `page_dir` at the older protocol without the files its versions hold."""
    assert activate_source(page_dir).created
    shutil.rmtree(page_dir / schema_model.REVISIONS_DIR)
    vendored_at_another_protocol(page_dir)


@pytest.mark.parametrize(
    "broken", [logged_under_a_renamed_type, copied_without_its_versions]
)
def test_a_page_this_leaf_cant_read_stays_with_the_leaf_serving_it(
    claimed, monkeypatch, broken
):
    """A renewal that will be refused takes nothing down, so the user's tab keeps its
    server, and what they send there lands in the log the agent is told to read."""
    sessions_model.record_hook_seen("s1", cleanup_model.PLUGIN_ROOT)
    broken(claimed)
    recorded = (claimed / schema_model.LAYER_FILE).read_bytes()

    def taken_down(*_args):
        raise AssertionError("the page's server was stopped")

    monkeypatch.setattr(vendoring_model, "restarting_server", taken_down)
    with fresh_process(), pytest.raises(PageUnreadable):
        vendoring_model.renew_held(claimed, "s1")
    assert (claimed / schema_model.LAYER_FILE).read_bytes() == recorded


def test_two_renewals_of_a_page_take_turns(claimed, monkeypatch):
    """Two readers acting for the session can set out to renew one page at once, as
    a hook reading the session's pages and the restart of a page's server whose copy
    was replaced can. The second waits for the first through its restart, then finds the
    page renewed and changes nothing: it neither restarts the server the first just
    started nor reports a refusal, as it would were it to pass its first reading
    while the first is still stopping the server."""
    vendored_at_another_protocol(claimed)
    sessions_model.record_hook_seen("s1", cleanup_model.PLUGIN_ROOT)
    outcomes, restarts = [], []
    second = threading.Thread(
        target=lambda: outcomes.append(vendoring_model.renew_held(claimed, "s1"))
    )
    # The second renewal has reached the wait for its turn, or else the restart.
    turned = threading.Event()
    acquire = cleanup_model.acquire
    restart = vendoring_model.restarting_server

    def taking_turns(held, path, deadline):
        if (
            path.name == schema_model.SERVING_LOCK
            and threading.current_thread() is second
        ):
            turned.set()
        return acquire(held, path, deadline)

    @contextlib.contextmanager
    def restarting(page_dir, harness, **options):
        restarts.append(threading.current_thread() is second)
        if threading.current_thread() is second:
            turned.set()
        else:
            # The second sets out while the first is stopping the server.
            second.start()
            assert turned.wait(STATED_TIMEOUT)
        with restart(page_dir, harness, **options):
            yield

    monkeypatch.setattr(cleanup_model, "acquire", taking_turns)
    monkeypatch.setattr(vendoring_model, "restarting_server", restarting)
    first = vendoring_model.renew_held(claimed, "s1")
    second.join(STATED_TIMEOUT)
    assert (first, outcomes, restarts) == (None, [None], [False])
    assert event_contracts_model.write_refusal(claimed) is None


def test_a_re_vendor_a_newer_leaf_made_first_is_not_taken_back(claimed, monkeypatch):
    """Two versions of Leaf can each find the page vendored at a protocol they do not speak and
    each set out to re-vendor it. Whichever takes the page lock second finds the page
    the other left, and an older Leaf finding a newer Leaf's page leaves it there."""
    stamp = claimed / schema_model.LAYER_FILE
    record = layer_record(claimed)
    assert record is not None
    vendored_at_another_protocol(claimed)
    locked = vendoring_model.page_locked
    raced = iter([True])
    newer = {"format": f"leaf-layer/{LAYER.since + 1}", **record}

    def newer_leaf_first(page_dir):
        if next(raced, False):
            # Another Leaf's own `page init` reaches the page before this one.
            stamp.unlink()
            cleanup_model.write_json(stamp, newer)
        return locked(page_dir)

    monkeypatch.setattr(vendoring_model, "page_locked", newer_leaf_first)

    assert vendoring_model.renew_layer(claimed, harness_model.session_harness()) is None
    assert json.loads(stamp.read_text()) == newer


def test_a_prompt_offers_no_new_input_from_a_page_its_leaf_cannot_write(
    claimed, capsys
):
    """A prompt hands over no delivery of fresh input on a page a newer Leaf
    vendored, whose ack this Leaf would refuse and which it does not take back:
    a pointer to it could never be confirmed, so every later prompt or Stop offered
    the same input again. It names the page protocol and the re-vendor instead, and
    the input waits on the page for the first prompt after the page is writable
    again."""
    stamp = claimed / schema_model.LAYER_FILE
    vendored = layer_record(claimed)
    comment = append_carried_log_record(
        claimed, {"kind": "comment", "author": "user", "text": "Please answer"}
    )
    vendored_at_another_protocol(claimed, newer=True)

    def prompt() -> str:
        hooks_model.cmd_hook(
            "claude-code", {"hook_event_name": "UserPromptSubmit", "session_id": "s1"}
        )
        return json.loads(capsys.readouterr().out)["hookSpecificOutput"][
            "additionalContext"
        ]

    refused = prompt()
    assert "page protocol" in refused
    assert delivery_model.INLINE_OPENING not in refused
    assert acknowledged_through(claimed) < comment["seq"]

    stamp.unlink()
    assert vendored is not None
    write_layer(claimed, vendored)
    assert prompt().startswith(delivery_model.INLINE_OPENING)
    assert handed(claimed, comment["id"])


def test_a_hook_waits_on_no_ack_lock_past_its_deadline(
    claimed, tmp_path, monkeypatch, capsys
):
    """A hook that waited on a page's lock into its harness's timeout would have
    its output discarded after confirming the pages before it. So it waits for an
    ack's locks only until CONFIRM_WITHIN, hands over the pages it recorded, and
    leaves the input of a page still locked then pending for a later hook."""
    monkeypatch.setattr(hook_transport_model, "CONFIRM_WITHIN", 2.0)
    # Only lock waits advance this clock: page preparation must not spend the
    # budget before the test reaches the contended ack lock.
    elapsed = 0.0

    def advance(seconds):
        nonlocal elapsed
        elapsed += seconds

    clock = SimpleNamespace(monotonic=lambda: elapsed, sleep=advance)
    for module in (hooks_model, hook_transport_model, cleanup_model, transaction_model):
        monkeypatch.setattr(module, "time", clock)
    sibling = tmp_path / "sibling"  # after `claimed` in the walk's path order
    vendoring_model.cmd_init(sibling)
    claim_page(sibling)
    for page in (claimed, sibling):
        append_carried_log_record(
            page, {"kind": "comment", "author": "user", "text": "Please answer"}
        )
    freeze = hook_transport_model.freeze_delivery
    held = transaction_model.PageTransaction(sibling)

    def freeze_then_lock_sibling(batches, **kwargs):
        delivery = freeze(batches, **kwargs)
        held.__enter__()
        return delivery

    monkeypatch.setattr(
        hook_transport_model, "freeze_delivery", freeze_then_lock_sibling
    )
    try:
        hooks_model.cmd_hook(
            "claude-code", {"hook_event_name": "UserPromptSubmit", "session_id": "s1"}
        )
        assert elapsed == pytest.approx(hook_transport_model.CONFIRM_WITHIN)
        envelope = inlined(
            json.loads(capsys.readouterr().out)["hookSpecificOutput"][
                "additionalContext"
            ]
        )
        assert [batch["page"] for batch in envelope["batches"]] == [
            str(claimed.resolve())
        ]
    finally:
        held.__exit__(None, None, None)
    assert any(e["kind"] == "pickup" for e in events_model.read_events(claimed))
    assert acknowledged_through(sibling) == 0
    assert not any(e["kind"] == "pickup" for e in events_model.read_events(sibling))
    # Past the deadline even a page nobody has locked is refused, so nothing is confirmed late.
    with (
        pytest.raises(TimeoutError),
        transaction_model.PageTransaction(sibling, deadline=clock.monotonic()),
    ):
        pass


@held_by_pi
def test_a_hook_records_no_reminder_past_its_deadline(
    claimed, tmp_path, monkeypatch, capsys
):
    """A Stop that has recorded a comment as handed over still has to print it. Another
    process holds the lock of a page it also reminds the agent about, so the reminder
    goes out unrecorded and may come again, rather than keep the hook from printing."""
    sibling = tmp_path / "sibling"
    vendoring_model.cmd_init(sibling)
    claim_page(sibling)
    owed = append_carried_log_record(
        sibling, {"kind": "comment", "author": "user", "text": "Still owed"}
    )
    receive_through(sibling, owed["seq"])
    append_carried_log_record(
        claimed, {"kind": "comment", "author": "user", "text": "Please answer"}
    )
    before = events_model.read_events(sibling)
    receive = hook_transport_model.receive_held
    held = contextlib.ExitStack()

    def receive_then_lock_sibling(*args, **kwargs):
        recorded = receive(*args, **kwargs)
        held.enter_context(transaction_model.PageTransaction(sibling))
        monkeypatch.setattr(cleanup_model, "time", past)
        return recorded

    past = SimpleNamespace(
        monotonic=lambda: time.monotonic() + STATED_TIMEOUT, sleep=time.sleep
    )
    monkeypatch.setattr(hook_transport_model, "receive_held", receive_then_lock_sibling)
    with held:
        hooks_model.cmd_hook("pi", {"hook_event_name": "Stop", "session_id": "s1"})
        output = continued(capsys.readouterr().out)
    assert "Please answer" in output and str(sibling) in output
    assert events_model.read_events(sibling) == before


def test_a_hook_too_slow_to_confirm_hands_over_a_pointer(claimed, monkeypatch, capsys):
    """A hook past CONFIRM_WITHIN may be past its harness's timeout by the time it
    exits, which would discard what it printed, so it confirms nothing and hands
    over a pointer; the session confirms after reading it. Reading after the turn
    ended changes nothing; explicit confirmation observes a fresh unnamed turn."""
    monkeypatch.setattr(hook_transport_model, "CONFIRM_WITHIN", 0)
    event = append_carried_log_record(
        claimed, {"kind": "comment", "author": "user", "text": "Please answer"}
    )
    hooks_model.cmd_hook(
        "claude-code", {"hook_event_name": "UserPromptSubmit", "session_id": "s1"}
    )
    context = json.loads(capsys.readouterr().out)["hookSpecificOutput"][
        "additionalContext"
    ]
    [delivery_id] = re.findall(r'<leaf-delivery id="(\w+)"', context)
    assert acknowledged_through(claimed) < event["seq"]
    assert delivery_model.read_delivery(delivery_id)["acknowledge"] is None
    [offer] = read_observations(claimed, types=("hook_delivery",))
    assert (offer["delivery"], offer["route"], offer["reason"]) == (
        delivery_id,
        "pointer",
        "deadline",
    )

    sessions_model.close_session_turn("s1")
    closed = sessions_model.session_record("s1")
    read = CliRunner().invoke(
        cli_model.cli, ["delivery", "read", delivery_id, "--no-ack"]
    )
    assert read.exit_code == 0, read.output
    read_body = json.loads(read.output)
    assert read_body["id"] == delivery_id
    assert read_body["ack"] == "required"
    assert sessions_model.session_record("s1") == closed
    assert acknowledged_through(claimed) < event["seq"]
    assert not any(e["kind"] == "pickup" for e in events_model.read_events(claimed))

    confirmed = CliRunner().invoke(cli_model.cli, ["delivery", "read", delivery_id])
    assert confirmed.exit_code == 0, confirmed.output
    confirmed_body = json.loads(confirmed.output)
    assert confirmed_body["ack"] == "confirmed"
    assert "findings" not in confirmed_body
    [acknowledged] = heard_next()
    assert acknowledged.startswith(
        f"Leaf's note on `leaf delivery read` ({delivery_id}): "
        f"delivery {delivery_id} acknowledged"
    )
    current = sessions_model.session_record("s1")
    assert current is not None
    assert closed is not None
    assert current["turn"] != closed["turn"]
    assert current["turn_closed"] is None
    assert acknowledged_through(claimed) == event["seq"]
    *_, pickup = (e for e in events_model.read_events(claimed) if e["kind"] == "pickup")
    turn_record_10 = sessions_model.session_record("s1")
    assert turn_record_10 is not None
    assert (pickup["kind"], pickup["events"], pickup["turn"]) == (
        "pickup",
        [event["id"]],
        turn_record_10["turn"],
    )


def test_a_hooks_handover_commits_its_pickup_before_session_end(
    claimed, monkeypatch, capsys
):
    event = append_carried_log_record(
        claimed, {"kind": "comment", "author": "user", "text": "Please answer"}
    )
    attempting = threading.Event()
    ended = threading.Event()

    def end():
        attempting.set()
        sessions_model.end_session("s1")
        ended.set()

    thread = threading.Thread(target=end)
    pickup = delivery_model.record_pickup

    def pickup_while_end_attempts(*args, **kwargs):
        thread.start()
        assert attempting.wait(STATED_TIMEOUT), (
            "the session end never attempted its lock"
        )
        # Observe the actual lock ownership, rather than relying on scheduling
        # an end call to happen before this short ack transaction completes.
        with (
            open(sessions_model.session_lock_path("s1"), "a+") as lock,
            pytest.raises(BlockingIOError),
        ):
            fcntl.flock(lock, fcntl.LOCK_EX | fcntl.LOCK_NB)
        assert not ended.is_set()
        turn_record_11 = sessions_model.session_record("s1")
        assert turn_record_11 is not None
        assert turn_record_11["ended"] is None
        return pickup(*args, **kwargs)

    monkeypatch.setattr(delivery_model, "record_pickup", pickup_while_end_attempts)
    hooks_model.cmd_hook(
        "claude-code", {"hook_event_name": "UserPromptSubmit", "session_id": "s1"}
    )
    assert inlined(
        json.loads(capsys.readouterr().out)["hookSpecificOutput"]["additionalContext"]
    )
    thread.join(STATED_TIMEOUT)
    assert not thread.is_alive(), "the session end never finished"
    assert ended.is_set()
    assert handed(claimed, event["id"])
