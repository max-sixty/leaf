"""The Codex adapter as a process: offering a page's input through `codex queue`, what
its turns then read and answer, and the adapter's own lifetime."""

import json
import os
import select
import shlex
import shutil
import subprocess
import sys
from pathlib import Path
from urllib.parse import urlsplit
from xml.etree import ElementTree

import pytest
from conftest import CLAUDE_IDENTITY, LEAF_COMMAND
from interact_support import (
    CLAIM_WITHOUT_ADAPTER,
    PAGE,
    PLUGIN_ROOT,
    SERVE_WITHOUT_ADAPTER,
    STATED_TIMEOUT,
    acknowledged_through,
    activity_reading,
    append_carried_log_record,
    available_loopback_port,
    drop_claim,
    fetch,
    fixture_service,
    owed_answers,
    page_state,
    playing_starter,
    read_record,
    record_claim,
    release_codex_command,
    release_held,
    spawn_probe,
    stamp,
    vendored_at_another_protocol,
    wait_for,
    working,
    write_record,
)
from leaf_support import (
    flocked,
    init_page,
    read_events,
    read_json,
    run_leaf,
    state_home,
    stop_page,
)

from leaf.agents import codex as codex_model
from leaf.agents import codex_adapter as codex_adapter_model
from leaf.agents import delivery as delivery_model
from leaf.agents import thread as thread_model
from leaf.agents.presence import read_work
from leaf.base import harness as harness_model
from leaf.base import leases as leases_model
from leaf.base import server as server_model
from leaf.base import service as service_model
from leaf.base import sessions as sessions_model
from leaf.base.harnesses import codex as codex_harness_model
from leaf.base.refusals import Refused
from leaf.commands import codex_run as codex_run_model
from leaf.commands import hooks as hooks_model
from leaf.pages import hosting as hosting_model
from leaf.records import transaction as transaction_model

CODEX_TASK = codex_harness_model.CodexHarness(session="codex-thread", agent="Codex")


def codex_start_announcement(process) -> str:
    """Wait for committed CLI output before transferring the fake harness lifetime."""
    assert select.select([process.stdout], [], [], 30)[0], (
        "Codex start did not report completion"
    )
    line = process.stdout.readline()
    assert json.loads(line)["session"] == "codex-thread"
    return line


def fake_codex_cli(tmp_path: Path) -> tuple[Path, Path]:
    """A process-boundary `codex queue` implementation for adapter tests."""
    program = tmp_path / "codex"
    log = tmp_path / "fake-codex.jsonl"
    program.write_text(
        f"""#!{sys.executable}
import json
import os
import sys

log = os.environ["FAKE_CODEX_LOG"]
arguments = sys.argv[1:]
with open(log, "a", encoding="utf-8") as stream:
    stream.write(json.dumps(arguments, separators=(",", ":")) + "\\n")
if arguments == ["queue", "--help"]:
    print("Queue a message for an existing session")
    sys.exit(0)
if arguments[:1] != ["queue"]:
    print("unsupported command", file=sys.stderr)
    sys.exit(2)
expected_cwd = os.environ.get("FAKE_CODEX_EXPECT_CWD")
if expected_cwd and os.getcwd() != expected_cwd:
    print(f"unexpected cwd: {{os.getcwd()}}", file=sys.stderr)
    sys.exit(1)
failure = os.environ.get("FAKE_CODEX_QUEUE_FAILURE_ONCE")
if failure and not os.path.exists(failure):
    with open(failure, "w", encoding="utf-8") as failed:
        failed.write("accepted, response lost")
    print("queue response lost", file=sys.stderr)
    sys.exit(1)
print("queued")
"""
    )
    program.chmod(0o755)
    return program, log


def claim_command(page, program):
    """Select the external Codex executable as a real shell does."""
    return [
        "env",
        f"PATH={program.parent}{os.pathsep}{os.environ['PATH']}",
        *LEAF_COMMAND,
        "page",
        "claim",
        str(page),
    ]


def adapter_log(session_id: str) -> str:
    return codex_adapter_model.adapter_log_path(session_id).read_text(encoding="utf-8")


def spawn_codex_adapter(spawn, program, **options) -> subprocess.Popen:
    """Run `leaf codex run` as `leaf page claim` does, and return the adapter once it
    holds its leases."""
    with playing_starter() as (answer, starter):
        adapter = spawn(
            [
                *LEAF_COMMAND,
                "codex",
                "run",
                "--codex-path",
                str(program),
                "--harness",
                harness_model.harness_argument(CODEX_TASK),
                "--starter",
                *map(str, starter),
            ],
            pass_fds=starter,
            **options,
        )
        assert json.loads(answer.readline()) == {}
    return adapter


def queued_inputs(page: Path) -> set[str]:
    """The inputs the page says Codex's queue took."""
    return {
        event_id
        for event in read_events(page)
        if event["kind"] == "pickup" and event["phase"] == "queued"
        for event_id in event["events"]
    }


def _queued_pointer(prompt: str) -> ElementTree.Element:
    """The entire user-visible ping is one line of Leaf XML."""
    opening, line, closing = prompt.splitlines()
    assert (opening, closing) == ("```xml", "```")
    pointer = ElementTree.fromstring(line)
    assert pointer.tag == "leaf-delivery"
    return pointer


