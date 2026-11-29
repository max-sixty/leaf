"""Arms, served pages, and isolated CC, Codex and Pi sessions for the commands and eval
harnesses that run a version of Leaf.

A command that runs Leaf at two versions, such as `stills`, `probe` or `preview --base`, runs
`head`, this working tree in place with its uncommitted edits, and `base`, the merge
base with the local `main` unless `--base REF` names another commit (`choose_arms`,
`base_option`). The base is the whole tree at its commit, so it serves pages, runs the
preview worker and reads its own authored sources (`own_source`) as this checkout does.
An eval's `base` and `head` are instead each a copy of the plugin payload (`PAYLOAD`)
at its version and nothing else: no `.git`, examples or notes, so a child cannot read
its way to another arm's version.

A child runs from a scratch cwd outside any repository, so no project instructions
load, under a home of its own beside that cwd, so its bypassed permissions write to
that home rather than the user's `~` (children given the user's home once appended to
the user's `~/.claude/CLAUDE.md`). The home carries the login; sandboxed children
receive instructions naming their scratch directory and restriction. A trace is
the child's normalized tool/turn evidence; it counts when
its harness turn completed (`completed`). CC raw stdout and Codex notifications
are retained too.
A `LiveChild` keeps its session open across turns, so a driver can post
user moves to a served page (`PageClient`) as a tab would; a `LiveSession` is how
every live driver holds one: it records the stream, sends chat messages, and tells
when the session has gone quiet. On macOS, native authoring sessions use
`authoring_sandbox` to isolate shared `/tmp`, host plugin payloads and other processes. Read-only probes use
their provider's restrictions; Codex's sandbox cannot nest inside a macOS sandbox.
"""

import base64
import filecmp
import http.cookiejar
import json
import os
import queue
import re
import shlex
import shutil
import signal
import subprocess
import sys
import tempfile
import threading
import time
import urllib.error
import urllib.parse
import urllib.request
from collections.abc import Callable, Iterable
from contextlib import ExitStack, contextmanager
from contextvars import ContextVar
from datetime import datetime
from functools import partial
from pathlib import Path
from typing import IO, NamedTuple, Self, overload

import click

from leaf.base.harness import (
    IDENTITY_VARIABLES,
    ClaudeCodeHarness,
    CodexHarness,
    claude_code_config,
)
from leaf.base.harness import codex_home as host_codex_home
from leaf.log.event_log import initialized
from leaf.pages.render_gate import browser as browser_model
from leaf.pages.render_gate import command as render_command_model
from leaf.source.registry.kernel import kernel_event_kinds
from leaf_dev import LEAF_COMMAND, ROOT, plain_html
from leaf_dev.browser import shell_executable
from leaf_dev.leaf_assets import pinned_copy
from leaf_dev.page_fixtures import (
    admit_events,
    prepare_page,
    read_event_lines,
    read_fixture,
    record_run_context,
    refresh_composition,
)

# The uv project names this package's `pyproject.toml` as a workspace member, so uv
# needs that file to read the lock. The package itself stays out: the launcher never
# installs the dev group. A ref from before the package has no such file. The root
# `package.json` makes the payload a Pi package.
PAYLOAD = (
    ".claude/skills/developing-leaf",
    ".claude/skills/ui-sweep",
    ".agents/plugins",
    ".antigravity-plugin",
    ".claude-plugin",
    ".codex-plugin",
    "LICENSE",
    "bin",
    "hooks",
    "hooks.json",
    "mcp_config.json",
    "sidecars",
    "skills",
    "src",
    "browser",
    "packages",
    "package.json",
    "leaf-distribution.json",
    "pyproject.toml",
    "uv.lock",
    "dev/pyproject.toml",
    "worker/pyproject.toml",
    "worker/leaf_website",
    "worker/codex-config.toml",
)

# The harnesses an arm's child runs, named as the shipped harness names itself.
HARNESSES = (ClaudeCodeHarness.name, CodexHarness.name)

# Pin authors and the simulated user separately from quality judges, so changing
# the author under evaluation never changes who assesses its output.
MODELS = {
    ClaudeCodeHarness.name: "claude-opus-5-5",
    CodexHarness.name: "gpt-6.2-sol",
    "user": "gpt-6.2-sol",
    # It answers only setup and the developer's turns, so a fast one does.
    "journey-session": "claude-sonnet-5-5",
}
JUDGE_MODELS = {
    ClaudeCodeHarness.name: "claude-opus-5-5",
    CodexHarness.name: "gpt-6.2-astra",
}
# Models an experiment compares beside the pinned authors and judges.
COMPARED_MODELS = ("claude-fable-5-2",)


def run_directory(parent: Path) -> Path:
    """Allocate one invocation's evidence without replacing another run's files,
    named `run-` and the time it started, so a listing sorts runs by age."""
    parent.mkdir(parents=True, exist_ok=True)
    started = datetime.now().astimezone()
    return Path(tempfile.mkdtemp(prefix=f"run-{started:%Y%m%d-%H%M%S}-", dir=parent))


