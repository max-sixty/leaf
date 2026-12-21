"""Page claims: which session and harness hold a page, what a claim records, when it
is active, and the leases and page locks that keep a wait and a claim exclusive."""

import contextlib
import fcntl
import json
import os
import shlex
import shutil
import signal
import subprocess
import sys
import threading
import time
from pathlib import Path

import pytest
from click.testing import CliRunner
from conftest import HOOKED_SESSIONS, LEAF_COMMAND
from interact_support import (
    STATED_TIMEOUT,
    append_carried_log_record,
    claim_and_wait_command,
    claim_page,
    end_work,
    lock_contention,
    page_state,
    record_claim,
    release_codex_command,
    serving,
    spawn_probe,
    wait_for,
    working,
    write_handover,
)

from leaf.agents import presence as presence_model
from leaf.base import claims as claims_model
from leaf.base import harness as harness_model
from leaf.base import leases as leases_model
from leaf.base import machine as machine_model
from leaf.base import service as service_model
from leaf.base import sessions as sessions_model
from leaf.base import state as cleanup_model
from leaf.base.harnesses import claude_code as claude_code_model
from leaf.base.harnesses import codex as codex_model
from leaf.base.refusals import Refused
from leaf.commands import cli as cli_model
from leaf.commands import hooks as hooks_model
from leaf.records import transaction as transaction_model


def test_a_codex_claim_records_the_session_not_the_shell_it_ran_through(
    tmp_path, under_codex, codex_env
):
    """The claim's pid is the one two reapers read as the session's life, and
    `$PPID` is not it: it is a fact about the shape of the command. Through
    `codex exec`, a bare command and an `&&` chain can report the codex process,
    because the wrapping shell execs leaf in place, and a pipeline can report that
    shell — which exits with the command, so ownership would go inactive and its
    server would stop a second later. Here the shell is between the session and the
    command and has exited by the time this reads what was written, so a pid it could
    have recorded is one this cannot match."""
    page = tmp_path / "codex-page"
    env = codex_env | {"CODEX_THREAD_ID": "thread-shape"}
    subprocess.run([*LEAF_COMMAND, "page", "init", page], env=env, check=True)
    append_carried_log_record(page, {"kind": "comment", "author": "user", "text": "hi"})
    session = under_codex(claim_and_wait_command(page), env)
    assert session.wait(timeout=STATED_TIMEOUT) == 0
    claim_record = service_model.page_claim(page)
    assert claim_record is not None
    assert claim_record["pid"] == session.pid
    assert claim_record["id"] == "thread-shape"
    assert claim_record["agent"] == "Codex"
    assert claim_record["harness"] == "codex"
    assert page_state(page)["agent"] == "Codex"


def test_the_nearest_harness_runs_a_command_that_inherits_another(under_codex):
    """A command inherits the identity of every harness above it: Codex run from a
    Claude Code shell states both sessions, as this suite's Claude Code identity
    reaches the Codex it starts. The harness whose process is nearest above the
    command is the one running it, so a Codex task's command is Codex's; with no
    codex above it, the same environment is Claude Code's."""
    probe = (
        "from leaf.base.harness import session_harness; h = session_harness(); "
        "print(type(h).__name__, h.session)"
    )
    env = os.environ | {"CODEX_THREAD_ID": "inner-codex"}
    ran = under_codex(
        shlex.join([sys.executable, "-c", probe]),
        env,
        stdout=subprocess.PIPE,
        text=True,
    )
    out, _ = ran.communicate(timeout=STATED_TIMEOUT)
    assert ran.returncode == 0
    assert out.split() == ["CodexHarness", "inner-codex"]

    # Claude Code run from that Codex task's shell: the shell is its harness.
    inner = shlex.join([sys.executable, "-c", probe])
    ran = under_codex(
        f"CLAUDE_CODE_SESSION_ID=inner-claude CLAUDE_PID=$$ {inner}",
        env,
        stdout=subprocess.PIPE,
        text=True,
    )
    out, _ = ran.communicate(timeout=STATED_TIMEOUT)
    assert ran.returncode == 0
    assert out.split() == ["ClaudeCodeHarness", "inner-claude"]

    # With no codex above it, the same environment is Claude Code's, and a
    # process the Codex task detaches inherits only the identity chosen there.
    nearer = subprocess.run(
        [sys.executable, "-c", probe],
        env=env,
        capture_output=True,
        text=True,
        check=False,
    )
    assert nearer.returncode == 0, nearer.stderr
    assert nearer.stdout.split() == ["ClaudeCodeHarness", f"pytest-{os.getpid()}"]
    detached = (
        "from leaf.base.harness import detached_environment as d, session_harness; "
        "print(sorted(set(d(session_harness())) & "
        "{'CODEX_THREAD_ID', 'CLAUDE_CODE_SESSION_ID'}))"
    )
    ran = under_codex(
        shlex.join([sys.executable, "-c", detached]),
        env,
        stdout=subprocess.PIPE,
        text=True,
    )
    out, _ = ran.communicate(timeout=STATED_TIMEOUT)
    assert ran.returncode == 0
    assert out.strip() == "['CODEX_THREAD_ID']"


def test_a_codex_session_id_with_no_codex_above_it_is_refused(page_dir, monkeypatch):
    """A hand-built environment: CODEX_THREAD_ID states a Codex session and
    nothing running Codex is above this process, so there is no process whose
    life is that session's. Nothing to fall back on either — a pid guessed here
    is a claim that expires by itself, and every state that follows from one is
    silent, so the refusal names what it walked."""
    append_carried_log_record(
        page_dir, {"kind": "comment", "author": "user", "text": "hi"}
    )
    for name in harness_model.IDENTITY_VARIABLES:
        monkeypatch.delenv(name, raising=False)
    monkeypatch.setenv("CODEX_THREAD_ID", "thread-nobody")
    monkeypatch.setattr(machine_model, "process_info", lambda _pid: (1, "python"))
    refused = CliRunner().invoke(cli_model.cli, ["page", "claim", str(page_dir)])
    assert refused.exit_code == 1, refused.output
    assert "no codex process runs above this one" in refused.output
    assert service_model.page_claim(page_dir) is None