def test_codex_delivery_outlives_the_starting_command_and_acknowledges(
    codex_claimed_page, under_codex, codex_env, tmp_path, capsys
):
    """Its first queue call fails after Codex may have taken the message, so the
    adapter offers the same delivery again before going on to the later ones."""
    page = codex_claimed_page
    program, log = fake_codex_cli(tmp_path)
    hosting_model.handoff_page(page)
    environment = codex_env | {
        "CODEX_THREAD_ID": "codex-thread",
        "FAKE_CODEX_LOG": str(log),
        "FAKE_CODEX_EXPECT_CWD": str(state_home()),
        "FAKE_CODEX_QUEUE_FAILURE_ONCE": str(tmp_path / "uncertain-queue-response"),
    }
    finished = tmp_path / "codex-start-finished"
    started = under_codex(
        shlex.join(claim_command(page, program)),
        environment,
        finished=finished,
        stdout=subprocess.PIPE,
        stderr=subprocess.PIPE,
        text=True,
    )
    # The fake Codex wrapper models one shell command, while a real task's Codex
    # ancestor remains alive. Keep that already-proven lifetime in place so this
    # test can isolate the adapter after its starting shell is gone.
    # Transfer the claim while that ancestor is still alive.
    wait_for(
        lambda: codex_adapter_model.adapter_is_live("codex-thread"),
        bool,
        failure="the Codex adapter did not start",
    )
    announcement = codex_start_announcement(started)
    claim = service_model.page_claim(page)
    before_release = sessions_model.session_record("codex-thread")
    release_codex_command(page, started, finished)
    after_release = sessions_model.session_record("codex-thread")
    claim_record = service_model.page_claim(page)
    assert claim_record is not None
    assert claim is not None
    assert claim_record["generation"] == claim["generation"]
    assert after_release is not None
    assert before_release is not None
    assert after_release["generation"] == before_release["generation"]
    assert after_release["turn"] == before_release["turn"]
    out, err = started.communicate(timeout=STATED_TIMEOUT)
    out = announcement + out
    assert started.returncode == 0, f"{out}{err}"
    assert json.loads(out)["session"] == "codex-thread"
    try:
        wait_for(
            lambda: (
                codex_adapter_model.adapter_is_live("codex-thread"),
                page_state(page)["listening"],
            ),
            all,
            failure="the Codex adapter did not become live and listening",
        )

        claim_record_2 = service_model.page_claim(page)
        assert claim_record_2 is not None
        assert claim_record_2["turn_closed"] is None
        append_carried_log_record(
            page, {"kind": "comment", "author": "user", "text": "hello adapter"}
        )
        comments = [read_events(page)[-1]]
        wait_for(
            lambda: queued_inputs(page),
            lambda queued: comments[0]["id"] in queued,
            failure=lambda: (
                "the page never said the queue took its comment: "
                f"log={adapter_log('codex-thread')!r}"
            ),
        )

        sessions_model.close_session_turn("codex-thread")
        queued_pointer = next(
            json.loads(line)
            for line in log.read_text().splitlines()
            if "--thread" in line
        )
        prompt = queued_pointer[queued_pointer.index("--message") + 1]
        hooks_model.cmd_hook(
            "codex",
            {
                "hook_event_name": "UserPromptSubmit",
                "session_id": "codex-thread",
                "prompt": prompt,
            },
        )
        assert capsys.readouterr().out == ""
        # The queue's turn opens on the pointer, which the prompt hook leaves
        # unnamed: until the turn reads it, the update reads as queued,
        # not seen, and holds no turn.
        assert [(item["state"], item["taken_in"]) for item in owed_answers(page)] == [
            ("waiting", False)
        ]
        with pytest.MonkeyPatch.context() as within_task:
            for name in CLAUDE_IDENTITY:
                within_task.delenv(name, raising=False)
            within_task.setenv("CODEX_THREAD_ID", "codex-thread")
            pointer = _queued_pointer(prompt)
            run_leaf(*pointer.attrib["operation"].split(), pointer.attrib["id"])
        capsys.readouterr()
        assert [(item["state"], item["taken_in"]) for item in owed_answers(page)] == [
            ("waiting", True)
        ]
        hooks_model.cmd_hook(
            "codex", {"hook_event_name": "Stop", "session_id": "codex-thread"}
        )
        reason = json.loads(capsys.readouterr().out)["reason"]
        assert "1 acknowledged user update with no answer" in reason

        # The blocked Stop kept this turn running. Answer the update and let the
        # turn end before testing that a later delivery starts on the same adapter.
        def answer(comment, text):
            response = next(
                key
                for key, expected in read_work(
                    page, read_events(page)
                ).answer_by_input.items()
                if expected["kind"] == "reply" and expected["parent"] == comment["id"]
            )
            thread_model.post_reply(page, {"responds": response}, text)

        answer(comments[0], "The prototype is ready.")
        hooks_model.cmd_hook(
            "codex", {"hook_event_name": "Stop", "session_id": "codex-thread"}
        )
        assert capsys.readouterr().out == ""

        for text in ("second click", "third click"):
            append_carried_log_record(
                page, {"kind": "comment", "author": "user", "text": text}
            )
            comments.append(read_events(page)[-1])
        wait_for(
            lambda: queued_inputs(page),
            lambda queued: {comment["id"] for comment in comments} <= queued,
            failure="the page never said the queue took the later comments",
        )

        calls = [json.loads(line) for line in log.read_text().splitlines()]
        assert calls[0] == ["queue", "--help"]
        queued = [call for call in calls if "--thread" in call]
        prompts = [call[call.index("--message") + 1] for call in queued]
        # The first comment goes twice, since its first queue call failed after
        # Codex may have taken it; the later comments follow in one delivery or
        # two, as the adapter's passes found them, and the last carries both.
        payloads = [
            delivery_model.read_delivery(_queued_pointer(prompt).attrib["id"])
            for prompt in prompts
        ]
        for payload in payloads:
            assert all(
                set(batch) == {"page", "threads", "handling", "events"}
                for batch in payload["batches"]
            )
        carried = [
            [event["id"] for batch in payload["batches"] for event in batch["events"]]
            for payload in payloads
        ]
        asked, *later = (comment["id"] for comment in comments)
        assert carried[:2] == [[asked], [asked]]
        assert carried[2:] in ([later], [later[:1], later])
        assert codex_adapter_model.adapter_is_live("codex-thread")

        for comment in comments[1:]:
            answer(comment, "received")
        drop_claim(page)
    finally:
        sessions_model.end_session("codex-thread")

    wait_for(
        lambda: codex_adapter_model.adapter_is_live("codex-thread"),
        lambda live: not live,
        failure="the Codex adapter stayed live after finishing its deliveries",
    )


