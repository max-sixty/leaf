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
    STATED_TIMEOUT,
    activity_reading,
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

from leaf.agents import wake as wake_model
from leaf.base import harness as harness_model
from leaf.base import service as service_model
from leaf.base import sessions as sessions_model
from leaf.base import state as cleanup_model
from leaf.base.harnesses import base as harness_base_model
from leaf.base.harnesses import codex as codex_model
from leaf.commands import hooks as hooks_model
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


def test_commands_repair_an_environment_an_update_left_without_its_config(
    tmp_path, spawn
):
    """An update that replaces a copy in place while a `uv run` starts can leave the
    new copy a `.venv` of packages without `pyvenv.cfg`, which uv refuses from then
    on. A session's hooks, server and agent run `leaf` at once, so each of several
    launchers that meet that directory together repairs it and runs its command."""
    root = tmp_path / "plugins" / "leaf"
    launcher = root / "bin" / "leaf"
    launcher.parent.mkdir(parents=True)
    shutil.copy(PLUGIN_ROOT / "bin/leaf", launcher)
    (root / "pyproject.toml").write_text(
        '[project]\nname = "stub"\nversion = "0"\nrequires-python = ">=3.12"\n'
    )
    main = root / "src" / "leaf" / "__main__.py"
    main.parent.mkdir(parents=True)
    main.write_text("print('ran')\n")
    (root / ".venv" / "lib" / "python3" / "site-packages").mkdir(parents=True)
    script = root / ".venv" / "bin" / "leaf"
    script.parent.mkdir()
    script.write_text("#!/bin/sh\n")
    script.chmod(0o755)
    commands = [
        spawn(
            [launcher],
            stdin=subprocess.DEVNULL,
            stdout=subprocess.PIPE,
            stderr=subprocess.STDOUT,
            text=True,
            env={**os.environ, "PYTHONPATH": str(root / "src")},
        )
        for _ in range(4)
    ]
    answers = [command.communicate(timeout=STATED_TIMEOUT)[0] for command in commands]
    assert answers == ["ran\n"] * len(commands)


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


def _registered_hook_command(harness, event):
    """The synchronous command the installed harness runs for this event."""
    [hook] = [
        hook
        for registration in _registrations(harness)[event]
        for hook in registration["hooks"]
        if not hook.get("asyncRewake")
    ]
    return hook["command"]


def _registered_hook_arguments(harness, event):
    """The `leaf` arguments the synchronous registration for this event passes."""
    command = _registered_hook_command(harness, event)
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
    it. Claude Code's module runs its other hooks, naming it too."""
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


def test_codex_names_each_hook_it_asks_the_user_to_trust():
    """Codex titles a hook on its trust screen with its `statusMessage`, or "Unnamed
    hook" without one, and shows the same text after "Working (4s • esc to
    interrupt) · " while the hook runs. A name over 38 characters wraps there in an
    80-column terminal once a turn has run ten minutes."""
    for event, registrations in _registrations("codex").items():
        for hook in (h for entry in registrations for h in entry["hooks"]):
            name = hook.get("statusMessage", "")
            assert name.startswith("Leaf: ") and len(name) <= 38, (event, name)


def test_every_carrying_hook_has_the_timeout_leaf_counts_on():
    """Every harness whose hooks carry input gives its prompt and Stop hooks
    HOOK_TIMEOUT_S, the time Leaf counts on: a hook confirms an inline delivery
    only within half of it (CONFIRM_WITHIN), and a turn-end watch gives the Stop
    hook all of it to close the turn before waking for pending input."""
    for harness in ("codex", "antigravity"):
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
    # Pi's extension and Claude Code's module run the hook themselves, and bound it
    # with their own copy.
    for runner in ("pi.ts", "claude-code.ts"):
        [timeout] = re.findall(
            r"const HOOK_TIMEOUT_MS = ([\d_]+);?$",
            (PLUGIN_ROOT / "hooks" / runner).read_text(),
            re.MULTILINE,
        )
        assert int(timeout.replace("_", "")) == harness_base_model.HOOK_TIMEOUT_S * 1000