def test_a_claim_records_where_the_session_is_working(page_dir, tmp_path, monkeypatch):
    """What tells one page from another is the work behind it, which
    neither the title somebody wrote nor the state directory nobody chose says — so
    the claim records the directory the claiming command ran in. Every seat gets it through `presence`, and a
    page nothing ever claimed says so rather than borrowing a path from somewhere."""
    monkeypatch.setenv("CLAUDE_CODE_SESSION_ID", "s1")
    monkeypatch.setenv("CLAUDE_PID", str(os.getpid()))
    work = tmp_path / "api"
    work.mkdir()
    monkeypatch.chdir(work)
    claim_page(page_dir)
    claim_record_2 = service_model.page_claim(page_dir)
    assert claim_record_2 is not None
    assert claim_record_2["cwd"] == str(work)
    assert presence_model.presence(page_dir, [])["session_cwd"] == str(work)
    # Diagnostic joins survive replacement/ending of the live claim and lifecycle.
    from leaf.commands.tasks import take_in_hand
    from leaf.log.event_log import read_events
    from leaf.log.observation_log import read_observations

    append_carried_log_record(
        page_dir, {"kind": "comment", "id": "input", "author": "user", "text": "why?"}
    )
    with transaction_model.PageTransaction(page_dir) as page:
        started = take_in_hand(
            page, "input", "Reading it", {"session": "s1", "agent": "Claude"}
        )
    context = next(
        row
        for row in read_observations(page_dir)
        if row.get("event", {}).get("id") == started["id"]
    )
    assert context["context"] == {
        "harness": "claude-code",
        "turn": started["turn"],
        "provider": False,
        "cwd": str(work),
        "transcript_path": None,
    }
    assert "context" not in started
    assert all("context" not in event for event in read_events(page_dir))
    sessions_model.end_session("s1")
    assert presence_model.presence(page_dir, [])["session_cwd"] == str(work)
    assert presence_model.presence(page_dir, [])["session_alive"] is False
    assert context in read_observations(page_dir, types=("event",))


def test_a_page_names_its_claimant_as_the_harness_does_now(page_dir, monkeypatch):
    """Which session a page's comments reach is told by the name its harness shows,
    read when asked: Claude Code names a session after its first prompt and
    `/rename` changes it, so a name kept in the claim would go stale. Codex keeps
    its names in an index it appends to, whose last line for a thread holds its
    name now. A session whose harness record is gone has no name."""
    monkeypatch.setenv("CLAUDE_CODE_SESSION_ID", "s1")
    monkeypatch.setenv("CLAUDE_PID", str(os.getpid()))
    claim_page(page_dir)
    assert presence_model.presence(page_dir, [])["session_name"] is None

    record = claude_code_model.claude_code_sessions() / f"{os.getpid()}.json"
    record.parent.mkdir(parents=True, exist_ok=True)
    for name in ("Fix the build", "Ship the release notes"):
        cleanup_model.write_json(
            record,
            {
                "pid": os.getpid(),
                "sessionId": "s1",
                "status": "busy",
                "statusUpdatedAt": int(time.time() * 1000),
                "name": name,
            },
        )
        assert presence_model.presence(page_dir, [])["session_name"] == name
    record.unlink()
    assert presence_model.presence(page_dir, [])["session_name"] is None

    index = Path(os.environ["CODEX_HOME"]) / "session_index.jsonl"
    index.write_text(
        '{"id": "t1", "thread_name": "Draft the plan"}\n'
        '{"id": "t2", "thread_name": "Other work"}\n'
        '{"id": "t1", "thread_name": "Review the plan"}\n'
        '{"id": "t1", "thread_n',
        encoding="utf-8",
    )
    assert codex_model.CodexHarness("t1", "Codex").session_name() == "Review the plan"
    assert codex_model.CodexHarness("t3", "Codex").session_name() is None


def test_the_on_me_count_in_a_sessions_name_stays_off_its_pages(page_dir, monkeypatch):
    """Where Leaf adds how much is On Me to a Claude Code session's name, for
    `claude agents` to list, a new count replaces the old one, none leaves the name
    the session had, and the page names the session without it."""
    monkeypatch.setenv("CLAUDE_CODE_SESSION_ID", "s1")
    monkeypatch.setenv("CLAUDE_PID", str(os.getpid()))
    claim_page(page_dir)
    counted = claude_code_model.on_me_title("Fix the build", 2)
    assert counted == "🍃2 Fix the build"
    assert claude_code_model.on_me_title(counted, 3) == "🍃3 Fix the build"
    assert claude_code_model.on_me_title(counted, 0) == "Fix the build"
    record = claude_code_model.claude_code_sessions() / f"{os.getpid()}.json"
    record.parent.mkdir(parents=True, exist_ok=True)
    cleanup_model.write_json(
        record,
        {
            "pid": os.getpid(),
            "sessionId": "s1",
            "status": "idle",
            "statusUpdatedAt": int(time.time() * 1000),
            "name": counted,
        },
    )
    assert presence_model.presence(page_dir, [])["session_name"] == "Fix the build"


def test_a_background_job_no_worker_hosts_is_named_by_its_job_record(
    page_dir, tmp_path
):
    """A background job still exists after its daemon retires the idle worker, and
    a reply resumes it, so its pages still name it. The worker's registry record
    held the name and is gone; the job's record keeps it, with the count of what is
    On Me that Leaf added."""
    job = tmp_path / "job"
    job.mkdir()
    cleanup_model.write_json(
        job / "state.json", {"sessionId": "s1", "name": "🍃1 Fix the build"}
    )
    record_claim(page_dir, job=str(job))
    present = presence_model.presence(page_dir, [])
    assert (present["session_alive"], present["session_name"]) == (
        True,
        "Fix the build",
    )


@pytest.mark.skipif(not shutil.which("sandbox-exec"), reason="macOS's sandbox")
def test_a_session_whose_shell_is_sandboxed_claims_its_page(page_dir, monkeypatch):
    """Claude Code's and Codex's macOS sandboxes refuse their commands any signal
    to a process outside the sandbox, the session's own included, so signal 0 to
    CLAUDE_PID meets EPERM there as it does for another user's process. The claim
    still takes, since the session is this user's; a pid of another user's still
    reads as gone."""
    monkeypatch.setenv("CLAUDE_CODE_SESSION_ID", "sandboxed")
    monkeypatch.setenv("CLAUDE_PID", str(os.getpid()))
    signals_stay_inside = (
        "(version 1)(allow default)(deny signal)(allow signal (target same-sandbox))"
    )
    claimed = subprocess.run(
        ["sandbox-exec", "-p", signals_stay_inside, *LEAF_COMMAND]
        + ["page", "claim", str(page_dir)],
        capture_output=True,
        text=True,
        check=False,
    )
    assert claimed.returncode == 0, claimed.stderr
    claim_record_3 = service_model.page_claim(page_dir)
    assert claim_record_3 is not None
    assert claim_record_3["id"] == "sandboxed"
    assert not machine_model.pid_alive(1)