def environment(*, payload: Path | str | None = None, **extra: str) -> dict[str, str]:
    """This process's environment without the agent session it may be running in.

    A harness run from a Claude Code or Codex session inherits that session's
    identity: its id, job directory, effort level and App Server endpoint. A `leaf`
    command would sign events as that session, and a child would use its transport
    and settings. An inherited LEAF would point at the parent's launcher instead of
    the arm's.
    `CLAUDE_CONFIG_DIR` and `CLAUDE_CODE_OAUTH_TOKEN` stay, since one names where
    the login lives and the other is a login, such as CI's. Nor does PATH
    keep `uv run`'s environment or the bin directory of a Leaf tree, such as the
    one the session's harness added for its own Leaf plugin: the `leaf` in either
    would shadow the launcher a child harness puts on PATH for the arm's plugin.
    When supplied, `payload` puts that arm's bin directory first on the clean PATH.
    Nor does a child inherit a variable or PATH entry naming this checkout, such as
    `uv run`'s VIRTUAL_ENV or the shell's PWD: its path names the branch, and an
    eval's agent reads its environment (`commands/eval/run.py`).
    An isolated HOME keeps agent settings and state private, while uv shares the
    host's dependency cache and the interpreter running this harness, by the path
    its environment's link resolves to. Otherwise hiding the host's managed Python
    can select a different system interpreter and compile dependencies again for
    every sample.

    A child names the pinned headless shell as its browser through
    LEAF_BROWSER_EXECUTABLE (`shell_executable`), unless that variable is already
    set. It outranks CHROME_PATH and CHROME_BIN, which hosts set for other tools
    (GitHub's runner image sets CHROME_BIN to its Chrome), so leaf-dev's children
    draw with the build `headless_shell` drives, as the suite's fixture arranges.
    It also pins `page check --render` to the fixed desktop window
    (LEAF_RENDER_VIEWPORT), unless that variable is set, so a judged page's verdict
    doesn't depend on the window of whichever browser last viewed it."""
    env = {
        key: value
        for key, value in os.environ.items()
        if key
        not in (
            *IDENTITY_VARIABLES,
            "LEAF",
            "CODEX_INTERNAL_ORIGINATOR_OVERRIDE",
        )
        # The session's own, its Codex companion plugin's, and Antigravity's.
        and not (
            key.startswith(("CLAUDE", "CODEX_COMPANION", "ANTIGRAVITY"))
            and key not in ("CLAUDE_CONFIG_DIR", "CLAUDE_CODE_OAUTH_TOKEN")
        )
        and (key == "PATH" or str(ROOT) not in value)
    }
    if browser_model.VARIABLE not in env:
        env[browser_model.VARIABLE] = shell_executable()
    env.setdefault(render_command_model.PIN_VARIABLE, "fixed")
    env.setdefault("UV_CACHE_DIR", str(Path.home() / ".cache/uv"))
    env.setdefault("UV_PYTHON", os.path.realpath(sys.executable))
    venv = os.environ.get("VIRTUAL_ENV")
    env["PATH"] = os.pathsep.join(
        entry
        for entry in env["PATH"].split(os.pathsep)
        if not (venv and entry == str(Path(venv) / "bin"))
        and not Path(entry).is_relative_to(ROOT)
        and not (Path(entry).parent / "skills" / "leaf").is_dir()
    )
    if payload is not None:
        env["PATH"] = os.pathsep.join((str(Path(payload) / "bin"), env["PATH"]))
    return {**env, **extra}


def run_leaf(
    arm: Path | None,
    state: Path | None,
    *args: str,
    env: dict[str, str] | None = None,
    check: bool = False,
    error: Callable[[str], BaseException] = click.ClickException,
    timeout: float | None = None,
    input_text: str | None = None,
) -> subprocess.CompletedProcess:
    """Run `arm`'s launcher, or where `arm` is None this environment's own Leaf
    (`LEAF_COMMAND`), and capture what it says. It runs in `env`, by default this
    process's environment less the agent session it may run in (`environment`),
    under the state home `state` where one is given. With `check`, a nonzero exit
    raises `error` with the command, its status and its output."""
    command = [*LEAF_COMMAND] if arm is None else [str(arm / "bin/leaf")]
    base = environment() if env is None else dict(env)
    if state is not None:
        base["XDG_STATE_HOME"] = str(state)
    # From the repository root, against which a page's layer resolves a relative
    # package path, as the site's `docs/layer.json` names `./docs/package`.
    proc = subprocess.run(
        [*command, *args],
        input=input_text,
        capture_output=True,
        text=True,
        check=False,
        timeout=timeout,
        env=base,
        cwd=ROOT,
    )
    if check and proc.returncode:
        raise error(
            f"leaf {' '.join(args)} exited {proc.returncode}:\n{proc.stdout}{proc.stderr}"
        )
    return proc


def arm_python(arm: Path, *, dev: Path | None = None) -> list[str]:
    """The command that runs Python in `arm`'s own environment, the one its `bin/leaf`
    syncs, so the arm's Leaf is what it imports: its interpreter, isolated from this
    process's paths, or with `dev`, that `leaf_dev` tree laid over the environment by
    `uv run`, for code that imports `leaf_dev` too, which a harness never installs."""
    if dev is None:
        return [str(arm / ".venv/bin/python"), "-I"]
    return [
        "uv", "run", "-q", "--no-dev", "--project", str(arm),
        "--with-editable", str(dev), "python",
    ]  # fmt: skip


def pages(*roots: Path) -> list[Path]:
    """Initialized page directories under the private workspace or state homes."""
    return sorted({p.parent for root in roots for p in root.rglob("events.jsonl")})


@contextmanager
def serving(arm: Path, state: Path, page: Path):
    """Serve `page` with the arm's `leaf server run --lifetime temporary` under the state home
    `state`, and yield the tokened URL it prints. Retirement joins the owned process
    through its active requests and sample cleanup before the caller reuses its page."""
    server = subprocess.Popen(
        [
            str(arm / "bin" / "leaf"),
            "server",
            "run",
            "--lifetime",
            "temporary",
            str(page),
        ],
        env=environment(XDG_STATE_HOME=str(state)),
        stdout=subprocess.PIPE,
        stderr=subprocess.DEVNULL,
        text=True,
        start_new_session=True,
    )
    assert server.stdout is not None
    try:
        yield json.loads(server.stdout.readline())["url"]
    finally:
        server.terminate()
        server.wait()


def build_source(arm: Path, state: Path, source: Path, page: Path) -> None:
    """Build the authored `source` into the page directory `page` with the arm's own
    launcher under the state home `state`, to serve or check from that arm. A
    generated source, such as the corpus, is generated first (`refresh_composition`).
    """
    refresh_composition(source)
    prepare_page(
        page,
        read_fixture(source, runtime=arm, env=environment(XDG_STATE_HOME=str(state))),
        partial(run_leaf, arm, state, check=True),
    )
    record_run_context(page, purpose="automated", run=state, authored_source=source)


