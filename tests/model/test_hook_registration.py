"""Each harness's registration of Leaf's hooks: the harness each names, the time
each is given, and the launcher that runs a hook through uv."""

import json
import os
import re
import shlex
import shutil
import subprocess
import sys

import pytest
from interact_support import (
    ADMITTING_DEPENDENCIES,
    COMPOSITE_TIMEOUT,
    EVERY_TURN_DEPENDENCIES,
    PLUGIN_ROOT,
    READING_DEPENDENCIES,
    STATED_TIMEOUT,
    append_carried_log_record,
    append_command,
    claim_page,
    command_notes,
    fresh_imports,
    leaf_main,
    record_claim,
    response_reference,
    serving,
    stamped,
    unlisted_dependencies,
    wait_for,
)

from leaf.base import claims as claims_model
from leaf.base import harness as harness_model
from leaf.base import service as service_model
from leaf.base import sessions as sessions_model
from leaf.base import state as cleanup_model
from leaf.base.harnesses import base as harness_base_model
from leaf.base.harnesses import codex as codex_model
from leaf.records import transaction as transaction_model

# Each harness's own registrations of Leaf's hooks (`harness.hook_harness`); Pi's
# are its extension's calls (`test_interact_pi.py`).
REGISTRATIONS = {
    "claude-code": "hooks/hooks.json",
    "codex": "hooks/codex.json",
    "antigravity": "hooks.json",
}


def _installed_since(plugins):
    """Record in `installed_plugins.json` a newer copy Claude Code installed beside
    the one a session loaded, and return its root."""
    newer = plugins / "cache" / "leaf" / "leaf" / "1b1b1b1b1b1b"
    launcher = newer / "bin" / "leaf"
    launcher.parent.mkdir(parents=True)
    launcher.write_text("#!/bin/sh\necho ran\n")
    launcher.chmod(0o755)
    (plugins / "installed_plugins.json").write_text(
        json.dumps({"plugins": {"leaf@leaf": [{"installPath": str(newer)}]}})
    )
    return newer


def test_a_copy_that_lost_its_project_refuses_naming_the_reload(tmp_path):
    """Claude Code may delete an orphaned copy's files while a session still runs
    its launcher. That launcher refuses, naming `/reload-plugins`, rather than run
    the copy Claude Code installed since or leave uv to run the caller's `python`."""
    loaded = _installed_since(tmp_path / "plugins").with_name("0a0a0a0a0a0a")
    orphan = loaded / "bin" / "leaf"
    orphan.parent.mkdir(parents=True)
    shutil.copy(PLUGIN_ROOT / "bin/leaf", orphan)
    refused = subprocess.run(
        [str(orphan), "page", "state", "a page"],
        stdin=subprocess.DEVNULL,
        capture_output=True,
        text=True,
        timeout=STATED_TIMEOUT,
        check=False,
    )
    assert (refused.returncode, refused.stdout) == (1, ""), refused.stderr
    assert "has lost its files; run /reload-plugins" in refused.stderr


def test_native_windows_is_told_that_leaf_cannot_run_there():
    """The launcher refuses on native Windows, saying where Leaf runs."""
    refused = subprocess.run(
        [str(PLUGIN_ROOT / "bin/leaf"), "--version"],
        env=os.environ | {"OS": "Windows_NT"},
        capture_output=True,
        text=True,
        timeout=STATED_TIMEOUT,
        check=False,
    )
    assert (refused.returncode, refused.stdout) == (1, ""), refused.stderr
    assert "native Windows can't run it" in refused.stderr


def _registrations(harness):
    path = PLUGIN_ROOT / REGISTRATIONS[harness]
    raw = json.loads(path.read_text())
    if harness == "antigravity":
        # Antigravity groups hooks under a named key (`{"leaf": {...}}`) and accepts
        # either flat command entries or `{matcher, hooks}` groups.
        normalized = {}
        for event, entries in raw["leaf"].items():
            normalized[event] = [
                entry if "hooks" in entry else {"hooks": [entry]} for entry in entries
            ]
        return normalized
    return raw["hooks"]


def registered_hook_command(harness, event):
    """The synchronous command the installed harness runs for this event."""
    [hook] = [
        hook
        for registration in _registrations(harness)[event]
        for hook in registration["hooks"]
        if not hook.get("asyncRewake")
    ]
    return hook["command"]


def claude_code_payload(event, session, command="leaf page state p"):
    """The payload Claude Code gives `event`'s hook, one line of JSON as it writes it,
    with the shell `command` a PreToolUse runs before."""
    tool = {"tool_name": "Bash", "tool_input": {"command": command, "description": "x"}}
    return json.dumps(
        {
            "session_id": session,
            "cwd": "/work/leaf",
            "hook_event_name": event,
            **(tool if event == "PreToolUse" else {}),
        },
        separators=(",", ":"),
    )


def _registered_hook_arguments(harness, event):
    """The `leaf` arguments the synchronous registration for this event passes."""
    command = registered_hook_command(harness, event)
    if harness == "claude-code":
        words = shlex.split(command)
        return words[words.index(event) + 1 :]
    return shlex.split(command.split(" || ", 1)[0])[1:]


def _registered_watch():
    """Claude Code's background Stop registration."""
    [hook] = [
        hook
        for registration in _registrations("claude-code")["Stop"]
        for hook in registration["hooks"]
        if hook.get("asyncRewake")
    ]
    return hook


