"""Shared fixtures and assertions for the Leaf integration modules.

Run from the repo root:

    uv run pytest tests
"""

import difflib
import json
import os
import secrets
import shlex
import shutil
import signal
import socket
import subprocess
import sys
import tempfile
import threading
import time
from collections.abc import Callable
from contextlib import ExitStack, contextmanager
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path

import psutil
import pytest
import yaml
from conftest import (
    LEAF_COMMAND,
)
from leaf_support import (
    ASSETS,
    BUNDLED_PACKAGES,
    EVENTS_FILE,
    flocked,
    kernel_registry,
    lock_is_held,
    now_iso,
    read_events,
    read_json,
    run_leaf,
    session_file,
    stop_page,
)
from page_probes import Finding
from pytest_regtest.snapshot_handler import (
    BaseSnapshotHandler,
    SnapshotHandlerRegistry,
)

# Its fixtures, for the tests still running Leaf's Python server (`__getattr__`).
pytest_plugins = ("old_server_support",)

ROOT = Path(__file__).parent.parent
# The checkout and the payload a harness installs are one tree; PLUGIN_ROOT still
# names the role a path plays — "what a harness runs" — for the tests built on that.
PLUGIN_ROOT = ROOT
COMMAND_HUB_PACKAGE = ROOT / "tests" / "fixtures" / "packages" / "work"
# Widget modules a test serves in a package of its own making.
WIDGET_FIXTURES = ROOT / "tests" / "fixtures" / "widgets"
# The base layer (`browser/`) and every bundled package directory, each answering for
# its own widgets as a package author's `package check --render` would.
BUNDLED_PACKAGE_ROOTS = [
    ASSETS,
    *sorted(path for path in BUNDLED_PACKAGES.iterdir() if path.is_dir()),
]


def over_current_words(events: list[dict], command: dict) -> dict:
    """`command`, a user's rewrite naming the words it was written over in `base`, as a
    browser posts one: those the message now reads as, unless the test names others."""
    if (
        command["kind"] != "edit"
        or command.get("author", "user") != "user"
        or "base" in command
    ):
        return command
    undone = {event["undoes"] for event in events if event["kind"] == "undo"}
    versions = [
        event["id"]
        for event in events
        if event["kind"] == "edit"
        and event["message"] == command["message"]
        and event["id"] not in undone
    ]
    return {**command, "base": [command["message"], *versions][-1]}


def append_event(page_dir: Path, event: dict) -> dict:
    """Append `event` to the page's log as it stands, with an id and a time where it
    has none, under the lock Leaf's own writers take. The server admits none of it."""
    log = page_dir / EVENTS_FILE
    log.touch()
    record = {"id": secrets.token_hex(4), "ts": now_iso(), **event}
    with flocked(log) as stream:
        stream.seek(0, os.SEEK_END)
        stream.write((json.dumps(record, ensure_ascii=False) + "\n").encode())
    return record


def append_carried_log_record(page_dir: Path, event: dict) -> dict:
    """Seed input the server has already read, as the log holds it: a report, an error
    and user input beyond its bookkeeping call for the agent's attention unless the
    event says otherwise, a kind that requires the
    `revision` it was made on stands on the first, and a widget event that states no
    `facts` names nothing its document described."""
    contract = kernel_registry()["$events"]["kinds"][event["kind"]]
    attention = event["kind"] in ("report", "error") or (
        event["author"] == "user" and not contract.get("bookkeeping")
    )
    record = {"attention": attention, **event}
    if "revision" in contract["record"]["required"]:
        record.setdefault("revision", 1)
    if "verb_writer" in contract:
        record.setdefault("facts", {"says": {}, "names": {}})
    return append_event(page_dir, over_current_words(read_events(page_dir), record))


def moved_threads(events: list[dict]) -> list[dict]:
    """Each thread a revision in `events` moved, with where to and which revision."""
    return [
        {"thread": thread, "anchor": anchor, "revision": event["revision"]}
        for event in events
        for thread, anchor in event.get("moved", {}).items()
    ]


STATED_TIMEOUT = 120
"""How long a pure-Python wait gives another thread or process to state its fact.

The deadline separates a product that never states the fact from a machine that
has not reached it yet, so it is generous rather than tight. Several workers
share one runner's cores with their browsers, and a stretch of ordinary work there
runs many times slower than it does on an unloaded host: a wait sized as a small
multiple of the unloaded duration reddens `main` on the runs where another worker
happens to be driving Chrome. On a local host at load 230 over 18 cores,
two concurrent `page init`s took up to 25s and three `leaf codex start`
commands 20s. `SERVED_TIMEOUT_MS` is the browser side's counterpart.

Every Python-side wait in the suite takes its deadline from here, so a slow machine
is answered in one place (`test_a_wait_takes_the_suites_deadline`). A
wait whose length is its subject, such as a product's own timeout passed in to be
exercised, names that value where it is defined instead."""