def test_a_resumed_codex_session_has_its_page_back_at_its_next_prompt(
    page_dir, monkeypatch, capsys, sessionless, codex_queue
):
    """Codex names the session in a hook's payload and never in its environment, so
    the delivery process the prompt starts can't take it from there."""
    record_claim(page_dir, "codex", id="codex-thread")
    fixture_service(page_dir, available_loopback_port(), "session")
    sessions_model.end_harness_instance("codex-thread")
    monkeypatch.setattr(
        codex_harness_model.CodexHarness, "process_pid", lambda _: os.getpid()
    )
    for name, value in codex_queue.items():
        monkeypatch.setenv(name, value)
    prompt = {"hook_event_name": "UserPromptSubmit", "session_id": "codex-thread"}
    try:
        hooks_model.cmd_hook("codex", prompt)
        assert capsys.readouterr().out == ""
        assert server_model.running_server(page_dir) is not None
        assert codex_adapter_model.adapter_is_live("codex-thread")
    finally:
        sessions_model.end_session("codex-thread")
    wait_for(
        lambda: codex_adapter_model.adapter_is_live("codex-thread"),
        lambda live: not live,
        failure="the delivery process outlived the resumed session",
    )


def test_adding_a_page_cannot_race_the_codex_adapter_exit(
    codex_claimed_page, under_codex, codex_env, tmp_path, spawn
):
    first = codex_claimed_page
    second = tmp_path / "second-page"
    program, log = fake_codex_cli(tmp_path)
    environment = codex_env | {
        "CODEX_THREAD_ID": "codex-thread",
        "FAKE_CODEX_LOG": str(log),
    }
    hosting_model.handoff_page(first)
    start_lock = codex_adapter_model.adapter_start_lock_path("codex-thread")
    read_gate = tmp_path / "adapter-read-gate"
    os.mkfifo(read_gate)
    reading = tmp_path / "adapter-reading"
    marker = tmp_path / "adapter-final-recheck"
    probe = """\
from leaf.base.harness import session_harness
from leaf.commands import codex_run as codex_run_model

native_pass = codex_run_model.adapter_pass
native_flocked = codex_run_model.flocked
finishing = False

def observed_pass(*args, **kwargs):
    global finishing
    reading = Path(os.environ["READING"])
    if not reading.exists():
        reading.write_text("reading", encoding="utf-8")
        with open(os.environ["READ_GATE"], "rb") as gate:
            gate.read(1)
        finishing = True
    return native_pass(*args, **kwargs)

@contextlib.contextmanager
def observed_flocked(path, **kwargs):
    if finishing and Path(path).resolve() == Path(os.environ["START_LOCK"]).resolve():
        Path(os.environ["MARKER"]).write_text("requested", encoding="utf-8")
    with native_flocked(path, **kwargs) as stream:
        yield stream

codex_run_model.adapter_pass = observed_pass
codex_run_model.flocked = observed_flocked
raise SystemExit(
    codex_run_model.run_adapter(session_harness(), os.environ["CODEX_PATH"])
)
"""
    adapter = spawn_probe(
        spawn,
        first,
        probe,
        CLAUDE_CODE_SESSION_ID="",
        CLAUDE_PID="",
        CLAUDE_JOB_DIR="",
        CODEX_THREAD_ID="codex-thread",
        CODEX_PATH=program,
        START_LOCK=start_lock,
        READ_GATE=read_gate,
        READING=reading,
        MARKER=marker,
        FAKE_CODEX_LOG=log,
    )
    wait_for(
        lambda: (
            codex_adapter_model.adapter_is_live("codex-thread"),
            page_state(first)["listening"],
            reading.exists(),
        ),
        all,
        failure="the first adapter did not begin its page read",
    )

    subprocess.run([*LEAF_COMMAND, "page", "init", second], check=True)
    persistent = subprocess.run(
        [*LEAF_COMMAND, "server", "start", second, "--lifetime", "persistent"],
        capture_output=True,
        text=True,
        check=True,
    )
    assert json.loads(persistent.stdout)["url"].startswith("http://127.0.0.1:")
    hosting_model.handoff_page(second)
    starter = None
    finished = tmp_path / "second-start-finished"
    starter_ready = tmp_path / "second-start-lock"
    start_program = """\
import contextlib, json, os, sys
from pathlib import Path
from leaf.agents import codex_adapter
from leaf.pages.hosting import cmd_claim
native_flocked = codex_adapter.flocked_for_start
@contextlib.contextmanager
def observed_flocked(path, **options):
    if Path(path).resolve() == Path(sys.argv[3]).resolve():
        Path(sys.argv[4]).write_text("requested")
    with native_flocked(path, **options) as held:
        yield held
codex_adapter.flocked_for_start = observed_flocked
os.environ["PATH"] = str(Path(sys.argv[2]).parent) + os.pathsep + os.environ["PATH"]
print(json.dumps(cmd_claim(Path(sys.argv[1]))), flush=True)
"""
    try:
        with flocked(start_lock):
            drop_claim(first)
            with open(read_gate, "wb") as gate:
                gate.write(b"1")
            wait_for(
                marker.exists,
                bool,
                failure="the first adapter did not reach its final start-lock recheck",
            )
            starter = under_codex(
                shlex.join(
                    [
                        sys.executable,
                        "-c",
                        start_program,
                        str(second),
                        str(program),
                        str(start_lock),
                        str(starter_ready),
                    ]
                ),
                environment,
                finished=finished,
                stdout=subprocess.PIPE,
                stderr=subprocess.PIPE,
                text=True,
            )
            wait_for(
                starter_ready.exists,
                bool,
                failure="the second start did not request the startup lock",
            )
            assert service_model.page_claim(second) is None

        announcement = codex_start_announcement(starter)
        release_codex_command(second, starter, finished)
        out, err = starter.communicate(timeout=STATED_TIMEOUT)
        out = announcement + out
        assert starter.returncode == 0, f"{out}{err}"
        wait_for(
            lambda: (
                codex_adapter_model.adapter_is_live("codex-thread"),
                page_state(second)["listening"],
            ),
            all,
            failure="the adapter exited after the second page joined its watch",
        )
    finally:
        if starter is not None and starter.poll() is None:
            starter.terminate()
            starter.wait(timeout=STATED_TIMEOUT)
        drop_claim(second)
        sessions_model.end_session("codex-thread")
        subprocess.run([*LEAF_COMMAND, "server", "stop", second], check=True)

    out, err = adapter.communicate(timeout=STATED_TIMEOUT)
    assert adapter.returncode == 0, f"{out}{err}"


