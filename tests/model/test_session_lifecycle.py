"""A session's lifecycle record: prompts, stops and provider observations opening
and closing its turn, session end releasing its pages, and the prompt that serves a
resumed session's pages again and moves their servers to the session's copy."""

import json
import os
import subprocess
import time
from datetime import datetime

import pytest
from click.testing import CliRunner
from interact_support import (
    PLUGIN_ROOT,
    STATED_TIMEOUT,
    acknowledged_through,
    activity_reading,
    append_carried_log_record,
    append_event,
    claim_page,
    last_deliverable_seq,
    read_record,
    receive_through,
    record_claim,
    serving,
    vendored_at_another_protocol,
    wait_for,
)

from leaf.agents import delivery as delivery_model
from leaf.agents import wake as wake_model
from leaf.base import claims as claims_model
from leaf.base import harness as harness_model
from leaf.base import leases as leases_model
from leaf.base import server as server_model
from leaf.base import service as service_model
from leaf.base import sessions as sessions_model
from leaf.base import state as cleanup_model
from leaf.base.detached import StillStarting
from leaf.base.harnesses import base as harness_base_model
from leaf.base.harnesses import claude_code as claude_code_model
from leaf.base.harnesses import codex as codex_model
from leaf.commands import hook_transport as hook_transport_model
from leaf.commands import hooks as hooks_model
from leaf.commands.cli import cli
from leaf.log import event_log as events_model
from leaf.pages import hosting as hosting_model
from leaf.pages import vendoring as vendoring_model
from leaf.records import transaction as transaction_model
from leaf.source import layer as layer_model


def test_a_restarted_session_cannot_reopen_a_dead_claims_turn(
    page_dir, monkeypatch, dead_pid
):
    """A reused session id is provenance, not proof that its old turn resumed."""
    old = record_claim(page_dir, id="reused", pid=dead_pid, turn="old-turn")
    assert not service_model.claim_is_active(old)
    monkeypatch.setenv("CLAUDE_CODE_SESSION_ID", "reused")
    monkeypatch.setenv("CLAUDE_PID", str(os.getpid()))

    claim_page(page_dir)
    renewed = service_model.page_claim(page_dir)
    assert renewed is not None
    assert renewed["id"] == "reused"
    assert renewed["turn"] != "old-turn"


def _session_suffixes(session: str) -> list[str]:
    """`session`'s files, each by its suffix, a record's under the name its
    readers give it (`state.record_name`)."""
    key = cleanup_model.session_file(session, sessions_model.SESSION_SUFFIX).stem
    return sorted(
        cleanup_model.record_name(path.name).removeprefix(f"{key}.")
        for path in cleanup_model.session_file(session, "").parent.glob(f"{key}[.@]*")
    )


def test_a_session_keeps_its_files_only_while_something_can_read_them(
    page_dir, tmp_path
):
    """A session's end removes the files nothing will read again
    (`session-lifetime.md`, "A session's files"). A session that never used Leaf,
    as most sessions of a harness Leaf is installed in, ends without a file. An
    ended session a claim still names keeps its lifecycle and lock and drops its
    runtime record; a suspended non-pid instance keeps `root` in its runtime
    record. One whose page another session took keeps only a lease another
    process holds, and then nothing."""
    sessions_model.end_harness_instance("never-used-leaf")
    assert _session_suffixes("never-used-leaf") == []

    record_claim(page_dir, id="released")
    sessions_model.record_hook_seen("released")
    lease_path = leases_model.waiter_lease_path(None, "released")
    assert lease_path is not None
    held = leases_model.take_wait_lease(lease_path)
    record_claim(page_dir, id="holder")
    sessions_model.end_harness_instance("released")
    assert _session_suffixes("released") == ["wait"]
    leases_model.release_lease(held)
    sessions_model.end_harness_instance("released")
    assert _session_suffixes("released") == []

    sessions_model.end_harness_instance("holder")
    assert _session_suffixes("holder") == ["delivery.lock", "lifecycle"]
    claim_record = service_model.page_claim(page_dir)
    assert claim_record is not None
    assert claim_record["turn_closed"] is not None

    record_claim(page_dir, id="rooted")
    sessions_model.record_hook_seen("rooted", PLUGIN_ROOT)
    sessions_model.end_harness_instance("rooted")
    assert _session_suffixes("rooted") == ["delivery.lock", "lifecycle"]
    assert sessions_model.session_runtime("rooted") is None

    job_dir = tmp_path / "live-job"
    job_dir.mkdir()
    (job_dir / "state.json").write_text('{"sessionId": "suspended"}')
    record_claim(page_dir, id="suspended", job=str(job_dir))
    sessions_model.record_hook_seen("suspended", PLUGIN_ROOT)
    sessions_model.end_harness_instance("suspended")
    assert _session_suffixes("suspended") == ["delivery.lock", "lifecycle", "runtime"]
    assert not sessions_model.hooks_ran("suspended")
    assert sessions_model.session_runtime("suspended") == {
        "root": str(PLUGIN_ROOT.resolve())
    }


