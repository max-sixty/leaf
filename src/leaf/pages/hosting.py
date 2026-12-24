"""A page's server: how one starts, takes another's place and ends, and the claims a
session publishes with or without one.

The page's record (`server.SERVICE`) says whether to serve it, where, and which server
has it. A server runs while it holds `SERVER_LOCK` and the record names it
(`server.running_server`). Whatever changes either file, or the page's claim, holds the
page's serving lock (`leases.serving_locked`) from the reading it decides by until the
change is complete, and hands the lock to the process it starts.

Every start is one `PageServer`, which itself ends the server it replaces, once it has
loaded this Leaf and judged the page. So a start left at a deadline, or whose starter
was killed, still finishes, and one that is refused early leaves the page as it was
served. A server knows nothing of who holds the page: the starter publishes the claim
last (`start_page`), and a `session` server nobody holds retires
(`server_lifetime.stop_when_service_ends`).

HTTP dependencies load when a server is constructed, so stopping or starting one doesn't
load the server stack in the client process.
"""

from __future__ import annotations

import contextlib
import errno
import functools
import json
import logging
import secrets
import shlex
import socket
import sys
import threading
import time
import traceback
from collections.abc import Callable, Generator, Mapping
from pathlib import Path
from typing import TYPE_CHECKING, Any, NoReturn

from leaf.base.claims import claim_path, remove_claim
from leaf.base.detached import StillStarting, start_detached
from leaf.base.findings import Finding, note, with_held
from leaf.base.harness import claim_harness, session_harness
from leaf.base.harnesses.base import Harness
from leaf.base.leases import (
    ServerChanging,
    end_if_terminated,
    lock_is_held,
    serving_locked,
)
from leaf.base.loaded_copy import load_copy
from leaf.base.locations import paths_same
from leaf.base.machine import caller_exited, user_instructions
from leaf.base.refusals import Refused
from leaf.base.schema import ANSWER_INSTRUCTION, SERVER_LOCK, SERVICE_FILE
from leaf.base.server import (
    SERVICE,
    host_key,
    page_access,
    page_origin,
    page_url,
    read_service,
    running_server,
    write_service,
)
from leaf.base.service import (
    claim_is_active,
    held_elsewhere,
    page_claim,
    page_holder,
    prepare_claim,
    refuse_held,
    retire_dead_sessions,
)
from leaf.base.state import EVENTS_FILE, flocked
from leaf.log.event_log import write_json_line
from leaf.log.observation_log import expire_observations
from leaf.records.transaction import PageTransaction, held_pages, reading_page
from leaf.serving.server_lifetime import (
    exit_serving,
    exit_serving_on_signals,
    fault_detail,
    stop_when_service_ends,
)
from leaf.source.layer import other_serving_leaf, payload_provenance
from leaf.source.registry.storage import require_layer

if TYPE_CHECKING:
    import asyncio

    from leaf.base.record_types import ServiceRecord

# How long a stopping server lets its clients finish before it drops their
# connections (`_page_uvicorn`). A page's answers take milliseconds, so a client
# still unfinished after this has stopped sending or reading. It is generous, so a
# route slowed by a loaded machine still delivers its answer.
STOP_GRACE_SECONDS = 30

# How long the server keeps an idle keep-alive connection before closing it. A
# client that pools connections reuses an idle one until its own idle timeout, and a
# request it sends on a connection the server is closing at that moment is lost
# unanswered. The Workers runtime keeps its connections to a leaf.page container for
# 5 s (`kj::HttpClientSettings::idleTimeout`), uvicorn's default keep-alive too, and
# a request that reuses a connection idle for 5 s then fails as "Network connection
# lost". A server that outlasts the client's pool leaves every idle close to the
# client.
KEEP_ALIVE_SECONDS = 60


