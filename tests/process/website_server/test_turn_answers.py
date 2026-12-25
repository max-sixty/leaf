"""What the hosted agent is told with each thing a visitor sends, and what a finished
turn leaves on the page: the agent's own answers, and a failure answer for each move it
left unanswered."""

import json
import os
import re
import shutil
import threading
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path

import pytest
from interact_support import (
    PAGE,
    PAGE_GROUP,
    PLUGIN_ROOT,
    STATED_TIMEOUT,
    CodexRollout,
    activity_reading,
    append_command,
    inlined,
    owed_answers,
    package_path,
    page_state,
    running_http_server,
    stamp_version,
)
from interact_support import append_carried_log_record as append_event

from leaf.agents.codex import delivery_owed_updates, record_taken
from leaf.agents.presence import read_work
from leaf.agents.thread import post_answer
from leaf.base.event_reader import read_events
from leaf.base.files import latest_revision
from leaf.base.harnesses.codex import CodexHarness
from leaf.base.schema import kernel_registry
from leaf.base.sessions import session_record, write_session
from leaf.commands import hooks as hooks_model
from leaf.commands.tasks import cmd_status
from leaf.pages.hosting import LeafHTTPServer
from leaf.records import revisioning
from leaf.records.transaction import PageTransaction
from leaf_website import HOSTED_PACKAGE
from leaf_website import server as website_server
from process.website_server import (
    accept_in_turn,
    answer_as_the_agent,
    get,
    hosted_follower,
    page_with_a_request,
    post,
    press_row,
    row_action,
    write_manifest,
)


def test_a_turn_that_completes_without_an_answer_still_gets_a_failure_answer(
    page_dir, monkeypatch
):
    """A turn can end well and still leave the user with nothing.

    App Server reports a turn completed whether or not the agent answered, so the
    move it was given can outlive it settled by nobody. The follower that took
    it is the only writer the pickup leaves, and it reads the same question at
    every ending: is this move still owed a reply.
    """
    comment = append_event(
        page_dir,
        {"kind": "comment", "author": "user", "text": "edit the page"},
    )
    prepared = website_server.prepare_codex_delivery(
        page_dir,
        website_server.website_harness("hosted-thread", os.getpid()),
    )

    class Socket:
        closed = False

        def recv(self, timeout):
            return json.dumps(
                {
                    "method": "turn/completed",
                    "params": {
                        "threadId": "hosted-thread",
                        "turn": {
                            "id": "app-server-turn",
                            "status": "completed",
                            "items": [],
                        },
                    },
                }
            )

        def close(self):
            self.closed = True

    harness = website_server.WebsiteCodexHarness("codex")
    interrupts = []
    monkeypatch.setattr(
        harness,
        "_interrupt",
        lambda *args, **kwargs: interrupts.append(args),
    )
    hosted_follower(harness, page_dir, prepared, Socket()).follow()

    events = read_events(page_dir)
    [reply] = [event for event in events if event["kind"] == "reply"]
    assert (reply["responds"], reply["failure"]) == (comment["id"], "turn_failed")
    # The turn ended by itself, so there is nothing to stop.
    assert interrupts == []
    claim_record = website_server.page_claim(page_dir)
    assert claim_record is not None
    assert claim_record["turn_closed"] is not None
    assert owed_answers(page_dir) == []


def _page_pick(page_dir: Path, source: str = PAGE) -> dict:
    (page_dir / "index.html").write_text(
        source.replace(PAGE_GROUP, '<lf-options id="choice">')
    )
    stamp_version(page_dir)
    return _pick(page_dir)


def _pick(page_dir: Path) -> dict:
    return append_command(
        page_dir,
        {
            "kind": "action",
            "author": "user",
            "revision": latest_revision(page_dir),
            "widget": "choice",
            "verb": "choose",
            "detail": {"value": ["backfill-first"]},
            "answered": True,
        },
    )


def _message(page_dir: Path) -> dict:
    stamp_version(page_dir)
    return append_event(
        page_dir,
        {
            "kind": "comment",
            "author": "user",
            "revision": 1,
            "text": "Add the camera as the first job.",
        },
    )


def _says(text: str, phase: str | None) -> dict:
    item = {"id": "message", "type": "agentMessage", "text": text, "phase": phase}
    return {
        "method": "item/completed",
        "params": {"completedAtMs": 1_000, "item": item},
    }


def _posted(page_dir: Path) -> list[tuple]:
    return [
        (event["parent"], event["text"], event.get("ephemeral", False))
        for event in read_events(page_dir)
        if event["kind"] == "reply"
    ]


def _hosted_turn(page_dir: Path):
    prepared = website_server.prepare_codex_delivery(
        page_dir, website_server.website_harness("hosted-thread", os.getpid())
    )
    turn = hosted_follower(
        website_server.WebsiteCodexHarness("codex"), page_dir, prepared
    )
    turn.begin()
    return turn, prepared.payload


def test_a_turns_first_message_shows_on_each_comment_it_has_yet_to_answer(page_dir):
    """The agent says once what it is about to do, whichever comments its turn holds.
    A saved choice has no thread to say it in. Its words stand on one line, as Leaf's
    progress does."""
    _page_pick(page_dir)
    answered, *waiting = [
        append_event(page_dir, {"kind": "comment", "author": "user", "text": text})
        for text in ("Add the camera.", "Is it first?", "And the lens?")
    ]
    turn, delivery = _hosted_turn(page_dir)
    [ref] = [
        event["answer"]["ref"]
        for batch in delivery["batches"]
        for event in batch["events"]
        if event["id"] == answered["id"]
    ]
    post_answer(ref, "Added.")
    before = _posted(page_dir)

    line = "I'll put the camera first and move the lens after it."
    turn.observe(_says(line.replace("first and", "first\n\nand"), "commentary"))
    turn.observe(_says("Now I'll check the page.", "commentary"))
    turn.observe(_says("Done.", "final_answer"))

    assert _posted(page_dir)[len(before) :] == [
        (comment["id"], line, True) for comment in waiting
    ]