class ServedPage(NamedTuple):
    """A page `serving_source` or `live_copies` serves: its directory, its address,
    and the arm that serves it under the state home `state`."""

    directory: Path
    address: str
    arm: Path
    state: Path

    def leaf(
        self, *args: str, timeout: float | None = None, session: str | None = None
    ) -> subprocess.CompletedProcess:
        """Run the arm's launcher under the state home, refusing a failed command.
        With `session`, the command runs as that agent session, for an event that
        must carry the agent's voice, as a summary or a thread's title does. The
        session's hooks run the arm, as its first hook would record
        (`leases.mark_root`), since a checkout's launcher acts for no other session
        (`state.runs_session`)."""
        voice = {}
        if session is not None:
            mark = (
                "import sys; from leaf.base.leases import mark_root;"
                " from leaf.base.state import PLUGIN_ROOT;"
                " mark_root(sys.argv[1], PLUGIN_ROOT)"
            )
            subprocess.run(
                [*arm_python(self.arm), "-c", mark, session],
                env=environment(XDG_STATE_HOME=str(self.state)),
                check=True,
            )
            voice["LEAF_SESSION_ID"] = session
        return run_leaf(
            self.arm,
            self.state,
            *args,
            env=environment(**voice),
            check=True,
            timeout=timeout,
        )


# The page `serving_source` serves while it does, for an input that writes to it from
# outside the tab, as the agent or another tab does (states.py, `held_news`).
served_page: ContextVar[ServedPage] = ContextVar("served_page")


@contextmanager
def serving_source(arm: Path, source: Path, scratch: Path, log: Path | None = None):
    """Build `source` into a page under `scratch` (`build_source`), admit `log`'s
    events after its own history, unacknowledged as a writer's would be
    (`admit_events`), serve it (`serving`), and yield the address, all from `arm`."""
    state, page = scratch / "state", scratch / "page"
    build_source(arm, state, source, page)
    if log is not None:
        admit_events(
            arm,
            page,
            read_event_lines(log),
            log=log,
            env=environment(XDG_STATE_HOME=str(state)),
        )
    with serving(arm, state, page) as address:
        bound = served_page.set(ServedPage(page, address, arm, state))
        try:
            yield address
        finally:
            served_page.reset(bound)


@contextmanager
def live_copies(pages: Iterable[Path], arm: Path, *, plain: bool):
    """Serve a disposable copy of each saved page directory in `pages`, under its own
    name, and yield their `ServedPage`s in order. What serving writes, and any edit a
    reader makes, lands in the copies, so the saved pages stay as their author left
    them. `plain` pages are ordinary HTML, served as written (`plain_html.serving`);
    any others are Leaf pages, which `arm` serves under one state home, as the pages
    they were saved from shared one (`serving`)."""
    with (
        tempfile.TemporaryDirectory(prefix="leaf-live-copies-") as scratch,
        ExitStack() as servers,
    ):
        state = Path(scratch) / "state"
        copies = []
        for page in pages:
            copy = shutil.copytree(page, Path(scratch) / "pages" / page.name)
            address = servers.enter_context(
                plain_html.serving(copy) if plain else serving(arm, state, copy)
            )
            copies.append(ServedPage(copy, address, arm, state))
        yield copies


def preview_lease(page: Path) -> Path:
    """The lock a running `leaf-dev preview` holds on its slot `page`: beside the
    page, not in it, since a discard removes the page and a lock on a removed inode
    excludes nobody."""
    page.parent.mkdir(parents=True, exist_ok=True)
    return page.with_name(f"{page.name}.lock")


# The signals that stop a process serving Leaf in the foreground, such as a preview.
STOP_SIGNALS = (signal.SIGINT, signal.SIGTERM)


def terminated(signum, _frame) -> None:
    """Begin shutdown once and let its cleanup finish despite later stop signals.

    Ignore both SIGINT and SIGTERM before unwinding so another stop cannot
    interrupt the watcher or service cleanup.
    """
    for stop_signal in STOP_SIGNALS:
        signal.signal(stop_signal, signal.SIG_IGN)
    raise SystemExit(128 + signum)


def merge_base() -> str:
    """The commit `HEAD` branched from the local `main`: the base a command compares
    this working tree with unless it is handed another."""
    return subprocess.run(
        ["git", "-C", ROOT, "merge-base", "HEAD", "main"],
        capture_output=True,
        text=True,
        check=True,
    ).stdout.strip()


def working_files(paths: Iterable[str]) -> list[str]:
    """The files under `paths` as the working tree has them: tracked and unignored
    untracked files, the ones an install copies, each once and links included."""
    listed = subprocess.run(
        ["git", "-C", ROOT, "ls-files", "-z", "--cached", "--others"]
        + ["--exclude-standard", "--", *paths],
        capture_output=True,
        text=True,
        check=True,
    ).stdout.split("\0")
    # A conflicted file is listed once per stage; a deleted one is still in the index.
    return [
        name
        for name in dict.fromkeys(filter(None, listed))
        if (ROOT / name).is_symlink() or (ROOT / name).is_file()
    ]


def copy_working(paths: Iterable[str], dest: Path) -> None:
    """Copy the files under `paths` into `dest` as the working tree has them, with
    edits included and links kept as links (`working_files`)."""
    for name in working_files(paths):
        target = dest / name
        target.parent.mkdir(parents=True, exist_ok=True)
        shutil.copy2(ROOT / name, target, follow_symlinks=False)


def copy_committed(paths: Iterable[str], dest: Path, ref: str) -> None:
    """Extract the requested paths present at `ref` into an existing destination."""
    present = subprocess.run(
        ["git", "-C", ROOT, "ls-tree", "--name-only", ref, *paths],
        capture_output=True,
        text=True,
        check=True,
    ).stdout.split()
    archive = subprocess.run(
        ["git", "-C", ROOT, "archive", ref, *present],
        capture_output=True,
        check=True,
    ).stdout
    subprocess.run(["tar", "-x", "-C", dest], input=archive, check=True)


