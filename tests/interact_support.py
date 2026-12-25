"""Shared fixtures and assertions for the Leaf integration modules.

Run from the repo root:

    uv run pytest tests
"""

import difflib
import fcntl
import functools
import html
import http.cookiejar
import json
import os
import re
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
import urllib.error
import urllib.parse
import urllib.request
from collections.abc import Callable
from concurrent.futures import ThreadPoolExecutor
from contextlib import ExitStack, contextmanager
from copy import deepcopy
from datetime import UTC, datetime
from functools import cache
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
from importlib.metadata import packages_distributions, requires
from pathlib import Path

import psutil
import pytest
import yaml
from click.testing import CliRunner, Result
from conftest import (
    CLAUDE_IDENTITY,
    LEAF_COMMAND,
    collect_app_server_error,
)
from packaging.requirements import Requirement
from packaging.utils import canonicalize_name
from pytest_regtest.snapshot_handler import (
    BaseSnapshotHandler,
    SnapshotHandlerRegistry,
)
from websockets.sync.server import serve as serve_websocket
from websockets.sync.server import unix_serve as serve_unix_websocket

from leaf.agents import agent_queue as agent_queue_model
from leaf.agents import completions as completions_model
from leaf.agents import delivery as delivery_model
from leaf.agents.presence import read_work
from leaf.base import files as files_model
from leaf.base import harness as harness_model
from leaf.base import leases as leases_model
from leaf.base import page_memory as page_memory_model
from leaf.base import schema as schema_model
from leaf.base import server as server_model
from leaf.base import service as service_model
from leaf.base import sessions as sessions_model
from leaf.base import state as cleanup_model
from leaf.base.event_reader import parse_events, read_events
from leaf.base.findings import Finding
from leaf.base.harness import session_harness
from leaf.base.harnesses import claude_code as claude_code_model
from leaf.base.refusals import Refused
from leaf.base.standing import collection
from leaf.commands import cli as cli_model
from leaf.commands import delivery_ack as delivery_ack_model
from leaf.commands import hook_transport as hook_transport_model
from leaf.commands import session as session_model
from leaf.log import event_log as events_model
from leaf.log import events as event_folds_model
from leaf.log import thread_context as thread_context_model
from leaf.pages import hosting as hosting_model
from leaf.pages import vendoring as vendoring_model
from leaf.records import event_contracts as event_contracts_model
from leaf.records import revisioning as revisioning_model
from leaf.records import tasks as tasks_model
from leaf.records import transaction as transaction_model
from leaf.records.event_contracts import hand_over
from leaf.records.markup_checks import instances as instances_model
from leaf.serving import page_listing_publisher as publisher_model
from leaf.serving.http_assets import assets_path
from leaf.serving.served_state import page as served_page
from leaf.serving.served_state.context import read_page
from leaf.source import data as data_model
from leaf.source import layer as layer_model
from leaf.source import passages as passages_model
from leaf.source import reading as reading_model
from leaf.source import structure as structure_model
from leaf.source.package import Package, read_package
from leaf.source.registry.contract import RegistryError
from leaf.source.registry.validation import incoming_registry
from leaf.source.revision_artifact import active_enclosing, read_artifact
from leaf.source.runtime_selection import execution_identity
from leaf.source.vocabulary import load_registry, read_page_registry

ROOT = Path(__file__).parent.parent
# The checkout and the payload a harness installs are one tree; PLUGIN_ROOT still
# names the role a path plays — "what a harness runs" — for the tests built on that.
PLUGIN_ROOT = ROOT
COMMAND_HUB_PACKAGE = ROOT / "tests" / "fixtures" / "packages" / "work"
# Widget modules a test serves in a package of its own making.
WIDGET_FIXTURES = ROOT / "tests" / "fixtures" / "widgets"
# The complete shipped vocabulary, in the order `page init` composes it for an example.
# Read from examples/layer.json rather than listed here, because a floor that names its
# own packages stops covering the next one, and a widget that moves to another package
# drops out of every sweep silently.
SHIPPED_PACKAGES = [
    schema_model.ASSETS,
    schema_model.DEFAULT_PACKAGE,
    *(
        schema_model.BUNDLED_PACKAGES / name
        for name in json.loads(
            (ROOT / "examples" / "layer.json").read_text(encoding="utf-8")
        )
    ),
]
# The base layer (`browser/`) and every bundled package directory, each answering for
# its own widgets as a package author's `package check --render` would.
BUNDLED_PACKAGE_ROOTS = [
    schema_model.ASSETS,
    *sorted(path for path in schema_model.BUNDLED_PACKAGES.iterdir() if path.is_dir()),
]
COMMAND_SUBJECTS = (
    '<lf-test-worker id="worker" state="waiting" target="goal"><strong>Worker</strong>'
    '<lf-test-tree id="tree" source="project-worktrees"></lf-test-tree>'
    "</lf-test-worker>"
)

# No path work: `leaf` is installed into the environment this interpreter runs
# in, so a child of it imports the same modules the tests do.
PROBE_BOOTSTRAP = """\
import contextlib
import os
from pathlib import Path
import sys

from leaf.commands import cli as cli_model
"""


def composed_sheet(path: Path, root: Path) -> str:
    """One sheet of the package at `root` as a page receives it (`Package.sheet`)."""
    name = path.relative_to(root).as_posix()
    return read_package(root, (name,), ()).sheet(name).text


def checked_package(root: Path) -> tuple[Package, layer_model.LayerComposition]:
    """The package at `root` and the layer it composes, as `package check` hands them to
    its render check."""
    package = read_package(root.expanduser().resolve()).sound()
    return package, layer_model.compose_layer(layer_model.package_layer(package))


def run_leaf(*args: object, check: bool = True) -> subprocess.CompletedProcess[str]:
    """Run Leaf through `bin/leaf` (Bun for ported commands, Python for the rest)."""
    completed = subprocess.run(
        [str(cleanup_model.launcher()), *(str(arg) for arg in args)],
        capture_output=True,
        text=True,
        check=False,
    )
    if check:
        assert completed.returncode == 0, completed.stdout + completed.stderr
    return completed


def leaf(*args: object, **options) -> Result:
    """Run Leaf in process, converting paths and ids to command-line arguments."""
    return CliRunner().invoke(cli_model.cli, [str(arg) for arg in args], **options)


def over_current_words(events: list, command: dict) -> dict:
    """`command`, a user's rewrite naming the words it was written over in `base`, as a
    browser posts one: those the message now reads as, unless the test names others."""
    if (
        command.get("kind") != "edit"
        or command.get("author", "user") != "user"
        or "base" in command
    ):
        return command
    withdrawn = event_folds_model.withdrawn_ids(events)
    versions = [
        event["id"]
        for event in events
        if event["kind"] == "edit"
        and event["message"] == command["message"]
        and event["id"] not in withdrawn
    ]
    return {**command, "base": [command["message"], *versions][-1]}


def append_command(page_dir, command):
    """Seed a widget command through the real append door.

    A test of raw storage or retired vocabulary passes an explicitly admitted
    event, including meaning and attention, to `append_event` instead.
    """
    with transaction_model.PageTransaction(page_dir) as page:
        return event_contracts_model.append_admitted(
            page, over_current_words(page.events, command)
        )[0]


def response_reference(page_dir, event):
    """Read the exact address emitted by the real delivery producer for an input."""
    from leaf.agents.delivery import batch_data, record_delivery

    event_id = event["id"] if isinstance(event, dict) else event
    with transaction_model.PageTransaction(page_dir) as page:
        captured = next(item for item in page.events if item["id"] == event_id)
        batch = batch_data(page_dir, page, [captured])
    return record_delivery([batch])["batches"][0]["events"][0]["answer"]["ref"]


def append_event(page_dir: Path, event: dict) -> dict:
    """Append `event` unadmitted, starting the page's log where it has none."""
    log = page_dir / cleanup_model.EVENTS_FILE
    log.touch()
    with cleanup_model.flocked(log) as f:
        f.seek(0)
        events = parse_events(f.read())
        if "id" not in event:
            event["id"] = events_model.new_event_id(events)
        event.setdefault("ts", cleanup_model.now_iso())
        [record] = events_model.append_records_unlocked(
            f,
            [event],
            events,
            lambda e: events_model.session_context(e.get("session")),
        )
        return record


def append_carried_log_record(page_dir, event):
    """Seed already-interpreted input for a storage or transport test.

    These tests declare input the transport must deliver, without a document that
    could decide its meaning, so user input that admission would weigh against the
    page's questions is taken to change them. Semantic attention cases use
    `append_command`.
    A raw fixture can explicitly declare `attention=False` for quiet input. A kind
    whose record requires the `revision` it was made on is placed on the first, and a
    widget event that states no `facts` names nothing its document described.
    """
    from leaf.source.registry.kernel import kernel_event_kinds

    contract = kernel_event_kinds().get(event["kind"], {})
    attention = event_contracts_model.settled_attention(event, contract)
    record = {"attention": attention is not False, **event}
    if "revision" in contract["record"]["required"]:
        record.setdefault("revision", 1)
    if "verb_writer" in contract:
        record.setdefault("facts", {"says": {}, "names": {}})
    record = over_current_words(read_events(page_dir), record)
    return append_event(page_dir, record)


def revision_root(page_dir: Path, revision: int) -> str:
    """Where a page's server answers revision `revision`'s resources
    (`http_assets.assets_path`)."""
    return assets_path(execution_identity(read_artifact(page_dir, revision)))


def write_revision(page_dir: Path, revision: int, data: bytes) -> Path:
    """Write revision `revision` of `data` under the page's current registry.

    A shortcut past `page stamp` for a test that stages history directly: it
    runs no gate and no activation, and refuses a revision number already taken."""
    from leaf.source.reading import SourceReading
    from leaf.source.revision_artifact import (
        artifact_name,
        capture_artifact,
        revision_path,
        store_artifact,
    )
    from leaf.source.structure import SourceDocument

    candidate = read_page_registry(page_dir)
    reading = SourceReading(SourceDocument(data.decode("utf-8")), candidate.registry)
    artifact = capture_artifact(page_dir, reading.document, candidate.registry)
    name = artifact_name(revision, artifact)
    store_artifact(page_dir, name, artifact)
    append_event(
        page_dir,
        {
            "kind": "activation",
            "author": "page",
            "attention": False,
            "revision": revision,
            "activation": name,
        },
    )
    return revision_path(page_dir, revision)


def moved_threads(events: list[dict]) -> list[dict]:
    """Each thread a revision in `events` moved, with where to and which revision."""
    return [
        {"thread": thread, "anchor": anchor, "revision": event["revision"]}
        for event in events
        for thread, anchor in event.get("moved", {}).items()
    ]


@cache
def model_layer(*packages: str) -> dict:
    """The vocabulary `page init` vendors for one package selection, a path in it
    naming a package from the checkout's root, as `./tests/fixtures/packages/work`.

    Composed from the packages rather than read back out of a page, and
    cached per selection, because every stated page asking for the same packages
    is asking for the same registry. Nothing may mutate what this returns.
    """
    return incoming_registry(layer_model.layer_inputs(packages, base=ROOT))


def queue_board_registry(registry: dict) -> dict:
    """A page-owned queue that asks the user to move its cards, a question over
    a position verb whose units are the cards it holds."""
    registry = deepcopy(registry)
    registry["lf-board"]["awaits"] = {"value": "move"}
    return registry