def test_codex_taking_input_from_a_page_its_leaf_cannot_write_records_nothing(
    codex_claimed_page,
):
    """A page vendored at another protocol while Codex took its input records nothing: the
    input stays unread there, so a Leaf that can write the page delivers it again
    once `leaf page init` re-vendors the page."""
    page = codex_claimed_page
    append_carried_log_record(
        page, {"kind": "comment", "id": "asked", "author": "user", "text": "Why?"}
    )
    payload = codex_model.waiting_delivery("codex-thread")
    assert payload is not None
    before = read_events(page)
    vendored_at_another_protocol(page)

    assert codex_model.record_taken(payload, "codex-thread", None) == []
    assert read_events(page) == before


def test_a_failure_in_the_delivery_loop_is_retried(codex_claimed_page, monkeypatch):
    """The delivery loop survives whatever a pass raises.

    Naming the classes worth retrying would let one nobody listed, from `codex
    queue` or a page write, end the adapter and strand every page it claims, which
    is the one thing an adapter exists not to do.
    """

    class Unforeseen(Exception):
        """A failure of no class the loop could have named."""

    attempts = []

    def failing_pass(watch, _offers):
        attempts.append(watch.session_id)
        if len(attempts) == 1:
            raise Unforeseen("the pass failed")
        return True

    def owned(_session):
        return [] if len(attempts) >= 2 else [codex_claimed_page]

    monkeypatch.setattr(codex_run_model, "adapter_pass", failing_pass)
    monkeypatch.setattr(codex_run_model, "held_pages", owned)
    monkeypatch.setattr(codex_run_model, "check_queue_command", lambda _path: None)
    monkeypatch.setattr(codex_run_model, "retry_delay", lambda _failures: 0)

    assert codex_run_model.run_adapter(CODEX_TASK, "codex") == 0
    assert attempts == ["codex-thread", "codex-thread"]


def test_a_clean_delivery_pass_starts_the_retry_ladder_again(
    codex_claimed_page, monkeypatch
):
    """A failure after a pass that raised nothing waits as a first failure does.

    A pass that offers something ends a run of
    failures, as an idle one does, so errors spread over a long session each retry after a second
    (`retry_delay`) rather than climbing toward its half-minute ceiling.
    """
    attempts = []
    delays = []

    def failing_pass(_watch, _offers):
        attempts.append(len(attempts))
        if len(attempts) in (1, 3):
            raise Refused("Codex queue command timed out")
        return True

    def owned(_session):
        return [] if len(attempts) >= 4 else [codex_claimed_page]

    monkeypatch.setattr(codex_run_model, "adapter_pass", failing_pass)
    monkeypatch.setattr(codex_run_model, "held_pages", owned)
    monkeypatch.setattr(codex_run_model, "check_queue_command", lambda _path: None)
    monkeypatch.setattr(
        codex_run_model,
        "retry_delay",
        lambda failures: delays.append(failures) or 0,
    )

    assert codex_run_model.run_adapter(CODEX_TASK, "codex") == 0
    assert delays == [1, 1]


def test_codex_adapter_follows_ownership_across_idle_and_server_stop(
    codex_claimed_page, codex_env, tmp_path, spawn
):
    """Status and server changes do not end a route still owned by the task."""
    page = codex_claimed_page
    program, log = fake_codex_cli(tmp_path)
    hosting_model.handoff_page(page)
    assert stop_page(page) is True
    checks = tmp_path / "adapter-checks.json"
    adapter = spawn_probe(
        spawn,
        page,
        """\
from leaf.commands import codex_run as adapter
from leaf.base.files import read_json
from leaf.base.harness import session_harness
from leaf.base.server import SERVICE
from leaf.base.state import write_json
native_read = adapter.adapter_pass
passes = 0
def completed_read(*args, **kwargs):
    global passes
    page = Path(os.environ["PAGE"])
    enabled = read_json(SERVICE.file(page / "service.json"))["enabled"]
    result = native_read(*args, **kwargs)
    passes += 1
    write_json(Path(os.environ["CHECKS"]), {
        "passes": passes, "enabled": enabled,
    })
    return result
adapter.adapter_pass = completed_read
raise SystemExit(adapter.run_adapter(session_harness(), os.environ["CODEX_PATH"]))
""",
        **codex_env,
        CLAUDE_CODE_SESSION_ID="",
        CLAUDE_PID="",
        CLAUDE_JOB_DIR="",
        CODEX_THREAD_ID="codex-thread",
        CODEX_PATH=program,
        FAKE_CODEX_LOG=log,
        CHECKS=checks,
    )
    try:
        wait_for(
            lambda: read_json(checks),
            lambda reading: (
                reading is not None
                and reading["passes"] >= 2
                and not reading["enabled"]
            ),
            failure=lambda: (
                "the adapter never completed two reads of the stopped page"
                + (adapter.stderr.read() if adapter.poll() is not None else "")
            ),
        )
        assert codex_adapter_model.adapter_is_live("codex-thread")
        asked = append_carried_log_record(
            page, {"kind": "comment", "author": "user", "text": "Continue this review"}
        )
        wait_for(
            lambda: read_events(page),
            lambda events: any(
                event["kind"] == "pickup" and asked["id"] in event["events"]
                for event in events
            ),
            failure="resumed feedback did not reach the existing adapter",
        )
        drop_claim(page)
        wait_for(
            lambda: codex_adapter_model.adapter_is_live("codex-thread"),
            lambda live: not live,
            failure="closing the page did not retire the adapter",
        )
        sessions_model.end_harness_instance("codex-thread")
        wait_for(
            lambda: codex_adapter_model.adapter_is_live("codex-thread"),
            lambda live: not live,
            failure="the adapter did not retire after ownership ended",
        )
        out, err = adapter.communicate(timeout=STATED_TIMEOUT)
        assert adapter.returncode == 0, f"{out}{err}"
        assert (
            sum(
                event["kind"] == "pickup" and asked["id"] in event["events"]
                for event in read_events(page)
            )
            == 1
        )
    finally:
        sessions_model.end_session("codex-thread")