def test_the_registered_watch_hook_wakes_the_session(claimed, tmp_path):
    """Claude Code's background Stop registration runs the watch while Leaf's hooks
    module delivers, and its exit 2 with stderr is the whole wake. Driven the
    way Claude Code drives it, through a shell with the payload on stdin, because the
    wiring (the watch supervisor, uv, the exit status it passes through) is the
    subject."""
    command = _registered_watch()["command"]
    env = os.environ | {"CLAUDE_PLUGIN_ROOT": str(PLUGIN_ROOT)}
    sessions_model.record_hook_seen("s1")  # its harness runs Leaf's hooks
    serving(claimed, 1)
    sessions_model.close_session_turn("s1")
    append_carried_log_record(
        claimed, {"kind": "comment", "author": "user", "text": "hi"}
    )

    def run(env):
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

    # Where Claude Code didn't load the module, or the module paused its launches,
    # nothing says that it delivers, and the watch stands down, as it does in a session
    # started inside one whose module does.
    for delivers in ("", "another process"):
        down = run(env | {"LEAF_DELIVERS": delivers})
        assert (down.returncode, down.stdout, down.stderr) == (0, "", "")

    # uv and Python spend exit 2 on startup failures too. Report the error as a
    # nonblocking failure, distinct from the successful delivery wake.
    broken = tmp_path / "plugin"
    (broken / "hooks" / "scripts").mkdir(parents=True)
    (broken / "pyproject.toml").write_text("not a project")
    shutil.copy(
        PLUGIN_ROOT / "hooks" / "scripts" / "background-watch.py",
        broken / "hooks" / "scripts",
    )
    (broken / "bin").mkdir()
    shutil.copy(PLUGIN_ROOT / "bin/leaf", broken / "bin/leaf")
    # The interpreter of the environment its first run built.
    (broken / ".venv" / "bin").mkdir(parents=True)
    (broken / ".venv" / "bin" / "python").symlink_to(sys.executable)
    failed = run(env | {"CLAUDE_PLUGIN_ROOT": str(broken)})
    assert (failed.returncode, failed.stdout) == (1, "")
    assert failed.stderr.startswith("Leaf watch failed"), failed.stderr
    assert "pyproject.toml" in failed.stderr

    # An install Claude Code deleted under a running session wakes nothing.
    gone = run(env | {"CLAUDE_PLUGIN_ROOT": str(tmp_path / "deleted")})
    assert (gone.returncode, gone.stdout, gone.stderr) == (0, "", "")


def test_taking_a_page_says_where_nothing_hands_the_session_its_input(
    page_dir, monkeypatch
):
    """Where Leaf's hooks module isn't running in the session, only a `leaf wait` the
    agent runs brings it a comment, so taking a page says so, and so does the message
    that wakes it for one. The page tells the user that comments don't reach the agent,
    until the agent waits for them, and still does after a compaction. Where the module delivers, none of them does."""
    monkeypatch.setenv("CLAUDE_CODE_SESSION_ID", "cc-silent")
    monkeypatch.delenv("LEAF_DELIVERS")

    def noted():
        return [note.code for note in command_notes("page", "claim", str(page_dir))]

    assert noted() == ["hooks-silent"]
    monkeypatch.setenv("LEAF_DELIVERS", str(os.getpid()))
    assert noted() == []
    serving(page_dir, 1)
    asked = append_carried_log_record(
        page_dir, {"kind": "comment", "author": "user", "text": "hi"}
    )

    def woken_with() -> str:
        with transaction_model.PageTransaction(page_dir) as page:
            return wake_model.input_line(page, [asked])

    assert activity_reading(page_dir)["intervention"] == "relay"
    assert f"`leaf wait {page_dir}` hands you" in woken_with()
    # A compaction's command hook runs without the module, and hands over nothing.
    compacted = {
        "hook_event_name": "SessionStart",
        "source": "compact",
        "session_id": "cc-silent",
    }
    monkeypatch.delenv("LEAF_DELIVERS")
    hooks_model.cmd_hook("claude-code", compacted)
    assert activity_reading(page_dir)["intervention"] == "relay"
    monkeypatch.setenv("LEAF_DELIVERS", str(os.getpid()))
    hooks_model.cmd_hook("claude-code", compacted)
    assert activity_reading(page_dir)["intervention"] is None
    assert "arrives with this message" in woken_with()


def _start_hook(source):
    """Claude Code's one registration for a session's start from `source`."""
    [hook] = [
        hook
        for registration in _registrations("claude-code")["SessionStart"]
        if registration["matcher"] == source
        for hook in registration["hooks"]
    ]
    return hook