def test_each_harness_registration_names_its_harness():
    """A hook learns which harness ran it from its registration, never from an
    environment that a harness launched from another's shell inherits. So every
    `leaf hook` a harness's file registers passes that harness's name, the
    manifest of each harness names only its own file, and only Claude Code's
    holds the background watch: Codex ignores `asyncRewake` and would wait on
    it. Claude Code's module names it to the processes it starts too."""
    assert set(REGISTRATIONS) | {"pi"} == set(harness_model.HOOK_HARNESSES)
    codex_manifest = json.loads((PLUGIN_ROOT / ".codex-plugin/plugin.json").read_text())
    assert codex_manifest["hooks"] == "./hooks/codex.json"
    agy_manifest = json.loads(
        (PLUGIN_ROOT / ".antigravity-plugin/plugin.json").read_text()
    )
    assert agy_manifest["name"] == "leaf"
    for harness in REGISTRATIONS:
        hooks = [
            hook
            for registrations in _registrations(harness).values()
            for registration in registrations
            for hook in registration["hooks"]
        ]
        named = [
            words[words.index("--harness") + 1].removesuffix(";")
            for words in map(shlex.split, (hook["command"] for hook in hooks))
            if "hook" in words
        ]
        assert named and set(named) == {harness}
        assert any(hook.get("asyncRewake") for hook in hooks) == (
            harness == "claude-code"
        )
    module = (PLUGIN_ROOT / "hooks" / "claude-code.ts").read_text()
    assert set(re.findall(r'"--harness",\s*"([\w-]+)"', module)) == {"claude-code"}


def test_every_carrying_hook_has_the_timeout_leaf_counts_on():
    """Every harness whose hooks carry input gives its prompt and Stop hooks
    HOOK_TIMEOUT_S, the time Leaf counts on: a hook confirms an inline delivery
    only within half of it (CONFIRM_WITHIN), and a turn-end watch gives the Stop
    hook all of it to close the turn before waking for pending input."""
    for harness in ("claude-code", "codex", "antigravity"):
        events = (
            ("PreInvocation", "Stop")
            if harness == "antigravity"
            else ("UserPromptSubmit", "Stop")
        )
        for event in events:
            [hook] = [
                hook
                for registration in _registrations(harness)[event]
                for hook in registration["hooks"]
                if not hook.get("asyncRewake")
            ]
            assert hook["timeout"] == harness_base_model.HOOK_TIMEOUT_S, (
                harness,
                event,
            )
    # Pi's extension runs the hook itself, and bounds it with its own copy.
    [timeout] = re.findall(
        r"const HOOK_TIMEOUT_MS = ([\d_]+);?$",
        (PLUGIN_ROOT / "hooks" / "pi.ts").read_text(),
        re.MULTILINE,
    )
    assert int(timeout.replace("_", "")) == harness_base_model.HOOK_TIMEOUT_S * 1000


def test_the_registered_watch_hook_wakes_the_session(claimed, tmp_path):
    """Claude Code's background Stop registration runs the watch, and its exit 2 with
    stderr is the whole wake. Driven the way Claude Code drives it, through a shell with
    the payload on stdin, because the wiring (the watch supervisor, uv, the exit status
    it passes through) is the subject."""
    command = _registered_watch()["command"]
    env = os.environ | {
        "CLAUDE_PLUGIN_ROOT": str(PLUGIN_ROOT),
        "CLAUDE_CODE_SESSION_ID": "s1",
    }
    sessions_model.record_hook_seen("s1")  # its harness runs Leaf's hooks
    serving(claimed, 1)
    sessions_model.close_session_turn("s1")
    append_carried_log_record(
        claimed, {"kind": "comment", "author": "user", "text": "hi"}
    )

    def run(env, command=command):
        return subprocess.run(
            ["sh", "-c", command],
            input=json.dumps({"hook_event_name": "Stop", "session_id": "s1"}),
            env=env,
            capture_output=True,
            text=True,
            timeout=STATED_TIMEOUT,
            check=False,
        )

    woke = run(env)
    assert (woke.returncode, woke.stdout) == (2, ""), woke.stderr
    assert woke.stderr.startswith(f"{claimed} has new input")

    # uv and Python spend exit 2 on startup failures too. Report the error as a
    # nonblocking failure, distinct from the successful delivery wake.
    broken = tmp_path / "plugin"
    (broken / "hooks" / "scripts").mkdir(parents=True)
    (broken / "pyproject.toml").write_text("not a project")
    for script in ("claude-hook", "claude-watch.py"):
        shutil.copy(PLUGIN_ROOT / "hooks/scripts" / script, broken / "hooks/scripts")
    (broken / "bin").mkdir()
    shutil.copy(PLUGIN_ROOT / "bin/leaf", broken / "bin/leaf")
    # The interpreter of the environment its first run built.
    (broken / ".venv" / "bin").mkdir(parents=True)
    (broken / ".venv" / "bin" / "python").symlink_to(sys.executable)
    unbuilt = env | {"CLAUDE_PLUGIN_ROOT": str(broken), "TMPDIR": str(tmp_path)}
    failed = run(unbuilt)
    assert (failed.returncode, failed.stdout) == (1, "")
    assert failed.stderr.startswith("Leaf can't wake this session"), failed.stderr
    assert "pyproject.toml" in failed.stderr
    # Claude Code shows it at the next prompt, so a watch that keeps failing says so
    # once, and so does the hook at the same event, whose launcher fails alike.
    hook = registered_hook_command("claude-code", "Stop")
    for quiet in (command, hook):
        again = run(unbuilt, quiet)
        assert (again.returncode, again.stdout, again.stderr) == (0, "", "")
    # A copy whose first hook has yet to build its Python says nothing.
    (broken / ".venv" / "bin" / "python").unlink()
    fresh = run(unbuilt | {"CLAUDE_CODE_SESSION_ID": "s1", "TMPDIR": str(broken)})
    assert (fresh.returncode, fresh.stdout, fresh.stderr) == (0, "", "")

    # An install Claude Code deleted under a running session wakes nothing.
    gone = run(env | {"CLAUDE_PLUGIN_ROOT": str(tmp_path / "deleted")})
    assert (gone.returncode, gone.stdout, gone.stderr) == (0, "", "")