COMPOSITE_TIMEOUT = 2 * STATED_TIMEOUT
"""The hang bound on a subprocess that does several stated waits' worth of work
before it says anything: a nested pytest run, a preview that builds and serves a
page before printing its address, a hook launched through uv."""

POLL_INTERVAL = 0.05
"""How often a pure-Python poll re-reads its fact. It sets how soon a fact is seen
once stated, never whether it is."""


def wait_for(
    read,
    accepts,
    *,
    failure: str | Callable[[], str],
    timeout: float = STATED_TIMEOUT,
):
    """Return the first accepted reading, or fail with the last one observed.

    `failure` is the message, or a function that composes it at the timeout, for a
    poll whose diagnosis needs state read only once it has failed (a log, a record).

    For pure-Python state polls. Keep a local loop where process exit, cancellation,
    or a deadline shared across several transitions is the contract."""
    deadline = time.monotonic() + timeout
    while True:
        reading = read()
        if accepts(reading):
            return reading
        if time.monotonic() >= deadline:
            said = failure() if callable(failure) else failure
            pytest.fail(f"{said}; last reading was {reading!r}")
        time.sleep(POLL_INTERVAL)


@contextmanager
def running_http_server(httpd):
    """Serve an HTTP fixture and close every thread and socket it creates."""
    thread = threading.Thread(target=httpd.serve_forever, daemon=True)
    thread.start()
    try:
        yield httpd
    finally:
        httpd.shutdown()
        thread.join(timeout=STATED_TIMEOUT)
        assert not thread.is_alive(), "the fixture HTTP server did not stop"
        httpd.server_close()


@pytest.fixture
def static_site():
    """Serve a directory as a plain static web server does."""
    with ExitStack() as servers:

        def go(directory: Path) -> str:
            class Quiet(SimpleHTTPRequestHandler):
                def __init__(self, *args, **kwargs):
                    super().__init__(*args, directory=str(directory), **kwargs)

                def log_message(self, format, *args):
                    pass

            httpd = servers.enter_context(
                running_http_server(ThreadingHTTPServer(("127.0.0.1", 0), Quiet))
            )
            return f"http://127.0.0.1:{httpd.server_address[1]}/"

        yield go


def pytest_configure(config):
    """Keep a nonignored basetemp out of the candidate plugin payload."""
    given = config.option.basetemp
    if given is None:
        return
    given = Path(given).resolve()
    if not given.is_relative_to(PLUGIN_ROOT.resolve()):
        return
    ignored = subprocess.run(
        ["git", "-C", str(PLUGIN_ROOT), "check-ignore", "-q", str(given)],
        check=False,
    )
    if ignored.returncode != 0:
        raise pytest.UsageError(
            f"--basetemp={given} is inside the checkout and git does not ignore "
            "it, so this run's temporary files would count as shipped payload. "
            "Drop the flag — pytest puts the basetemp under $TMPDIR already — or "
            "name a path outside the checkout."
        )


def js_facts(command: str, files) -> str:
    """What `tests/js_facts.mjs` reads with `command` out of the parsed modules `files`:
    JSON for every command but `keydown`, whose lines are returned as printed."""
    return subprocess.run(
        ["node", str(ROOT / "tests" / "js_facts.mjs"), command, *map(str, files)],
        capture_output=True,
        text=True,
        check=True,
        cwd=ROOT,
    ).stdout


def shipped_sheets() -> list[Path]:
    """The core's stylesheets and the bundled packages', less what they vendor."""
    return [
        sheet
        for root in (ASSETS, BUNDLED_PACKAGES)
        for sheet in sorted(root.rglob("*.css"))
        if "vendor" not in sheet.parts
    ]


def shipped_payload():
    """Tracked and unignored candidate files a completed change would ship."""
    listed = subprocess.run(
        [
            "git",
            "-C",
            str(PLUGIN_ROOT),
            "ls-files",
            "--cached",
            "--others",
            "--exclude-standard",
        ],
        capture_output=True,
        text=True,
        check=True,
    ).stdout
    return [
        path
        for relative in listed.splitlines()
        if (path := PLUGIN_ROOT / relative).exists()
    ]