def test_a_resume_takes_the_session_up_without_holding_its_first_reply(claimed):
    """Claude Code holds a session's first reply until its start hooks return, except
    those it runs in the background, and what one of those prints reaches the turn. So
    the registration for a resume is in the background, and says nothing."""
    sessions_model.end_harness_instance("s1")
    hook = _start_hook("resume")
    assert hook["async"] is True
    payload = {
        "hook_event_name": "SessionStart",
        "source": "resume",
        "session_id": "s1",
    }
    ran = subprocess.run(
        ["sh", "-c", hook["command"]],
        input=json.dumps(payload),
        env=os.environ
        | {"CLAUDE_PLUGIN_ROOT": str(PLUGIN_ROOT), "CLAUDE_PID": str(os.getpid())},
        capture_output=True,
        text=True,
        timeout=COMPOSITE_TIMEOUT,
        check=False,
    )
    assert (ran.returncode, ran.stdout) == (0, ""), ran.stderr
    assert service_model.claim_is_active(service_model.page_claim(claimed))


@pytest.mark.parametrize("job", [None, "copied", "moved"])
def test_a_fork_launches_leaf_only_where_a_conversation_was_moved(tmp_path, job):
    """Claude Code holds every fork's first reply until this hook returns, and its job's
    record names the session a conversation was moved from only until then. So the hook
    isn't in the background, and leaves before Leaf launches where the record names
    none."""
    launcher = tmp_path / "bin" / "leaf"
    launcher.parent.mkdir()
    launcher.write_text("#!/bin/sh\necho ran\n")
    launcher.chmod(0o755)
    env = {k: v for k, v in os.environ.items() if k != "CLAUDE_JOB_DIR"}
    if job is not None:
        moved = {"movedFromSessionId": "s1"} if job == "moved" else {}
        (tmp_path / "state.json").write_text(
            json.dumps({"sessionId": "s2", **moved}, indent=2)
        )
        env["CLAUDE_JOB_DIR"] = str(tmp_path)
    hook = _start_hook("fork")
    assert not hook.get("async")
    ran = subprocess.run(
        ["sh", "-c", hook["command"]],
        input="{}",
        env=env | {"CLAUDE_PLUGIN_ROOT": str(tmp_path)},
        capture_output=True,
        text=True,
        timeout=STATED_TIMEOUT,
        check=False,
    )
    assert (ran.returncode, ran.stdout) == (0, "ran\n" if job == "moved" else "")


def test_a_compaction_tells_the_agent_what_to_reread(claimed):
    """Claude Code's guard keeps a compaction from a user's hooks module, so a command
    hook tells the agent holding a page which of Leaf's instructions it lost."""
    ran = subprocess.run(
        ["sh", "-c", _start_hook("compact")["command"]],
        input=json.dumps(
            {
                "hook_event_name": "SessionStart",
                "source": "compact",
                "session_id": "s1",
            }
        ),
        env=os.environ | {"CLAUDE_PLUGIN_ROOT": str(PLUGIN_ROOT)},
        capture_output=True,
        text=True,
        timeout=COMPOSITE_TIMEOUT,
        check=False,
    )
    assert ran.returncode == 0, ran.stderr
    told = json.loads(ran.stdout)["hookSpecificOutput"]["additionalContext"]
    assert str(claimed) in told and "reread" in told


def test_cancelling_the_background_registration_never_wakes_the_session(
    tmp_path, spawn
):
    """Cancellation stays quiet even if the child catches SIGTERM and exits zero."""
    project = tmp_path / "plugin"
    supervisor = project / "hooks/scripts/background-watch.py"
    supervisor.parent.mkdir(parents=True)
    shutil.copy(PLUGIN_ROOT / "hooks/scripts/background-watch.py", supervisor)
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
        env=os.environ | {"LEAF_DELIVERS": "1", "CLAUDE_PID": "1"},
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


