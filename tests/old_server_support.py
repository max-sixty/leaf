"""What the tests still running Leaf's Python server share, moved whole from
`interact_support`, `render_harness` and their neighbours. Only tests that import
`leaf` themselves, or that a TypeScript test is about to replace, read it, so it goes
with `src/leaf/`, and with it `interact_support.pytest_plugins` and each `__getattr__`
that answers from here."""

import fcntl
import functools
import http.cookiejar
import json
import os
import re
import secrets
import shlex
import signal
import subprocess
import sys
import threading
import time
import urllib.error
import urllib.parse
import urllib.request
from concurrent.futures import ThreadPoolExecutor
from contextlib import contextmanager, nullcontext
from copy import deepcopy
from functools import cache
from pathlib import Path

import pytest
from click.testing import CliRunner, Result
from conftest import (
    CLAUDE_IDENTITY,
    LEAF_COMMAND,
)
from interact_support import (
    PAGE,
    PILOT_PURGE,
    PLUGIN_ROOT,
    POLL_INTERVAL,
    ROOT,
    STATED_TIMEOUT,
    SUGGESTED,
    SUGGESTION,
    TOKEN,
    TRIAL_CACHE,
    TRIAL_LOG,
    Prose,
    append_carried_log_record,
    append_event,
    before_choice,
    declare,
    over_current_words,
    page_packages,
    release_held,
    served_thread,
    trial_family,
    trial_version,
    wait_for,
)
from leaf_support import (
    EVENTS_FILE,
    LAYER_FILE,
    flocked,
    kernel_protocol,
    latest_revision,
    lock_is_held,
    now_iso,
    read_events,
    read_json,
    run_leaf,
    state_home,
    stop_page,
    write_json,
)

from leaf.agents import agent_queue as agent_queue_model
from leaf.agents import completions as completions_model
from leaf.agents import delivery as delivery_model
from leaf.agents import presence as presence_model
from leaf.agents.presence import read_work
from leaf.base import harness as harness_model
from leaf.base import leases as leases_model
from leaf.base import loaded_copy as loaded_copy_model
from leaf.base import page_memory as page_memory_model
from leaf.base import server as server_model
from leaf.base import service as service_model
from leaf.base import sessions as sessions_model
from leaf.base import state as state_model
from leaf.base.files import document_descriptor
from leaf.base.findings import Finding
from leaf.base.harness import session_harness
from leaf.base.harnesses import claude_code as claude_code_model
from leaf.base.refusals import Refused
from leaf.commands import cli as cli_model
from leaf.commands import delivery_ack as delivery_ack_model
from leaf.commands import hook_transport as hook_transport_model
from leaf.commands import session as session_model
from leaf.log import thread_context as thread_context_model
from leaf.log.projection import page_reading
from leaf.log.replaced_revisions import replaced
from leaf.pages import hosting as hosting_model
from leaf.pages import vendoring as vendoring_model
from leaf.records import event_contracts as event_contracts_model
from leaf.records import revisioning as revisioning_model
from leaf.records import transaction as transaction_model
from leaf.records.event_contracts import admitted_event, hand_over
from leaf.records.markup_checks import instances as instances_model
from leaf.serving import page_listing_publisher as publisher_model
from leaf.serving.http_assets import assets_path
from leaf.serving.served_state import page as served_page
from leaf.serving.served_state.context import PageRead, read_page
from leaf.serving.served_state.page import read_served_page
from leaf.serving.served_state.tail import answer
from leaf.source import anchor_capture as anchor_capture_model
from leaf.source import data as data_model
from leaf.source import layer as layer_model
from leaf.source import passages as passages_model
from leaf.source import reading as reading_model
from leaf.source import structure as structure_model
from leaf.source import vocabulary as vocabulary_model
from leaf.source.package import Package, read_package
from leaf.source.reading import SourceReading
from leaf.source.registry.schema import schema_error, with_leaf_resources
from leaf.source.registry.validation import incoming_registry
from leaf.source.revision_artifact import active_enclosing, read_artifact
from leaf.source.runtime_selection import execution_identity
from leaf.source.structure import SourceDocument
from leaf.source.vocabulary import load_registry, read_page_registry

