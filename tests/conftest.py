"""Shared fixtures, and the address the suite starts a leaf process at."""

import ast
import contextlib
import gc
import inspect
import itertools
import json
import os
import re
import reprlib
import shutil
import signal
import subprocess
import sys
import tempfile
import threading
import traceback
from functools import cache
from pathlib import Path

import greenlet
import psutil
import pytest
from click.testing import CliRunner
from playwright.sync_api import Error as PlaywrightError
from playwright.sync_api import Frame, Page, sync_playwright

from leaf.base import harness as harness_model
from leaf.base import loaded_copy as loaded_copy_model
from leaf.base import machine as machine_model
from leaf.base import sessions as sessions_model
from leaf.base import state as cleanup_model
from leaf.base.harnesses import claude_code as claude_code_model
from leaf.pages.render_check import browser as browser_model
from leaf.pages.render_check import command as render_command_model
from leaf.serving import handover_pass as handover_pass_model
from leaf.source import layer as layer_model
from leaf.source.registry.schema import schema_error, with_leaf_resources
from leaf_dev import LEAF_COMMAND as SOURCE_LEAF_COMMAND
from leaf_dev import ensure_typescript
from leaf_dev.browser import (
    FIREFOX_PREFS,
    linux_font_environment,
    playwright_disabled_features,
    shell_executable,
)
from leaf_dev.page_fixtures import leaf_in_process, package_selection_args

__all__ = ["LEAF_COMMAND"]

# This checkout's Bun launcher (`bin/leaf`), shared by subprocess tests and
# `leaf_dev` tooling; installed-harness tests invoke their target payload's own
# `bin/leaf`.
LEAF_COMMAND = list(SOURCE_LEAF_COMMAND)

# A `claude`, a `codex`, a `pi` and an `agy` that fail at once. Page servers ask the claimant's
# harness to name user threads (`thread_titles`), so the run puts these ahead of the
# developer's own on PATH; a test about titling puts its own program first.
FAILING_HARNESS_PROGRAMS = Path(__file__).parent / "fixtures" / "programs" / "failing"


# The run's own stderr, which a test's output capture leaves in place.
_STDERR = pytest.StashKey[object]()


def pytest_configure(config):
    """Set the conditions every test in this process runs under, before any of them.

    The run's entry point sets its environment and signal handlers here, through a
    `MonkeyPatch` the run undoes when it ends. A test changes them only through its own
    `monkeypatch`, and leaves them as it found them (`pytest_runtest_teardown`).

    - The failing harness programs go first on PATH.
    - The run is a host, and names its browser the way one does, through
      LEAF_BROWSER_EXECUTABLE, so every leaf it runs draws with the pinned headless
      shell the `_chromium` fixture drives. Only a test that opens it needs it
      installed. A test whose subject is how a host that named no browser gets one
      clears every variable (`test_render_commands`, `unnamed_browser`).
    - On Linux, text is laid out in the fixed fontconfig's faces
      (`leaf_dev.browser.linux_font_environment`).
    - A test that outlives most of `faulthandler_timeout` has its stacks printed to
      the run's own stderr (`pytest_runtest_protocol`).
    - Every child starts the way a terminal starts one. A run launched as a shell's
      background job is handed SIGINT set to SIG_IGN, and an inherited SIG_IGN survives
      both Python startup and `exec`, so everything the run spawns would ignore the
      signal too: a test that interrupts its own child would pass or fail on how the run
      was launched, and the child would outlive it still serving its page. A caught
      signal is what `exec` resets to the default in each child.
    """
    run = pytest.MonkeyPatch()
    config.add_cleanup(run.undo)
    path_entries = [str(FAILING_HARNESS_PROGRAMS), os.environ["PATH"]]
    # Preserve the host's bun install directory across tests that monkeypatch HOME.
    bun_bin = Path.home() / ".bun" / "bin"
    if bun_bin.is_dir() and str(bun_bin) not in os.environ["PATH"].split(os.pathsep):
        path_entries.append(str(bun_bin))
    run.setenv("PATH", os.pathsep.join(path_entries))
    run.setenv(browser_model.VARIABLE, shell_executable(installed=False))
    for name, value in linux_font_environment().items():
        run.setenv(name, value)
    signal.signal(signal.SIGINT, signal.default_int_handler)
    config.stash[_STDERR] = os.fdopen(os.dup(2), "w")
    config.add_cleanup(config.stash[_STDERR].close)
    if not hasattr(config, "workerinput"):
        try:
            ensure_typescript()
        except RuntimeError as error:
            raise pytest.UsageError(str(error)) from error


_PROCESS_STATE = pytest.StashKey[dict]()
# The signals a command takes when it runs as a process.
_SIGNALS = (signal.SIGINT, signal.SIGTERM, signal.SIGHUP)


def _process_state():
    """What a test may change in the process running it only through `monkeypatch`,
    which puts it back when the test ends."""
    return {
        # Pytest names the test and phase it is in, and takes the name away when the
        # phase ends, whatever a run inherited from a run around it.
        "environment": {
            name: value
            for name, value in os.environ.items()
            if name != "PYTEST_CURRENT_TEST"
        },
        "working directory": os.getcwd(),
        **{f"{number.name} handler": signal.getsignal(number) for number in _SIGNALS},
    }