@pytest.mark.skipif(not shutil.which("sandbox-exec"), reason="macOS's sandbox")
@pytest.mark.parametrize(
    ("refused", "command"),
    [
        ('(deny file-write* (subpath "{state}"))', ["page", "claim"]),
        ("(deny network-bind)", ["server", "start"]),
    ],
)
def test_a_sandbox_refusal_says_to_run_outside_it(
    page_dir, monkeypatch, refused, command
):
    """Claude Code's sandbox lets a command write only its working directory and
    temporary files, not Leaf's state home, which a claim writes, and bind no port
    unless the user allows it. Each refusal says so in one line naming the sandbox
    and what to do, whether the command or the server it starts meets it, rather
    than a traceback or an OS error the agent would read as the host's."""
    monkeypatch.setenv("CLAUDE_CODE_SESSION_ID", "confined")
    monkeypatch.setenv("CLAUDE_PID", str(os.getpid()))
    monkeypatch.setenv("SANDBOX_RUNTIME", "1")
    state = os.path.realpath(os.environ["XDG_STATE_HOME"])
    profile = f"(version 1)(allow default){refused.format(state=state)}"
    done = subprocess.run(
        ["sandbox-exec", "-p", profile, *LEAF_COMMAND, *command, str(page_dir)],
        capture_output=True,
        text=True,
        check=False,
    )
    assert done.returncode == 1
    assert "[Errno 1] Operation not permitted" in done.stdout
    assert "(SANDBOX_RUNTIME=1), so rerun it outside the sandbox" in done.stdout
    assert "Traceback" not in done.stdout + done.stderr


def test_a_sandbox_that_hides_the_session_says_to_claim_outside_it(
    page_dir, monkeypatch, dead_pid
):
    """Claude Code's Linux sandbox runs each command in a process namespace of its
    own, so CLAUDE_PID names no process the command can see, and the claim cannot
    take there at all. The refusal says so where the harness declares its sandbox,
    since the agent's fix is to rerun the command outside it."""
    monkeypatch.setenv("CLAUDE_CODE_SESSION_ID", "namespaced")
    monkeypatch.setenv("CLAUDE_PID", str(dead_pid))
    monkeypatch.setenv("SANDBOX_RUNTIME", "1")
    refused = CliRunner().invoke(cli_model.cli, ["page", "claim", str(page_dir)])
    assert refused.exit_code == 1, refused.output
    assert "SANDBOX_RUNTIME=1" in refused.output
    assert "outside the sandbox" in refused.output
    assert service_model.page_claim(page_dir) is None


def test_a_page_calls_its_agent_by_its_claimant_or_last_voice(page_dir, monkeypatch):
    """The page's agent has one name, which every label naming the agent's side reads
    (`presence.page_agent`): its claimant's, else the voice that last wrote on it, else
    the unnamed agent's."""
    voiced = [
        {"id": "c", "seq": 1, "kind": "comment", "author": "agent", "agent": "Codex"},
        {"id": "r1", "seq": 2, "kind": "reply", "parent": "c", "author": "user"},
        {"id": "r2", "seq": 3, "kind": "reply", "parent": "c", "author": "agent"}
        | {"agent": "Claude"},
        {"id": "r3", "seq": 4, "kind": "reply", "parent": "c", "author": "agent"},
    ]
    assert presence_model.presence(page_dir, [])["agent"] == "Agent"
    assert presence_model.presence(page_dir, voiced)["agent"] == "Claude"
    monkeypatch.setenv("CLAUDE_CODE_SESSION_ID", "s1")
    monkeypatch.setenv("CLAUDE_PID", str(os.getpid()))
    claim_page(page_dir)
    claim_record_4 = service_model.page_claim(page_dir)
    assert claim_record_4 is not None
    claimant = claim_record_4["agent"]
    assert presence_model.presence(page_dir, voiced[:1])["agent"] == claimant


def test_the_codex_environment_defaults_the_name_but_a_worker_keeps_its_own(
    tmp_path, under_codex, codex_env
):
    """A Codex worker launched with LEAF_AGENT set keeps that voice rather than
    the harness's default name."""
    page = tmp_path / "worker-page"
    env = codex_env | {"CODEX_THREAD_ID": "thread-9", "LEAF_AGENT": "Indexer"}
    subprocess.run([*LEAF_COMMAND, "page", "init", page], env=env, check=True)
    append_carried_log_record(page, {"kind": "comment", "author": "user", "text": "hi"})
    waited = under_codex(claim_and_wait_command(page), env)
    assert waited.wait(timeout=STATED_TIMEOUT) == 0
    session = service_model.page_claim(page)
    assert session is not None
    assert session["id"] == "thread-9"
    assert session["agent"] == "Indexer" and session["harness"] == "codex"


def test_hook_remedies_follow_the_harness_not_the_display_name(
    tmp_path, under_codex, codex_env, capsys
):
    """LEAF_AGENT names the voice the panel and threads show; which
    machinery the hook prescribes (unified exec vs background tasks) keys on the
    recorded harness, so a renamed Codex worker still gets Codex remedies."""
    page = tmp_path / "worker-page"
    env = codex_env | {"CODEX_THREAD_ID": "w1", "LEAF_AGENT": "Indexer"}
    subprocess.run([*LEAF_COMMAND, "page", "init", page], env=env, check=True)
    append_carried_log_record(page, {"kind": "comment", "author": "user", "text": "hi"})
    finished = tmp_path / "codex-wait-finished"
    waited = under_codex(claim_and_wait_command(page), env, finished=finished)
    release_codex_command(page, waited, finished)
    assert waited.wait(timeout=STATED_TIMEOUT) == 0

    hooks_model.cmd_hook("codex", {"hook_event_name": "Stop", "session_id": "w1"})
    reason = json.loads(capsys.readouterr().out)["reason"]
    assert "leaf page claim" in reason and str(page) in reason
    claim_record_7 = service_model.page_claim(page)
    assert claim_record_7 is not None
    assert claim_record_7["agent"] == "Indexer"


