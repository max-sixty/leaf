"""Pi as a harness: the one its environment implies, and Leaf's extension
(`hooks/pi.ts`) carrying a page's input into its runs.

`pi_driver.mjs` stands in for Pi around the extension, which calls the real
launcher, so these hold the extension and the hooks it calls together."""

import json
import os
import queue
import subprocess
import threading
from pathlib import Path

import pytest
from interact_support import (
    STATED_TIMEOUT,
    append_carried_log_record,
    inlined,
    serving,
    stamp,
    wait_for,
)

from leaf.agents import thread_titles as thread_titles_model
from leaf.base import harness as harness_model
from leaf.base import service as service_model
from leaf.base.harnesses import claude_code as claude_code_model
from leaf.base.harnesses import pi as pi_model
from leaf.base.json_block import json_block
from leaf.base.refusals import Refused
from leaf.commands import session as session_model
from leaf.log import event_log as events_model
from leaf.log.interaction_log import read_interactions
from leaf.records import transaction as transaction_model
from leaf.serving import event_endpoint as endpoint_model

DRIVER = Path(__file__).parents[1].joinpath("pi_driver.mjs")


def test_the_watch_owner_serializes_host_endings(spawn):
    """The extension's watch owner (`hooks/watch.ts`), exercised with held
    termination."""
    run = spawn(
        ["node", "--test", str(DRIVER.with_name("watch_owner.test.mjs"))],
        stdout=subprocess.PIPE,
        stderr=subprocess.STDOUT,
        text=True,
    )
    output, _ = run.communicate(timeout=STATED_TIMEOUT)
    assert run.returncode == 0, output


class Pi:
    """One driven Pi process and the session its extension serves."""

    def __init__(
        self,
        spawn,
        session: str,
        mode: str,
        config: dict | None = None,
    ):
        self.session = session
        self.ended = False
        argv = ["node", str(DRIVER), session, mode]
        if config is not None:
            argv.append(json.dumps(config))
        self.process = spawn(
            argv,
            stdin=subprocess.PIPE,
            stdout=subprocess.PIPE,
            text=True,
        )
        # Handler results, sent messages and completions interleave on stdout.
        self.answers = queue.Queue()
        self.sent = queue.Queue()
        self.completions = queue.Queue()
        self.closed_watches = 0
        threading.Thread(target=self.route, daemon=True).start()
        self.pid = self.read()["pid"]

    def route(self) -> None:
        for line in self.process.stdout:
            record = json.loads(line)
            if record.get("type") == "leaf_watch_closed":
                self.closed_watches += record["code"] == 0
                continue
            if "sent" in record:
                self.sent.put(record)
            elif "completed" in record:
                self.completions.put(record["completed"])
            else:
                self.answers.put(record)

    def read(self) -> dict:
        """The driver's next answer to a line sent to it."""
        return self.answers.get(timeout=STATED_TIMEOUT)

    def message(self) -> dict:
        """The next message the extension sends."""
        return self.sent.get(timeout=3 * STATED_TIMEOUT)

    def send(self, line: dict) -> dict:
        self.process.stdin.write(json.dumps(line) + "\n")
        self.process.stdin.flush()
        return self.read()

    def emit(
        self,
        event: str,
        *,
        idle: bool = False,
        reason: str = "",
        aborted: bool = False,
        message: dict | None = None,
        tool_name: str | None = None,
        input: dict | None = None,
    ) -> object:
        """Run one Pi event through the extension, and return what its handlers
        returned."""
        answer = self.send(
            {
                "emit": event,
                "idle": idle,
                "reason": reason,
                "aborted": aborted,
                "message": message,
                "toolName": tool_name,
                "input": input,
            }
        )
        assert answer["event"] == event, answer
        return answer["result"]

    def delivered(self, until: str) -> list[str]:
        """The ids of the events in the first message the extension sends that
        carries event `until`: the delivery the prompt hook returned."""
        while True:
            self.message()
            self.emit("agent_start")
            continued = self.emit("turn_end")
            assert isinstance(continued, dict)
            [entry] = continued["entries"]
            delivery = inlined(entry["content"])
            [batch] = delivery["batches"]
            ids = [event["id"] for event in batch["events"]]
            if until in ids:
                return ids

    def reload(self) -> None:
        """Shut the extension down and load a fresh instance, as `/reload` does."""
        self.emit("session_shutdown", idle=True, reason="reload")
        assert self.send({"load": True}) == {"loaded": True}
        self.emit("session_start", idle=True, reason="reload")

    def quit(self) -> None:
        """End the session as Pi does on quit, which stops the watch."""
        if not self.ended:
            self.emit("session_shutdown", idle=True, reason="quit")
            self.ended = True


@pytest.fixture(name="start_pi")
def start_pi_fixture(page_dir, monkeypatch, spawn, sessionless):
    """Start a Pi session, in the TUI or as `pi --print`, holding a page claimed
    and served from a shell-tool command run as Pi runs one: Pi's session id, and
    its process as the extension states it. The session then starts, as a
    resumed one does with its pages."""
    started = []

    def start(mode: str) -> Pi:
        driven = Pi(spawn, "pi-s1", mode)
        started.append(driven)
        monkeypatch.setenv("PI_SESSION_ID", driven.session)
        monkeypatch.setenv("LEAF_PI_PID", str(driven.pid))
        transaction_model.claim_page(page_dir)
        serving(page_dir, 1)
        session_model.cmd_waiting(page_dir)
        driven.emit("session_start", idle=True, reason="startup")
        return driven

    yield start
    for driven in started:
        driven.quit()