@pytest.hookimpl(wrapper=True)
def pytest_runtest_setup(item):
    item.stash[_PROCESS_STATE] = _process_state()
    return (yield)


@pytest.hookimpl(wrapper=True)
def pytest_runtest_teardown(item):
    """Fail a test that leaves the process other than it found it, once its teardown
    has ended the fixtures that end with it.

    A test, a fixture or the product code they call that writes `os.environ`, changes
    directory or takes a signal changes it for every later test in the worker, which
    then passes or fails on the order the run took. Nothing puts the process back
    between tests, so a test changes it through `monkeypatch`, and code a test calls in
    process leaves it to its process's entry point, such as a container's `main` or the
    suite's `pytest_configure` (`commands_leave_the_workers_signals` keeps a command's
    signals out of the worker where a test runs its entry point in process)."""
    result = yield
    before, after = item.stash[_PROCESS_STATE], _process_state()
    was, now = before.pop("environment"), after.pop("environment")
    variables = sorted(
        name for name in was.keys() | now.keys() if was.get(name) != now.get(name)
    )
    changed = [f"environment ({', '.join(variables)})"] if variables else []
    changed += [fact for fact in before if before[fact] != after[fact]]
    assert not changed, (
        f"the test left the process changed: {'; '.join(changed)}. A test changes it "
        "through monkeypatch, and code it calls in process changes none"
    )
    return result


# `wait_for_function` takes an async predicate's promise as a truthy answer and returns
# at once, so a wait written that way passes without waiting. Refuse one where it is
# written, and wait on a synchronous predicate instead (`InPage.wait`,
# leaf_dev/in_page).
def _refusing_async_predicates(wait_for_function):
    def wait(self, expression, *args, **kwargs):
        __tracebackhide__ = True  # also files the wait under its caller (suite_profile)
        if re.match(r"\s*async\b", expression):
            raise ValueError(
                "wait_for_function returns at once on an async predicate; "
                f"wait on a synchronous one: {expression[:80]!r}"
            )
        return wait_for_function(self, expression, *args, **kwargs)

    return wait


Page.wait_for_function = _refusing_async_predicates(Page.wait_for_function)
Frame.wait_for_function = _refusing_async_predicates(Frame.wait_for_function)
# Domain test modules import their assertions explicitly. Register only the modules
# that own fixtures once for the complete suite.
pytest_plugins = ("interact_support", "render_harness")


@pytest.fixture(scope="session")
def _page_templates(tmp_path_factory):
    return tmp_path_factory.mktemp("page-templates"), {}


@pytest.fixture
def initialized_page(_page_templates, tmp_path):
    """Give each test a private copy of a page prepared once per worker.

    A template includes the selected packages and any preparation after `page init`,
    such as stamping an example's versions. The key in `prepared=(key, step)`
    identifies that work across calls. Packages under the test's own directory
    can change in place, so initialize those pages directly.
    """
    directory, templates = _page_templates
    own = tmp_path.resolve()

    def make(destination, packages, prepared=None, *, reading=True):
        destination = Path(destination)
        packages = (
            *(("reading",) if reading else ()),
            *(package for package in packages if package != "reading"),
        )
        key, step = prepared or (None, None)

        def initialize(target):
            leaf_in_process(
                "page", "init", *package_selection_args(packages), str(target)
            )
            if step:
                step(target)

        resolved = tuple(
            root.resolve()
            for root in layer_model.resolve_packages(packages, Path.cwd())
        )
        if any(root.is_relative_to(own) for root in resolved):
            initialize(destination)
            return destination
        shape = (layer_model.ASSETS, packages, resolved, key)
        if shape not in templates:
            template = directory / str(len(templates))
            initialize(template)
            templates[shape] = template
        return shutil.copytree(templates[shape], destination)

    return make


def pytest_addoption(parser):
    parser.addoption(
        "--run-main",
        action="store_true",
        default=False,
        help="Also run the `main` tier, as `main-suite` does every three hours",
    )
    parser.addoption(
        "--run-nightly",
        action="store_true",
        default=False,
        help="Run every tier, as the daily schedule and a manual dispatch do",
    )
    parser.addoption(
        "--changed-since",
        metavar="REF",
        help="Also run the `browser` and `journeys` tests whose own source changed since REF",
    )
    parser.addoption(
        "--browser",
        choices=("chromium", "firefox"),
        default="chromium",
        help="The engine the `browser` fixture lends; firefox runs only the tests it "
        "reaches that have no Firefox case of their own, as the nightly `test-firefox` "
        "job does",
    )


# How long before `faulthandler_timeout` (pyproject.toml) a hung test's greenlets are
# printed, long enough for `gc` to walk a worker's objects on a loaded runner.
_GREENLET_DUMP_LEAD_S = 60


