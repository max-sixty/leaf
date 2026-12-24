"""Each harness's registration of Leaf's hooks: the harness each names, the time
each is given, and the launcher that runs a hook through uv."""

import io
import json
import os
import re
import shlex
import shutil
import subprocess
import sys
import tarfile

import pytest
from interact_support import (
    ADMITTING_DEPENDENCIES,
    COMPOSITE_TIMEOUT,
    EVERY_TURN_DEPENDENCIES,
    PLUGIN_ROOT,
    STATED_TIMEOUT,
    append_carried_log_record,
    append_command,
    claim_page,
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


def test_the_message_that_wakes_a_session_says_where_nothing_hands_it_its_input(
    page_dir, monkeypatch
):
    """Where Leaf's hooks module isn't running in the session, only `leaf wait` brings it
    a comment, so the message that wakes it for one names that command, after a compaction
    too. Where the module delivers, the message says that the comment comes with it."""
    record_claim(page_dir, id="cc-silent")
    monkeypatch.delenv("LEAF_DELIVERS")
    asked = append_carried_log_record(
        page_dir, {"kind": "comment", "author": "user", "text": "hi"}
    )

    def woken_with() -> str:
        with transaction_model.PageTransaction(page_dir) as page:
            return wake_model.input_line(page, [asked])

    assert f"`leaf wait {page_dir}` hands you" in woken_with()
    # A compaction's command hook runs without the module, and hands over nothing.
    compacted = {
        "hook_event_name": "SessionStart",
        "source": "compact",
        "session_id": "cc-silent",
    }
    hooks_model.cmd_hook("claude-code", compacted)
    assert f"`leaf wait {page_dir}` hands you" in woken_with()
    monkeypatch.setenv("LEAF_DELIVERS", str(os.getpid()))
    hooks_model.cmd_hook("claude-code", compacted)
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
INSTALL_BUN = "curl -fsSL https://bun.sh/install | bash"


def _write_stub(path, body):
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_text(f"#!/bin/sh\n{body}\n")
    path.chmod(0o755)
    return path


def _write_bun_stub(path, version="1.4.5", body='echo "bun:$*"'):
    return _write_stub(
        path,
        f'case "$*" in *"-p Bun.version") echo "{version}"; exit 0 ;; esac\n{body}',
    )


@pytest.fixture
def without_tools(tmp_path):
    """The environment of a host without uv or bun: a PATH that finds only the tools
    the launcher itself runs, and a home nothing was installed into."""
    tools, home = tmp_path / "no-tools", tmp_path / "home"
    tools.mkdir()
    home.mkdir()
    for tool in ("cat", "dirname"):
        (tools / tool).symlink_to(shutil.which(tool))
    return os.environ | {
        "PATH": str(tools),
        "HOME": str(home),
        "PLUGIN_ROOT": str(PLUGIN_ROOT),
    }


def test_a_host_without_uv_or_bun_is_told_how_to_install_or_upgrade_them(
    tmp_path, without_tools
):
    """A command and each launch of Claude Code's module refuse naming the missing
    tool installers or `bun upgrade` (when Bun is below 1.4.5) and where Leaf looks
    for them. The same process's next launch finds what those installers put in
    `~/.local/bin` and `~/.bun/bin`, which no PATH set before the install names, so a
    retry needs no restart."""

    def leaf(*arguments):
        return subprocess.run(
            [str(PLUGIN_ROOT / "bin/leaf"), *arguments],
            input="{}",
            env=without_tools,
            capture_output=True,
            text=True,
            timeout=STATED_TIMEOUT,
            check=False,
        )

    uv_path = tmp_path / "home/.local/bin/uv"
    bun_path = tmp_path / "home/.bun/bin/bun"
    hook = ("hook", "--harness", "claude-code", "--if-claimed")

    # 1. Both uv and bun missing.
    for refused in (leaf("--version"), leaf(*hook), leaf(*hook, "--pages")):
        assert (refused.returncode, refused.stdout) == (127, "")
        assert refused.stderr.count("\n") == 1
        assert INSTALL_UV in refused.stderr and INSTALL_BUN in refused.stderr
        assert "~/.local/bin" in refused.stderr and "~/.bun/bin" in refused.stderr

    # 2. Missing uv, old bun (1.3.5).
    _write_bun_stub(bun_path, version="1.3.5")
    missing_uv_old_bun = leaf("--version")
    assert (missing_uv_old_bun.returncode, missing_uv_old_bun.stdout) == (127, "")
    assert missing_uv_old_bun.stderr.count("\n") == 1
    assert INSTALL_UV in missing_uv_old_bun.stderr
    assert "1.4.5" in missing_uv_old_bun.stderr and "1.3.5" in missing_uv_old_bun.stderr
    assert "bun upgrade" in missing_uv_old_bun.stderr

    # 3. Missing uv only (bun 1.4.5 present in ~/.bun/bin).
    _write_bun_stub(bun_path, version="1.4.5")
    missing_uv = leaf("--version")
    assert (missing_uv.returncode, missing_uv.stdout) == (127, "")
    assert missing_uv.stderr.count("\n") == 1 and INSTALL_UV in missing_uv.stderr
    assert "~/.local/bin" in missing_uv.stderr
    assert INSTALL_BUN not in missing_uv.stderr

    # 4. Missing bun only (uv present in ~/.local/bin).
    bun_path.unlink()
    _write_stub(uv_path, "echo started")
    missing_bun = leaf("--version")
    assert (missing_bun.returncode, missing_bun.stdout) == (127, "")
    assert missing_bun.stderr.count("\n") == 1 and INSTALL_BUN in missing_bun.stderr
    assert "~/.bun/bin" in missing_bun.stderr
    assert INSTALL_UV not in missing_bun.stderr

    # 5. Old bun (1.3.5) with uv present -> bun upgrade refusal.
    _write_bun_stub(bun_path, version="1.3.5")
    old_bun = leaf("--version")
    assert (old_bun.returncode, old_bun.stdout) == (127, "")
    assert old_bun.stderr.count("\n") == 1
    assert "1.4.5" in old_bun.stderr and "1.3.5" in old_bun.stderr
    assert "bun upgrade" in old_bun.stderr

    # 6. Once both uv and bun >= 1.4.5 exist, retry starts without PATH change.
    _write_bun_stub(bun_path, version="1.4.5")
    started = leaf("--version")
    assert (started.returncode, started.stdout) == (0, "started\n"), started.stderr


def test_bin_leaf_scans_path_past_an_older_bun_to_find_one_at_or_above_floor(
    tmp_path, without_tools
):
    """An older `bun` earlier on PATH (such as a stale `~/.bun/bin/bun` ahead of
    `/opt/homebrew/bin/bun`) does not block a qualifying `bun >= 1.4.5` later on PATH
    or in `~/.bun/bin`; only when none qualify does the launcher refuse with the
    first older version seen."""
    old_first = tmp_path / "old-first"
    old_second = tmp_path / "old-second"
    good_later = tmp_path / "good-later"
    _write_stub(tmp_path / "home/.local/bin/uv", "exit 0")
    _write_bun_stub(old_first / "bun", version="1.3.5", body='echo "old-first"')
    _write_bun_stub(old_second / "bun", version="1.2.0", body='echo "old-second"')
    _write_bun_stub(good_later / "bun", version="1.4.5", body='echo "good-later"')

    def run_with_path(*dirs):
        path = os.pathsep.join([*(str(d) for d in dirs), without_tools["PATH"]])
        return subprocess.run(
            [str(PLUGIN_ROOT / "bin/leaf"), "page", "events", "/tmp/demo"],
            env=without_tools | {"PATH": path},
            capture_output=True,
            text=True,
            timeout=STATED_TIMEOUT,
            check=False,
        )

    # Older bun first on PATH, qualifying bun later on PATH -> uses later bun.
    picked_later = run_with_path(old_first, good_later)
    assert (picked_later.returncode, picked_later.stdout, picked_later.stderr) == (
        0,
        "good-later\n",
        "",
    )

    # A bun that can't run here, as Windows's in WSL -> uses the later bun, and without
    # one says that none is installed.
    windows = tmp_path / "windows"
    _write_stub(windows / "bun", '[ "$1" = --version ] && echo 1.4.5 || exit 1')
    assert run_with_path(windows, good_later).stdout == "good-later\n"
    only_windows = run_with_path(windows)
    assert (only_windows.returncode, only_windows.stdout) == (127, "")
    assert INSTALL_BUN in only_windows.stderr

    # Only older buns on PATH -> refuses naming the first older version seen.
    only_old = run_with_path(old_first, old_second)
    assert (only_old.returncode, only_old.stdout) == (127, "")
    assert "found 1.3.5" in only_old.stderr and "bun upgrade" in only_old.stderr

    # Older bun on PATH, qualifying bun in ~/.bun/bin -> falls through to ~/.bun/bin.
    _write_bun_stub(
        tmp_path / "home/.bun/bin/bun", version="1.4.5", body='echo "home-bun"'
    )
    picked_home = run_with_path(old_first)
    assert (picked_home.returncode, picked_home.stdout, picked_home.stderr) == (
        0,
        "home-bun\n",
        "",
    )


def test_without_uv_or_bun_a_harness_hears_why_from_its_hooks(tmp_path, without_tools):
    """Codex shows a failed hook's status at every event and never its reason, and
    shows a `systemMessage` whole. So its hooks name the missing installers or
    `bun upgrade` as the session starts, and say nothing after that. Antigravity has
    no such message, so its hooks fail with the reason on stderr, and a page the user
    has open doesn't go quiet without a word."""
    cleanup_model.state_home()  # Leaf has run here, so no hook skips uv.

    def run_hook(harness, event):
        return subprocess.run(
            ["/bin/sh", "-c", _registered_hook_command(harness, event)],
            input=json.dumps({"hook_event_name": event, "session_id": "s"}),
            cwd=PLUGIN_ROOT,
            env=without_tools,
            capture_output=True,
            text=True,
            timeout=STATED_TIMEOUT,
            check=False,
        )

    said = {}
    for harness in ("codex", "antigravity"):
        for event in _registrations(harness):
            if event == "SessionEnd":
                continue
            ran = run_hook(harness, event)
            said[harness, event] = (ran.returncode, ran.stdout, ran.stderr)
    status, printed, errors = said.pop(("codex", "SessionStart"))
    [message] = json.loads(printed).items()
    assert (status, errors, message[0]) == (0, "", "systemMessage")
    assert INSTALL_UV in message[1] and INSTALL_BUN in message[1]
    for event in _registrations("antigravity"):
        status, printed, errors = said.pop(("antigravity", event))
        assert (status, printed) == (1, "")
        assert INSTALL_UV in errors and INSTALL_BUN in errors
    assert len(said) == 4 and set(said.values()) == {(0, "", "")}

    # With uv present and bun missing, Codex SessionStart names Bun's installer.
    _write_stub(tmp_path / "home/.local/bin/uv", "exit 0")
    missing_bun = run_hook("codex", "SessionStart")
    assert (missing_bun.returncode, missing_bun.stderr) == (0, "")
    assert INSTALL_BUN in json.loads(missing_bun.stdout)["systemMessage"]

    # With uv present and old bun (1.3.5), Codex SessionStart names `bun upgrade`.
    _write_bun_stub(tmp_path / "home/.bun/bin/bun", version="1.3.5")
    old_bun = run_hook("codex", "SessionStart")
    assert (old_bun.returncode, old_bun.stderr) == (0, "")
    assert "bun upgrade" in json.loads(old_bun.stdout)["systemMessage"]


def test_a_command_says_that_it_starts_the_first_download(tmp_path):
    """uv is silent through a download that can outlast an agent's limit on a command,
    so a Python command says what it waits on, until the environment stands. What a
    harness runs says nothing, since it reads the output of its own launches."""
    project = tmp_path / "plugin"
    (project / "bin").mkdir(parents=True)
    shutil.copy(PLUGIN_ROOT / "bin/leaf", project / "bin/leaf")
    (project / "pyproject.toml").touch()
    _write_stub(tmp_path / "uv", "exit 0")
    _write_bun_stub(tmp_path / "bun", version="1.4.5", body="exit 0")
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
    assert "first run downloads its environment" in said("page", "check", "demo")
    built = project / ".venv/bin/leaf"
    built.parent.mkdir(parents=True)
    built.write_text("")
    built.chmod(0o755)
    assert said("page", "check", "demo") == ""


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
    _write_bun_stub(tmp_path / "bun", version="1.4.5")
    for tool, script in {
        "uv": 'echo "builds ${UV_PROJECT_ENVIRONMENT-unset}"; shift 5; exec "$@"',
        "python": 'echo "runs ${UV_PROJECT_ENVIRONMENT-unset}"',
    }.items():
        _write_stub(tmp_path / tool, script)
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
        (["page", "check", "demo"], True),
    ],
)
def test_no_turn_waits_for_the_first_download(tmp_path, monkeypatch, arguments, waits):
    """Leaf's first run downloads its environment, which on an ordinary line takes
    longer than a hook has. Until a Leaf has run and made the state home, which keeps
    every session and claim, no hook has anything to act on, so each leaves the
    download to the other launches."""
    monkeypatch.setenv("XDG_STATE_HOME", str(tmp_path / "state"))
    tools = tmp_path / "tools"
    _write_stub(tools / "uv", "echo launched")
    _write_bun_stub(tools / "bun", version="1.4.5")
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


