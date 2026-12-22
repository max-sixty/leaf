"""Thread titles: the title a page server asks a model for as a thread's opening
comment arrives, under Claude Code, Codex and Pi alike, and the App Server it
holds open for one."""

import contextlib
import json
import os
import shutil
import threading
from pathlib import Path

from interact_support import (
    ROOT,
    STATED_TIMEOUT,
    Prose,
    append_carried_log_record,
    append_command,
    record_claim,
    stamp,
    wait_for,
    yaml_document,
)

from leaf.agents import app_server as app_server_model
from leaf.agents import codex as codex_model
from leaf.agents import completions, thread_titles
from leaf.agents.inference import base as inference_base
from leaf.agents.inference import claude_code as claude_code_inference
from leaf.agents.inference import codex as codex_inference
from leaf.agents.thread_titles import FALLBACK_TITLE_CHARS
from leaf.base import sessions as sessions_model
from leaf.base import state as cleanup_model
from leaf.base.harnesses import base as harness_base_model
from leaf.base.json_block import json_block
from leaf.log import event_log as events_model
from leaf.log import observation_log as observation_model
from leaf.serving import event_endpoint as endpoint_model
from leaf_dev.claude_code_module import claude_code_module, pi_extension

# What Codex's turn reports when the account cannot use the model it asks for.
UNAVAILABLE_MODEL = {
    "message": (
        "The 'gpt-6-luna' model is not supported when using Codex with a ChatGPT "
        "account."
    ),
    "codexErrorInfo": "other",
}
# What it reports when the model refuses the turn for rate limits (codex-cli 0.160).
RATE_LIMITED = {
    "message": "exceeded retry limit, last status: 429 Too Many Requests",
    "codexErrorInfo": {"responseTooManyFailedAttempts": {"httpStatusCode": 429}},
    "additionalDetails": None,
}


def title_records(page_dir: Path) -> list[dict]:
    """What the page server recorded of each title it asked for, in the page's
    diagnostics."""
    return [
        row
        for row in observation_model.read_observations(page_dir)
        if row["source"] == "server" and row["type"].startswith("thread_title")
    ]


def titling_app_server(
    app_server, answer: str | None, refusals: int = 0
) -> tuple[str, list[dict]]:
    """An App Server that answers each titling thread with `answer`, or fails its
    turn as an account without the title model does where `answer` is None. Its
    first `refusals` turns are refused for rate limits instead."""
    received = []
    refused = []

    def handle(socket):
        for raw in socket:
            message = json.loads(raw)
            received.append(message)
            method = message.get("method")
            if method == "initialize":
                socket.send(json.dumps({"id": message["id"], "result": {}}))
            elif method == "config/read":
                servers = {"docs": {"command": "docs-server", "enabled": True}}
                config = {"config": {"mcp_servers": servers}}
                socket.send(json.dumps({"id": message["id"], "result": config}))
            elif method == "thread/start":
                thread = {"thread": {"id": "title-thread"}}
                socket.send(json.dumps({"id": message["id"], "result": thread}))
            elif method == "turn/start":
                socket.send(
                    json.dumps({"id": message["id"], "result": {"turn": {"id": "t"}}})
                )
                completed = {"id": "t", "items": [], "status": "completed"}
                if len(refused) < refusals or answer is None:
                    error = UNAVAILABLE_MODEL
                    if len(refused) < refusals:
                        refused.append(message)
                        error = RATE_LIMITED
                    completed = {
                        "id": "t",
                        "items": [],
                        "status": "failed",
                        "error": error,
                    }
                else:
                    item = {"id": "title", "type": "agentMessage", "text": answer}
                    socket.send(
                        json.dumps(
                            {
                                "method": "item/completed",
                                "params": {
                                    "threadId": "title-thread",
                                    "turnId": "t",
                                    "item": item,
                                    "completedAtMs": 0,
                                },
                            }
                        )
                    )
                socket.send(
                    json.dumps(
                        {
                            "method": "turn/completed",
                            "params": {"threadId": "title-thread", "turn": completed},
                        }
                    )
                )

    return app_server(handle), received