def _dump_greenlets(stream):
    """Print the stack of every suspended greenlet to `stream`, and what the suite's own
    functions on it hold, such as which of a page's tabs a sweep had reached.

    Playwright's sync API runs the test in a greenlet and switches to its event loop
    while a call waits, so faulthandler's dump of every thread shows the event loop
    and never the test line whose call is waiting."""
    stream.write("\nGreenlet stacks before faulthandler_timeout:\n")
    for each in gc.get_objects():
        if isinstance(each, greenlet.greenlet) and each.gr_frame is not None:
            stream.write(f"\n{each!r}\n")
            traceback.print_stack(each.gr_frame, file=stream)
            for frame, _ in traceback.walk_stack(each.gr_frame):
                if Path(frame.f_code.co_filename).is_relative_to(Path(__file__).parent):
                    held = {
                        name: reprlib.repr(value)
                        for name, value in frame.f_locals.items()
                    }
                    stream.write(f"{frame.f_code.co_name} holds {held}\n")
    stream.flush()


@pytest.hookimpl(wrapper=True)
def pytest_runtest_protocol(item):
    """A test still running shortly before `faulthandler_timeout` ends its worker has
    its greenlets' stacks printed first (`_dump_greenlets`), so the crash report names
    the call it waits in."""
    timeout = float(item.config.getini("faulthandler_timeout") or 0)
    if timeout <= _GREENLET_DUMP_LEAD_S:
        return (yield)
    timer = threading.Timer(
        timeout - _GREENLET_DUMP_LEAD_S, _dump_greenlets, (item.config.stash[_STDERR],)
    )
    timer.daemon = True
    timer.start()
    try:
        return (yield)
    finally:
        timer.cancel()


@pytest.hookimpl(wrapper=True)
def pytest_runtest_call(item):
    """A test body that returns has its last shifts and lost words judged before its
    fixtures end (`render_harness.judge_watches`), and a test marked `xfail` fails on
    them here, where pytest reads that mark (`reject_browser_problems`). One that fails
    has each page it holds pictured here, while its fixtures still serve the pages as
    the failing check read them (`render_harness.picture_failure`)."""
    from render_harness import judge_watches, picture_failure, reject_browser_problems

    try:
        result = yield
        judge_watches()
        if item.get_closest_marker("xfail"):
            reject_browser_problems()
    except (Exception, pytest.fail.Exception):
        picture_failure(item)
        raise
    return result


# A test's directory under `tests/` is its tier, which says when CI runs it. The
# first tier, None, runs in every selection: a pull request, `wt merge`, and broad
# discovery. A `main` test can land without running and runs every three hours on
# main (`--run-main`); a `nightly` one runs only in the daily schedule and a manual
# dispatch (`--run-nightly`), which run every tier. `BUDGETS` in `dev/ts/commands/_suite/profile.ts`
# holds what a test in each directory may cost.
TESTS = Path(__file__).parent
TIERS = {
    "model": None,
    "process": None,
    "smoke": None,
    "browser": "main",
    "journeys": "nightly",
}


def run_directory(item):
    """The directory under `tests/` a test module lives in. A module anywhere else is a
    usage error, so a new file cannot fall outside every tier."""
    directory = item.path.relative_to(TESTS).parts[0]
    if directory not in TIERS:
        raise pytest.UsageError(
            f"{item.path}: a test module lives in tests/<tier>/, one of {', '.join(TIERS)}"
        )
    return directory


def pytest_collection_modifyitems(config, items):
    """Broad discovery runs the tests whose tier (`TIERS`) is the first and the tiers its
    flags reach; explicit selections run what they name. Tests marked `network`
    require an explicit selection or the nightly run, even when their source changes.
    So without external network access, after setup, this runs every tier but those,
    with uv kept on its cache; the suite still needs loopback sockets:

        UV_OFFLINE=1 uv run pytest tests --run-nightly -m 'not network'

    A change that moves a browser behaviour usually edits the test that holds it, so both
    landing gates add the tests of either later tier whose own source the change
    touches (`--changed-since`): those run before it lands, and CI's `test` job runs
    the rest of each tier when that tier's event comes.

    Selecting by the code a change touches would catch more, but this design makes
    that map coarse. Browser tests reach code through a served page, not imports, so
    the map would have to come from recorded Python and Chrome coverage. Nearly every
    browser test loads the same runtime and server, so a change there, about half of
    recent commits, would select close to the complete suite, and coverage cannot say
    which CSS rules a test relied on.

    So the selection misses any later-tier test whose own function is unchanged while
    something it depends on changed:
    - the product code it reaches, as above;
    - a fixture or helper it calls, in a `conftest.py`, `render_harness.py`,
      `render_cases_*.py`, `interact_support.py` or its own module;
    - a module-level constant or `pytestmark` it reads, or a list its `parametrize`
      decorator names from elsewhere;
    - a page under `fixtures/`, a regtest recording, or a pinned image in
      `.config/leaf-assets.json`.
    Accounting for these precisely would need dependency tracking (fixture graphs, call
    graphs, data references). A coarser rule, such as running every test in a changed
    module, would catch some of them at the price of selecting far more, and every miss
    still runs once the change lands, in main's next run or the daily one. The user judged
    that catching these before landing is not worth that complication."""
    if config.getoption("--browser") == "firefox":
        _deselect(config, items, _firefox_adds(items))
    selected = (
        config.getoption("keyword")
        or config.getoption("markexpr")
        or config.getoption("lf")
        or any(_names_tests(Path(arg.split("::", 1)[0])) for arg in config.args)
    )
    if selected:
        return
    # By directory in the order `TIERS` lists them, so a run cut short leaves out the
    # fewest tests: `model` holds nearly half of them and takes minutes.
    order = list(TIERS)
    items.sort(key=lambda item: order.index(run_directory(item)))
    if config.getoption("--run-nightly"):
        return
    tiers = [TIERS[run_directory(item)] for item in items]
    reached = {"main"} if config.getoption("--run-main") else set()
    changed = None
    if since := config.getoption("--changed-since"):
        changed = _base_sources(config.rootpath, since)
    _deselect(
        config,
        items,
        {
            item
            for item, tiered in zip(items, tiers, strict=True)
            if not item.get_closest_marker("network")
            and (tiered is None or tiered in reached or _touches(item, changed))
        },
    )


