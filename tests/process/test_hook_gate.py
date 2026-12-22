"""Hooks registered `--if-claimed`: those `hooks.main` returns early from in
unclaimed sessions and for worker tool batches, and the pages follower, which ends
with the signal that stopped it."""

import json
import signal
import subprocess

import pytest
from interact_support import (
    ROOT,
    STATED_TIMEOUT,
    record_claim,
    spawn_probe,
)

from leaf.base import sessions as sessions_model

LAUNCHER = str(ROOT / "bin" / "leaf")


def test_a_terminated_pages_follower_exits_with_its_signal(claimed, spawn):
    """Leaf's Claude Code hooks module ends the pages follower with SIGTERM while a
    session sits idle, and reads an exit of 128 plus the signal as that ending
    rather than a failure to show the user (`report` in `hooks/claude-code.ts`)."""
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


@pytest.mark.parametrize(
    ("command", "status"),
    [
        (
            'cli_model.cli(["hook", "--harness", "claude-code", "--if-claimed",'
            ' "--pages"], prog_name="leaf")',
            128 + signal.SIGTERM,
        ),
        (
            'cli_model.cli(["page", "events", os.environ["PAGE"], "--follow"],'
            ' prog_name="leaf")',
            0,
        ),
    ],
    ids=["pages follower", "events follower"],
)
def test_a_stop_inside_a_condition_wait_still_exits_as_a_stop(
    claimed, spawn, command, status
):
    """A stop signal can land after `Condition.wait` has released its lock and
    before the wait would take it back, so leaving `with condition:` raises
    `RuntimeError` over the signal's exit. A follower still exits as any stop ends
    it: the pages follower with 128 plus the signal, which the hooks module reads as
    an ordinary stop, and `page events --follow` with 0. The probe runs the
    termination handler at that point in the follower's wait on page changes."""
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
"""
        + command,
        stdin=subprocess.PIPE,
    )
    follower.stdin.write(json.dumps({"hook_event_name": "Pages", "session_id": "s1"}))
    follower.stdin.close()
    returned = follower.wait(timeout=STATED_TIMEOUT)
    assert (returned, follower.stderr.read()) == (status, "")


def test_antigravity_if_claimed_hook_says_nothing_and_writes_no_state(page_dir):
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
    assert not sessions_model.hooks_ran("unclaimed-agy")
    assert sessions_model.session_record("unclaimed-agy") is None

    claimed_session = "claimed-agy"
    record_claim(
        page_dir, id=claimed_session, harness="antigravity", agent="Antigravity"
    )
    claimed_pre = run("PreInvocation", claimed_session)
    assert (claimed_pre.returncode, claimed_pre.stdout, claimed_pre.stderr) == (
        0,
        "",
        "",
    )
    assert sessions_model.hooks_ran(claimed_session)