def test_an_app_server_turn_names_the_untitled_thread_it_answers(page_dir, app_server):
    """The App Server client gives an unnamed thread its first title from the
    opening message and passage."""
    comment = append_carried_log_record(
        page_dir,
        {
            "kind": "comment",
            "author": "user",
            "text": "Why does the export take a minute?",
            "anchor": {"element": None, "quote": "Export runs nightly"},
        },
    )
    codex_model.prepare_codex_delivery(
        page_dir,
        harness_base_model.EmbeddedHarness("hosted-thread", "Leaf guide", os.getpid()),
    )
    endpoint, received = titling_app_server(app_server, '{"title": "Export speed"}')
    records = []
    thread_titles.name_thread(
        thread_titles.title_generator(codex_inference.app_server_generate(endpoint)),
        page_dir,
        comment["id"],
        "hosted-thread",
        lambda event, **fields: records.append((event, fields)),
    )
    wait_for(lambda: records, bool, failure="the title was never generated")

    [(event, fields)] = records
    assert (event, fields["written"]) == ("thread_title_generated", True)
    [title] = [
        e for e in events_model.read_events(page_dir) if e["kind"] == "thread_title"
    ]
    assert (title["thread"], title["title"]) == (comment["id"], "Export speed")
    assert (title["agent"], title["session"]) == ("Leaf guide", "hosted-thread")
    [start] = [m for m in received if m.get("method") == "thread/start"]
    assert start["params"]["ephemeral"] is True
    # The website's tasks run on a model of their own; its titles do not.
    assert start["params"]["model"] == codex_inference.CODEX_MODEL
    # The user's MCP servers would start with the thread and list their tools to it.
    assert start["params"]["config"]["mcp_servers"] == {"docs": {"enabled": False}}
    # Both read the page's directory, so a project's own servers are among them.
    [read] = [m for m in received if m.get("method") == "config/read"]
    assert read["params"]["cwd"] == start["params"]["cwd"]
    assert Path(start["params"]["cwd"]).resolve() == page_dir.resolve()
    [turn] = [m for m in received if m.get("method") == "turn/start"]
    [text] = turn["params"]["input"]
    assert "Why does the export take a minute?" in text["text"]
    assert "Export runs nightly" in text["text"]


def test_a_title_is_drawn_from_the_opening_message_not_the_latest(page_dir, app_server):
    """The turn answers the thread's latest message, which may be an afterthought;
    the title comes from the message that opened it."""
    comment = append_carried_log_record(
        page_dir,
        {"kind": "comment", "author": "user", "text": "Why is the export slow?"},
    )
    append_carried_log_record(
        page_dir,
        {
            "kind": "reply",
            "author": "user",
            "parent": comment["id"],
            "text": "also, thanks",
        },
    )
    codex_model.prepare_codex_delivery(
        page_dir,
        harness_base_model.EmbeddedHarness("hosted-thread", "Leaf guide", os.getpid()),
    )
    endpoint, received = titling_app_server(app_server, '{"title": "Export speed"}')
    records = []
    thread_titles.name_thread(
        thread_titles.title_generator(codex_inference.app_server_generate(endpoint)),
        page_dir,
        comment["id"],
        "hosted-thread",
        lambda event, **fields: records.append((event, fields)),
    )
    wait_for(lambda: records, bool, failure="the title was never generated")

    [turn] = [m for m in received if m.get("method") == "turn/start"]
    [text] = turn["params"]["input"]
    assert "Why is the export slow?" in text["text"]
    assert "thanks" not in text["text"]