def listening_socket(bind: str, port: int) -> socket.socket:
    """Open a listening socket, rebinding a fixed address over TIME_WAIT/FIN_WAIT_2.

    A new service asks the OS for an ephemeral port with zero; a restart binds
    its recorded port again. Setting SO_REUSEADDR lets a fixed-port restart
    pass TIME_WAIT and FIN_WAIT_2 left by connections the previous server
    closed (on Linux every bind sets it, because Linux passes TIME_WAIT only
    when the accepting listener also set it; on BSD/macOS leaving it off for
    port 0 keeps fresh ephemeral picks off any existing listener).

    A host stated beyond this machine binds both IP families. Only `::` falls back
    to IPv4 when IPv6 is unavailable; a literal IPv6 address never widens to every
    interface.
    """

    def bound(family: int, host: str) -> socket.socket:
        sock = socket.socket(family, socket.SOCK_STREAM)
        try:
            # Accepted connections inherit it. asyncio sets it only on a socket whose
            # `proto` names TCP, and one accepted on macOS never does.
            sock.setsockopt(socket.IPPROTO_TCP, socket.TCP_NODELAY, 1)
            if sys.platform == "linux" or port:
                sock.setsockopt(socket.SOL_SOCKET, socket.SO_REUSEADDR, 1)
            if family == socket.AF_INET6:
                sock.setsockopt(socket.IPPROTO_IPV6, socket.IPV6_V6ONLY, 0)
            sock.bind((host, port))
            sock.listen(socket.SOMAXCONN)
        except BaseException:
            sock.close()
            raise
        return sock

    if ":" not in bind:
        return bound(socket.AF_INET, bind)
    try:
        return bound(socket.AF_INET6, bind)
    except OSError as error:
        if error.errno != errno.EAFNOSUPPORT or bind != "::":
            raise
        return bound(socket.AF_INET, "0.0.0.0")


class LeafHTTPServer:
    """One page's HTTP server: uvicorn over the endpoint each request becomes.

    The listening socket is opened here rather than by uvicorn, so the address is
    a fact before anything serves on it — a port the caller records, and a taken one
    that raises out of the constructor instead of exiting the process. Serving hands
    uvicorn a duplicate, which it closes when serving ends. The owner closes this
    server only after that loop returns, or after joining its serving thread; that
    releases the original socket.

    `server_id` names the serving process on every answer. Startup recovery uses it
    to detect a replacement after failure. Page records survive process replacement,
    including website records restored from the Durable Object; an already-presented
    document keeps its state and drafts across that replacement. Uvicorn owns signal
    handling and the order of a stop; every page response completes, and the one a tab
    holds for its news ends once the stop sets `ending`, so no response needs an
    application signal wrapper. The stop's timing is this server's own
    (`_page_uvicorn`).
    """

    # Initialized by http.page_app while constructing the server application.
    samples: dict
    # Optional hook invoked once a browser event is admitted on this server's page
    # (http_routes.accept_event_route), wired to PageListingPublisher.nudge so
    # neighbors see updates without waiting for the next presence tick.
    on_admitted: Callable[[], None] | None = None

    def __init__(self, address, endpoint) -> None:
        # Requests run on a thread pool, and the first to validate imports jsonschema
        # (`registry/schema.py`). jsonschema's submodules import their package, so one
        # thread importing the package while another imports a submodule first
        # deadlocks on CPython's per-module import locks, and that request answers 500.
        # The server loads the package before any request can.
        import jsonschema  # noqa: F401
        import uvicorn

        from leaf.serving.http import page_app

        self.endpoint = endpoint
        self.server_id = secrets.token_hex(16)
        # Leaf says what it has to say on its own streams: the URL, the lifetime
        # note, and the page's own errors. A server with a logging voice of its own
        # would write a line per refused request into the streams a foreground
        # `server run` is read from. Silenced here because the writes are uvicorn's
        # own and nothing reads them: `log_config=None` configures no handler, which
        # leaves logging's last-resort one printing to stderr.
        for name in ("uvicorn", "uvicorn.error", "uvicorn.access"):
            logger = logging.getLogger(name)
            logger.handlers = [logging.NullHandler()]
            logger.propagate = False
        # Preload uvicorn's HTTP protocol, lifespan, and event-loop modules before
        # its record names the server, so an in-place update replacing `.venv`
        # right after startup cannot crash `serve_forever()` on a lazy import.
        config = uvicorn.Config(
            page_app(endpoint, self),
            log_config=None,
            access_log=False,
            timeout_keep_alive=KEEP_ALIVE_SECONDS,
            lifespan="off",
            # A page speaks HTTP. Left on, an upgrade would arrive as a scope the
            # page's own gate never sees, ahead of the key and the page's routes.
            ws="none",
            # `http_security.apply_loopback_proxy_headers` owns loopback proxy headers.
            proxy_headers=False,
            # uvicorn would date answers from its tick (`_page_uvicorn`), so each dates
            # itself (`http.PageEndpoint.__call__`).
            date_header=False,
        )
        config.load()
        config.get_loop_factory()
        self._uvicorn = _page_uvicorn()(config)
        self.socket = listening_socket(*address)
        self.server_address: tuple[str, int] = self.socket.getsockname()[:2]

    def fileno(self) -> int:
        return self.socket.fileno()

    def serve_forever(self) -> None:
        """Serve on the current thread until `shutdown` or a handled signal."""
        if self._uvicorn.should_exit:
            return
        # uvicorn answers a stop once it is serving; one whose raise a finalizer
        # discarded before then ends the process here (`release_on_termination`).
        end_if_terminated()
        listener = self.socket.dup()
        try:
            self._uvicorn.run(sockets=[listener])
        finally:
            listener.close()

    def shutdown(self) -> None:
        """Ask the serving loop to stop, from any thread."""
        self._uvicorn.should_exit = True
        self._uvicorn.wake()

    @property
    def ending(self) -> asyncio.Event:
        """Set on the serving loop once a stop begins, by `shutdown` or by a signal
        uvicorn handles, so a held answer ends rather than holding the stop open
        (`serving/news.py`)."""
        return self._uvicorn.ending

    def server_close(self) -> None:
        """Release the listening socket after the serving loop has ended."""
        self.socket.close()
        self.samples.clear()