def test_a_comment_costs_one_turn_while_leaf_cannot_deliver_it(claimed, tmp_path):
    """A wake opens a turn, which the user pays for, and that turn's prompt hook hands
    over the comment it was for. While the hooks fail (#8229's traceback ran for days),
    each such turn ends with the comment still waiting and starts another watch. So this
    plays every turn Leaf starts until no watch is left that could start one, and counts
    them. The user's next prompt that works delivers the comment, and Leaf wakes the
    session again."""
    plugin = tmp_path / "plugin"
    (plugin / "bin").mkdir(parents=True)
    for name in ("hooks", ".venv"):
        (plugin / name).symlink_to(PLUGIN_ROOT / name)
    broken = tmp_path / "broken"
    (plugin / "bin/leaf").write_text(
        f"#!/bin/sh\n[ ! -e '{broken}' ] || {{ echo 'KeyError: 1' >&2; exit 1; }}\n"
        f"exec '{PLUGIN_ROOT}/bin/leaf' \"$@\"\n"
    )
    (plugin / "bin/leaf").chmod(0o755)

    def run(command, event):
        return subprocess.run(
            ["sh", "-c", command],
            input=claude_code_payload(event, "s1"),
            env=os.environ
            | {
                "CLAUDE_PLUGIN_ROOT": str(plugin),
                "CLAUDE_CODE_SESSION_ID": "s1",
                "TMPDIR": str(tmp_path),
            },
            capture_output=True,
            text=True,
            timeout=COMPOSITE_TIMEOUT,
            check=False,
        )

    def hook(event):
        return run(registered_hook_command("claude-code", event), event)

    def wakes():
        """Whether the watch a Stop starts wakes the session, once it ends."""
        return run(_registered_watch()["command"], "Stop").returncode == 2

    def comment():
        append_carried_log_record(
            claimed, {"kind": "comment", "author": "user", "text": "hi"}
        )

    serving(claimed, 1)
    assert hook("Stop").returncode == 0
    broken.touch()
    comment()
    turns = 0
    while wakes() and turns < 10:
        turns += 1
        # The watch script is the tree's own, so only what delivers fails.
        for event in ("UserPromptSubmit", "PostToolBatch", "Stop"):
            assert hook(event).returncode in (0, 1)
    assert turns == 1

    broken.unlink()
    assert "hi" in hook("UserPromptSubmit").stdout
    assert hook("Stop").returncode == 0
    comment()
    assert wakes()


def test_only_a_command_that_runs_leaf_starts_leaf_before_it(tmp_path):
    """Claude Code runs Leaf's hook before every shell command of every session, which
    waits on it, so Leaf starts only where the command runs `leaf`, by name or by path,
    where a command starts. A search or a commit message that names Leaf doesn't, nor
    does a command Claude Code can't parse, which its own `if` rules would match."""
    plugin = tmp_path / "plugin"
    (plugin / "hooks/scripts").mkdir(parents=True)
    shutil.copy(PLUGIN_ROOT / "hooks/scripts/claude-hook", plugin / "hooks/scripts")
    (plugin / "bin").mkdir()
    (plugin / "bin/leaf").write_text("#!/bin/sh\ncat\n")
    (plugin / "bin/leaf").chmod(0o755)

    def started(command):
        """The payload Leaf was started with before `command`, if it was."""
        ran = subprocess.run(
            ["sh", "-c", registered_hook_command("claude-code", "PreToolUse")],
            input=claude_code_payload("PreToolUse", "s1", command),
            env=os.environ
            | {"CLAUDE_PLUGIN_ROOT": str(plugin), "CLAUDE_CODE_SESSION_ID": "s1"},
            capture_output=True,
            text=True,
            timeout=STATED_TIMEOUT,
            check=False,
        )
        assert (ran.returncode, ran.stderr) == (0, "")
        return ran.stdout

    runs = [
        "leaf page state x",
        "cd /x && leaf page claim p",
        "cd /x\nleaf page claim p",
        '"$CLAUDE_PLUGIN_ROOT/bin/leaf" page state p',
        "x=$(leaf page state p)",
        "echo a | leaf wait",
        "leaf",
        "leaf thread reply r --done --text '" + "long \\n words " * 20_000 + "'",
    ]
    for command in runs:
        given = started(command)
        assert json.loads(given)["tool_input"]["command"] == command
    others = [
        "ls",
        "rg leaf src",
        'git commit -m "fix leaf hook"',
        "git -C /work/leaf status",
        "leafy",
        "for f in *; do echo $f; done",
        "while read -r x; do echo $x; done < <(ls)",
        "case $x in a) echo $(date) ;; esac",
        "xs=(a b); f() { echo ${xs[@]}; }; f",
    ]
    assert [command for command in others if started(command)] == []