def test_a_title_the_model_refuses_falls_back_deterministically(page_dir, app_server):
    """An account without the title model fails the title's turn: Leaf records why
    inference failed and falls back cleanly to a deterministic title from the opening
    comment so the thread is never left untitled."""
    comment = append_carried_log_record(
        page_dir,
        {"kind": "comment", "author": "user", "text": "Why is the export slow?"},
    )
    codex_model.prepare_codex_delivery(
        page_dir,
        harness_base_model.EmbeddedHarness("hosted-thread", "Leaf guide", os.getpid()),
    )
    endpoint, _ = titling_app_server(app_server, None)
    records = []
    thread_titles.name_thread(
        thread_titles.title_generator(codex_inference.app_server_generate(endpoint)),
        page_dir,
        comment["id"],
        "hosted-thread",
        lambda event, **fields: records.append((event, fields)),
    )
    wait_for(lambda: records, bool, failure="the title request never reported")

    [(event, fields)] = records
    assert (event, fields["error"]) == ("thread_title_failed", "RuntimeError")
    assert UNAVAILABLE_MODEL["message"] in fields["detail"]
    [title] = [
        e for e in events_model.read_events(page_dir) if e["kind"] == "thread_title"
    ]
    assert (title["thread"], title["title"]) == (
        comment["id"],
        "Why is the export slow?",
    )


def test_a_title_refused_for_rate_limits_is_asked_again_until_its_cap(
    page_dir, app_server, monkeypatch
):
    """A burst of comments meets the title model's rate limit, so a refused title is
    asked again until it is answered. One refused past the cap fails, so a title
    never retries forever."""
    monkeypatch.setattr(thread_titles, "RETRY_INTERVAL", 0.01)

    def name(comment, endpoint):
        records = []
        thread_titles.name_thread(
            thread_titles.title_generator(
                codex_inference.app_server_generate(endpoint)
            ),
            page_dir,
            comment["id"],
            "hosted-thread",
            lambda event, **fields: records.append((event, fields)),
        )
        [(event, fields)] = wait_for(
            lambda: records, bool, failure="the title request never reported"
        )
        return event, fields

    answered = append_carried_log_record(
        page_dir, {"kind": "comment", "author": "user", "text": "Why is it slow?"}
    )
    codex_model.prepare_codex_delivery(
        page_dir,
        harness_base_model.EmbeddedHarness("hosted-thread", "Leaf guide", os.getpid()),
    )
    endpoint, received = titling_app_server(
        app_server, '{"title": "Export speed"}', refusals=2
    )
    event, fields = name(answered, endpoint)
    assert (event, fields["written"], fields["refusals"]) == (
        "thread_title_generated",
        True,
        2,
    )
    # Each ask is a thread of its own, holding only the request.
    assert len([m for m in received if m.get("method") == "thread/start"]) == 3

    monkeypatch.setattr(thread_titles, "RETRY_FOR", 0.05)
    capped = append_carried_log_record(
        page_dir, {"kind": "comment", "author": "user", "text": "And the import?"}
    )
    endpoint, _ = titling_app_server(app_server, '{"title": "Import"}', refusals=1000)
    event, fields = name(capped, endpoint)
    assert (event, fields["error"]) == ("thread_title_failed", "RateLimited")
    titled = {
        e["thread"]: e["title"]
        for e in events_model.read_events(page_dir)
        if e["kind"] == "thread_title"
    }
    assert titled == {answered["id"]: "Export speed", capped["id"]: "And the import?"}


def test_a_generated_title_yields_to_one_the_agent_wrote_first(page_dir):
    """A title that comes back after the agent named the thread is dropped, and a
    thread the agent named is not asked about."""
    comment = append_carried_log_record(
        page_dir, {"kind": "comment", "author": "user", "text": "Tighten the intro"}
    )
    codex_model.prepare_codex_delivery(
        page_dir,
        harness_base_model.EmbeddedHarness("hosted-thread", "Leaf guide", os.getpid()),
    )

    def generate(request: str, target: Path) -> dict:
        append_command(
            page_dir,
            {
                "kind": "thread_title",
                "author": "agent",
                "agent": "Leaf guide",
                "session": "hosted-thread",
                "thread": comment["id"],
                "title": "Intro",
            },
        )
        return {"title": "Shorter intro"}

    records = []
    for _ in range(2):
        thread_titles.name_thread(
            generate,
            page_dir,
            comment["id"],
            "hosted-thread",
            lambda event, **fields: records.append((event, fields)),
        )
        for worker in threading.enumerate():
            if worker.name == "leaf-thread-title":
                worker.join(timeout=STATED_TIMEOUT)

    [(event, fields)] = records
    assert (event, fields["written"]) == ("thread_title_generated", False)
    titles = [
        e["title"]
        for e in events_model.read_events(page_dir)
        if e["kind"] == "thread_title"
    ]
    assert titles == ["Intro"]