def extract_payload(
    dest: Path, ref: str | None = None, *, paths: Iterable[str] = PAYLOAD
) -> None:
    """Write `paths` at git `ref`, or as the working tree has it when `ref` is None
    (`copy_working`), into `dest`, replacing whatever was there."""
    if dest.exists():
        # A caller may have made an arm read-only.
        subprocess.run(["chmod", "-R", "u+w", dest], check=True)
        shutil.rmtree(dest)
    dest.mkdir(parents=True)
    if ref is not None:
        copy_committed(paths, dest, ref)
    else:
        copy_working(paths, dest)


def arm_commit(ref: str | None) -> str:
    """The commit `ref` names, HEAD's for the working tree."""
    return subprocess.run(
        ["git", "-C", ROOT, "rev-parse", f"{ref or 'HEAD'}^{{commit}}"],
        capture_output=True,
        text=True,
        check=True,
    ).stdout.strip()


def build_arm(ref: str | None, dest: Path, *, paths: Iterable[str] = PAYLOAD) -> str:
    """Extract `paths` at `ref`, or as the working tree has it when `ref` is None,
    into `dest`, replacing any earlier arm there, and build its environment; return
    the commit, HEAD's for the working tree.

    The arm's Python is compiled to bytecode here, as a used install's and the
    working tree's already are. Without it, an arm's first server compiles each
    module it imports while answering the page, and a timing that compares the arm
    with the working tree counts that compilation against the arm."""
    extract_payload(dest, ref, paths=paths)
    with tempfile.TemporaryDirectory() as state:
        run_leaf(dest, Path(state), "--root", check=True)
    # Serial: `-j` needs a forkserver socket, which a sandboxed CI runner refuses.
    subprocess.run([*arm_python(dest), "-m", "compileall", "-q", dest], check=True)
    return arm_commit(ref)


def named_commit(_context, _parameter, ref: str | None) -> str | None:
    """Refuse a REF that names no commit while the command line is read, before any
    arm is built. An optional value takes the next word, so `--base` written before
    an argument reads that argument as its REF."""
    if (
        ref
        and subprocess.run(
            ["git", "-C", ROOT, "rev-parse", "--verify", "-q", f"{ref}^{{commit}}"],
            capture_output=True,
            check=False,
        ).returncode
    ):
        raise click.BadParameter(
            f"no commit {ref!r}; without REF, put --base after any arguments"
        )
    return ref


def base_option(*, paired: bool = False):
    """The `--base [REF]` option of every command that runs Leaf at two versions.

    A paired command, whose readings mean something only beside the base's, always
    runs the base; any other runs it only when given `--base`. The value is None for
    no base, and empty for the merge base (`choose_arms`)."""
    return click.option(
        "--base",
        is_flag=False,
        flag_value="",
        default="" if paired else None,
        metavar="[REF]",
        callback=named_commit,
        help="Compare with REF instead of the merge base with main."
        if paired
        else "Also run the merge base with main, or REF. Without REF, put it after "
        "any arguments.",
    )


def authored_option(command):
    """Let a comparison read each arm's own page and companions."""
    return click.option(
        "--authored",
        is_flag=True,
        help="Build the base's pages from its own authored sources.",
    )(command)


class Arm(NamedTuple):
    """A version of Leaf a command runs: its checkout, and the commit that checkout
    stands on, HEAD's for this working tree."""

    directory: Path
    commit: str


def choose_arms(
    base: str | None, scratch: Path, *, payload: bool = False
) -> dict[str, Arm]:
    """The arms a command runs, keyed `base` and `head`, base first. `head` is this
    working tree in place, uncommitted edits included, so an edit made during a run
    reaches what the run reads after it. Unless `base` is None, `base` is the whole
    tree at `base`, or at the merge base when `base` is empty, built under `scratch`
    in `arms/` (`build_arm`).

    With `payload`, as for a command that installs each arm for child agents, both
    arms are copies of the plugin payload alone in `scratch`'s `arms/`, the head's
    taken from the working tree now: a child can't read its way to the other arm,
    and a later edit changes neither. A built arm's directory is named at random, so
    a child reading its plugin's path can't tell which arm it is."""

    def built(ref: str | None, paths: Iterable[str]) -> Arm:
        (scratch / "arms").mkdir(parents=True, exist_ok=True)
        directory = Path(tempfile.mkdtemp(prefix="arm-", dir=scratch / "arms"))
        return Arm(directory, build_arm(ref, directory, paths=paths))

    arms = {}
    if base is not None:
        arms["base"] = built(base or merge_base(), PAYLOAD if payload else (".",))
    if not payload:
        return {**arms, "head": Arm(ROOT, arm_commit(None))}
    return {**arms, "head": built(None, PAYLOAD)}


def describe(arms: dict[str, Arm]) -> str:
    """Name each arm and its commit, as a command's report heads its readings."""
    return " vs ".join(f"{name} {arm.commit[:10]}" for name, arm in arms.items())


def own_source(arm: Arm, source: Path) -> Path:
    """`source`, an authored page in this checkout, as `arm`'s checkout has it, with
    that checkout's companions and asset pin beside it: `source` itself on the head,
    the base commit's copy on the base. The base holds only tracked files, so a
    generated source, such as the corpus, is generated there when it is missing
    (`refresh_composition`); its readers regenerate it as they read it."""
    own = arm.directory / source.relative_to(ROOT)
    if not own.exists():
        refresh_composition(own)
    return own


def load_average() -> str:
    """The machine's 1, 5 and 15 minute load averages."""
    return " ".join(f"{value:.1f}" for value in os.getloadavg())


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
    path.mkdir(mode=0o700)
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