def test_dead_session_sweep_retires_only_unclaimed_ended_or_dead_sessions(
    page_dir, tmp_path, dead_pid
):
    """`service.retire_dead_sessions` removes unclaimed ended sessions (including
    empty-owner ones) and unclaimed sessions whose declared owner died without
    `SessionEnd`, leaving claimed sessions, live empty-owner sessions, live-owner
    sessions, and sessions with a newer lifecycle shape untouched."""
    record_claim(page_dir, id="ended-later-released")
    sessions_model.end_session("ended-later-released")
    claims_model.remove_claim(claims_model.claim_path(page_dir))

    record_claim(page_dir, id="ended-empty-owner")
    empty_owner = sessions_model.session_record("ended-empty-owner")
    assert empty_owner is not None
    sessions_model.write_session({**empty_owner, "owner": {}})
    sessions_model.end_session("ended-empty-owner")
    claims_model.remove_claim(claims_model.claim_path(page_dir))

    sessions_model.ensure_session("dead-job", {"job": str(tmp_path / "missing-job")})
    sessions_model.prompt_turn("live-empty-owner")
    record_claim(page_dir, id="dead-claimed", pid=dead_pid)

    sessions_model.ensure_session("upgraded-session", {"pid": dead_pid})
    newer = cleanup_model.session_file(
        "upgraded-session", sessions_model.SESSION_SUFFIX
    ).with_name(
        f"{cleanup_model.session_key('upgraded-session')}"
        f"@{sessions_model.SESSION.since + 1}.lifecycle"
    )
    newer.write_text('{"format": "leaf-session/future"}')

    sessions_model.ensure_session("live-unclaimed", {"pid": os.getpid()})

    stale = sessions_model.ensure_session("cas-moved", {"pid": dead_pid})
    sessions_model.prompt_turn("cas-moved")
    sessions_model.retire_if_unchanged("cas-moved", stale)
    assert sessions_model.session_record("cas-moved") is not None

    service_model.retire_dead_sessions()

    assert _session_suffixes("ended-later-released") == []
    assert _session_suffixes("ended-empty-owner") == []
    assert _session_suffixes("dead-job") == []
    assert "lifecycle" in _session_suffixes("live-empty-owner")
    assert "lifecycle" in _session_suffixes("dead-claimed")
    assert newer.exists()
    assert sessions_model.session_record("upgraded-session") is not None
    assert "lifecycle" in _session_suffixes("live-unclaimed")


def test_a_session_replaces_its_list_of_changes_and_leaves_others_alone(
    monkeypatch, tmp_path, dead_pid
):
    """`leaf session set` keeps exactly what it was last given, for a session that
    holds no page too, whose list goes once its process has ended."""
    repository = tmp_path / "repo"
    subprocess.run(["git", "init", "-q", str(repository)], check=True)
    (repository / "src").mkdir()
    other = tmp_path / "other"
    subprocess.run(["git", "init", "-q", str(other)], check=True)
    monkeypatch.chdir(repository / "src")

    def run(session, pid, *args):
        monkeypatch.setenv("CLAUDE_CODE_SESSION_ID", session)
        monkeypatch.setenv("CLAUDE_PID", str(pid))
        result = CliRunner().invoke(cli, ["session", *args])
        assert result.exit_code == 0, result.output
        return json.loads(result.stdout)

    first = run(
        "s1",
        os.getpid(),
        *("set", "--worktree", ".", "--worktree", str(other), "--branch", "cloud"),
    )
    assert first == {
        "session": "s1",
        # A directory inside a worktree names the worktree.
        "worktrees": [str(repository), str(other)],
        "branches": [{"repository": str(repository / ".git"), "branch": "cloud"}],
    }
    gone = run("s2", dead_pid, "set", "--worktree", str(other))
    listed = run("s1", os.getpid(), "list")["sessions"]
    assert sorted(listed, key=lambda entry: entry["session"]) == [first, gone]

    # A directory outside Git would show nothing, so it is refused and changes nothing.
    refused = CliRunner().invoke(cli, ["session", "set", "--worktree", str(tmp_path)])
    assert refused.exit_code == 1
    assert len(run("s1", os.getpid(), "list")["sessions"]) == 2

    emptied = run("s1", os.getpid(), "set")
    assert emptied == {"session": "s1", "worktrees": [], "branches": []}
    service_model.retire_dead_sessions()
    assert run("s1", os.getpid(), "list") == {"sessions": [emptied]}


def test_desktop_codex_unloading_keeps_the_chat_page_owned(page_dir, native_codex_chat):
    """Desktop unloads idle running instances without ending the user's chat."""
    native_codex_chat("s1")
    claim = record_claim(
        page_dir, harness="codex", chat=True, ts=cleanup_model.now_iso()
    )
    before = sessions_model.session_record("s1")
    sessions_model.end_harness_instance("s1")
    assert service_model.claim_is_active(service_model.page_claim(page_dir))
    claim_record_2 = service_model.page_claim(page_dir)
    assert claim_record_2 is not None
    assert claim_record_2["acquisition"] == claim["acquisition"]
    turn_record = sessions_model.session_record("s1")
    assert turn_record is not None
    assert before is not None
    assert turn_record["generation"] == before["generation"]
    turn_record_2 = sessions_model.session_record("s1")
    assert turn_record_2 is not None
    assert turn_record_2["turn_closed"] is not None


