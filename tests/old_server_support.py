"""What the last tests that run Leaf's Python server share. The files a TypeScript test
is about to replace read it through `interact_support.__getattr__`, so that dropping them
edits nothing else; a test that stays imports it by name. It goes with `src/leaf/`, and
with it that `__getattr__` and `interact_support.pytest_plugins`."""

import http.cookiejar
import json
import os
import re
import secrets
import urllib.error
import urllib.parse
import urllib.request
from contextlib import contextmanager, nullcontext
from functools import cache
from pathlib import Path

import pytest
from click.testing import CliRunner, Result
from interact_support import (
    ROOT,
    TOKEN,
    append_carried_log_record,
    over_current_words,
    wait_for,
)
from leaf_support import (
    now_iso,
    read_events,
    run_leaf,
    state_home,
    stop_page,
)

from leaf.agents import delivery as delivery_model
from leaf.agents import presence as presence_model
from leaf.base import harness as harness_model
from leaf.base import leases as leases_model
from leaf.base import page_memory as page_memory_model
from leaf.base import server as server_model
from leaf.base import service as service_model
from leaf.base import sessions as sessions_model
from leaf.base.findings import Finding
from leaf.commands import cli as cli_model
from leaf.commands import session as session_model
from leaf.pages import hosting as hosting_model
from leaf.records import event_contracts as event_contracts_model
from leaf.records import transaction as transaction_model
from leaf.records.event_contracts import hand_over
from leaf.source import layer as layer_model
from leaf.source.package import read_package
from leaf.source.registry.schema import with_leaf_resources
from leaf.source.registry.validation import incoming_registry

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


def composed_sheet(path: Path, root: Path) -> str:
    """One sheet of the package at `root` as a page receives it (`Package.sheet`)."""
    name = path.relative_to(root).as_posix()
    return read_package(root, (name,), ()).sheet(name).text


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


@cache
def model_layer(*packages: str) -> dict:
    """The vocabulary `page init` vendors for one package selection, a path in it
    naming a package from the checkout's root, as `./tests/fixtures/packages/work`.

    Composed from the packages rather than read back out of a page, and
    cached per selection, because every stated page asking for the same packages
    is asking for the same registry. Nothing may mutate what this returns.
    """
    return incoming_registry(layer_model.layer_inputs(packages, base=ROOT))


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


def stamp_version(d, text="stamped"):
    """Stamp the source as the next version, through `page stamp`'s own path.

    The stamped version is the user-seen baseline: `page check` compares against
    the last one, and an action can only ever be made against one the server
    exposed. Returns the stamp's `version` event."""
    from leaf.records.stamping import cmd_stamp

    return cmd_stamp(d, text)


@cache
def _served_state_validator(against: tuple[str, ...]):
    """`server/serving/state.schema.json`, with the `leaf:` schemas it refers to
    (`registry.schema.leaf_resources`), taking any of `against`: `answer`, a
    complete `/api/state` answer, `null`, or one of its definitions by name."""
    from leaf.source.registry.schema import json_validator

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


@contextmanager
def fresh_process():
    """What a newly started process holds of every page: nothing (`page_memory`)."""
    kept = page_memory_model._memories
    page_memory_model._memories = page_memory_model.PageMemories()
    try:
        yield
    finally:
        page_memory_model._memories = kept


def write_handover(page_dir):
    """Write a `handover` directly, for a test whose subject is how one behaves
    (handing over saved source or clearing starts)."""
    with transaction_model.PageTransaction(page_dir) as page:
        return hand_over(page)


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


def claim_for_codex(page_dir, request):
    """Claim the page for a Codex task listening on it, as App Server's adapter does."""
    claim = record_claim(page_dir, id="codex-thread", harness="codex", agent="Codex")
    lease_path = leases_model.waiter_lease_path(page_dir, claim["id"])
    assert lease_path is not None
    lease = leases_model.take_wait_lease(lease_path)
    assert lease
    request.addfinalizer(lease.close)
    write_handover(page_dir)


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
