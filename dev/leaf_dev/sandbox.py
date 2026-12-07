"""Isolated harness homes, Codex plugin setup, scratch workspaces, and macOS Seatbelt
sandboxes for child agents.

A child runs from a scratch cwd outside any repository (`scratch`), so no project
instructions load, under a home of its own beside that cwd, so its bypassed permissions
write to that home rather than the user's `~` (children given the user's home once
appended to the user's `~/.claude/CLAUDE.md`). The home carries only the host's login;
on macOS, native authoring sessions run under `authoring_sandbox` to isolate shared
`/tmp`, host plugin payloads and other processes.
"""

import base64
import json
import os
import shlex
import shutil
import subprocess
import tempfile
import time
from contextlib import contextmanager
from pathlib import Path
from typing import IO

import click
import psutil

from leaf.base.harnesses.claude_code import claude_code_config
from leaf.base.harnesses.codex import codex_home as host_codex_home
from leaf_dev.arms import arm_python, environment


def codex_program() -> Path:
    """Resolve the host CLI used to install plugins and run isolated Codex tasks."""
    if (installed := shutil.which("codex")) is None:
        raise click.ClickException("Codex tasks require the Codex CLI; install it")
    return Path(installed).resolve()


def install_codex_plugin(
    codex: Path,
    payload: Path,
    *,
    cwd: Path,
    env: dict[str, str],
    output: IO[str] | None = None,
) -> Path:
    """Install a complete Leaf payload through Codex's native marketplace commands.

    Prepare the installed launcher's environment before native hooks acquire
    their deadlines, and return its directory. Callers supply the isolated
    task's environment and its CLI. Command output is captured on failures and
    copied whole to `output` when the caller keeps a log.
    """

    def run(command: list[str]) -> subprocess.CompletedProcess:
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

    run([str(codex), "plugin", "marketplace", "add", str(payload), "--json"])
    result = run([str(codex), "plugin", "add", "leaf@leaf", "--json"])
    installed = Path(json.loads(result.stdout)["installedPath"])
    run([str(installed / "bin/leaf"), "--root"])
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


def pi_home(path: Path) -> Path:
    """Make `path` a Pi home (`PI_CODING_AGENT_DIR`) whose only login is the host's
    Codex login, as Pi's `openai-codex` provider, which uses the Codex CLI's OAuth
    client and so takes its access token as is.

    The copy leaves out the refresh token: refreshing it rotates it, which would log
    the host's Codex out. A login that expires within the hour is refused, since the
    copy cannot outlive it."""
    host = host_codex_home()
    tokens = json.loads((host / "auth.json").read_text())["tokens"]
    claims = tokens["access_token"].split(".")[1]
    expires = json.loads(base64.urlsafe_b64decode(claims + "=" * (-len(claims) % 4)))[
        "exp"
    ]
    if expires - time.time() < 3600:
        raise click.ClickException(
            "The Codex login expires within the hour; run `codex` once to refresh it."
        )
    path.mkdir(mode=0o700)
    auth = path / "auth.json"
    auth.write_text(
        json.dumps(
            {
                "openai-codex": {
                    "type": "oauth",
                    "access": tokens["access_token"],
                    "refresh": "",
                    "expires": expires * 1000,
                    "accountId": tokens["account_id"],
                }
            }
        )
    )
    auth.chmod(0o600)
    return path


def claude_home(path: Path) -> Path:
    """Make `path` a home (`HOME`) holding the host's Claude Code login, so a Claude
    Code child run under it reads none of the host's settings, plugins, hooks,
    instructions or sessions. A macOS login is in the keychain, which the home
    links to; elsewhere it is a copy of the host's credentials."""
    # The home may hold a copy of the user's login, so no one else may enter it.
    path.mkdir(mode=0o700, exist_ok=True)
    path.chmod(0o700)
    keychains = Path.home() / "Library/Keychains"
    if keychains.is_dir() and not (path / "Library/Keychains").is_symlink():
        (path / "Library").mkdir(parents=True, exist_ok=True)
        (path / "Library/Keychains").symlink_to(keychains)
    credentials = claude_code_config() / ".credentials.json"
    if credentials.is_file():
        (path / ".claude").mkdir(parents=True, exist_ok=True)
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