def test_a_hosted_thread_codex_unloads_keeps_its_page(page_dir):
    """App Server ends an idle thread's Codex session as it unloads it, which runs
    SessionEnd. The host driving App Server, as leaf.page's container does, lives
    on and resumes the thread for the page's next input, so the page stays the
    thread's."""
    with transaction_model.PageTransaction(page_dir) as page:
        page.take_claim(
            harness_base_model.EmbeddedHarness("hosted-thread", "Agent", os.getpid())
        )
    before = service_model.page_claim(page_dir)

    sessions_model.end_harness_instance("hosted-thread")

    after = service_model.page_claim(page_dir)
    assert service_model.claim_is_active(after)
    assert before is not None and after is not None
    assert after["acquisition"] == before["acquisition"]


def test_a_hosted_turn_is_held_to_its_answer_as_its_thread_reloads(claimed, capsys):
    """App Server unloads the thread as the host resumes it for the visitor's next
    comment, and Leaf can record that end once the comment's turn has opened. The turn
    is still asked for its answer before it ends."""
    from click.testing import CliRunner

    from leaf.commands.cli import cli

    record_claim(claimed, harness="embedded", app_server=os.getpid())
    turn = sessions_model.prompt_turn("s1", "next")
    assert turn is not None
    append_carried_log_record(
        claimed, {"kind": "comment", "author": "user", "text": "why?"}
    )
    receive_through(claimed, last_deliverable_seq(claimed))
    opened = int(datetime.fromisoformat(turn["turn_opened"]).timestamp())
    ended = CliRunner().invoke(
        cli,
        ["session-end", "--ended-at", str(opened)],
        input=json.dumps({"hook_event_name": "SessionEnd", "session_id": "s1"}),
    )
    assert ended.exit_code == 0, ended.output
    hooks_model.cmd_hook(
        "codex", {"hook_event_name": "Stop", "session_id": "s1", "turn_id": "next"}
    )
    assert "1 acknowledged user update with no answer" in capsys.readouterr().out


@pytest.mark.parametrize(
    ("listens", "keeps"),
    [(["--listen", "unix://"], False), (["--analytics-default-enabled"], True)],
    ids=["terminals", "desktop"],
)
def test_a_codex_page_stops_once_codex_ends_its_terminals_session(
    page_dir, monkeypatch, native_codex_chat, listens, keeps
):
    """Codex's terminals share a daemon that outlives them, and it ends a session
    nobody has open. The desktop app's server ends an idle chat's session the same
    way while the chat still stands in the app, so that chat keeps its page."""
    native_codex_chat("quit")
    monkeypatch.setattr(codex_model.CodexHarness, "process_pid", lambda _: os.getpid())
    monkeypatch.setattr(
        codex_model, "process_argv", lambda _: ["codex", "app-server", *listens]
    )
    with transaction_model.PageTransaction(page_dir) as page:
        page.take_claim(codex_model.CodexHarness("quit", "Codex"))
    assert service_model.claim_is_active(service_model.page_claim(page_dir))

    sessions_model.end_harness_instance("quit")

    assert service_model.claim_is_active(service_model.page_claim(page_dir)) is keeps


def test_a_hosted_claim_from_a_passed_generation_still_names_its_harness(page_dir):
    """A claim whose session has moved to a newer generation reads without its
    lifetime, as one left behind when the website restarts App Server and its
    start rolls the page back to the previous claim. The page and the Worker's
    retry still read that claim's harness for the agent it names."""
    with transaction_model.PageTransaction(page_dir) as page:
        page.take_claim(
            harness_base_model.EmbeddedHarness("hosted-thread", "Agent", os.getpid())
        )
    sessions_model.ensure_session("hosted-thread", {"app_server": os.getppid()})

    claim = service_model.page_claim(page_dir)
    harness = harness_model.claim_harness(claim)

    assert not service_model.claim_is_active(claim)
    assert harness is not None and harness.agent == "Agent"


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


def test_a_stated_end_ends_a_background_job_until_it_is_resumed(
    claimed, monkeypatch, tmp_path
):
    """A job `claude stop` stopped keeps its record, so only `leaf session end` says it
    ended. Its page is then held by nobody, until the job is resumed."""
    background_job(monkeypatch, tmp_path, "s1", None)
    prompt(prompt_id="last")
    claim_page(claimed)
    sessions_model.end_harness_instance("s1")
    assert service_model.claim_is_active(service_model.page_claim(claimed))

    ended = CliRunner().invoke(cli, ["session", "end", "s1"])
    assert (ended.exit_code, json.loads(ended.stdout)) == (0, {"session": "s1"})
    assert not service_model.claim_is_active(service_model.page_claim(claimed))

    start()
    assert service_model.claim_is_active(service_model.page_claim(claimed))

    unknown = CliRunner().invoke(cli, ["session", "end", "s9"])
    assert unknown.exit_code == 1 and "no record" in unknown.output