def test_cancelling_the_background_registration_never_wakes_the_session(
    tmp_path, spawn
):
    """Cancellation stays quiet even if the child catches SIGTERM and exits zero."""
    project = tmp_path / "plugin"
    supervisor = project / "hooks/scripts/claude-watch.py"
    supervisor.parent.mkdir(parents=True)
    shutil.copy(PLUGIN_ROOT / "hooks/scripts/claude-watch.py", supervisor)
    launcher = project / "bin/leaf"
    launcher.parent.mkdir()
    launcher.write_text(
        f"#!{sys.executable}\n"
        "import signal, sys\n"
        "from pathlib import Path\n"
        "def cancelled(*args):\n"
        "    print('not a delivery')\n"
        "    print('cancelled', file=sys.stderr)\n"
        "    sys.exit(0)\n"
        "signal.signal(signal.SIGTERM, cancelled)\n"
        "Path(sys.argv[-1]).touch()\n"
        "signal.pause()\n"
    )
    launcher.chmod(0o755)
    ready = tmp_path / "ready"
    watching = spawn(
        [sys.executable, str(supervisor), str(ready)],
        env=os.environ
        | {
            "LEAF_SHOWN": str(tmp_path / "shown"),
            "LEAF_UNDELIVERED": str(tmp_path / "undelivered"),
        },
        stdin=subprocess.PIPE,
        stdout=subprocess.PIPE,
        stderr=subprocess.PIPE,
        text=True,
    )
    watching.stdin.close()
    watching.stdin = None
    wait_for(ready.exists, bool, failure="the child watch never started")
    watching.terminate()
    out, err = watching.communicate(timeout=STATED_TIMEOUT)
    assert (watching.returncode, out, err) == (0, "", "")


# How a Claude Code launch has failed in recorded sessions (#8229): a launcher that
# can't start, a traceback in one event's hook, and a copy whose launcher was removed.
FAILURES = {
    "cannot-start": "exec uv-is-missing run",
    "one-event": "case $(cat) in *Prompt*)"
    " printf 'Traceback (most recent call last):\\nKeyError: 1\\n' >&2;"
    " exit 1;; esac",
    "removed": None,
}


@pytest.mark.parametrize("failure", FAILURES)
def test_claude_code_hooks_report_a_failure_once_and_try_every_event(failure, tmp_path):
    """Claude Code shows a failed hook's stderr in the conversation, so a launcher that
    fails at every event reports once, not at each prompt, tool batch and Stop. Each
    event still tries it, so the first one after the launcher works delivers, with
    nothing asked of the user. An error the session hasn't shown is shown, whatever
    failed before it, as a compaction's hook that never runs again. In a session that
    holds no page only the hook before a `leaf` command starts Leaf, so the others cost
    the user's turn a shell."""
    plugin = tmp_path / "plugin"
    (plugin / "hooks/scripts").mkdir(parents=True)
    shutil.copy(PLUGIN_ROOT / "hooks/scripts/claude-hook", plugin / "hooks/scripts")
    launcher = plugin / "bin/leaf"
    launcher.parent.mkdir()

    def launches(body):
        launcher.write_text(f"#!/bin/sh\n{body}\n")
        launcher.chmod(0o755)

    def fire(event):
        done = subprocess.run(
            ["/bin/sh", "-c", registered_hook_command("claude-code", event)],
            input=claude_code_payload(event, "s1"),
            env=os.environ
            | {
                "CLAUDE_PLUGIN_ROOT": str(plugin),
                "CLAUDE_CODE_SESSION_ID": "s1",
                "TMPDIR": str(tmp_path),
            },
            capture_output=True,
            text=True,
            timeout=STATED_TIMEOUT,
            check=False,
        )
        # Exit 2 would block the prompt or hold the turn.
        assert done.returncode == (1 if done.stderr else 0), done
        return done

    turn = ("UserPromptSubmit", "PreToolUse", "PostToolBatch", "Stop")
    launches("echo started")
    assert [fire(event).stdout for event in turn] == ["", "started\n", "", ""]
    launcher.unlink()
    claims_model.session_claims("s1").mkdir(parents=True)
    if (body := FAILURES[failure]) is not None:
        launches(body)
    [reported, *quiet] = [fire(event).stderr for event in turn * 2]
    [said, *_rest] = reported.splitlines()
    assert said.startswith("Leaf failed, and tries again"), reported
    assert ("KeyError: 1" if failure == "one-event" else "bin/leaf") in said
    assert not any(quiet), quiet

    launches("echo delivered")
    assert [fire(event).stdout for event in turn] == ["delivered\n"] * len(turn)
    launches("echo broken at a compaction >&2; exit 1")
    assert "broken at a compaction" in fire("SessionStart").stderr
    launches("echo broken again >&2; exit 2")
    assert "broken again" in fire("Stop").stderr


