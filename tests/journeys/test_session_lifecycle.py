"""A session's lifecycle record: prompts, stops and provider observations opening
and closing its turn, session end releasing its pages, and the prompt that serves a
resumed session's pages again."""

import contextlib
import json
import math
import os
import socket
import subprocess
import threading
from types import SimpleNamespace

import psutil
import pytest
from interact_support import (
    LEAF_COMMAND,
    STATED_TIMEOUT,
    append_carried_log_record,
    available_loopback_port,
    fixture_service,
    inlined,
    read_record,
    record_claim,
    server_processes,
    start_server_command,
    vendored_at_another_protocol,
    wait_for,
    write_record,
)
from leaf_support import (
    EVENTS_FILE,
    LAYER_FILE,
    activate_source,
    flocked,
    layer_record,
    read_json,
    stop_page,
    write_json,
)

from leaf.agents import agent_queue as agent_queue_model
from leaf.base import claims as claims_model
from leaf.base import detached as detached_model
from leaf.base import harness as harness_model
from leaf.base import leases as leases_model
from leaf.base import server as server_model
from leaf.base import service as service_model
from leaf.base import sessions as sessions_model
from leaf.base import state as cleanup_model
from leaf.commands import hook_transport as hook_transport_model
from leaf.commands import hooks as hooks_model
from leaf.pages import hosting as hosting_model
from leaf.source.registry import storage as registry_storage


def prompt(session: str = "s1", **fields) -> None:
    """Run Claude Code's prompt hook for `session`."""
    hooks_model.cmd_hook(
        "claude-code",
        {"hook_event_name": "UserPromptSubmit", "session_id": session, **fields},
    )


def start(session: str = "s1", source: str = "resume") -> None:
    """Run Claude Code's start hook for `session`."""
    hooks_model.cmd_hook(
        "claude-code",
        {"hook_event_name": "SessionStart", "session_id": session, "source": source},
    )


def background_job(monkeypatch, tmp_path, session: str, moved_from: str | None) -> None:
    """Run what follows as Claude Code's background job `session`, whose record names
    the session its conversation was moved from, or none for a copy."""
    job = tmp_path / "job"
    job.mkdir(exist_ok=True)
    record = {"sessionId": session}
    if moved_from is not None:
        record["movedFromSessionId"] = moved_from
    cleanup_model.write_json(job / "state.json", record)
    monkeypatch.setenv("CLAUDE_JOB_DIR", str(job))


def test_the_server_a_prompt_hook_starts_lives_as_long_as_its_session(claimed):
    """The prompt hook is a process of its own that exits once it answers. The
    server it starts for a resumed session lives by the session's process, which
    the harness names to the hook, so it outlives the hook, and it retires when the
    session ends again, as one `leaf server start` started does."""
    started = start_server_command(claimed, session_id="s1")
    assert started.returncode == 0, started.stderr
    # The hook after the start's tool call hands the agent what the start noted
    # beside its result, so each prompt below says only what its own restart does.
    agent_queue_model.heard("s1", agent_queue_model.queued("s1"))
    for outage in ("first", "second"):
        sessions_model.end_harness_instance("s1")
        wait_for(
            lambda: server_model.running_server(claimed),
            lambda running: not running,
            failure=f"the server did not retire after the {outage} session ended",
        )
        hook = subprocess.run(
            [*LEAF_COMMAND, "hook", "--harness", "claude-code"],
            input=json.dumps(
                {
                    "hook_event_name": "UserPromptSubmit",
                    "session_id": "s1",
                    "prompt_id": f"{outage}-resumed",
                }
            ),
            env=os.environ | {"CLAUDE_PID": str(os.getpid())},
            capture_output=True,
            text=True,
            timeout=STATED_TIMEOUT,
            check=False,
        )
        assert (hook.returncode, hook.stdout) == (0, ""), hook.stderr
        assert server_model.running_server(claimed), outage
        claim = service_model.page_claim(claimed)
        assert service_model.claim_is_active(claim), outage
        assert claim is not None
        assert (claim["pid"], claim["turn"]) == (os.getpid(), f"{outage}-resumed")