@pytest.mark.parametrize("harness", ["codex", "antigravity"])
def test_registered_hook_failures_remain_nonblocking_and_visible(harness, tmp_path):
    """A failed application retains its diagnostics without blocking a turn."""

    def run(payload, env=None):
        return subprocess.run(
            ["/bin/sh", "-c", _registered_hook_command(harness, "Stop")],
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
    """A command and each launch of Claude Code's module, which reports the first to
    fail, refuse naming uv's installer and where Leaf looks for uv, for an agent that
    installs it some other way. The same process's next launch finds what that
    installer puts in `~/.local/bin`, which no PATH set before the install names, so a
    retry needs no restart."""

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

    hook = ("hook", "--harness", "claude-code", "--if-claimed")
    for refused in (leaf("--version"), leaf(*hook), leaf(*hook, "--pages")):
        assert (refused.returncode, refused.stdout) == (127, "")
        assert refused.stderr.count("\n") == 1 and INSTALL_UV in refused.stderr
        assert (
            "in ~/.local/bin or on the PATH your agent started with" in refused.stderr
        )
    uv = tmp_path / "home/.local/bin/uv"
    uv.parent.mkdir(parents=True)
    uv.write_text("#!/bin/sh\necho started\n")
    uv.chmod(0o755)
    started = leaf("--version")
    assert (started.returncode, started.stdout) == (0, "started\n"), started.stderr


def test_without_uv_a_harness_hears_why_from_its_hooks(without_uv):
    """Codex shows a failed hook's status at every event and never its reason, and
    shows a `systemMessage` whole. So its hooks name uv's installer as the session
    starts, and say nothing after that. Antigravity has no such message, so its hooks
    fail with the installer on stderr, and a page the user has open doesn't go quiet
    without a word."""
    cleanup_model.state_home()  # Leaf has run here, so no hook skips uv.
    said = {}
    for harness in ("codex", "antigravity"):
        for event in _registrations(harness):
            if event == "SessionEnd":
                continue
            ran = subprocess.run(
                ["/bin/sh", "-c", _registered_hook_command(harness, event)],
                input=json.dumps({"hook_event_name": event, "session_id": "s"}),
                cwd=PLUGIN_ROOT,
                env=without_uv,
                capture_output=True,
                text=True,
                timeout=STATED_TIMEOUT,
                check=False,
            )
            said[harness, event] = (ran.returncode, ran.stdout, ran.stderr)
    status, printed, errors = said.pop(("codex", "SessionStart"))
    [message] = json.loads(printed).items()
    assert (status, errors, message[0]) == (0, "", "systemMessage")
    assert INSTALL_UV in message[1]
    for event in _registrations("antigravity"):
        status, printed, errors = said.pop(("antigravity", event))
        assert (status, printed) == (1, "") and INSTALL_UV in errors
    assert len(said) == 4 and set(said.values()) == {(0, "", "")}


def test_a_command_says_that_it_starts_the_first_download(tmp_path):
    """uv is silent through a download that can outlast an agent's limit on a command,
    so the command says what it waits on, until the environment stands. What a harness
    runs says nothing, since it reads the output of its own launches."""
    project = tmp_path / "plugin"
    (project / "bin").mkdir(parents=True)
    shutil.copy(PLUGIN_ROOT / "bin/leaf", project / "bin/leaf")
    (project / "pyproject.toml").touch()
    uv = tmp_path / "uv"
    uv.write_text("#!/bin/sh\n")
    uv.chmod(0o755)
    cleanup_model.state_home()  # Leaf has run here before, from another copy.

    def said(*arguments):
        ran = subprocess.run(
            [str(project / "bin/leaf"), *arguments],
            input="{}",
            env=os.environ | {"PATH": f"{tmp_path}{os.pathsep}{os.environ['PATH']}"},
            capture_output=True,
            text=True,
            timeout=STATED_TIMEOUT,
            check=False,
        )
        assert (ran.returncode, ran.stdout) == (0, "")
        return ran.stderr

    hook = ("hook", "--harness", "claude-code", "--if-claimed")
    for launch in (hook, (*hook, "--pages"), ("session-end",), ("mcp",)):
        assert said(*launch) == ""
    assert "first run downloads its environment" in said("page", "list")
    built = project / ".venv/bin/leaf"
    built.parent.mkdir(parents=True)
    built.write_text("")
    built.chmod(0o755)
    assert said("page", "list") == ""


def test_leaf_runs_in_its_own_environment_and_hands_the_users_back(tmp_path):
    """UV_PROJECT_ENVIRONMENT names the user's project's environment, which Leaf
    neither builds in nor hides from what it starts, such as a session that runs uv in
    that project."""
    theirs = tmp_path / "their-project-env"

    def run(path, **env):
        ran = subprocess.run(
            [str(PLUGIN_ROOT / "bin/leaf"), "--version"],
            env={k: v for k, v in os.environ.items() if k != "UV_PROJECT_ENVIRONMENT"}
            | {"PATH": path, **env},
            capture_output=True,
            text=True,
            timeout=STATED_TIMEOUT,
            check=False,
        )
        assert ran.returncode == 0, ran.stderr
        return ran.stdout

    set_by_user = {"UV_PROJECT_ENVIRONMENT": str(theirs)}
    assert run(os.environ["PATH"], **set_by_user).startswith("leaf ")
    assert not theirs.exists()
    # uv, saying where it would build, and then the command it runs: Leaf's Python,
    # saying what Leaf's own children would inherit.
    for tool, script in {
        "uv": 'echo "builds ${UV_PROJECT_ENVIRONMENT-unset}"; shift 5; exec "$@"',
        "python": 'echo "runs ${UV_PROJECT_ENVIRONMENT-unset}"',
    }.items():
        (tmp_path / tool).write_text(f"#!/bin/sh\n{script}\n")
        (tmp_path / tool).chmod(0o755)
    path = f"{tmp_path}{os.pathsep}{os.environ['PATH']}"
    assert run(path, **set_by_user) == f"builds {PLUGIN_ROOT}/.venv\nruns {theirs}\n"
    assert run(path) == "builds unset\nruns unset\n"


@pytest.mark.parametrize(
    "arguments,waits",
    [
        # What a harness runs at an event, holding the turn while it does.
        (["hook", "--harness", "claude-code", "--if-claimed"], False),
        (["hook", "--harness", "claude-code"], False),
        (["hook", "--harness", "codex"], False),
        (["hook", "--harness", "antigravity", "--if-claimed"], False),
        (["hook", "--harness", "claude-code", "--if-claimed", "--watch"], False),
        # What holds up nothing, and what the agent asked for.
        (["hook", "--harness", "claude-code", "--if-claimed", "--pages"], True),
        (["mcp"], True),
        (["page", "list"], True),
    ],
)
def test_no_turn_waits_for_the_first_download(tmp_path, monkeypatch, arguments, waits):
    """Leaf's first run downloads its environment, which on an ordinary line takes
    longer than a hook has. Until a Leaf has run and made the state home, which keeps
    every session and claim, no hook has anything to act on, so each leaves the
    download to the other launches."""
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
        ("codex", "SessionStart"),
        ("codex", "Stop"),
        ("codex", "UserPromptSubmit"),
        ("codex", "PostToolUse"),
        ("codex", "Interrupt"),
        ("antigravity", "PreInvocation"),
        ("antigravity", "Stop"),
    ],
)
def test_the_registered_hook_leaves_library_execution_to_uv(harness, event, tmp_path):
    """Every registered hook needs no system Python; the shell launcher owns uv.

    This plugin copy has no library, and system python3 refuses to run. A recording
    uv witnesses the selected project, application command and unchanged payload.
    """
    project = tmp_path / "plugin"
    launcher = project / "bin/leaf"
    launcher.parent.mkdir(parents=True)
    launcher.write_bytes((PLUGIN_ROOT / "bin/leaf").read_bytes())
    launcher.chmod(0o755)
    (project / "pyproject.toml").touch()
    cleanup_model.state_home()  # Leaf has run here before.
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
        ["/bin/sh", "-c", _registered_hook_command(harness, event)],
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