@pytest.mark.parametrize(
    "identity_names",
    [
        pytest.param(harness_model.IDENTITY_VARIABLES, id="bare-shell"),
        pytest.param((), id="harness-session"),
    ],
)
def test_wait_lease_is_exact_and_excludes_another_wait(
    page_dir, monkeypatch, spawn, identity_names
):
    """The held lease, not a timestamp or pid, is the wait's liveness."""
    # The suite's hook marks (`isolated_session`) are not records this test makes.
    for session in HOOKED_SESSIONS:
        sessions_model.SESSION_RUNTIME.remove(
            cleanup_model.session_file(session, sessions_model.RUNTIME_SUFFIX)
        )
    for name in identity_names:
        monkeypatch.delenv(name, raising=False)
    serving(page_dir, 1)
    # Ownership is acquired explicitly before taking the session wait lease.
    if not identity_names:
        record_claim(page_dir, id="past-session")
        claim_page(page_dir)
    harness = harness_model.session_harness()
    if identity_names:
        lease_path = page_dir / "waiter.lock"
    else:
        assert harness is not None
        lease_path = leases_model.waiter_lease_path(page_dir, harness.session)
    first = spawn(
        [*LEAF_COMMAND, "wait", str(page_dir)],
        stdout=subprocess.PIPE,
        stderr=subprocess.PIPE,
        text=True,
        env=os.environ,
    )
    assert lease_path is not None
    wait_for(
        lambda: leases_model.lock_is_held(lease_path),
        bool,
        failure="the first wait never took its exact lease",
    )

    second = subprocess.run(
        [*LEAF_COMMAND, "wait", str(page_dir)],
        capture_output=True,
        text=True,
        timeout=STATED_TIMEOUT,
        env=os.environ,
        check=False,
    )
    assert second.returncode == 2
    assert "another `leaf wait` is already active" in second.stdout

    # SIGTERM unwinds the wait's application cleanup and releases its kernel lease.
    first.terminate()
    first.communicate(timeout=STATED_TIMEOUT)
    assert lease_path.exists()
    assert not leases_model.lock_is_held(lease_path)


def test_a_sigterm_its_handler_takes_inside_a_finalizer_still_ends_the_wait(
    page_dir, monkeypatch, spawn
):
    """Python discards an exception raised in a weakref callback, as it does one
    raised in `__del__` or a GC callback, so a SIGTERM whose handler runs inside
    one cannot end the wait by raising. A page memory's finalizer joins threads,
    which is where a stopped wait could keep running. The wait still ends with
    SIGTERM's status and releases its lease."""
    for name in harness_model.IDENTITY_VARIABLES:
        monkeypatch.delenv(name, raising=False)
    serving(page_dir, 1)
    waiter = spawn_probe(
        spawn,
        page_dir,
        """\
import signal
import weakref
from leaf.commands import session

def receive_termination():
    signal.raise_signal(signal.SIGTERM)
    # The handler runs at this loop's next bytecode check, inside the callback.
    for _ in range(1000):
        pass

class Collected:
    pass

read_watch_pass = session.read_watch_pass
def pass_after_a_finalizer(*args, **kwargs):
    session.read_watch_pass = read_watch_pass
    weakref.finalize(Collected(), receive_termination)
    return read_watch_pass(*args, **kwargs)
session.read_watch_pass = pass_after_a_finalizer
sys.argv = ["leaf", "wait", os.environ["PAGE"]]
main()
""",
    )
    _out, err = waiter.communicate(timeout=STATED_TIMEOUT)
    assert "Exception ignored" in err and "SystemExit" in err, err
    assert waiter.returncode == 128 + signal.SIGTERM, err
    assert not leases_model.lock_is_held(page_dir / "waiter.lock")


def test_a_stopped_command_finishes_its_cleanup(page_dir, tmp_path, spawn):
    """A harness stops a command by signalling its process group, and the `uv run` that
    started it passes the same SIGTERM on, so a second one arrives while the first is
    being unwound. What the command keeps in the temporary folder still goes."""
    scratch = tmp_path / "scratch"
    scratch.mkdir()
    stopped = spawn_probe(
        spawn,
        page_dir,
        """\
import shutil
import signal
import tempfile

rmtree = shutil.rmtree

def stop():
    signal.raise_signal(signal.SIGTERM)
    # The handler runs at this loop's next bytecode check.
    for _ in range(1000):
        pass

def stopped_again(*args, **kwargs):
    shutil.rmtree = rmtree
    stop()
    rmtree(*args, **kwargs)

@cli_model.cli.command("held")
def held():
    with tempfile.TemporaryDirectory():
        shutil.rmtree = stopped_again
        stop()

sys.argv = ["leaf", "held"]
main()
""",
        TMPDIR=scratch,
    )
    _out, err = stopped.communicate(timeout=STATED_TIMEOUT)
    assert stopped.returncode == 128 + signal.SIGTERM, err
    assert list(scratch.iterdir()) == []


@pytest.mark.parametrize("prepared", [False, True])
def test_a_question_about_a_lease_does_not_turn_its_taker_away(tmp_path, prepared):
    """`lock_is_held` asks with a momentary shared lock, which refuses an exclusive
    one as a lease does. A lease taken while a question is open waits the question
    out; only a lease turns a taker away."""
    path = tmp_path / "lease"
    path.touch()
    with open(path, "rb") as question:
        fcntl.flock(question, fcntl.LOCK_SH)
        assert not leases_model.lock_is_held(path)
        threading.Timer(0.05, fcntl.flock, (question, fcntl.LOCK_UN)).start()
        lease = leases_model.take_lease(
            path, prepare=(lambda held: held.flush()) if prepared else None
        )
    assert lease is not None
    assert leases_model.take_lease(path) is None
    leases_model.release_lease(lease)