# No path work: `leaf` is installed into the environment this interpreter runs
# in, so a child of it imports the same modules the tests do.
PROBE_BOOTSTRAP = """\
import contextlib
import os
from pathlib import Path
import sys

from leaf.commands import cli as cli_model
"""


PREVIEW_FILE = "preview.json"
SERVICE_FILE = "service.json"
DRAFTS_FILE = "drafts.json"
READER_FILE = "reader.json"


def composed_sheet(path: Path, root: Path) -> str:
    """One sheet of the package at `root` as a page receives it (`Package.sheet`)."""
    name = path.relative_to(root).as_posix()
    return read_package(root, (name,), ()).sheet(name).text


def checked_package(root: Path) -> tuple[Package, layer_model.LayerComposition]:
    """The package at `root` and the layer it composes, as `package check` hands them to
    its render check."""
    package = read_package(root.expanduser().resolve()).sound()
    return package, layer_model.compose_layer(layer_model.package_layer(package))


def leaf(*args: object, **options) -> Result:
    """Run Leaf in process, converting paths and ids to command-line arguments."""
    return CliRunner().invoke(cli_model.cli, [str(arg) for arg in args], **options)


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


@cache
def model_layer(*packages: str) -> dict:
    """The vocabulary `page init` vendors for one package selection, a path in it
    naming a package from the checkout's root, as `./tests/fixtures/packages/work`.

    Composed from the packages rather than read back out of a page, and
    cached per selection, because every stated page asking for the same packages
    is asking for the same registry. Nothing may mutate what this returns.
    """
    return incoming_registry(layer_model.layer_inputs(packages, base=ROOT))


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


def vendored_at_another_protocol(page_dir: Path, *, newer: bool = False) -> int:
    """Write the page's layer record at another page protocol's format, and return
    that protocol.

    The state a breaking Leaf update leaves a page in: an earlier `page init`
    wrote an older format this Leaf no longer speaks, or with `newer`, a later
    Leaf wrote a higher one.
    """
    from leaf.source.registry.storage import LAYER, layer_record

    path = page_dir / LAYER_FILE
    record = layer_record(page_dir)
    assert record is not None
    foreign = LAYER.since + (1 if newer else -1)
    write_json(path, {"format": f"leaf-layer/{foreign}", **record})
    return foreign


def declare_on_page(page_dir: Path, mutate) -> None:
    """Apply `mutate` to the page's vocabulary as the page's own declarations.

    A page's layer is the Leaf's own (`layer.selected_layer`), so a test that needs
    a vocabulary the shipped layer lacks declares it where an author would, in
    `page/registry.json`: each entry `mutate` changes or adds, whole, and each `$`
    fact by the members it changes, which merge over the layer's, a map member by
    merge-patch (`registry.layer.merge_layer_declarations`). `mutate` sees the
    declarations the page already makes."""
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


def command_notes(*args) -> list[Finding]:
    """What the leaf command `args`, run in process outside a session whose agent
    hears its notes at its next step (`heard_next`), notes beside the result it prints
    (`findings.note`); the command must succeed."""
    result = leaf(*args)
    assert result.exit_code == 0, result.output
    assert heard_next() == [], "the command ran in a session that hears its notes"
    return [Finding.loads(f) for f in json.loads(result.stdout).get("findings", [])]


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
    events = read_events(d)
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
hosting.preparing_delivery = lambda _harness: nullcontext()
def serve_page(page):
    claim = prepare_claim(session_harness(), page)
    return hosting.start_page(page, alongside=True, claim=claim)