@pytest.mark.parametrize("ending", ["session end", "crash"])
def test_a_resumed_session_holds_its_page_with_no_turn(claimed, dead_pid, ending):
    """A session's start, before any prompt, takes up the generation it left: its
    page is held again, by the same claim, and reads as having nobody at work, even
    where the session died in a turn with an item in hand."""
    if ending == "crash":
        record_claim(claimed, pid=dead_pid)
    question = append_carried_log_record(
        claimed, {"kind": "comment", "author": "user", "text": "Ready?"}
    )
    before = sessions_model.session_record("s1")
    assert before is not None and sessions_model.turn_open(before)
    started = append_carried_log_record(
        claimed,
        {
            "kind": "start",
            "author": "agent",
            "session": "s1",
            "turn": before["turn"],
            "item": question["id"],
            "text": "Looking",
        },
    )
    # Stamps are in milliseconds, and a real resume is never within one of the start.
    wait_for(cleanup_model.now_iso, lambda now: now > started["ts"], failure="no later")
    if ending == "session end":
        sessions_model.end_harness_instance("s1")
    claim_file = claims_model.CLAIM.file(claims_model.claim_path(claimed))
    claim = claim_file.read_bytes()
    assert not service_model.claim_is_active(service_model.page_claim(claimed))

    start()

    held = service_model.page_claim(claimed)
    assert service_model.claim_is_active(held)
    assert claim_file.read_bytes() == claim
    assert held is not None and held["pid"] == os.getpid()
    assert not sessions_model.turn_open(held)
    activity = activity_reading(claimed)
    assert activity["presence"] == "away"
    assert activity["state"] != "running"

    prompt(prompt_id="next")
    after = service_model.page_claim(claimed)
    assert sessions_model.turn_open(after, "next")
    assert claim_file.read_bytes() == claim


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


def woken_with(page_dir, words: str) -> str:
    """What the message that wakes the page's session for a comment saying `words` says."""
    comment = append_carried_log_record(
        page_dir, {"kind": "comment", "author": "user", "text": words}
    )
    with transaction_model.PageTransaction(page_dir) as page:
        return wake_model.input_line(page, [comment])


@pytest.mark.parametrize("first", ["the end", "the start"])
def test_a_conversation_moved_to_the_background_takes_its_pages_along(
    claimed, monkeypatch, tmp_path, first
):
    """Exiting to the background ends the session and carries its conversation on under
    a new id. The new session holds the page from its start, with no turn open, whether
    the earlier one's end reaches Leaf before that start or after it."""
    prompt(prompt_id="last")
    background_job(monkeypatch, tmp_path, "s2", "s1")
    # A session's start hook runs before Leaf's module says that it delivers.
    monkeypatch.delenv("LEAF_DELIVERS")

    if first == "the end":
        sessions_model.end_harness_instance("s1")
    start("s2", "fork")
    if first == "the start":
        sessions_model.end_harness_instance("s1")

    held = service_model.page_claim(claimed)
    assert held is not None and held["id"] == "s2"
    assert service_model.claim_is_active(held)
    assert not sessions_model.turn_open(held)
    assert activity_reading(claimed)["state"] != "running"
    assert "arrives with this message" in woken_with(claimed, "Ready?")


def test_a_copied_conversation_leaves_the_pages_where_they_are(
    claimed, monkeypatch, tmp_path
):
    """A fork starts from the same source as a moved conversation. Its record names no
    session it was moved from, so the session it copies goes on holding its page."""
    background_job(monkeypatch, tmp_path, "s2", None)
    start("s2", "fork")
    held = service_model.page_claim(claimed)
    assert held is not None and held["id"] == "s1"
    assert service_model.claim_is_active(held)


def test_a_moved_conversation_takes_its_pages_once(claimed, monkeypatch, tmp_path):
    """The user can resume the earlier session, which takes its page back. A background
    job that starts again before its first turn, its record still naming that session,
    leaves the page with it."""
    background_job(monkeypatch, tmp_path, "s2", "s1")
    start("s2", "fork")
    record_claim(claimed)
    start("s2")
    held = service_model.page_claim(claimed)
    assert held is not None and held["id"] == "s1"
    assert service_model.claim_is_active(held)


def test_a_moved_conversation_is_woken_for_what_its_last_turn_left(
    claimed, monkeypatch, tmp_path
):
    """The user sends a comment and exits to the background, which stops the turn that
    had read it. They left the work to go on, so the page's server wakes the new
    session for it, where a resumed one waits for its user."""
    nudges: list[str] = []

    def nudge(self, line, *, title, on_failure=None):
        nudges.append(self.session)
        return True

    monkeypatch.setattr(claude_code_model.ClaudeCodeHarness, "nudge", nudge)
    idle = {"state": "idle", "since": cleanup_model.now_iso()}
    monkeypatch.setattr(
        claude_code_model.ClaudeCodeHarness, "live_turn", lambda self: idle
    )
    comment = append_carried_log_record(
        claimed, {"kind": "comment", "author": "user", "text": "Which port?"}
    )
    with transaction_model.PageTransaction(claimed) as page:
        batch = delivery_model.batch_data(claimed, page, [comment])
    delivery_model.receive(delivery_model.record_delivery([batch]), "s1")
    background_job(monkeypatch, tmp_path, "s2", "s1")
    start("s2", "fork")
    wake_model.wake_interrupted(claimed, {"live_turn": idle, "listening": False})
    assert nudges == ["s2"]


def test_a_moved_conversation_hears_of_a_page_it_could_not_take(
    claimed, monkeypatch, tmp_path, capsys
):
    """A page whose server is changing past the hook's deadline stays with the session
    that ended, where no later prompt would look for it, so the agent is told."""
    background_job(monkeypatch, tmp_path, "s2", "s1")
    monkeypatch.setattr(hook_transport_model, "CONFIRM_WITHIN", 0)
    capsys.readouterr()
    with leases_model.serving_locked(claimed):
        start("s2", "fork")
    said = json.loads(capsys.readouterr().out)["hookSpecificOutput"]
    assert f"leaf server start {claimed}" in said["additionalContext"]


