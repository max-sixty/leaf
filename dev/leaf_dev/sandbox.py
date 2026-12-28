"""Isolated harness homes, Codex plugin setup, scratch workspaces, and operating-system
sandboxes for child agents.

A child runs from a scratch cwd outside any repository (`scratch`), so no project
instructions load, under a home of its own beside that cwd, so its bypassed permissions
write to that home rather than the user's `~` (children given the user's home once
appended to the user's `~/.claude/CLAUDE.md`). The home carries only the host's login;
on macOS, native authoring sessions run under `authoring_sandbox` to isolate shared
`/tmp`, host plugin payloads and other processes, and on Linux, Claude Code's single
turns run under `linux_sandbox`.
"""

import json
import os
import shlex
import shutil
import signal
import subprocess
import tempfile
from collections.abc import Sequence
from contextlib import contextmanager
from pathlib import Path
from typing import IO

import click
import psutil

from leaf_dev.arms import environment
from leaf_dev.page_io import PATH_LOCKS, bun_executable, claude_code_config
from leaf_dev.page_io import codex_home as host_codex_home


def codex_program() -> Path:
    """Resolve the host CLI used to install plugins and run isolated Codex tasks."""
    if (installed := shutil.which("codex")) is None:
        raise click.ClickException("Codex tasks require the Codex CLI; install it")
    return Path(installed).resolve()


def antigravity_program() -> Path:
    """Resolve the host CLI used to install plugins and run isolated Antigravity tasks."""
    if (installed := shutil.which("agy")) is None:
        raise click.ClickException(
            "Antigravity tasks require the Antigravity CLI (`agy`); install it"
        )
    return Path(installed).resolve()


EVAL_OPTIONS = frozenset(
    {
        "--tools",
        "--plugin-dir",
        "--resume",
        "--json-schema",
    }
)


def parse_eval_options(args: tuple[str, ...], *, harness: str) -> dict[str, str]:
    """Parse shared `run_agent` / `LiveChild` option pairs."""
    options: dict[str, str] = {}
    values = iter(args)
    for name in values:
        if name not in EVAL_OPTIONS:
            raise ValueError(f"unsupported {harness} eval option: {name}")
        options[name] = next(values)
    return options


def kill_process_group(proc: subprocess.Popen) -> None:
    """Send SIGKILL to `proc`'s process group if still alive."""
    proc.poll()
    try:
        os.killpg(proc.pid, signal.SIGKILL)
    except ProcessLookupError:
        pass


def terminate_process_group(proc: subprocess.Popen) -> None:
    """Terminate `proc`, escalating to `kill_process_group` after 5 s."""
    if proc.poll() is None:
        proc.terminate()
        try:
            proc.wait(timeout=5)
        except subprocess.TimeoutExpired:
            kill_process_group(proc)
            proc.wait()
    kill_process_group(proc)


def keychain_home(path: Path) -> Path:
    """Make `path` a private home (`HOME`) sharing only the host's macOS Keychain
    login, so a child reads none of the host's plugins, rules, skills or settings."""
    path.mkdir(mode=0o700, exist_ok=True)
    path.chmod(0o700)
    keychains = Path.home() / "Library/Keychains"
    if keychains.is_dir() and not (path / "Library/Keychains").is_symlink():
        (path / "Library").mkdir(parents=True, exist_ok=True)
        (path / "Library/Keychains").symlink_to(keychains)
    return path


def _run_logged(
    command: list[str],
    *,
    cwd: Path,
    env: dict[str, str],
    output: IO[str] | None = None,
) -> subprocess.CompletedProcess:
    result = subprocess.run(
        command,
        cwd=cwd,
        env=env,
        check=False,
        capture_output=True,
        text=True,
    )
    if output is not None:
        output.write(result.stdout)
        output.write(result.stderr)
        output.flush()
    result.check_returncode()
    return result