def test_a_generated_title_is_collapsed_onto_one_line(page_dir):
    """A multiline generated title is collapsed onto one line and stored whole rather
    than refused or truncated."""
    comment = append_carried_log_record(
        page_dir, {"kind": "comment", "author": "user", "text": "Tighten the intro"}
    )
    codex_model.prepare_codex_delivery(
        page_dir,
        harness_base_model.EmbeddedHarness("hosted-thread", "Leaf guide", os.getpid()),
    )
    words = "Tightening\nthe " + "long introduction " * 8
    records = []
    thread_titles.name_thread(
        lambda request, target: {"title": words},
        page_dir,
        comment["id"],
        "hosted-thread",
        lambda event, **fields: records.append((event, fields)),
    )
    wait_for(lambda: records, bool, failure="the title request never reported")

    [(event, fields)] = records
    assert (event, fields.get("written")) == ("thread_title_generated", True)
    [title] = [
        e["title"]
        for e in events_model.read_events(page_dir)
        if e["kind"] == "thread_title"
    ]
    assert title == " ".join(words.split())


def test_a_comment_on_a_claude_code_page_is_named_as_it_arrives(claimed):
    """Claude Code's agent names a thread only when it replies, which can be minutes
    on; its page server asks Haiku for a title as the comment opening the thread
    arrives, through the claimant session's own model client, which Leaf's hooks
    module calls, and writes it in the claimant's voice."""
    assert stamp(claimed, "first").exit_code == 0

    with claude_code_module("s1", '{"title": " Export speed "}') as asked:
        status, body = endpoint_model.accept_event(
            claimed,
            {
                "kind": "comment",
                "revision": 1,
                "text": "Why does the export take a minute?",
            },
        )
        assert status == 200, body
        titles = wait_for(
            lambda: [
                e
                for e in events_model.read_events(claimed)
                if e["kind"] == "thread_title"
            ],
            bool,
            failure="the thread was never named",
        )
    [comment] = [e for e in events_model.read_events(claimed) if e["kind"] == "comment"]
    [title] = titles
    assert (title["thread"], title["title"]) == (comment["id"], "Export speed")
    assert (title["agent"], title["session"]) == ("Claude", "s1")

    [request] = asked
    assert request["request"]["model"] == "haiku"
    assert "Why does the export take a minute?" in request["request"]["prompt"]
    # The page server stops waiting a little after the model's own time limit.
    assert request["request"]["timeoutMs"] < inference_base.TIMEOUT * 1000
    assert completions.pending("s1") == []

    # The page server's output goes nowhere, so the page's diagnostics say what the
    # request did.
    [logged] = wait_for(
        lambda: title_records(claimed), bool, failure="the request was never logged"
    )
    assert logged["type"] == "thread_title_generated"
    assert (logged["model"], logged["apiDurationMs"]) == ("haiku", 900)
    assert (logged["inputTokens"], logged["outputTokens"]) == (300, 12)


def test_a_claude_code_completion_that_gets_no_answer_says_why(page_dir, monkeypatch):
    """A provider's 429 to the session's model reads as a rate limit, which a title
    asks again; a session whose module answers nothing, as one whose Claude Code
    process isn't running, fails the request at its deadline, and a reply after
    that finds nothing to answer, so no request is left either way."""
    import pytest

    generate = claude_code_inference.claude_code_generator("s1")
    limited = {"failed": "api-error", "status": 429, "error": "rate_limit"}
    with claude_code_module("s1", limited), pytest.raises(inference_base.RateLimited):
        generate("Pick", page_dir, schema=thread_titles.OUTPUT_SCHEMA, instructions="")

    requests = cleanup_model.session_file("s1", "completion.*")
    monkeypatch.setattr(inference_base, "TIMEOUT", 0.2)
    monkeypatch.setattr(completions, "GRACE_S", 0.1)
    with pytest.raises(TimeoutError):
        generate("Pick", page_dir, schema=thread_titles.OUTPUT_SCHEMA, instructions="")
    assert list(requests.parent.glob(requests.name)) == []
    completions.replied(
        "s1", {"basis": {"kind": "completion", "completion": "a" * 32}, "text": "{}"}
    )
    assert list(requests.parent.glob(requests.name)) == []


