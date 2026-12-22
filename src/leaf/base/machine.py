"""This machine: the state home Leaf keeps on it, the settings its user states
for it, and the processes running on it.

Everything here is bound to the machine rather than to a page. The state home
holds this machine's claims, leases, page records, packages, and serving key,
while the process readings say whether a pid a record names still runs,
which programs run above this one — the walk a Codex session's lifetime comes
from when its harness states no pid — and whether the process that ran this
one has exited.

psutil owns the process readings. It asks the kernel directly, which is what
these need: the portable tool is `ps`, macOS ships it setuid root, and the
seatbelt sandbox Codex runs its shell tool under refuses to exec it (measured
inside `codex exec --sandbox workspace-write`: `/bin/ps: Operation not
permitted`). Only those readings import it, and `pid_alive` only for a refused
signal: paths need no third-party library, so ownership discovery need not
import process inspection."""

import errno
import os
import tomllib
from collections.abc import Callable
from pathlib import Path

from leaf.base.refusals import Refused
from leaf.base.state import PLUGIN_ROOT, state_home

SETTINGS: dict[str, type] = {
    "host": str,
    "instructions": str,
    "full_trace": bool,
    "own_model_calls": bool,
}
SETTINGS_FILE = Path("leaf") / "config.toml"


def settings_path() -> Path:
    """$XDG_CONFIG_HOME/leaf/config.toml (~/.config/leaf/config.toml)."""
    root = os.environ.get("XDG_CONFIG_HOME") or Path.home() / ".config"
    return Path(root) / SETTINGS_FILE


def settings(path: Path | None = None) -> dict:
    """What the user wrote in `settings_path`, once for every Leaf on this machine,
    or nothing where there is no file. The keys are `SETTINGS`, such as the host
    every new page is served on (`server.page_access`). A caller names another `path`
    only to ask what the account's own home says (`observation_log.expire_observations`).

    A file rather than environment variables, because every harness starts Leaf
    from an environment of its own: a Claude Code background job descends from its
    daemon rather than the user's shell, and Codex hands its MCP server only the
    variables the plugin lists. Leaf reads this file wherever it runs, so a setting
    written here reaches every Leaf, whichever harness or launcher started it.

    Keys outside `SETTINGS` are ignored without inspecting their values, so a
    newer Leaf can add a key (including a non-string value) without breaking an
    older copy sharing `config.toml`; a mistyped key name is ignored too.
    Malformed TOML and a known key whose value has the wrong type refuse naming
    the file; callers refuse invalid values for the keys they read."""
    path = path or settings_path()
    try:
        stated = tomllib.loads(path.read_text())
    except FileNotFoundError:
        return {}
    except tomllib.TOMLDecodeError as error:
        raise Refused(f"{path}: {error}") from None
    resolved = {}
    for key, value in stated.items():
        expected = SETTINGS.get(key)
        if expected is None:
            continue
        if type(value) is not expected:
            kind = "true or false" if expected is bool else "a string"
            raise Refused(f"{path}: {key} takes {kind}, not {value!r}")
        resolved[key] = value
    return resolved


def user_instructions() -> str | None:
    """Stripped `instructions` from `settings`, or None when unset or blank."""
    text = settings().get("instructions", "").strip()
    return text or None


def own_model_calls() -> bool:
    """Whether Leaf may make the model calls it starts by itself: a thread's title and
    the background forks (`agent-context.md`). It may unless the user set
    `own_model_calls = false`. Settings that can't be read may hold that, so Leaf makes
    none then."""
    try:
        return settings().get("own_model_calls", True)
    except (Refused, OSError, ValueError):
        return False