@pytest.fixture(name="pi")
def pi_fixture(start_pi):
    """A Pi session in the TUI, holding a waiting page."""
    return start_pi("tui")


def test_the_pi_extension_keeps_a_run_going_for_input_that_arrives_in_it(
    page_dir, start_pi
):
    """Input that arrives during a run with nothing watching, as under
    `pi --print`, is handed over as the run is about to settle, and keeps it
    going."""
    pi = start_pi("print")
    pi.emit("before_agent_start")
    pi.emit("agent_start")
    comment = append_carried_log_record(
        page_dir, {"kind": "comment", "author": "user", "text": "one more"}
    )
    continued = pi.emit("agent_before_settle")
    assert continued["continue"] is True
    [entry] = continued["entries"]
    [batch] = inlined(entry["content"])["batches"]
    assert [event["id"] for event in batch["events"]] == [comment["id"]]


def test_pi_and_claude_code_nested_either_way_rank_by_process(monkeypatch):
    """Pi run from a Claude Code shell states both sessions, and so does Claude
    Code run from Pi's; the extension's LEAF_PI_PID is what ranks Pi's process
    against CLAUDE_PID."""
    monkeypatch.setenv("CLAUDE_CODE_SESSION_ID", "outer-claude")
    monkeypatch.setenv("PI_SESSION_ID", "inner-pi")
    monkeypatch.setenv("LEAF_PI_PID", str(os.getpid()))
    monkeypatch.setenv("CLAUDE_PID", str(os.getppid()))
    harness = harness_model.session_harness()
    assert harness is not None
    assert (type(harness), harness.session) == (pi_model.PiHarness, "inner-pi")

    monkeypatch.setenv("LEAF_PI_PID", str(os.getppid()))
    monkeypatch.setenv("CLAUDE_PID", str(os.getpid()))
    harness = harness_model.session_harness()
    assert harness is not None
    assert (type(harness), harness.session) == (
        claude_code_model.ClaudeCodeHarness,
        "outer-claude",
    )


def test_a_pi_session_without_the_leaf_extension_is_refused(
    page_dir, monkeypatch, sessionless
):
    """Pi states its session to every shell-tool command but no process; only
    Leaf's extension states that, so without it there is no lifetime to claim
    a page for."""
    monkeypatch.setenv("PI_SESSION_ID", "pi-bare")
    with pytest.raises(Refused, match="extension"):
        transaction_model.claim_page(page_dir)
    assert service_model.page_claim(page_dir) is None


def test_a_comment_on_a_pi_page_is_titled_by_a_completion_in_the_extension(
    page_dir, monkeypatch, spawn, sessionless
):
    """Once a Pi session claims a page through a `leaf` shell command, Leaf's
    extension starts the pages follower, runs each completion on the session's
    active model via `ctx.modelRegistry.streamSimple` and hands the reply back
    through `--fork`. A 429 refusal reports its HTTP status so `thread_titles`
    retries and names the thread."""
    monkeypatch.setattr(thread_titles_model, "RETRY_INTERVAL", 0.1)
    driven = Pi(
        spawn,
        "pi-title",
        "tui",
        {"completeReply": '{"title": " Export speed "}', "completeRefusals": 1},
    )
    try:
        # Session starts with no pages; claiming one during a bash tool call
        # starts the follower via `tool_result`.
        driven.emit("session_start", idle=True, reason="startup")
        monkeypatch.setenv("PI_SESSION_ID", driven.session)
        monkeypatch.setenv("LEAF_PI_PID", str(driven.pid))
        transaction_model.claim_page(page_dir)
        serving(page_dir, 1)
        assert stamp(page_dir, "first").exit_code == 0
        driven.emit(
            "tool_result",
            tool_name="bash",
            input={"command": f"leaf server start {page_dir}"},
        )

        status, body = endpoint_model.accept_event(
            page_dir,
            {
                "kind": "comment",
                "revision": 1,
                "text": "Why does the export take a minute?",
            },
        )
        assert status == 200, body

        refused = driven.completions.get(timeout=STATED_TIMEOUT)
        assert refused["model"] == "openai-codex/gpt-6.1-sol"
        assert refused["disableContinuation"] is True
        assert refused["systemPrompt"].startswith(
            thread_titles_model.INSTRUCTIONS + "\n\n"
        )
        assert json_block(thread_titles_model.OUTPUT_SCHEMA) in refused["systemPrompt"]
        assert "Why does the export take a minute?" in refused["messages"][0]["content"]
        retried = driven.completions.get(timeout=STATED_TIMEOUT)
        assert retried["systemPrompt"] == refused["systemPrompt"]

        [title] = wait_for(
            lambda: [
                event
                for event in events_model.read_events(page_dir)
                if event["kind"] == "thread_title"
            ],
            bool,
            failure=lambda: f"no title: {read_interactions(page_dir)}",
        )
        assert (title["thread"], title["title"], title["agent"], title["session"]) == (
            body["event"]["id"],
            "Export speed",
            "Pi",
            "pi-title",
        )
        [logged] = wait_for(
            lambda: read_interactions(page_dir, types=("thread_title_generated",)),
            bool,
            failure="the title was never recorded",
        )
        assert (
            logged["model"],
            logged["costUsd"],
            logged["inputTokens"],
            logged["outputTokens"],
            logged["refusals"],
        ) == ("openai-codex/gpt-6.1-sol", 0.00048, 210, 7, 1)
        assert logged["apiDurationMs"] >= 0
    finally:
        driven.quit()