@pytest.mark.parametrize("phase", ["final_answer", None])
def test_a_message_that_may_close_the_turn_is_never_shown(page_dir, phase):
    """It doesn't stand in for the first message either: a turn that would have ended can
    go on with a comment its hooks hand it."""
    comment = _message(page_dir)
    turn, _ = _hosted_turn(page_dir)
    turn.observe(_says("Done.", phase))
    assert _posted(page_dir) == []
    turn.observe(_says("I'll add the camera.", "commentary"))
    assert _posted(page_dir) == [(comment["id"], "I'll add the camera.", True)]


@pytest.mark.parametrize("text", ["", "I'll add ![the camera](/media/none.png)."])
def test_a_message_leaf_wont_post_leaves_its_turn_running(page_dir, text):
    _message(page_dir)
    turn, _ = _hosted_turn(page_dir)
    turn.observe(_says(text, "commentary"))
    assert _posted(page_dir) == []


class Provider:
    """The App Server a hosted turn runs on. Each turn it starts, `turn-2` on, runs
    `during`, where the test gives one, and fails."""

    def __init__(self, harness, monkeypatch, tmp_path):
        self.harness = harness
        self.rollout = CodexRollout(tmp_path / "rollout.jsonl", "hosted-thread")
        self.pid = os.getpid()
        self.thread = "idle"
        self.started = []
        self.during = lambda delivery: None
        monkeypatch.setattr(harness, "_ensure_server", lambda: self)
        monkeypatch.setattr(harness, "_request", self.request)
        monkeypatch.setattr(harness, "_send", self.send)
        monkeypatch.setattr(harness, "_interrupt", lambda *args, **kwargs: None)
        monkeypatch.setattr(website_server, "name_thread", lambda *args: None)

    def request(self, resources, method, params):
        status = {"type": self.thread}
        thread = {"id": "hosted-thread", "status": status}
        return self.connection("app-server-turn"), {"thread": thread}, []

    def send(self, socket, method, params, pending=None):
        if method != "turn/start":
            return {}
        self.started.append(inlined(params["toolOutput"]["output"]))
        socket.turn = f"turn-{len(self.started) + 1}"
        return {"turn": {"id": socket.turn}}

    def connection(self, turn: str):
        provider = self

        class Socket:
            def __init__(self):
                self.turn = turn

            def recv(self, timeout):
                if self.turn != "app-server-turn":
                    provider.during(provider.started[-1])
                ended = {"id": self.turn, "status": "failed", "items": []}
                return json.dumps(
                    {
                        "method": "turn/completed",
                        "params": {"threadId": "hosted-thread", "turn": ended},
                    }
                )

            def close(self):
                pass

        return Socket()

    def begin(self, page_dir):
        """The turn a first comment started, that comment, and its delivery's id."""
        comment = append_event(
            page_dir, {"kind": "comment", "author": "user", "text": "edit the page"}
        )
        prepared = website_server.prepare_codex_delivery(
            page_dir, website_server.website_harness("hosted-thread", self.pid)
        )
        turn = hosted_follower(
            self.harness, page_dir, prepared, self.connection("app-server-turn")
        )
        self.rollout.started("app-server-turn")
        assert record_taken(prepared.payload, "hosted-thread", "app-server-turn")
        return turn, comment, prepared.payload["id"]

    def first_turn(self, page_dir):
        """The turn a first comment started, which has answered that comment."""
        turn, _, delivery = self.begin(page_dir)
        answer_as_the_agent(delivery, "Done.")
        return turn

    def tool_step(self, capsys) -> str:
        """What the plugin's tool hook prints between two steps of the turn."""
        capsys.readouterr()
        hooks_model.cmd_hook(
            "codex",
            {
                "hook_event_name": "PostToolUse",
                "session_id": "hosted-thread",
                "turn_id": "app-server-turn",
                "transcript_path": str(self.rollout.path),
            },
        )
        return capsys.readouterr().out

    def settle(self):
        """Wait for every turn the last ending led to."""
        while followers := list(self.harness.followers):
            for follower in followers:
                follower.join(STATED_TIMEOUT)
                assert not follower.is_alive()


@pytest.fixture
def provider(monkeypatch, tmp_path):
    return Provider(website_server.WebsiteCodexHarness("codex"), monkeypatch, tmp_path)