def test_a_later_claim_joins_the_running_adapter(
    codex_claimed_page, under_codex, codex_env, tmp_path
):
    """A later claim in the same task joins the running adapter."""
    page = codex_claimed_page
    program, log = fake_codex_cli(tmp_path)
    hosting_model.handoff_page(page)
    environment = codex_env | {
        "CODEX_THREAD_ID": "codex-thread",
        "FAKE_CODEX_LOG": str(log),
        "FAKE_CODEX_EXPECT_CWD": str(state_home()),
    }

    # Both tool calls belong to one persistent harness process. Two separate
    # under_codex calls would introduce two genuine task lifetimes, rather than
    # asking whether another command in this task joins its existing adapter.
    # This test uses CLI lifetime; desktop persisted-chat ownership has
    # its own tests (`server/agents/session-lifecycle-contracts.test.ts`,
    # `server/agents/claims-contracts.test.ts`).
    command = claim_command(page, program)
    results = tmp_path / "start-results.json"
    calls = [command, command]
    runner = PLUGIN_ROOT / "tests" / "fixtures" / "programs" / "codex_starts.py"
    try:
        finished = tmp_path / "codex-start-finished"
        started = under_codex(
            shlex.join([sys.executable, str(runner), json.dumps(calls), str(results)]),
            environment,
            app_server=False,
            finished=finished,
            stdout=subprocess.PIPE,
            stderr=subprocess.PIPE,
            text=True,
        )
        [(status, first, err), (joined, again, _)] = wait_for(
            lambda: read_json(results),
            lambda reading: reading is not None,
            failure="the persistent Codex harness did not finish its start commands",
        )
        assert status == 0, err
        assert json.loads(first)["session"] == "codex-thread"
        assert joined == 0
        assert json.loads(again)["session"] == "codex-thread"
        # Only the first claim started an adapter, which checked its queue once.
        assert [json.loads(line) for line in log.read_text().splitlines()] == [
            ["queue", "--help"]
        ]
        release_held(started)
        out, err = started.communicate(timeout=STATED_TIMEOUT)
        assert started.returncode == 0, f"{out}{err}"
    finally:
        drop_claim(page)
        sessions_model.end_session("codex-thread")
    wait_for(
        lambda: codex_adapter_model.adapter_is_live("codex-thread"),
        lambda live: not live,
        failure="the Codex adapter stayed live after releasing its page",
    )


def test_an_offline_sibling_does_not_stop_browser_comments_reaching_codex(
    page_dir, under_codex, codex_env, tmp_path
):
    """One unavailable leaf cannot break another page's browser-to-task path."""
    live = page_dir
    (live / "index.html").write_text(PAGE, encoding="utf-8")
    run_leaf("page", "stamp", live, "--text", "published")
    offline = tmp_path / "a-offline-page"
    init_page(offline)
    hosting_model.handoff_page(offline)
    write_record(
        offline / "service.json",
        {
            "host": "127.0.0.1",
            "bind": "127.0.0.1",
            "port": available_loopback_port(),
            "enabled": False,
            "lifetime": "session",
        },
    )

    program, log = fake_codex_cli(tmp_path)
    hosting_model.handoff_page(live)
    finished = tmp_path / "codex-start-finished"
    # Both page claims and the adapter belong to the same actual task harness.
    # A second fake Codex process would declare a replacement session lifetime.
    prepare = (
        CLAIM_WITHOUT_ADAPTER
        + SERVE_WITHOUT_ADAPTER
        + """\
import sys
from pathlib import Path
live, offline = map(Path, sys.argv[1:])
claim_page(offline)
serve_page(live)
"""
    )
    started = under_codex(
        shlex.join([sys.executable, "-c", prepare, str(live), str(offline)])
        + " && "
        + shlex.join(claim_command(live, program)),
        codex_env
        | {
            "CODEX_THREAD_ID": "codex-thread",
            "FAKE_CODEX_LOG": str(log),
        },
        finished=finished,
        stdout=subprocess.PIPE,
        stderr=subprocess.PIPE,
        text=True,
    )
    wait_for(
        lambda: codex_adapter_model.adapter_is_live("codex-thread"),
        bool,
        failure="the Codex adapter did not start",
    )
    announcement = codex_start_announcement(started)
    release_codex_command(live, started, finished)
    out, err = started.communicate(timeout=STATED_TIMEOUT)
    out = announcement + out
    assert started.returncode == 0, f"{out}{err}"

    try:
        claim = service_model.page_claim(live)
        assert claim is not None
        record_claim(offline, **{**claim, "page": str(offline.resolve())})
        assert set(transaction_model.held_pages("codex-thread")) == {live, offline}
        service = read_record(live / "service.json")
        origin = f"http://{service['host']}:{service['port']}"
        status, body = fetch(
            f"{origin}/api/event",
            data=json.dumps(
                {
                    "kind": "comment",
                    "revision": 1,
                    "text": "Does this reach the task?",
                    "attempt": "offline_sibling_comment_1",
                }
            ).encode(),
            token=server_model.host_key(),
        )
        assert status == 200, body
        comment = json.loads(body)["event"]

        wait_for(
            lambda: queued_inputs(live),
            lambda queued: comment["id"] in queued,
            failure=lambda: (
                "the browser comment did not reach the Codex queue: "
                f"adapter_log={adapter_log('codex-thread')!r}"
            ),
        )

        calls = [json.loads(line) for line in log.read_text().splitlines()]
        [queued] = [call for call in calls if "--thread" in call]
        assert queued[queued.index("--thread") + 1] == "codex-thread"
        prompt = queued[queued.index("--message") + 1]
        payload = delivery_model.read_delivery(_queued_pointer(prompt).attrib["id"])
        [delivered_comment] = payload["batches"][0]["events"]
        assert (delivered_comment["id"], delivered_comment["text"]) == (
            comment["id"],
            "Does this reach the task?",
        )
    finally:
        for page in (offline, live):
            drop_claim(page)
        sessions_model.end_session("codex-thread")