def _deselect(config, items, kept):
    """Keep only `kept` of `items`, in their order, reporting the rest as deselected."""
    skipped = [item for item in items if item not in kept]
    items[:] = [item for item in items if item in kept]
    config.hook.pytest_deselected(items=skipped)


def _firefox_adds(items):
    """The items `--browser firefox` runs: each the `browser` fixture reaches, by its
    fixtures or as an engine parameter a test hands `request.getfixturevalue`, unless
    the same test already runs that case in Firefox. A test that takes `firefox_browser`
    runs there in every run, and so does the `firefox_browser` case beside an engine
    parameter's `browser` one, so those stay in the Chromium run alone. Every other test
    lends `browser` nothing, and would run as it does there."""

    def case(item, engine=None):
        params = item.callspec.params if hasattr(item, "callspec") else {}
        return (
            item.parent.nodeid,
            item.originalname,
            tuple(
                (name, repr("firefox_browser" if name == engine else value))
                for name, value in sorted(params.items())
            ),
        )

    cases = {case(item) for item in items}
    kept = set()
    for item in items:
        params = item.callspec.params if hasattr(item, "callspec") else {}
        engines = [name for name, value in params.items() if value == "browser"]
        if "_firefox" in item.fixturenames or any(
            case(item, engine) in cases for engine in engines
        ):
            continue
        if engines or "browser" in item.fixturenames:
            kept.add(item)
    return kept


def _names_tests(path):
    """Whether an argument selects product tests narrowly or opts into dev tests."""
    path = path.resolve()
    return path.exists() and (
        (path.is_relative_to(TESTS) and path != TESTS)
        or path.is_relative_to(TESTS.parent / "dev" / "tests")
    )


def _base_sources(root, since):
    """Every test function's source, decorators included, where `since` and HEAD part.
    A source names its function, so a test moved to another module or tier directory
    with its source left alone is no edit of it."""

    def git(*args, stdin=None):
        run = subprocess.run(
            ["git", *args], cwd=root, input=stdin, capture_output=True, check=False
        )
        if run.returncode:
            raise pytest.UsageError(
                f"--changed-since {since}: {run.stderr.decode().strip()}"
            )
        return run.stdout

    base = git("merge-base", since, "HEAD").decode().strip()
    paths = [
        path
        for path in git("ls-tree", "-r", "--name-only", base, "--", "tests")
        .decode()
        .split()
        if re.fullmatch(r"tests/(\w+/)*test_\w+\.py", path)
    ]
    batch = git(
        "cat-file", "--batch", stdin="".join(f"{base}:{p}\n" for p in paths).encode()
    )
    sources = set()
    for _ in paths:
        header, _, batch = batch.partition(b"\n")
        size = int(header.split()[2])
        text, batch = batch[:size].decode(), batch[size + 1 :]
        lines = text.splitlines(keepends=True)
        for node in ast.parse(text).body:
            if isinstance(node, ast.FunctionDef) and node.name.startswith("test_"):
                first = min([node.lineno, *(d.lineno for d in node.decorator_list)])
                sources.add("".join(lines[first - 1 : node.end_lineno]))
    return sources


def _touches(item, base):
    """Whether a change edits the test's own function, decorators included."""
    if base is None:
        return False
    return "".join(inspect.getsourcelines(item.function)[0]) not in base


# A harness session states its identity in the environment, under names of its own
# (`harness.IDENTITY_VARIABLES`). The suite is a Claude Code session, and
# `session_harness` answers with it wherever no nearer harness's process runs above
# the command, so a test about a Codex session takes this away, and a test about
# no session at all takes the whole set (`sessionless`).
CLAUDE_IDENTITY = claude_code_model.ClaudeCodeHarness.identity_variables
# The Claude Code sessions `isolated_session` marks as hooked: the worker's own
# and the id lifecycle fixtures claim under (`record_claim`).
HOOKED_SESSIONS = (f"pytest-{os.getpid()}", "s1")