def install_payload(destination):
    """Copy the candidate payload the way a harness installs the committed tree."""
    for path in shipped_payload():
        target = destination / path.relative_to(PLUGIN_ROOT)
        target.parent.mkdir(parents=True, exist_ok=True)
        if path.is_symlink():
            target.symlink_to(os.readlink(path))
        else:
            shutil.copy2(path, target)
    return destination


@contextmanager
def playing_starter():
    """Play a detached start's starter: yields where its answer is read, and the two
    descriptors `--starter` takes (`detached.start_detached`), the lock being one nothing
    else waits for."""
    reader, writer = os.pipe()
    with (
        open(reader, "rb") as answer,
        open(writer, "wb") as told,
        tempfile.TemporaryFile() as lock,
    ):
        yield answer, (told.fileno(), lock.fileno())


# PAGE's decision is settled, so the page asks the user nothing. A test that needs a
# question replaces this tag with a group that asks.
PAGE_GROUP = '<lf-options id="plan-choice" settled>'
PAGE = f"""<!doctype html>
<html lang="en">
<head>
<title>t</title>
</head>
<body>
<main>
<lf-group id="plan-questions" label="Open questions"><section id="plan">
  <h2>Plan</h2>
  <p>The cutoff lives in <a href="https://example.test/jobs/backfill.py#L88"><code>jobs/backfill.py:88</code></a>.</p>
  <lf-group id="plan-choice-decision" label="Which plan should lead?">
    <h3 id="plan-choice-question">Which plan should lead?</h3>
    {PAGE_GROUP}
      <lf-option id="flag-first" label="Flag first"><small class="lf-tag">effort: low</small><small class="lf-tag">risk: med</small> <strong>Flag first</strong>
        Ship dark.
      </lf-option>
      <lf-option id="backfill-first" label="Backfill first"><small class="lf-tag">effort: med</small><small class="lf-tag">risk: low</small> <strong>Backfill first</strong>
        Verify, then flip. <em>My take: do this first.</em>
      </lf-option>
    </lf-options>
  </lf-group>
</section></lf-group>
</main>
</body>
</html>
"""
# A test about a data widget's body, its visual parts, or the section one supplies
# starts from FLOW_PAGE, which closes the Plan section with a diagram.
FLOW_PAGE = PAGE.replace(
    "</section>",
    """  <lf-diagram id="flow"><pre>
graph LR
  A --> B
  </pre></lf-diagram>
</section>""",
)


def package_path(path: Path) -> str:
    """Select a checkout fixture from the caller's cwd, wherever HOME lives."""
    return "./" + os.path.relpath(path)


def page_packages() -> tuple[str, ...]:
    """The integration page's package selection, resolved where it is initialized:
    Leaf's `reading` look, as an author's page lists it, and the vocabularies the
    page uses.

    FLOW_PAGE holds an lf-diagram, and the interact suite borrows lf-diagram and
    lf-diff declarations from the vendored registry.
    """
    return ("reading", package_path(COMMAND_HUB_PACKAGE), "diagram", "diff")


@pytest.fixture
def page_dir(tmp_path, monkeypatch, initialized_page):
    """A mutable page with the default, Command Hub, diagram and diff vocabularies."""
    monkeypatch.chdir(tmp_path)  # resolve fixture package paths
    return initialized_page(
        tmp_path / "page",
        page_packages(),
        ("PAGE", lambda template: (template / "index.html").write_text(PAGE)),
    )


def found(findings, code: str, at: str | None = None, **values) -> list[Finding]:
    """The findings of `code`, about the element `at` names where given, whose values
    include each of `values`."""
    return [
        finding
        for finding in findings
        if finding.code == code
        and at in (None, finding.at)
        and all(finding.values.get(key) == value for key, value in values.items())
    ]


def session_state(session: str) -> dict:
    """What the server's hooks keep of `session` (`SessionState` in
    server/agents/schemas.ts)."""
    path = session_file(session, "state@1.json")
    return json.loads(path.read_text()) if path.is_file() else {}


def served_thread(browser: dict) -> dict:
    """The threads as the one view `browser` serves reads them."""
    [view] = browser["views"].values()
    return view["thread"]


def release_held(host):
    """Let an `under_codex` harness held with `finished` exit, by giving its
    shell the line it waits for. The pipe stays open for `communicate`."""
    os.write(host.stdin.fileno(), b"\n")


SUGGESTION = """<lf-suggestion id="sug-refill">
  <lf-old><p id="refill-rule">Refill every feeder each morning.</p></lf-old>
  <lf-new><p id="refill-camera">Refill when the camera shows it half-empty.</p></lf-new>
</lf-suggestion>
"""


