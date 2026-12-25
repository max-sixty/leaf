"""Hooks registered `--if-claimed`: those `hooks.main` returns early from in
unclaimed sessions and for worker tool batches, and the pages follower, which ends
with the signal that stopped it."""

import json
import os
import signal
import subprocess

from interact_support import (
    ROOT,
    STATED_TIMEOUT,
    available_loopback_port,
    session_state,
    spawn_probe,
)
from leaf_support import (
    claim_page,
    session_file,
    session_lifecycle,
    write_json,
)

LAUNCHER = str(ROOT / "bin" / "leaf")


def test_a_terminated_pages_follower_exits_with_its_signal(
    page_dir, monkeypatch, spawn
):
    """Leaf's Claude Code hooks module ends the pages follower with SIGTERM while a
    session sits idle, and reads an exit of 128 plus the signal as that ending
    rather than a failure to show the user (`report` in `hooks/claude-code.ts`)."""
    monkeypatch.setenv("CLAUDE_CODE_SESSION_ID", "s1")
    monkeypatch.setenv("CLAUDE_PID", str(os.getpid()))
    claim_page(page_dir)
    follower = spawn(
        [LAUNCHER, "hook", "--harness", "claude-code", "--if-claimed", "--pages"],
        stdin=subprocess.PIPE,
        stdout=subprocess.PIPE,
        stderr=subprocess.PIPE,
        text=True,
    )
    # The follower is also the session's forks lane, so it waits on the page's
    # changes between reads.
    follower.stdin.write(json.dumps({"hook_event_name": "Pages", "session_id": "s1"}))
    follower.stdin.close()
    # The claimed page has no server, so the follower lists nothing and goes on
    # following it.
    assert json.loads(follower.stdout.readline())["pages"] == []
    assert follower.poll() is None
    follower.send_signal(signal.SIGTERM)
    assert follower.wait(timeout=STATED_TIMEOUT) == 128 + signal.SIGTERM, (
        follower.stderr.read()
    )


def test_a_stop_inside_a_condition_wait_still_exits_as_a_stop(claimed, spawn):
    """A stop signal can land after `Condition.wait` has released its lock and
    before the wait would take it back, so leaving `with condition:` raises
    `RuntimeError` over the signal's exit. The pages follower still exits with 128
    plus the signal, which the hooks module reads as an ordinary stop. The probe
    runs the termination handler at that point in the follower's wait on page
    changes."""
    follower = spawn_probe(
        spawn,
        claimed,
        """
import signal
import threading

waited = threading.Condition.wait


def release_then_stop(condition, timeout=None):
    caller = sys._getframe(1)
    while caller.f_code.co_filename.endswith("threading.py"):
        caller = caller.f_back
    if caller.f_code.co_filename.endswith("file_changes.py"):
        # As `Condition.wait` begins, before its `try` would take the lock back.
        condition._release_save()
        signal.getsignal(signal.SIGTERM)(signal.SIGTERM, None)
    return waited(condition, timeout)


threading.Condition.wait = release_then_stop
cli_model.cli(
    ["hook", "--harness", "claude-code", "--if-claimed", "--pages"],
    prog_name="leaf",
)
""",
        stdin=subprocess.PIPE,
    )
    follower.stdin.write(json.dumps({"hook_event_name": "Pages", "session_id": "s1"}))
    follower.stdin.close()
    assert follower.wait(timeout=STATED_TIMEOUT) == 128 + signal.SIGTERM, (
        follower.stderr.read()
    )


def test_antigravity_if_claimed_hook_says_nothing_and_writes_no_state(
    page_dir, monkeypatch, sessionless
):
    """Antigravity runs `PreInvocation` and `Stop` with `--if-claimed`. In an
    unclaimed conversation the hook prints nothing, which lets either go on, and
    writes no session files. Once the conversation claims a page, the hook runs in
    full."""

    def run(event: str, session: str):
        return subprocess.run(
            [LAUNCHER, "hook", "--harness", "antigravity", "--if-claimed"],
            input=json.dumps({"hookEventName": event, "conversationId": session}),
            capture_output=True,
            text=True,
            timeout=STATED_TIMEOUT,
            check=False,
        )

    pre = run("PreInvocation", "unclaimed-agy")
    assert (pre.returncode, pre.stdout, pre.stderr) == (0, "", "")

    stop = run("Stop", "unclaimed-agy")
    assert (stop.returncode, stop.stdout, stop.stderr) == (0, "", "")
    assert session_state("unclaimed-agy") == {}
    assert session_lifecycle("unclaimed-agy") is None

    claimed_session = "claimed-agy"
    state_path = session_file(claimed_session, "state@1.json")
    write_json(
        state_path,
        {
            "format": "leaf-session-state/1",
            "antigravityEndpoint": {
                "address": f"127.0.0.1:{available_loopback_port()}",
                "token": "",
                "pid": os.getpid(),
            },
        },
    )
    state_path.chmod(0o600)
    monkeypatch.setenv("ANTIGRAVITY_CONVERSATION_ID", claimed_session)
    claim_page(page_dir)
    assert not session_state(claimed_session).get("hooksRan")
    claimed_pre = run("PreInvocation", claimed_session)
    assert (claimed_pre.returncode, claimed_pre.stdout, claimed_pre.stderr) == (
        0,
        "",
        "",
    )
    assert session_state(claimed_session)["hooksRan"]