# The tests this worker has isolated so far (`isolated_session`).
_SESSIONS = itertools.count()


@pytest.fixture(autouse=True)
def isolated_session(tmp_path_factory, monkeypatch):
    """The run is an agent session of its own, in state directories of its own.

    Keep the developer's session and machine state out of every fixture. A page
    tagged with the session running the tests is otherwise reported as unattended
    by the loop guard. Isolate XDG_STATE_HOME, where Leaf stores claims and installed
    packages, XDG_CONFIG_HOME, where it reads the developer's settings, and
    CODEX_HOME, where Codex reads its configuration and sessions, while retaining
    HOME so subprocesses share the host's uv cache. Clear the developer's App Server
    endpoint and host launcher override so a fake task cannot use them.

    The session the tests run as is this worker: a synthetic id, so nothing of
    the developer's answers for it, and the worker's own pid. Every page a test
    serves is claimed under that pid, and leaf stops a claimed page's server once
    its claimant is gone — the one reaper that reaches a server spawned into a
    session of its own, and so the only thing that ends one when a run is killed
    outright (tests/AGENTS.md, "Processes and servers"). A
    run started from a background job leaves that job's directory behind too, as
    it would any other fact about the developer's session. A test about a
    command run from outside a harness session strips the identity:
    `sessionless`.

    The state home is the fixture's value, for `_no_page_outlives_its_test`:
    the sweep takes its root from here rather than from the environment, which
    it would read before this fixture sets it and after `monkeypatch` unsets it
    (tests/AGENTS.md, "Processes and servers").

    The directories are named by a count rather than by `mktemp`'s numbering, which
    finds the next number by reading every entry in the worker's base directory: a
    run's tests fill it, so each test's three lookups grow with the tests before it."""
    home = tmp_path_factory.mktemp(f"session{next(_SESSIONS)}", numbered=False)
    for name in ("state", "config", "codex", "claude"):
        (home / name).mkdir()
    monkeypatch.setenv("XDG_STATE_HOME", str(home / "state"))
    monkeypatch.setenv("XDG_CONFIG_HOME", str(home / "config"))
    monkeypatch.setenv("CODEX_HOME", str(home / "codex"))
    monkeypatch.delenv("CODEX_INTERNAL_ORIGINATOR_OVERRIDE", raising=False)
    for name in (*harness_model.IDENTITY_VARIABLES, *machine_model.SANDBOX_REMEDIES):
        monkeypatch.delenv(name, raising=False)
    # Claude Code's session registry, where a live turn is read
    # (`harnesses/claude_code.py`, `claude_code_session_records`): empty, so no session of the developer's
    # answers for a test's.
    monkeypatch.setenv("CLAUDE_CONFIG_DIR", str(home / "claude"))
    monkeypatch.setenv("CLAUDE_CODE_SESSION_ID", f"pytest-{os.getpid()}")
    monkeypatch.setenv("CLAUDE_PID", str(os.getpid()))
    # As Leaf's hooks module says that it delivers here (`hooks/claude-code.ts`).
    monkeypatch.setenv("LEAF_DELIVERS", str(os.getpid()))
    # A test's own browser reports its window to the pages it opens, so `page check
    # --render` reads the fixed window unless a test unsets this.
    monkeypatch.setenv(render_command_model.PIN_VARIABLE, "fixed")
    monkeypatch.setenv(handover_pass_model.VARIABLE, "off")
    # A test stands for a process of its own, so a commit made in this checkout since the
    # worker began is no update of the Leaf it runs (`loaded_copy.load_copy`).
    monkeypatch.setattr(loaded_copy_model, "_AT_START", loaded_copy_model._standing())
    # A Claude Code session whose harness runs Leaf's hooks and its module in this
    # worker's process, as the plugin installs them, supplying capability evidence
    # to hook transport and turn activity.
    for session in HOOKED_SESSIONS:
        sessions_model.record_hook_seen(session)
    return cleanup_model.state_home()


@pytest.fixture
def full_trace():
    """The user set `full_trace`, so a page's trace keeps browser rows whole
    (`observation_log.kept`)."""
    config = machine_model.settings_path()
    config.parent.mkdir(parents=True, exist_ok=True)
    config.write_text("full_trace = true\n")


@pytest.fixture(autouse=True)
def fast_checks_open_no_browser(request, monkeypatch):
    """In `model/` and `process/`, an in-process check starts no browser, finds nothing
    and saves no screens. `page check` draws every page, which costs more seconds than a
    test there has, and those tests are about what the markup says. A test of the
    browser's part puts the real `browser_check` back, or its own in place of this one,
    or stands in a later tier. Both callers read the name as they call it, so nothing
    keeps this one."""
    if any(request.path.is_relative_to(TESTS / fast) for fast in ("model", "process")):
        from leaf.pages.render_check import command

        def drawn(page_dir, snapshot, run, *, render, screens=True):
            window = command.Desktop(1280, 720, "none, in the fast tests")
            return command.BrowserCheck(["page code"], window, "none")

        monkeypatch.setattr(command, "browser_check", drawn)
        monkeypatch.setattr(command, "starting_browser", contextlib.nullcontext)
        monkeypatch.setattr(command, "starting_render_check", contextlib.nullcontext)