def before_choice(page, markup):
    """Insert a fixture before the base page's titled choice."""
    start = '<lf-group id="plan-choice-decision" label="Which plan should lead?">'
    return page.replace(start, markup + start)


def _tasks(status, extra=""):
    """A one-task tree whose task carries the given status and extra attributes."""
    return (
        '<lf-test-tasks id="tree">'
        f'<lf-test-task id="t-parser" status="{status}"{extra}><strong>Parser</strong></lf-test-task>'
        "</lf-test-tasks>"
    )


def _tasks_version(page_dir, status, extra=""):
    (page_dir / "index.html").write_text(
        PAGE.replace("<h2>Plan</h2>", "<h2>Plan</h2>" + _tasks(status, extra))
    )


def _board(todo, done):
    """A two-column board, each column given its cards as (id, attrs, title)."""

    def card(c):
        return f'<lf-card id="{c[0]}" label="{c[2]}"{c[1]}><strong>{c[2]}</strong></lf-card>'

    return (
        '<lf-board id="b1">'
        f'<lf-column id="c-todo" label="Todo">{"".join(map(card, todo))}</lf-column>'
        f'<lf-column id="c-done" label="Done">{"".join(map(card, done))}</lf-column>'
        "</lf-board>"
    )


# A holder/slot family core has never heard of. <lf-trial> is decided by `adopt`,
# `shelve` or `pause`: `adopt` retires the <lf-current> it would replace, `shelve` the
# <lf-proposed> it offers, `pause` nothing, and taking an undecided one back leaves the
# page where a `shelve` would. <lf-pilot> holds the same <lf-proposed> under the same
# verb and declares no withdrawal at all — the pair, not the slot, is what the
# licensing is keyed on. Three instances, because a page needs one to decide, one to
# withdraw and one that can't be, and a decision is in the log for good once it is made.
TRIAL_CACHE = """<lf-trial id="trial-cache">
  <lf-current id="cache-now"><p id="cache-daily">The cache is rebuilt nightly.</p></lf-current>
  <lf-proposed><p id="cache-hourly">Rebuild the cache each hour.</p></lf-proposed>
</lf-trial>"""
TRIAL_LOG = """<lf-trial id="trial-log">
  <lf-current><p id="log-daily">Logs roll over at midnight.</p></lf-current>
  <lf-proposed><p id="log-hourly">Roll logs over each hour.</p></lf-proposed>
</lf-trial>"""
PILOT_PURGE = """<lf-pilot id="pilot-purge">
  <lf-proposed><p id="purge-weekly">Purge the dead-letter queue weekly.</p></lf-proposed>
</lf-pilot>"""


def deciding_verb(outcomes):
    """The one verb whose `outcome` settles which of a holder's slots retire."""
    return {
        "decides": True,
        "detail": {
            "properties": {"outcome": {"enum": outcomes}},
            "required": ["outcome"],
        },
        "unit": "widget",
    }


def trial_version(*markup):
    return PAGE.replace(PAGE_GROUP, "\n".join([*markup, PAGE_GROUP]))


def trial_family(root: Path) -> None:
    """Declare the trial family in the project package at `root / ".leaf"`.

    Registry declarations relate its owners and slots, and each owner's module is the
    wrapper's (`add_test_widget`), which renders nothing of its own: anything a test
    sees settle is the layer's doing, and the holders' bodies are the authored words
    (`verbatim`).
    Only <lf-proposed> names two owners, for the selector case that needs one."""
    package = root / ".leaf"
    for tag, upgrade in (
        ("lf-trial", True),
        ("lf-pilot", True),
        ("lf-current", False),
        ("lf-proposed", False),
    ):
        add_test_widget(package, tag, upgrade=upgrade)
    source = package / "registry.json"
    declarations = json.loads(source.read_text())
    for tag, outcomes, example in (
        ("lf-trial", ["adopt", "shelve", "pause"], TRIAL_CACHE),
        ("lf-pilot", ["run", "shelve"], PILOT_PURGE),
    ):
        declarations[tag] |= {
            "content": "members",
            "verbs": {"decide": deciding_verb(outcomes)},
            "example": example,
        }
    # Only the trial says what taking it back would mean.
    declarations["lf-trial"]["verbs"]["decide"]["withdraws"] = "shelve"
    for tag, owners, outcome in (
        ("lf-current", ["lf-trial"], "adopt"),
        ("lf-proposed", ["lf-trial", "lf-pilot"], "shelve"),
    ):
        declarations[tag] |= {
            "owners": owners,
            "retired-when": outcome,
        }
        del declarations[tag]["example"]  # a slot does not stand alone
        del declarations[tag]["attributes"]["required"]  # nor an id it must carry
    source.write_text(json.dumps(declarations))
    # add_test_widget frames every tag as a card. The slots draw no box of their own;
    # clearing their paragraph margins keeps a retired sibling from leaving a margin
    # trapped against the holder's frame. Geometry is not this family's subject.
    with (package / "defaults.css").open("a") as theme:
        theme.write(
            "\nlf-current, lf-proposed "
            "{ display: block; margin: 0; padding: 0; border: none; "
            "--lf-block-frame: initial; }\n"
            "lf-current p, lf-proposed p { margin-block: 0; }\n"
        )