@functools.cache
def _page_uvicorn():
    """Uvicorn's server, asleep until a request or a stop, and never waiting on a
    client for longer than `STOP_GRACE_SECONDS`.

    Uvicorn ticks every 0.1 s for as long as it serves, to notice `should_exit` and
    keep its `Date` header current, then sleeps a fixed 0.1 s after asking each
    connection to finish and polls every 0.1 s until they have. A page's server runs
    all day, mostly with nobody reading, and the browser suite stops one per test. So
    here it ticks once, whatever sets `should_exit` also calls `wake()`, and the stop
    polls at 5 ms. The order is uvicorn's: close the listeners, ask each connection to
    finish, and wait for the connections and their requests, unless a second signal
    forces the exit.

    The stop first sets `ending`, which ends each answer a tab holds open for its news
    (`serving/news.py`), since uvicorn waits for every response to finish. Two
    departures keep a client from holding the stop open. Uvicorn asks only the
    connections it has made when the stop begins, but the listener may already have
    accepted one, such as a browser's preconnect, that asyncio makes a moment later;
    an idle one of those stayed open for as long as its client kept it. So each poll
    asks every connection it has not asked yet, and the wait lasts until the servers
    report every connection gone. And a client that stops sending its request or
    reading its answer keeps that request in flight forever, so after
    `STOP_GRACE_SECONDS` the stop drops every connection still open. Uvicorn's own
    graceful-shutdown timeout cancels the requests instead; cancelling cannot stop a
    route running on a worker thread, so the stop goes on waiting for them, and no
    route is left writing into a page its owner has removed. Lifespan shutdown is
    absent because a page server sets no lifespan. Built on first use, since uvicorn
    loads only when a server is constructed.
    """
    import asyncio

    import uvicorn

    class PageUvicorn(uvicorn.Server):
        _loop: asyncio.AbstractEventLoop | None = None
        _woken: asyncio.Event | None = None

        def __init__(self, config) -> None:
            super().__init__(config)
            self.ending = asyncio.Event()

        async def main_loop(self) -> None:
            self._woken = asyncio.Event()
            self._loop = asyncio.get_running_loop()
            # The tick sets the headers every answer carries.
            if not await self.on_tick(0):
                await self._woken.wait()

        def handle_exit(self, sig, frame) -> None:
            super().handle_exit(sig, frame)
            self.wake()

        def wake(self) -> None:
            if self._loop is None or self._woken is None:
                return  # not serving yet; the tick reads `should_exit`
            # A loop that already closed has already stopped: nothing to wake.
            with contextlib.suppress(RuntimeError):
                self._loop.call_soon_threadsafe(self._woken.set)

        async def shutdown(self, sockets=None) -> None:
            self.ending.set()
            for server in self.servers:
                server.close()
            for sock in sockets or []:
                sock.close()
            loop = asyncio.get_running_loop()
            drop_at = loop.time() + STOP_GRACE_SECONDS
            closed = asyncio.gather(*(server.wait_closed() for server in self.servers))
            state = self.server_state
            asked = set()
            while (
                state.connections or state.tasks or not closed.done()
            ) and not self.force_exit:
                for connection in state.connections - asked:
                    connection.shutdown()
                asked |= state.connections
                if loop.time() >= drop_at:
                    for connection in state.connections:
                        connection.transport.abort()
                await asyncio.sleep(0.005)

    return PageUvicorn