def install_antigravity_plugin(
    agy: Path,
    payload: Path,
    *,
    cwd: Path,
    env: dict[str, str],
    output: IO[str] | None = None,
) -> Path:
    """Install a complete Leaf payload into an isolated Antigravity home via
    `agy plugin install` and verify its launcher."""
    _run_logged(
        [str(agy), "plugin", "install", str(payload)],
        cwd=cwd,
        env=env,
        output=output,
    )
    installed = Path(env["HOME"]) / ".gemini" / "config" / "plugins" / "leaf"
    _run_logged(
        [str(installed / "bin/leaf"), "--root"], cwd=cwd, env=env, output=output
    )
    return installed


def install_codex_plugin(
    codex: Path,
    payload: Path,
    *,
    cwd: Path,
    env: dict[str, str],
    output: IO[str] | None = None,
) -> Path:
    """Install a complete Leaf payload through Codex's native marketplace commands.

    Run the installed launcher once before native hooks acquire their deadlines, on
    this machine's Bun where the task has none, and return its directory. Callers
    supply the isolated task's environment and its CLI. Command output is captured on
    failures and copied whole to `output` when the caller keeps a log.
    """
    _run_logged(
        [str(codex), "plugin", "marketplace", "add", str(payload), "--json"],
        cwd=cwd,
        env=env,
        output=output,
    )
    result = _run_logged(
        [str(codex), "plugin", "add", "leaf@leaf", "--json"],
        cwd=cwd,
        env=env,
        output=output,
    )
    installed = Path(json.loads(result.stdout)["installedPath"])
    path = f"{env['PATH']}{os.pathsep}{Path(bun_executable()).parent}"
    _run_logged(
        [str(installed / "bin/leaf"), "--root"],
        cwd=cwd,
        env={**env, "PATH": path},
        output=output,
    )
    return installed


def codex_home(path: Path, config: str = "") -> Path:
    """Make `path` a Codex home sharing the host's login and holding `config` as its
    `config.toml`, so a Codex child run with `CODEX_HOME=path` reads none of the
    host's settings, plugins, hooks or task history. Codex still reads the user's
    `~/.agents/skills`, which `CODEX_HOME` does not move. Keep one credential file:
    a child refreshing a copied login would leave the host's refresh token stale."""
    path.mkdir(mode=0o700, parents=True)
    host = host_codex_home()
    (path / "auth.json").symlink_to((host / "auth.json").resolve())
    (path / "config.toml").write_text(config)
    return path


def claude_home(path: Path) -> Path:
    """Make `path` a home (`HOME`) holding the host's Claude Code login, so a Claude
    Code child run under it reads none of the host's settings, plugins, hooks,
    instructions or sessions. A macOS login is in the keychain, which the home
    links to; elsewhere it is a copy of the host's credentials. Its settings take
    another process's message straight in, since a headless child that bypasses
    permissions drops Leaf's wake otherwise
    (`claude_code.message_claude_code_session`)."""
    keychain_home(path)
    (path / ".claude").mkdir(parents=True, exist_ok=True)
    (path / ".claude/settings.json").write_text('{"crossSessionInbound": "accept"}')
    credentials = claude_code_config() / ".credentials.json"
    if credentials.is_file():
        shutil.copy(credentials, path / ".claude/.credentials.json")
    return path


def claude_environment(home: Path, **extra: str) -> dict[str, str]:
    """The environment of a Claude Code child under `home` (`claude_home`): its
    config is the home's, never one `CLAUDE_CONFIG_DIR` names, and it keeps no memory."""
    env = environment(
        HOME=str(home),
        CLAUDE_CODE_DISABLE_AUTO_MEMORY="1",
        **extra,
    )
    env.pop("CLAUDE_CONFIG_DIR", None)
    return env