def test_a_resumed_sessions_input_still_reaches_it(claimed, monkeypatch):
    """The session's end drops the record that its hooks ran, and the start hook runs
    before Leaf's module says that it delivers. The message that wakes the session still
    says that the comment comes with it, since hooks named the turns the session left."""
    prompt(prompt_id="last")
    sessions_model.end_harness_instance("s1")
    monkeypatch.delenv("LEAF_DELIVERS")
    start()
    assert "arrives with this message" in woken_with(claimed, "Ready?")


def test_a_resume_takes_no_answered_wake_for_unanswered(claimed, dead_pid):
    """A crash leaves the record of the session's last wake, which its last turn
    answered. A resume keeps when that turn opened, so the server doesn't wake the
    session again."""
    record_claim(claimed, pid=dead_pid)
    wake_model.note_woken("s1")
    woken = sessions_model.last_wake("s1")
    assert woken is not None
    wait_for(cleanup_model.now_iso, lambda now: now > woken["at"], failure="no later")
    prompt(prompt_id="answering")

    start()

    held = service_model.page_claim(claimed)
    assert held is not None and service_model.claim_is_active(held)
    idle = {"state": "idle", "since": cleanup_model.now_iso()}
    assert sessions_model.unanswered_wake(held, idle) is None


@pytest.mark.parametrize("left", ["unseen", "seen", "nothing"])
@pytest.mark.parametrize("prompted", [False, True])
def test_a_resumed_session_is_woken_for_what_never_reached_it(
    claimed, monkeypatch, left, prompted
):
    """A resumed session has had no turn end to start its watch, so the page's server
    wakes it, once, for a comment that never reached it. One that its last turn had read
    waits for the user, who may have stopped that turn on purpose, and their own prompt
    takes either, from the moment they send it."""
    nudges: list[str] = []

    def nudge(self, line, *, title, on_failure=None):
        nudges.append(line())
        return True

    monkeypatch.setattr(claude_code_model.ClaudeCodeHarness, "nudge", nudge)
    if left != "nothing":
        comment = append_carried_log_record(
            claimed, {"kind": "comment", "author": "user", "text": "Which port?"}
        )
        if left == "seen":
            with transaction_model.PageTransaction(claimed) as page:
                batch = delivery_model.batch_data(claimed, page, [comment])
            delivery_model.receive(delivery_model.record_delivery([batch]), "s1")
    sessions_model.end_harness_instance("s1")
    start()
    idle = said = {"state": "idle", "since": cleanup_model.now_iso()}
    monkeypatch.setattr(
        claude_code_model.ClaudeCodeHarness, "live_turn", lambda self: said
    )
    if prompted:
        wait_for(
            cleanup_model.now_iso, lambda now: now > idle["since"], failure="later"
        )
        said = {"state": "busy", "since": cleanup_model.now_iso()}
        # The server's last look can be older than the prompt, and a comment can land
        # before the prompt's hook.
        wake_model.wake_interrupted(claimed, {"live_turn": idle, "listening": False})
        wake_model.wake_pending_page(claimed)
        assert not nudges
        prompt(prompt_id="first")

    for _ in range(2):
        wake_model.wake_interrupted(claimed, {"live_turn": idle, "listening": False})

    assert len(nudges) == (left == "unseen" and not prompted)
    assert all("Which port?" in line for line in nudges)


@pytest.mark.parametrize("stopped_by", ["escape", "quit"])
@pytest.mark.parametrize("read", [True, False])
def test_a_comment_the_stopped_turn_had_read_starts_no_other(
    claimed, context_record, monkeypatch, stopped_by, read
):
    """Escape and a quit run no hook, so a comment the turn had just been handed still
    awaits its ack. Where the transcript shows it, the user stopped the agent on it, and
    it waits for their next prompt, which hands it over as owed. Where Escape dropped the
    handover, it reached no model, and the session is woken for it."""
    nudges: list[str] = []

    def nudge(self, line, *, title, on_failure=None):
        nudges.append(line())
        return True

    monkeypatch.setattr(claude_code_model.ClaudeCodeHarness, "nudge", nudge)
    comment = append_carried_log_record(
        claimed, {"kind": "comment", "author": "user", "text": "Which port?"}
    )
    prompt(prompt_id="stopped")
    if not read:
        context_record.dropped.add("stopped")
    opened = sessions_model.session_record("s1")
    assert opened is not None
    if stopped_by == "quit":
        sessions_model.end_harness_instance("s1")
        start()
    since = wait_for(
        cleanup_model.now_iso, lambda now: now > opened["turn_opened"], failure="later"
    )
    idle = {"state": "idle", "since": since}
    monkeypatch.setattr(
        claude_code_model.ClaudeCodeHarness, "live_turn", lambda self: idle
    )

    wake_model.wake_interrupted(claimed, {"live_turn": idle, "listening": False})
    assert len(nudges) == (not read)

    prompt(prompt_id="next")
    assert (acknowledged_through(claimed) >= comment["seq"]) == read


@pytest.mark.parametrize("live", ["its own prompt", "another process"])
def test_a_start_leaves_a_live_session_as_it_is(claimed, live):
    """The start hook runs beside whatever the session does next, so it can come after
    the prompt hook has opened a turn. It can also find the session running in another
    terminal. Either way it changes nothing."""
    if live == "its own prompt":
        sessions_model.end_harness_instance("s1")
        prompt(prompt_id="first")
    else:
        record_claim(claimed, pid=os.getppid())
    before = sessions_model.session_record("s1")
    assert sessions_model.turn_open(before)
    start()
    assert sessions_model.session_record("s1") == before