class TemporaryPageServer:
    """Serve one page on loopback for the lifetime of this process.

    The server owns a per-instance access key and no durable service record or page
    claim. Browser tests and automation therefore exercise the real HTTP and event-log
    boundary without enrolling the page in an agent session's delivery loop.
    """

    def __init__(
        self,
        page_dir: Path,
        *,
        token: str | None = None,
        port: int = 0,
        page_options: dict | None = None,
    ) -> None:
        from leaf.serving.http import page_endpoint

        self.page_dir = page_dir
        self.token = token or secrets.token_urlsafe(16)
        self.httpd = LeafHTTPServer(
            ("127.0.0.1", port),
            page_endpoint(page_dir, self.token, **(page_options or {})),
        )
        self._thread = None
        self._closed = False

    @property
    def origin(self) -> str:
        return page_origin("127.0.0.1", self.port)

    @property
    def port(self) -> int:
        return self.httpd.server_address[1]

    @property
    def url(self) -> str:
        return page_url(self.page_dir, "127.0.0.1", self.port, self.token)

    @property
    def running(self) -> bool:
        return not self._closed and self._thread is not None and self._thread.is_alive()

    def start(self):
        """Start the server in a thread owned by this object."""
        if self._closed or self._thread is not None:
            raise RuntimeError("temporary page server cannot be started twice")
        self._thread = threading.Thread(target=self.httpd.serve_forever, daemon=True)
        self._thread.start()
        return self

    def run(self) -> None:
        """Serve on the current thread until the process is interrupted."""
        if self._closed or self._thread is not None:
            raise RuntimeError("temporary page server is already running")
        try:
            self.httpd.serve_forever()
        finally:
            self.httpd.server_close()
            self._closed = True

    def close(self) -> None:
        """Stop a threaded server and release its socket.

        A threaded server shares its process with its caller, which may reuse or
        remove the page as soon as this returns, so the stop waits for the requests
        already in flight rather than leaving them writing into a page nobody owns.
        """
        if self._closed:
            return
        self.httpd.shutdown()
        if self._thread is not None:
            self._thread.join()
        self.httpd.server_close()
        self._closed = True

    def __enter__(self):
        return self.start()

    def __exit__(self, *_exc) -> None:
        self.close()


def cmd_serve_temporary(
    page_dir: Path,
    host: str | None = None,
    *,
    port: int | None = None,
    write: Callable[[dict], object] = write_json_line,
) -> None:
    """Run the process-owned page server used by browser automation, which binds
    loopback only and so refuses a `host`.

    No record names this server, so `server stop` can't reach it. It serves until
    it is interrupted or the process that ran it exits (`machine.caller_exited`),
    so a caller killed before it could stop the server, such as a timed-out test,
    leaves nothing serving. It checks that process once a second."""
    if host:
        raise Refused("a temporary server is loopback-only; omit --host")
    exited = caller_exited()
    try:
        server = TemporaryPageServer(page_dir, port=port or 0)
    except OSError as error:
        raise Refused(f"can't serve {page_dir}: {error}") from error
    write(with_held({"url": server.url, "lifetime": "temporary"}))

    def stop_with_caller() -> None:
        while not exited():
            time.sleep(1.0)
        server.httpd.shutdown()

    threading.Thread(target=stop_with_caller, daemon=True).start()
    server.run()


def server_reading(page_dir: Path) -> dict:
    """What a started server serves, beside its URL: the page, the server's lifetime
    with the command that stops a persistent one, and the Leaf serving it
    (`payload_provenance`).

    The lifetimes are indistinguishable from the terminal until, hours later, one
    process is gone and the other isn't, so the start states which it is beside the
    URL."""
    service = read_service(page_dir)
    assert service is not None  # a started server has recorded itself
    reading = {"page": str(page_dir), "lifetime": service["lifetime"]}
    if service["lifetime"] == "persistent":
        reading["stop"] = f"leaf server stop {shlex.quote(str(page_dir))}"
    return reading | {"runtime": service["runtime"]}


def started_server(page_dir: Path, url: str, *, harness: Harness | None = None) -> dict:
    active = harness if harness is not None else session_harness()
    sidecar = active.sidecar_url() if active is not None else None
    if sidecar:
        note(Finding("sidecar-handoff", values={"url": sidecar}))
    return {
        "url": url,
        **({"sidecar_url": sidecar} if sidecar else {}),
        **server_reading(page_dir),
    }


def preparing_delivery(
    harness: Harness, deadline: float | None = None
) -> contextlib.AbstractContextManager:
    """Prepare `harness`'s watcher before the caller publishes its page, and retain
    it until then. A harness with a detached adapter (`Harness.adapter`) starts or joins it
    (`codex_adapter.preparing_adapter`, which a hook's `deadline` bounds); hooks,
    push wakes, or a host own every other harness's delivery, which needs no
    process of its own. It comes before the page's serving lock
    (`leases.serving_locked`), since the adapter takes that lock under its own."""
    if not harness.adapter:
        return contextlib.nullcontext()
    from leaf.agents.codex_adapter import preparing_adapter

    return preparing_adapter(harness, deadline)