def stop_left_running(root: Path) -> list[str]:
    """Stop every other process whose `HOME` or `XDG_STATE_HOME` lies under `root`,
    and name each. Gives matched processes 10 s to exit on SIGTERM before SIGKILL."""
    resolved = root.resolve()
    pid = os.getpid()
    left: list[psutil.Process] = []
    for process in psutil.process_iter():
        if process.pid == pid:
            continue
        try:
            env = process.environ()
        except (psutil.NoSuchProcess, psutil.AccessDenied, psutil.ZombieProcess):
            continue
        if any(
            Path(value).resolve().is_relative_to(resolved)
            for name in ("HOME", "XDG_STATE_HOME")
            if (value := env.get(name))
        ):
            left.append(process)
    commands: list[str] = []
    for process in left:
        try:
            name = process.name()
            process.terminate()
            # A process's arguments can carry a credential, so its name and id say
            # what was stopped.
            commands.append(f"{name} (pid {process.pid})")
        except (psutil.NoSuchProcess, psutil.AccessDenied, psutil.ZombieProcess):
            pass
    _, alive = psutil.wait_procs(left, timeout=10)
    for process in alive:
        try:
            process.kill()
        except (psutil.NoSuchProcess, psutil.AccessDenied, psutil.ZombieProcess):
            pass
    if alive:
        psutil.wait_procs(alive, timeout=10)
    return commands


def child_home(cwd: Path) -> Path:
    """The sibling credential home paired with a scratch workspace `cwd`."""
    return cwd.with_name(f"{cwd.name}-home")


def child_state(cwd: Path) -> Path:
    """The child's `XDG_STATE_HOME`, at its `HOME`'s default `.local/state` so
    the skill's literal `~/.local/state/leaf/pages/` lands in `state_home()/pages`."""
    return child_home(cwd) / ".local" / "state"


@contextmanager
def scratch():
    """Own a scenario's cwd and sibling credential home until scoring ends.

    Stops every process whose `HOME` or `XDG_STATE_HOME` lies under the temporary
    directory (`stop_left_running`) before deleting it.
    """
    with tempfile.TemporaryDirectory(prefix="leaf-eval-") as directory:
        root = Path(directory)
        work = root / "cwd"
        work.mkdir()
        child_home(work).mkdir(mode=0o700)
        try:
            yield work
        finally:
            stop_left_running(root)


def host_plugins() -> tuple[Path, ...]:
    """Where the host's harnesses keep installed plugins and rules: a guessed path
    there must not replace a sample's installed instructions."""
    return (
        host_codex_home() / "plugins",
        claude_code_config() / "plugins",
        Path.home() / ".gemini" / "config" / "plugins",
        Path.home() / ".gemini" / "config" / "rules",
    )


def linux_sandbox(*owned: Path) -> list[str]:
    """The Bubblewrap command prefix that gives a child on Linux its own `/tmp`,
    empty but for `owned`, and empty `host_plugins`. A fixed name such as `/tmp/chk`
    works, and no other sample sees it. Leaf's path locks stay the machine's, since the
    harness runs `leaf` on the child's page too.

    `bwrap` passes no signal on, so a caller can kill the child but not ask it to shut
    down, as a live session's close does."""
    PATH_LOCKS.mkdir(mode=0o700, exist_ok=True)
    hidden = (Path("/tmp"), *(path for path in host_plugins() if path.is_dir()))
    return [
        "bwrap", "--die-with-parent", "--dev-bind", "/", "/",
        *(arg for path in hidden for arg in ("--tmpfs", str(path.resolve()))),
        *(
            arg
            for path in (PATH_LOCKS, *owned)
            for arg in ("--bind", str(path.resolve()), str(path.resolve()))
        ),
        "--",
    ]  # fmt: skip