@pytest.fixture(autouse=True)
def commands_leave_the_workers_signals(monkeypatch):
    """A command a test runs in process through `CliRunner` is its process's entry
    point, and takes signals as one: `leaf wait` unwinds on SIGTERM and SIGHUP
    (`leases.release_on_termination`). In process those would be the worker's
    handlers for every later test, so each invocation's handlers last only while it
    runs, as `CliRunner` already keeps its streams. A test of how a command ends on
    a signal runs it as a process (`test_claims`)."""
    isolation = CliRunner.isolation

    @contextlib.contextmanager
    def isolated(self, *args, **kwargs):
        held = {number: signal.getsignal(number) for number in _SIGNALS}
        try:
            with isolation(self, *args, **kwargs) as streams:
                yield streams
        finally:
            for number, handler in held.items():
                if signal.getsignal(number) is not handler:
                    signal.signal(number, handler)

    monkeypatch.setattr(CliRunner, "isolation", isolated)


@pytest.fixture(autouse=True)
def declared_records(monkeypatch):
    """Every record a test writes in process holds the schema its kind declares.

    Nothing checks a record while Leaf runs (`state.Record`), so the suite checks
    each one its writers produce, as `model_folds.served_reading` checks the served
    state."""
    encode = cleanup_model.Record.encode

    def checked(record, value):
        written = encode(record, value)
        stored = json.loads(written)
        del stored["format"]
        if error := schema_error(with_leaf_resources(record.schema), stored):
            raise AssertionError(
                f"a {record.kind} record that fails its schema: {error}"
            )
        return written

    monkeypatch.setattr(cleanup_model.Record, "encode", checked)


@cache
def _app_server_protocol() -> dict:
    """Codex's App Server protocol, as the `@openai/codex` that `package.json` pins
    generates it (`wt setup` installs it), as a validator per method of each kind of
    message: what a client sends, a `ClientRequest` or `ClientNotification`, and what
    a server sends, a `ServerRequest` or `ServerNotification`."""
    from jsonschema import Draft7Validator

    codex = TESTS.parent / "node_modules" / ".bin" / "codex"
    kinds = (
        "ClientRequest",
        "ClientNotification",
        "ServerRequest",
        "ServerNotification",
    )
    with tempfile.TemporaryDirectory() as out:
        subprocess.run(
            [
                codex,
                "app-server",
                "generate-json-schema",
                "--experimental",
                "--out",
                out,
            ],
            check=True,
            capture_output=True,
        )
        schemas = {
            kind: json.loads(Path(out, f"{kind}.json").read_text()) for kind in kinds
        }
    return {
        kind: {
            method: Draft7Validator(
                {**branch, "definitions": schema.get("definitions", {})}
            )
            for branch in schema["oneOf"]
            for method in branch["properties"]["method"]["enum"]
        }
        for kind, schema in schemas.items()
    }


def app_server_message_error(message: dict, sender: str) -> str | None:
    """Where one App Server message that `sender`, `Client` or `Server`, sends breaks
    Codex's schema for its method, or None. A response names no method, and its
    result's shape depends on the request it answers, so it isn't checked."""
    from jsonschema.exceptions import best_match

    if "method" not in message:
        return None
    kind = sender + ("Request" if "id" in message else "Notification")
    method = message["method"]
    validator = _app_server_protocol()[kind].get(method)
    if validator is None:
        return f"{kind} {method}: the protocol has no such method"
    error = best_match(validator.iter_errors(message))
    if error is None:
        return None
    return f"{kind} {method}: {error.json_path}: {error.message[:300]}"


def collect_app_server_error(found: list, message: dict, sender: str) -> None:
    """Add to `found` where `message` breaks Codex's schema, or that it could not be
    checked: the `app_server` stand-in runs a check on its own thread, where a raise
    would read as a connection failure rather than reach the test."""
    try:
        error = app_server_message_error(message, sender)
    except Exception as failure:
        error = f"{message.get('method')}: not checked: {failure!r}"
    if error:
        found.append(error)


@pytest.fixture
def sessionless(monkeypatch):
    """A command run from outside any harness session: a terminal, a login item."""
    for name in harness_model.IDENTITY_VARIABLES:
        monkeypatch.delenv(name, raising=False)


@pytest.fixture
def codex_env():
    """The environment a Codex session's commands run in, for the tests that put
    a real one above a leaf: everything this process holds but the Claude Code
    identity, which `session_harness` answers with wherever no codex runs above
    the command, as for a process the Codex task detaches."""
    return {k: v for k, v in os.environ.items() if k not in CLAUDE_IDENTITY}