def saved_with(turn: str) -> str:
    """One of each control a visitor saves something with, for one of the two turns."""
    return f"""
<lf-group id="{turn}-ask" label="Which first?">
  <h2 id="{turn}-ask-h">Which first?</h2>
  <lf-options id="{turn}-options">
    <lf-option id="{turn}-flag" label="Flag first"><p>Ship the flag.</p></lf-option>
    <lf-option id="{turn}-fill" label="Backfill first"><p>Fill first.</p></lf-option>
  </lf-options>
</lf-group>
<lf-group id="{turn}-again" label="Which store?">
  <h2 id="{turn}-again-h">Which store?</h2>
  <lf-options id="{turn}-undone">
    <lf-option id="{turn}-disk" label="Disk"><p>On disk.</p></lf-option>
    <lf-option id="{turn}-memory" label="Memory"><p>In memory.</p></lf-option>
  </lf-options>
</lf-group>
<lf-group id="{turn}-tone" label="Which size?">
  <h2 id="{turn}-tone-h">Which size?</h2>
  <lf-playground id="{turn}-playground">
    <form><label>Size <input name="size" type="range" value="4"></label>
    <button>Use this size</button></form>
    <p id="{turn}-preview">Preview</p>
  </lf-playground>
</lf-group>
<lf-group id="{turn}-words" label="How should it read?">
  <h2 id="{turn}-words-h">How should it read?</h2>
  <lf-draft id="{turn}-draft" required><pre>Cut the flag.</pre></lf-draft>
</lf-group>
<lf-suggestion id="{turn}-suggestion">
  <lf-old><p>Refill each morning.</p></lf-old>
  <lf-new><p>Refill when half-empty.</p></lf-new>
</lf-suggestion>
"""


@pytest.fixture
def site_page(tmp_path, monkeypatch, initialized_page):
    """A page with the site's package, as `leaf-dev site build` publishes one."""
    monkeypatch.chdir(tmp_path)
    page = initialized_page(
        tmp_path / "page",
        ("playground", package_path(PLUGIN_ROOT / HOSTED_PACKAGE)),
    )
    (page / "index.html").write_text(
        '<!doctype html><html lang="en"><head><title>Feeders</title></head>'
        f'<body><main><h1 id="top">Feeders</h1>{saved_with("during")}'
        f"{saved_with('start')}</main></body></html>"
    )
    stamp_version(page)
    return page


def send(page: Path, **event) -> dict:
    return append_command(page, {"author": "user", "revision": 1, **event})


def act(page: Path, widget: str, verb: str, **detail) -> dict:
    return send(
        page,
        kind="action",
        widget=widget,
        verb=verb,
        detail=detail,
        answered=True,
    )


def told(delivery: dict, sent: dict[str, dict]) -> dict[str, list[str]]:
    """The clauses beside each input of `sent` in the delivery, by its name there."""
    [batch] = delivery["batches"]
    beside = {event["id"]: event.get("handling", []) for event in batch["events"]}
    return {
        name: [batch["handling"][clause] for clause in beside[event["id"]]]
        for name, event in sent.items()
    }


def test_an_input_is_told_the_same_whether_it_starts_a_turn_or_arrives_in_one(
    site_page, provider, capsys, monkeypatch
):
    """The hosted model follows a clause beside an input over its instructions, so an
    input that reaches a running turn through the plugin's hook carries the site's
    clauses, as one that starts a turn does. A decided suggestion is also told to be
    written into the page, which `hosted-agent.md` leaves to that clause."""
    # Eight inputs at once would otherwise go by pointer where the page's path is long.
    monkeypatch.setattr(CodexHarness, "hook_context_bytes", None)
    page = site_page
    threads = {
        name: send(page, kind="comment", text=f"About the {name}.")
        for name in ("during-reply", "during-emoji", "start-reply", "start-emoji")
    }
    turn = provider.first_turn(page)
    picked = {
        turn: act(page, f"{turn}-undone", "choose", value=[f"{turn}-disk"])
        for turn in ("during", "start")
    }
    provider.rollout.hooked(provider.tool_step(capsys))

    def words(turn: str) -> dict[str, dict]:
        return {
            "comment": send(page, kind="comment", text="Say when each is refilled."),
            "reply": send(
                page,
                kind="reply",
                parent=threads[f"{turn}-reply"]["id"],
                text="And who does it?",
            ),
            "emoji": send(
                page,
                kind="reply",
                parent=threads[f"{turn}-emoji"]["id"],
                emoji="🤔",
            ),
        }

    def presses(turn: str) -> dict[str, dict]:
        return {
            "option": act(page, f"{turn}-options", "choose", value=[f"{turn}-flag"]),
            "playground": act(
                page,
                f"{turn}-playground",
                "choose",
                values={"size": "7"},
                changed=["size"],
                says={"summary": "Set the size to 7."},
            ),
            "draft": act(page, f"{turn}-draft", "edit", value="Keep the flag."),
            "suggestion": act(page, f"{turn}-suggestion", "decide", outcome="accept"),
            "undo": append_command(
                page,
                {
                    "kind": "undo",
                    "author": "user",
                    "undoes": picked[turn]["id"],
                    "answered": False,
                },
            ),
        }

    in_turn = {}
    # A hook hands over only so much inline, so the running turn is sent two lots.
    for lot in (words, presses):
        during = lot("during")
        output = provider.tool_step(capsys)
        context = json.loads(output)["hookSpecificOutput"]["additionalContext"]
        in_turn |= told(inlined(context), during)
        provider.rollout.hooked(output)

    provider.harness._run_follow_turn(turn)
    provider.settle()
    start = words("start") | presses("start")
    provider.harness.attach(page, start["comment"]["id"])
    provider.settle()
    at_start = told(provider.started[-1], start)

    assert in_turn == at_start
    answered = [clauses for name, clauses in in_turn.items() if name != "undo"]
    assert all("your instructions say under" in clauses[-1] for clauses in answered)
    [decide] = [
        clause["text"]
        for clause in kernel_registry()["$events"]["handling"]["action"]
        if clause.get("when", {}).get("properties", {}).get("verb")
    ]
    assert decide in in_turn["suggestion"]


