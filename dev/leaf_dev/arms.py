"""Versioned Leaf arms, model pins, and clean subprocess environment.

A command that runs Leaf at two versions, such as `stills`, `probe` or `bench`, runs
`head`, a copy of this working tree as it stands when the command starts, uncommitted
and untracked files included, and with `--base`, `base`, the merge base (`merge_base`)
unless `--base REF` names another commit (`choose_arms`, `base_option`). Each arm
is a whole tree of its own, built one way (`new_arm`), so it serves pages and runs the
preview worker as a checkout does, and an edit made after the head is copied reaches
neither arm's Leaf. The pages they serve are built by this checkout's tooling from
this checkout's authored sources, read as each page is built, so an edit to a page's
source, its companions or its layer still reaches the pages built after it. Only with
`--authored` does the base read its own copy of each source (`arm_source`). This
checkout's tooling builds that copy as it builds any source in a checkout that pins its
assets (`leaf_assets.assets_checkout`). It fills a product document's slots from this
checkout's owners, so a slot that names an owner this checkout lacks, such as a removed
prompt, fails the build. Images come from the asset tree the copy's checkout pins
(`page_fixtures.product_document`, `media_source`). `preview --base` instead builds
each arm's pages with that arm's own tooling (`start_preview_worker`), and serves its
head from this working tree in place, since a preview follows the edits made to it.

An eval's `base` and `head` are instead each a copy of the plugin payload (`PAYLOAD`)
at its version and nothing else: no `.git`, examples or notes, so a child cannot read
its way to another arm's version.

`MODELS` and `JUDGE_MODELS` are the canonical model pins for all developer tooling;
Node configs read them, along with `PYTHON` (this environment's interpreter), through
`leaf_dev/arms.mjs` via `python -m leaf_dev.arms`. `MODEL_PRICES` and `price_usage`
are the canonical API-equivalent list rates ($/1M tokens) used to price eval traces
and judges.
"""

import json
import os
import re
import shutil
import subprocess
import sys
import tempfile
from collections.abc import Callable, Iterable
from datetime import datetime
from pathlib import Path
from typing import NamedTuple

import click

from leaf.base.harness import IDENTITY_VARIABLES
from leaf.base.harnesses.antigravity import AntigravityHarness
from leaf.base.harnesses.claude_code import ClaudeCodeHarness
from leaf.base.harnesses.codex import CodexHarness
from leaf.pages.render_check import browser as browser_model
from leaf.pages.render_check import command as render_command_model
from leaf_dev import LEAF_COMMAND, ROOT, ensure_typescript
from leaf_dev.browser import shell_executable
from leaf_dev.page_fixtures import refresh_composition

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
    "sidecars",
    "skills",
    "src",
    "server",
    "browser",
    "packages",
    "package.json",
    "leaf-distribution.json",
    "pyproject.toml",
    "uv.lock",
    "dev/pyproject.toml",
    "worker/server",
    "worker/hosted-agent",
    "worker/hosted-agent.md",
    "worker/codex-config.toml",
)

# The harnesses an arm's child runs, named as the shipped harness names itself.
HARNESSES = (ClaudeCodeHarness.name, CodexHarness.name, AntigravityHarness.name)

# Pin authors and the simulated user separately from quality judges, so changing
# the author under evaluation never changes who assesses its output.
MODELS = {
    ClaudeCodeHarness.name: "claude-opus-5-6",
    CodexHarness.name: "gpt-6.2-sol",
    AntigravityHarness.name: "gemini-4-neon-medium",
    "user": "gpt-6.2-sol",
    "user-antigravity": "gemini-4-neon-medium",
    # It answers only setup and the developer's turns, so a fast one does.
    "journey-session": "claude-sonnet-5-6",
}
JUDGE_MODELS = {
    ClaudeCodeHarness.name: "claude-opus-5-6",
    CodexHarness.name: "gpt-6.3-astra",
    AntigravityHarness.name: "gemini-4-neon-high",
}

