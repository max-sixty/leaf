"""Hooks registered `--if-claimed`: those `hooks.main` returns early from in
unclaimed sessions and for worker tool batches, and the pages follower, which ends
with the signal that stopped it."""

import json
import os
import shutil
import signal
import subprocess
from pathlib import Path

from interact_support import (
    ROOT,
    STATED_TIMEOUT,
    append_carried_log_record,
    record_claim,
)

from leaf.base import service as service_model
from leaf.base import sessions as sessions_model

LAUNCHER = str(ROOT / "bin" / "leaf")
REGISTRATIONS = json.loads((ROOT / "hooks" / "hooks.json").read_text())["hooks"]


def hook(event: str, session: str, cwd) -> None:
    """Run Claude Code's first registered command for `event`, as it would, from
    the session's working directory `cwd`."""
    ran = subprocess.run(
        ["/bin/sh", "-c", REGISTRATIONS[event][0]["hooks"][0]["command"]],
        input=json.dumps({"hook_event_name": event, "session_id": session}),
        cwd=cwd,
        env={**os.environ, "CLAUDE_PLUGIN_ROOT": str(ROOT)},
        capture_output=True,
        text=True,
        check=False,
    )
    assert ran.returncode == 0, ran.stderr


def test_claude_code_runs_the_whole_hook_once_its_session_claims(page_dir, tmp_path):
    """Claude Code runs Leaf's turn and tool hooks in every session the plugin is
    installed in, and most never use Leaf, so `--if-claimed` returns early until the
    session claims. The hook before a `leaf` command opens the turn the skipped
    prompt hook would have, a claim joins it, and the session's Stop hook then
    runs in full and closes it. A `leaf.py` in the session's working directory
    never stands in for Leaf."""
    session = os.environ["CLAUDE_CODE_SESSION_ID"]
    task = tmp_path / "task"
    task.mkdir()
    (task / "leaf.py").write_text('raise SystemExit("the task\'s leaf.py ran")\n')
    hook("UserPromptSubmit", session, task)
    hook("PostToolBatch", session, task)
    hook("Stop", session, task)
    assert sessions_model.session_record(session) is None

    hook("PreToolUse", session, task)
    turn_record = sessions_model.session_record(session)
    assert turn_record is not None
    assert turn_record["turn_closed"] is None
    claimed = subprocess.run(
        [LAUNCHER, "page", "claim", str(page_dir)],
        capture_output=True,
        text=True,
        check=False,
    )
    assert claimed.returncode == 0, claimed.stderr
    claim = service_model.page_claim(page_dir)
    assert claim is not None
    assert claim["id"] == session
    assert claim["turn_closed"] is None

    hook("Stop", session, task)
    turn_record_2 = sessions_model.session_record(session)
    assert turn_record_2 is not None
    assert turn_record_2["turn_closed"] is not None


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


def test_a_failed_claude_plugin_pauses_until_the_session_reloads(tmp_path):
    """A missing launcher pauses this session's sync, async and module calls,
    even if the launcher is repaired. Another session can still run it."""
    plugin = tmp_path / "plugin"
    gate = plugin / "hooks/scripts/claude-hook"
    gate.parent.mkdir(parents=True)
    shutil.copy(ROOT / "hooks/scripts/claude-hook", gate)
    env = os.environ | {"CLAUDE_PLUGIN_ROOT": str(plugin)}

    def run(args, session="paused"):
        return subprocess.run(
            args,
            env=env | {"CLAUDE_CODE_SESSION_ID": session},
            input="{}",
            capture_output=True,
            text=True,
            check=False,
            timeout=STATED_TIMEOUT,
        )

    def registered(command, session="paused"):
        return run(["/bin/sh", "-c", command], session)

    sync, watch = (entry["command"] for entry in REGISTRATIONS["Stop"][0]["hooks"])
    marker = Path(run([gate, "path"]).stdout.strip())
    assert not marker.exists()
    assert marker.parent.stat().st_mode & 0o777 == 0o700
    first = registered(sync)
    assert (first.returncode, first.stdout) == (1, "")
    assert "/reload-plugins" in first.stderr
    assert "bin/leaf" not in first.stderr
    assert "bin/leaf" in marker.read_text()
    assert marker.stat().st_mode & 0o777 == 0o600
    launcher = plugin / "bin/leaf"
    launcher.parent.mkdir()
    launcher.write_text("#!/bin/sh\necho ran\n")
    launcher.chmod(0o755)

    for command in (sync, watch):
        quiet = registered(command)
        assert (quiet.returncode, quiet.stdout, quiet.stderr) == (0, "", "")
    paused = run([gate, "pages", "hook"])
    assert paused.returncode == 0 and json.loads(paused.stdout) == {"paused": True}
    fork = run([gate, "fork", "hook"])
    assert (fork.returncode, fork.stdout, fork.stderr) == (0, "", "")

    # A partial install can lose the watch transport while retaining the launcher.
    missing_watch = registered(watch, "watch-only")
    assert (missing_watch.returncode, missing_watch.stdout) == (1, "")
    assert "/reload-plugins" in missing_watch.stderr
    assert registered(watch, "watch-only").returncode == 0
    assert registered(sync, "other").stdout == "ran\n"
    assert run([launcher]).stdout == "ran\n"
    marker.unlink()
    assert registered(sync).stdout == "ran\n"

    # Claude Code can delete an installation while keeping its registrations.
    # Its resident module owns the notice once no executable remains on disk.
    plugin.rename(tmp_path / "retired")
    for command in (sync, watch):
        quiet = registered(command)
        assert (quiet.returncode, quiet.stdout, quiet.stderr) == (0, "", "")