def test_the_site_changes_only_how_a_visitor_is_answered():
    """A package restates an input's clauses as one list, so the site's lists repeat
    Leaf's and replace only what every answer is told, and what a press that hands work
    over is. Each sends the agent to a section of its own instructions. The site leaves
    out Leaf's two clauses on asking about a press and changing the form it came from,
    since its agent answers every press in one way."""
    leaf = kernel_registry()["$events"]
    package = json.loads((PLUGIN_ROOT / HOSTED_PACKAGE / "registry.json").read_text())
    assert package.keys() == {"$events"}
    assert package["$events"].keys() == {"handling", "answering"}
    assert package["$events"]["handling"].keys() == {"action"}

    replaced = []
    for shape, clauses in package["$events"]["answering"].items():
        kept = [clause for clause in leaf["answering"][shape] if "when" in clause]
        assert clauses[-len(kept) :] == kept
        replaced += clauses[: -len(kept)]
    asks = "If you need clarification, ask in a thread on the affected element."
    pressed = leaf["handling"]["action"]
    told = [clause for clause in pressed if not clause["text"].startswith(asks)]
    assert len(told) == len(pressed) - 2
    for own, clause in zip(package["$events"]["handling"]["action"], told, strict=True):
        assert own.get("when") == clause.get("when")
        if own != clause:
            assert clause["when"]["required"] == ["command"]
            replaced.append(own)
    assert len(replaced) == 4

    instructions = (PLUGIN_ROOT / HOSTED_PACKAGE).with_suffix(".md").read_text()
    for own in replaced:
        [section] = re.findall("your instructions say under “(.+?)”", own["text"])
        assert f"\n## {section}\n" in instructions


def failures(page_dir) -> list[str]:
    return [
        event["responds"]
        for event in read_events(page_dir)
        if event["kind"] == "reply" and event.get("failure") == "turn_failed"
    ]


def asked_of(delivery: dict) -> list[str]:
    return [update["responds"] for update in delivery_owed_updates(delivery)]


@pytest.mark.parametrize("server_dies", [False, True])
def test_a_comment_the_turn_read_while_it_ran_gets_a_failure_answer_with_it(
    page_dir, provider, capsys, dead_pid, monkeypatch, server_dies
):
    """A comment the user sends while a turn runs reaches it through the plugin's
    tool hook. A turn that read it and then fails without answering it, its App Server
    with it or not, leaves that comment as it would leave the one that started the turn:
    the visitor is told, and no later turn takes it. Sending it again starts a turn. The
    turn's record counts only the failure answers it couldn't write as outstanding, not
    the comment the agent did answer."""
    turn = provider.first_turn(page_dir)
    later = append_event(
        page_dir, {"kind": "comment", "author": "user", "text": "and keep the colours"}
    )
    output = provider.tool_step(capsys)
    context = json.loads(output)["hookSpecificOutput"]["additionalContext"]
    assert asked_of(inlined(context)) == [later["id"]]
    provider.rollout.hooked(output)
    if server_dies:
        record = session_record("hosted-thread")
        assert record is not None
        write_session({**record, "owner": {"app_server": dead_pid}})

    provider.harness._run_follow_turn(turn)
    provider.settle()

    assert failures(page_dir) == [later["id"]]
    assert owed_answers(page_dir) == []
    assert provider.started == []
    records = [json.loads(line) for line in capsys.readouterr().out.splitlines()]
    [reported] = [r for r in records if r["event"] == "turn_failure_reported"]
    assert (reported["settled"], reported["outstanding"]) == (1, 0)
    again = append_event(
        page_dir, {"kind": "comment", "author": "user", "text": "and keep the colours"}
    )
    provider.during = lambda delivery: answer_as_the_agent(delivery["id"], "Kept.")
    assert provider.harness.attach(page_dir, again["id"]) == "hosted-thread"
    provider.settle()
    assert [asked_of(delivery) for delivery in provider.started] == [[again["id"]]]
    assert failures(page_dir) == [later["id"]]


@pytest.mark.parametrize("next_turn", ["answers", "dies", "cannot start"])
def test_a_comment_handed_to_a_turn_that_died_before_reading_it_gets_the_next_turn(
    page_dir, provider, capsys, monkeypatch, next_turn
):
    """A tool hook hands a comment over, and the turn dies before its model reads the
    hook's output. The visitor's comment starts the next turn with nothing more from
    them. One turn: a comment whose own turn dies, or can't be started, gets its failure
    answer, so a fault that ends every turn starts no more of them."""
    turn = provider.first_turn(page_dir)
    later = append_event(
        page_dir, {"kind": "comment", "author": "user", "text": "and keep the colours"}
    )
    assert later["id"] in provider.tool_step(capsys)
    if next_turn == "answers":
        provider.during = lambda delivery: answer_as_the_agent(delivery["id"], "Kept.")
    elif next_turn == "cannot start":

        def refuse(*args):
            raise RuntimeError("Codex App Server refused the turn")

        monkeypatch.setattr(provider.harness, "_start_turn", refuse)

    provider.harness._run_follow_turn(turn)
    provider.settle()

    assert [asked_of(delivery) for delivery in provider.started] == (
        [] if next_turn == "cannot start" else [[later["id"]]]
    )
    [answer] = [
        event
        for event in read_events(page_dir)
        if event["kind"] == "reply" and event["responds"] == later["id"]
    ]
    assert (
        answer.get("failure")
        == {
            "answers": None,
            "dies": "turn_failed",
            "cannot start": "startup_failed",
        }[next_turn]
    )
    assert owed_answers(page_dir) == []