@pytest.mark.parametrize("cause", ["newer Leaf", "port held", "unreadable log"])
def test_a_prompt_says_why_a_page_did_not_start_and_tries_again(
    page_dir, capsys, cause
):
    """A start refused, as for a page a newer Leaf initialized, one whose log this
    Leaf can't read, or while another process holds the page's port, leaves the page as
    it was and tells the turn which page and why. The next prompt tries again, and
    serves the page once the cause is gone."""
    record_claim(page_dir)
    why = "server was down and did not start again: "
    with contextlib.ExitStack() as cause_stands:
        if cause == "newer Leaf":
            fixture_service(page_dir, available_loopback_port(), "session")
            layer = page_dir / LAYER_FILE
            recorded = layer.read_bytes()
            record = layer_record(page_dir)
            assert record is not None
            later = f"leaf-layer/{registry_storage.LAYER.since + 1}"
            layer.write_text(json.dumps({"format": later, **record}), encoding="utf-8")
            cause_stands.callback(layer.write_bytes, recorded)
            reason = "Use a newer Leaf"
        elif cause == "unreadable log":
            fixture_service(page_dir, available_loopback_port(), "session")
            log = page_dir / EVENTS_FILE
            kept = log.read_bytes()
            log.write_bytes(kept + b"[]\n")
            cause_stands.callback(log.write_bytes, kept)
            # Named once, as every page Leaf can't read is, and not again as a start.
            why, reason = "", "Leaf can't read the page: TypeError"
        else:
            holder = cause_stands.enter_context(socket.socket())
            holder.bind(("127.0.0.1", 0))
            holder.listen()
            fixture_service(page_dir, holder.getsockname()[1], "session")
            reason = "Address already in use"
        capsys.readouterr()
        prompt()
        context = json.loads(capsys.readouterr().out)["hookSpecificOutput"][
            "additionalContext"
        ]
        opening, refused, *_ = context.split("\n")
        assert opening == hook_transport_model.ATTENTION_OPENING
        assert refused.startswith(f"- {page_dir.resolve()}: {why}")
        assert context.count("Leaf can't read the page") <= 1
        assert reason in refused
        assert server_model.running_server(page_dir) is None
        assert read_record(page_dir / "service.json")["enabled"] is True

    prompt()
    assert server_model.running_server(page_dir) is not None
    assert capsys.readouterr().out == ""


@pytest.mark.parametrize("then", ["left alone", "stopped", "late already"])
def test_a_start_the_prompt_hook_cannot_wait_for_goes_on_without_it(
    page_dir, capsys, monkeypatch, then
):
    """On a loaded machine a page's server is still starting when the prompt hook
    must end. The start goes on by itself and the page comes up, unless the page was
    stopped before the start was ready. A hook whose time has gone before it starts anything still starts the page. Later prompts wait for
    the start already under way rather than add their own."""
    record_claim(page_dir)
    fixture_service(page_dir, available_loopback_port(), "session", server_id="")
    stopping = threading.Thread(target=lambda: stop_page(page_dir))
    capsys.readouterr()
    with flocked(page_dir / "server.lock"):
        # The start waits for this lock, and the hook finds its deadline past.
        with monkeypatch.context() as late:
            if then == "late already":
                late.setattr(hook_transport_model, "CONFIRM_WITHIN", 0)
            else:
                late.setattr(
                    detached_model, "time", SimpleNamespace(monotonic=lambda: math.inf)
                )
            prompt()
            late.setattr(hook_transport_model, "CONFIRM_WITHIN", 0)
            for _ in range(2):
                prompt()
        assert capsys.readouterr().out == ""
        starting = server_processes(page_dir)
        assert len(starting) == 1, "a later prompt started another beside the first"
        if then == "stopped":
            stopping.start()
    if then != "stopped":
        wait_for(
            lambda: server_model.running_server(page_dir),
            bool,
            failure="the start ended with the hook",
        )
        return
    stopping.join(STATED_TIMEOUT)
    _, alive = psutil.wait_procs(starting, timeout=STATED_TIMEOUT)
    assert alive == []
    assert server_model.running_server(page_dir) is None