def test_a_claude_code_session_runs_the_whole_hook_once_it_claims(
    page_dir, monkeypatch, tmp_path
):
    """Claude Code runs Leaf's turn and tool hooks in every session the plugin is
    installed in, and most never use Leaf, so they return early until the session
    claims. The hook before a `leaf` command opens the turn the skipped prompt hook
    would have, a claim joins it, and the session's Stop hook then runs in full and
    closes it. They do so wherever the session runs, a directory the agent has removed
    included, as merging a worktree from inside it leaves."""
    session = "cc-claims"
    removed = tmp_path / "merged-worktree"
    removed.mkdir()
    monkeypatch.setenv("CLAUDE_CODE_SESSION_ID", session)
    monkeypatch.setenv("CLAUDE_PID", str(os.getpid()))

    def fire(event):
        done = subprocess.run(
            ["/bin/sh", "-c", registered_hook_command("claude-code", event)],
            input=claude_code_payload(event, session),
            # The agent removed the directory the session runs in.
            cwd=removed,
            preexec_fn=removed.rmdir,
            env=os.environ | {"CLAUDE_PLUGIN_ROOT": str(PLUGIN_ROOT)},
            capture_output=True,
            text=True,
            timeout=COMPOSITE_TIMEOUT,
            check=False,
        )
        removed.mkdir()
        # The shell itself may complain of the directory, which Claude Code keeps out
        # of the conversation where the hook succeeds.
        assert done.returncode == 0, done.stderr

    for event in ("UserPromptSubmit", "PostToolBatch", "Stop"):
        fire(event)
    assert sessions_model.session_record(session) is None

    fire("PreToolUse")
    opened = sessions_model.session_record(session)
    assert opened is not None and opened["turn_closed"] is None
    claim_page(page_dir)
    claim = service_model.page_claim(page_dir)
    assert claim is not None
    assert (claim["id"], claim["turn_closed"]) == (session, None)

    fire("Stop")
    closed = sessions_model.session_record(session)
    assert closed is not None and closed["turn_closed"] is not None


def test_taking_a_page_says_where_no_leaf_hook_runs(page_dir, monkeypatch):
    """Settings can turn off every hook of a plugin the user installed, and then only a
    `leaf wait` the agent runs brings it a comment, so taking a page says so. Claude
    Code runs Leaf's hook before each `leaf` command, so where that hook ran the
    agent hears nothing of it."""
    monkeypatch.setenv("CLAUDE_CODE_SESSION_ID", "cc-silent")
    monkeypatch.setenv("CLAUDE_PID", str(os.getpid()))

    def noted():
        return [note.code for note in command_notes("page", "claim", str(page_dir))]

    assert noted() == ["hooks-silent"]
    harness = harness_model.session_harness()
    assert "leaf wait" in harness.input_unpicked(page_dir, listening=False)
    sessions_model.record_hook_seen("cc-silent")
    assert noted() == []
    assert "leaf wait" not in harness.input_unpicked(page_dir, listening=False)


@pytest.mark.parametrize("harness", ["codex", "antigravity"])
def test_registered_hook_failures_remain_nonblocking_and_visible(harness, tmp_path):
    """A failed application retains its diagnostics without blocking a turn."""

    def run(payload, env=None):
        return subprocess.run(
            ["/bin/sh", "-c", registered_hook_command(harness, "Stop")],
            input=payload,
            cwd=PLUGIN_ROOT,
            env=(env or os.environ)
            | {"CLAUDE_PLUGIN_ROOT": str(PLUGIN_ROOT), "PLUGIN_ROOT": str(PLUGIN_ROOT)},
            capture_output=True,
            text=True,
            timeout=COMPOSITE_TIMEOUT,
            check=False,
        )

    crashed = run("not a hook payload")
    assert (crashed.returncode, crashed.stdout) == (1, "")
    assert "hook expects" in crashed.stderr


INSTALL_UV = "curl -LsSf https://astral.sh/uv/install.sh | sh"


@pytest.fixture
def without_uv(tmp_path):
    """The environment of a host without uv: a PATH that finds only the tools the
    launcher itself runs, and a home nothing was installed into."""
    tools, home = tmp_path / "no-uv", tmp_path / "home"
    tools.mkdir()
    home.mkdir()
    for tool in ("cat", "dirname"):
        (tools / tool).symlink_to(shutil.which(tool))
    return os.environ | {
        "PATH": str(tools),
        "HOME": str(home),
        "PLUGIN_ROOT": str(PLUGIN_ROOT),
    }


def test_a_host_without_uv_is_told_how_to_install_it_and_starts_once_it_has(
    tmp_path, without_uv
):
    """A command, and Claude Code's hooks and pages follower, refuse, naming uv's
    installer. The
    same process's next launch finds what that installer puts in `~/.local/bin`,
    which no PATH set before the install names, so a retry needs no restart."""

    def leaf(*arguments):
        return subprocess.run(
            [str(PLUGIN_ROOT / "bin/leaf"), *arguments],
            input="{}",
            env=without_uv,
            capture_output=True,
            text=True,
            timeout=STATED_TIMEOUT,
            check=False,
        )

    cleanup_model.state_home()  # Leaf has run here, so no hook skips uv.
    hook = ("hook", "--harness", "claude-code", "--if-claimed")
    for refused in (leaf("--version"), leaf(*hook), leaf(*hook, "--pages")):
        assert (refused.returncode, refused.stdout) == (127, "")
        assert refused.stderr.count("\n") == 1 and INSTALL_UV in refused.stderr
    uv = tmp_path / "home/.local/bin/uv"
    uv.parent.mkdir(parents=True)
    uv.write_text("#!/bin/sh\necho started\n")
    uv.chmod(0o755)
    started = leaf("--version")
    assert (started.returncode, started.stdout) == (0, "started\n"), started.stderr