def instruction_context(payload: Path, source: str) -> str:
    """An arm's instruction source, retaining the origin of relative references."""
    path = payload / source
    return f"Instructions from {path}:\n\n" + path.read_text()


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
from leaf.base.state import SESSION_SUFFIX, end_session, flocked, state_home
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


@contextmanager
def scratch(payload: Path | None = None, *, state: Path | None = None):
    """Own a scenario's cwd and sibling credential home until scoring ends.

    A Leaf-owning sample supplies its arm and, when outside the cwd, its state
    home. It retires native session resources before removing their files. HTML
    samples and nested readers sharing a parent's state omit the arm and own only
    their workspace.
    """
    with tempfile.TemporaryDirectory(prefix="leaf-eval-") as directory:
        work = Path(directory) / "cwd"
        work.mkdir()
        try:
            yield work
        finally:
            if payload is not None:
                retire_sessions(payload, state if state is not None else work / "state")


def stage_task_files(task: str, cwd: Path) -> Path | None:
    """Copy an eval task's pinned files, where it has any, into an agent's `cwd`,
    each at its path in the task's asset directory, and return that directory. A
    task's prompt names them by those paths, which leave out `evals/<task>/`, since a
    task's name describes the behavior it measures. Probes sharing a working
    directory take several tasks' files there, so a path two tasks fill with
    different bytes is refused."""
    files = pinned_copy(ROOT / "evals" / task)
    if files is None or not files.is_dir():
        return None

    def copy(source: str, target: str) -> None:
        if Path(target).exists() and not filecmp.cmp(source, target, shallow=False):
            raise click.ClickException(
                f"two eval tasks have different files at {target}"
            )
        shutil.copy2(source, target)

    shutil.copytree(files, cwd, dirs_exist_ok=True, copy_function=copy)
    return files


def authoring_sandbox(*owned: Path) -> str:
    """Isolate shared scratch files, installed instructions and processes on macOS.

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


def claude_child(
    cwd: Path,
    *args: str,
    dirs: Iterable[Path] = (),
    env: dict | None = None,
    model: str | None = None,
    sandbox: bool = True,
) -> dict:
    """The `subprocess` arguments for one isolated `claude -p` child in `cwd`.

    `args` follow `-p`, so a prompt goes first. `dirs` are what the child may read
    beyond `cwd`, and `env` adds to `environment()`. Output is verbose stream-json.
    `model` defaults to the Claude Code pin as `MODELS` holds it when called, which
    a run's `--model` sets. On macOS the child runs under `authoring_sandbox`,
    owning `cwd`, its home and `dirs`, unless `sandbox` is False, as a child that
    drives the harness's own browser is. Its private-home CLAUDE.md names the
    sandbox's scratch directory and restriction; an unsandboxed launch retires that
    generated file."""
    dirs = list(dirs)
    (cwd / "tmp").mkdir(exist_ok=True)
    home = claude_home(cwd.with_name(f"{cwd.name}-home"))
    command = [
        "claude", "-p", *args, "--model", model or MODELS[ClaudeCodeHarness.name],
        "--strict-mcp-config", "--permission-mode", "bypassPermissions",
        "--output-format", "stream-json",
        "--verbose", *(arg for d in dirs for arg in ("--add-dir", str(d))),
    ]  # fmt: skip
    instructions = home / ".claude" / "CLAUDE.md"
    if sandbox and shutil.which("sandbox-exec"):
        instructions.parent.mkdir(exist_ok=True)
        instructions.write_text(authoring_sandbox_instructions(cwd))
        profile = authoring_sandbox(cwd, home, *dirs)
        command = ["sandbox-exec", "-p", profile, *command]
    else:
        instructions.unlink(missing_ok=True)
    child_env = claude_environment(
        home,
        TMPDIR=str(cwd / "tmp"),
        TMPPREFIX=str(cwd / "tmp/zsh"),
        **(env or {}),
    )
    return {"args": command, "cwd": cwd, "env": child_env}


# Duration is evidence to diagnose, not a task's correctness criterion. Allow
# hours for a native turn and a day for workflows that contain several turns.
TURN_LIMIT = 6 * 60 * 60
WORKFLOW_LIMIT = 24 * 60 * 60


def run_agent(
    cwd: Path,
    *args: str,
    out: Path,
    err: Path,
    dirs: Iterable[Path] = (),
    env: dict | None = None,
    harness: str = ClaudeCodeHarness.name,
    model: str | None = None,
    limit: float = TURN_LIMIT,
    sandbox: bool = True,
) -> list[dict]:
    """Run an isolated harness turn, optionally resuming its preceding session.

    `out` is normalized evidence; `err` is stderr. Codex's complete App Server
    notifications live beside `err` with a `.codex.jsonl` suffix. Both harnesses
    have the same `limit`, TURN_LIMIT unless the caller bounds its turn more
    tightly; a timeout retains their partial native evidence and
    marks `out.with_suffix(".timed-out")` without fabricating completion. `model`
    overrides either harness's author default; `sandbox` controls Claude Code's
    child isolation (`claude_child`).
    """
    if harness == CodexHarness.name:
        with (
            LiveChild(
                cwd,
                args[0],
                *args[1:],
                harness=harness,
                stderr=err,
                limit=limit,
                timed_out=out.with_suffix(".timed-out"),
                dirs=dirs,
                env=env,
                model=model,
            ) as child,
            out.open("w") as stream,
        ):
            for record in child.records():
                stream.write(json.dumps(record) + "\n")
                if record.get("type") == "result":
                    break
        return read_trace(out)
    if harness != ClaudeCodeHarness.name:
        raise ValueError(f"unknown eval harness: {harness}")
    with out.open("w") as stdout, err.open("w") as stderr:
        try:
            subprocess.run(
                **claude_child(
                    cwd,
                    *args,
                    dirs=dirs,
                    env=env,
                    model=model or MODELS[harness],
                    sandbox=sandbox,
                ),
                stdin=subprocess.DEVNULL,
                stdout=stdout,
                stderr=stderr,
                check=True,
                timeout=limit,
            )
        except subprocess.TimeoutExpired:
            out.with_suffix(".timed-out").touch()
    return read_trace(out)


def LiveChild(*args, harness=ClaudeCodeHarness.name, **kwargs):
    """Open the harness's native live session for automatic Leaf delivery."""
    return child_class(harness)(*args, **kwargs)