def test_a_stable_lock_serializes_waiting_takers_and_retains_its_file(
    tmp_path,
):
    """Every taker coordinates on one stable inode, including across release."""
    path = tmp_path / "purpose.lock"
    entered = threading.Event()
    release = threading.Event()
    attempting = threading.Event()

    def take():
        attempting.set()
        with cleanup_model.flocked(path):
            entered.set()
            assert release.wait(STATED_TIMEOUT)

    taker = threading.Thread(target=take)
    with cleanup_model.flocked(path):
        identity = path.stat()
        taker.start()
        assert attempting.wait(STATED_TIMEOUT), (
            "the taker never attempted the held lock"
        )
        assert not entered.is_set()
    assert entered.wait(STATED_TIMEOUT), (
        "the taker never entered the lock once it was free"
    )
    assert leases_model.lock_is_held(path)
    assert leases_model.take_lease(path) is None
    release.set()
    taker.join(STATED_TIMEOUT)
    assert not taker.is_alive()
    assert os.path.samestat(identity, path.stat())
    assert not leases_model.lock_is_held(path)
    with cleanup_model.flocked(path):
        assert leases_model.lock_is_held(path)


def test_prepared_lease_metadata_precedes_exclusive_liveness(tmp_path):
    """A preparation never pairs a successor's lease with retained old metadata."""
    path = tmp_path / "prepared.lock"
    path.write_bytes(b"old")

    def prepare(held):
        assert not leases_model.lock_is_held(path)
        held.truncate(0)
        held.write(b"new")
        held.flush()
        assert not leases_model.lock_is_held(path)

    lease = leases_model.take_lease(path, prepare=prepare)
    try:
        assert leases_model.lock_is_held(path)
        assert path.read_bytes() == b"new"
    finally:
        leases_model.release_lease(lease)
    assert not leases_model.lock_is_held(path)


def test_a_crashed_lease_holder_releases_the_stable_file_for_a_successor(
    tmp_path, spawn
):
    """Process death releases liveness without deleting the coordination inode."""
    path = tmp_path / "lease"
    holder = spawn(
        [
            sys.executable,
            "-c",
            (
                "from pathlib import Path; import sys; "
                "from leaf.base.leases import take_lease; "
                "lease = take_lease(Path(sys.argv[1])); "
                "assert lease is not None; print('held', flush=True); sys.stdin.read()"
            ),
            str(path),
        ],
        stdin=subprocess.PIPE,
        stdout=subprocess.PIPE,
        stderr=subprocess.PIPE,
        text=True,
    )
    assert holder.stdout.readline() == "held\n"
    identity = path.stat()
    assert leases_model.lock_is_held(path)
    assert leases_model.take_lease(path) is None
    holder.terminate()
    holder.communicate(timeout=STATED_TIMEOUT)
    assert not leases_model.lock_is_held(path)
    assert os.path.samestat(identity, path.stat())
    lease = leases_model.take_lease(path)
    assert lease is not None
    assert leases_model.take_lease(path) is None
    leases_model.release_lease(lease)
    assert not leases_model.lock_is_held(path)
    assert os.path.samestat(identity, path.stat())


def test_a_page_lock_is_its_directory_and_follows_a_page_made_again(
    tmp_path, monkeypatch
):
    """The page lock is the page directory, so it leaves nothing in the state home
    and ends with the page. A taker that waited on a directory deleted and made
    again at the same path locks the new one, so it excludes the next taker; a
    page gone for good raises."""
    page = tmp_path / "page"
    assert CliRunner().invoke(cli_model.cli, ["page", "init", str(page)]).exit_code == 0
    assert not (cleanup_model.state_home() / "page-locks").exists()

    entered = threading.Event()
    release = threading.Event()
    requested = lock_contention(monkeypatch, page, by="page-taker")

    def take():
        with leases_model.page_locked(page):
            entered.set()
            assert release.wait(STATED_TIMEOUT), (
                "the replacement lock was never released"
            )

    taker = threading.Thread(target=take, name="page-taker")
    try:
        with leases_model.page_locked(page):
            taker.start()
            assert requested.wait(STATED_TIMEOUT), (
                "the taker never opened the old directory"
            )
            shutil.rmtree(page)
            page.mkdir()
        assert entered.wait(STATED_TIMEOUT), (
            "the taker never locked the replacement directory"
        )
        fd = os.open(page, os.O_RDONLY)
        try:
            with pytest.raises(BlockingIOError):
                fcntl.flock(fd, fcntl.LOCK_EX | fcntl.LOCK_NB)
        finally:
            os.close(fd)
    finally:
        release.set()
        taker.join(STATED_TIMEOUT)
    assert not taker.is_alive(), "the taker retained the replacement directory lock"

    page.rmdir()
    with pytest.raises(FileNotFoundError), leases_model.page_locked(page):
        pass


def test_a_new_claim_cannot_borrow_the_previous_sessions_wait_lease(
    page_dir, monkeypatch
):
    monkeypatch.setenv("CLAUDE_CODE_SESSION_ID", "first")
    monkeypatch.setenv("CLAUDE_PID", str(os.getpid()))
    claim_page(page_dir)
    first = harness_model.session_harness()
    claim_record_8 = service_model.page_claim(page_dir)
    assert claim_record_8 is not None
    first_turn = claim_record_8["turn"]
    assert first is not None
    lease_path_2 = leases_model.waiter_lease_path(page_dir, first.session)
    assert lease_path_2 is not None
    assert first is not None
    lease = leases_model.take_wait_lease(lease_path_2)
    assert lease and page_state(page_dir)["listening"]

    claim_page(page_dir)
    claim_record_9 = service_model.page_claim(page_dir)
    assert claim_record_9 is not None
    assert claim_record_9["turn"] == first_turn
    assert page_state(page_dir)["listening"]

    monkeypatch.setenv("CLAUDE_CODE_SESSION_ID", "replacement")
    claim_page(page_dir)
    claim_record_10 = service_model.page_claim(page_dir)
    assert claim_record_10 is not None
    assert claim_record_10["turn"] != first_turn
    assert not page_state(page_dir)["listening"]
    leases_model.release_lease(lease)


def test_page_claim_takes_a_page_without_watching_it(page_dir, monkeypatch):
    """A Claude Code session picks up a page another session served by claiming
    it, and Leaf's background Stop hook watches the page from the end of the turn: a
    `leaf wait` there would hold the lease that watch needs."""
    monkeypatch.setenv("CLAUDE_CODE_SESSION_ID", "s7")
    monkeypatch.setenv("CLAUDE_PID", str(os.getpid()))
    record_claim(page_dir, id="s2")
    result = CliRunner().invoke(cli_model.cli, ["page", "claim", str(page_dir)])
    assert result.exit_code == 0, result.output
    assert transaction_model.held_pages("s7") == [page_dir.resolve()]
    assert not leases_model.wait_is_live(page_dir, "s7")