def test_bin_leaf_dispatches_stage1_commands_to_bun(tmp_path):
    """`bin/leaf` routes `--root`, `page events`, `page observations`, and `mcp` to
    Bun before `SANDBOX_RUNTIME`, keeps `page list` on the Python/bridge path, and
    bootstraps `.venv` on first `mcp` run."""
    project = tmp_path / "plugin"
    launcher = project / "bin/leaf"
    launcher.parent.mkdir(parents=True)
    shutil.copy(PLUGIN_ROOT / "bin/leaf", launcher)
    (project / "pyproject.toml").touch()
    _write_stub(project / ".venv/bin/python", 'printf "bridge:%s\\n" "$*"')

    uv_log = tmp_path / "uv.log"
    tools = tmp_path / "tools"
    _write_stub(
        tools / "uv",
        f'printf "uv:%s|%s\\n" "${{UV_PROJECT_ENVIRONMENT-}}" "$*" >> "{uv_log}"\n'
        'echo "uv-stdout-must-go-to-stderr"\n',
    )
    _write_bun_stub(
        tools / "bun",
        version="1.4.5",
        body='printf "%s\\n" "$@"',
    )

    def run(*args, extra_env=None):
        env = {
            k: v
            for k, v in os.environ.items()
            if k not in ("SANDBOX_RUNTIME", "UV_PROJECT_ENVIRONMENT")
        }
        env["PATH"] = f"{tools}:/usr/bin:/bin"
        if extra_env:
            env.update(extra_env)
        return subprocess.run(
            [str(launcher), *args],
            env=env,
            capture_output=True,
            text=True,
            timeout=STATED_TIMEOUT,
            check=False,
        )

    expected_prefix = [
        "--no-install",
        "--no-env-file",
        "--config=/dev/null",
        f"--tsconfig-override={project}/server/vendor/tsconfig.json",
        f"{project}/server/main.ts",
    ]

    # 1. Switched `page` and read-only `package` commands bypass SANDBOX_RUNTIME and uv.
    for cmd in (
        ("page", "events", "/tmp/demo", "--follow", "--after", "3"),
        ("page", "inspect", "/tmp/demo", "--revision", "1"),
        ("page", "_lint-packages", "/tmp/demo"),
        ("page", "observations", "/tmp/demo", "--type", "event"),
        ("page", "reference", "/tmp/demo"),
        ("package", "list"),
        ("package", "check", "/tmp/kit"),
    ):
        res = run(*cmd, extra_env={"SANDBOX_RUNTIME": "1"})
        assert (res.returncode, res.stderr) == (0, "")
        assert res.stdout.splitlines() == [*expected_prefix, *cmd]
    assert not uv_log.exists()

    # 1b. `package init`, `package install`, and `package run` use the bridge under SANDBOX_RUNTIME=1
    #     (workspace/state-home writes and uv script execution) and run directly on Bun outside it.
    for cmd in (
        ("package", "init", "/tmp/kit", "--widget", "lf-demo"),
        ("package", "install", "/tmp/kit"),
        ("package", "run", "playwright", "import_trace.py", "--help"),
    ):
        bridged = run(*cmd, extra_env={"SANDBOX_RUNTIME": "1"})
        assert (bridged.returncode, bridged.stderr) == (0, "")
        assert (
            bridged.stdout.strip()
            == f"bridge:-I -m leaf.base.bridge run {' '.join(cmd)}"
        )
        direct = run(*cmd)
        assert (direct.returncode, direct.stderr) == (0, "")
        assert direct.stdout.splitlines() == [*expected_prefix, *cmd]
    assert not uv_log.exists()

    # 1c. `package check --render` stays on Python/bridge until Stage 3C-1 lands.
    for cmd in (
        ("package", "check", "--render", "/tmp/kit"),
        ("package", "check", "/tmp/kit", "--render"),
    ):
        bridged = run(*cmd, extra_env={"SANDBOX_RUNTIME": "1"})
        assert (bridged.returncode, bridged.stderr) == (0, "")
        assert (
            bridged.stdout.strip()
            == f"bridge:-I -m leaf.base.bridge run {' '.join(cmd)}"
        )
        direct = run(*cmd)
        assert direct.returncode == 0
        assert uv_log.read_text().splitlines() == [
            f"uv:|run -q --no-dev --project {project} python -P -m leaf {' '.join(cmd)}"
        ]
        uv_log.unlink()

    # 2. `page list` stays on the bridge under SANDBOX_RUNTIME=1 and uv outside it.
    bridged_list = run("page", "list", extra_env={"SANDBOX_RUNTIME": "1"})
    assert (bridged_list.returncode, bridged_list.stderr) == (0, "")
    assert bridged_list.stdout.strip() == "bridge:-I -m leaf.base.bridge run page list"

    direct_list = run("page", "list")
    assert direct_list.returncode == 0
    assert uv_log.read_text().splitlines() == [
        f"uv:|run -q --no-dev --project {project} python -P -m leaf page list"
    ]
    uv_log.unlink()

    # 3. `--root` and `mcp` bypass SANDBOX_RUNTIME, sync .venv to stderr on first run
    #    (never polluting stdout), and skip uv sync once .venv/bin/leaf exists.
    for cmd in (("--root",), ("mcp",)):
        cold = run(
            *cmd,
            extra_env={
                "SANDBOX_RUNTIME": "1",
                "UV_PROJECT_ENVIRONMENT": "/user/venv",
            },
        )
        assert cold.returncode == 0
        assert "uv-stdout-must-go-to-stderr" in cold.stderr
        assert cold.stdout.splitlines() == [*expected_prefix, *cmd]
        assert uv_log.read_text().splitlines() == [
            f"uv:{project}/.venv|sync -q --no-dev --project {project}"
        ]
        uv_log.unlink()

    _write_stub(project / ".venv/bin/leaf", "exit 0")
    for cmd in (("--root",), ("mcp",)):
        warm = run(*cmd, extra_env={"SANDBOX_RUNTIME": "1"})
        assert (warm.returncode, warm.stderr) == (0, "")
        assert warm.stdout.splitlines() == [*expected_prefix, *cmd]
    assert not uv_log.exists()

    # Direct Python invocation (`python -P -m leaf` / `.venv/bin/leaf`) hands off
    # ported `page` and `package` subcommands to `bin/leaf` (Bun), `--help` included.
    for group, subcmd in (
        ("page", "events"),
        ("page", "observations"),
        ("package", "list"),
        ("package", "init"),
        ("package", "install"),
        ("package", "run"),
    ):
        handed = subprocess.run(
            [sys.executable, "-P", "-m", "leaf", group, subcmd, "--help"],
            capture_output=True,
            text=True,
            timeout=STATED_TIMEOUT,
            check=False,
        )
        assert (handed.returncode, handed.stderr) == (0, "")
        assert f"leaf {group} {subcmd}" in handed.stdout