def test_a_press_that_asks_for_the_agent_starts_one_turn(page_dir, provider, tmp_path):
    """The door says to start a turn for it as for a pick that owes an answer, and the
    harness starts one, once, though nothing in the log settles such a press. Taking the
    press back, or changing what the agent isn't asked about, starts none."""
    site = tmp_path / "site"
    page = site / "examples" / "row"
    page_with_a_request(page_dir)
    shutil.copytree(page_dir, page)
    write_manifest(site, {"/examples/row": ("examples/row", "example")})
    httpd = LeafHTTPServer(
        ("127.0.0.1", 0), website_server.site_endpoint(site, provider.harness)
    )
    root = f"http://127.0.0.1:{httpd.server_address[1]}/examples/row"

    def sent(event):
        """The logged event, whether the door says to start a turn for it, and whether
        the harness takes it on when the Worker asks twice."""
        accepted, _ = post(f"{root}/api/event", event)
        started = []
        for _ in range(2):
            answer, _ = post(
                f"{root}/_leaf/agent/start", {"event": accepted["event"]["id"]}
            )
            started.append(answer["status"])
            provider.settle()
        return accepted["event"]["id"], accepted["needs_reply"], started

    def turns():
        return [
            [event["id"] for batch in delivery["batches"] for event in batch["events"]]
            for delivery in provider.started
        ]

    with running_http_server(httpd):
        assert sent(row_action("edit"))[1:] == (False, ["settled", "settled"])
        first, asks, started = sent(row_action("archive"))
        assert (asks, started) == (True, ["started", "settled"])
        second, asks, started = sent(row_action("archive"))
        assert (asks, started) == (True, ["started", "settled"])
        # The first press stands again, and its turn has been.
        undo = {"kind": "undo", "undoes": second}
        assert sent(undo)[1:] == (False, ["settled", "settled"])
        assert website_server.next_unaccepted_agent_event(page) is None
    assert [turn[-1] for turn in turns()] == [first, second]
    assert failures(page) == []


def test_a_press_that_is_over_without_words_gets_the_sites(page_dir, provider, capsys):
    """An agent that ends a press's task with `leaf task status`, or says nothing about a
    press that owes no answer, leaves the visitor nothing to see. Nor does a turn that
    fails, or one that never starts. The site writes the words itself, once, so a later
    turn can take them off the page."""
    page_with_a_request(page_dir)
    index = page_dir / "index.html"

    def words():
        said = r'data-press="(.+?)">(?:<p>)?Your choice is saved on this page\.'
        return sorted(re.findall(said, index.read_text()))

    turn = provider.first_turn(page_dir)
    pick = _page_pick(page_dir, index.read_text())
    press = press_row(page_dir)
    provider.rollout.hooked(provider.tool_step(capsys))
    cmd_status(page_dir, pick["id"], "done")
    provider.harness._run_follow_turn(turn)
    provider.settle()
    assert words() == sorted([pick["id"], press["id"]])
    assert owed_answers(page_dir) == []

    index.write_text(
        re.sub(r"<(p|dialog)\b[^>]*demo-choice.*?</\1>", "", index.read_text())
    )
    later = _message(page_dir)
    assert provider.harness.attach(page_dir, later["id"]) is not None
    provider.settle()
    assert failures(page_dir) == [later["id"]]
    assert words() == []

    pick = _pick(page_dir)
    assert provider.harness.attach(page_dir, pick["id"]) is not None
    provider.settle()
    assert words() == [pick["id"]]
    press = press_row(page_dir)
    provider.harness.failure_answer(page_dir, press["id"], "rate_limited")
    assert words() == sorted([pick["id"], press["id"]])


def test_a_press_no_turn_read_waits_for_the_next(page_dir, provider, capsys):
    """A tool hook hands a press to a turn that dies before its model reads it. It starts
    the next turn, in this container or in one that restores the page, and no other. The
    site has no words for it until that turn is over."""
    page_with_a_request(page_dir)
    index = page_dir / "index.html"
    worded = []
    provider.during = lambda _: worded.append("demo-choice" in index.read_text())
    turn = provider.first_turn(page_dir)
    press = press_row(page_dir)
    assert press["id"] in provider.tool_step(capsys)
    assert website_server.next_unaccepted_agent_event(page_dir) is None

    provider.harness._run_follow_turn(turn)
    provider.settle()

    assert [
        [event["id"] for batch in delivery["batches"] for event in batch["events"]]
        for delivery in provider.started
    ] == [[press["id"]]]
    assert website_server.next_unaccepted_agent_event(page_dir) is None
    assert (worded, "demo-choice" in index.read_text()) == ([False], True)


@pytest.mark.parametrize("read", [False, True])
def test_a_comment_rewritten_once_its_turn_began_is_answered_in_its_new_words(
    page_dir, provider, capsys, read
):
    """A turn that ends before reading the visitor's new words leaves them to the next
    turn, and says nothing of its own ending. One that read them and answered nothing
    gets one failure answer, on the rewrite."""
    stamp_version(page_dir)
    turn, comment, _ = provider.begin(page_dir)
    rewrite = append_command(
        page_dir,
        {
            "kind": "edit",
            "author": "user",
            "message": comment["id"],
            "text": "edit the title",
        },
    )
    output = provider.tool_step(capsys)
    if read:
        provider.rollout.hooked(output)
    provider.during = lambda delivery: answer_as_the_agent(delivery["id"], "Edited.")

    provider.harness._run_follow_turn(turn)
    provider.settle()

    assert failures(page_dir) == ([rewrite["id"]] if read else [])
    assert [
        [event["text"] for batch in delivery["batches"] for event in batch["events"]]
        for delivery in provider.started
    ] == ([] if read else [["edit the title"]])
    assert owed_answers(page_dir) == []