def test_page_release_drops_own_claim_and_refuses_foreign_holder(page_dir, monkeypatch):
    """`leaf page release` drops this session's claim, is a no-op once unclaimed,
    and refuses while another session holds the page."""
    monkeypatch.setenv("CLAUDE_CODE_SESSION_ID", "s-owner")
    monkeypatch.setenv("CLAUDE_PID", str(os.getpid()))
    record_claim(page_dir, id="s-owner")
    assert transaction_model.held_pages("s-owner") == [page_dir.resolve()]

    released = CliRunner().invoke(cli_model.cli, ["page", "release", str(page_dir)])
    assert released.exit_code == 0, released.output
    assert json.loads(released.output) == {"session": "s-owner"}
    assert transaction_model.held_pages("s-owner") == []

    again = CliRunner().invoke(cli_model.cli, ["page", "release", str(page_dir)])
    assert again.exit_code == 0, again.output
    assert json.loads(again.output) == {"session": None}

    record_claim(page_dir, id="s-owner")
    write_handover(page_dir)
    append_carried_log_record(
        page_dir,
        {
            "kind": "comment",
            "author": "user",
            "revision": 1,
            "text": "Wait, one more thing.",
        },
    )
    with_work = CliRunner().invoke(cli_model.cli, ["page", "release", str(page_dir)])
    assert with_work.exit_code == 0, with_work.output
    body = json.loads(with_work.output)
    assert body["session"] == "s-owner"
    assert [f["code"] for f in body["findings"]] == ["page-released-with-work"]
    assert "1 unacknowledged event" in body["findings"][0]["text"]
    assert f"leaf page claim {page_dir}" in body["findings"][0]["text"]
    assert transaction_model.held_pages("s-owner") == []
    assert page_state(page_dir)["activity"]["presence"] == "gone"

    record_claim(page_dir, id="s-other")
    monkeypatch.setenv("CLAUDE_CODE_SESSION_ID", "s-intruder")
    refused_other = CliRunner().invoke(
        cli_model.cli, ["page", "release", str(page_dir)]
    )
    assert refused_other.exit_code != 0
    assert "s-other" in refused_other.output
    assert transaction_model.held_pages("s-other") == [page_dir.resolve()]

    for name in harness_model.IDENTITY_VARIABLES:
        monkeypatch.delenv(name, raising=False)
    refused_bare = CliRunner().invoke(cli_model.cli, ["page", "release", str(page_dir)])
    assert refused_bare.exit_code != 0
    assert "s-other" in refused_bare.output


def test_page_close_drops_own_claim_and_refuses_foreign_holder(page_dir, monkeypatch):
    """`leaf page close` drops this session's claim once nothing is owed,
    leaving the page unconnected (`presence == 'gone'`), and refuses while
    another live session holds the page."""
    monkeypatch.setenv("CLAUDE_CODE_SESSION_ID", "s-owner")
    monkeypatch.setenv("CLAUDE_PID", str(os.getpid()))
    record_claim(page_dir, id="s-owner")
    working(page_dir, "wrapping up")
    end_work(page_dir)
    write_handover(page_dir)
    assert transaction_model.held_pages("s-owner") == [page_dir.resolve()]

    closed = CliRunner().invoke(cli_model.cli, ["page", "close", str(page_dir)])
    assert closed.exit_code == 0, closed.output
    assert json.loads(closed.output) == {"session": "s-owner"}
    assert transaction_model.held_pages("s-owner") == []
    assert page_state(page_dir)["activity"]["presence"] == "gone"

    record_claim(page_dir, id="s-other")
    monkeypatch.setenv("CLAUDE_CODE_SESSION_ID", "s-intruder")
    refused = CliRunner().invoke(cli_model.cli, ["page", "close", str(page_dir)])
    assert refused.exit_code != 0
    assert "s-other" in refused.output
    assert transaction_model.held_pages("s-other") == [page_dir.resolve()]


def test_second_claim_requires_alongside_and_names_held_pages(
    page_dir, initialized_page, tmp_path, monkeypatch
):
    """`leaf server start` and `leaf page claim` refuse to claim a page while
    this session holds another, unless `--alongside` is passed: the refusal
    names each held page, `leaf page close` and `--alongside`, plus
    `--lifetime persistent` for `server start`."""
    from leaf.pages import hosting as hosting_model

    second = initialized_page(tmp_path / "second", (), reading=False)
    third = initialized_page(tmp_path / "third", (), reading=False)

    started_calls: list[tuple[Path, bool]] = []

    @contextlib.contextmanager
    def fake_starting(directory, _host, persistent, **_kwargs):
        started_calls.append((directory.resolve(), persistent))
        yield hosting_model.PageStart("http://127.0.0.1:1/", None, directory, True)

    monkeypatch.setattr(hosting_model, "_starting_server", fake_starting)
    monkeypatch.setenv("CLAUDE_CODE_SESSION_ID", "s-one")
    monkeypatch.setenv("CLAUDE_PID", str(os.getpid()))
    runner = CliRunner()

    first = runner.invoke(cli_model.cli, ["page", "claim", str(page_dir)])
    assert first.exit_code == 0, first.output

    # Second `page claim` refuses without `--alongside` and offers close + --alongside.
    refused_claim = runner.invoke(cli_model.cli, ["page", "claim", str(second)])
    assert refused_claim.exit_code != 0
    assert str(page_dir.resolve()) in refused_claim.output
    assert "leaf page close <page>" in refused_claim.output
    assert "--alongside" in refused_claim.output
    assert "--lifetime persistent" not in refused_claim.output
    assert transaction_model.held_pages("s-one") == [page_dir.resolve()]

    # Second `server start` refuses before starting and also offers persistent.
    refused_start = runner.invoke(cli_model.cli, ["server", "start", str(second)])
    assert refused_start.exit_code != 0
    assert str(page_dir.resolve()) in refused_start.output
    assert "leaf page close <page>" in refused_start.output
    assert "--alongside" in refused_start.output
    assert "--lifetime persistent" in refused_start.output
    assert started_calls == []

    # `--lifetime persistent` and `--alongside` both pass the gate on `server start`.
    persistent = runner.invoke(
        cli_model.cli, ["server", "start", "--lifetime", "persistent", str(second)]
    )
    assert persistent.exit_code == 0, persistent.output
    alongside_start = runner.invoke(
        cli_model.cli, ["server", "start", "--alongside", str(second)]
    )
    assert alongside_start.exit_code == 0, alongside_start.output
    assert started_calls == [(second.resolve(), True), (second.resolve(), False)]

    # `--alongside` claims the second page on `page claim`.
    claimed_second = runner.invoke(
        cli_model.cli, ["page", "claim", "--alongside", str(second)]
    )
    assert claimed_second.exit_code == 0, claimed_second.output
    assert transaction_model.held_pages("s-one") == sorted(
        [page_dir.resolve(), second.resolve()], key=str
    )

    # Re-claiming or re-starting an already-held page needs no `--alongside`, even with siblings.
    assert runner.invoke(cli_model.cli, ["page", "claim", str(page_dir)]).exit_code == 0
    assert (
        runner.invoke(cli_model.cli, ["server", "start", str(page_dir)]).exit_code == 0
    )

    # With multiple held pages, a third unflagged claim names all of them.
    refused_third = runner.invoke(cli_model.cli, ["page", "claim", str(third)])
    assert refused_third.exit_code != 0
    assert str(page_dir.resolve()) in refused_third.output
    assert str(second.resolve()) in refused_third.output

    # Another session holding nothing is unaffected by `s-one`'s claims.
    monkeypatch.setenv("CLAUDE_CODE_SESSION_ID", "s-two")
    other = runner.invoke(cli_model.cli, ["page", "claim", str(third)])
    assert other.exit_code == 0, other.output