def test_a_codex_session_ends_however_slowly_leaf_starts(claimed, tmp_path, spawn):
    """Codex stops a session's end hook after 3 seconds, and a busy machine can take
    longer to start Leaf. So the hook hands Leaf the end and returns. Here uv holds Leaf
    back until the hook has returned and closed its output, which Codex waits for too."""
    returned = tmp_path / "returned"
    uv = tmp_path / "uv"
    uv.write_text(
        f'#!/bin/sh\nwhile [ ! -e "{returned}" ]; do sleep 0.05; done\n'
        f'exec "{shutil.which("uv")}" "$@"\n'
    )
    uv.chmod(0o755)
    hook = spawn(
        ["/bin/sh", "-c", _registered_hook_command("codex", "SessionEnd")],
        stdin=subprocess.PIPE,
        stdout=subprocess.PIPE,
        stderr=subprocess.PIPE,
        text=True,
        env=os.environ
        | {
            "PATH": f"{tmp_path}{os.pathsep}{os.environ['PATH']}",
            "PLUGIN_ROOT": str(PLUGIN_ROOT),
        },
    )
    payload = json.dumps({"hook_event_name": "SessionEnd", "session_id": "s1"})
    printed = hook.communicate(payload, timeout=STATED_TIMEOUT)
    returned.touch()
    assert (hook.returncode, *printed) == (0, "", "")
    wait_for(
        lambda: service_model.claim_is_active(service_model.page_claim(claimed)),
        lambda active: not active,
        failure="the session never ended",
    )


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
        pytest.param("Stop", EVERY_TURN_DEPENDENCIES, id="stop"),
        pytest.param("UserPromptSubmit", ADMITTING_DEPENDENCIES, id="prompt"),
        pytest.param("thread reply", ADMITTING_DEPENDENCIES, id="reply"),
    ],
)
def test_a_session_holding_a_page_loads_only_the_dependencies_each_step_uses(
    claimed, process, listed
):
    """A session holding a page starts Leaf at each step of every turn, and each
    process pays at every start for what it imports. A Stop hook only closes the turn,
    so it folds no page and loads no schema validator. A prompt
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
        assert "leaf.records.work_state" not in imported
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