def _retire(process: subprocess.Popen) -> None:
    """End one started process and everything still in the group it leads.

    The handle a test keeps often names a launcher rather than the process doing
    the work: `leaf-dev preview` re-executes into `uv run`, which holds the
    watcher as a child, and `under_codex`'s fake host holds the shell that runs
    the command. Ending the handle alone leaves those running past the test and
    the run, serving pages or watching the checkout. Closing the stdin a test
    piped ends what waits on it, as a held `under_codex` shell does, even where
    the test already ended the leader itself.
    """
    # Imported here: `interact_support` imports this module, and is loaded as the
    # plugin `pytest_plugins` names so that its assertions are rewritten.
    from interact_support import STATED_TIMEOUT

    if process.stdin:
        with contextlib.suppress(BrokenPipeError):
            process.stdin.close()
    # The group outlives a leader that exits before its children. A pid is not
    # reused while a group bears it, so a reaped leader whose pid nothing holds
    # still names this group, and one whose pid a process holds again names a
    # group that has already ended. A group left with only zombies, as when the
    # leader exits during the signal, is one macOS refuses to signal.
    if process.poll() is None or not psutil.pid_exists(process.pid):
        with contextlib.suppress(ProcessLookupError, PermissionError):
            os.killpg(process.pid, signal.SIGTERM)
    process.wait(timeout=STATED_TIMEOUT)


@pytest.fixture
def spawn():
    """A process the test starts, ended with everything it started when the test
    ends — the ones it expects to have exited already included, since a run that
    fails before its own assertion is exactly the one that would leave a process
    behind. Each leads a session of its own, so `_retire` can end it and the
    descendants still in its group without signalling the worker running the test.
    A descendant that starts a session of its own, as a detached server does, is
    left to the fixture that owns it."""
    started = []

    def start(*args, **kwargs) -> subprocess.Popen:
        process = subprocess.Popen(*args, start_new_session=True, **kwargs)
        started.append(process)
        return process

    yield start
    for process in reversed(started):
        _retire(process)


@pytest.fixture
def dead_pid(spawn):
    """A pid that is certainly not running, for a record whose writer — a
    session, a server — has gone."""
    from interact_support import STATED_TIMEOUT

    spent = spawn([sys.executable, "-c", ""])
    spent.wait(timeout=STATED_TIMEOUT)
    return spent.pid


@pytest.fixture(scope="session")
def _playwright():
    """The one Playwright driver a worker may hold; every browser engine launches from it.
    Each tap it sends is a fresh press (`render_harness.fresh_taps`)."""
    from render_harness import fresh_taps

    fresh_taps()
    with sync_playwright() as p:
        yield p


@pytest.fixture(scope="session")
def _chromium(_playwright):
    """Playwright's pinned Chromium headless shell, driven for the tests a static
    read can't answer: what a widget upgrades into, and what the site fits on.

    With no channel named, Playwright uses its separate headless shell rather than
    installed Chrome's platform-window path. Session scope gives xdist one browser
    per worker that requests it; the broad selection's smoke requests one, and the complete
    run can occupy all eight.

    Chromium resamples a finger's scroll to the frame, extrapolating where the finger
    will be from when its moves arrived. A test's moves arrive when the host gets to
    them, so with resampling on, the same drag scrolls a few pixels more or less from
    run to run. Off, a drag scrolls exactly as far as its finger travels."""
    features = playwright_disabled_features(_playwright)
    b = _playwright.chromium.launch(
        ignore_default_args=[features], args=[f"{features},ResamplingScrollEvents"]
    )
    yield b
    b.close()


@pytest.fixture(scope="session")
def _browser(request):
    """The process the `browser` fixture lends: the worker's `_chromium`, or its
    `_firefox` under `--browser firefox`. The `browser` fixture closes any contexts
    a test leaves open. `dev/tests` imports this fixture without the option, so it
    lends Chromium there."""
    yield request.getfixturevalue(
        "_firefox"
        if request.config.getoption("--browser", "chromium") == "firefox"
        else "_chromium"
    )


@contextlib.contextmanager
def _lent(engine, request):
    """`engine`'s worker-long process, with context ownership scoped to one test.

    `Browser.new_page` opens a fresh context, so local and session storage remain
    isolated. Rejecting browser problems and then closing every remaining context at
    teardown makes health and lifetime fixture guarantees instead of conventions
    repeated at the end of each journey. Closing may itself cancel outstanding requests,
    so it happens after the health reading. Unroute first so cancellations of handlers
    still in flight cannot reach the shared driver's next test.

    Handed over wrapped, because the health half of that guarantee has to be installed
    on each page before it navigates: a test that makes its own page gets one already
    reporting to the collector this reads (`render_harness.WatchedBrowser`).
    """
    from render_harness import WatchedBrowser, clean_browser

    try:
        with clean_browser(request.node):
            yield WatchedBrowser(engine)
    finally:
        for context in reversed(engine.contexts):
            for page in context.pages:
                # The handlers have stopped by the time Playwright's Firefox fails here,
                # as it does once a page has navigated away from a request it held.
                with contextlib.suppress(PlaywrightError):
                    page.unroute_all(behavior="ignoreErrors")
            context.unroute_all(behavior="ignoreErrors")
            context.close()