def retire_sessions(payload: Path, state: Path) -> None:
    """End this sample's generations, join detached delivery retirement and stop
    the page servers it started.

    The arm owns its records and leases, so its interpreter applies its canonical
    lifecycle transition. A private App Server ending does not end persisted-chat
    ownership. Take each adapter's lease, then its startup lock: the former joins
    the watch, and the latter joins the final writes its retirement makes after
    releasing that lease. Then stop each server this state home's rows name and
    wait for its lease: a session's server would otherwise outlive the session by
    its orphan grace, and a persistent one until it noticed its page gone, writing
    into the state home while `scratch` removes it. No native session or server
    may still use this state home.
    """
    # Startup can fail before anything uses this isolated state home.
    if not state.exists() or not any(state.iterdir()):
        return
    subprocess.run(
        [
            *arm_python(payload),
            "-c",
            """
import json
from leaf.base.sessions import SESSION_SUFFIX, end_session
from leaf.base.state import flocked, state_home
from leaf.base.leases import adapter_lease_path
from leaf.agents.codex_adapter import adapter_start_lock_path
from leaf.pages.hosting import cmd_stop
from leaf.agents.presence import live_servers

sessions = state_home() / "sessions"
for path in sessions.glob(f"*.{SESSION_SUFFIX}"):
    session = json.loads(path.read_text())["id"]
    end_session(session)
    with flocked(adapter_lease_path(session)), flocked(adapter_start_lock_path(session)):
        pass
for page, _row, _service in list(live_servers()):
    cmd_stop(page)
""",
        ],
        env=environment(XDG_STATE_HOME=str(state)),
        capture_output=True,
        text=True,
        check=True,
    )


# Isolation variables that tie a child (and anything it detaches) to its
# scratch directory or state home, without matching a developer's PWD.
_OWNED_VARIABLES = (
    "XDG_STATE_HOME",
    "HOME",
    "CODEX_HOME",
    "PI_CODING_AGENT_DIR",
    "XDG_CONFIG_HOME",
)


def _under_any(value: str, roots: tuple[Path, ...]) -> bool:
    if not value or not os.path.isabs(value):
        return False
    try:
        resolved = Path(value).resolve()
    except (OSError, ValueError):
        return False
    return any(resolved.is_relative_to(root) for root in roots)


def stop_left_running(*roots: Path) -> list[str]:
    """Stop every process whose isolation variables sit under `roots`, and name each.

    Resolves symlinks on both sides, excludes this process, and gives each
    matched process 10 s to exit on SIGTERM before SIGKILL.
    """
    resolved = tuple(root.resolve() for root in roots)
    pid = os.getpid()
    left: list[psutil.Process] = []
    for process in psutil.process_iter():
        if process.pid == pid:
            continue
        try:
            env = process.environ()
        except (psutil.NoSuchProcess, psutil.AccessDenied, psutil.ZombieProcess):
            continue
        if any(_under_any(env.get(name, ""), resolved) for name in _OWNED_VARIABLES):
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


@contextmanager
def scratch(payload: Path | None = None, *, state: Path | None = None):
    """Own a scenario's cwd and sibling credential home until scoring ends.

    A Leaf-owning sample supplies its arm and, when outside the cwd, its state
    home. On exit, `scratch` retires native session resources in that state home
    and stops any remaining processes tied to the temporary directory or state
    home (`stop_left_running`) before deleting the directory. HTML samples and
    nested readers sharing a parent's state omit the arm and own only their
    workspace.
    """
    with tempfile.TemporaryDirectory(prefix="leaf-eval-") as directory:
        root = Path(directory)
        work = root / "cwd"
        work.mkdir()
        try:
            yield work
        finally:
            try:
                if payload is not None:
                    retire_sessions(
                        payload, state if state is not None else work / "state"
                    )
            finally:
                if left := stop_left_running(
                    root, *((state,) if state is not None else ())
                ):
                    click.echo(
                        "Stopped what the session left running:\n"
                        + "\n".join(f"  {command}" for command in left),
                        err=True,
                    )


def authoring_sandbox(*owned: Path) -> str:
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
    so the rules name that. Host plugin payloads are inaccessible: a guessed global
    cache path must not replace the sample's installed instructions. Credentials
    outside those payloads remain available. Signals stay within the inherited sandbox:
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
    host_plugins = (
        host_codex_home() / "plugins",
        claude_code_config() / "plugins",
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
                for path in host_plugins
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


def private_program(executable: Path, home: Path, *owned: Path) -> Path:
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
        [sandbox, "-p", authoring_sandbox(home, *owned), str(executable)]
    )
    launcher.write_text(f'#!/bin/sh\nexec {command} "$@"\n')
    launcher.chmod(0o700)
    return launcher