def test_a_comment_on_a_codex_page_is_named_as_it_arrives(
    page_dir, app_server, monkeypatch
):
    """A Codex task's turns may run through `codex queue`, which reaches no model, or
    through an App Server that starts the next turn only once the running one ends;
    either way its page server names the thread as the comment arrives, through an
    App Server of its own that runs none of the user's hooks or MCP servers and
    carries none of the session's identity. Each request starts and closes its own
    server, leaving none idle between comments."""
    record_claim(page_dir, id="codex-thread", harness="codex", agent="Codex")
    assert stamp(page_dir, "first").exit_code == 0
    endpoint, received = titling_app_server(app_server, '{"title": "Export speed"}')
    servers = []
    stopped = []

    @contextlib.contextmanager
    def title_server(executable, *, env, arguments):
        servers.append((executable, env, arguments))
        try:
            yield endpoint, None
        finally:
            stopped.append(executable)

    monkeypatch.setattr(app_server_model, "private_app_server", title_server)
    monkeypatch.setenv("CODEX_THREAD_ID", "codex-thread")
    status, body = endpoint_model.accept_event(
        page_dir,
        {
            "kind": "comment",
            "revision": 1,
            "text": "Why does the export take a minute?",
        },
    )
    assert status == 200, body
    [title] = wait_for(
        lambda: [
            e for e in events_model.read_events(page_dir) if e["kind"] == "thread_title"
        ],
        bool,
        failure="the thread was never named",
    )
    assert (title["title"], title["agent"], title["session"]) == (
        "Export speed",
        "Codex",
        "codex-thread",
    )
    (executable, env, arguments), *_ = servers
    assert executable == shutil.which("codex")
    assert "CODEX_THREAD_ID" not in env
    # A server with plugins on syncs every marketplace the user configured, and one with a
    # code-mode host runs what the model passes to `exec`.
    assert arguments == ("--disable", "plugins", "--disable", "code_mode_host")
    start, *_ = [m for m in received if m.get("method") == "thread/start"]
    assert start["params"]["config"]["features"]["hooks"] is False
    assert start["params"]["config"]["mcp_servers"] == {"docs": {"enabled": False}}
    assert start["params"]["model"] == codex_inference.CODEX_MODEL

    # A reaction opens a thread with no words; the reply that gives it some names it.
    reaction = append_carried_log_record(
        page_dir, {"kind": "comment", "author": "user", "emoji": "👍"}
    )
    status, body = endpoint_model.accept_event(
        page_dir,
        {
            "kind": "reply",
            "revision": 1,
            "parent": reaction["id"],
            "text": "Can the import run in parallel?",
        },
    )
    assert status == 200, body
    wait_for(
        lambda: [
            e
            for e in events_model.read_events(page_dir)
            if e["kind"] == "thread_title" and e["thread"] == reaction["id"]
        ],
        bool,
        failure="the reaction's thread was never named",
    )
    turns = [m for m in received if m.get("method") == "turn/start"]
    assert "Can the import run in parallel?" in turns[-1]["params"]["input"][0]["text"]
    wait_for(
        lambda: title_records(page_dir),
        lambda records: len(records) == 2,
        failure="the second title was never logged",
    )
    assert len(servers) == len(stopped) == 2, "Each title owns its server lifetime"