# The key is the machine's and minted on the first serve; fixed here so a test
# can build a URL for a server it did not start.
TOKEN = "test-page-key"


@pytest.fixture
def socket_dir():
    """A directory short enough to hold a Unix socket, gone when the test ends.

    `sun_path` is 104 bytes, and pytest spends most of them before the test's own
    files begin: a socket under `tmp_path` is refused outright, with `AF_UNIX path
    too long` naming the length rather than the directory that made it. So the
    sockets go under a short root — and, because that root is outside every sweep
    the run makes, they are this fixture's to remove rather than the test's.
    """
    directory = Path(tempfile.mkdtemp(prefix="lf", dir="/tmp"))
    yield directory
    shutil.rmtree(directory, ignore_errors=True)


def available_loopback_port() -> int:
    with socket.socket() as probe:
        probe.bind(("127.0.0.1", 0))
        return probe.getsockname()[1]


@pytest.fixture(autouse=True)
def _no_page_outlives_its_test(tmp_path, isolated_session):
    """Nothing the suite put up is still up when the test that put it there ends.

    A server `server start` or a revival puts up is spawned into a session of its own,
    so no Popen handle reaches it and `leaf server stop` is the door. The sweep walks
    every directory a test can write to rather than reading a list the tests append to,
    since the serve nobody remembered is the one this is here for. A Claude Code hook
    leaves Leaf's bridge running while its session lives, so that ends here too.

    Both roots are the run's own: `tmp_path`, and the state home as
    `isolated_session`'s value. Read from the environment here instead, at setup
    or after the yield, the root is the developer's `~/.local/state/leaf`, and
    this sweep stopped every server running there (tests/AGENTS.md, "Processes and
    servers")."""
    yield
    for lock in (isolated_session / "bridge").glob("*.lock"):
        if lock_is_held(lock):
            end_bridge(lock)
    for root in (tmp_path, isolated_session):
        for lease in root.rglob("server.lock"):
            if any(
                lock_is_held(lease.with_name(name))
                for name in ("server.lock", "serving.lock")
            ):
                stop_page(lease.parent)


def end_bridge(lock: Path) -> None:
    """End the bridge holding `lock` once it has published its address."""
    record = wait_for(
        lambda: read_json(lock.with_name(f"{lock.stem}@1.json")),
        bool,
        failure="a started bridge never published its address",
    )
    os.kill(record["pid"], signal.SIGTERM)
    wait_for(
        lambda: lock_is_held(lock),
        lambda held: not held,
        failure="a bridge outlived its test",
    )


def declare(page_dir, *, ts=None, **voice):
    """Seed a `handover` as the log holds it, dated `ts` (now by default) and
    spoken in `voice` (`agent`, `session`). Raw, so a test can date it in the past."""
    return append_carried_log_record(
        page_dir,
        {
            "kind": "handover",
            "author": "agent",
            **({"ts": ts} if ts else {}),
            **voice,
        },
    )


def newest_move(page_dir, widget):
    """The id of the user's newest move on `widget`, the item a start on it names."""
    return next(
        event["id"]
        for event in reversed(read_events(page_dir))
        if event["kind"] == "action"
        and event["author"] == "user"
        and event["widget"] == widget
    )


@pytest.fixture(scope="session")
def codex_program(tmp_path_factory):
    """A program named `codex` to run a session under, which is the whole of what
    `CodexHarness.owner` looks for above a leaf: a copy of this interpreter wearing that
    name. The name has to be the executable's own, because what a process reports
    is what the kernel loaded — a `#!` script and a symlink both wear the
    interpreter's. A framework Python's sys.executable is a launcher that re-execs
    Python.app, so copy the running binary itself.

    macOS kills a copy on exec, silently and with SIGKILL, when its signature no
    longer holds at the new path. A framework build's Python.app binary is signed
    as part of its bundle, so a copy without the bundle's Info.plist fails that
    check. Signing the copy ad hoc makes it valid wherever it lies, whichever
    Python runs the suite."""
    program = tmp_path_factory.mktemp("codex-program") / "codex"
    shutil.copy(psutil.Process().exe(), program)
    if sys.platform == "darwin":
        subprocess.run(["codesign", "--force", "--sign", "-", program], check=True)
    return program