def test_a_host_without_uv_hears_of_it_once_a_session_from_its_hooks(without_uv):
    """Codex shows a failed hook's status at every event and never its reason, and
    shows a `systemMessage` whole. So its hooks name uv's installer as the session
    starts, and no harness's hooks fail or say more after that."""
    cleanup_model.state_home()  # Leaf has run here, so no hook skips uv.
    said = {}
    for harness in ("codex", "antigravity"):
        for event in _registrations(harness):
            if event == "SessionEnd":
                continue
            ran = subprocess.run(
                ["/bin/sh", "-c", registered_hook_command(harness, event)],
                input=json.dumps({"hook_event_name": event, "session_id": "s"}),
                cwd=PLUGIN_ROOT,
                env=without_uv,
                capture_output=True,
                text=True,
                timeout=STATED_TIMEOUT,
                check=False,
            )
            assert (ran.returncode, ran.stderr) == (0, ""), event
            said[harness, event] = ran.stdout
    [message] = json.loads(said.pop(("codex", "SessionStart"))).items()
    assert message[0] == "systemMessage" and INSTALL_UV in message[1]
    assert len(said) == 6 and set(said.values()) == {""}


@pytest.mark.parametrize(
    "arguments,waits",
    [
        # What holds the user's turn, and acts only for a session holding a page.
        (["hook", "--harness", "claude-code", "--if-claimed"], False),
        (["hook", "--harness", "antigravity", "--if-claimed"], False),
        # What nothing waits on.
        (["hook", "--harness", "claude-code", "--if-claimed", "--pages"], True),
        (["hook", "--harness", "claude-code", "--if-claimed", "--watch"], True),
        (["mcp"], True),
        # What the agent asked for, and what a first claim rests on.
        (["hook", "--harness", "codex"], True),
        (["page", "list"], True),
    ],
)
def test_no_turn_waits_for_the_first_download(tmp_path, monkeypatch, arguments, waits):
    """Leaf's first run downloads its environment, which on an ordinary line takes
    longer than a hook has. A hook that would act only for a page held leaves that to
    the other launches, until a Leaf has made the state home, which keeps every
    claim."""
    monkeypatch.setenv("XDG_STATE_HOME", str(tmp_path / "state"))
    tools = tmp_path / "tools"
    tools.mkdir()
    uv = tools / "uv"
    uv.write_text("#!/bin/sh\necho launched\n")
    uv.chmod(0o755)
    monkeypatch.setenv("PATH", f"{tools}{os.pathsep}{os.environ['PATH']}")

    def launched():
        ran = subprocess.run(
            [str(PLUGIN_ROOT / "bin/leaf"), *arguments],
            input="{}",
            capture_output=True,
            text=True,
            timeout=STATED_TIMEOUT,
            check=False,
        )
        assert (ran.returncode, ran.stderr) == (0, "")
        return ran.stdout == "launched\n"

    assert launched() is waits
    cleanup_model.state_home()
    assert launched() is True


@pytest.mark.parametrize(
    "harness,event",
    [
        ("claude-code", "PostToolBatch"),
        ("claude-code", "SessionEnd"),
        ("codex", "SessionStart"),
        ("codex", "Stop"),
        ("codex", "UserPromptSubmit"),
        ("codex", "PostToolUse"),
        ("codex", "Interrupt"),
        ("codex", "SessionEnd"),
        ("antigravity", "PreInvocation"),
        ("antigravity", "Stop"),
    ],
)
def test_the_registered_hook_leaves_library_execution_to_uv(harness, event, tmp_path):
    """Every registered hook, SessionEnd included, needs no system Python; the shell
    launcher owns uv.

    This plugin copy has no library, and system python3 refuses to run. A recording
    uv witnesses the selected project, application command and unchanged payload.
    """
    project = tmp_path / "plugin"
    launcher = project / "bin/leaf"
    launcher.parent.mkdir(parents=True)
    launcher.write_bytes((PLUGIN_ROOT / "bin/leaf").read_bytes())
    launcher.chmod(0o755)
    (project / "pyproject.toml").touch()
    (project / "hooks/scripts").mkdir(parents=True)
    shutil.copy(PLUGIN_ROOT / "hooks/scripts/claude-hook", project / "hooks/scripts")
    # The session holds a page, so none of its hooks ends before uv.
    claims_model.session_claims("hook-harness").mkdir(parents=True)
    tools = tmp_path / "tools"
    tools.mkdir()
    uv = tools / "uv"
    uv.write_text(
        '#!/bin/sh\nprintf \'%s\\n\' "$@" > "$UV_CALLED"\n/bin/cat > "$UV_INPUT"\n'
    )
    uv.chmod(0o755)
    python = tools / "python3"
    python.write_text('#!/bin/sh\nprintf called > "$PYTHON_CALLED"\nexit 99\n')
    python.chmod(0o755)
    python_called = tmp_path / "python-called"
    called, received = tmp_path / "uv-called", tmp_path / "uv-input"
    payload = json.dumps({"hook_event_name": event, "session_id": "hook-harness"})
    done = subprocess.run(
        ["/bin/sh", "-c", registered_hook_command(harness, event)],
        input=payload,
        cwd=project,
        env=os.environ
        | {
            "PATH": f"{tools}:/usr/bin:/bin",
            "CLAUDE_PLUGIN_ROOT": str(project),
            "PLUGIN_ROOT": str(project),
            "PYTHON_CALLED": str(python_called),
            "UV_CALLED": str(called),
            "UV_INPUT": str(received),
            "CLAUDE_CODE_SESSION_ID": "hook-harness",
        },
        capture_output=True,
        text=True,
        timeout=STATED_TIMEOUT,
        check=False,
    )
    assert (done.returncode, done.stdout, done.stderr) == (0, "", "")
    assert called.read_text().splitlines() == [
        "run",
        "-q",
        "--no-dev",
        "--project",
        str(project),
        "python",
        "-P",
        "-m",
        "leaf",
        *_registered_hook_arguments(harness, event),
    ]
    assert received.read_text() == payload
    assert not python_called.exists()