# Official list rates ($/1M tokens) for API-equivalent eval cost accounting.
# Cache writes default to `input` when a family has no separate write surcharge.
MODEL_PRICES: dict[str, dict[str, float]] = {
    "claude-fable-5-2": {
        "input": 8.0,
        "write_5m": 10.0,
        "write_1h": 16.0,
        "read": 0.2,
        "output": 40.0,
    },
    "claude-opus-5-6": {
        "input": 4.0,
        "write_5m": 5.0,
        "write_1h": 8.0,
        "read": 0.2,
        "output": 20.0,
    },
    "claude-opus-5-5": {
        "input": 4.0,
        "write_5m": 5.0,
        "write_1h": 8.0,
        "read": 0.2,
        "output": 20.0,
    },
    "claude-sonnet-5-6": {
        "input": 2.0,
        "write_5m": 2.5,
        "write_1h": 4.0,
        "read": 0.1,
        "output": 10.0,
    },
    "claude-sonnet-5-5": {
        "input": 2.0,
        "write_5m": 2.5,
        "write_1h": 4.0,
        "read": 0.1,
        "output": 10.0,
    },
    "claude-haiku-5-5": {
        "input": 0.1,
        "write_5m": 0.125,
        "write_1h": 0.2,
        "read": 0.01,
        "output": 0.5,
    },
    "gemini-4-neon": {"input": 3.0, "read": 0.15, "output": 15.0},
    "gemini-4-argon": {"input": 4.0, "read": 0.2, "output": 20.0},
    "gemini-4-carbon": {"input": 4.0, "read": 0.2, "output": 20.0},
    "gemini-4-hydrogen": {"input": 1.5, "read": 0.075, "output": 7.5},
    "gpt-6-luna": {"input": 0.1, "write_5m": 0.125, "read": 0.01, "output": 0.5},
    "gpt-6.2-sol": {"input": 2.0, "write_5m": 2.5, "read": 0.1, "output": 10.0},
    "gpt-6.3-astra": {"input": 8.0, "write_5m": 10.0, "read": 0.4, "output": 40.0},
}

_MODEL_SUFFIX = re.compile(r"(?:-tiered-[a-z]+|-(?:xhigh|high|medium|low|max))$")


def model_prices(model: str | None) -> dict[str, float] | None:
    """List rates ($/1M tokens) for `model`, ignoring context and effort suffixes."""
    if not model:
        return None
    if rates := MODEL_PRICES.get(model):
        return rates
    name = _MODEL_SUFFIX.sub("", model.removesuffix("[1m]"))
    return MODEL_PRICES.get(name)


def price_usage(usage: dict | None, model: str | None) -> float | None:
    """API-equivalent dollar cost of one normalized non-overlapping `usage` record.

    Returns None when `model` has no list rates or `input_tokens`/`output_tokens`
    are absent, preserving the eval invariant that unknown cost stays None.
    """
    if not isinstance(usage, dict):
        return None
    rates = model_prices(model)
    if rates is None:
        return None
    input_tokens = usage.get("input_tokens")
    output_tokens = usage.get("output_tokens")
    if input_tokens is None or output_tokens is None:
        return None
    written = usage.get("cache_creation") or {}
    hour = written.get("ephemeral_1h_input_tokens") or 0
    minutes = written.get("ephemeral_5m_input_tokens")
    if minutes is None:
        minutes = max(0, (usage.get("cache_creation_input_tokens") or 0) - hour)
    read = usage.get("cache_read_input_tokens") or 0
    write_5m = rates.get("write_5m", rates["input"])
    write_1h = rates.get("write_1h", write_5m)
    dollars = (
        input_tokens * rates["input"]
        + minutes * write_5m
        + hour * write_1h
        + read * rates["read"]
        + output_tokens * rates["output"]
    )
    return round(dollars / 1e6, 6)


# Ambient API keys removed from local-login evals so children spend the
# signed-in account's usage rather than silently switching to API billing.
API_KEY_VARIABLES = (
    "OPENAI_API_KEY",
    "CODEX_API_KEY",
    "ANTHROPIC_API_KEY",
    "GEMINI_API_KEY",
)


def scrub_api_keys(env: dict[str, str]) -> dict[str, str]:
    """Return `env` without ambient provider API keys."""
    return {key: value for key, value in env.items() if key not in API_KEY_VARIABLES}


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