def pid_alive(pid: int) -> bool:
    """Whether `pid` is a running process of this user's, which every pid this
    module's records name is: servers and agent sessions.

    Signal 0 settles most pids, delivered or refused for want of a process. Its
    EPERM has two causes. Another user's process must read as gone: after a
    reboot the low pids are mostly root's, and counting them alive read a stale
    record as a live server for as long as the machine stayed up, which is why
    `psutil.pid_exists`, reading every EPERM as alive, does not own this. Or the
    process is this user's and a sandbox refuses to signal past itself, as
    Claude Code's and Codex's macOS sandboxes do for the session they run
    commands for. The owner tells the two apart, and those sandboxes let psutil
    read it."""
    try:
        os.kill(pid, 0)
    except ProcessLookupError:
        return False
    except PermissionError:
        import psutil

        try:
            return psutil.Process(pid).uids().real == os.getuid()
        except (psutil.NoSuchProcess, psutil.AccessDenied):
            return False
    return True


SANDBOX_DOCS = PLUGIN_ROOT / "skills/leaf/references/harnesses.md"

# What a harness's sandbox sets in each command it confines, and the way out of it:
# the sandbox runtime Claude Code runs its shell commands under
# (`SANDBOX_RUNTIME=1`), which the settings in `SANDBOX_DOCS` let reach Leaf's
# bridge, and Codex's, which Leaf's plugin leaves through the `run` tool of its MCP
# server (`mcp_tool.py`). Codex names its macOS sandbox (`CODEX_SANDBOX=seatbelt`)
# and, on every platform, a sandbox that denies the network
# (`CODEX_SANDBOX_NETWORK_DISABLED=1`). Each variable is the harness's own
# statement, as CLAUDE_PID is, rather than a guess from what a refusal looked like.
_CODEX_REMEDY = (
    "rerun it with the `run` tool of the `leaf` MCP server, which runs leaf outside "
    "the sandbox; if Codex refuses that call for want of approval, ask the user to "
    f'allow the tool ("Sandboxes" in {SANDBOX_DOCS})'
)
SANDBOX_REMEDIES = {
    "SANDBOX_RUNTIME": (
        'rerun it outside the sandbox; "Sandboxes" in '
        f"{SANDBOX_DOCS} says how leaf runs "
        "from that sandbox without asking"
    ),
    "CODEX_SANDBOX": _CODEX_REMEDY,
    "CODEX_SANDBOX_NETWORK_DISABLED": _CODEX_REMEDY,
}


def _antigravity_sandbox_remedy() -> str | None:
    """When `ANTIGRAVITY_AGENT` and `ANTIGRAVITY_LS_ADDRESS` are set and loopback
    TCP to the Language Server fails (as macOS Seatbelt EPERM does inside
    Antigravity's terminal sandbox), return the `BypassSandbox: true` remedy;
    None when unset or reachable.

    Antigravity sets `ANTIGRAVITY_AGENT=1` on both sandboxed and unsandboxed
    commands (`BypassSandbox: true`, Turbo mode), so probing the live Language
    Server avoids false positives outside the sandbox."""
    if not os.environ.get("ANTIGRAVITY_AGENT"):
        return None
    address = os.environ.get("ANTIGRAVITY_LS_ADDRESS")
    if not address:
        return None
    import socket
    from urllib.parse import urlsplit

    parsed = urlsplit(f"//{address}")
    if not parsed.hostname or parsed.port is None:
        return None
    try:
        with socket.create_connection((parsed.hostname, parsed.port), timeout=1.0):
            return None
    except OSError as error:
        return (
            f"cannot reach Antigravity at {address} ({error}) because this command "
            "runs in Antigravity's terminal sandbox, so rerun it with "
            "`BypassSandbox: true` on `run_command`, which runs leaf outside the "
            f'terminal sandbox ("Sandboxes" in {SANDBOX_DOCS} says how to allow '
            "`leaf` without asking)"
        )


def sandbox_remedy() -> str | None:
    """Where an agent harness's sandbox confines this command, the clause a refusal
    the sandbox explains ends with, or None where no harness says so: the variable
    that says it, so the agent does not read the refusal as the host's, and the
    harness's way to run the command outside the sandbox."""
    for name, remedy in SANDBOX_REMEDIES.items():
        if value := os.environ.get(name):
            return (
                f"this command runs in an agent's sandbox ({name}={value}), so {remedy}"
            )
    return _antigravity_sandbox_remedy()