def claim_for_harness(page_dir: Path, harness: Harness) -> None:
    """Prepare `harness`'s delivery and publish its claim on `page_dir`."""
    claim = prepare_claim(harness, page_dir)
    with preparing_delivery(harness), serving_locked(page_dir):
        _publish(page_dir, claim)


def _publish(page_dir: Path, claim: dict) -> None:
    with PageTransaction(page_dir) as page:
        page.publish(claim)


def hide_from_git(page_dir: Path) -> None:
    """Keep a page in a project's `.leaf/` out of the project's Git. An agent whose
    sandbox lets it write only the project keeps its pages there
    (`skills/leaf/SKILL.md`, "Author the page"). Each page ignores itself, as a
    virtual environment does, so Git never offers the user's comments for a commit,
    and lists the user's own files in `.leaf/` as before."""
    ignore = page_dir / ".gitignore"
    if ".leaf" in page_dir.parts and not ignore.exists(follow_symlinks=False):
        ignore.write_text("*\n")


def handoff_page(page_dir: Path) -> dict:
    """Activate the saved source and return a compact summary of where the page
    stands (`on_user`, `on_agent`, `source_error`), with `user_instructions` first
    when `instructions` is set in `config.toml`.

    Updates still owed an answer are noted with the command that answers each, and so
    is a session nothing hands its input (`Harness.hooks_silent`).
    Returns an empty dict when this Leaf cannot write the page (for example,
    when `page claim` takes an older-protocol page whose renewal failed so the
    caller can repair it with `page init`)."""
    from leaf.records.activity import answer_command
    from leaf.records.event_contracts import write_refusal
    from leaf.records.revisioning import activated_page
    from leaf.serving.served_state.context import read_page
    from leaf.serving.served_state.page import read_served_page

    if (harness := session_harness()) is not None and harness.hooks_silent():
        note(Finding("hooks-silent", values={"page": str(page_dir)}))
    if write_refusal(page_dir) is not None:
        return {}
    instructions = user_instructions()
    # A page the agent moved here since `page init` isn't hidden yet.
    hide_from_git(page_dir)
    with activated_page(page_dir) as (page, activation):
        context = read_page(page_dir, page.events)
        served = read_served_page(context).state
        owed = context.work.answers
    if owed:
        answers = [answer_command(item["answer"], page_dir) for item in owed]
        note(Finding("page-open-owes", values={"answers": answers}))
    active = served["active"]
    view = (
        served["browser"]["views"][str(active["revision"])]
        if active is not None and served["browser"] is not None
        else None
    )
    lists = view["on_lists"] if view is not None else {"on_user": [], "on_agent": []}
    result = {
        "on_user": len(lists["on_user"]),
        "on_agent": len(lists["on_agent"]),
        "source_error": activation.error,
    }
    return {"user_instructions": instructions, **result} if instructions else result


def _refuse_other_owned(
    page_dir: Path,
    harness: Harness,
    *,
    offer_persistent: bool = False,
) -> None:
    """Refuse a session claim on `page_dir` while `harness`'s session holds another page."""
    held = held_pages(harness.session)
    if not held or any(paths_same(page, page_dir) for page in held):
        return
    options = [
        "for a second page the user will use, `--alongside`",
        "close each finished page with `leaf page close <page>`",
    ]
    if offer_persistent:
        options.insert(
            0,
            "to try a copy out, `--lifetime persistent` serves it and no session "
            "hears its input, until `leaf server stop`",
        )
    raise Refused(
        f"this session already holds {', '.join(map(str, held))}; "
        f"{'; '.join(options[:-1])}; or {options[-1]}"
    )


def cmd_claim(page_dir: Path, *, alongside: bool = False) -> dict:
    """Connect delivery before publishing ownership, without starting a server.

    Refuses a page a newer Leaf made, which this one, and so a session whose hooks
    run it, can't read. An older page passes, since the claim's caller renews it."""
    from leaf.records.event_contracts import write_refusal
    from leaf.source.registry.storage import IncompatibleLayer

    harness = session_harness()
    if harness is None:
        raise Refused("only an agent session can claim a page")
    refusal = write_refusal(page_dir)
    if refusal is not None and refusal.code == "newer-layer":
        raise IncompatibleLayer([refusal])
    if not alongside:
        _refuse_other_owned(page_dir, harness)
    claim_for_harness(page_dir, harness)
    return {"session": harness.session}