@pytest.fixture
def codex_queue(tmp_path):
    """Replace the external queue CLI while exercising real preview delivery.

    The executable acknowledges help and records submitted arguments. Tests may
    set PREVIEW_QUEUE_AVAILABLE=False to exercise an unsupported installation.
    This is separate from codex_program, which models kernel process ancestry.
    A recorded queue call appears only once its complete JSON is readable.
    """
    executable = tmp_path / "queue-bin" / "codex"
    executable.parent.mkdir()
    queued = tmp_path / "queued.json"
    executable.write_text(
        f"""#!{sys.executable}
import json
import os
import sys
import tempfile
from pathlib import Path

# The queue command is all this models; the App Server a page server starts to
# name a thread is not here.
if sys.argv[1] == "app-server":
    sys.exit(1)
if os.environ.get("PREVIEW_QUEUE_AVAILABLE", "True") == "False":
    print("queue unsupported", file=sys.stderr)
    sys.exit(1)
if sys.argv[1:] != ["queue", "--help"]:
    target = Path(os.environ["PREVIEW_QUEUE_RECORD"])
    fd, name = tempfile.mkstemp(prefix=".leaf-", suffix=".tmp", dir=target.parent)
    with os.fdopen(fd, "w", encoding="utf-8") as stream:
        stream.write(json.dumps(sys.argv[1:]) + "\\n")
    os.replace(name, target)
print("queued")
"""
    )
    executable.chmod(0o755)
    return {
        "PATH": f"{executable.parent}{os.pathsep}{os.environ['PATH']}",
        "PREVIEW_QUEUE_RECORD": str(queued),
    }


@pytest.fixture
def under_codex(spawn, codex_program):
    """A command run the way Codex runs one: a session process that stays for the
    thread, and between it and the command a shell of the moment — which is what
    a pipeline leaves there, and what Leaf must not mistake for the session.

    `; exit` is what puts that shell there: a lone command is exec'd in place by
    the shell wrapping it, which is why some command shapes would record the right
    pid by accident. It also keeps the command's own status, where a `| cat`
    would report the pipeline's last exit.
    PYTHONHOME because a copied interpreter has no prefix beside it to find its
    own standard library in. It is the copy's alone: the runner drops it before
    the shell, so the command gets the environment the test gave it, and a
    Python below it on another base, such as a prepared installation's, still
    finds its own."""
    runner = (
        "import os, subprocess, sys; "
        "os.environ.pop('PYTHONHOME'); "
        "sys.exit(subprocess.run(['/bin/sh', '-c', sys.argv[-1]]).returncode)"
    )

    def start(
        command, env, *, app_server=False, finished=None, **kwargs
    ) -> subprocess.Popen:
        # `app-server` is the whole difference between the app's shared harness and
        # one session's own process — same program, same ancestry, one word in
        # the argv — so it is the one factor this varies. The runner reads the
        # last word either way, which is what keeps that the only difference.
        hosting = ["app-server"] if app_server else []
        shell_command = f"{command}; exit"
        if finished is not None:
            # Create `finished` once the command has, and keep the fake harness
            # alive until a line or the end of its stdin. A test can then hand
            # its lifetime to the worker before release (`release_held`); unlike
            # a real task, this harness would otherwise die with its command. The
            # worker holds the pipe's other end, so the harness also ends when the
            # worker does, however it ends.
            shell_command = (
                f"{command}; result=$?; "
                f"touch {shlex.quote(str(finished))}; "
                "read -r released; "
                "exit $result"
            )
            kwargs["stdin"] = subprocess.PIPE
        return spawn(
            [str(codex_program), "-c", runner, *hosting, shell_command],
            env={**env, "PYTHONHOME": sys.base_prefix},
            **kwargs,
        )

    return start


def server_processes(page_dir) -> list[psutil.Process]:
    """The processes `hosting` started to serve the page, whether or not they serve yet.
    None is a child of the process that started it (`detached.start_detached`)."""
    return [
        process
        for process in psutil.process_iter(["cmdline"])
        if {"_serve", str(page_dir.resolve())} <= set(process.info["cmdline"] or ())
    ]