class ClaudeSession:
    """Keep a native session open while the driver exercises Leaf feedback.

    The driver closes the session after observing the required page outcome.
    Close sends SIGTERM so Claude retires its watcher and runs SessionEnd; neither
    a final model reply nor a zero exit status is required after intentional close.
    One timer bounds the whole session. Native output is retained beside stderr.
    """

    def __init__(
        self,
        cwd: Path,
        prompt: str,
        *args: str,
        stderr: Path,
        limit: float,
        timed_out: Path,
        dirs: Iterable[Path] = (),
        env: dict | None = None,
    ) -> None:
        self.prompt, self.stderr, self.timed_out = prompt, stderr, timed_out
        self.native_sessions = cwd.with_name(f"{cwd.name}-home") / ".claude/projects"
        self.popen = claude_child(
            cwd,
            "--input-format",
            "stream-json",
            "--include-hook-events",
            *args,
            dirs=dirs,
            env=env,
        )
        self.deadline = threading.Timer(limit, self._give_up)
        self.closing = False

    def __enter__(self) -> Self:
        self.raw = self.stderr.with_suffix(".cc.jsonl").open("w")
        self.stderr_stream = self.stderr.open("w")
        try:
            self.proc = subprocess.Popen(
                **self.popen,
                stdin=subprocess.PIPE,
                stdout=subprocess.PIPE,
                stderr=self.stderr_stream,
                start_new_session=True,
                text=True,
            )
        except BaseException:
            self.raw.close()
            self.stderr_stream.close()
            raise
        assert self.proc.stdin is not None and self.proc.stdout is not None
        self.stdin, self.stdout = self.proc.stdin, self.proc.stdout
        self.deadline.start()
        try:
            self.send(self.prompt)
        except BaseException:
            self.__exit__()
            raise
        return self

    def send(self, text: str) -> None:
        """Send the user's next chat message; a turn still running takes it next."""
        message = {"type": "user", "message": {"role": "user", "content": text}}
        self.stdin.write(json.dumps(message) + "\n")
        self.stdin.flush()

    def records(self):
        """The native stream; malformed output and unexpected exits raise."""
        for line in self.stdout:
            self.raw.write(line)
            self.raw.flush()
            yield {**json.loads(line), "received_at": now()}
        code = self.proc.wait()
        if code and not self.closing:
            raise subprocess.CalledProcessError(code, self.popen["args"])

    def close(self) -> None:
        """Stop the native session once the driver has its required outcome."""
        if self.closing:
            return
        self.closing = True
        if self.proc.poll() is None:
            self.proc.terminate()
            try:
                self.proc.wait(timeout=5)
            except subprocess.TimeoutExpired:
                self._kill_group()
                self.proc.wait()
        self._kill_group()

    abort = close

    def _kill_group(self) -> None:
        self.proc.poll()
        try:
            os.killpg(self.proc.pid, signal.SIGKILL)
        except ProcessLookupError:
            pass

    def _give_up(self) -> None:
        self.timed_out.touch()
        self._kill_group()

    def __exit__(self, *exc) -> None:
        self.deadline.cancel()
        self.deadline.join()
        try:
            self.close()
            # The caller joins its sole observer before leaving this context.
            shutil.copyfileobj(self.stdout, self.raw)
        finally:
            try:
                self.stdin.close()
            except BrokenPipeError:
                pass
            self.stdout.close()
            self.stderr_stream.close()
            self.raw.close()


def child_class(harness: str):
    """The live session class that runs `harness`."""
    if harness == CodexHarness.name:
        from leaf_dev.eval_codex import CodexChild

        return CodexChild
    if harness != ClaudeCodeHarness.name:
        raise ValueError(f"unknown eval harness: {harness}")
    return ClaudeSession


def now() -> str:
    """The time a live driver stamps on each record as `received_at`."""
    return datetime.now().astimezone().isoformat()


# What a `LiveSession`'s reader hands over once its child's records end.
_ENDED = object()
# How long a `LiveSession` leaving its context lets a closed child's records end.
CLOSING = 30