def test_a_comment_on_a_pi_page_is_named_as_it_arrives(page_dir):
    """Pi's agent names a thread only when it replies; its page server asks Pi's
    active model for a title as the comment opening the thread arrives, through
    Leaf's Pi extension (`completions`), with the schema in the system prompt
    and the title logged with model, API duration and catalog cost."""
    record_claim(page_dir, id="pi-session", harness="pi", agent="Pi")
    assert stamp(page_dir, "first").exit_code == 0

    with pi_extension("pi-session", '{"title": " Export speed "}') as asked:
        status, body = endpoint_model.accept_event(
            page_dir,
            {
                "kind": "comment",
                "revision": 1,
                "text": "Why does the export take a minute?",
            },
        )
        assert status == 200, body
        [title] = wait_for(
            lambda: [
                e
                for e in events_model.read_events(page_dir)
                if e["kind"] == "thread_title"
            ],
            bool,
            failure="the thread was never named",
        )
    [comment] = [
        e for e in events_model.read_events(page_dir) if e["kind"] == "comment"
    ]
    assert (title["thread"], title["title"]) == (comment["id"], "Export speed")
    assert (title["agent"], title["session"]) == ("Pi", "pi-session")

    [request] = asked
    assert "model" not in request["request"]
    assert "Why does the export take a minute?" in request["request"]["prompt"]
    assert request["request"]["system"].startswith(thread_titles.INSTRUCTIONS + "\n\n")
    assert json_block(thread_titles.OUTPUT_SCHEMA) in request["request"]["system"]
    assert request["request"]["timeoutMs"] < inference_base.TIMEOUT * 1000
    assert completions.pending("pi-session") == []

    [logged] = wait_for(
        lambda: title_records(page_dir), bool, failure="the request was never logged"
    )
    assert logged["type"] == "thread_title_generated"
    assert (
        logged["model"],
        logged["costUsd"],
        logged["apiDurationMs"],
        logged["inputTokens"],
        logged["outputTokens"],
    ) == ("openai-codex/gpt-6.1-sol", 0.00048, 400, 100, 8)


def test_a_title_request_that_outlives_its_session_writes_no_title(claimed):
    """A request still waiting on the model when its session ends finishes after
    that, as a session no longer holding the page: it writes no title, and the
    page's diagnostics say so."""
    comment = append_carried_log_record(
        claimed, {"kind": "comment", "author": "user", "text": "Tighten the intro"}
    )
    answered = threading.Event()

    def generate(request: str, page_dir: Path) -> dict:
        answered.wait(timeout=STATED_TIMEOUT)
        return {"title": "Intro"}

    thread_titles.name_admitted_thread(
        generate, claimed, comment["id"], "s1", "claude-code"
    )
    sessions_model.end_harness_instance("s1")
    answered.set()
    for worker in threading.enumerate():
        if worker.name == "leaf-thread-title":
            worker.join(timeout=STATED_TIMEOUT)

    [logged] = title_records(claimed)
    assert (logged["type"], logged["written"]) == ("thread_title_generated", False)
    assert (logged["session"], logged["harness"]) == ("s1", "claude-code")
    kinds = [e["kind"] for e in events_model.read_events(claimed)]
    assert "thread_title" not in kinds


def test_both_harnesses_are_asked_for_a_title_in_the_same_words(
    page_dir, app_server, snapshot
):
    """A Claude Code session's completion and a Codex App Server are sent the same
    instructions, request and answer schema, which the completion, taking no answer
    schema, reads at the end of its system prompt; the snapshot is that request,
    verbatim."""
    comment = append_carried_log_record(
        page_dir,
        {
            "kind": "comment",
            "author": "user",
            "text": "Why does the export take a minute?",
            "anchor": {"element": None, "quote": "Export runs nightly"},
        },
    )
    title_request_result = thread_titles.title_request(page_dir, comment["id"])
    assert title_request_result is not None
    _, request = title_request_result

    with claude_code_module("s1", '{"title": "Export speed"}') as asked:
        thread_titles.title_generator(
            claude_code_inference.claude_code_generator("s1")
        )(request, page_dir)
    [completion] = [each["request"] for each in asked]

    endpoint, received = titling_app_server(app_server, '{"title": "Export speed"}')
    thread_titles.title_generator(codex_inference.app_server_generate(endpoint))(
        request, page_dir
    )
    [start] = [m for m in received if m.get("method") == "thread/start"]
    [turn] = [m for m in received if m.get("method") == "turn/start"]
    instructions = start["params"]["baseInstructions"]
    schema = turn["params"]["outputSchema"]
    assert completion["system"].startswith(instructions)
    assert turn["params"]["input"] == [{"type": "text", "text": completion["prompt"]}]

    snapshot.check(
        yaml_document(
            "What a Claude Code session's module and a Codex App Server are asked "
            "for a thread opened on\na passage, and the App Server's titling thread.",
            {
                "instructions": Prose(instructions),
                "request": Prose(completion["prompt"]),
                "schema": schema,
                "claude_code_completion": {
                    **{
                        key: completion[key]
                        for key in ("model", "maxTokens", "timeoutMs")
                    },
                    "system": Prose(completion["system"]),
                },
                "app_server_thread": {
                    key: start["params"][key]
                    for key in (
                        "model",
                        "ephemeral",
                        "approvalPolicy",
                        "sandbox",
                        "config",
                    )
                },
                "app_server_effort": turn["params"]["effort"],
            },
        )
    )