def test_a_comment_an_unfollowed_turn_never_read_joins_the_next_turn(
    page_dir, provider, capsys
):
    """A turn left running with nobody following it is ended when the visitor's next
    comment resumes its thread. A comment its hook handed over and its model never read
    goes into the new turn beside that one, with no failure answer first."""
    provider.first_turn(page_dir)
    unread = append_event(
        page_dir, {"kind": "comment", "author": "user", "text": "and keep the colours"}
    )
    assert unread["id"] in provider.tool_step(capsys)
    newest = append_event(
        page_dir, {"kind": "comment", "author": "user", "text": "now the footer"}
    )
    provider.thread = "active"
    provider.during = lambda delivery: answer_as_the_agent(delivery["id"], "Done.")

    assert provider.harness.attach(page_dir, newest["id"]) == "hosted-thread"
    provider.settle()

    assert [asked_of(delivery) for delivery in provider.started] == [
        [unread["id"], newest["id"]]
    ]
    assert failures(page_dir) == []


@pytest.mark.parametrize("taken", [False, True])
def test_a_comment_turned_away_mid_turn_is_not_asked_of_the_turn(
    page_dir, capsys, taken
):
    """The Worker can turn a comment away, as its rate limiter does, while a turn runs.
    Before the turn's tool hook hands it over, the comment gets its failure answer and
    the agent is not asked to answer it. Once the turn has it, the turn answers it, so
    no failure answer comes. The visitor's next comment reaches the turn at its next
    tool call either way."""
    append_event(
        page_dir, {"kind": "comment", "author": "user", "text": "edit the page"}
    )
    prepared = website_server.prepare_codex_delivery(
        page_dir,
        website_server.website_harness("hosted-thread", os.getpid()),
    )
    harness = website_server.WebsiteCodexHarness("codex")
    turn = hosted_follower(harness, page_dir, prepared)
    turn.begin()

    def handed_at_tool_hook() -> dict:
        hooks_model.cmd_hook(
            "codex",
            {
                "hook_event_name": "PostToolUse",
                "session_id": "hosted-thread",
                "turn_id": "app-server-turn",
            },
        )
        *_, hook_output = capsys.readouterr().out.splitlines()
        context = json.loads(hook_output)["hookSpecificOutput"]["additionalContext"]
        return inlined(context)

    denied = append_event(
        page_dir, {"kind": "comment", "author": "user", "text": "and the colours"}
    )
    if taken:
        owed = delivery_owed_updates(handed_at_tool_hook())
        assert [update["responds"] for update in owed] == [denied["id"]]
    refused = website_server.write_failure_answer(
        page_dir, denied["id"], "rate_limited"
    )
    assert (refused is None) == taken
    later = append_event(
        page_dir, {"kind": "comment", "author": "user", "text": "and the footer"}
    )

    owed = delivery_owed_updates(handed_at_tool_hook())

    assert [update["responds"] for update in owed] == [later["id"]]


@pytest.mark.parametrize(
    ("answer", "owed_move"),
    (("status", _page_pick), ("reply", _message)),
)
def test_a_failed_turn_hands_every_kind_of_owed_move_back(
    page_dir, monkeypatch, answer, owed_move
):
    """A turn that ends without answering settles what it was given, whatever it was.

    The hosted site starts a turn for every move that owes an answer: a message or
    an answer to a page press. Each takes the failure its own answer takes, and each
    leaves the next step with the user, so none stays owed with no turn coming for
    it. A pick stays in force on the page, and the workflow says it was
    not answered until the user answers again. A message is told in its own
    thread.
    """
    move = owed_move(page_dir)
    assert read_work(page_dir, read_events(page_dir)).answer_by_input[move["id"]][
        "kind"
    ] == (answer)
    prepared = website_server.prepare_codex_delivery(
        page_dir,
        website_server.website_harness("hosted-thread", os.getpid()),
    )

    class Socket:
        def recv(self, timeout):
            return json.dumps(
                {
                    "method": "turn/completed",
                    "params": {
                        "threadId": "hosted-thread",
                        "turn": {
                            "id": "app-server-turn",
                            "status": "completed",
                            "items": [],
                        },
                    },
                }
            )

        def close(self):
            pass

    harness = website_server.WebsiteCodexHarness("codex")
    monkeypatch.setattr(harness, "_interrupt", lambda *args, **kwargs: None)
    hosted_follower(harness, page_dir, prepared, Socket()).follow()

    events = read_events(page_dir)
    state = page_state(page_dir)
    assert owed_answers(page_dir) == []
    assert website_server.next_unaccepted_agent_event(page_dir) is None
    returned = [
        workflow for workflow in state["workflows"] if workflow["input"] == move["id"]
    ]
    if answer == "status":
        [gave_up] = [
            event
            for event in events
            if event["kind"] == "pickup" and event["phase"] == "failed"
        ]
        assert (gave_up["events"], gave_up["failure"]) == ([move["id"]], "turn_failed")
    else:
        [reply] = [event for event in events if event["kind"] == "reply"]
        assert (reply["responds"], reply["failure"]) == (move["id"], "turn_failed")
    [workflow] = returned
    assert (workflow["state"], workflow["reason"]) == ("waiting", "handed_back")
    [record] = [
        item
        for item in state["browser"]["views"][str(state["active"]["revision"])]["tasks"]
        if item["id"] == workflow["task"]
    ]
    assert record["next_actor"] == "user"
    assert owed_answers(page_dir) == []