def test_a_prompt_is_quiet_about_a_page_its_watch_is_bringing_up(
    page_dir, capsys, monkeypatch
):
    """The session's watch holds the page's serving lock while its start is under way.
    A prompt that runs out of time waiting for it says nothing: nothing refused the
    page, and its session still holds it."""
    record_claim(page_dir)
    fixture_service(page_dir, available_loopback_port(), "session")
    capsys.readouterr()
    monkeypatch.setattr(hook_transport_model, "CONFIRM_WITHIN", 0)
    with leases_model.serving_locked(page_dir):
        prompt()
        assert server_model.running_server(page_dir) is None
    assert capsys.readouterr().out == ""


def test_a_prompt_serves_a_page_whose_replacement_was_killed(page_dir, monkeypatch):
    """A process killed as it replaces a page's server, such as a `page init`, leaves
    the old server ending and the page down. The session's next prompt waits for that
    server to go and serves the page at its address."""
    record_claim(page_dir)
    monkeypatch.setenv("CLAUDE_CODE_SESSION_ID", "s1")
    started = start_server_command(page_dir, session_id="s1")
    assert started.returncode == 0, started.stderr
    before = server_model.running_server(page_dir)
    assert before is not None

    class Killed(BaseException):
        pass

    def killed(_path):
        raise Killed

    with monkeypatch.context() as cut:
        cut.setattr(hosting_model, "flocked", killed)
        with (
            pytest.raises(Killed),
            leases_model.serving_locked(page_dir) as lock,
            hosting_model.restarting_server(
                page_dir, harness_model.session_harness(), lock=lock
            ),
        ):
            pytest.fail("the old server had already gone")
    assert server_model.running_server(page_dir) is None

    prompt()
    after = server_model.running_server(page_dir)
    assert after is not None
    assert after["port"] == before["port"]
    assert after["server_id"] != before["server_id"]


def test_a_prompt_serves_only_a_page_its_session_still_means_to_serve(page_dir, capsys):
    """A retained record alone cannot have a prompt serve a page the agent stopped,
    one served as a preview, one another session or harness holds, one whose records
    this Leaf can't read, or one never served. Nor can a resume. A start that resumes
    nothing serves nothing either."""
    service = {
        "host": "127.0.0.1",
        "bind": "127.0.0.1",
        "port": available_loopback_port(),
        "enabled": True,
        "lifetime": "session",
        "server_id": "retired-server",
    }
    for case in (
        "stop",
        "preview",
        "transferred",
        "foreign-harness",
        "obsolete-claim",
        "obsolete-service",
        "missing-service",
        "uninitialized-page",
        "new-session",
    ):
        sid = f"reconnect-{case}"
        record_claim(page_dir, id=sid)
        write_record(page_dir / "service.json", service)
        claim_path = claims_model.CLAIM.file(claims_model.claim_path(page_dir))
        raw = read_json(claim_path)
        service_file = server_model.SERVICE.file(page_dir / "service.json")
        # A Leaf of another shape's records, which this Leaf reads none of.
        older_claim = claim_path.with_name(
            f"{claims_model.claim_path(page_dir).stem}@0.json"
        )
        older_service = page_dir / "service@0.json"
        watched = claim_path
        events = (page_dir / "events.jsonl").read_bytes()
        if case == "stop":
            assert not stop_page(page_dir)
        elif case == "preview":
            write_json(service_model.PREVIEW.file(page_dir / "preview.json"), {})
        elif case == "transferred":
            record_claim(page_dir, id="successor")
        elif case == "foreign-harness":
            record_claim(page_dir, id=sid, harness="codex")
        elif case == "obsolete-claim":
            write_json(older_claim, {**raw, "format": "leaf-claim/0"})
            claim_path.unlink()
            watched = older_claim
        elif case == "obsolete-service":
            write_json(
                older_service,
                {
                    **read_json(service_file),
                    "format": "leaf-service/0",
                },
            )
            service_file.unlink()
        elif case == "missing-service":
            service_file.unlink()
        elif case == "uninitialized-page":
            (page_dir / "events.jsonl").unlink()
        elif case == "new-session":
            sid = "never-claimed-a-leaf"
        claimed_before = watched.read_bytes()
        for hook in (start, prompt):
            hook(sid)
            assert "did not start again" not in capsys.readouterr().out, case
            assert server_model.running_server(page_dir) is None, case
            assert watched.read_bytes() == claimed_before, case
        (page_dir / "events.jsonl").write_bytes(events)
        service_model.PREVIEW.remove(page_dir / "preview.json")
        older_claim.unlink(missing_ok=True)
        older_service.unlink(missing_ok=True)

    record_claim(page_dir, id="reconnect-control")
    write_record(page_dir / "service.json", service)
    for source in ("startup", "clear", "compact"):
        start("reconnect-control", source)
        assert server_model.running_server(page_dir) is None, source
    prompt("reconnect-control")
    assert server_model.running_server(page_dir) is not None