def test_a_prompt_takes_back_a_page_whose_server_outlived_its_session(
    claimed, capsys, tmp_path, monkeypatch
):
    """A server still serving through its grace period after its session ended is
    no owner of the page's input. The resumed session's prompt claims the page
    again and keeps that server rather than binding another. The claim records the
    session's directory, which the prompt names, though Claude Code's module starts
    Leaf in its own copy."""
    serving(claimed, 41000, "session")
    sessions_model.end_harness_instance("s1")
    assert server_model.running_server(claimed)
    assert not service_model.claim_is_active(service_model.page_claim(claimed))
    capsys.readouterr()
    work = tmp_path / "work"
    monkeypatch.chdir(tmp_path)

    prompt(cwd=str(work))

    claim = service_model.page_claim(claimed)
    assert claim is not None and service_model.claim_is_active(claim)
    assert claim["cwd"] == str(work)
    assert read_record(claimed / "service.json")["server_id"] == "fixture-server"
    assert capsys.readouterr().out == ""


@pytest.mark.parametrize(
    "served_by",
    [
        "another installed copy",
        "another installed copy, before a resume",
        "another installed copy, at a compaction first",
        "in-place git update, after session shape change",
        "this copy",
        "a checkout",
        "another installed copy, on a preview",
        "another installed copy, at an older protocol",
    ],
)
def test_the_sessions_copy_restarts_a_server_another_leaf_started(
    claimed, tmp_path, monkeypatch, served_by
):
    """The session's next prompt under a new copy, or an earlier hook such as a
    compaction's, has a server of this copy replace, at its address, each
    held page's server that another Leaf started — whether at another path or at
    `PLUGIN_ROOT` under another commit (including after a `SESSION` shape change,
    once the prompt takes back the claim). A server this copy or a separate git
    checkout at another path started stays as it is, as does a preview's, and a
    page at an older protocol is left to the hook's renewal."""
    serving(claimed, 41000, "session")
    (tmp_path / "checkout" / ".git").mkdir(parents=True)
    if served_by == "in-place git update, after session shape change":
        plugin_root = tmp_path / ".gemini" / "config" / "plugins" / "leaf"
        (plugin_root / ".git").mkdir(parents=True)
        current_commit = "2c2c2c2c2c2c"
        served_commit = "1b1b1b1b1b1b"
        copy = plugin_root
    else:
        # The session's hooks run an installed copy, one without `.git`.
        cache = tmp_path / "plugins" / "cache" / "leaf" / "leaf"
        plugin_root = cache / "1b1b1b1b1b1b"
        plugin_root.mkdir(parents=True)
        current_commit = "1b1b1b1b1b1b"
        copy = {
            "this copy": plugin_root,
            "a checkout": tmp_path / "checkout",
        }.get(served_by, cache / "0a0a0a0a0a0a")
        served_commit = current_commit if served_by == "this copy" else "0a0a0a0a0a0a"
    monkeypatch.setattr(cleanup_model, "PLUGIN_ROOT", plugin_root)
    monkeypatch.setattr(
        layer_model,
        "running_leaf",
        lambda: {"commit": current_commit, "dirty": False},
    )
    service = server_model.read_service(claimed)
    assert service is not None
    server_model.write_service(
        claimed,
        {
            **service,
            "runtime": {"path": str(copy), "commit": served_commit, "dirty": False},
        },
    )
    if served_by.endswith("on a preview"):
        service_model.PREVIEW.write(
            claimed / "preview.json",
            {
                "example": "triage-board",
                "checkout": "arm",
                "interaction": "user",
                "started": "2026-11-29T12:00:00Z",
                "input": {"source": "a" * 64, "authored": "b" * 64},
            },
        )
    renewed = []
    if served_by.endswith("at an older protocol"):
        vendored_at_another_protocol(claimed)
        monkeypatch.setattr(
            vendoring_model,
            "renew_layer",
            lambda page_dir, *_args, **_options: renewed.append(page_dir),
        )
    if served_by.endswith("before a resume"):
        sessions_model.end_harness_instance("s1")
    if served_by == "in-place git update, after session shape change":
        session_path = cleanup_model.session_file("s1", sessions_model.SESSION_SUFFIX)
        sessions_model.SESSION.file(session_path).rename(
            session_path.with_name(
                f"{session_path.stem}@{sessions_model.SESSION.since - 1}{session_path.suffix}"
            )
        )
        assert not service_model.claim_is_active(service_model.page_claim(claimed))
    # The copy that started the server ran the session's hooks, and the copy the
    # session runs now keeps its record of them at another shape.
    sessions_model.record_hook_seen("s1", copy)
    since = sessions_model.SESSION_RUNTIME.since
    monkeypatch.setattr(sessions_model.SESSION_RUNTIME, "since", since + 1)
    moves = []

    def starting(page_dir, service, _lock, deadline):
        assert deadline <= time.monotonic(), "the hook waited for the move"
        moves.append((page_dir, service["port"]))
        raise StillStarting("the move goes on without the hook")

    monkeypatch.setattr(hosting_model, "_spawn", starting)

    if served_by.endswith("at a compaction first"):
        hooks_model.cmd_hook(
            "claude-code",
            {
                "hook_event_name": "SessionStart",
                "session_id": "s1",
                "source": "compact",
            },
        )
    else:
        prompt()

    assert service_model.claim_is_active(service_model.page_claim(claimed))
    assert read_record(claimed / "service.json")["server_id"] == "fixture-server"
    moved = served_by in (
        "another installed copy",
        "another installed copy, before a resume",
        "another installed copy, at a compaction first",
        "in-place git update, after session shape change",
    )
    assert moves == ([(claimed, service["port"])] if moved else [])
    if served_by.endswith("at an older protocol"):
        assert renewed, "the prompt left the page's server where it was"