def test_a_harness_failure_answer_reaches_a_gesture_on_its_thread(page_dir):
    """The Worker's last-resort failure answer reaches a widget gesture too, twice over.

    `/_leaf/agent/fail` is what the Worker calls when it is rate limited or its
    dispatch throws, with whatever event `/api/event` accepted — which can be a
    gesture on a widget in a thread message. That is answered on the
    thread holding it, so addressing the failure answer at the gesture refuses the
    one write whose whole job is to leave the user something.

    The Worker repeats that request, so the second call has to answer with the first
    failure answer. Once the first has settled the gesture, nothing outside the log can say
    where its reply went: an address worked out ahead of the write reads the settled
    page, gets the gesture back, and refuses its own earlier failure answer as another
    event's. The durable attempt is the answer, and the writer reads it first.
    """
    revisioning.activate_source(page_dir)
    asked = append_event(
        page_dir,
        {
            "kind": "comment",
            "author": "agent",
            "revision": 1,
            "text": 'Which region?\n\n<lf-options id="region">'
            '<lf-option id="east" label="East"><strong>East</strong></lf-option>'
            "</lf-options>",
        },
    )
    chose = append_command(
        page_dir,
        {
            "kind": "action",
            "author": "user",
            "revision": 1,
            "widget": "region",
            "verb": "choose",
            "detail": {"value": ["east"]},
            "answered": True,
        },
    )

    reply = website_server.WebsiteCodexHarness("codex").failure_answer(
        page_dir, chose["id"], "startup_failed"
    )

    assert reply is not None
    assert (reply["parent"], reply["responds"]) == (asked["id"], chose["id"])
    assert reply["failure"] == "startup_failed"

    repeated = website_server.WebsiteCodexHarness("codex").failure_answer(
        page_dir, chose["id"], "startup_failed"
    )
    # The same event, which is what the door hands back (`accepted["id"]`); the log
    # read carries a `seq` the freshly appended record does not.
    assert repeated is not None and repeated["id"] == reply["id"]
    assert repeated["parent"] == asked["id"]
    assert (
        website_server.WebsiteCodexHarness("codex").attach(page_dir, chose["id"])
        is None
    )
    assert [
        event["id"] for event in read_events(page_dir) if event["kind"] == "reply"
    ] == [reply["id"]]


def test_an_unanswered_widget_gesture_gets_its_failure_answer_on_its_thread(
    page_dir, monkeypatch
):
    """A failure answer is addressed where the gesture is answered, not at the gesture.

    A widget in a thread message is answered on the thread holding it,
    so the address a reply is written to and the move it settles are two different
    events. Writing the failure answer at the gesture refuses instead of settling it. The
    turn below starts, takes the gesture, and then loses its stream, which is the
    ending that owes this failure answer.
    """
    revisioning.activate_source(page_dir)
    asked = append_event(
        page_dir,
        {
            "kind": "comment",
            "author": "agent",
            "revision": 1,
            "text": 'Which region?\n\n<lf-group id="region-ask" label="Which region?">\n<h3 id="region-ask-h">Which region?</h3>'
            '<lf-options id="region">'
            '<lf-option id="east" label="East"><strong>East</strong></lf-option>'
            '<lf-option id="west" label="West"><strong>West</strong></lf-option>'
            "</lf-options></lf-group>",
        },
    )
    chose = append_command(
        page_dir,
        {
            "kind": "action",
            "author": "user",
            "revision": 1,
            "widget": "region",
            "verb": "choose",
            "detail": {"value": ["east"]},
            "answered": True,
        },
    )
    harness = website_server.WebsiteCodexHarness("codex")
    monkeypatch.setattr(
        harness, "_send", lambda *a, **k: {"turn": {"id": "app-server-turn"}}
    )

    class LostSocket:
        def recv(self, timeout):
            raise OSError("connection lost")

        def close(self):
            pass

    follow = harness._start_turn(
        LostSocket(),
        page_dir,
        "hosted-thread",
        type("Process", (), {"pid": os.getpid()})(),
    )
    monkeypatch.setattr(harness, "_interrupt", lambda *args, **kwargs: None)
    follow.follow()
    harness.close()

    [answer] = [event for event in read_events(page_dir) if event["kind"] == "reply"]
    assert (answer["parent"], answer["responds"]) == (asked["id"], chose["id"])
    assert answer["failure"] == "turn_failed"


def test_a_native_final_message_never_becomes_a_leaf_reply(page_dir):
    comment = append_event(
        page_dir,
        {"kind": "comment", "author": "user", "text": "edit the page"},
    )
    prepared = website_server.prepare_codex_delivery(
        page_dir,
        website_server.website_harness("hosted-thread", os.getpid()),
    )
    accept_in_turn(prepared, "hosted-thread")
    website_server.WebsiteCodexHarness("codex")._finish_turn(
        page_dir,
        "hosted-thread",
        {"id": "app-server-turn", "status": "completed", "error": None},
        expected=session_record("hosted-thread"),
    )

    events = read_events(page_dir)
    assert not any(event["kind"] == "reply" for event in events)
    claim = website_server.page_claim(page_dir)
    assert claim is not None
    assert claim["turn"] == "app-server-turn"
    assert claim["turn_closed"] is not None
    assert [answer["input"] for answer in activity_reading(page_dir)["answers"]] == [
        comment["id"]
    ]