def test_shared_inference_checks_structured_results(page_dir, app_server):
    """Widgets and titles use the same transports, with the host's model and caller's
    schema; an answer outside that schema must not reach the caller."""
    import pytest
    from jsonschema import ValidationError

    schema = {
        "type": "object",
        "properties": {"choice": {"type": "integer"}},
        "required": ["choice"],
        "additionalProperties": False,
    }
    endpoint, received = titling_app_server(app_server, '{"choice": 7}')
    with claude_code_module("s1", '{"choice": 7}'):
        for generate in (
            claude_code_inference.claude_code_generator("s1"),
            codex_inference.app_server_generate(endpoint),
        ):
            result = generate(
                "Pick an item",
                page_dir,
                schema=schema,
                instructions="Choose one item",
            )
            assert result["value"] == {"choice": 7}
            assert result["model"] in {"haiku", codex_inference.CODEX_MODEL}
            assert set(result["usage"]) == {"inputTokens", "outputTokens"}
            with pytest.raises(ValidationError):
                generate(
                    "Pick an item",
                    page_dir,
                    schema=thread_titles.OUTPUT_SCHEMA,
                    instructions="Choose one item",
                )
    start = next(m for m in received if m.get("method") == "thread/start")
    assert start["params"]["model"] == codex_inference.CODEX_MODEL
    assert start["params"]["baseInstructions"] == "Choose one item"
    assert start["params"]["config"]["features"]["shell_tool"] is False
    assert start["params"]["config"]["mcp_servers"] == {"docs": {"enabled": False}}
    # Codex offers the model `apply_patch` whatever Leaf asks, and refuses its writes on
    # a read-only thread that can ask for no approval.
    assert start["params"]["sandbox"] == "read-only"
    assert start["params"]["approvalPolicy"] == "never"


def test_codex_knows_each_setting_a_request_turns_off(tmp_path):
    """Codex ignores a setting that it has dropped, so a tool Leaf turned off would come
    back. Told to read its config strictly, the Codex that `package.json` pins refuses to
    start on a setting it doesn't know."""

    def assignments(settings: dict, prefix: str = ""):
        for name, value in settings.items():
            if isinstance(value, dict):
                yield from assignments(value, f"{prefix}{name}.")
            else:
                yield from ("-c", f"{prefix}{name}={json.dumps(value)}")

    with app_server_model.private_app_server(
        str(ROOT / "node_modules" / ".bin" / "codex"),
        env={**os.environ, "CODEX_HOME": str(tmp_path)},
        arguments=(
            *codex_inference.CODEX_SERVER_ARGUMENTS,
            "--strict-config",
            *assignments(codex_inference.CODEX_CONFIG),
        ),
    ):
        pass