class ModelPage:
    """A page stated rather than stored, for a rule its markup decides.

    `event_contracts.admitted_event` reads a page through the answers below and
    nothing else, so a refusal that follows from authored markup and the current
    log can be put to the real door with no page directory, server or browser
    underneath it. Each revision here is its markup, in the order given.
    `packages` names the optional vocabularies the markup speaks, as `page init`
    would be told them; the default layer alone is the default.

    Typed external data can be supplied as the same validated reading the server
    receives. File publication behavior and response delivery belong on `page_dir`.
    """

    def __init__(
        self,
        *revisions: str,
        packages: tuple[str, ...] = (),
        documents: dict | None = None,
        registry: dict | None = None,
        data: dict | None = None,
    ):
        """`documents` and `registry` are for a caller that has already parsed and
        composed them — `model_folds.reading` has, and states the same page to the
        door through this class rather than answering the door's readings itself."""
        self.documents = documents or {
            number: structure_model.SourceDocument(html)
            for number, html in enumerate(revisions, 1)
        }
        self._packages = packages
        self._registry = registry
        self._data = data or {"version": "", "sources": {}}

    @property
    def revisions(self) -> list[int]:
        return sorted(self.documents)

    def document(self, revision: int):
        return self.documents[revision]

    def reading(self, revision: int, registry: dict):
        return reading_model.SourceReading(self.documents[revision], registry)

    def registry(self, revision: int | None) -> dict:
        """One layer for every revision: a stated page never re-vendors, so no
        revision of it captured a vocabulary different from the rest."""
        return self._registry or model_layer(*self._packages)

    @property
    def contracts(self) -> dict:
        """The contracts of the supplied data publications."""
        return {
            source: value["contract"] for source, value in self._data["sources"].items()
        }

    @property
    def within(self) -> dict:
        return passages_model.enclosing_ids(self.documents[max(self.documents)])

    @property
    def claims(self) -> list:
        return []


def spawn_probe(spawn, page_dir, body, *, stdin=None, **environment):
    """Run a deterministic race seam in an isolated Leaf application process."""
    env = {name: str(value) for name, value in environment.items()}
    return spawn(
        [sys.executable, "-c", PROBE_BOOTSTRAP + body],
        stdout=subprocess.PIPE,
        stderr=subprocess.PIPE,
        stdin=stdin,
        text=True,
        env=os.environ | {"PAGE": str(page_dir)} | env,
    )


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


def lock_contention(
    monkeypatch, *paths: Path, by: str | None = None
) -> threading.Event:
    """Return an event set once an exclusive lock on one of `paths` finds it held.

    A taker blocked in the kernel states nothing, so neither a sleep nor a short
    wait can tell one held behind the lock from one that never reached it, or from
    one let through. This intercepts `flock`: a blocking exclusive request on the
    file one of `paths` names is first tried without blocking, and when that is
    refused the event is set before the request waits as its caller asked. An
    uncontended acquisition passes through and sets nothing.

    `by` names the thread whose waiting is the claim, where another thread could
    take the same lock in passing; leave it out where only the taker under test
    can."""
    native_flock = fcntl.flock
    contended = threading.Event()

    def names(fd) -> bool:
        held = os.fstat(fd if isinstance(fd, int) else fd.fileno())
        for path in paths:
            try:
                if os.path.samestat(held, os.stat(path)):
                    return True
            except FileNotFoundError:
                continue
        return False

    def observed_flock(fd, operation):
        taker = threading.current_thread().name
        if operation == fcntl.LOCK_EX and by in (None, taker) and names(fd):
            try:
                return native_flock(fd, operation | fcntl.LOCK_NB)
            except BlockingIOError:
                contended.set()
        return native_flock(fd, operation)

    monkeypatch.setattr(fcntl, "flock", observed_flock)
    return contended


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
        for root in (schema_model.ASSETS, schema_model.BUNDLED_PACKAGES)
        for sheet in sorted(root.rglob("*.css"))
        if "vendor" not in sheet.parts
    ]


def shipped_core_registry() -> dict:
    """The kernel registry with the core layer's declarations beside it, the layer
    facts `page init` starts every composition from, unstamped."""
    return {
        **cleanup_model.kernel_registry(),
        **json.loads((schema_model.ASSETS / "registry.json").read_text()),
    }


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


def vendored_at_another_protocol(page_dir: Path, *, newer: bool = False) -> int:
    """Write the page's layer record at another page protocol's format, and return
    that protocol.

    The state a breaking Leaf update leaves a page in: an earlier `page init`
    wrote an older format this Leaf no longer speaks, or with `newer`, a later
    Leaf wrote a higher one.
    """
    from leaf.source.registry.storage import LAYER, layer_record

    path = page_dir / schema_model.LAYER_FILE
    record = layer_record(page_dir)
    assert record is not None
    foreign = LAYER.since + (1 if newer else -1)
    cleanup_model.write_json(path, {"format": f"leaf-layer/{foreign}", **record})
    return foreign


def hooks_ran_another_leaf(session: str, root: Path, *, older: bool = True) -> None:
    """Record that a hook of `session` ran a second copy of Leaf at `root`, which speaks
    the page protocol before this one's, or this one's own where not `older`."""
    registry = root / cleanup_model.KERNEL_REGISTRY.relative_to(
        cleanup_model.PLUGIN_ROOT
    )
    registry.parent.mkdir(parents=True)
    protocol = cleanup_model.kernel_protocol() - older
    cleanup_model.write_json(registry, {"$events": {"protocol": protocol}})
    sessions_model.record_hook_seen(session, root)


def declare_on_page(page_dir: Path, mutate) -> None:
    """Apply `mutate` to the page's vocabulary as the page's own declarations.

    A page's layer is the Leaf's own (`layer.selected_layer`), so a test that needs
    a vocabulary the shipped layer lacks declares it where an author would, in
    `page/registry.json`: each entry `mutate` changes or adds, whole, and each `$`
    fact by the members it changes, which merge over the layer's, a map member by
    merge-patch (`registry.layer.merge_layer_declarations`). `mutate` sees the
    declarations the page already makes."""
    from copy import deepcopy

    from leaf.source.registry.layer import merge_layer_declarations

    path = page_dir / "page" / "registry.json"
    declarations = json.loads(path.read_text()) if path.is_file() else {}
    before = deepcopy(
        {
            key: value
            for key, value in load_registry(page_dir).items()
            if key != "$layer"
        }
    )
    merge_layer_declarations(before, deepcopy(declarations))
    after = deepcopy(before)
    mutate(after)
    for key, value in after.items():
        if value == before.get(key):
            continue
        if key.startswith("$") and isinstance(before.get(key), dict):
            members = declarations.setdefault(key, {})
            for member, item in value.items():
                earlier = before[key].get(member)
                if item == earlier:
                    continue
                if isinstance(item, dict) and isinstance(earlier, dict):
                    patch = members.get(member)
                    members[member] = {
                        **(patch if isinstance(patch, dict) else {}),
                        **{k: v for k, v in item.items() if earlier.get(k) != v},
                        **{k: None for k in earlier.keys() - item.keys()},
                    }
                else:
                    members[member] = item
        else:
            declarations[key] = value
    path.parent.mkdir(exist_ok=True)
    if path.is_file():
        path.unlink()
    path.write_text(json.dumps(declarations))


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
# PAGE's Plan section stands in a named group, so a widget a test writes there asks a
# question (`question_sources.widget_groups`); a test opening the section matches
# this.
PLAN_OPENING = '<section id="plan">'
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