def test_a_background_job_no_worker_hosts_is_resumed_with_its_input(
    tmp_path, monkeypatch, dead_pid
):
    """A background job's daemon retires its worker about an hour after the job
    goes idle, taking the socket and the Stop hook's watch with it, while the job
    still holds its pages. Input after that reaches it only by resuming the job:
    `claude --bg --resume` claims a fresh worker for the same session and runs the
    message there as its prompt. A job a live worker still hosts is not resumed,
    since the same command would start a copy of it."""
    config = tmp_path / "claude"
    (config / "sessions").mkdir(parents=True)
    monkeypatch.setenv("CLAUDE_CONFIG_DIR", str(config))
    bin_dir, argv = tmp_path / "bin", tmp_path / "argv"
    bin_dir.mkdir()
    (bin_dir / "claude").write_text(f'#!/bin/sh\nprintf "%s\\n" "$@" > {argv}\n')
    (bin_dir / "claude").chmod(0o755)
    monkeypatch.setenv("PATH", f"{bin_dir}{os.pathsep}{os.environ['PATH']}")
    page = tmp_path / "page"
    job = claude_code_model.ClaudeCodeHarness(
        session="s9", agent="Claude", job=str(tmp_path / "job")
    )

    # The retired worker's record outlives it; its pid does not.
    record = config / "sessions" / f"{dead_pid}.json"
    cleanup_model.write_json(
        record, {"pid": dead_pid, "sessionId": "s9", "messagingSocketPath": "/gone"}
    )
    title = "Leaf: new input"
    assert job.nudge(
        lambda: f"{page} has new input. The user chose “Merge the pull request”",
        title=title,
    )
    wait_for(argv.exists, bool, failure="the job was never resumed")
    wait_for(
        lambda: len(argv.read_text().splitlines()),
        lambda n: n == 4,
        failure="the resume's arguments never arrived",
    )
    assert argv.read_text().splitlines() == [
        "--bg",
        "--resume",
        "s9",
        f"{page} has new input. The user chose “Merge the pull request”",
    ]

    # A job whose worker still runs is not resumed, socket or none.
    argv.unlink()
    cleanup_model.write_json(
        record, {"pid": os.getpid(), "sessionId": "s9", "messagingSocketPath": "/gone"}
    )
    assert not job.nudge(lambda: "", title=title)
    record.unlink()
    assert not claude_code_model.ClaudeCodeHarness(session="s9", agent="Claude").nudge(
        lambda: "", title=title
    )
    assert not argv.exists()


def test_a_claim_naming_a_harness_this_leaf_doesnt_know_still_names_its_session(
    tmp_path, monkeypatch, capsys
):
    """A claim naming a harness this Leaf doesn't know, as a later Leaf may write,
    still names its session's claim, which that session's hooks here can't act
    through."""
    monkeypatch.setenv("CLAUDE_CODE_SESSION_ID", "s8")
    monkeypatch.setenv("CLAUDE_PID", str(os.getpid()))
    sessions_model.record_hook_seen("s8")  # its harness runs Leaf's hooks
    stale = tmp_path / "held-preview"
    assert (
        CliRunner().invoke(cli_model.cli, ["page", "init", str(stale)]).exit_code == 0
    )
    claim_page(stale)
    claim = service_model.page_claim(stale)
    assert claim is not None

    cleanup_model.write_json(
        claims_model.CLAIM.file(claims_model.claim_path(stale)),
        claims_model.CLAIM.stored(
            {**claim, "harness": "some-harness-a-later-leaf-named"}
        ),
    )
    hooks_model.cmd_hook("claude-code", {"hook_event_name": "Stop", "session_id": "s8"})
    assert str(stale) not in capsys.readouterr().out
    stale_claim = service_model.page_claim(stale)
    assert stale_claim is not None and stale_claim["id"] == "s8"