class LiveSession:
    """A `LiveChild` as a driver plays its user, the one mechanism every live eval
    driver shares.

    The child's native records go to the file `stream`, each written before the
    driver sees it, with the driver's own records (`note`) between them where it
    makes them. A thread drains the child's records into a queue while the driver
    acts or observes the page. The child continues working independently; pausing
    its reader can fill the transport buffer and prevent heartbeat replies from
    being read. The driver consumes queued records in order. Reading with `idle`
    yields None each time that long passes without a record, so a driver can tell
    a quiet session from one still working (`settle`).

    `watch` names the arm, its state home and the page the session serves. Once
    the page is served the session records `eval_served` with its keyed URL, active
    revision descriptor and event boundary from that same observation. This is
    first-observed availability, not proof of a usable page or its first HTTP response.
    `url` holds the address; at each turn's end `eval_status` records the page's
    status, from the time the page exists. Teardown retains native parent and worker
    session records beside the stream, before the isolated home is removed."""

    def __init__(
        self, child, stream: Path, watch: tuple[Path, Path, Path] | None = None
    ) -> None:
        self.child, self.path, self.watch = child, stream, watch
        self.url: str | None = None
        self.handed = queue.Queue()
        self.stopping = False
        # The turns ended so far, whether one is running, and when the last record
        # arrived.
        self.answered, self.running, self.heard = 0, False, time.monotonic()

    def __enter__(self) -> Self:
        self.stream = self.path.open("w")
        try:
            self.child = self.child.__enter__()
        except BaseException:
            self.stream.close()
            raise
        self.reader = threading.Thread(target=self._read, daemon=True)
        self.reader.start()
        return self

    def _read(self) -> None:
        try:
            for record in self.child.records():
                self.handed.put(record)
                if self.stopping:
                    return
        # The driver's thread raises what the child's records raised.
        except BaseException as error:
            self.handed.put(error)
            return
        self.handed.put(_ENDED)

    def note(self, record: dict) -> None:
        """Write one of the driver's own records into the stream."""
        self.stream.write(json.dumps(record) + "\n")
        self.stream.flush()

    def records(self, idle: float | None = None, before=None):
        """The child's native records, each written to the stream first, until it
        ends. `before`, given each record, runs before it is written, so what it
        notes precedes the record. With `idle`, None stands for each `idle`
        seconds without a record."""
        while True:
            try:
                item = self.handed.get(timeout=idle)
            except queue.Empty:
                yield None
                continue
            if item is _ENDED:
                return
            if isinstance(item, BaseException):
                raise item
            if before is not None:
                before(item)
            self.note(item)
            self._observe(item)
            self.heard = time.monotonic()
            if item.get("type") == "result":
                self.answered, self.running = self.answered + 1, False
            elif item.get("type") == "turn_started" or (
                item.get("harness") != CodexHarness.name
                and item.get("type") in ("assistant", "user")
            ):
                self.running = True
            yield item

    def _observe(self, record: dict) -> None:
        # An agent authoring the page has not made it yet.
        if self.watch is None or not initialized(self.watch[2]):
            return
        if not self.url and record.get("type") in ("user", "result"):
            state = read_page_state(*self.watch)
            server = state["server"]
            if server:
                self.url = server["url"]
                self.note(
                    {
                        "type": "eval_served",
                        "url": self.url,
                        "active": state["active"],
                        "event_seq": state["event_seq"],
                        "received_at": now(),
                    }
                )
        if record.get("type") == "result":
            state = read_page_state(*self.watch)
            self.note(
                {
                    "type": "eval_status",
                    "status": state.get("status"),
                    "listening": state["listening"],
                    "received_at": now(),
                }
            )

    def send(self, text: str) -> None:
        """Send the user's next chat message, recording it as `eval_send`."""
        self.note({"type": "eval_send", "text": text, "received_at": now()})
        self.child.send(text)

    def settle(self, since: int, *, grace: float, wake: float, before=None) -> bool:
        """Read until the session has answered and gone quiet: more than `since`
        turns have ended (`answered`), none is running, and `grace` seconds have
        passed without a record. Codex supplies native turn starts; Claude Code
        starts at its first message. Both end at their result, however long a
        tool call inside takes; late Codex content cannot start another turn.
        Return False when no answer arrives and `wake` seconds pass with no turn
        running and no record, as when nothing reached the session."""
        self.heard = time.monotonic()
        for record in self.records(idle=1, before=before):
            if record is not None:
                continue
            quiet = time.monotonic() - self.heard
            if self.answered <= since and not self.running and quiet >= wake:
                return False
            if self.answered > since and not self.running and quiet >= grace:
                return True
        return self.answered > since

    def during(self, action):
        """Run `action` while the driver records and observes the child's output,
        and return what it returns."""
        done: queue.Queue = queue.Queue()

        def run():
            try:
                done.put((True, action()))
            # Raised again in the driver's thread.
            except BaseException as error:
                done.put((False, error))

        worker = threading.Thread(target=run, daemon=True)
        worker.start()
        try:
            for _ in self.records(idle=0.5):
                if not worker.is_alive():
                    break
        finally:
            # The action owns a browser and children of its own, which end with it
            # even when the session's records fail first.
            worker.join()
        succeeded, value = done.get()
        if not succeeded:
            raise value
        return value

    def close(self) -> None:
        """End the session; its remaining records still reach `records`."""
        self.child.close()

    def __exit__(self, *exc) -> None:
        self.stopping = True
        try:
            self.child.close()
            # A closed Claude Code child's output ends at once. A Codex child's
            # records wait out a running turn, which only leaving its context, and
            # so its socket, interrupts.
            self.reader.join(timeout=CLOSING)
            self.child.__exit__(*exc)
            self.reader.join()
        finally:
            self.stream.close()
            if self.child.native_sessions.exists():
                shutil.copytree(
                    self.child.native_sessions, self.path.with_suffix(".sessions")
                )


# A served page's keyed URL, as `leaf server start` prints it.
URL = re.compile(r"https?://[^\s\"\\]+\?t=[A-Za-z0-9_-]+")


class PageClient:
    """A served page's API, reached the way a tab reaches it: token and cookies."""

    def __init__(self, url: str) -> None:
        parts = urllib.parse.urlsplit(url)
        self.origin = f"{parts.scheme}://{parts.netloc}"
        self.token = urllib.parse.parse_qs(parts.query)["t"][0]
        self.opener = urllib.request.build_opener(
            urllib.request.HTTPCookieProcessor(http.cookiejar.CookieJar())
        )

    @property
    def state_url(self) -> str:
        return f"{self.origin}/api/state?t={self.token}"

    def state(self) -> dict:
        with self.opener.open(self.state_url, timeout=20) as response:
            return json.loads(response.read())

    def post(self, event: dict) -> dict:
        """Post one move as the page's tab does, and return the event the log holds
        for it, as the server's answer names it. The caller names the retry key.

        The move is posted keyed and on the served layer. Any move may name the
        revision it was made on, as a tab's is made on the revision it shows, and is
        otherwise made on the active one. The revision goes with the move only where
        its kind's record has one (`$events.kinds` in the kernel registry). One state
        read gives the layer and the active revision. A kind the kernel doesn't
        declare goes as it is, for the server to refuse.

        An answer naming another layer than the one posted on admitted nothing: the
        page was re-initialized between the state read and the post. A tab reloads onto
        that layer and the user moves again, so the move is posted again under it.
        """
        read = self.state()
        layer = read["layer"]["generation"]
        event = dict(event)
        if contract := kernel_event_kinds().get(event.get("kind")):
            made_on = event.pop("revision", None)
            if "revision" in contract["record"]["properties"]:
                event["revision"] = made_on or read["active"]["revision"]
        while True:
            request = urllib.request.Request(
                f"{self.origin}/api/event?t={self.token}",
                data=json.dumps(event).encode(),
                headers={"Leaf-Layer": layer},
            )
            try:
                with self.opener.open(request, timeout=20) as response:
                    answered = response.headers["Leaf-Layer"]
                    answer = json.loads(response.read())
            except urllib.error.HTTPError as error:
                raise click.ClickException(
                    f"posting {event}: HTTP {error.code} {error.read().decode()}"
                ) from error
            if answered == layer:
                return answer["event"]
            layer = answered