@contextlib.contextmanager
def _dropping_claim(page_dir: Path, verb: str) -> Generator[dict | None]:
    """Refuse while another session holds `page_dir`, yield its stored claim,
    and remove it when the block finishes. Holds the serving lock and the log's
    lock, under which a wake rewrites the claim (`PageTransaction.update_wake`)."""
    with serving_locked(page_dir), flocked(page_dir / EVENTS_FILE):
        if (holder := held_elsewhere(page_dir, session_harness())) is not None:
            raise Refused(
                f"{page_dir} is held by {holder}; only that session can {verb} it"
            )
        claim = page_claim(page_dir)
        yield claim
        remove_claim(claim_path(page_dir))


def cmd_close(page_dir: Path) -> dict:
    """Finish `page_dir` by dropping this session's claim once nothing on the
    page still owes work (`presence.page_debt`).

    Closing over an event nobody has answered ends the leaf on a user still owed
    one — unread, or read and left. It counts the watcher's whole batch, not the
    user-facing count, so a worker's report cannot be left in place as
    provisional state forever either. The answers it holds the page for are
    `activity.blocking_answers`, a started update's included: the Stop hook
    lets the turn that started one end over it, but closing the page answers
    nothing. It holds the page for every open own task too, which only its ending
    discharges. Holds the serving lock and the log's lock so the ownership
    check, the debt check, and the claim's removal are ordered against a server
    start, an appended event, or a wake."""
    from leaf.agents.presence import page_debt
    from leaf.base.event_reader import read_events
    from leaf.records.activity import unanswered

    with _dropping_claim(page_dir, "close") as claim:
        with reading_page(page_dir):
            events = read_events(page_dir)
        debt = page_debt(page_dir, events)
        active = claim if claim_is_active(claim) else None
        harness = claim_harness(active)
        if debt.unacknowledged:
            holder = page_holder(page_dir, claim, None)
            if harness:
                remedy = harness.input_unpicked(
                    page_dir, listening=debt.state["listening"]
                )
            elif isinstance(holder, str):
                remedy = (
                    f"{holder} holds the page; `leaf server start {page_dir}` in an "
                    "agent session takes it over."
                )
            else:
                remedy = "`leaf wait` prints them."
            raise Refused(
                f"{debt.unacknowledged} event{'s' if debt.unacknowledged != 1 else ''} not acknowledged, "
                f"so the page cannot close yet. {remedy}"
            )
        if debt.owed:
            raise Refused(
                f"{unanswered(debt.owed, page_dir, 'acknowledged')}; answer before closing. "
                + ANSWER_INSTRUCTION
            )
        # An own task is work the agent still owes, which closing the page would leave
        # open on a page nobody holds.
        if debt.own_tasks:
            named = "; ".join(
                f"{task['id']} ({task['prompt']['text']})" for task in debt.own_tasks
            )
            raise Refused(
                f"{len(debt.own_tasks)} open task{'s' if len(debt.own_tasks) != 1 else ''}: {named}. "
                "End each before closing with "
                '`leaf task status <page> <id> done --text "<where the result is>"`, or '
                '`leaf task status <page> <id> dropped --text "<why>"`.'
            )
    return {"session": claim["id"] if claim else None}


def cmd_release(page_dir: Path) -> dict:
    """Remove `page_dir`'s claim unless another session holds the page, without
    requiring its log to be readable, so a page this Leaf can't read can be
    released. When the log is readable, notes any unread input, answers owed, or
    open tasks left behind (`page-released-with-work`)."""
    from leaf.agents.presence import page_debt
    from leaf.base.event_reader import read_events
    from leaf.base.refusals import PageUnreadable
    from leaf.records.event_contracts import write_refusal

    left_behind = None
    with _dropping_claim(page_dir, "release") as claim:
        if claim is not None and write_refusal(page_dir) is None:
            with contextlib.suppress(PageUnreadable), reading_page(page_dir):
                debt = page_debt(page_dir, read_events(page_dir))
                if debt.unacknowledged or debt.owed or debt.own_tasks:
                    left_behind = {
                        "page": str(page_dir),
                        "unacknowledged": debt.unacknowledged,
                        "owed": len(debt.owed),
                        "tasks": len(debt.own_tasks),
                    }
    if left_behind is not None:
        note(Finding("page-released-with-work", values=left_behind))
    return {"session": claim["id"] if claim else None}