"""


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
        SERVICE_FILE: server_model.SERVICE,
        PREVIEW_FILE: service_model.PREVIEW,
        READER_FILE: READER,
        DRAFTS_FILE: DRAFTS,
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
    return transaction_model.acknowledged(read_events(page_dir))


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
        "ts": now_iso(),
        "turn": observed["turn"] if observed else "turn-1",
        "turn_opened": observed["turn_opened"] if observed else now_iso(),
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
    with flocked(sessions_model.session_lock_path(claim["id"])):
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


def markup_findings(html, registry):
    parser = structure_model.SourceDocument(html)
    return instances_model.markup_findings(parser, registry)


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
            "revision": latest_revision(page_dir),
            "widget": widget,
            "verb": "decide",
            "detail": {"outcome": outcome},
            # A suggestion with a decision in force says its question is answered.
            "answered": True,
        },
    )


def _report(page_dir, *args):
    """Report as a worker, with the posted event on stdout for the caller to read."""
    return leaf("page", "report", page_dir, *args)


def thread_records(page_dir, name: str) -> list[str]:
    """The logged records that change the history of the thread `name` reaches, in
    log order: the join a delivery reads to say which threads an event lands in
    (`thread_context.thread_memberships`)."""
    events = read_events(page_dir)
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


def activity_reading(page_dir, now: str | None = None) -> dict:
    """The page's activity as the server folds it (`activity.canonical_activity`), each
    answer owed (`answers`) whole: the workflow of its update with the task's id
    and the answer, where the served state lists the task ids alone and `page state`
    prints each id beside its answer."""
    events = read_events(page_dir)
    return read_page(page_dir, events, now=now).work.activity


def owed_answers(page_dir):
    """The answers the page's agent owes (`activity.answers`), as the hooks and
    `leaf page close` read them: each the workflow of the input its task names, with
    the task's id as `task` and the owed `answer`."""

    return read_work(page_dir, read_events(page_dir)).answers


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
        monkeypatch, page_dir, page_dir / EVENTS_FILE, by="re-vendor_0"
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