def read_page_state(arm: Path, state: Path, page: Path) -> dict:
    """Read this arm's canonical page, including its keyed server address.

    Live drivers choose their write destination here. Agent text and tool output
    can name other pages and remain only evidence of what the agent handed over.
    """
    return json.loads(
        run_leaf(arm, state, "page", "state", str(page), check=True).stdout
    )


def commands(record: dict) -> list[str]:
    """What each tool call in one stream record runs, or the tool and its file."""
    content = (record.get("message") or {}).get("content")
    return [
        block["input"].get("command")
        or " ".join(filter(None, [block["name"], block["input"].get("file_path")]))
        for block in (content if isinstance(content, list) else ())
        if block.get("type") == "tool_use"
    ]


def read_trace(stream: Path) -> list[dict]:
    """An unrun phase has no trace; malformed retained evidence still raises."""
    return (
        [json.loads(line) for line in stream.read_text().splitlines()]
        if stream.exists()
        else []
    )


def phase_traces(trace: list[dict]) -> list[list[dict]]:
    """A session's records split at the `eval_phase` marks its driver noted, each
    phase opening with its mark, and any records before the first mark a phase of
    their own."""
    phases: list[list[dict]] = []
    for record in trace:
        if record.get("type") == "eval_phase" or not phases:
            phases.append([])
        phases[-1].append(record)
    return phases


def trace_result(trace: list[dict]) -> dict:
    """The trace's closing `result` event, or {} when the child never finished."""
    return next((d for d in reversed(trace) if d.get("type") == "result"), {})


def blocks(trace: list[dict]):
    """Every content block of every message: tool calls, tool results, text."""
    for d in trace:
        message = d.get("message")
        content = message.get("content") if isinstance(message, dict) else None
        yield from (b for b in content or [] if isinstance(b, dict))


def completed(trace: list[dict]) -> bool:
    """Whether a trace counts: its model call reached a result that is not an
    error."""
    return trace_result(trace).get("is_error") is False


def author_failure(trace: list[dict]) -> str | None:
    """A failed native author is a provider error, not a page-quality judgment."""
    if completed(trace):
        return None
    result = trace_result(trace)
    error = result.get("error") or result.get("errors")
    return (
        f"Author did not complete: {json.dumps(error)}"
        if error
        else "Author did not complete; no successful closing result in the native trace"
    )


@overload
def observed_sum(values: Iterable[int | None]) -> int | None: ...


@overload
def observed_sum(values: Iterable[float | None]) -> float | None: ...


def observed_sum(values: Iterable[int | float | None]) -> int | float | None:
    """Sum complete measurements; absent or incomplete evidence stays unknown."""
    observed = list(values)
    if not observed or any(v is None for v in observed):
        return None
    return sum(v for v in observed if v is not None)


def token_counts(trace: list[dict]) -> dict[str, int | None]:
    """Count observed completed turns, preserving unknown counters independently.

    CC reports cache input separately; Codex includes it in input_tokens. Optional
    cache subdivisions add to a reported input counter, never stand in for one.
    A missing result or missing usage cannot establish zero consumption.
    """
    usage = [
        record.get("usage") or {} for record in trace if record.get("type") == "result"
    ]
    return {
        "input_tokens": observed_sum(
            observed_sum(
                [
                    counts.get("input_tokens"),
                    counts.get("cache_creation_input_tokens", 0),
                    counts.get("cache_read_input_tokens", 0),
                ]
            )
            for counts in usage
        ),
        "output_tokens": observed_sum(counts.get("output_tokens") for counts in usage),
    }


def trace_summary(trace: list[dict]) -> dict:
    """Native completion and observed accounting, with unknown values left unknown."""
    done = trace_result(trace)
    ended = [r for r in trace if r.get("type") == "result"]
    cost = done.get("total_cost_usd")
    return {
        "completed": completed(trace),
        "turns": sum(r.get("num_turns", 0) for r in ended),
        "cost_usd": round(cost, 3) if cost is not None else None,
        "minutes": round(sum(r["duration_ms"] for r in ended) / 60000, 1)
        if ended and all("duration_ms" in r for r in ended)
        else None,
        **token_counts(trace),
        "reply": done.get("result") or "",
    }


def resumed(summaries: list[dict]) -> list[dict]:
    """The summaries of one session's successive phases, each costing only its own work.

    Claude Code's `total_cost_usd` covers the whole session, so a phase resumed with
    `--resume` reports its predecessors' cost too; its own is the difference. A Codex
    turn reports no cost, which stays unknown."""
    before = 0
    phases = []
    for summary in summaries:
        cost = summary["cost_usd"]
        phases.append(
            {**summary, "cost_usd": None if cost is None else round(cost - before, 3)}
        )
        before = cost if cost is not None else before
    return phases


if __name__ == "__main__":
    # The pins as JSON, for an experiment's Node code (`arms.mjs`).
    print(
        json.dumps(
            {
                "MODELS": MODELS,
                "JUDGE_MODELS": JUDGE_MODELS,
                "COMPARED_MODELS": COMPARED_MODELS,
            }
        )
    )