@pytest.fixture
def browser(_browser, request):
    """The shared Chromium process, or Firefox under `--browser firefox`, lent to one
    test (`_lent`)."""
    with _lent(_browser, request) as lent:
        yield lent


@pytest.fixture
def chromium_browser(_chromium, request):
    """The shared Chromium process under every `--browser`, lent to one test (`_lent`),
    for a test of what Chromium alone does, which the Firefox run leaves out."""
    with _lent(_chromium, request) as lent:
        yield lent


@pytest.fixture
def window_focus_browser(_playwright, request):
    """Full Chromium, where a page has the window's focus to lose, as it does when the
    user switches to another tab: the headless shell `browser` lends keeps every page
    focused. A page here loses focus to another page of its context brought to the
    front, once its focus emulation is off (`render_harness.let_window_focus_go`).
    Browser problems are rejected as in `browser`."""
    from render_harness import WatchedBrowser, clean_browser

    chromium = _playwright.chromium.launch(channel="chromium")
    try:
        with clean_browser(request.node):
            yield WatchedBrowser(chromium)
    finally:
        chromium.close()


@pytest.fixture(scope="session")
def _firefox(_playwright):
    """Desktop Firefox, launched once per worker that asks for it, as `_browser` is:
    a launch and its first page cost seconds of CPU on CI's runners, which every test
    would otherwise pay."""
    firefox = _playwright.firefox.launch(firefox_user_prefs=FIREFOX_PREFS)
    yield firefox
    firefox.close()


@pytest.fixture
def firefox_browser(_firefox, request):
    """Desktop Firefox, including its compositor's inherited-colour painting, lent to
    one test (`_lent`)."""
    with _lent(_firefox, request) as lent:
        yield lent


@pytest.fixture
def scaled_firefox(_playwright, request):
    """Desktop Firefox laying out at `request.param` device pixels to the CSS pixel, as
    it does at a zoom such as 110% or on a screen of two device pixels to one. A
    context's `device_scale_factor` doesn't move where Firefox's layout snaps a length
    to the device's pixels, so a test of that takes this fixture, parametrized
    `indirect`."""
    from render_harness import WatchedBrowser, clean_browser

    firefox = _playwright.firefox.launch(
        firefox_user_prefs={
            **FIREFOX_PREFS,
            "layout.css.devPixelsPerPx": str(request.param),
        }
    )
    try:
        with clean_browser(request.node):
            yield WatchedBrowser(firefox)
    finally:
        firefox.close()


@pytest.fixture
def bidi_firefox(_playwright, request):
    """Playwright's own Firefox, driven over WebDriver BiDi as `page check` drives a
    reader's installed Firefox (`render_check.browser.launch_browser`): a route there is
    handed no post's body, and no DevTools session opens."""
    from render_harness import WatchedBrowser, clean_browser

    firefox = _playwright.firefox.launch(
        channel="moz-firefox", executable_path=_playwright.firefox.executable_path
    )
    try:
        with clean_browser(request.node):
            yield WatchedBrowser(firefox)
    finally:
        firefox.close()


@pytest.fixture(scope="session")
def _webkit(_playwright):
    """Desktop WebKit, launched once per worker that asks for it, as `_browser` is."""
    webkit = _playwright.webkit.launch()
    yield webkit
    webkit.close()


@pytest.fixture
def webkit_browser(_webkit, request):
    """Desktop WebKit, where wheel gestures can exercise nested scroll boundaries, lent
    to one test (`_lent`)."""
    with _lent(_webkit, request) as lent:
        yield lent


@pytest.fixture
def iphone(webkit_browser, _playwright):
    """A WebKit context shaped like an iPhone: its viewport, pixel ratio, touch, and
    user agent. WebKit is the engine iPhone browsers run on, so this is what a phone
    user meets whichever browser they open the page in. It is a context of
    `webkit_browser`'s loan, which rejects its browser problems and closes it."""
    return webkit_browser.new_context(**_playwright.devices["iPhone 15"])


@pytest.fixture
def scrollbar_browser(_playwright, request):
    """The Chromium shell with its scrollbars shown. The shared `browser` launches with
    Playwright's default `--hide-scrollbars`, under which the root's scrollbar takes no
    width, so nothing that turns on a classic scrollbar's gutter can be read there. A
    page still draws overlay scrollbars on some hosts; one that styles
    `::-webkit-scrollbar` gets a classic bar everywhere. Browser problems are rejected
    as in `browser`, and its pages arrive readable for the same reason."""
    from render_harness import WatchedBrowser, clean_browser

    shown = _playwright.chromium.launch(ignore_default_args=["--hide-scrollbars"])
    try:
        with clean_browser(request.node):
            yield WatchedBrowser(shown)
    finally:
        shown.close()


@pytest.fixture(scope="session")
def headless_shell():
    """The pinned headless shell the run names as the host's browser
    (`pytest_configure`)."""
    return os.environ[browser_model.VARIABLE]