def test_lazy_titling_on_claim_and_delivery_capture(page_dir):
    """Claiming a session's first page while no follower is up does NOT prematurely
    stamp `fallback_title`: once the follower starts, `PageListingPublisher` infers real
    model titles, while sessions without any follower still fall back cleanly on reply.
    Long-lived delivery capture (`start_title_inference`)
    infers titles asynchronously without mutating the log during batch projection."""
    from leaf.agents import delivery as delivery_model
    from leaf.agents import thread as thread_model
    from leaf.base.harnesses import claude_code as claude_code_harness
    from leaf.pages import hosting as hosting_model
    from leaf.records import transaction as transaction_model
    from leaf.serving import page_listing_publisher as publisher_model

    # 1. Session's first page claimed while no follower is up yet: neither
    # `claim_for_harness` nor a server `PageListingPublisher.refresh()` before the
    # follower starts stamps `fallback_title`. Once the follower comes up,
    # `PageListingPublisher` gets the real model title (and a repeated refresh does not
    # double-ask).
    first_page_comment = append_carried_log_record(
        page_dir,
        {"kind": "comment", "author": "user", "text": "Can we cache the manifest?"},
    )
    hosting_model.claim_for_harness(
        page_dir, claude_code_harness.ClaudeCodeHarness("s1", "Claude")
    )
    publisher = publisher_model.PageListingPublisher(page_dir, "srv-1")
    publisher.refresh()
    assert [
        e for e in events_model.read_events(page_dir) if e["kind"] == "thread_title"
    ] == []

    with claude_code_module("s1", '{"title": "Manifest cache"}') as asked:
        publisher.refresh()
        wait_for(
            lambda: [
                e["title"]
                for e in events_model.read_events(page_dir)
                if e["kind"] == "thread_title"
                and e["thread"] == first_page_comment["id"]
            ],
            bool,
            failure="page server never inferred the title once the follower came up",
        )
        assert len(asked) == 1
        publisher.refresh()
        assert len(asked) == 1
    assert [
        e["title"]
        for e in events_model.read_events(page_dir)
        if e["kind"] == "thread_title" and e["thread"] == first_page_comment["id"]
    ] == ["Manifest cache"]

    # 2. Without any follower (e.g. unhooked `claude -p`), replying still
    # falls back atomically to a deterministic title from opening words or quote.
    spoken = append_carried_log_record(
        page_dir,
        {
            "kind": "comment",
            "author": "user",
            "text": "Why does the nightly export take more than a minute on large pages? "
            * 3,
        },
    )
    quoted = append_carried_log_record(
        page_dir,
        {
            "kind": "comment",
            "author": "user",
            "emoji": "🤔",
            "anchor": {"element": None, "quote": "Export runs nightly"},
        },
    )
    thread_model.post_reply(page_dir, {"responds": spoken["id"]}, "Profiling it.")
    thread_model.post_reply(
        page_dir, {"responds": quoted["id"]}, "Confirmed nightly schedule."
    )
    titles = {
        e["parent"]: e["title"]
        for e in events_model.read_events(page_dir)
        if e["kind"] == "reply" and "title" in e
    }
    from leaf.source.passages import fitted as fit_excerpt

    assert titles == {
        spoken["id"]: fit_excerpt(spoken["text"], FALLBACK_TITLE_CHARS),
        quoted["id"]: "Export runs nightly",
    }

    # 3. `batch_data` / `freeze_delivery` stays pure and never spawns a doomed thread;
    # long-lived delivery capture (`start_title_inference`, as in `codex.offer_delivery`)
    # infers titles asynchronously.
    delivered = append_carried_log_record(
        page_dir,
        {"kind": "comment", "author": "user", "text": "Should we drop old snapshots?"},
    )
    with claude_code_module("s1", '{"title": "Snapshot retention"}') as asked:
        before_batch = events_model.read_events(page_dir)
        with transaction_model.PageTransaction(page_dir) as tx:
            batch = delivery_model.batch_data(page_dir, tx, [delivered])
        assert events_model.read_events(page_dir) == before_batch
        delivery_model.freeze_delivery([batch])
        assert asked == []
        thread_titles.start_title_inference(page_dir, [delivered["id"]])
        wait_for(
            lambda: [
                e["title"]
                for e in events_model.read_events(page_dir)
                if e["kind"] == "thread_title" and e["thread"] == delivered["id"]
            ],
            bool,
            failure="delivery capture never inferred the title",
        )
    assert [
        e["title"]
        for e in events_model.read_events(page_dir)
        if e["kind"] == "thread_title" and e["thread"] == delivered["id"]
    ] == ["Snapshot retention"]