def start_server_command(page_dir, *flags, session_id="starter"):
    """Run `server start` from a harness session, and wait for the command to return."""
    return subprocess.run(
        [
            *LEAF_COMMAND,
            "server",
            "start",
            *flags,
            str(page_dir),
        ],
        env=os.environ
        | {"CLAUDE_CODE_SESSION_ID": session_id, "CLAUDE_PID": str(os.getpid())},
        capture_output=True,
        text=True,
        timeout=STATED_TIMEOUT,
        check=False,
    )


@pytest.fixture
def persistent_server(spawn, sessionless):
    """`server run` from a bare shell — a terminal, a login item — held to what it
    prints, the URL and the lifetime it recorded.

    A persistent serve is one nothing reaps: it declines the claim, so no watcher
    starts, and a run killed while one is up leaves a process only a person can
    stop (tests/AGENTS.md, "Processes and servers"). A
    child of the worker is as close as the suite gets."""

    def start(page_dir):
        process = spawn(
            [
                *LEAF_COMMAND,
                "server",
                "run",
                str(page_dir),
            ],
            stdout=subprocess.PIPE,
            stderr=subprocess.PIPE,
            text=True,
        )
        started = json.loads(process.stdout.readline())
        assert started["url"].startswith("http://127.0.0.1:")
        assert started["lifetime"] == "persistent"
        return process

    return start


# ---------- comment: the anchor written without a browser ----------


SUGGESTED = before_choice(PAGE, SUGGESTION)


def add_test_widget(package: Path, tag: str, *, upgrade: bool = False) -> dict:
    """Author one widget in a package, creating the package first if it is missing.

    The widget is a wrapper round authored content: its declaration
    (`element_declaration`), a framed block in the theme and, for an upgraded widget,
    a module that draws nothing of its own (`authored-wrapper.ts` in WIDGET_FIXTURES).
    A test specializes the declaration in `registry.json` and rewrites the module
    where its subject needs behavior of its own."""
    run_leaf("package", "init", package)
    registry_path = package / "registry.json"
    registry = json.loads(registry_path.read_text())
    declaration = element_declaration(tag, upgrade=upgrade)
    registry[tag] = declaration
    registry_path.write_text(json.dumps(registry, indent=2))
    with (package / "defaults.css").open("a") as theme:
        theme.write(
            f"\n{tag} {{\n"
            "  display: block;\n"
            "  margin: var(--lf-sp-3) 0;\n"
            "  padding: var(--lf-sp-3);\n"
            "  border: 1px solid var(--lf-rule);\n"
            "  border-radius: var(--lf-r);\n"
            "  background: var(--lf-card);\n"
            "  --lf-block-frame: 1;\n"
            "}\n"
        )
    if upgrade:
        (package / "widgets").mkdir(exist_ok=True)
        (package / "widgets" / f"{tag}.js").write_text(
            (WIDGET_FIXTURES / "authored-wrapper.js").read_text()
        )
    return declaration


def element_declaration(tag: str, *, upgrade: bool = False) -> dict:
    """A wrapper's declaration for `tag` as a composed vocabulary holds it, its defaults
    written in: with `upgrade`, a block whose module keeps its authored words
    (`verbatim`), and without, the same markup block with no module behind it."""
    name = tag.removeprefix("lf-")
    return {
        "description": f"A dedicated block for {name.replace('-', ' ')} content. Use "
        "it to keep one technical point with its supporting evidence or rationale. "
        "Give the block a stable id.",
        "attributes": {
            "type": "object",
            "properties": {},
            "required": ["id"],
            "additionalProperties": False,
        },
        **({"verbatim": True} if upgrade else {}),
        "example": f'<{tag} id="{name}"><p>The retry budget is three attempts '
        f"before manual review.</p></{tag}>",
        "content": "markup",
    }


class YamlDocument(str):
    """Text that `snapshot.check` records as `snapshot.yaml` in the test's folder
    under `_regtest_outputs/`, so an editor reads it as YAML: its `#` header says
    what the file is, and everything under the header is the recorded data."""


class Prose(str):
    """A string a YAML snapshot writes as a folded `>-` block wrapped to the line,
    or a literal block when it already has line breaks."""


class Json(dict):
    """A mapping a YAML snapshot writes as JSON, which YAML reads back as the same
    mapping, so it reads character for character like the JSON file it came from."""


class _SnapshotDumper(yaml.SafeDumper):
    # Prose folds at the width; a JSON value stays on one line, as its own file has
    # it. The emitter reads this width on every break it considers.
    @property
    def best_width(self):
        return sys.maxsize if self.flow_level else self._best_width

    @best_width.setter
    def best_width(self, width):
        self._best_width = width

    def increase_indent(self, flow=False, indentless=False):  # noqa: F841, RUF100 - Vulture: preserve PyYAML keyword parameters.
        # A list sits indented under its key, as a person writes one.
        return super().increase_indent(flow, False)


