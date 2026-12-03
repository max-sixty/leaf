"""Hooks registered `--if-claimed`: those `hooks.main` returns early from in
unclaimed sessions and for worker tool batches, and the pages follower, which ends
with the signal that stopped it."""

import json
import signal
import subprocess

from interact_support import (
    ROOT,
    STATED_TIMEOUT,
    append_carried_log_record,
    record_claim,
)

from leaf.base import sessions as sessions_model

LAUNCHER = str(ROOT / "bin" / "leaf")


def test_worker_batch_is_ignored_even_when_parent_holds_a_page(claimed):
    """A Claude Code worker PostToolBatch carries nothing even while the parent
    session holds a claimed page with pending input, whereas the parent's own
    PostToolBatch receives it."""
    append_carried_log_record(
        claimed, {"kind": "comment", "author": "user", "text": "from user"}
    )

    def run(worker, *, harness="claude-code", event="PostToolBatch"):
        return subprocess.run(
            [LAUNCHER, "hook", "--harness", harness, "--if-claimed"],
            input=json.dumps(
                {
                    "hook_event_name": event,
                    "session_id": "s1",
                    **({"agent_id": "worker"} if worker else {}),
                }
            ),
            capture_output=True,
            text=True,
            timeout=STATED_TIMEOUT,
            check=False,
        )

    worker = run(True)
    assert (worker.returncode, worker.stdout, worker.stderr) == (0, "", "")
    parent = run(False)
    assert parent.returncode == 0, parent.stderr
    assert "from user" in parent.stdout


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
    assert json.loads(follower.stdout.readline()) == {"pages": [], "do": []}
    assert follower.poll() is None
    follower.send_signal(signal.SIGTERM)
    assert follower.wait(timeout=STATED_TIMEOUT) == 128 + signal.SIGTERM, (
        follower.stderr.read()
    )


def test_antigravity_if_claimed_hook_returns_valid_json_without_writing_state(page_dir):
    """Antigravity runs `PreInvocation` and `Stop` with `--if-claimed`. In an
    unclaimed conversation, the hook returns valid Antigravity JSON (`{}` for
    `PreInvocation`, `{"decision":"allow"}` for `Stop`) and writes no session files.
    Once the conversation claims a page, the hook runs in full."""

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
    assert (pre.returncode, pre.stderr) == (0, "")
    assert json.loads(pre.stdout) == {}

    stop = run("Stop", "unclaimed-agy")
    assert (stop.returncode, stop.stderr) == (0, "")
    assert json.loads(stop.stdout) == {"decision": "allow"}
    assert not sessions_model.hooks_ran("unclaimed-agy")
    assert sessions_model.session_record("unclaimed-agy") is None

    claimed_session = "claimed-agy"
    record_claim(
        page_dir, id=claimed_session, harness="antigravity", agent="Antigravity"
    )
    claimed_pre = run("PreInvocation", claimed_session)
    assert (claimed_pre.returncode, claimed_pre.stderr) == (0, "")
    assert json.loads(claimed_pre.stdout) == {}
    assert sessions_model.hooks_ran(claimed_session)