def end_server(page_dir: Path, *, stopping: bool = False) -> bool:
    """End the page's server, and return once its process has gone, saying whether it had
    one. The record goes on saying whether to serve the page, unless this is a stop.

    A record of another shape goes too, which ends the server that runs under it."""
    ran = lock_is_held(page_dir / SERVER_LOCK)
    for other in SERVICE.others(page_dir / SERVICE_FILE):
        other.unlink(missing_ok=True)
    if service := read_service(page_dir):
        enabled = service["enabled"] and not stopping
        write_service(page_dir, {**service, "enabled": enabled, "server_id": ""})
    with flocked(page_dir / SERVER_LOCK):
        return ran


class PageServer:
    """The process serving a page, up and named by the page's record once this is
    built, for a caller that holds the page's serving lock.

    It loads this Leaf and judges the page first, so a page this Leaf can't serve stays
    with the server it has, as does one refused the new port it asks for. Then that
    server ends and this one takes its place.
    `service` gives the `host`, `bind`, `lifetime` and any fixed `port` to serve at."""

    def __init__(self, page_dir: Path, service: Mapping[str, Any]) -> None:
        from leaf.serving.http import page_endpoint

        self.page_dir = page_dir
        endpoint = page_endpoint(page_dir, host_key())
        runtime = payload_provenance(include_path=True)
        load_copy()
        address = (service["bind"], service.get("port", 0))
        before = read_service(page_dir)
        if before is None or before["port"] == address[1]:
            end_server(page_dir)
        try:
            self.httpd = LeafHTTPServer(address, endpoint)
        except OSError as error:
            raise Refused(
                f"can't serve {page_dir} at {page_origin(*address)}: {error}. "
                "`leaf server start` serves it elsewhere with `--port PORT`, or "
                "with `--host NAME` where this machine no longer has the "
                "address; the user then needs the URL it prints"
            ) from error
        end_server(page_dir)
        self._running = contextlib.ExitStack()
        lease = self._running.enter_context(flocked(page_dir / SERVER_LOCK))
        lease.truncate(0)
        lease.write(self.httpd.server_id.encode())
        lease.flush()
        port = self.httpd.server_address[1]
        self.url = page_url(page_dir, service["host"], port, host_key())
        exit_serving_on_signals(page_dir)
        write_service(
            page_dir,
            {
                "host": service["host"],
                "bind": service["bind"],
                "port": port,
                "enabled": True,
                "lifetime": service["lifetime"],
                "runtime": runtime,
                "server_id": self.httpd.server_id,
            },
        )

    def run(self) -> NoReturn:
        """Serve until the page's service ends."""
        from leaf.agents.delivery import retire_gone_deliveries
        from leaf.serving.handover_pass import HandoverPass
        from leaf.serving.page_listing_publisher import PageListingPublisher

        server_id = self.httpd.server_id
        publisher = PageListingPublisher(self.page_dir, server_id, self.url)
        self.httpd.on_admitted = publisher.nudge
        for work in (
            publisher.run,
            functools.partial(HandoverPass(self.page_dir).run, publisher.moved),
            retire_gone_deliveries,
            retire_dead_sessions,
            expire_observations,
            functools.partial(stop_when_service_ends, self.page_dir, server_id),
        ):
            threading.Thread(target=work, daemon=True).start()
        detail = None
        try:
            self.httpd.serve_forever()
        except BaseException as error:
            # exit_serving skips the interpreter's exception report.
            traceback.print_exc()
            detail = fault_detail(error)
        exit_serving(1, self.page_dir, "serve-ended", detail=detail)


def _spawn(
    page_dir: Path,
    service: Mapping[str, Any],
    lock: int,
    deadline: float | None = None,
) -> str:
    """Start a `PageServer` in a process of its own (`leaf server _serve`) and return its
    URL, or leave it to come up by itself at `deadline` (`detached.StillStarting`). Any
    account on the machine can read its command line, so that holds only what a
    `PageServer` reads."""
    read = ("host", "bind", "port", "lifetime")
    wanted = {key: service[key] for key in read if key in service}
    return start_detached(
        ["server", "_serve", str(page_dir), json.dumps(wanted)],
        harness=None,
        what=f"the server for {page_dir}",
        lock=lock,
        deadline=deadline,
    )["url"]