def sandbox_refusal(error: BaseException) -> str | None:
    """`error` worded with `sandbox_remedy`, where the OS error it is, or the one
    a refusal was raised from, is how an agent's sandbox refuses: EPERM from
    macOS's sandboxes, and EROFS from the read-only mount Claude Code's Linux
    sandbox makes of what a command may not write. None otherwise."""
    cause = error if isinstance(error, OSError) else error.__cause__
    if not isinstance(cause, OSError) or cause.errno not in (errno.EPERM, errno.EROFS):
        return None
    remedy = sandbox_remedy()
    return f"{error}: {remedy}" if remedy else None


def process_info(pid: int) -> tuple[int, str] | None:
    """Two facts about a live process — the pid above it, and the name of the
    program it is itself running — or None once it is gone.

    The name is the executable's own, not the words the command was written
    with: a process launched through a symlink or a `#!` script reports what the
    kernel loaded. That is the point — it answers which program a process *is*,
    which is what `CodexHarness.owner` asks of an ancestor. The kernel truncates
    it to 15 or 16 characters; psutil restores a truncated name from the program
    path the command line starts with."""
    import psutil

    try:
        process = psutil.Process(pid)
        return process.ppid(), process.name()
    except (psutil.NoSuchProcess, psutil.AccessDenied):
        return None


def ancestry() -> list[tuple[int, str]]:
    """This process and every process above it, nearest first: (pid, program).

    The walk ends at init, or at whichever ancestor exited while it ran — a
    parent that goes takes the rest of the chain with it, since what is left
    above a reparented process is init's."""
    walked = []
    pid = os.getpid()
    while pid > 1:
        info = process_info(pid)
        if info is None:
            break
        parent, program = info
        walked.append((pid, program))
        pid = parent
    return walked


def caller_exited() -> Callable[[], bool]:
    """Whether the process that ran this one has exited: a reading taken now and
    repeated by calling the result.

    The caller is this process's parent, or, where Leaf runs under the `uv run`
    that `bin/leaf` execs, that uv's parent. uv waits on the command it runs, so
    it outlives a caller that dies, and this process's own parent never changes.

    The reading watches parent pids rather than the caller's pid. A process's
    parent pid changes only when its parent exits and the kernel hands it to init
    or a subreaper. That happens when the caller exits, even while the caller
    waits unreaped as a zombie, and no later reuse of the caller's pid undoes it.
    psutil refuses to read a uv whose pid was reused (`NoSuchProcess`), and that
    refusal reads as exited. A caller that exits before this first reading, which
    leaves its child already reparented, goes unnoticed: an init or subreaper
    parent is also what a container's init or a service manager starts a child
    under, so this process can't tell that it was orphaned."""
    import psutil

    linked = [psutil.Process()]
    # Not `Process.parent()`, which lists every process to find the lowest pid:
    # Codex's macOS sandbox refuses that listing. A parent pid of 0, as under
    # `docker exec`, names a parent outside this pid namespace.
    parent_pid = linked[0].ppid()
    if parent_pid and (parent := psutil.Process(parent_pid)).name() == "uv":
        linked.append(parent)
    links = [(process, process.ppid()) for process in linked]

    def exited() -> bool:
        try:
            return any(process.ppid() != ppid for process, ppid in links)
        except psutil.NoSuchProcess:
            return True

    return exited


def process_argv(pid: int) -> list[str] | None:
    """The words a live process was launched with, or None once it is gone or
    out of reach.

    `process_info` answers which program a process *is*; this answers what it
    was told to do, which is the only thing that separates a `codex` hosting one
    session from a `codex` hosting all of them (`CodexHarness.owner`)."""
    import psutil

    try:
        return psutil.Process(pid).cmdline()
    except (psutil.NoSuchProcess, psutil.AccessDenied):
        return None


def package_store() -> Path:
    """~/.local/state/leaf/packages/ — where `package install` puts a package so
    that `--package NAME` reaches it.

    This store survives plugin updates that replace the install tree."""
    return state_home() / "packages"