_SnapshotDumper.add_representer(
    Prose,
    lambda dumper, text: dumper.represent_scalar(
        "tag:yaml.org,2002:str", text, style="|" if "\n" in text else ">"
    ),
)


def _json_node(dumper, value):
    if isinstance(value, dict):
        return yaml.MappingNode(
            "tag:yaml.org,2002:map",
            [(_json_node(dumper, k), _json_node(dumper, v)) for k, v in value.items()],
            flow_style=True,
        )
    if isinstance(value, list):
        return yaml.SequenceNode(
            "tag:yaml.org,2002:seq",
            [_json_node(dumper, item) for item in value],
            flow_style=True,
        )
    if isinstance(value, str):
        return yaml.ScalarNode("tag:yaml.org,2002:str", value, style='"')
    # true, false, null and numbers are spelled the same in both.
    return dumper.represent_data(value)


_SnapshotDumper.add_representer(Json, _json_node)
# A list of values stays on one line, as `[0, 0]`; a list of records goes one to a
# line.
_SnapshotDumper.add_representer(
    list,
    lambda dumper, items: dumper.represent_sequence(
        "tag:yaml.org,2002:seq",
        items,
        flow_style=not any(isinstance(item, dict) for item in items),
    ),
)


def said(stdout: str) -> dict:
    """What a command said: the JSON object it printed on stdout (`cli`), with its
    words, its `error` and each finding's `text`, as `Prose`."""
    record = json.loads(stdout)
    if "error" in record:
        record["error"] = Prose(record["error"])
    if "findings" in record:
        record["findings"] = [
            {key: Prose(value) if key == "text" else value for key, value in f.items()}
            for f in record["findings"]
        ]
    return record


def yaml_block(data: dict) -> str:
    """`data` as a YAML snapshot writes it."""
    return yaml.dump(
        data,
        Dumper=_SnapshotDumper,
        sort_keys=False,
        allow_unicode=True,
        # PyYAML breaks at the first space past this column, so a line runs a word
        # longer.
        width=78,
    )


def yaml_document(header: str, cases: dict) -> YamlDocument:
    """`cases` as YAML, a blank line between top-level keys, under `header` as a
    comment block."""
    comment = "\n".join(f"# {line}".rstrip() for line in header.splitlines())
    body = "\n".join(yaml_block({name: case}) for name, case in cases.items())
    return YamlDocument(f"{comment}\n\n{body}")


class _YamlSnapshotHandler(BaseSnapshotHandler):
    FILE = "snapshot.yaml"

    def __init__(self, *_configuration):
        pass

    def save(self, folder, obj):
        Path(folder, self.FILE).write_text(obj, encoding="utf-8")

    def load(self, folder):
        return YamlDocument(Path(folder, self.FILE).read_text(encoding="utf-8"))

    def show(self, obj):
        return obj.splitlines()

    def compare(self, current_obj, recorded_obj):
        return current_obj == recorded_obj

    def show_differences(self, current_obj, recorded_obj, has_markup, use_ddiff):  # noqa: F841, RUF100 - Vulture: preserve regtest keyword parameters.
        return list(
            difflib.unified_diff(
                recorded_obj.splitlines(),
                current_obj.splitlines(),
                "recorded",
                "current",
                lineterm="",
            )
        )


# In front of the plugin's own handler, which takes every str.
SnapshotHandlerRegistry.add_handler(
    lambda obj: isinstance(obj, YamlDocument), _YamlSnapshotHandler, insert_front=True
)


def printed(output: str) -> tuple[dict, dict, list[dict]]:
    """Read the one delivery a wait printed, for a harness whose wait is its watcher
    (a bare shell, a Codex watcher): its reader confirms it with `delivery ack`."""
    payload = json.loads(output)
    assert payload["acknowledge"] is not None
    [batch] = payload["batches"]
    return payload, batch, batch["events"]


def answer_refs(delivery: dict) -> list[str]:
    """The `answer.ref` of each update a delivery owes an answer, in order."""
    return [
        event["answer"]["ref"]
        for batch in delivery["batches"]
        for event in batch["events"]
        if "answer" in event
    ]


def __getattr__(name: str):
    """The helpers that still run Leaf's Python server, which a test file imports from
    here until it stops needing them. They, and this, go with `src/leaf/`."""
    import old_server_support

    return getattr(old_server_support, name)