def start_page(
    page_dir: Path,
    host: str | None = None,
    persistent: bool = False,
    *,
    port: int | None = None,
    alongside: bool = False,
    claim: dict | None,
    serve: Callable[[Path, Mapping[str, Any], int], str] | None = None,
) -> str:
    """Serve the page with this Leaf at its recorded address, or the one `host` and
    `port` give, and then take it for this session by the prepared `claim`, where there
    is one. A server already up is replaced only where it runs another Leaf or the
    arguments change how it serves. Returns its URL. A refusal leaves the page with whoever held it."""
    harness = session_harness()
    with contextlib.ExitStack() as held:
        if claim is not None:
            assert harness is not None
            if not alongside:
                _refuse_other_owned(page_dir, harness, offer_persistent=True)
            held.enter_context(preparing_delivery(harness))
        lock = held.enter_context(serving_locked(page_dir))
        access = page_access(page_dir, host, port)
        lifetime = (
            "persistent"
            if persistent or claim is None or access.get("lifetime") == "persistent"
            else "session"
        )
        running = running_server(page_dir)
        if (
            running is None
            or any(access.get(key) != running[key] for key in ("host", "bind", "port"))
            or (persistent and running["lifetime"] != "persistent")
            or other_serving_leaf(page_dir) is not None
        ):
            if claim is None:
                refuse_held(page_dir, harness)
            url = (serve or _spawn)(page_dir, {**access, "lifetime": lifetime}, lock)
        else:
            require_layer(page_dir)
            url = running["url"]
        if claim is not None:
            _publish(page_dir, claim)
    return url


def run_page(
    page_dir: Path,
    host: str | None,
    persistent: bool,
    *,
    port: int | None,
    claim: dict | None,
    write: Callable[[dict], object] = write_json_line,
) -> None:
    """`start_page` with the server in this process, printing where it serves."""
    here: list[PageServer] = []

    def serve(page_dir: Path, service: Mapping[str, Any], _lock: int) -> str:
        here.append(PageServer(page_dir, service))
        return here[0].url

    url = start_page(
        page_dir, host, persistent, port=port, alongside=True, claim=claim, serve=serve
    )
    write(with_held(started_server(page_dir, url)))
    for server in here:
        server.run()


def _meant_to_serve(page_dir: Path) -> ServiceRecord | None:
    """The page's service, where it should be served though no server may be up: it
    wasn't stopped, and a `session` one has a session holding it."""
    service = read_service(page_dir)
    if service is None or not service["enabled"]:
        return None
    held = service["lifetime"] == "persistent" or claim_is_active(page_claim(page_dir))
    return service if held else None


def revive(
    page_dir: Path, harness: Harness | None, *, deadline: float | None = None
) -> str | None:
    """Serve the page again at its address, for the session `harness` names, unless a
    server is up by the time the page's serving lock is free, and return its URL. A hook passes its
    `deadline`, and a start not up by then goes on without it."""
    with serving_locked(page_dir, deadline=deadline) as lock:
        if running_server(page_dir):
            return None
        refuse_held(page_dir, harness)
        if (service := _meant_to_serve(page_dir)) is None:
            raise Refused(
                f"{page_dir} was stopped, or no session holds it; not reviving"
            )
        return _spawn(page_dir, service, lock, deadline)


@contextlib.contextmanager
def restarting_server(
    page_dir: Path,
    harness: Harness | None,
    *,
    lock: int,
    deadline: float | None = None,
):
    """Hold the page's server down for the block, which changes what a server reads as
    it starts, and bring it back after, whether or not the block succeeds, noting a
    refusal. The caller holds the page's serving lock, `lock`. A page nobody means to
    serve stays down.

    A hook past its `deadline` is refused where a server is up, which goes on serving."""
    refuse_held(page_dir, harness)
    if (
        deadline is not None
        and time.monotonic() >= deadline
        and lock_is_held(page_dir / SERVER_LOCK)
    ):
        raise ServerChanging(
            f"the hook had no time left to replace {page_dir}'s server"
        )
    was_up = end_server(page_dir)
    try:
        yield
    finally:
        if service := _meant_to_serve(page_dir):
            try:
                _spawn(page_dir, service, lock, deadline)
            except StillStarting:
                pass
            except Refused as error:
                values = {"page": str(page_dir), "error": str(error)}
                note(Finding("revive-refused", values=values))
        elif was_up:
            note(Finding("server-stays-down", values={"page": str(page_dir)}))


def move_server(page_dir: Path, lock: int) -> None:
    """Have this copy of Leaf replace the page's running server at its address, without
    waiting for it. The caller holds the page's serving lock, `lock`."""
    if service := running_server(page_dir):
        with contextlib.suppress(StillStarting):
            _spawn(page_dir, service, lock, time.monotonic())


def cmd_stop(page_dir: Path) -> bool:
    """Stop serving the page until someone starts it, and say whether a server ran."""
    with serving_locked(page_dir):
        return end_server(page_dir, stopping=True)