def test_codex_adapter_exits_when_delivery_retries_outlive_its_claim(
    codex_claimed_page, spawn, codex_env, tmp_path, dead_pid
):
    page = codex_claimed_page
    program, log = fake_codex_cli(tmp_path)
    hosting_model.handoff_page(page)
    adapter = spawn_codex_adapter(
        spawn,
        program,
        env=codex_env
        | {
            "FAKE_CODEX_LOG": str(log),
            "FAKE_CODEX_QUEUE_FAILURE_ONCE": str(tmp_path / "failed-queue"),
        },
        stdout=subprocess.PIPE,
        stderr=subprocess.PIPE,
        text=True,
    )

    try:
        wait_for(
            lambda: codex_adapter_model.adapter_is_live("codex-thread"),
            bool,
            failure="the Codex adapter never became live for delivery retry",
        )
        append_carried_log_record(
            page, {"kind": "comment", "author": "user", "text": "hello adapter"}
        )
        wait_for(
            lambda: log.read_text().splitlines() if log.exists() else [],
            lambda calls: len(calls) > 1,
            failure="the adapter did not reach its delivery retry",
        )

        claim = service_model.page_claim(page)
        assert claim is not None
        record_claim(page, **{**claim, "pid": dead_pid})
        wait_for(
            lambda: codex_adapter_model.adapter_is_live("codex-thread"),
            lambda live: not live,
            failure="the Codex adapter outlived its page claim",
        )
        assert adapter.wait(timeout=STATED_TIMEOUT) == 0
        assert acknowledged_through(page) == 0
        calls = [json.loads(line) for line in log.read_text().splitlines()]
        assert len(calls) == 2
    finally:
        sessions_model.end_session("codex-thread")


def test_a_queued_codex_delivery_leaves_the_turn_ended_stamp_in_place(
    codex_claimed_page, under_codex, codex_env, tmp_path
):
    """A direct wait's reader confirms the complete batch in its already-open turn.
    This adapter instead hands a pointer
    to Codex's durable same-task queue, which the loaded client starts and an unloaded
    task leaves waiting until someone reopens it — and the adapter never reopens one.

    So the stamp the Stop hook left is still true after acceptance, and clearing it
    would put "Codex is working" over a task nobody has read the delivery in."""
    page = codex_claimed_page
    program, log = fake_codex_cli(tmp_path)
    working(page, "answering the last comment")
    finished = tmp_path / "codex-start-finished"
    started = under_codex(
        shlex.join(claim_command(page, program)),
        codex_env | {"CODEX_THREAD_ID": "codex-thread", "FAKE_CODEX_LOG": str(log)},
        finished=finished,
        stdout=subprocess.PIPE,
        stderr=subprocess.PIPE,
        text=True,
    )

    # The fake task must still own the page while its claim moves to pytest.
    wait_for(
        lambda: codex_adapter_model.adapter_is_live("codex-thread"),
        bool,
        failure="the Codex adapter did not start",
    )
    announcement = codex_start_announcement(started)
    release_codex_command(page, started, finished)
    out, err = started.communicate(timeout=STATED_TIMEOUT)
    out = announcement + out
    assert started.returncode == 0, f"{out}{err}"
    try:
        wait_for(
            lambda: (
                codex_adapter_model.adapter_is_live("codex-thread"),
                page_state(page)["listening"],
            ),
            all,
            failure="the Codex adapter did not become live and listening",
        )

        sessions_model.close_session_turn("codex-thread")
        claim_record_10 = service_model.page_claim(page)
        assert claim_record_10 is not None
        closed = claim_record_10["turn_closed"]
        assert closed

        hello = append_carried_log_record(
            page, {"kind": "comment", "author": "user", "text": "hello adapter"}
        )
        wait_for(
            lambda: queued_inputs(page),
            lambda queued: hello["id"] in queued,
            failure="the page never said the queue took the comment",
        )

        claim_record_11 = service_model.page_claim(page)
        assert claim_record_11 is not None
        assert claim_record_11["turn_closed"] == closed
        queued = activity_reading(page)
        assert queued["state"] == "running"
        assert [item["queued"] for item in queued["answers"]] == [True]

        drop_claim(page)
    finally:
        sessions_model.end_session("codex-thread")