def test_session_end_cannot_release_a_page_claimed_by_its_successor(page_dir):
    serving(page_dir, 41000, "session")
    record_claim(page_dir, id="predecessor")
    record_claim(page_dir, id="successor")
    sessions_model.end_harness_instance("predecessor")
    claim_record_3 = service_model.page_claim(page_dir)
    assert claim_record_3 is not None
    assert claim_record_3["id"] == "successor"
    assert service_model.claim_is_active(service_model.page_claim(page_dir))
    assert read_record(page_dir / "service.json")["enabled"] is True
    assert server_model.running_server(page_dir)


def test_session_lifecycle_is_shared_without_rewriting_page_claims(
    claimed, tmp_path, capsys
):
    """Prompts precede claims; a shared ending and a resumed ID never revive old ownership."""
    hooks_model.cmd_hook(
        "codex",
        {
            "hook_event_name": "UserPromptSubmit",
            "session_id": "s1",
            "turn_id": "provider-turn",
        },
    )
    capsys.readouterr()
    sibling = tmp_path / "sibling"
    vendoring_model.cmd_init(sibling)
    claim_page(sibling)
    before = {
        page: claims_model.CLAIM.file(claims_model.claim_path(page)).read_bytes()
        for page in (claimed, sibling)
    }
    claims = [service_model.page_claim(page) for page in before]
    assert all(claim is not None for claim in claims)
    assert {claim["turn"] for claim in claims if claim is not None} == {"provider-turn"}
    hooks_model.cmd_hook(
        "codex",
        {
            "hook_event_name": "Interrupt",
            "session_id": "s1",
            "turn_id": "provider-turn",
        },
    )
    claims = [service_model.page_claim(page) for page in before]
    assert all(claim is not None and claim["turn_closed"] for claim in claims)
    assert {
        page: claims_model.CLAIM.file(claims_model.claim_path(page)).read_bytes()
        for page in before
    } == before
    sessions_model.end_session("s1")
    assert not any(
        service_model.claim_is_active(service_model.page_claim(page)) for page in before
    )
    hooks_model.cmd_hook(
        "codex",
        {
            "hook_event_name": "UserPromptSubmit",
            "session_id": "s1",
            "turn_id": "resumed-turn",
        },
    )
    claim_page(sibling)
    assert service_model.claim_is_active(service_model.page_claim(sibling))
    claim_record_4 = service_model.page_claim(sibling)
    assert claim_record_4 is not None
    assert claim_record_4["turn"] == "resumed-turn"
    assert not service_model.claim_is_active(service_model.page_claim(claimed))
    assert (
        claims_model.CLAIM.file(claims_model.claim_path(claimed)).read_bytes()
        == before[claimed]
    )
    capsys.readouterr()


def test_session_end_does_not_wait_for_a_page_transaction(claimed):
    """A held page lock cannot consume the harness's three-second SessionEnd deadline.

    The transaction stays held for the whole run, so a SessionEnd that waited on it
    would never return: the suite's hang bound tells the two apart without timing
    the hook on a busy machine."""
    from conftest import LEAF_COMMAND

    with transaction_model.PageTransaction(claimed):
        done = subprocess.run(
            [*LEAF_COMMAND, "session-end"],
            input=json.dumps({"hook_event_name": "SessionEnd", "session_id": "s1"}),
            text=True,
            capture_output=True,
            timeout=STATED_TIMEOUT,
            check=False,
        )
        assert (done.returncode, done.stdout, done.stderr) == (0, "", "")
        assert not service_model.claim_is_active(service_model.page_claim(claimed))


@pytest.mark.parametrize("resumed", [True, False])
def test_a_late_end_spares_a_session_the_user_has_resumed(claimed, resumed):
    """Codex's end hook returns before Leaf records the end, so the first prompt after
    a quick `codex resume` can come before the end does. The hook dates the end to the
    second, and one dated to the second a turn opened in came after that turn."""
    from click.testing import CliRunner

    from leaf.commands.cli import cli

    turn = sessions_model.prompt_turn("s1")
    assert turn is not None
    opened = int(datetime.fromisoformat(turn["turn_opened"]).timestamp())
    ended = CliRunner().invoke(
        cli,
        ["session-end", "--ended-at", str(opened - 2 if resumed else opened)],
        input=json.dumps({"hook_event_name": "SessionEnd", "session_id": "s1"}),
    )
    assert ended.exit_code == 0, ended.output
    claim = service_model.page_claim(claimed)
    assert service_model.claim_is_active(claim) is resumed