@pytest.mark.parametrize("owed_move", [_page_pick, _message])
def test_a_harness_failure_answer_skips_input_an_agent_turn_already_claimed(
    page_dir, owed_move
):
    from leaf.agents.delivery import record_pickup

    move = owed_move(page_dir)
    harness = website_server.website_harness("hosted-thread", os.getpid())
    website_server.prepare_codex_delivery(page_dir, harness)
    with PageTransaction(page_dir) as page:
        record_pickup(page, [move], session="hosted-thread")
    before = read_events(page_dir)

    reply = website_server.write_failure_answer(page_dir, move["id"], "startup_failed")

    assert reply is None
    assert read_events(page_dir) == before


@pytest.mark.parametrize("owed_move", [_page_pick, _message])
def test_a_harness_failure_answer_leaves_input_a_turn_claims_as_it_is_written(
    page_dir, monkeypatch, owed_move
):
    """A turn that picks the move up while the Worker's failure answer is on its way to the
    log keeps it: the failure answer checks for a pickup under the lock its own write takes."""
    from leaf.agents import thread as thread_model
    from leaf.agents.delivery import record_pickup

    move = owed_move(page_dir)
    harness = website_server.website_harness("hosted-thread", os.getpid())
    website_server.prepare_codex_delivery(page_dir, harness)

    def picked_up_first(target):
        with PageTransaction(page_dir) as page:
            record_pickup(page, [move], session="hosted-thread")
        return PageTransaction(target)

    monkeypatch.setattr(thread_model, "PageTransaction", picked_up_first)

    reply = website_server.write_failure_answer(page_dir, move["id"], "rate_limited")

    assert reply is None
    assert not any(
        event.get("failure") == "rate_limited" for event in read_events(page_dir)
    )


def test_a_harness_failure_answer_survives_an_invalid_candidate_source(page_dir):
    comment = append_event(
        page_dir,
        {"kind": "comment", "author": "user", "text": "edit the page"},
    )
    (page_dir / "index.html").write_text("<main>unfinished")

    reply = website_server.WebsiteCodexHarness("codex").failure_answer(
        page_dir, comment["id"], "startup_failed"
    )

    assert reply is not None
    assert reply["responds"] == comment["id"]


def test_a_failure_answer_waits_for_external_turn_acceptance_to_be_recorded(
    page_dir, monkeypatch
):
    comment = append_event(
        page_dir,
        {"kind": "comment", "author": "user", "text": "edit the page"},
    )
    harness = website_server.WebsiteCodexHarness("codex")
    process = type("Process", (), {"pid": os.getpid()})()
    turn_started = threading.Event()
    record_acceptance = threading.Event()
    answer_waiting = threading.Event()

    class ObservedLock:
        def __init__(self):
            self.lock = threading.Lock()

        def __enter__(self):
            if self.lock.locked():
                answer_waiting.set()
            self.lock.acquire()

        def __exit__(self, *args):
            self.lock.release()

    monkeypatch.setattr(harness, "lock", ObservedLock())
    monkeypatch.setattr(harness, "_ensure_server", lambda: process)

    def start_thread(page, process, event_id):
        prepared = website_server.prepare_codex_delivery(
            page, website_server.website_harness("hosted-thread", process.pid)
        )
        turn_started.set()
        record_acceptance.wait(timeout=STATED_TIMEOUT)
        accept_in_turn(prepared, "hosted-thread")
        return "hosted-thread"

    monkeypatch.setattr(harness, "_start_thread", start_thread)

    with ThreadPoolExecutor(max_workers=2) as pool:
        attached = pool.submit(harness.attach, page_dir, comment["id"])
        assert turn_started.wait(timeout=STATED_TIMEOUT), (
            "the attach never started its turn"
        )
        settled = pool.submit(
            harness.failure_answer,
            page_dir,
            comment["id"],
            "startup_failed",
        )

        assert answer_waiting.wait(timeout=STATED_TIMEOUT), (
            "the failure answer never waited on the harness lock"
        )
        record_acceptance.set()
        assert attached.result(timeout=STATED_TIMEOUT) == "hosted-thread"
        assert settled.result(timeout=STATED_TIMEOUT) is None
    assert not any(
        event["kind"] == "reply" and event.get("parent") == comment["id"]
        for event in read_events(page_dir)
    )


def test_an_agent_reply_is_dropped_when_a_newer_user_turn_overtakes_it(
    page_dir, tmp_path
):
    site = tmp_path / "site"
    published = site / "examples" / "decision"
    published.parent.mkdir(parents=True)
    shutil.copytree(page_dir, published)
    write_manifest(site, {"/examples/decision": ("examples/decision", "example")})
    httpd = LeafHTTPServer(("127.0.0.1", 0), website_server.site_endpoint(site))
    root = f"http://127.0.0.1:{httpd.server_address[1]}/examples/decision"
    with running_http_server(httpd):
        state = json.loads(get(f"{root}/api/state")[0])
        post(
            f"{root}/api/event",
            {
                "kind": "comment",
                "revision": state["active"]["revision"],
                "text": "First question",
                "attempt": "first-question-01",
            },
        )
        first = read_events(published)[-1]
        post(
            f"{root}/api/event",
            {
                "kind": "reply",
                "parent": first["id"],
                "revision": state["active"]["revision"],
                "text": "A more specific follow-up",
                "attempt": "second-question-1",
            },
        )

        answer, _ = post(
            f"{root}/_leaf/agent/fail",
            {"event": first["id"], "failure": "rate_limited"},
        )

        assert answer == {"status": "settled"}
        stale = website_server.FAILURE_ANSWERS["rate_limited"]
        assert all(event.get("text") != stale for event in read_events(published))