def test_serving_preserves_a_direct_codex_wait(
    codex_claimed_page, under_codex, codex_env, codex_queue
):
    """An active direct watcher keeps its lease instead of being replaced.

    The queue is deliberately unavailable: a successful handoff must use the
    real wait already watching this task. Stop still keeps that turn open.
    """
    page = codex_claimed_page
    stamp(page)
    program = (
        CLAIM_WITHOUT_ADAPTER
        + """
import json, subprocess, sys, time
from pathlib import Path
from leaf.base.leases import wait_is_live, adapter_is_live
from leaf.pages.hosting import handoff_page
page = Path(sys.argv[1])
stated_timeout = float(sys.argv[2])
claim_page(page)
handoff_page(page)
watch = subprocess.Popen([sys.executable, "-m", "leaf", "wait", str(page)],
                         stdout=subprocess.PIPE, stderr=subprocess.PIPE, text=True)
try:
    deadline = time.monotonic() + stated_timeout
    while not wait_is_live(page, "codex-thread"):
        assert watch.poll() is None, watch.communicate()
        assert time.monotonic() < deadline, "the direct wait never took its lease"
        time.sleep(0.01)
    for command in ("start", "run"):
        served = subprocess.run([sys.executable, "-m", "leaf", "server", command, str(page)],
                                capture_output=True, text=True)
        assert served.returncode == 0, served.stderr
        assert json.loads(served.stdout)["url"]
        assert watch.poll() is None
        assert not adapter_is_live("codex-thread")
    stopped = subprocess.run([sys.executable, "-m", "leaf", "hook", "--harness", "codex"],
                             input=json.dumps({"hook_event_name": "Stop", "session_id": "codex-thread"}),
                             capture_output=True, text=True)
    assert stopped.returncode == 0, stopped.stderr
    reason = json.loads(stopped.stdout)["reason"]
    assert "leaf wait" in reason and "no delivery adapter" not in reason
finally:
    from leaf.base.claims import claim_path, remove_claim
    remove_claim(claim_path(page))
    output, errors = watch.communicate(timeout=stated_timeout)
    assert watch.returncode == 2, (output, errors)
"""
    )
    task = under_codex(
        shlex.join([sys.executable, "-c", program, str(page), str(STATED_TIMEOUT)]),
        codex_env
        | codex_queue
        | {"CODEX_THREAD_ID": "codex-thread", "PREVIEW_QUEUE_AVAILABLE": "False"},
        stdout=subprocess.PIPE,
        stderr=subprocess.PIPE,
        text=True,
    )
    output, errors = task.communicate(timeout=STATED_TIMEOUT)
    assert task.returncode == 0, f"{output}{errors}"


def test_serving_adopts_existing_pages_and_joins_one_codex_delivery(
    codex_claimed_page, tmp_path, under_codex, codex_env, codex_queue
):
    """A revived handoff connects once, including a reused foreground server.

    The first server already exists with no adapter. Two public starts and a
    foreground reuse must retain one adapter and leave Stop nothing to repair.
    """
    first = codex_claimed_page
    second = tmp_path / "sibling"
    shutil.copytree(first, second)
    server_model.SERVICE.remove(second / "service.json")
    ready, done = tmp_path / "ready.json", tmp_path / "done"
    program = """
import json, subprocess, sys, time
from pathlib import Path
from leaf.pages.hosting import cmd_stop
from leaf.base.leases import adapter_lease_path
from leaf.base.sessions import end_session
from leaf.base.state import write_json
pages = list(map(Path, sys.argv[1:3]))
ready, done = map(Path, sys.argv[3:])
lease = adapter_lease_path("codex-thread")
try:
    identities = []
    for *command, page in (
        ("start", pages[0]), ("start", "--alongside", pages[1]), ("run", pages[0])
    ):
        result = subprocess.run(
            [sys.executable, "-m", "leaf", "server", *command, str(page)],
            capture_output=True, text=True,
        )
        assert result.returncode == 0, result.stdout + result.stderr
        assert json.loads(result.stdout)["url"]
        identities.append(lease.stat().st_ino)
    stopped = subprocess.run(
        [sys.executable, "-m", "leaf", "hook", "--harness", "codex"],
        input=json.dumps({"hook_event_name": "Stop", "session_id": "codex-thread"}),
        capture_output=True, text=True,
    )
    assert stopped.returncode == 0, stopped.stderr
    assert not stopped.stdout, stopped.stdout
    write_json(ready, identities)
    while not done.exists():
        time.sleep(0.01)
finally:
    for page in pages:
        cmd_stop(page)
    end_session("codex-thread")
"""
    task = under_codex(
        shlex.join(
            [
                sys.executable,
                "-c",
                program,
                str(first),
                str(second),
                str(ready),
                str(done),
            ]
        ),
        codex_env | codex_queue | {"CODEX_THREAD_ID": "codex-thread"},
        stdout=subprocess.PIPE,
        stderr=subprocess.PIPE,
        text=True,
    )
    try:
        # The handoff ends when the program writes `ready`, or when it exits early.
        wait_for(
            lambda: ready.exists() or task.poll() is not None,
            bool,
            failure="the shared delivery handoff did not finish",
        )
        assert ready.exists(), "".join(task.communicate())
        assert len(set(json.loads(ready.read_text()))) == 1
        assert leases_model.wait_is_live(first, "codex-thread")
        assert leases_model.wait_is_live(second, "codex-thread")
        assert codex_adapter_model.adapter_is_live("codex-thread")
    finally:
        done.touch()
        output, errors = task.communicate(timeout=STATED_TIMEOUT)
    assert task.returncode == 0, f"{output}{errors}"