def authoring_sandbox(*owned: Path, hidden: Sequence[Path] = ()) -> str:
    """Isolate native authoring sessions from the macOS host.

    The child's `TMPDIR` and zsh's `TMPPREFIX` are already private, but
    authoring agents also write fixed names such as `/tmp/chk.py`, which a
    concurrent sample would overwrite or read as its own. Content reads and writes
    under `/tmp` are refused except under `owned`, the child's own directories,
    and the harnesses' machine-local files: Claude Code's per-user directory and each
    shell's cwd file and socket, zsh's here-document files, whose names are
    unique, Leaf's per-user package locks and each App Server's socket directory,
    and Codex's per-user daemon sockets and locks. Metadata remains readable for
    runtime directory traversal. The sandbox resolves `/tmp` to `/private/tmp`,
    so the rules name that. `host_plugins` are inaccessible, and nothing in `hidden`
    can be read, written or run. Credentials outside those payloads remain available.
    Signals stay within the inherited sandbox:
    an author's browser cleanup cannot terminate another sample's or the host's browser.
    A child without a default keychain cannot ask the user to create one, even when
    the author launches the installed Chrome directly.
    """
    uid = os.getuid()
    names = (
        rf"claude-{uid}(/|$)|claude-[0-9a-f]+-cwd$|cc-socks(/|$)|zsh[^/]+$"
        rf"|leaf-path-locks-{uid}(/|$)|leaf-codex-[^/]+(/|$)"
        rf"|codex-daemon-{uid}(/|$)"
    )
    return "\n".join(
        [
            "(version 1)",
            "(allow default)",
            '(deny authorization-right-obtain (right-name "system.keychain.create.loginkc"))',
            "(deny signal)",
            "(allow signal (target same-sandbox))",
            '(deny file-read-data file-write* (subpath "/private/tmp"))',
            f'(allow file-read-data file-write* (regex #"^/private/tmp/({names})"))',
            *(
                f"(deny file-read-data file-write* (subpath {json.dumps(str(path.resolve()))}))"
                for path in host_plugins()
            ),
            *(
                f"(deny file-read* file-write* process-exec* (subpath {json.dumps(str(path.resolve()))}))"
                for path in hidden
            ),
            # Spotlight would still name what is there.
            *(
                ['(deny mach-lookup (global-name "com.apple.metadata.mds"))']
                if hidden
                else []
            ),
            *(
                f"(allow file-read-data file-write* (subpath {json.dumps(str(path.resolve()))}))"
                for path in owned
            ),
            "",
        ]
    )


def authoring_sandbox_instructions(cwd: Path) -> str:
    """The scratch capability of the outer sandbox, shared by native harnesses."""
    return (
        f"Writable scratch directory: `{cwd / 'tmp'}` (`$TMPDIR`).\n"
        "An outer process sandbox rejects arbitrary reads and writes under shared `/tmp`.\n"
    )


def private_program(
    executable: Path, home: Path, *owned: Path, hidden: Sequence[Path] = ()
) -> Path:
    """Wrap an executable with inherited temporary-file isolation.

    App Server accepts an executable, not an argv prefix. The private home's
    launcher execs the native CLI under `authoring_sandbox`, which its subprocesses inherit.
    Callers supply the child's workspace
    and other owned directories, and set its private TMPDIR in their environment.
    """
    if (sandbox := shutil.which("sandbox-exec")) is None:
        return executable
    launcher = home / f"{executable.name}-private-tmp"
    command = shlex.join(
        [
            sandbox,
            "-p",
            authoring_sandbox(home, *owned, hidden=hidden),
            str(executable),
        ]
    )
    launcher.write_text(f'#!/bin/sh\nexec {command} "$@"\n')
    launcher.chmod(0o700)
    return launcher


def sandboxed_browser(executable: str, home: Path) -> str:
    """Return a headless Chrome path usable inside `authoring_sandbox`.

    macOS refuses Chromium's nested Seatbelt sandbox inside `sandbox-exec`,
    crashing its GPU/renderer processes right after printing the DevTools
    endpoint unless `--no-sandbox` is passed. Wrapping `executable` in `home`
    supplies `--no-sandbox` automatically without repeating it in prompts.
    """
    if shutil.which("sandbox-exec") is None:
        return executable
    launcher = home / "headless-chrome"
    launcher.write_text(
        f'#!/bin/sh\nexec {shlex.quote(executable)} --no-sandbox "$@"\n'
    )
    launcher.chmod(0o700)
    return str(launcher)