def test_a_stale_stop_cannot_plan_or_continue_a_newer_turn(claimed, capsys):
    hooks_model.cmd_hook(
        "codex",
        {"hook_event_name": "UserPromptSubmit", "session_id": "s1", "turn_id": "old"},
    )
    hooks_model.cmd_hook(
        "codex",
        {"hook_event_name": "UserPromptSubmit", "session_id": "s1", "turn_id": "new"},
    )
    capsys.readouterr()
    append_event(
        claimed, {"kind": "comment", "author": "user", "text": "for the new turn"}
    )
    before = events_model.read_events(claimed)
    hooks_model.cmd_hook(
        "codex", {"hook_event_name": "Stop", "session_id": "s1", "turn_id": "old"}
    )
    assert capsys.readouterr().out == ""
    assert events_model.read_events(claimed) == before
    claim_record_5 = service_model.page_claim(claimed)
    assert claim_record_5 is not None
    assert claim_record_5["turn"] == "new"
    claim_record_6 = service_model.page_claim(claimed)
    assert claim_record_6 is not None
    assert claim_record_6["turn_closed"] is None


def test_claim_rollback_tracks_acquisition_independently_of_turn(claimed):
    previous = service_model.page_claim(claimed)
    harness = harness_model.session_harness()
    with transaction_model.PageTransaction(claimed) as page:
        expected = page.take_claim(harness)
        sessions_model.prompt_turn("s1", "provider")
        page.restore_claim(expected)
        assert previous is not None
        assert page.claim["acquisition"] == previous["acquisition"]
        first = page.take_claim(harness)
        successor = page.take_claim(harness)
        assert first.claim["acquisition"] != successor.claim["acquisition"]
        page.restore_claim(first)
        assert page.claim["acquisition"] == successor.claim["acquisition"]
        # A Leaf of another claim shape replaced the claim, which this Leaf reads
        # none of and leaves as it was.
        path = claims_model.claim_path(claimed)
        other = path.with_name(f"{path.stem}@999{path.suffix}")
        claims_model.CLAIM.remove(path)
        cleanup_model.write_json(other, {**successor.claim, "format": "leaf-claim/999"})
        held = other.read_bytes()
        page.restore_claim(successor)
        assert page.claim is None
        assert other.read_bytes() == held


def test_a_provider_start_cannot_replace_a_newer_prompt(claimed):
    sessions_model.prompt_turn("s1", "old")
    sessions_model.close_session_turn("s1", "old")
    old = sessions_model.session_record("s1")
    sessions_model.prompt_turn("s1", "new")
    new = sessions_model.session_record("s1")
    assert sessions_model.start_session_turn("s1", "late-start", old) is None
    assert sessions_model.session_record("s1") == new
    adopted = sessions_model.start_session_turn("s1", "legitimate-start", new)
    assert adopted is not None
    assert adopted["turn"] == "legitimate-start"


def test_no_page_stop_cannot_close_a_prompt_that_arrives_during_discovery(monkeypatch):
    newer = []

    def pages(_sid):
        newer.append(sessions_model.prompt_turn("never-claimed"))
        return []

    monkeypatch.setattr(hooks_model, "held_pages", pages)
    # Claude Code's Stop closes the turn without looking for pages; Pi's looks first.
    hooks_model.cmd_hook(
        "pi", {"hook_event_name": "Stop", "session_id": "never-claimed"}
    )
    assert sessions_model.session_record("never-claimed") == newer[0]


@pytest.mark.parametrize("resumed", [False, True])
def test_first_claim_enriches_prompt_provenance_without_replacing_it(
    page_dir, monkeypatch, resumed
):
    if resumed:
        old = sessions_model.ensure_session("before-claim", {"pid": os.getpid() + 1})
        sessions_model.end_session("before-claim")
    before = sessions_model.prompt_turn("before-claim", "provider")
    assert before is not None
    assert before["owner"] == {}
    if resumed:
        assert before is not None
        assert before["generation"] != old["generation"]
    monkeypatch.setenv("CLAUDE_CODE_SESSION_ID", "before-claim")
    monkeypatch.setenv("CLAUDE_PID", str(os.getpid()))
    claim_page(page_dir)
    after = sessions_model.session_record("before-claim")
    assert after is not None
    assert (after["generation"], after["turn"], after["provider"]) == (
        before["generation"],
        "provider",
        True,
    )
    assert after["owner"] == {"pid": os.getpid()}


def test_closed_provider_prompt_never_reopens_its_identity(claimed, capsys):
    sessions_model.prompt_turn("s1", "completed")
    sessions_model.close_session_turn("s1", "completed")
    ended = sessions_model.session_record("s1")
    hooks_model.cmd_hook(
        "codex",
        {
            "hook_event_name": "UserPromptSubmit",
            "session_id": "s1",
            "turn_id": "completed",
        },
    )
    assert sessions_model.session_record("s1") == ended
    assert capsys.readouterr().out == ""


def test_an_unnamed_prompt_after_the_session_ended_opens_a_turn(claimed):
    """A session resumed after its end, under a harness that names no turn, has a
    turn of Leaf's from its first prompt, which pickups and starts name."""
    sessions_model.prompt_turn("s1")
    sessions_model.end_session("s1")
    assert not sessions_model.session_live(sessions_model.session_record("s1"))
    resumed = sessions_model.prompt_turn("s1")
    assert sessions_model.session_live(resumed) and sessions_model.turn_open(resumed)