@pytest.mark.parametrize("resumed", ["after its end", "after a crash"])
def test_a_resumed_session_serves_its_page_before_any_prompt(
    page_dir, capsys, dead_pid, resumed
):
    """Resuming a session is enough to bring its page back: the start hook starts the
    server at the recorded address, saying nothing and leaving the claim as it was, and
    the claim counts, which is what keeps a session's server up. The prompt
    that follows keeps the server and the claim, and is handed what the user left."""
    record_claim(page_dir, **({"pid": dead_pid} if resumed == "after a crash" else {}))
    if resumed == "after its end":
        sessions_model.end_harness_instance("s1")
    port = available_loopback_port()
    fixture_service(page_dir, port, "session")
    left = append_carried_log_record(
        page_dir, {"kind": "comment", "author": "user", "text": "Still there?"}
    )
    claim_file = claims_model.CLAIM.file(claims_model.claim_path(page_dir))
    claimed_before = claim_file.read_bytes()
    capsys.readouterr()

    start()
    assert capsys.readouterr().out == ""
    running = server_model.running_server(page_dir)
    assert running is not None and running["port"] == port
    assert service_model.claim_is_active(service_model.page_claim(page_dir))

    prompt(prompt_id="next")
    assert server_model.running_server(page_dir) == running
    assert claim_file.read_bytes() == claimed_before
    context = json.loads(capsys.readouterr().out)["hookSpecificOutput"][
        "additionalContext"
    ]
    [batch] = inlined(context)["batches"]
    assert [event["id"] for event in batch["events"]] == [left["id"]]


@pytest.mark.parametrize("left", ["ended", "ended, its server retired", "ending"])
def test_a_page_stays_served_as_its_conversation_moves_to_the_background(
    page_dir, capsys, monkeypatch, tmp_path, left
):
    """The page answers at one address through an exit to the background: the new
    session's start keeps a server still up, or starts one that retired, and the
    earlier session's end leaves it up where it comes second. The new session's first
    prompt then finds nothing to do."""
    record_claim(page_dir)
    port = available_loopback_port()
    fixture_service(page_dir, port, "session")
    prompt(prompt_id="last")
    up = server_model.running_server(page_dir)
    assert up is not None and up["port"] == port
    if left != "ending":
        sessions_model.end_harness_instance("s1")
    if left == "ended, its server retired":
        wait_for(
            lambda: server_model.running_server(page_dir),
            lambda running: running is None,
            failure="the ended session's server never retired",
        )
    background_job(monkeypatch, tmp_path, "s2", "s1")

    start("s2", "fork")
    if left == "ending":
        sessions_model.end_harness_instance("s1")

    running = server_model.running_server(page_dir)
    assert running is not None and running["port"] == port
    if left == "ending":
        assert running == up
    held = service_model.page_claim(page_dir)
    assert held is not None and held["id"] == "s2"
    assert service_model.claim_is_active(held)
    capsys.readouterr()
    prompt("s2", prompt_id="next")
    assert server_model.running_server(page_dir) == running