def test_installed_archive_runs_stage1_commands_without_node_modules(tmp_path):
    """A `git archive HEAD` install has no `node_modules`, no `server/tsconfig.json`,
    and no `server/**/*.test.ts`, and runs all switched Bun commands (`--root`,
    `page events`, `page inspect`, `page observations`, `page reference`, `mcp`)
    through `bin/leaf` with empty stderr."""
    from leaf.base.schema import kernel_registry

    installed = tmp_path / "plugin"
    installed.mkdir()
    archive = subprocess.check_output(
        ["git", "-C", str(PLUGIN_ROOT), "archive", "HEAD"]
    )
    with tarfile.open(fileobj=io.BytesIO(archive)) as tar:
        tar.extractall(installed, filter="data")

    assert not (installed / "node_modules").exists()
    assert not (installed / "server/tsconfig.json").exists()
    assert list((installed / "server").rglob("*.test.ts")) == []

    page = tmp_path / "page"
    page.mkdir()
    (page / "events.jsonl").write_text(
        json.dumps(
            {
                "id": "e1",
                "kind": "comment",
                "author": "user",
                "ts": "2026-05-04T09:00:00Z",
                "text": "hello",
            }
        )
        + "\n"
    )
    (page / "observations.jsonl").write_text(
        json.dumps({"ts": "2026-05-04T09:00:00Z", "type": "command", "argv": ["test"]})
        + "\n"
    )
    protocol = kernel_registry()["$events"]["protocol"]
    (page / "layer.json").write_text(
        json.dumps({"format": f"leaf-layer/{protocol}", "packages": ["reading"]}) + "\n"
    )
    (page / "index.html").write_text(
        "<!doctype html><html><head><title>Archive</title>"
        "<style>p { color: navy; }</style></head>"
        '<body><main><p id="p">One two three four five six seven eight nine ten eleven twelve.</p>'
        '<script type="module">import "https://esm.sh/lit";</script></main></body></html>\n'
    )
    env = os.environ | {"XDG_STATE_HOME": str(tmp_path / "state")}
    leaf = str(installed / "bin/leaf")

    ev = subprocess.run(
        [leaf, "page", "events", str(page)],
        cwd=tmp_path,
        env=env | {"SANDBOX_RUNTIME": "1"},
        capture_output=True,
        text=True,
        timeout=STATED_TIMEOUT,
        check=False,
    )
    assert (ev.returncode, ev.stderr) == (0, "")
    ev_row = json.loads(ev.stdout.strip())
    assert (ev_row["seq"], ev_row["id"], ev_row["text"]) == (1, "e1", "hello")

    obs = subprocess.run(
        [leaf, "page", "observations", str(page)],
        cwd=tmp_path,
        env=env | {"SANDBOX_RUNTIME": "1"},
        capture_output=True,
        text=True,
        timeout=STATED_TIMEOUT,
        check=False,
    )
    assert (obs.returncode, obs.stderr) == (0, "")
    obs_rows = [json.loads(line) for line in obs.stdout.splitlines()]
    assert any(row.get("type") == "command" for row in obs_rows)

    ref = subprocess.run(
        [leaf, "page", "reference", str(page)],
        cwd=tmp_path,
        env=env | {"SANDBOX_RUNTIME": "1"},
        capture_output=True,
        text=True,
        timeout=STATED_TIMEOUT,
        check=False,
    )
    assert (ref.returncode, ref.stderr) == (0, "")
    ref_json = json.loads(ref.stdout)
    assert "lf-options" in ref_json
    assert "reading" in ref_json["$instructions"]["author"]

    insp = subprocess.run(
        [leaf, "page", "inspect", str(page)],
        cwd=tmp_path,
        env=env | {"SANDBOX_RUNTIME": "1"},
        capture_output=True,
        text=True,
        timeout=STATED_TIMEOUT,
        check=False,
    )
    assert (insp.returncode, insp.stderr) == (0, "")
    insp_json = json.loads(insp.stdout)
    assert insp_json["css"]["page"]["rules"] == 1
    assert insp_json["words"]["shown"] == 12

    pkg_list = subprocess.run(
        [leaf, "package", "list"],
        cwd=tmp_path,
        env=env | {"SANDBOX_RUNTIME": "1"},
        capture_output=True,
        text=True,
        timeout=STATED_TIMEOUT,
        check=False,
    )
    assert (pkg_list.returncode, pkg_list.stderr) == (0, "")
    assert any(
        each["name"] == "default" and each["always"]
        for each in json.loads(pkg_list.stdout)["packages"]
    )

    pkg_check = subprocess.run(
        [leaf, "package", "check", str(installed / "packages/default")],
        cwd=tmp_path,
        env=env | {"SANDBOX_RUNTIME": "1"},
        capture_output=True,
        text=True,
        timeout=STATED_TIMEOUT,
        check=False,
    )
    assert (pkg_check.returncode, pkg_check.stderr) == (0, "")
    assert json.loads(pkg_check.stdout) == {
        "status": 0,
        "findings": [],
        "browser": None,
    }
    assert not (installed / ".venv").exists()

    root_out = subprocess.run(
        [leaf, "--root"],
        cwd=tmp_path,
        env=env | {"SANDBOX_RUNTIME": "1"},
        capture_output=True,
        text=True,
        timeout=COMPOSITE_TIMEOUT,
        check=False,
    )
    assert (root_out.returncode, root_out.stderr) == (0, "")
    assert root_out.stdout.strip() == str(installed.resolve())
    assert (installed / ".venv/bin/leaf").is_file()

    # A symlinked `/usr/local/bin/leaf -> $LEAF_INSTALL/bin/leaf` resolves the same
    # plugin root and runs both Bun (`--root`) and Python (`--version`) offline.
    linked = tmp_path / "usr-local-bin/leaf"
    linked.parent.mkdir()
    linked.symlink_to(installed / "bin/leaf")
    linked_root = subprocess.run(
        [str(linked), "--root"],
        cwd=tmp_path,
        env=env,
        capture_output=True,
        text=True,
        timeout=STATED_TIMEOUT,
        check=False,
    )
    assert (linked_root.returncode, linked_root.stderr) == (0, "")
    assert linked_root.stdout.strip() == str(installed.resolve())
    linked_ver = subprocess.run(
        [str(linked), "--version"],
        cwd=tmp_path,
        env=env | {"UV_OFFLINE": "1"},
        capture_output=True,
        text=True,
        timeout=STATED_TIMEOUT,
        check=False,
    )
    assert linked_ver.returncode == 0, linked_ver.stderr
    assert linked_ver.stdout.startswith("leaf ")

    mcp_input = (
        "\n".join(
            [
                json.dumps(
                    {
                        "jsonrpc": "2.0",
                        "id": 0,
                        "method": "initialize",
                        "params": {
                            "protocolVersion": "2025-06-18",
                            "capabilities": {},
                            "clientInfo": {"name": "archive-test", "version": "0"},
                        },
                    }
                ),
                json.dumps({"jsonrpc": "2.0", "method": "notifications/initialized"}),
                json.dumps(
                    {"jsonrpc": "2.0", "id": 1, "method": "tools/list", "params": {}}
                ),
            ]
        )
        + "\n"
    )
    mcp = subprocess.run(
        [leaf, "mcp"],
        input=mcp_input,
        cwd=tmp_path,
        env=env | {"SANDBOX_RUNTIME": "1"},
        capture_output=True,
        text=True,
        timeout=COMPOSITE_TIMEOUT,
        check=False,
    )
    assert (mcp.returncode, mcp.stderr) == (0, "")
    replies = [json.loads(line) for line in mcp.stdout.splitlines()]
    assert [r["id"] for r in replies] == [0, 1]
    assert [t["name"] for t in replies[1]["result"]["tools"]] == ["run"]
    assert (installed / ".venv/bin/leaf").is_file()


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
    _write_bun_stub(tools / "bun", version="1.4.5")
    _write_stub(
        tools / "uv",
        'printf \'%s\\n\' "$@" > "$UV_CALLED"\n/bin/cat > "$UV_INPUT"',
    )
    _write_stub(tools / "python3", 'printf called > "$PYTHON_CALLED"\nexit 99')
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