def test_a_claim_is_active_while_the_lifetime_it_names_holds(
    tmp_path, monkeypatch, dead_pid, native_codex_chat
):
    """One reading of what makes a claim active, and every hook comes through it.

    The claims this writes have to go to a relocated home. A record left in a shared
    directory outlives the run that made it, and a constant id in one is a name every
    run answers to: written into the developer's own `~/.local/state/leaf/claims`, one
    unreleased claim per run under this same id collects with nothing ever sweeping
    them, until one of their pids comes round again on a live process and the rule below
    reads as true for a claim no run of this test made. `isolated_session` supplies the
    home.
    """
    page = tmp_path / "page"
    page.mkdir()
    record_claim(page, id="guarded")
    assert service_model.claim_is_active(service_model.page_claim(page))
    sessions_model.end_session("guarded")
    assert not service_model.claim_is_active(service_model.page_claim(page))
    record_claim(page, id="guarded", pid=dead_pid)
    assert not service_model.claim_is_active(service_model.page_claim(page))

    # A background job's claim names the job's record and no process at all, so the
    # pid the environment states — dead here — is nothing to this user. Claimed
    # through the real door, which asks for an initialized page.
    (page / "events.jsonl").write_bytes(b"")
    job = tmp_path / "job"
    job.mkdir()
    cleanup_model.write_json(job / "state.json", {"sessionId": "guarded"})
    monkeypatch.setenv("CLAUDE_CODE_SESSION_ID", "guarded")
    monkeypatch.setenv("CLAUDE_PID", str(dead_pid))
    monkeypatch.setenv("CLAUDE_JOB_DIR", str(job))
    claim_page(page)
    value = service_model.page_claim(page)
    assert value is not None
    assert "pid" not in value
    assert service_model.claim_is_active(service_model.page_claim(page))
    # Deleting the job takes its record; the directory can stay behind empty.
    (job / "state.json").unlink()
    assert not service_model.claim_is_active(service_model.page_claim(page))

    # Desktop ownership follows the persisted native chat, independently of page
    # freshness. Missing or archived/deleted native sources own no page.
    chat = tmp_path / "chat"
    chat.mkdir()
    source = native_codex_chat("multiplexed")
    record_claim(chat, id="multiplexed", harness="codex", chat=True)
    claim = service_model.page_claim(chat)
    assert claim is not None
    assert "pid" not in claim
    assert service_model.claim_is_active(claim)
    source.rename(source.with_suffix(".archived"))
    assert not service_model.claim_is_active(service_model.page_claim(chat))
    (chat / "events.jsonl").write_bytes(b"")
    assert not service_model.claim_is_active(service_model.page_claim(chat))

    # A dead claim answers for its own page and no more: the session's other
    # records are still walked, and the live one is still the session's page.
    other = tmp_path / "other"
    other.mkdir()
    (other / "events.jsonl").write_bytes(b"")
    record_claim(other, id="other-guarded")
    assert transaction_model.held_pages("guarded") == []
    assert transaction_model.held_pages("other-guarded") == [other.resolve()]


@pytest.mark.parametrize("evidence", ["missing", "deleted", "other-chat"])
def test_desktop_start_requires_its_validated_native_chat(
    tmp_path, under_codex, codex_env, native_codex_chat, evidence
):
    """Unsupported or absent native evidence cannot mint perpetual ownership."""
    sid = "desktop-no-source"
    if evidence == "deleted":
        native_codex_chat(sid).unlink()
    elif evidence == "other-chat":
        other = native_codex_chat("another-chat")
        from leaf.commands.hooks import cmd_hook

        cmd_hook(
            "codex",
            {
                "hook_event_name": "UserPromptSubmit",
                "session_id": sid,
                "transcript_path": str(other),
            },
        )
    page = tmp_path / "page"
    subprocess.run([*LEAF_COMMAND, "page", "init", page], env=codex_env, check=True)
    task = under_codex(
        shlex.join([*LEAF_COMMAND, "server", "start", str(page)]),
        codex_env | {"CODEX_THREAD_ID": sid},
        app_server=True,
        stdout=subprocess.PIPE,
        stderr=subprocess.PIPE,
        text=True,
    )
    output, errors = task.communicate(timeout=STATED_TIMEOUT)
    assert task.returncode != 0, output + errors
    assert "validated native transcript is unavailable" in output
    assert "Codex hooks enabled" in output
    assert service_model.page_claim(page) is None


@pytest.mark.parametrize("source", ["live", "archived", "wrong-chat", "ended-cli"])
def test_desktop_claim_discovers_its_native_chat_without_hooks(
    page_dir, tmp_path, monkeypatch, source
):
    sid = "desktop-no-hook"
    monkeypatch.setenv("CODEX_HOME", str(tmp_path))
    monkeypatch.setattr(codex_model.CodexHarness, "process_pid", lambda _: os.getpid())
    folder = "archived_sessions" if source == "archived" else "sessions/2026/12/03"
    rollout = tmp_path / folder / f"rollout-2026-12-03T12-00-00-{sid}.jsonl"
    rollout.parent.mkdir(parents=True)
    native_sid = "another-chat" if source == "wrong-chat" else sid
    rollout.write_text(
        json.dumps({"type": "session_meta", "payload": {"id": native_sid}}) + "\n"
    )
    harness = codex_model.CodexHarness(sid, "Codex")
    if source == "ended-cli":
        monkeypatch.setattr(codex_model, "process_argv", lambda _: ["codex"])
        with transaction_model.PageTransaction(page_dir) as page:
            page.take_claim(harness)
        sessions_model.end_session(sid)
    monkeypatch.setattr(codex_model, "process_argv", lambda _: ["codex", "app-server"])
    with transaction_model.PageTransaction(page_dir) as page:
        if source in ("archived", "wrong-chat"):
            with pytest.raises(Refused, match="validated native transcript"):
                page.take_claim(harness)
            return
        page.take_claim(harness)
    assert service_model.claim_is_active(service_model.page_claim(page_dir))
    rollout.unlink()
    assert not service_model.claim_is_active(service_model.page_claim(page_dir))


def test_a_claim_outlives_a_protocol_bump_that_leaves_its_shape_alone(
    tmp_path, monkeypatch
):
    """A Leaf updated across a protocol bump still reads the claims and session
    records written before it, so a session keeps watching its page through the
    update. Each record's format numbers its own shape, which a bump leaves alone
    (`state.Record`)."""
    page = tmp_path / "page"
    page.mkdir()
    record_claim(page)
    events = cleanup_model.kernel_registry()["$events"]
    monkeypatch.setitem(events, "protocol", events["protocol"] + 1)
    assert service_model.claim_is_active(service_model.page_claim(page))


def test_a_claude_code_session_without_its_process_is_refused_by_name(monkeypatch):
    """A shell that names a Claude Code session but not its process, as
    `env -u CLAUDE_PID` leaves one, can't say how long the session lives, so taking
    its lifetime is refused, naming the variable that is missing."""
    monkeypatch.delenv("CLAUDE_PID")
    harness = harness_model.session_harness()
    assert harness is not None
    with pytest.raises(Refused, match="CLAUDE_PID is unset"):
        harness.owner()