@pytest.fixture
def server(page_dir):
    """A real HTTP server over the page directory, on an ephemeral port."""
    temporary = hosting_model.TemporaryPageServer(page_dir, token=TOKEN).start()
    yield temporary.origin
    temporary.close()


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
            "path": str(PLUGIN_ROOT),
            "protocol": kernel_protocol(),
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
            (r for path in candidates if (r := read_json(path))),
            None,
        ),
        bool,
        failure="a started bridge never published its address",
    )
    os.kill(record["pid"], signal.SIGTERM)
    wait_for(
        lambda: lock_is_held(lock),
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
        if lock_is_held(lock):
            retire_bridge(lock)
    for root in (tmp_path, isolated_session):
        for lease in root.rglob("server.lock"):
            if server_model.running_server(lease.parent) or any(
                lock_is_held(lease.with_name(name))
                for name in ("server.lock", "serving.lock")
            ):
                hosting_model.cmd_stop(lease.parent)
    wait_for(
        lambda: [
            path.name
            for path in (isolated_session / "sessions").glob("*.adapter")
            if lock_is_held(path)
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
                    for task in TaskReading(read_events(page_dir)).open_own_tasks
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

    for task in TaskReading(read_events(page_dir)).open_own_tasks:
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

    named = page_subject(page_dir, read_events(page_dir), subject)
    for task in TaskReading(read_events(page_dir)).open_own_tasks:
        if task["source"]["subject"] == named:
            ended = leaf("task", "status", page_dir, task["id"], "done")
            assert ended.exit_code == 0, ended.output


def _start(page_dir, item, line):
    """`leaf task status ... running`: take a move or task in hand with the status's line."""
    return leaf("task", "status", page_dir, item, "running", "--text", line)


def working(page_dir, line, subject="page"):
    """Show work no move asked for: open a task on `subject` (the page, unless a
    thread or widget is named) and start it with `line`, as an agent does. Reuses the
    page's open task on that subject, so a test can say what it does next. Returns the
    start's record."""
    from leaf.records.tasks import TaskReading
    from leaf.records.work import page_subject

    named = (
        {"kind": "page"}
        if subject == "page"
        else page_subject(page_dir, read_events(page_dir), subject)
    )
    task = next(
        (
            task
            for task in TaskReading(read_events(page_dir)).open_own_tasks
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
        lambda: read_events(page),
        bool,
        failure="the server never recorded the page's first revision",
    )
    return page


def stamped(page_dir):
    result = stamp(page_dir, "first")
    assert result.exit_code == 0, result.output
    return page_dir


def comment(page_dir, *args):
    """Open a thread, titled "Agent thread" unless `args` give a title, with the
    posted event on stdout for the caller to read."""
    titled = () if "--title" in args else ("--title", "Agent thread")
    return leaf("thread", "create", page_dir, *args, *titled)


def suggested(page_dir):
    """A stamped v1 carrying the sug-refill suggestion, both slots pending."""
    (page_dir / "index.html").write_text(SUGGESTED)
    return stamped(page_dir)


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


def last_deliverable_seq(page_dir: Path) -> int:
    """The last event a wait can print, excluding page-owned pickup records."""
    return transaction_model.unacknowledged(read_events(page_dir), 0)[-1]["seq"]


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


def inlined(context: str) -> dict:
    """The delivery a hook's `context` handed over inline, as Leaf reads it back
    (`delivery.inline_delivery`)."""
    inline = delivery_model.inline_delivery(context)
    assert inline is not None, context
    return inline[0]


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


def delivery_through(page_dir: Path, seq: int) -> str:
    """Freeze the complete deliverable prefix used to arrange a received fixture."""
    events = transaction_model.unacknowledged(read_events(page_dir), 0)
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


def _interaction_prompt_evidence(page, value):
    """Keep complete output, replacing only run-specific identities and times."""
    events = read_events(page)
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


@pytest.fixture
def live_page(tmp_path, monkeypatch):
    """Stands up a live page for the list of other pages and cross-page framing tests:
    published, served by a real handler, and written down under the state home the way
    `server run` writes it — which is the whole of how one page learns another exists.
    Each claims to be working, freshly, so its row has a judged state to show."""
    # `render_harness` is a plugin loaded after this one.
    from render_harness import LONG_PAGE, stamp_page

    monkeypatch.chdir(tmp_path)  # keep the project layer out of the overlay
    served = []
    waiters = []

    def go(name, title, *, host: str | None = None):
        d = state_home() / "pages" / name
        run_leaf("page", "init", d)
        stamp_page(
            d,
            LONG_PAGE.replace("<title>long</title>", f"<title>{title}</title>"),
            "t",
        )
        declare_work(d, "running the suite")
        # A live page has a session behind it, so the fixture's pages carry a
        # nameable working directory on their published row (`session_cwd`).
        record_claim(
            d,
            id=f"s-{name}",
            cwd=str(tmp_path / f"{name}-work"),
        )
        lease_path = leases_model.waiter_lease_path(d, f"s-{name}")
        assert lease_path is not None
        waiters.append(leases_model.take_wait_lease(lease_path))
        # Use the durable server's maintenance loop: the row remains canonical
        # even while no browser has visited this neighboring page.
        url = serve_held(d, host)
        served.append(d)
        # The address is announced before the listing publisher starts. Callers can
        # discover this neighbour only after it publishes its first page listing.
        wait_for(
            lambda: presence_model.live_pages({d.resolve()}),
            lambda pages: len(pages) == 1,
            failure=f"{name} never published its page listing",
        )
        return url.split("?")[0].rstrip("/"), d

    yield go
    for directory in served:
        stop_page(directory)
    for waiter in waiters:
        leases_model.release_lease(waiter)


@pytest.fixture
def other_leaf(live_page):
    return live_page("other", "The other leaf")


def written_anchors(page_dir, html, limit=40):
    """Anchors `leaf thread create` would write for windows over a page's own prose,
    less those it notes the file's reading doesn't find once, as a window the page says
    twice or one crossing a fence: what survives is what the command expects the page
    to place."""
    registry = vocabulary_model.load_registry(page_dir)
    text = passages_model.page_passages(SourceDocument(html), registry).text
    words = text.split(" ")
    anchors = []
    for start in range(0, len(words), 3):
        quote = " ".join(words[start : start + 8])
        if len(quote) < 20:
            continue
        anchor, noted = anchor_capture_model.capture_anchor(
            SourceDocument(html), registry, quote, None
        )
        if noted is not None:
            continue
        anchors.append((quote, anchor))
        if len(anchors) == limit:
            break
    return anchors


def claim_for_codex(page_dir, request):
    """Claim the page for a Codex task listening on it, as App Server's adapter does."""
    claim = record_claim(page_dir, id="codex-thread", harness="codex", agent="Codex")
    lease_path = leases_model.waiter_lease_path(page_dir, claim["id"])
    assert lease_path is not None
    lease = leases_model.take_wait_lease(lease_path)
    assert lease
    request.addfinalizer(lease.close)
    write_handover(page_dir)


# ---------- one document and one log folded into the reading a browser receives ----------
#
# A fold is a page directory, server and browser less: a literal document and log, and
# the reading `read_served_page` makes of them. Every command goes through the door that
# admits one on its way into the log, so a premise the product would refuse raises
# `EventRefused` instead of folding. A test of what the door refuses uses `ModelPage`.

NOW = "2026-09-19T12:00:00+00:00"


# A page nobody has claimed, as `presence.presence` reports one: the agent has
# declared nothing and no session holds it now. Written out because these are the
# facts a fold is allowed to see, and a fixture that reached for the real reading
# would bring the developer's own machine with it.
UNCLAIMED = {
    "handover": {},
    "listening": False,
    "unanswered_wake": None,
    "cursor": 0,
    "user_unacknowledged": 0,
    "agent": "Agent",
    "session_alive": None,
    "live_turn": None,
    "claim_session": None,
    "session_name": None,
    "turn": None,
    "turn_closed": None,
    "turn_opened": None,
    "session_began": None,
    "claimed_at": None,
    "turn_takes_input": False,
    "input_wakes": False,
    "session_cwd": None,
}


# The page whose memory keeps the readings a fold names (`served_state.tail`). It is
# no directory, since a fold reads none.
FOLDED_PAGE = Path("folded-page")


def served_reading(
    documents: dict[int, str] | str,
    events: tuple[dict, ...] | list[dict] = (),
    *,
    registry: dict | None = None,
    view_revision: int | None = None,
    presence: dict | None = None,
) -> dict:
    """The `/api/state` reading of one page, folded in this process.

    `documents` holds the revisions available at this point, or one string for
    a single revision. The newest is active; `view_revision` also reads a historical
    document, through the same route as the browser. The reading is named and
    remembered as the page server names what it serves.

    `events` are written the way a command states them. The log's own fields —
    `id` (`e1`, `e2`, … in written order, which is what a later event names its
    parent by), `seq`, `ts`, `author` (the user) and `revision` (1) — are filled
    where the test leaves them out.

    `presence` is the claim and watcher reading the fold sees, `UNCLAIMED` unless
    the case needs a page someone holds.

    Every reading is held to the served state's schema (`served_state_error`), so a
    field the fold serves and the schema doesn't declare fails the test that folds it.

    Each one then goes through the same append door the server admits it through,
    so what this folds is a log the page could really have. A command the door
    would refuse raises `EventRefused` here rather than folding: the fixture cannot
    state a premise the product would not have accepted. The work the agent has in hand is
    such a command too: a `start` naming a move or task, as `leaf task status PAGE ID
    running` writes it. An `activation` is the publisher's own record, which no command
    may write, so it is stamped as the publisher appends one.
    """
    state = read_served_page(
        _fold(documents, events, registry=registry, presence=presence),
        view_revision=view_revision,
        include_history=True,
    ).state
    sent = answer(state, None, FOLDED_PAGE)
    assert (error := served_state_error(sent, ("Reading",))) is None, error
    return sent


def replaced_record(
    parsed: dict[int, SourceDocument], registry: dict, revision: int, log: list
) -> dict:
    """What publishing `revision` over `log` records of the version it replaces."""
    previous = max(number for number in parsed if number < revision)
    return replaced(
        page_reading(SourceReading(parsed[previous], registry), log, previous),
        SourceReading(parsed[revision], registry),
    )


def _fold(
    documents: dict[int, str] | str,
    events: tuple[dict, ...] | list[dict],
    *,
    registry: dict | None = None,
    presence: dict | None = None,
) -> PageRead:
    """The inputs the server reads a page's state from, folded from `documents` and
    `events` as `served_reading` says."""
    if isinstance(documents, str):
        documents = {1: documents}
    parsed = {rev: SourceDocument(html) for rev, html in documents.items()}
    # The layer identity is fixed fixture input; the vocabulary is composed from
    # the same packages the page would install, without writing an installation.
    registry = {
        **(registry or model_layer()),
        "$layer": {"packages": [], "identity": "0" * 16},
    }
    data = {"version": "0" * 16, "sources": {}}
    door = ModelPage(documents=parsed, registry=registry, data=data)
    kinds = registry["$events"]["kinds"]
    log = []
    # Each revision after the first goes live as the server activates it, by an
    # `activation` that records what the revision it replaces held
    # (`replaced_revisions`), ahead of every command made on it. A command keeps the
    # id its place among `events` gives it, so a test names it whatever goes live.
    pending = sorted(parsed)[1:]
    explicit = {
        command["revision"] for command in events if command.get("kind") == "activation"
    }

    def activate(through: int) -> None:
        while pending and pending[0] <= through:
            revision = pending.pop(0)
            if revision in explicit:
                continue
            log.append(
                {
                    "id": f"r{revision}",
                    "seq": len(log) + 1,
                    "ts": NOW,
                    "author": "page",
                    "kind": "activation",
                    "attention": False,
                    "revision": revision,
                    "activation": f"r{revision}-{'0' * 16}",
                    "replaced": replaced_record(parsed, registry, revision, log),
                }
            )

    for index, command in enumerate(events, 1):
        # Which envelope fields a kind carries is the kind's own declaration, so
        # the revision goes on only where the record has somewhere to put it: a
        # resolve or an undo names no document and is refused if handed one.
        carries = kinds.get(command.get("kind"), {}).get("record", {})
        activate(command.get("revision", 1))
        stamped = {"id": f"e{index}", "seq": len(log) + 1, "ts": NOW, "author": "user"}
        if "revision" in carries.get("properties", {}):
            stamped["revision"] = 1
        if command.get("kind") == "activation":
            # `event_contracts._activation_error` refuses it from any other writer.
            log.append(
                {
                    **stamped,
                    "attention": False,
                    "replaced": replaced_record(
                        parsed, registry, command["revision"], log
                    ),
                    **command,
                }
            )
            continue
        log.append(
            admitted_event(door, log, over_current_words(log, {**stamped, **command}))
        )
    activate(max(parsed))
    active_revision = max(parsed)
    active = document_descriptor(
        active_revision,
        log,
        url=f"/revisions/r{active_revision}-{'0' * 16}.html",
        executable="0" * 64,
        activated_at=NOW,
    )
    readings = {
        rev: SourceReading(document, registry) for rev, document in parsed.items()
    }
    return PageRead(
        page_dir=Path("page"),
        active=active,
        events=log,
        revisions=frozenset(parsed),
        revision=readings.__getitem__,
        registry=registry,
        stored_data=lambda: data,
        bound_files=dict,
        presence=presence or UNCLAIMED,
        now=NOW,
        taken=float(len(log) + 1),
    )


def reading(
    documents: dict[int, str] | str,
    events: tuple[dict, ...] | list[dict] = (),
    *,
    registry: dict | None = None,
    view_revision: int | None = None,
) -> dict:
    """The semantic browser projection beside its page-wide work readings."""
    state = served_reading(
        documents, events, registry=registry, view_revision=view_revision
    )
    return {
        **state["browser"],
        "activity": state["activity"],
        "workflows": state["workflows"],
    }


def vocabulary(page_dir) -> dict:
    """A copy of the page's candidate vocabulary for a test to change, without the
    `$layer` selection no declaration may name."""
    return {
        key: value
        for key, value in deepcopy(read_page_registry(page_dir).registry).items()
        if key != "$layer"
    }


def declare_vocabulary(page_dir, registry: dict) -> None:
    """Declare on the page each entry and `$` member in which `registry`, a changed
    `vocabulary`, differs from the page's layer (`declare_on_page`)."""
    declare_on_page(page_dir, lambda current: current.update(registry))


def threads(state: dict) -> dict:
    """Threads by id, as the panel is handed them."""
    return {thread["id"]: thread for thread in served_thread(state)["threads"]}


def projected(state: dict, revision: int) -> dict:
    """One revision's document projection, as the runtime applies it."""
    return state["views"][str(revision)]["document"]["projection"]


# The Claude Code sessions `_the_worker_is_a_hooked_session` marks as hooked: the
# worker's own and the id lifecycle fixtures claim under (`record_claim`).
HOOKED_SESSIONS = (f"pytest-{os.getpid()}", "s1")


@pytest.fixture(autouse=True)
def _the_worker_is_a_hooked_session(isolated_session, monkeypatch):
    """A Claude Code session whose harness runs Leaf's hooks and its module in this
    worker's process, as the plugin installs them, supplying capability evidence to hook
    transport and turn activity.

    A test stands for a process of its own, so a commit made in this checkout since the
    worker began is no update of the Leaf it runs (`loaded_copy.load_copy`)."""
    monkeypatch.setattr(loaded_copy_model, "_AT_START", loaded_copy_model._standing())
    for session in HOOKED_SESSIONS:
        sessions_model.record_hook_seen(session)


@pytest.fixture(autouse=True)
def _in_process_services_end_with_their_test(
    tmp_path, isolated_session, _no_page_outlives_its_test
):
    """What the old server started in this process ends before the sweep for servers
    left running (`_no_page_outlives_its_test`)."""
    yield
    retire_test_services(tmp_path, isolated_session)


@pytest.fixture(autouse=True)
def fast_checks_open_no_browser(request, monkeypatch):
    """In `model/` and `process/`, an in-process check starts no browser, finds nothing
    and saves no screens. `page check` draws every page, which costs more seconds than a
    test there has, and those tests are about what the markup says. A test of the
    browser's part puts the real `browser_check` back, or its own in place of this one,
    or stands in a later tier. Both callers read the name as they call it, so nothing
    keeps this one."""
    if any(
        request.path.is_relative_to(Path(__file__).parent / fast)
        for fast in ("model", "process")
    ):
        from leaf.pages.render_check import command

        def drawn(page_dir, snapshot, run, *, render, screens=True):
            window = command.Desktop(1280, 720, "none, in the fast tests")
            return command.BrowserCheck(["page code"], window, "none")

        monkeypatch.setattr(command, "browser_check", drawn)
        monkeypatch.setattr(command, "starting_browser", nullcontext)
        monkeypatch.setattr(command, "starting_render_check", nullcontext)


@pytest.fixture(autouse=True)
def commands_leave_the_workers_signals(monkeypatch):
    """A command a test runs in process through `CliRunner` is its process's entry
    point, and takes signals as one: `leaf wait` unwinds on SIGTERM and SIGHUP
    (`leases.release_on_termination`). In process those would be the worker's
    handlers for every later test, so each invocation's handlers last only while it
    runs, as `CliRunner` already keeps its streams. A test of how a command ends on
    a signal runs it as a process (`test_claims`)."""
    isolation = CliRunner.isolation

    @contextmanager
    def isolated(self, *args, **kwargs):
        held = {
            number: signal.getsignal(number)
            for number in (signal.SIGINT, signal.SIGTERM, signal.SIGHUP)
        }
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
    encode = state_model.Record.encode

    def checked(record, value):
        written = encode(record, value)
        stored = json.loads(written)
        del stored["format"]
        if error := schema_error(with_leaf_resources(record.schema), stored):
            raise AssertionError(
                f"a {record.kind} record that fails its schema: {error}"
            )
        return written

    monkeypatch.setattr(state_model.Record, "encode", checked)