def test_codex_tool_hook_leaves_unclaimed_sessions_untouched(page_dir):
    """Codex runs its tool hook (`--if-claimed`) after every tool call of every task.
    In a session holding no claim it returns early without writing session files; once
    the session claims a page it runs in full, and non-`--if-claimed` hooks such as
    Stop always run."""
    from click.testing import CliRunner

    from leaf.commands.cli import cli

    runner = CliRunner()

    def run(event, session):
        payload = json.dumps({"hook_event_name": event, "session_id": session})
        result = runner.invoke(
            cli, _registered_hook_arguments("codex", event), input=payload
        )
        assert result.exit_code == 0, result.output
        return result.output

    harness_2 = harness_model.session_harness()
    assert harness_2 is not None
    session = harness_2.session
    sessions_model.SESSION_RUNTIME.remove(
        cleanup_model.session_file(session, sessions_model.RUNTIME_SUFFIX)
    )
    assert run("PostToolUse", session) == ""
    assert not sessions_model.hooks_ran(session)
    assert run("Stop", session) == ""
    assert sessions_model.hooks_ran(session)

    # Claiming a page makes PostToolUse run in full for this session only.
    claim_page(page_dir)
    sessions_model.SESSION_RUNTIME.remove(
        cleanup_model.session_file(session, sessions_model.RUNTIME_SUFFIX)
    )
    assert run("PostToolUse", session) == ""
    assert sessions_model.hooks_ran(session)
    assert run("PostToolUse", "another-session") == ""
    assert not sessions_model.hooks_ran("another-session")


def test_a_hook_in_a_session_holding_no_page_imports_no_page_reading_or_server(
    page_dir,
):
    """A harness runs Leaf's hooks at every turn of every session the plugin is
    installed in, and most hold no page. Each waits on `import leaf.commands.hooks`, so
    that import, and a prompt or Stop hook in a session holding nothing, loads
    neither the page servers nor page reading: markup, registry schemas, and
    anchor capture. Run in a fresh interpreter, whose `sys.modules` is the hook's."""
    record_claim(page_dir, id="another-session")
    program = """
import io, json, runpy, sys
HOOK = ["hook", "--harness", "codex"]
cases = (
    ("UserPromptSubmit", HOOK, None),
    ("Stop", HOOK, None),
    ("Stop", ["hook", "--harness", "claude-code", "--watch"], None),
    ("UserPromptSubmit", HOOK, "provider-turn"),
    ("PostToolUse", HOOK, "provider-turn"),
    ("Stop", HOOK, "provider-turn"),
    ("UserPromptSubmit", HOOK, "interrupted-turn"),
    ("Interrupt", HOOK, "interrupted-turn"),
)
for event, args, turn_id in cases:
    sys.argv = ["leaf", *args]
    payload = {"hook_event_name": event, "session_id": "holds-nothing"}
    if turn_id:
        payload["turn_id"] = turn_id
    sys.stdin = io.StringIO(json.dumps(payload))
    try:
        runpy.run_module("leaf", run_name="__main__")
    except SystemExit as error:
        assert error.code == 0, error.code
    if turn_id:
        from leaf.base.sessions import session_record, turn_open
        observed = session_record("holds-nothing")
        assert observed["turn"] == turn_id
        assert turn_open(observed) == (event not in ("Stop", "Interrupt"))
"""
    _, imported = fresh_imports(program)
    assert unlisted_dependencies(imported, EVERY_TURN_DEPENDENCIES) == {}
    page_reading_or_serving = (
        "leaf.pages.hosting",
        "leaf.serving.http",
        "leaf.agents.codex",
        "leaf.agents.delivery",
        "leaf.agents.thread",
        "leaf.commands.hook_transport",
        "leaf.serving.served_state.page",
        "leaf.records.event_contracts",
        "leaf.source.anchor_capture",
    )
    assert {
        module: imported[module]
        for module in page_reading_or_serving
        if module in imported
    } == {}


def test_the_hook_transport_imports_no_page_model():
    """Claude Code runs the tool-boundary hook before every model call, and one with
    nothing new reads only its pages' logs (`hook_transport.new_input`). So the hook
    transport loads the schema validators, the HTML, Markdown, CSS and script
    parsers and the file watcher only where a hook reads a page, vendors it or
    watches it; each costs tens of milliseconds at every start."""
    _, imported = fresh_imports("import leaf.commands.hook_transport\n")
    assert unlisted_dependencies(imported, EVERY_TURN_DEPENDENCIES) == {}