def bound_twice(source: str) -> str:
    """Markup binding the data source `source` under two contracts, which no document
    may do (`contract-conflict`)."""
    return (
        f'<lf-diff id="{source}-diff" source="{source}"></lf-diff>'
        f'<lf-text-document id="{source}-text" source="{source}"></lf-text-document>'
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


def check(d):
    """`page check`, in-process."""
    return leaf("page", "check", d)


def refused_on(answer) -> Finding:
    """The one finding a refusal rests on: an exception's (`Refused.findings`), or the
    one an event door's answer carries, as a dict or its raw JSON body."""
    if isinstance(answer, Exception):
        (finding,) = answer.findings
        return finding
    if isinstance(answer, (str, bytes)):
        answer = json.loads(answer)
    (finding,) = answer["findings"]
    return Finding.loads(finding)


def check_findings(d) -> tuple[int, list[Finding]]:
    """`page check`, in-process: its exit status and what it found, as records."""
    report = json.loads(check(d).stdout)
    return report["status"], [Finding.loads(found) for found in report["findings"]]


def package_findings(package) -> tuple[int, list[Finding]]:
    """`package check` via `bin/leaf`: its exit status and what it found, as records."""
    report = json.loads(run_leaf("package", "check", package, check=False).stdout)
    return report["status"], [Finding.loads(found) for found in report["findings"]]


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


def registry_refusal(read: Callable) -> Finding:
    """The one finding the registry refusal raised by calling `read` carries."""
    with pytest.raises(RegistryError) as refused:
        read()
    [finding] = refused.value.findings
    return finding


def command_findings(*args) -> list[Finding]:
    """The findings the refusal of the leaf command `args`, run in process, carries:
    none where the command succeeds."""
    result = leaf(*args, standalone_mode=False)
    if result.exception is None:
        return []
    cause = result.exception.__cause__
    assert isinstance(cause, Refused)
    return list(cause.findings)


def command_notes(*args) -> list[Finding]:
    """What the leaf command `args`, run in process outside a session whose agent
    hears its notes at its next step (`heard_next`), notes beside the result it prints
    (`findings.note`); the command must succeed."""
    result = leaf(*args)
    assert result.exit_code == 0, result.output
    assert heard_next() == [], "the command ran in a session that hears its notes"
    return [Finding.loads(f) for f in json.loads(result.stdout).get("findings", [])]


def session_state(session: str) -> dict:
    """What the server's hooks keep of `session` (`SessionState` in
    server/agents/schemas.ts)."""
    path = cleanup_model.session_file(session, "state@1.json")
    return json.loads(path.read_text()) if path.is_file() else {}


def heard_next() -> list[str]:
    """What Leaf queued for the next step of the agent the test runs as, such as a
    note on a command it ran (`agent_queue.tell`), taken off the queue as the hook
    that prints it takes it."""
    harness = session_harness()
    assert harness is not None
    lines = agent_queue_model.queued(harness.session)
    agent_queue_model.heard(harness.session, lines)
    return lines


def read_page_data(page_dir) -> dict:
    """Every source the page records, judged against the vocabulary a write to it
    takes: the page's layer with its own declarations (`page_data._write_source`)."""
    return data_model.read_data(page_dir, read_page_registry(page_dir).registry)


def declare_data_input(
    page_dir,
    source,
    schema,
    *,
    contract="test-data",
    tag="lf-test-data",
    input_name="data",
    instructions=None,
    activate=True,
):
    """Add one typed widget input and bind it in the mutable source."""
    declaration = {"description": "Test data contract.", "schema": schema}
    if instructions:
        declaration["instructions"] = instructions
    entry = {
        "description": "A test widget with one external-data input.",
        "attributes": {
            "properties": {
                "source": {"type": "string"},
            },
            "required": ["id", "source"],
        },
        "content": "empty",
        "inputs": {input_name: {"contract": contract, "source": "source"}},
    }

    def declare(registry):
        registry["$data"]["contracts"][contract] = declaration
        registry[tag] = entry

    declare_on_page(page_dir, declare)
    source_path = page_dir / "index.html"
    html = source_path.read_text()
    source_path.write_text(
        html.replace(
            "</main>",
            f'<{tag} id="test-data" source="{source}"></{tag}>\n</main>',
        )
    )
    if activate:
        activated = revisioning_model.activate_source(page_dir)
        assert activated.error is None


def stamp_version(d, text="stamped"):
    """Stamp the source as the next version, through `page stamp`'s own path.

    The stamped version is the user-seen baseline: `page check` compares against
    the last one, and an action can only ever be made against one the server
    exposed. Returns the stamp's `version` event."""
    from leaf.records.stamping import cmd_stamp

    return cmd_stamp(d, text)


def answered_pick(page_dir):
    """Open a thread and settle it with a pick of the first option.

    A settling answer rests on its widget and on the ids that widget's detail
    names inside itself, so a version rewriting one of those takes the answer
    back. Nothing shipped exercises both halves: only `lf-suggestion` declares
    `resolves`, and its answer rests on the widget alone. A test of the two
    together declares the attribute it needs on the page it is about to publish,
    which is where the append door reads the vocabulary and the markup that
    admit an action.
    """
    declare_on_page(
        page_dir,
        lambda registry: registry["lf-options"]["attributes"]["properties"].update(
            resolves={"type": "string"}
        ),
    )
    # A question, so a pick answers it; the markup already records that pick, so the
    # answer owes no version of its own and only the thread is left to settle.
    source = page_dir / "index.html"
    source.write_text(
        PICKS_PAGE.replace(
            PICKS_GROUP, '<lf-options id="picks" resolves="which">'
        ).replace(
            '<lf-option id="flag-first" label="Flag first">',
            '<lf-option id="flag-first" label="Flag first" selected>',
        )
    )
    opened = append_carried_log_record(
        page_dir,
        {
            "kind": "comment",
            "id": "which",
            "author": "user",
            "text": "which of these?",
            "anchor": {"element": "picks"},
        },
    )
    stamp_version(page_dir)
    answered = append_command(
        page_dir,
        {
            "kind": "action",
            "author": "user",
            "revision": 1,
            "widget": "picks",
            "verb": "choose",
            "detail": {"value": ["flag-first"]},
            "answered": True,
        },
    )
    return opened, answered


def record_pick_revision(page_dir, rewritten):
    # Rewriting the option they picked retracts the pick: the thing they chose is
    # not the thing on the page any more. Leaving it alone is the other arm.
    note = {
        "kind": "version",
        "author": "agent",
        "version": 2,
        "revision": 2,
        "text": "rewrote the first option" if rewritten else "tidied the prose",
    }
    if rewritten:
        note["restated"] = ["flag-first"]
    append_carried_log_record(page_dir, note)


def stamp(d, text="stamped"):
    """Stamp the fixture's canonical authored source through the CLI."""
    return leaf("page", "stamp", d, "--text", text)


@cache
def _served_state_validator(against: tuple[str, ...]):
    """`server/serving/state.schema.json`, with the `leaf:` schemas it refers to
    (`registry.schema.leaf_resources`), taking any of `against`: `answer`, a
    complete `/api/state` answer, `null`, or one of its definitions by name."""
    from leaf.source.registry.schema import json_validator, with_leaf_resources

    schema = with_leaf_resources(
        json.loads(
            (
                Path(__file__).resolve().parents[1]
                / "server"
                / "serving"
                / "state.schema.json"
            ).read_text()
        )
    )

    def target(name: str) -> dict:
        if name == "null":
            return {"type": "null"}
        pointer = "" if name == "answer" else f"#/$defs/{name}"
        return {"$ref": schema["$id"] + pointer}

    return json_validator(
        {
            "anyOf": [target(name) for name in against],
            "unevaluatedProperties": False,
            "$defs": {"served": schema},
        }
    )


def served_state_error(value, against: str | tuple[str, ...] = "Reading") -> str | None:
    """Where `value` breaks the served state's schema, or None: against a fold's
    `Reading`, a complete `/api/state` answer (`answer`), or any definition or
    definitions named. A channel only Leaf writes, so the tests hold its shape here
    rather than anything validating it in flight."""
    from jsonschema.exceptions import best_match

    names = (against,) if isinstance(against, str) else against
    error = best_match(_served_state_validator(names).iter_errors(value))
    if error is None:
        return None
    return f"{error.json_path}: {error.message[:400]}"


# What each route a test requests through `fetch` may answer, by the end of its path
# (`http_routes.POST_ROUTES` and its gates), so every answer a test reads holds
# the schema the browser and the Worker are typed from.
ROUTE_ANSWERS = {
    r"/api/events": ("EventsResponse",),
    r"/api/drafts": ("DraftsResponse",),
    r"/api/draft": ("DraftWriteResponse", "Refusal"),
    r"/api/event": ("EventResponse", "Refusal"),
    r"/api/samples": ("SampleResponse", "Refusal"),
    r"/api/media": ("MediaResponse", "Refusal"),
    r"/api/files/[^/]+": ("FileSnapshot", "null", "StaleFile", "Refusal"),
}


def route_answer_error(url: str, body: bytes) -> str | None:
    """Where the answer `body` a route under `url` gave breaks its schema, or None
    for a route `ROUTE_ANSWERS` doesn't name."""
    path = urllib.parse.urlsplit(url).path
    for route, against in ROUTE_ANSWERS.items():
        if re.search(route + "$", path):
            return served_state_error(json.loads(body), against)
    return None


def page_state(d):
    events = events_model.read_events(d)
    return served_page.read_served_page(
        read_page(d, events), include_history=True
    ).state


def claim_page(page_dir: Path) -> None:
    """Claim `page_dir` for this process's harness session as `page claim` does
    (`hosting.claim_for_harness`), preparing the harness's delivery first."""
    harness = session_harness()
    assert harness is not None, "no harness session to claim for"
    hosting_model.claim_for_harness(page_dir, harness)


# A program prefix defining `claim_page(page)` for a Codex child process that claims
# without preparing its adapter, as Codex's delivery start does
# (`codex.prepare_codex_delivery`), for tests that choose their own transport or
# exercise a direct wait.
CLAIM_WITHOUT_ADAPTER = """\
from leaf.base.harness import session_harness
from leaf.base.leases import serving_locked
from leaf.records.transaction import PageTransaction
def claim_page(page):
    with serving_locked(page), PageTransaction(page) as transaction:
        transaction.take_claim(session_harness())
"""

# `leaf server start` without the adapter it would start.
SERVE_WITHOUT_ADAPTER = """\
import contextlib
from leaf.base.harness import session_harness
from leaf.base.service import prepare_claim
from leaf.pages import hosting
hosting.preparing_delivery = lambda _harness: contextlib.nullcontext()
def serve_page(page):
    claim = prepare_claim(session_harness(), page)
    return hosting.start_page(page, alongside=True, claim=claim)
"""


def served_thread(browser: dict) -> dict:
    """The threads as the one view `browser` serves reads them."""
    [view] = browser["views"].values()
    return view["thread"]


def served_questions(browser: dict, *, page: bool = False) -> dict:
    """The questions the one view `browser` serves, by the selections
    `standing.collection` makes: the threads' questions, or with `page` the document's.
    The tasks the user's updates open are `served_updates`, and the agent's own
    `served_own_tasks`."""
    [view] = browser["views"].values()
    return collection(
        [item for item in view["questions"] if (item["thread"] is None) == page]
    )


def served_updates(browser: dict) -> list[dict]:
    """The tasks the user's updates open (`workflows.handed_over`), in the one view
    `browser` serves."""
    [view] = browser["views"].values()
    return [item for item in view["tasks"] if item["source"]["kind"] == "update"]


def served_own_tasks(browser: dict) -> list[dict]:
    """The agent's own tasks, open and ended, as the one view `browser` serves them
    (`tasks`)."""
    [view] = browser["views"].values()
    return [item for item in view["tasks"] if item["source"]["kind"] == "task"]


def open_own_tasks(state: dict) -> list[dict]:
    """The own tasks the agent still owes among an agent-facing state's `tasks`, as
    `page state` prints them for the page, a thread or a widget."""
    return [
        item
        for item in state["tasks"]
        if item["source"]["kind"] == "task" and item["state"] != "ended"
    ]


@pytest.fixture
def native_codex_chat(tmp_path):
    """Publish a native chat's validated source through its ordinary prompt hook."""
    from leaf.commands.hooks import cmd_hook

    def create(session_id):
        source = tmp_path / "sessions" / f"{session_id}.jsonl"
        source.parent.mkdir(exist_ok=True)
        source.write_text(
            json.dumps({"type": "session_meta", "payload": {"id": session_id}}) + "\n"
        )
        cmd_hook(
            "codex",
            {
                "hook_event_name": "UserPromptSubmit",
                "session_id": session_id,
                "transcript_path": str(source),
            },
        )
        turn_record = sessions_model.session_record(session_id)
        assert turn_record is not None
        assert turn_record["transcript_path"] == str(source)
        return source

    return create


def _page_records() -> dict:
    """The `state.Record` each page record's file name declares."""
    from leaf.serving.drafts import DRAFTS
    from leaf.serving.reader import READER

    return {
        schema_model.SERVICE_FILE: server_model.SERVICE,
        schema_model.PREVIEW_FILE: service_model.PREVIEW,
        schema_model.READER_FILE: READER,
        schema_model.DRAFTS_FILE: DRAFTS,
    }


def _page_record(path):
    """The `state.Record` a page file's name declares."""
    return _page_records()[path.name]


def stored_file(path):
    """The file holding what the page file `path` names: a page record's own
    (`state.Record.file`), or `path` itself for a file that is no record."""
    record = _page_records().get(path.name)
    return path if record is None else record.file(path)


def acknowledged_through(page_dir):
    """The page's acknowledgement cursor (`transaction.acknowledged`), read off its log."""
    return transaction_model.acknowledged(events_model.read_events(page_dir))


def acknowledge_through(page_dir, seq):
    """Acknowledge the page's input through `seq`, as an ack does."""
    with transaction_model.PageTransaction(page_dir) as page:
        delivery_model.record_ack(page, seq)


def read_record(path):
    """A page's record as Leaf reads it, or None where Leaf reads none."""
    return _page_record(path).read(path)


def write_record(path, value):
    """Write a page's record as its writer in Leaf would, through the `state.Record`
    its file name declares. A service names no runtime and an incarnation no server
    holds unless `value` names them."""
    record = _page_record(path)
    if record is server_model.SERVICE:
        value = {"runtime": {}, "server_id": "gone", **value}
    record.write(path, value)


def record_claim(page, /, harness="claude-code", **fields):
    """Write the canonical claim shape for lifecycle fixtures.

    `harness` is checked against Leaf's own table, so a fixture cannot record a
    name `take_claim` would never write."""
    observed = sessions_model.session_record(fields.get("id", "s1"))
    if observed and not observed["provider"]:
        observed = None
    record = {
        "page": str(page.resolve()),
        "id": "s1",
        "harness": harness_model.HARNESSES[harness].name,
        "pid": os.getpid(),
        "agent": "Claude",
        "cwd": str(Path.cwd()),
        "ts": cleanup_model.now_iso(),
        "turn": observed["turn"] if observed else "turn-1",
        "turn_opened": observed["turn_opened"] if observed else cleanup_model.now_iso(),
        "turn_closed": observed["turn_closed"] if observed else None,
        **fields,
    }
    lifetimes = ("job", "chat", "app_server", "antigravity")
    lifetime = {key: record[key] for key in lifetimes if key in record}
    if not lifetime:
        lifetime = {"pid": record["pid"]}
    session_fields = (*lifetimes, "pid", "turn", "turn_opened", "turn_closed")
    turn = {key: record[key] for key in ("turn", "turn_opened", "turn_closed")}
    session = sessions_model.ensure_session(record["id"], lifetime)
    session = sessions_model.write_session({**session, **turn})
    record = {key: value for key, value in record.items() if key not in session_fields}
    record["generation"] = session["generation"]
    record["acquisition"] = fields.get("acquisition", secrets.token_hex(16))
    service_model.publish_claim(page, record)
    return service_model.page_claim(page)


def bind_task_lifetime_to_worker(page):
    """Keep a synthetic task running after its one-command harness exits.

    The worker stands for the real harness process that survives tool calls. This
    changes only that existing task's lifetime provenance, under its session
    lock: its generation, turn, provider observation, and page acquisition stay
    intact. Recording another claim would create a replacement generation and
    briefly leave the already-running adapter with no pages to own.
    """
    claim = service_model.page_claim(page)
    assert claim is not None
    with cleanup_model.flocked(sessions_model.session_lock_path(claim["id"])):
        record = sessions_model.session_record(claim["id"])
        assert record is not None
        assert record["generation"] == claim["generation"]
        assert record["ended"] is None
        sessions_model.write_session({**record, "owner": {"pid": os.getpid()}})


def release_codex_command(page, host, finished):
    """Complete a held command before its synthetic Codex harness can exit.

    The command must finish its claim transaction while its ancestor is alive.
    The canonical lifetime handoff then keeps that same task running for later
    delivery, before the fixture releases the one-command harness.
    """
    wait_for(
        finished.exists,
        bool,
        failure="the held Codex command did not finish",
    )
    bind_task_lifetime_to_worker(page)
    release_held(host)


def release_held(host):
    """Let an `under_codex` harness held with `finished` exit, by giving its
    shell the line it waits for. The pipe stays open for `communicate`."""
    os.write(host.stdin.fileno(), b"\n")


def live_versions(d):
    return sorted(files_model.version_revisions(events_model.read_events(d)))


def markup_findings(html, registry):
    parser = structure_model.SourceDocument(html)
    return instances_model.markup_findings(parser, registry)


SUGGESTION = """<lf-suggestion id="sug-refill">
  <lf-old><p id="refill-rule">Refill every feeder each morning.</p></lf-old>
  <lf-new><p id="refill-camera">Refill when the camera shows it half-empty.</p></lf-new>
</lf-suggestion>
"""


def before_choice(page, markup):
    """Insert a fixture before the base page's titled choice."""
    start = '<lf-group id="plan-choice-decision" label="Which plan should lead?">'
    return page.replace(start, markup + start)


def suggest(page_dir, markup=SUGGESTION):
    """Write and publish v1 carrying a suggestion to check against."""
    (page_dir / "index.html").write_text(before_choice(PAGE, markup))
    stamp_version(page_dir)


def decide(page_dir, outcome, widget="sug-refill"):
    append_command(
        page_dir,
        {
            "kind": "action",
            "author": "user",
            "revision": files_model.latest_revision(page_dir),
            "widget": widget,
            "verb": "decide",
            "detail": {"outcome": outcome},
            # A suggestion with a decision in force says its question is answered.
            "answered": True,
        },
    )


def _decided(page_dir, words):
    """v1 carrying a draft the user has since rewritten, and the log that
    says so. Whatever v2 does about it, `page check` is what has to notice."""
    (page_dir / "index.html").write_text(
        PAGE.replace(
            "<h2>Plan</h2>",
            f'<h2>Plan</h2><lf-draft id="d1"><pre>{words}</pre></lf-draft>',
        )
    )
    stamp_version(page_dir)
    append_command(
        page_dir,
        {
            "kind": "action",
            "author": "user",
            "revision": files_model.latest_revision(page_dir),
            "widget": "d1",
            "verb": "edit",
            "detail": {"value": "Cut the flag; backfill first."},
            "answered": True,
        },
    )
    return lambda words, attrs="": (page_dir / "index.html").write_text(
        PAGE.replace(
            "<h2>Plan</h2>",
            f'<h2>Plan</h2><lf-draft id="d1"{attrs}><pre>{words}</pre></lf-draft>',
        )
    )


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


def _report(page_dir, *args):
    """Report as a worker, with the posted event on stdout for the caller to read."""
    return leaf("page", "report", page_dir, *args)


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


X = ("card-x", "", "Guard the delete")
Y = ("card-y", "", "Wire the importer")
OPTIONS = """<lf-group id="g1-decision" label="Which migration should lead?">
  <h3 id="g1-decision-h">Which migration should lead?</h3>
  <lf-options id="g1">
    <lf-option id="o-shim" label="Shim it"{a}><strong>Shim it</strong> {shim}</lf-option>
    <lf-option id="o-stage" label="Migrate in stages"{b}><strong>Migrate in stages</strong> {stage}</lf-option>
  </lf-options>
</lf-group>"""


def thread_records(page_dir, name: str) -> list[str]:
    """The logged records that change the history of the thread `name` reaches, in
    log order: the join a delivery reads to say which threads an event lands in
    (`thread_context.thread_memberships`)."""
    events = events_model.read_events(page_dir)
    names = thread_context_model.thread_names(events)
    memberships = thread_context_model.thread_memberships(
        events,
        names,
        thread_context_model.thread_widgets(
            thread_context_model.thread_structure(events), names
        ),
        active_enclosing(page_dir),
    )
    thread = names[name]
    return [event["id"] for event in events if thread in memberships[event["id"]]]


def state_json(d, *extra: str):
    result = leaf("page", "state", d, *extra)
    assert result.exit_code == 0, result.output
    return json.loads(result.output)


def questions_on_user(state):
    """Widget questions on the user's list, Questions, retaining source and prompt
    identity: each row joined to the question in `questions` it names."""
    records = {item["id"]: item for item in state["questions"]}
    return [
        {
            "id": row["id"],
            "tag": records[row["id"]]["source"]["tag"],
            "widget": records[row["id"]]["source"]["id"],
            "widget_tag": records[row["id"]]["source"]["tag"],
            "thread": row["thread"],
        }
        for row in state["work_lists"]["questions"]
        if row["kind"] == "question"
        and records[row["id"]]["source"]["kind"] == "widget"
    ]


def owed(state):
    """The answers one agent-facing state still owes, each the workflow of the input
    its task names, with the task's id as `task` and the owed `answer`.

    `activity.answers` names each by its task's id beside its answer, so this
    is the join an agent makes to reach where a move stands or its subject.
    """
    records = {item["id"]: item for item in state["tasks"]}
    by_input = {item["input"]: item for item in state["workflows"]}
    return [
        {
            **by_input[records[entry["id"]]["source"]["id"]],
            "task": entry["id"],
            "answer": entry["answer"],
        }
        for entry in state["activity"]["answers"]
    ]


def activity_reading(page_dir, now: str | None = None) -> dict:
    """The page's activity as the server folds it (`activity.canonical_activity`), each
    answer owed (`answers`) whole: the workflow of its update with the task's id
    and the answer, where the served state lists the task ids alone and `page state`
    prints each id beside its answer."""
    events = events_model.read_events(page_dir)
    return read_page(page_dir, events, now=now).work.activity


def owed_answers(page_dir):
    """The answers the page's agent owes (`activity.answers`), as the hooks and
    `leaf page close` read them: each the workflow of the input its task names, with
    the task's id as `task` and the owed `answer`."""

    return read_work(page_dir, events_model.read_events(page_dir)).answers


# A question and the accept that answers it, written as a stored log holds them:
# ids of their own and the `meaning` admission stamped on the action. For a test
# that needs an answered thread in a page directory and is about something else —
# what a floored widget retracts, what a second verb joins — so the pair is
# premise rather than subject. A test whose subject is the settlement states its
# page and its log instead, and lets the door derive the meaning.
COMMENT = {"kind": "comment", "id": "c1", "author": "user", "text": "cameras are flaky"}
ACCEPT = {
    "kind": "action",
    "author": "user",
    "revision": 1,
    "widget": "sug-a",
    "verb": "decide",
    "detail": {"outcome": "accept"},
    "answered": True,
    "meaning": {
        "scope": "page",
        "unit": "sug-a",
        "depends": ["sug-a"],
        "answer": "c1",
    },
}


def assert_revendor_serializes_writer(page_dir, monkeypatch, kind, write):
    """Hold one admitted writer at append and prove re-vendor cannot pass it.

    Re-vendoring waits for the admitted writer, then commits the incoming
    vocabulary while retaining that event. Release the writer before
    joining either worker, including when an assertion fails."""
    entering = threading.Event()
    resume = threading.Event()
    original_append_records = transaction_model.PageTransaction._append_records

    def held_append_records(page, records):
        if records[0]["kind"] == kind:
            entering.set()
            assert resume.wait(timeout=STATED_TIMEOUT), (
                "re-vendor never observed the writer"
            )
        return original_append_records(page, records)

    def init_result():
        try:
            vendoring_model.cmd_init(page_dir, selected=(*page_packages(), "./.leaf"))
        except Refused as error:
            return str(error)
        return None

    monkeypatch.setattr(
        transaction_model.PageTransaction, "_append_records", held_append_records
    )
    # The held writer keeps whichever page locks it took until it resumes, so a
    # re-vendor found waiting on one of them is waiting on the writer.
    waiting = lock_contention(
        monkeypatch, page_dir, page_dir / cleanup_model.EVENTS_FILE, by="re-vendor_0"
    )
    with (
        ThreadPoolExecutor(max_workers=1) as writer,
        ThreadPoolExecutor(max_workers=1, thread_name_prefix="re-vendor") as init,
    ):
        try:
            writing = writer.submit(write)
            wait_for(
                entering.is_set,
                bool,
                failure=f"{kind} never passed old-layer validation",
            )
            vendoring = init.submit(init_result)
            # Either the re-vendor waits on the writer's lock, or, written without
            # serialization, it finishes with the writer still held.
            wait_for(
                lambda: waiting.is_set() or vendoring.done(),
                bool,
                failure="re-vendor neither waited on the writer nor finished",
            )
            passed_writer = not waiting.is_set()
        finally:
            resume.set()
        written = writing.result(timeout=STATED_TIMEOUT)
        refusal = vendoring.result(timeout=STATED_TIMEOUT)

    assert not passed_writer, f"re-vendor passed a validated {kind} writer"
    assert refusal is None
    return written, refusal


def _mutated_registry_check(page_dir, mutate):
    declare_on_page(page_dir, mutate)
    return check_findings(page_dir)


def _report_body_record(registry):
    registry["lf-test-task"]["verbs"]["status"]["record"] = {"kind": "body"}


def _report_position_record(registry):
    registry["lf-test-task"]["verbs"]["status"]["record"] = {
        "kind": "position",
        "within": "lf-column",
    }


def _report_no_record(registry):
    del registry["lf-test-task"]["verbs"]["status"]["record"]


def _report_undeclared_attr(registry):
    registry["lf-test-task"]["verbs"]["status"]["record"]["attr"] = "phase"


def _report_authored_detail(registry):
    registry["lf-test-task"]["verbs"]["status"]["detail"] = {
        "type": "object",
        "additionalProperties": False,
    }


def _report_without_module(registry):
    registry["lf-test-bare"] = {
        **deepcopy(registry["lf-test-task"]),
        "example": '<lf-test-bare id="bare"></lf-test-bare>',
    }


def _user_verb_text(registry):
    registry["lf-options"]["verbs"]["choose"]["text"] = True


def _agent_verb_answers(registry):
    choose = registry["lf-options"]["verbs"]["choose"]
    del choose["words"]
    choose["writer"] = "agent"


def _body_record_with_prose(registry):
    registry["lf-draft"]["content"] = "markup"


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


@pytest.fixture
def trial_page(tmp_path, monkeypatch):
    """A published page whose vocabulary a project layer widened with the trial
    family. Declared in `.leaf/` and vendored by `page init` — the door the shipped
    suggestion comes through too, so what the licensing does here is what a project
    gets rather than what a fixture arranged."""
    monkeypatch.chdir(tmp_path)
    trial_family(tmp_path)
    page = tmp_path / "page"
    initialized = leaf("page", "init", "--package", "./.leaf", page)
    assert initialized.exit_code == 0, initialized.output
    (page / "index.html").write_text(trial_version(TRIAL_CACHE, TRIAL_LOG, PILOT_PURGE))
    assert check(page).exit_code == 0, check(page).output
    stamp_version(page)
    return page


def styled(css, body='<svg width="10" height="10"></svg>'):
    """PAGE with `css` as its own stylesheet and `body` after the first heading."""
    return PAGE.replace("</head>", f"<style>{css}</style></head>").replace(
        "<h2>Plan</h2>", f"<h2>Plan</h2>{body}"
    )


# The key is the machine's and minted on the first serve; fixed here so a test
# can build a URL for a server it did not start.
TOKEN = "test-page-key"


def break_state(monkeypatch):
    """Have the server fail to read any page's state, as where a fold of its log raises."""

    def unreadable(*_args, **_kwargs):
        raise RuntimeError("the page's state can't be read")

    monkeypatch.setattr(served_page, "read_served_page", unreadable)


@pytest.fixture
def server(page_dir):
    """A real HTTP server over the page directory, on an ephemeral port."""
    temporary = hosting_model.TemporaryPageServer(page_dir, token=TOKEN).start()
    yield temporary.origin
    temporary.close()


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


def fetch(url, data=None, token=TOKEN, headers=None):
    """A request arriving the way a user's does: the key in the query, and a
    cookie jar to carry it onward. The live root and the runtime's later query-less
    requests are authorized by the cookie that first keyed arrival set. Pass token=None
    for the user who never had the link; headers carry route-specific metadata, and a
    body says it is JSON, as the runtime's do, unless they give it another type."""
    if token:
        url += ("&" if "?" in url else "?") + urllib.parse.urlencode({"t": token})
    opener = urllib.request.build_opener(
        urllib.request.HTTPCookieProcessor(http.cookiejar.CookieJar())
    )
    try:
        request_headers = dict(headers or {})
        if data is not None:
            request_headers.setdefault("Content-Type", "application/json")
        request = urllib.request.Request(url, data=data, headers=request_headers)
        with opener.open(request) as res:
            status, body = res.status, res.read()
    except urllib.error.HTTPError as e:
        status, body = e.code, e.read()
    if error := route_answer_error(url, body):
        raise AssertionError(f"{url} answered {status} outside its schema: {error}")
    return status, body


# The schema each event of a page's news stream holds, by the event's name.
NEWS_EVENTS = {"news": "NewsEvent", "pages": "PagesEvent"}


@contextmanager
def news_stream(url, *, pages=False, token=TOKEN, headers=None):
    """A page's news stream (`serving/news.py`) under the server at `url`, held open as
    a tab holds it: an iterator of its events as `(name, data)`, each checked against
    its schema, which ends when the server ends the stream. Pass `pages` to follow
    the other live pages too, as a tab with a reader of them does."""
    query = {"t": token} if token else {}
    if pages:
        query["pages"] = "1"
    opener = urllib.request.build_opener(
        urllib.request.HTTPCookieProcessor(http.cookiejar.CookieJar())
    )
    request = urllib.request.Request(
        f"{url}/api/news?{urllib.parse.urlencode(query)}", headers=headers or {}
    )

    def events(response):
        # Its comment lines keep the read from timing out, so a missing event is
        # bounded here.
        deadline = time.monotonic() + STATED_TIMEOUT
        name, data = None, []
        for raw in response:
            assert time.monotonic() < deadline, "the news stream said nothing new"
            line = raw.decode().rstrip("\r\n")
            if line.startswith("event:"):
                name = line.removeprefix("event:").strip()
            elif line.startswith("data:"):
                data.append(line.removeprefix("data:").removeprefix(" "))
            elif not line and data:
                said = json.loads("\n".join(data))
                against = NEWS_EVENTS.get(name or "")
                assert against, f"the news stream sent an event named {name!r}"
                if error := served_state_error(said, against):
                    raise AssertionError(f"a {name} event broke its schema: {error}")
                yield name, said
                deadline = time.monotonic() + STATED_TIMEOUT
                name, data = None, []

    with opener.open(request, timeout=STATED_TIMEOUT) as response:
        yield events(response)


def news(url, *, pages=False, token=TOKEN) -> dict:
    """What a page's news stream opens with, by event name: `news`, and `pages` where
    `pages` asks for it (`news_stream`)."""
    said = {}
    with news_stream(url, pages=pages, token=token) as events:
        for name, data in events:
            said[name] = data
            if len(said) == 1 + pages:
                return said
    raise AssertionError(f"the news stream ended having said only {sorted(said)}")


HELD_LEASES = []


def fixture_service(
    directory, port: int, lifetime: str = "persistent", server_id="fixture-server"
) -> dict:
    """Record the service of a server on `port`, as it records its own, naming this Leaf
    as the one serving it. An empty `server_id` is a page whose server has ended."""
    service = {
        "host": "127.0.0.1",
        "bind": "127.0.0.1",
        "port": port,
        "enabled": True,
        "lifetime": lifetime,
        "runtime": {
            "path": str(cleanup_model.PLUGIN_ROOT),
            "protocol": cleanup_model.kernel_protocol(),
        }
        | layer_model.running_leaf(),
        "server_id": server_id,
    }
    write_record(directory / "service.json", service)
    return service


def serving(directory, port: int, lifetime: str = "persistent") -> None:
    """Hold the serving incarnation lease of a live `server run`, taken as it takes it."""
    directory.mkdir(parents=True, exist_ok=True)
    service = fixture_service(directory, port, lifetime)
    lease = leases_model.take_lease(directory / "server.lock")
    assert lease is not None
    lease.truncate(0)
    lease.write(service["server_id"].encode())
    lease.flush()
    HELD_LEASES.append(lease)


def serve_page(directory):
    """Start the page's server for this process's session, as `leaf server start` does."""
    harness = harness_model.session_harness()
    assert harness is not None
    return hosting_model.start_page(
        directory,
        alongside=True,
        claim=service_model.prepare_claim(harness, directory),
    )


def serve_held(directory, host: str | None = None) -> str:
    """Serve a page for whichever session its claim names, and return its URL."""
    server_model.write_service(
        directory,
        {
            "port": 0,
            **server_model.page_access(directory, host),
            "enabled": True,
            "lifetime": "persistent",
            "runtime": {},
            "server_id": "",
        },
    )
    holder = harness_model.claim_harness(service_model.page_claim(directory))
    url = hosting_model.revive(directory, holder)
    assert url is not None
    return url


def clock_moves_on() -> None:
    """Wait for Leaf's clock to pass the moment it reads now, so that what is stamped
    next is later."""
    now = cleanup_model.now_iso()
    while cleanup_model.now_iso() == now:
        time.sleep(0.001)


def harness_says(status, *, pid=None, ago=0):
    """Write session `s1`'s record in Claude Code's own registry, as Claude Code does
    when its status moves to `status`, `ago` seconds before now."""
    pid = pid or os.getpid()
    registry = claude_code_model.claude_code_sessions()
    registry.mkdir(parents=True, exist_ok=True)
    cleanup_model.write_json(
        registry / f"{pid}.json",
        {
            "pid": pid,
            "sessionId": "s1",
            "status": status,
            "statusUpdatedAt": int((time.time() - ago) * 1000),
        },
    )


def available_loopback_port() -> int:
    with socket.socket() as probe:
        probe.bind(("127.0.0.1", 0))
        return probe.getsockname()[1]


_HELD_SELECTION = """
import sys
from pathlib import Path

from leaf.commands import session
from leaf.__main__ import main

transaction = session.PageTransaction
marker, page = Path(sys.argv[1]), Path(sys.argv[2]).resolve()


def selected(page_dir, *args, **options):
    if Path(page_dir).resolve() == page:
        session.PageTransaction = transaction
        marker.write_text("selected", encoding="utf-8")
        sys.stdin.readline()
    return transaction(page_dir, *args, **options)


session.PageTransaction = selected
sys.argv = ["leaf", *sys.argv[3:]]
main()
"""


def held_selection(marker: Path, page: Path, *args: str) -> list[str]:
    """`leaf ARGS` as a child whose watch holds after it selects `page` and before
    it reads that page under its lease: it writes `marker` there, and goes on once a
    line reaches its stdin. A watch's first transaction on a page is that read
    (`session.Watch.tick`), so whatever the test does meanwhile, such as
    transferring the claim, wins the race the lease must then decline."""
    return [sys.executable, "-c", _HELD_SELECTION, str(marker), str(page), *args]


@pytest.fixture(autouse=True)
def _no_page_outlives_its_test(tmp_path, isolated_session):
    """Nothing the suite put up is still up when the test that put it there ends.

    The suite's own pretend servers go first. They do not run the cooperative
    service watcher, so their leases are released before the real-server sweep.

    Then every page under the directories a test can write to. A server `server
    start` or a revival puts up is spawned into a session of its own, so no Popen
    handle reaches it and `leaf server stop` is the door; and the sweep walks for
    them rather than reading a list the tests append to, since the serve nobody
    remembered is the one this is here for.

    Both roots are the run's own: `tmp_path`, and the state home as
    `isolated_session`'s value. Read from the environment here instead, at setup
    or after the yield, the root is the developer's `~/.local/state/leaf`, and
    this sweep stopped every server running there (tests/AGENTS.md, "Processes and
    servers")."""
    yield
    retire_test_services(tmp_path, isolated_session)


@pytest.fixture(autouse=True)
def _hook_bounds_take_the_suites_deadline(monkeypatch):
    """A hook bounds the work it does by its harness's timeout: a page server's
    start and the inline handover after it share `hook_transport.CONFIRM_WITHIN`,
    10 s from the hook's start. A start takes about 1 s on an idle host and over
    5 s on a loaded runner, so in process the bound takes `STATED_TIMEOUT`, and a
    test whose subject is the bound sets its own (tests/AGENTS.md, "Results do not
    depend on execution speed")."""
    monkeypatch.setattr(hook_transport_model, "CONFIRM_WITHIN", STATED_TIMEOUT)


@pytest.fixture(autouse=True)
def _each_test_composes_its_own_layers(monkeypatch):
    """Each test composes the layers its pages select afresh, as a new process does.

    A process holds the layer of each selection of shared package roots for its life
    (`layer._held`), and a test may rewrite a package at a path an earlier test's
    package held, so each test holds its own."""
    monkeypatch.setattr(layer_model, "_shared", layer_model._Layers())


def retire_bridge(lock):
    """End the bridge holding `lock` once it has published its address."""
    from leaf.base.bridge import ADDRESS

    candidates = (
        ADDRESS.file(lock.with_suffix(".json")),
        lock.with_name(f"{lock.stem}@1.json"),
    )
    record = wait_for(
        lambda: next(
            (r for path in candidates if (r := files_model.read_json(path))),
            None,
        ),
        bool,
        failure="a started bridge never published its address",
    )
    os.kill(record["pid"], signal.SIGTERM)
    wait_for(
        lambda: leases_model.lock_is_held(lock),
        lambda held: not held,
        failure="a bridge outlived its test",
    )


def retire_test_services(tmp_path, isolated_session):
    """End the test's harnesses before removing their coordination files.

    Detached adapters hold session leases outside any subprocess group. Their
    lifecycle must end while its state directory still exists, so they can
    retire normally rather than retry a deleted startup lock forever.
    In-process title workers finish before the test’s isolated state goes away.
    """
    while HELD_LEASES:
        leases_model.release_lease(HELD_LEASES.pop())
    sessions = [
        record["id"]
        for path in sessions_model.SESSION.glob(
            isolated_session / "sessions", f"*.{sessions_model.SESSION_SUFFIX}"
        )
        if (record := sessions_model.SESSION.read(path)) is not None
    ]

    def answer_completions():
        # No hooks module or Pi extension runs for a test's session, so a title
        # worker's completion would wait out its whole deadline; answer each as a
        # failed call, as the module or extension reports one.
        for session_id in sessions:
            for asked in completions_model.pending(session_id):
                completions_model.replied(
                    session_id,
                    {"basis": {"completion": asked["id"]}, "failed": "test ended"},
                )

    answer_completions()
    for session_id in sessions:
        sessions_model.end_session(session_id)
    # A Claude Code hook leaves Leaf's bridge running while its session lives.
    for lock in (isolated_session / "bridge").glob("*.lock"):
        if leases_model.lock_is_held(lock):
            retire_bridge(lock)
    for root in (tmp_path, isolated_session):
        for lease in root.rglob("server.lock"):
            if server_model.running_server(lease.parent) or any(
                leases_model.lock_is_held(lease.with_name(name))
                for name in ("server.lock", "serving.lock")
            ):
                hosting_model.cmd_stop(lease.parent)
    wait_for(
        lambda: [
            path.name
            for path in (isolated_session / "sessions").glob("*.adapter")
            if leases_model.lock_is_held(path)
        ],
        lambda held: not held,
        failure="a detached adapter outlived its test's ended sessions",
    )
    # Servers have stopped accepting input, so no new title request can start.
    # The worker reports under the page lock even when its generator fails.
    # A worker can still ask for its completion after the answers above, so
    # teardown answers until each worker ends.
    deadline = time.monotonic() + STATED_TIMEOUT
    for worker in threading.enumerate():
        if worker.name == "leaf-thread-title":
            while worker.is_alive() and time.monotonic() < deadline:
                answer_completions()
                worker.join(timeout=POLL_INTERVAL)
            assert not worker.is_alive(), "a title worker outlived its test's page"


@contextmanager
def fresh_process():
    """What a newly started process holds of every page: nothing (`page_memory`)."""
    kept = page_memory_model._memories
    page_memory_model._memories = page_memory_model.PageMemories()
    try:
        yield
    finally:
        page_memory_model._memories = kept


def page_publisher(page_dir, server_id="fixture-server"):
    """The publisher a server of `page_dir` runs, at the address the page's service
    record gives, or at a stand-in where the page has none."""
    service = server_model.read_service(page_dir)
    host, port = (service["host"], service["port"]) if service else ("127.0.0.1", 1)
    url = server_model.page_url(page_dir, host, port, server_model.host_key())
    return publisher_model.PageListingPublisher(page_dir, server_id, url)


def neighbour_page(directory, title=None, dead=False, stamped=True, port=59999):
    """A page with desired service state and, unless dead, a live lease."""
    directory.mkdir(parents=True)
    (directory / "revisions").mkdir()
    head = f"<title>{title}</title>" if title else ""
    html = (
        f"<!doctype html><html><head>{head}</head>"
        "<body><main><p>words</p></main></body></html>"
    )
    (directory / "index.html").write_text(html)
    initialized = leaf("page", "init", directory)
    assert initialized.exit_code == 0, initialized.output
    write_revision(directory, 1, html.encode())
    # A neighbour waiting on its user.
    declare(directory)
    if stamped:
        append_carried_log_record(
            directory,
            {
                "kind": "version",
                "author": "agent",
                "version": 1,
                "revision": 1,
                "text": "t",
            },
        )
    if dead:
        fixture_service(directory, port)
    else:
        serving(directory, port)
    page_publisher(directory).refresh()
    return server_model.page_url(directory, "127.0.0.1", port, server_model.host_key())


def write_handover(page_dir):
    """Write a `handover` directly, for a test whose subject is how one behaves
    (handing over saved source or clearing starts)."""
    with transaction_model.PageTransaction(page_dir) as page:
        return hand_over(page)


def drop_claim(page_dir):
    """Drop `page_dir`'s claim directly, past `leaf page close`'s refusal over
    unanswered moves, for a test whose subject is what an unclaimed page does."""
    from leaf.base.claims import claim_path, remove_claim

    remove_claim(claim_path(page_dir))


def handed_over(page_dir):
    """The agent's newest handover as the page's log holds it (`activity.handover`)."""
    from leaf.records.activity import handover

    return handover(events_model.read_events(page_dir))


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


def declare_work(page_dir, line, *, item=None, ts=None, **voice):
    """Seed the agent's work in hand as the log holds it, for a test of how a page
    reads it: a `start` on `item`, or on the page's own task, which this opens when
    the page has none, dated `ts` (now by default) and spoken in `voice` (`agent`,
    `session`, `turn`), naming the turn its session acts in where `voice` names
    none, as `tasks.start_event` does. Raw, so a test can date it in the past;
    `working` is the command an agent runs."""
    from leaf.records.tasks import TaskReading, start_event

    if item is None:
        item = (
            next(
                (
                    task["id"]
                    for task in TaskReading(
                        events_model.read_events(page_dir)
                    ).open_own_tasks
                    if task["source"]["subject"] == {"kind": "page"}
                ),
                None,
            )
            or append_carried_log_record(
                page_dir,
                {
                    "kind": "task",
                    "author": "agent",
                    "subject": {"kind": "page"},
                    "title": "Work on the page",
                    **({"ts": ts} if ts else {}),
                },
            )["id"]
        )
    return append_carried_log_record(
        page_dir,
        {**start_event(item, line, voice), **voice, **({"ts": ts} if ts else {})},
    )


def end_work(page_dir):
    """End every open task on the page as a whole, `declare_work`'s and `working`'s,
    so nothing the agent opened for itself is in hand any more."""
    from leaf.records.tasks import TaskReading

    for task in TaskReading(events_model.read_events(page_dir)).open_own_tasks:
        if task["source"]["subject"] == {"kind": "page"}:
            append_carried_log_record(
                page_dir,
                {
                    "kind": "task_status",
                    "author": "agent",
                    "item": task["id"],
                    "state": "done",
                },
            )


def end_work_on(page_dir, subject):
    """End the open tasks on the thread or widget `subject` names, done."""
    from leaf.records.tasks import TaskReading
    from leaf.records.work import page_subject

    named = page_subject(page_dir, events_model.read_events(page_dir), subject)
    for task in TaskReading(events_model.read_events(page_dir)).open_own_tasks:
        if task["source"]["subject"] == named:
            ended = leaf("task", "status", page_dir, task["id"], "done")
            assert ended.exit_code == 0, ended.output


def newest_move(page_dir, widget):
    """The id of the user's newest move on `widget`, the item a start on it names."""
    return next(
        event["id"]
        for event in reversed(events_model.read_events(page_dir))
        if event["kind"] == "action"
        and event["author"] == "user"
        and event["widget"] == widget
    )


def _start(page_dir, item, line):
    """`leaf task status ... running`: take a move or task in hand with the status's line."""
    return leaf("task", "status", page_dir, item, "running", "--text", line)


def working(page_dir, line, subject="page"):
    """Show work no move asked for: open a task on `subject` (the page, unless a
    thread or widget is named) and start it with `line`, as an agent does. Reuses the
    page's open task on that subject, so a test can say what it does next. Returns the
    start's record."""
    from leaf.log import event_log as log_model
    from leaf.records.tasks import TaskReading
    from leaf.records.work import page_subject

    named = (
        {"kind": "page"}
        if subject == "page"
        else page_subject(page_dir, log_model.read_events(page_dir), subject)
    )
    task = next(
        (
            task
            for task in TaskReading(log_model.read_events(page_dir)).open_own_tasks
            if task["source"]["subject"] == named
        ),
        None,
    )
    if task is None:
        opened = leaf("task", "create", page_dir, subject, "--title", line[:80])
        assert opened.exit_code == 0, opened.output
        task = json.loads(opened.output.splitlines()[-1])
    started = _start(page_dir, task["id"], line)
    assert started.exit_code == 0, started.output
    return json.loads(started.output.splitlines()[-1])


@pytest.fixture
def comment_once_served():
    """Post a user comment as soon as a server answers for the page, so a wait
    that had to revive one has something to return on: the revival is the fact
    under test and the comment is only what ends the wait.

    A wait ends on someone speaking or on the leaf ending, and this owes the test
    one of the two. With neither, `cmd_wait` holds forever and the run has to be
    killed — which is how a revived server got stranded, the kill reaching
    neither the wait's own stop nor a page that had declined the claim."""
    stopped = threading.Event()
    posting = []

    def watch(page_dir):
        deadline = time.monotonic() + STATED_TIMEOUT

        def post():
            while not stopped.wait(POLL_INTERVAL):
                if server_model.running_server(page_dir):
                    append_carried_log_record(
                        page_dir, {"kind": "comment", "author": "user", "text": "hi"}
                    )
                    return
                if time.monotonic() > deadline:
                    drop_claim(page_dir)
                    return

        thread = threading.Thread(target=post, daemon=True)
        thread.start()
        posting.append(thread)

    yield watch
    stopped.set()
    for thread in posting:
        thread.join(timeout=STATED_TIMEOUT)


def entered_contexts(harness, event_ids) -> list[str]:
    """What a harness's record shows entered the model's context where the inputs
    `event_ids` did (`Harness.entered_context`): one inline handover of them, from the
    pages its session holds."""
    events = [{"id": event_id} for event_id in sorted(event_ids)]
    batches = [
        {"page": str(page), "events": events}
        for page in transaction_model.held_pages(harness.session)
    ]
    return [delivery_model.inline_context({"id": "0" * 16, "batches": batches})]


class ContextRecord:
    """Claude Code's transcript, as tests stand it in (`Harness.entered_context`):
    every inline handover a hook printed reached the model's context, except the turns a
    test has `dropped`, as Escape during a prompt hook drops them."""

    def __init__(self):
        self.dropped: set[str] = set()

    def entered(self, harness) -> set[str]:
        from leaf.agents.delivery import select_pickups
        from leaf.base.event_reader import read_events

        return {
            event_id
            for page in transaction_model.held_pages(harness.session)
            for pickup in select_pickups(read_events(page), phase="opened")
            if pickup["session"] == harness.session
            for event_id in pickup["events"]
            if pickup["turn"] not in self.dropped
        }


@pytest.fixture
def context_record(monkeypatch):
    record = ContextRecord()
    monkeypatch.setattr(
        claude_code_model.ClaudeCodeHarness,
        "entered_context",
        lambda harness, payload, marker: entered_contexts(
            harness, record.entered(harness)
        ),
    )
    return record


@pytest.fixture
def claimed(request, page_dir, monkeypatch, context_record):
    """A page claimed by session s1, the way Claude Code's environment claims one:
    it puts the session id and its pid into every Bash tool call. Under `held_by_pi`,
    the way Pi's does."""
    if getattr(request, "param", "claude-code") == "pi":
        for name in harness_model.IDENTITY_VARIABLES:
            monkeypatch.delenv(name, raising=False)
        monkeypatch.delenv("LEAF_PI_WATCH", raising=False)
        monkeypatch.setenv("PI_SESSION_ID", "s1")
        monkeypatch.setenv("LEAF_PI_PID", str(os.getpid()))
    else:
        monkeypatch.setenv("CLAUDE_CODE_SESSION_ID", "s1")
        monkeypatch.setenv("CLAUDE_PID", str(os.getpid()))
    claim_page(page_dir)
    return page_dir


# Has `claimed` be a page a `pi --print` session holds. No watch follows its turns and
# its Stop hook goes on with the turn, so a Stop holds the turn over what the agent owes
# and hands over the input pending as it ends. Claude Code's Stop only closes the turn.
held_by_pi = pytest.mark.parametrize("claimed", ["pi"], indirect=True)


@pytest.fixture
def interactive(monkeypatch):
    """Claude Code at its terminal, where a watch follows each turn and gives input
    that arrives as the turn ends a turn of its own. This process, the CLAUDE_PID
    `claimed` names, reads as launched that way, which is what says so
    (`ClaudeCodeHarness.watches_between_turns`); other processes read as they run."""
    launched = claude_code_model.process_argv
    monkeypatch.setattr(
        claude_code_model,
        "process_argv",
        lambda pid: ["claude"] if pid == os.getpid() else launched(pid),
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
import os
import sys
from pathlib import Path
from leaf.base.state import write_json

# The queue command is all this models; the App Server a page server starts to
# name a thread is not here.
if sys.argv[1] == "app-server":
    sys.exit(1)
if os.environ.get("PREVIEW_QUEUE_AVAILABLE", "True") == "False":
    print("queue unsupported", file=sys.stderr)
    sys.exit(1)
if sys.argv[1:] != ["queue", "--help"]:
    write_json(Path(os.environ["PREVIEW_QUEUE_RECORD"]), sys.argv[1:])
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


@pytest.fixture
def codex_claimed_page(tmp_path, under_codex, codex_env):
    """A Codex-owned server before delivery starts, for adapter lifecycle tests.

    Public handoff connects delivery too. These tests choose their own transport
    or exercise a direct wait, so setup takes the lower-level claim and serve.
    """
    page = tmp_path / "codex-page"
    env = codex_env | {"CODEX_THREAD_ID": "codex-thread"}

    # Uncaptured, so `check=True` reports something: a CalledProcessError over
    # captured streams names the command and the exit status and takes leaf's
    # own message down with it, and nothing here reads either stream. Left to
    # pytest, the message is in the failure it belongs to.
    subprocess.run([*LEAF_COMMAND, "page", "init", page], env=env, check=True)
    (page / "index.html").write_text(PAGE, encoding="utf-8")
    # Under the fake codex so the service child's claim walk finds it. The chain
    # from that claim up to the codex program is therefore intact.
    # Captured because the URL is read back; the status is asserted here with
    # both streams in the message, rather than left to a CalledProcessError
    # that would take leaf's own account down with it.
    program = (
        SERVE_WITHOUT_ADAPTER
        + """
import json, sys
from pathlib import Path
print(json.dumps({"url": serve_page(Path(sys.argv[1]))}))
"""
    )
    finished = tmp_path / "page-host-finished"
    started = under_codex(
        shlex.join([sys.executable, "-c", program, str(page)]),
        env,
        finished=finished,
        stdout=subprocess.PIPE,
        stderr=subprocess.PIPE,
        text=True,
    )
    release_codex_command(page, started, finished)
    out, err = started.communicate(timeout=STATED_TIMEOUT)
    assert started.returncode == 0, f"{out}{err}"
    assert json.loads(out)["url"].startswith("http://127.0.0.1:")
    wait_for(
        lambda: events_model.read_events(page),
        bool,
        failure="the server never recorded the page's first revision",
    )
    return page


@pytest.fixture
def session_process(spawn):
    """A process for a session to be, so a test can end that session on purpose
    without ending its own.

    It reads a pipe this worker holds, and so ends when the worker does however
    the worker ends: the write end closing is EOF, and a killed run would
    otherwise leave both this and the server watching it running. The test releases
    it by closing the pipe. A process that waits for a file the test has yet to
    write, or polls in a loop, outlives a worker that dies or burns CPU while it
    waits. To check a new held process, make the test fail right after starting it,
    then confirm with `pgrep -fl <tmp_path>` that nothing it started still runs."""
    return lambda: spawn(
        [sys.executable, "-c", "import sys; sys.stdin.read()"], stdin=subprocess.PIPE
    )


@pytest.fixture
def managed_server(spawn):
    """A server whose lifetime is a session the test can end on purpose. Claude
    Code's door, because that harness states its session's pid outright and the
    test wants a process of its own in that role; which harness claimed the page is
    nothing to the watcher that reads the claim."""

    def start(page_dir, session_id, session_pid):
        record_claim(page_dir, id=session_id, pid=session_pid)
        process = spawn(
            [
                *LEAF_COMMAND,
                "server",
                "run",
                str(page_dir),
            ],
            env=os.environ
            | {
                "CLAUDE_CODE_SESSION_ID": session_id,
                "CLAUDE_PID": str(session_pid),
            },
            stdout=subprocess.PIPE,
            stderr=subprocess.PIPE,
            text=True,
        )
        started = json.loads(process.stdout.readline())
        assert started["url"].startswith("http://127.0.0.1:")
        assert started["lifetime"] == "session"
        return process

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


def stamped(page_dir):
    result = stamp(page_dir, "first")
    assert result.exit_code == 0, result.output
    return page_dir


def comment(page_dir, *args):
    """Open a thread, titled "Agent thread" unless `args` give a title, with the
    posted event on stdout for the caller to read."""
    titled = () if "--title" in args else ("--title", "Agent thread")
    return leaf("thread", "create", page_dir, *args, *titled)


DRAFTED = PAGE.replace(
    "<h2>Plan</h2>",
    '<h2>Plan</h2>\n  <lf-draft id="note"><pre>\nAdds --dry-run to every mutating command.\n  </pre></lf-draft>',
)


def drafted(page_dir):
    """A stamped v1 carrying the note draft, its body still Claude's."""
    (page_dir / "index.html").write_text(DRAFTED)
    return stamped(page_dir)


def edit(page_dir, text, widget="note", version=1):
    events = events_model.read_events(page_dir)
    revision = files_model.version_revisions(events).get(
        version, files_model.latest_revision(page_dir)
    )
    append_command(
        page_dir,
        {
            "kind": "action",
            "author": "user",
            "revision": revision,
            "widget": widget,
            "verb": "edit",
            "detail": {"value": text},
            # A draft says it holds an answer while the user's words stand in it.
            "answered": bool(text),
        },
    )


SUGGESTED = before_choice(PAGE, SUGGESTION)


def suggested(page_dir):
    """A stamped v1 carrying the sug-refill suggestion, both slots pending."""
    (page_dir / "index.html").write_text(SUGGESTED)
    return stamped(page_dir)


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


def with_modules(registry: dict, *tags: str) -> dict:
    """`registry` holding a module for each of `tags`, as composing a layer that holds
    their `widgets/<tag>.js` writes it (`registry.contract.MODULES`)."""
    registry.setdefault("$modules", {}).update(
        {tag: f"widgets/{tag}.js" for tag in tags}
    )
    return registry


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


def words(output: str) -> str:
    """The words in what a command printed (`cli`): each JSON value's `error` and
    every `text` within it, one to a line."""
    found = []

    def collect(value):
        if isinstance(value, dict):
            found.extend(value[key] for key in ("error", "text") if key in value)
            for item in value.values():
                collect(item)
        elif isinstance(value, list):
            for item in value:
                collect(item)

    decoder, at = json.JSONDecoder(), 0
    while at < len(output.rstrip()):
        value, at = decoder.raw_decode(output, at)
        collect(value)
        at = len(output) - len(output[at:].lstrip())
    return "\n".join(found)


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


def consume_pending_input(session_id):
    """Hand the session its pending input as a hook does inline: one complete
    envelope, confirmed as it is handed over."""
    from leaf.agents import delivery
    from leaf.commands import hook_transport

    batches = [
        plan.batch
        for plan in hook_transport.read_plans(session_id)[0]
        if plan.batch and plan.harness.hooks_carry()
    ]
    if not batches:
        return None
    payload = delivery.record_delivery(batches)
    turn_record_2 = sessions_model.session_record(session_id)
    assert turn_record_2 is not None
    delivery.receive_held(payload, session_id, turn_record_2)
    return payload


_CLAIM_ONLY = (
    CLAIM_WITHOUT_ADAPTER
    + "import sys\nfrom pathlib import Path\nclaim_page(Path(sys.argv[1]))\n"
)


def claim_only_command(page: Path) -> str:
    """Publish ownership without preparing a Codex adapter, for direct-wait tests."""
    return shlex.join([sys.executable, "-c", _CLAIM_ONLY, str(page)])


def claim_and_wait_command(page: Path) -> str:
    """Explicit ownership handoff followed by its ordinary observing wait."""
    return (
        claim_only_command(page)
        + " && "
        + shlex.join([*LEAF_COMMAND, "wait", str(page)])
    )


@contextmanager
def entered_wait(monkeypatch, page_dir: Path | None = None):
    """Run `session.cmd_wait(page_dir)` on a background thread until it enters
    `Watch.await_news`, yielding while held; the caller triggers an exit (such as
    appending input) before leaving the block, and exiting asserts return code 0."""
    waiting = threading.Event()
    release = threading.Event()
    abort = threading.Event()
    await_news = session_model.Watch.await_news

    def pause(watch, mark, *args, **kwargs):
        waiting.set()
        release.wait(STATED_TIMEOUT)
        if abort.is_set():
            watch.release()
            return False
        return await_news(watch, mark, *args, **kwargs)

    monkeypatch.setattr(session_model.Watch, "await_news", pause)
    outcome: list[int] = []
    waiter = threading.Thread(
        target=lambda: outcome.append(session_model.cmd_wait(page_dir))
    )
    waiter.start()
    try:
        wait_for(
            lambda: (waiting.is_set(), waiter.is_alive()),
            lambda state: state[0] or not state[1],
            failure="cmd_wait never entered wait",
        )
        assert waiting.is_set(), f"cmd_wait exited early: {outcome}"
        yield
    except BaseException:
        abort.set()
        raise
    finally:
        release.set()
        waiter.join(timeout=STATED_TIMEOUT)
    assert not waiter.is_alive()
    assert outcome == [0]


def last_deliverable_seq(page_dir: Path) -> int:
    """The last event a wait can print, excluding page-owned pickup records."""
    return transaction_model.unacknowledged(events_model.read_events(page_dir), 0)[-1][
        "seq"
    ]


def delivered(capsys) -> tuple[dict, dict, list[dict]]:
    """Read and confirm the complete input a direct wait printed."""
    return woken(capsys.readouterr().out)


def woken(output: str, session: str | None = None) -> tuple[dict, dict, list[dict]]:
    """Receive an explicit wait's envelope or a native hook watch's wake.

    Explicit waits confirm their own captured input; a native watch hands its
    pending input through the hook transport.
    """
    lines = output.splitlines()
    decoder = json.JSONDecoder()
    payload = None
    # A served page can print a JSON restart diagnostic before the wait envelope.
    for i, line in enumerate(lines):
        if not line.startswith("{"):
            continue
        candidate, _ = decoder.raw_decode("\n".join(lines[i:]))
        if isinstance(candidate, dict) and "batches" in candidate:
            payload = candidate
            break
    if not session:
        harness = session_model.session_harness()
        assert harness is not None
        session = harness.session
    if payload is not None:
        assert payload["acknowledge"] is not None
        delivery_model.receive(payload, session)
    else:
        assert "has new input" in output, output
        payload = consume_pending_input(session)
        assert payload["acknowledge"] is None
    [batch] = payload["batches"]
    return payload, batch, batch["events"]


def continued(output: str | dict) -> str:
    """What a Pi session's Stop hook continues the turn with."""
    answer = json.loads(output) if isinstance(output, str) else output
    assert answer["hookSpecificOutput"]["hookEventName"] == "Stop"
    return answer["hookSpecificOutput"]["additionalContext"]


def inlined(context: str) -> dict:
    """The delivery a hook's `context` handed over inline, as Leaf reads it back
    (`delivery.inline_delivery`)."""
    inline = delivery_model.inline_delivery(context)
    assert inline is not None, context
    return inline[0]


def printed(output: str) -> tuple[dict, dict, list[dict]]:
    """Read the one delivery a wait printed, for a harness whose wait is its watcher
    (a bare shell, a Codex watcher): its reader confirms it with `delivery ack`."""
    payload = json.loads(output)
    assert payload["acknowledge"] is not None
    [batch] = payload["batches"]
    return payload, batch, batch["events"]


@pytest.fixture
def codex_loop(monkeypatch):
    """A Codex task running its own `leaf wait` loop, the harness
    session whose wait prints each delivery for its reader to confirm. This process,
    and every command it spawns, carries the task's identity in place of Claude
    Code's. Call the value with a page to record the task's claim on it: a claim
    taken from here would look for a codex process above the suite and find none."""
    for name in CLAUDE_IDENTITY:
        monkeypatch.delenv(name, raising=False)
    monkeypatch.setenv("CODEX_THREAD_ID", "codex-thread")
    return lambda page: record_claim(
        page, id="codex-thread", harness="codex", agent="Codex"
    )


def freeze_events(page_dir: Path, events: list[dict]) -> dict:
    """Hand over selected page events as `leaf wait` prints them."""
    with transaction_model.PageTransaction(page_dir) as transaction:
        stored = {event["id"]: event for event in transaction.events}
        batch = delivery_model.batch_data(
            page_dir,
            transaction,
            [stored[event["id"]] for event in events],
        )
    payload = delivery_model.record_delivery([batch])
    return delivery_model.presented(
        payload, session_model.wait_acknowledgement(None, page_dir, payload["id"])
    )


def answer_refs(delivery: dict) -> list[str]:
    """The `answer.ref` of each update a delivery owes an answer, in order."""
    return [
        event["answer"]["ref"]
        for batch in delivery["batches"]
        for event in batch["events"]
        if "answer" in event
    ]


def delivery_through(page_dir: Path, seq: int) -> str:
    """Freeze the complete deliverable prefix used to arrange a received fixture."""
    events = transaction_model.unacknowledged(events_model.read_events(page_dir), 0)
    return freeze_events(
        page_dir, [event for event in events if event["seq"] <= int(seq)]
    )["id"]


def receive_through(page_dir: Path, seq: int) -> None:
    harness = session_model.session_harness()
    if harness is not None:
        with transaction_model.PageTransaction(page_dir) as page:
            held = page.claim_of(harness.session) is not None
        if not held:
            hosting_model.claim_for_harness(page_dir, harness)
    delivery_ack_model.receive_delivery(
        delivery_model.read_delivery(delivery_through(page_dir, seq))
    )


def delivered_ref(page_dir: Path, input_id: str) -> str:
    """The `answer.ref` of a received input, checked to name that input."""
    events = events_model.read_events(page_dir)
    ref = read_work(page_dir, events).answer_by_input[input_id]["ref"]
    named = tasks_model.ANSWER_REF.fullmatch(ref)
    assert named is not None and named[1] == input_id
    return ref


class _CheckedAppServerSocket:
    """The stand-in's end of an App Server connection, which holds each message to
    Codex's schema for its sender: what Leaf sends it, and what it sends Leaf."""

    def __init__(self, socket, found: list):
        self._socket = socket
        self._found = found

    def _check(self, raw, sender: str):
        message = json.loads(raw)
        if isinstance(message, dict):
            collect_app_server_error(self._found, message, sender)

    def recv(self, *args, **kwargs):
        raw = self._socket.recv(*args, **kwargs)
        self._check(raw, "Client")
        return raw

    def __iter__(self):
        for raw in self._socket:
            self._check(raw, "Client")
            yield raw

    def send(self, raw):
        self._check(raw, "Server")
        return self._socket.send(raw)

    def __getattr__(self, name):
        return getattr(self._socket, name)


@pytest.fixture(name="app_server")
def app_server_fixture():
    """Serve an App Server stand-in for one handler, until the test ends. The
    handler's socket holds every message either side sends to Codex's schema, so a
    stand-in can't drift from what Codex sends or Leaf from what Codex reads, and
    the test fails at its end on what was found.

    The client under test connects over a real websocket, so a test that made its
    own server owned three things: the server, the thread serving it, and the stop
    that ends both. One of them ran that stop on the last line of the test body,
    which is the line a failing assertion never reaches — the thread then served on
    for the rest of the worker, holding its socket, under later tests that had
    nothing to do with it.

    Returns the endpoint to connect to: a loopback port, or the Unix socket path the
    caller names.
    """
    serving = []
    found = []

    def serve(handle, socket_path=None) -> str:
        def checked(socket):
            return handle(_CheckedAppServerSocket(socket, found))

        server = (
            serve_unix_websocket(checked, str(socket_path))
            if socket_path
            else serve_websocket(checked, "127.0.0.1", 0)
        )
        worker = threading.Thread(target=server.serve_forever, daemon=True)
        worker.start()
        serving.append((server, worker))
        return (
            f"unix://{socket_path}"
            if socket_path
            else f"ws://127.0.0.1:{server.socket.getsockname()[1]}"
        )

    yield serve
    for server, worker in reversed(serving):
        server.shutdown()
        worker.join(timeout=STATED_TIMEOUT)
    assert not found, "App Server messages outside Codex's schema:\n" + "\n".join(
        dict.fromkeys(found)
    )


class CodexRollout:
    """A Codex task's transcript at `path`, in the records Codex writes. Each method
    appends one, stamped now or at the datetime `at`, in UTC to the millisecond."""

    def __init__(self, path: Path, session: str = "codex-thread"):
        self.path = path
        self.session = session
        self.write("session_meta", id=session)

    def write(self, kind: str, at: datetime | None = None, **payload) -> None:
        written = (at or datetime.now(UTC)).astimezone(UTC)
        stamp = written.isoformat(timespec="milliseconds").replace("+00:00", "Z")
        with self.path.open("a") as stream:
            stream.write(
                json.dumps({"timestamp": stamp, "type": kind, "payload": payload})
                + "\n"
            )

    def started(self, turn: str, at: datetime | None = None) -> None:
        self.write("event_msg", at=at, type="task_started", turn_id=turn)

    def completed(self, turn: str) -> None:
        self.write("event_msg", type="task_complete", turn_id=turn)

    def aborted(self, turn: str) -> None:
        self.write("event_msg", type="turn_aborted", turn_id=turn)

    def hooked(self, output: str) -> None:
        """What a hook printed, `output`, entering the model's context, in the records
        Codex 0.177.4 wrote: a prompt or tool hook's context as a developer message, a
        Stop hook's reason as a user message holding a `hook_prompt` element."""
        answer = json.loads(output)
        stopped = "decision" in answer
        text = (
            f'<hook_prompt hook_run_id="stop:0">{html.escape(answer["reason"])}</hook_prompt>'
            if stopped
            else answer["hookSpecificOutput"]["additionalContext"]
        )
        self.write(
            "response_item",
            type="message",
            role="user" if stopped else "developer",
            content=[{"type": "input_text", "text": text}],
        )

    def tool_output(self, turn: str, output: str) -> None:
        """A `leaf_delivery` tool output starting `turn`, in the record Codex
        wrote (`notes/codex-integration.md`)."""
        self.write(
            "event_msg",
            type="item_completed",
            thread_id=self.session,
            turn_id=turn,
            item={
                "type": "FunctionCallOutput",
                "id": f"fco_{turn}",
                "name": "leaf_delivery",
                "output": output,
            },
        )


# A page whose suggestion answers c1, which is the one shipped shape where the
# gesture that settles a thread is made on a widget standing outside it.
SETTLING_PAGE = PAGE.replace(
    '<lf-group id="plan-choice-decision" label="Which plan should lead?">',
    '<lf-suggestion id="sug-refill" resolves="c1">\n'
    "  <lf-old><p>The manual sightings log.</p></lf-old>\n"
    "  <lf-new><p>Switch the north feeder to thistle.</p></lf-new>\n"
    '</lf-suggestion>\n<lf-group id="plan-choice-decision" label="Which plan should lead?">',
)


SETTLING_DECISION = {
    "kind": "comment",
    "id": "c1",
    "author": "user",
    "revision": 1,
    "anchor": {"element": "plan-choice-decision"},
    "drawing": {
        "strokes": [[[-20, 74], [50, 10], [120, 74]]],
        "box": [640.5, 96],
        "viewport": [1200, 900],
        "scheme": "light",
    },
}


SETTLING_ACCEPT = {
    "kind": "action",
    "author": "user",
    "revision": 1,
    "widget": "sug-refill",
    "verb": "decide",
    "detail": {"outcome": "accept"},
    "answered": True,
}


def _settling_page(page_dir):
    (page_dir / "index.html").write_text(SETTLING_PAGE)
    append_carried_log_record(page_dir, dict(SETTLING_DECISION))
    result = check(page_dir)
    assert result.exit_code == 0, result.output
    stamp_version(page_dir)
    serving(page_dir, 1)


# The group under the id the pick tests name. Its options already carry ids, which
# is what lets a floor land inside the widget rather than on it.
PICKS_GROUP = '<lf-options id="picks" settled>'
PICKS_PAGE = PAGE.replace(PAGE_GROUP, PICKS_GROUP)


def _interaction_prompt_evidence(page, value):
    """Keep complete output, replacing only run-specific identities and times."""
    events = events_model.read_events(page)
    identities = {event["id"]: f"event-{event['seq']}" for event in events}

    def stable(item):
        if isinstance(item, dict):
            return {
                key: "<time>"
                if key in {"ts", "created_at"}
                else "<attempt>"
                if key == "attempt"
                else "<turn>"
                if key == "turn" and isinstance(child, str)
                else "<claim-session>"
                if key == "claim" and child is not None
                else stable(child)
                for key, child in item.items()
            }
        if isinstance(item, list):
            return [stable(child) for child in item]
        if isinstance(item, str):
            item = item.replace(str(page), "<page>")
            item = re.sub(
                r'(<leaf-delivery id=")[0-9a-f]{16}(" operation="delivery read" />)',
                r"\1<delivery>\2",
                item,
            )
            for source, replacement in identities.items():
                item = item.replace(source, replacement)
            return Prose(item) if " " in item or "\n" in item else item
        return item

    return stable(value)


def _watched(page_dir):
    """A claimed page this session watches, so only its debts reach the hooks."""
    session = service_model.page_claim(page_dir)
    assert session is not None
    lease_path = leases_model.waiter_lease_path(page_dir, session["id"])
    assert lease_path is not None
    lease = leases_model.take_wait_lease(lease_path)
    assert lease
    return lease


@functools.cache
def _this_leaf() -> dict:
    from leaf.source.layer import payload_provenance

    return payload_provenance(include_path=True)


def adapter_lease(session_id):
    """Hold `session_id`'s adapter lease as a running adapter does
    (`codex_run.run_adapter`)."""
    lease = leases_model.take_adapter_lease(session_id, _this_leaf())
    assert lease
    return lease


EVERY_TURN_DEPENDENCIES = frozenset({"click"})
"""The runtime dependencies (`[project.dependencies]`) a Leaf process may load where a
harness starts it at every turn of every session it is installed in: a hook in a
session holding no page, and a tool hook with nothing new to deliver. Importing any
other dependency costs each such process milliseconds to tens of milliseconds."""

READING_DEPENDENCIES = EVERY_TURN_DEPENDENCIES | {
    "linkify-it-py",
    "markdown-it-py",
    "mdit-py-plugins",
    "psutil",
    "pywhatwgurl",
    "tinycss2",
    "turbohtml",
}
"""What a hook that reads a page its session holds may load as well: the parsers of
the page's markup, URLs, messages and sheets, and psutil, which reads the harness's
processes.
It loads no schema validator: `page init` validated the page's layer, and `page check`
and serving validate it again (`layer-registry.md`)."""

ADMITTING_DEPENDENCIES = READING_DEPENDENCIES | {"jsonschema", "referencing", "regress"}
"""What a process that writes an event or delivers one to the agent may load as well:
the schema validator, which admits each event (`event_contracts.append_admitted`) and
picks the handling clauses whose `when` a delivered event matches
(`registry.contract.event_clauses`)."""

_IMPORTERS = """\
import json, sys

_importers = {}


class _Importers:
    def find_spec(self, name, path=None, target=None):
        if name in _importers:
            return None
        chain, frame = [], sys._getframe(1)
        while frame:
            _, leaf, source = frame.f_code.co_filename.rpartition("/src/leaf/")
            if leaf:
                chain.insert(0, f"leaf/{source}:{frame.f_lineno}")
                if frame.f_code.co_name != "<module>":
                    break
            frame = frame.f_back
        _importers[name] = " -> ".join(chain)


sys.meta_path.insert(0, _Importers())
"""

_IMPORTED = """
print("\\n" + json.dumps({name: _importers.get(name, "") for name in sys.modules}))
"""


def fresh_imports(program: str) -> tuple[str, dict[str, str]]:
    """Run `program` in a fresh interpreter, whose `sys.modules` is the process's own,
    and return what it printed and each module it imported, mapped to the Leaf lines
    that first imported it: the innermost Leaf function on the stack, then each Leaf
    module whose import led there (empty where no Leaf code did)."""
    done = subprocess.run(
        [sys.executable, "-c", _IMPORTERS + program + _IMPORTED],
        capture_output=True,
        text=True,
        timeout=STATED_TIMEOUT,
    )
    assert done.returncode == 0, done.stdout + done.stderr
    printed, _, imported = done.stdout.rstrip("\n").rpartition("\n")
    return printed, json.loads(imported)


def leaf_main(*args: str, stdin: str = "") -> str:
    """A program for `fresh_imports` that runs `leaf *args` on `stdin`, as a harness
    or an agent runs it, and fails on a nonzero exit."""
    return f"""
import io, runpy, sys
sys.argv = ["leaf", *{list(args)!r}]
sys.stdin = io.StringIO({stdin!r})
try:
    runpy.run_module("leaf", run_name="__main__")
except SystemExit as error:
    assert not error.code, error.code
"""


def unlisted_dependencies(
    imported: dict[str, str], listed: frozenset[str]
) -> dict[str, str]:
    """Each runtime dependency (`[project.dependencies]`) among the modules
    `fresh_imports` returned that `listed` doesn't name, with the Leaf lines that first
    imported it."""
    dependency_of = _runtime_dependency_of()
    return {
        dependency_of[module]: importer
        for module, importer in imported.items()
        if module in dependency_of and dependency_of[module] not in listed
    }


@cache
def _runtime_dependency_of() -> dict[str, str]:
    """Each top-level module of Leaf's runtime dependencies, mapped to the name its
    distribution has in `[project.dependencies]`."""
    runtime = {
        canonicalize_name(Requirement(line).name) for line in requires("leaf") or ()
    }
    return {
        module: canonicalize_name(name)
        for module, names in packages_distributions().items()
        for name in names
        if canonicalize_name(name) in runtime
    }


# A Chrome user agent, as `navigator.userAgent` reports it.
CHROME = (
    "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36"
    " (KHTML, like Gecko) Chrome/146.0.0.0 Safari/537.36"
)


def reader_snapshot(width=900, height=700, color_scheme="light", user_agent=CHROME):
    return {
        "viewport": {"width": width, "height": height},
        "color_scheme": color_scheme,
        "user_agent": user_agent,
    }