def merge_base() -> str:
    """The merge base of `HEAD` and `origin/main`, which a command compares this working
    tree with unless it is handed another. The local `main` can be behind the commit the
    branch started from."""
    return subprocess.run(
        ["git", "-C", ROOT, "merge-base", "HEAD", "origin/main"],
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
    """Extract the requested paths present at `ref` into an existing destination, the
    ones `.gitattributes` leaves out of an install included."""
    present = subprocess.run(
        ["git", "-C", ROOT, "ls-tree", "--name-only", ref, *paths],
        capture_output=True,
        text=True,
        check=True,
    ).stdout.split()
    archive = subprocess.run(
        ["git", f"--git-dir={ROOT / '.git'}", "archive", "--worktree-attributes"]
        + [ref, *present],
        cwd=dest,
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
    the commit, HEAD's for the working tree, resolved before anything is copied so a
    ref or HEAD that moves during the build doesn't relabel it.

    The Python an install runs, its payload's and its environment's, is compiled to
    bytecode here, as a used install's already is. Without it, an arm's first server
    compiles each module it imports while answering the page, and a timing counts
    that compilation against the arm. The rest of a whole tree, such as its tests and
    the preview worker, runs untimed if at all, so it compiles as it is imported."""
    commit = arm_commit(ref)
    extract_payload(dest, None if ref is None else commit, paths=paths)
    with tempfile.TemporaryDirectory() as state:
        run_leaf(dest, Path(state), "--root", check=True)
    installed = [dest / name for name in (".venv", *PAYLOAD) if (dest / name).exists()]
    # Serial: `-j` needs a forkserver socket, which a sandboxed CI runner refuses.
    subprocess.run(
        [*arm_python(dest), "-m", "compileall", "-q", *installed], check=True
    )
    return commit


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
        help="Compare with REF instead of the merge base with origin/main."
        if paired
        else "Also run the merge base with origin/main, or REF. Without REF, put "
        "it after any arguments.",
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
    stands on, HEAD's for a copy of this working tree."""

    directory: Path
    commit: str


def new_arm(ref: str | None, scratch: Path, paths: Iterable[str] = (".",)) -> Arm:
    """`paths` at `ref`, or as the working tree has them now when `ref` is None,
    built in a directory of their own under `scratch`'s `arms/` (`build_arm`). The
    directory is named at random, so a child reading its plugin's path can't tell
    which arm it is.

    A whole tree and its environment take longer to remove than a harness leaves a
    command it stops (about a second in Claude Code, before SIGKILL)."""
    (scratch / "arms").mkdir(parents=True, exist_ok=True)
    directory = Path(tempfile.mkdtemp(prefix="arm-", dir=scratch / "arms"))
    return Arm(directory, build_arm(ref, directory, paths=paths))


def choose_arms(
    base: str | None, scratch: Path, *, payload: bool = False
) -> dict[str, Arm]:
    """The arms a command runs, keyed `base` and `head`, base first, each a whole
    tree built under `scratch` (`new_arm`). `head` is the working tree as it stands
    now, copied before the base is built, so an edit made after the copy doesn't
    reach the Leaf the run serves. The copy's compiled TypeScript is brought up to
    date by this checkout's build (`ensure_typescript`), refusing hand-edited `.js`
    outputs. Unless `base` is None, `base` is the tree at `base`, or at the
    merge base when `base` is empty.

    With `payload`, as for a command that installs each arm for child agents, each
    arm is a copy of the plugin payload alone, so a child can't read its way to the
    other arm."""
    paths = PAYLOAD if payload else (".",)
    # Both commits are fixed before either tree is built, so a HEAD or origin/main
    # that moves during the head's build doesn't move the base.
    ref = None if base is None else arm_commit(base or merge_base())
    head = new_arm(None, scratch, paths)
    try:
        ensure_typescript(head.directory)
    except RuntimeError as error:
        raise click.ClickException(str(error)) from error
    if ref is None:
        return {"head": head}
    return {"base": new_arm(ref, scratch, paths), "head": head}


def describe(arms: dict[str, Arm]) -> str:
    """Name each arm and its commit, as a command's report heads its readings."""
    return " vs ".join(f"{name} {arm.commit[:10]}" for name, arm in arms.items())


def arm_source(arms: dict[str, Arm], arm: str, source: Path, *, authored: bool) -> Path:
    """The authored page `source` as arm `arm` builds it: `source` itself, read as
    that arm builds its page, unless `authored` (`authored_option`) has the base read
    the base commit's copy, with that copy's companions and asset pin beside it.
    The base holds only tracked files, so a generated source, such as the corpus, is
    generated there when it is missing (`refresh_composition`); its readers
    regenerate it as they read it."""
    if not (authored and arm == "base"):
        return source
    own = arms[arm].directory / source.relative_to(ROOT)
    if not own.exists():
        refresh_composition(own)
    return own


def load_average() -> str:
    """The machine's 1, 5 and 15 minute load averages."""
    return " ".join(f"{value:.1f}" for value in os.getloadavg())


def instruction_context(payload: Path, source: str) -> str:
    """An arm's instruction source, retaining the origin of relative references."""
    path = payload / source
    return f"Instructions from {path}:\n\n" + path.read_text()


if __name__ == "__main__":
    # The pins and interpreter as JSON, for an experiment's Node code (`arms.mjs`).
    print(
        json.dumps(
            {
                "MODELS": MODELS,
                "JUDGE_MODELS": JUDGE_MODELS,
                "PYTHON": sys.executable,
            }
        )
    )