# The browser run (`render_check/page_code.py`), and the Codex transport, whose import
# registers an exit handler: a step that draws nothing in a browser and asks Codex
# nothing loads neither.
UNASKED = ("leaf.pages.render_check.page_code", "leaf.agents.codex")


@pytest.mark.parametrize(
    ("process", "listed"),
    [
        pytest.param("Stop", READING_DEPENDENCIES, id="stop"),
        pytest.param("UserPromptSubmit", ADMITTING_DEPENDENCIES, id="prompt"),
        pytest.param("thread reply", ADMITTING_DEPENDENCIES, id="reply"),
    ],
)
def test_a_session_holding_a_page_loads_only_the_dependencies_each_step_uses(
    claimed, process, listed
):
    """A session holding a page starts Leaf at each step of every turn, and each
    process pays at every start for what it imports. A Stop hook with nothing to hand
    over reads the page in its layer's vocabulary, which is merged and stamped but
    not validated (`layer-registry.md`), so it loads no schema validator. A prompt
    hook delivering the user's comment, and the agent's reply, load the validator to
    match handling clauses and to admit the event, and neither loads the page's
    source checks, the server or the file watcher. None of them asks Codex anything
    or draws anything in a browser: the reply's HTML runs the message check, which
    loads the browser run only for markup a browser must judge
    (`render_check/messages.py`)."""
    stamped(claimed)
    hook = ["hook", "--harness", "claude-code"]
    payload = {"hook_event_name": process, "session_id": "s1", "prompt_id": "p1"}
    if process == "Stop":
        _, imported = fresh_imports(leaf_main(*hook, stdin=json.dumps(payload)))
        # The work fold loads inside `presence.read_work`, so only a read of the
        # page's work imports it there.
        assert imported.get("leaf.records.work_state", "").startswith(
            "leaf/agents/presence.py:"
        ), "the hook read no page"
    else:
        asked = append_command(
            claimed,
            {"kind": "comment", "author": "user", "revision": 1, "text": "Check it."},
        )
        printed, imported = fresh_imports(
            leaf_main(*hook, stdin=json.dumps(payload))
            if process == "UserPromptSubmit"
            else leaf_main(
                "thread",
                "reply",
                response_reference(claimed, asked),
                "--ephemeral",
                "--text",
                "<em>Checking.</em>",
            )
        )
        assert asked["id"] in printed, printed
    assert unlisted_dependencies(imported, listed) == {}
    assert {m: imported[m] for m in UNASKED if m in imported} == {}


def test_a_page_check_with_nothing_a_browser_must_judge_loads_no_browser_run(page_dir):
    """An agent checks its page after each edit. A page that runs no code of its own
    and places no widget only a browser can judge needs no browser
    (`browser_judged.needs_browser`), so its check loads none of the browser run, and
    none of the Codex transport."""
    printed, imported = fresh_imports(leaf_main("page", "check", str(page_dir)))
    assert json.loads(printed)["browser"] is None, printed
    assert {m: imported[m] for m in UNASKED if m in imported} == {}


@pytest.mark.parametrize(
    ("native_session", "started"),
    [("dispatched-chat", True), ("dispatched-chat", False), ("another-chat", True)],
)
def test_codex_startup_can_claim_its_first_page_without_a_prompt(
    page_dir, tmp_path, monkeypatch, native_session, started
):
    """A dispatched desktop chat begins with tool input, not a user prompt.

    Run its registered startup hooks with no prior lifecycle or claim. Only a
    native transcript naming this chat can establish the first page's owner.
    """
    from leaf.base.refusals import Refused
    from leaf.commands.hooks import cmd_hook

    sid = "dispatched-chat"
    source = tmp_path / "native.jsonl"
    opened = cleanup_model.now_iso()
    source.write_text(
        json.dumps({"type": "session_meta", "payload": {"id": native_session}})
        + "\n"
        + (
            json.dumps(
                {
                    "type": "event_msg",
                    "timestamp": opened,
                    "payload": {"type": "task_started", "turn_id": "first-turn"},
                }
            )
            + "\n"
            if started
            else ""
        )
    )
    assert sessions_model.session_record(sid) is None
    for registration in _registrations("codex")["SessionStart"]:
        if re.search(registration.get("matcher", ""), "startup"):
            cmd_hook(
                "codex",
                {
                    "hook_event_name": "SessionStart",
                    "source": "startup",
                    "session_id": sid,
                    "transcript_path": str(source),
                },
            )
    harness = codex_model.CodexHarness(sid, "Codex")
    monkeypatch.setattr(codex_model.CodexHarness, "process_pid", lambda _: 123)
    monkeypatch.setattr(codex_model, "process_argv", lambda _: ["codex", "app-server"])
    if native_session != sid:
        assert sessions_model.session_record(sid) is None
        with pytest.raises(Refused, match="validated native transcript"):
            harness.owner()
        return
    with transaction_model.PageTransaction(page_dir) as page:
        page.take_claim(harness)
    claim = service_model.page_claim(page_dir)
    assert service_model.claim_is_active(claim)
    assert claim is not None
    assert claim["turn"] == ("first-turn" if started else None)
    assert claim["turn_opened"] == (opened if started else None)
    assert claim["turn_closed"] is None
    turn_record = sessions_model.session_record(sid)
    assert turn_record is not None
    assert turn_record["transcript_path"] == str(source)