@pytest.mark.parametrize("delivery_available", [True, False, "missing"])
@pytest.mark.parametrize("handoff", ["preview", "start", "run"])
def test_serving_connects_codex_feedback_before_handing_over_its_url(
    page_dir,
    tmp_path,
    under_codex,
    codex_env,
    codex_queue,
    delivery_available,
    handoff,
):
    """HTTP feedback reaches the current task without a second `page claim`.

    The detached adapter, claim and page server are real. Only the external Codex
    CLI is replaced: its queue boundary acknowledges and records the submitted
    task and delivery pointer instead of starting a model turn.
    """
    stamp(page_dir)
    queued = Path(codex_queue["PREVIEW_QUEUE_RECORD"])
    ready = tmp_path / "ready.json"
    done = tmp_path / "done"
    program = """
import json
import subprocess
import sys
import time
from pathlib import Path
from leaf.base.claims import claim_path, remove_claim
from leaf.base.findings import with_held
from leaf.base.leases import serving_locked
from leaf.base.server import read_service
from leaf.base.service import claim_is_active, page_claim, prepare_claim, same_claim
from leaf.base.sessions import end_session
from leaf.base.state import write_json
from leaf.base.harness import session_harness
from leaf.pages.hosting import cmd_stop, end_server, preparing_delivery, server_reading, start_page
from leaf.records.transaction import PageTransaction

page, ready, done = map(Path, sys.argv[1:4])
handoff = sys.argv[4]
stated_timeout = float(sys.argv[5])
preview_claim = None
foreground = None
try:
    if handoff == "preview":
        harness = session_harness()
        preview_claim = prepare_claim(harness, page) if harness is not None else None
        url = start_page(page, alongside=True, claim=preview_claim)
        started = (url, json.dumps(with_held({"url": url} | server_reading(page))))
        # Joining the current adapter preserves the preview's acquisition.
        with preparing_delivery(session_harness()):
            pass
        assert page_claim(page)["acquisition"] == preview_claim["acquisition"]
        svc = read_service(page)
        held = page_claim(page)
        assert svc and svc["enabled"] and same_claim(held, preview_claim)
        assert held is None or claim_is_active(held)
    elif handoff == "start":
        result = subprocess.run(
            [sys.executable, "-m", "leaf", "server", "start", str(page)],
            capture_output=True, text=True,
        )
        if result.returncode:
            sys.exit(result.stdout + result.stderr)
        started = (json.loads(result.stdout)["url"], result.stderr)
    else:
        foreground = subprocess.Popen(
            [sys.executable, "-m", "leaf", "server", "run", str(page)],
            stdout=subprocess.PIPE, stderr=subprocess.PIPE, text=True,
        )
        line = foreground.stdout.readline()
        announced = json.loads(line) if line else {}
        if "url" not in announced:
            output, errors = foreground.communicate(timeout=stated_timeout)
            sys.exit(line + output + errors)
        started = (announced["url"], "")
    write_json(ready, started)
    while not done.exists():
        time.sleep(0.01)
finally:
    if handoff == "preview":
        with serving_locked(page):
            held = page_claim(page)
            if held is None or same_claim(held, preview_claim):
                end_server(page, stopping=True)
                with PageTransaction(page):
                    remove_claim(claim_path(page))
    else:
        cmd_stop(page)
    if foreground is not None:
        foreground.communicate(timeout=stated_timeout)
    if ready.exists():
        end_session(session_harness().session)
"""
    delivery_env = (
        codex_env
        | codex_queue
        | {
            "CODEX_THREAD_ID": "preview-thread",
            "PREVIEW_QUEUE_AVAILABLE": str(delivery_available),
        }
    )
    if delivery_available == "missing":
        delivery_env["PATH"] = str(tmp_path / "no-codex")
    task = under_codex(
        shlex.join(
            [
                sys.executable,
                "-c",
                program,
                str(page_dir),
                str(ready),
                str(done),
                handoff,
                str(STATED_TIMEOUT),
            ]
        ),
        delivery_env,
        stdout=subprocess.PIPE,
        stderr=subprocess.PIPE,
        text=True,
    )
    if delivery_available is not True:
        output, errors = task.communicate(timeout=STATED_TIMEOUT)
        assert task.returncode != 0, f"{output}{errors}"
        expected = (
            "cannot find the `codex` executable"
            if delivery_available == "missing"
            else "queue unsupported"
        )
        assert expected in errors
        if handoff != "preview":
            assert "Traceback" not in errors
        assert not ready.exists()
        assert service_model.page_claim(page_dir) is None
        assert server_model.running_server(page_dir) is None
        assert not codex_adapter_model.adapter_is_live("preview-thread")
        return
    try:
        wait_for(
            ready.exists,
            bool,
            failure="the user preview never handed over its URL",
        )
        url, _ = json.loads(ready.read_text())
        claim = service_model.page_claim(page_dir)
        assert claim is not None
        assert claim["id"] == "preview-thread"
        assert claim["pid"] == task.pid, (
            "detached child replaced its launching harness lifetime"
        )
        assert codex_adapter_model.adapter_is_live("preview-thread")
        endpoint = urlsplit(url)._replace(path="/api/event").geturl()
        status, body = fetch(
            endpoint,
            data=json.dumps(
                {
                    "kind": "comment",
                    "revision": 1,
                    "text": "Please revise this candidate",
                    "attempt": "preview_feedback",
                }
            ).encode(),
            token=None,
        )
        assert status == 200, body
        wait_for(
            queued.exists,
            bool,
            failure="the preview's feedback did not reach Codex",
        )
        arguments = json.loads(queued.read_text())
        assert arguments[:4] == ["queue", "--thread", "preview-thread", "--message"]
        assert 'operation="delivery read"' in arguments[-1]
    finally:
        done.touch()
        output, errors = task.communicate(timeout=STATED_TIMEOUT)
    assert task.returncode == 0, f"{output}{errors}"
    wait_for(
        lambda: codex_adapter_model.adapter_is_live("preview-thread"),
        lambda live: not live,
        failure="the task's delivery adapter outlived its preview",
    )