@pytest.mark.parametrize(
    "resumed", ["after its end", "at an older protocol", "after a crash"]
)
def test_a_resumed_sessions_first_prompt_serves_its_page_again(
    page_dir, capsys, dead_pid, resumed
):
    """A resumed session holds a claim whose lifetime has gone, and its page's
    server retired with it, leaving the service enabled. Its first prompt takes the
    page back and serves it at the recorded address, taking a page at an older page
    protocol to this Leaf's first, as `leaf server start` would. The prompt's turn
    is the claim's, even after a crash, which leaves the old generation live under
    a dead process: a claim made after the prompt opened would start a generation
    with a turn of its own. The prompt hands that turn the input the user left
    meanwhile."""
    if resumed == "after a crash":
        record_claim(page_dir, pid=dead_pid)
    else:
        record_claim(page_dir)
        sessions_model.end_harness_instance("s1")
    port = available_loopback_port()
    fixture_service(page_dir, port, "session")
    activate_source(page_dir)
    left = append_carried_log_record(
        page_dir, {"kind": "comment", "author": "user", "text": "Still there?"}
    )
    if resumed == "at an older protocol":
        vendored_at_another_protocol(page_dir)
        # A resume can't serve such a page, and leaves it to the prompt to say so.
        start()
        assert server_model.running_server(page_dir) is None
    capsys.readouterr()

    prompt(prompt_id="resumed")
    running = server_model.running_server(page_dir)
    assert running is not None and running["port"] == port
    assert layer_record(page_dir) is not None
    claim = service_model.page_claim(page_dir)
    assert service_model.claim_is_active(claim)
    assert claim is not None and claim["turn"] == "resumed"
    context = json.loads(capsys.readouterr().out)["hookSpecificOutput"][
        "additionalContext"
    ]
    [batch] = inlined(context)["batches"]
    assert [event["id"] for event in batch["events"]] == [left["id"]]
    assert hook_transport_model.ATTENTION_OPENING not in context


def test_a_resumed_session_reclaims_its_persistent_page_without_restarting_it(
    page_dir, capsys, monkeypatch
):
    """A persistent server stays up after its holding session exits, and the resumed
    session's first prompt reuses that running server, preserves its persistent
    lifetime, re-claims it, and delivers updates left while it was unheld. Releasing
    the page drops the claim, so a later prompt leaves it unheld."""
    try:
        started = start_server_command(page_dir, "--lifetime", "persistent")
        assert started.returncode == 0, started.stderr
        before = server_model.running_server(page_dir)
        assert before is not None and before["lifetime"] == "persistent"
        record_claim(page_dir, id="s1")
        sessions_model.end_harness_instance("s1")
        assert not service_model.claim_is_active(service_model.page_claim(page_dir))
        assert server_model.running_server(page_dir) == before
        left = append_carried_log_record(
            page_dir, {"kind": "comment", "author": "user", "text": "Saved while away."}
        )
        capsys.readouterr()

        prompt("s1", prompt_id="resumed-persistent")
        after = server_model.running_server(page_dir)
        assert after is not None
        assert (after["server_id"], after["port"], after["lifetime"]) == (
            before["server_id"],
            before["port"],
            "persistent",
        )
        claim = service_model.page_claim(page_dir)
        assert service_model.claim_is_active(claim)
        assert claim is not None and claim["turn"] == "resumed-persistent"
        context = json.loads(capsys.readouterr().out)["hookSpecificOutput"][
            "additionalContext"
        ]
        [batch] = inlined(context)["batches"]
        assert [event["id"] for event in batch["events"]] == [left["id"]]

        # Releasing removes the claim; a later prompt leaves the persistent page unheld.
        monkeypatch.setenv("CLAUDE_CODE_SESSION_ID", "s1")
        monkeypatch.setenv("CLAUDE_PID", str(os.getpid()))
        hosting_model.cmd_release(page_dir)
        assert service_model.page_claim(page_dir) is None
        sessions_model.end_harness_instance("s1")
        capsys.readouterr()
        prompt("s1", prompt_id="after-release")
        assert service_model.page_claim(page_dir) is None
        assert server_model.running_server(page_dir) == after
    finally:
        stop_page(page_dir)
