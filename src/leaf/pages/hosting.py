"""Durable and process-owned page servers, and the claims a session publishes with
or without one (`claim_and_start`, `cmd_claim`), which prepare its delivery first
(`preparing_delivery`).

Desired service transitions need only records and leases. HTTP dependencies load
when a server is constructed, so stopping or reviving a service doesn't load a
second server stack in the client process.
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
from collections.abc import Callable, Generator
from dataclasses import dataclass
from enum import Enum, auto
from pathlib import Path
from typing import TYPE_CHECKING

from leaf.base.claims import claim_path, remove_claim
from leaf.base.detached import (
    Handshake,
    StartRefused,
    StillStarting,
    starting_detached,
)
from leaf.base.findings import Finding, note, with_held
from leaf.base.harness import (
    claim_harness,
    harness_argument,
    session_harness,
)
from leaf.base.harnesses.base import Harness
from leaf.base.leases import (
    ServerChanging,
    end_if_terminated,
    lock_is_held,
    page_locked,
    release_lease,
    serving_locked,
    take_lease,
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
    served_lifetime,
    write_service,
)
from leaf.base.service import (
    claim_is_active,
    claimant_matches,
    held_elsewhere,
    page_claim,
    page_holder,
    prepare_claim,
    refuse_held,
    retire_dead_sessions,
    same_claim,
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

if TYPE_CHECKING:
    import asyncio

    from leaf.base.record_types import ServiceRecord
    from leaf.base.server import PageAddress, RunningService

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
    releases the original socket. A stop waits behind private preparation before
    disabling it.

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
        # `commit()` advertises the server, so an in-place update replacing `.venv`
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
    (`server.served_lifetime`) with the command that stops a persistent one, and the
    Leaf serving it (`payload_provenance`), or None for a service whose record names
    none."""
    lifetime = served_lifetime(page_dir)
    reading = {"page": str(page_dir), "lifetime": lifetime}
    if lifetime == "persistent":
        reading["stop"] = f"leaf server stop {shlex.quote(str(page_dir))}"
    return reading | {
        # An older live service has no trustworthy runtime identity. Naming this
        # command's payload instead would make the exact stale-server case this
        # reading exists to expose look current merely because a newer client
        # inspected it.
        "runtime": service["runtime"] if (service := read_service(page_dir)) else None,
    }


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


def _serve_claim(
    page_dir: Path,
    page: PageTransaction,
    service: ServiceRecord | None,
    persistent: bool,
    revive: bool,
    harness: Harness | None,
) -> bool:
    """Validate this launch, for `harness`, against desired state and page
    ownership."""
    if revive and (not service or not service["enabled"]):
        raise Refused("service was stopped; not reviving")

    claimed = bool(
        not persistent
        and harness is not None
        and claimant_matches(page.active_claim, harness)
    )
    if not persistent and harness is not None and not claimed:
        raise Refused(
            f"this harness session no longer owns {page_dir}; the server was not started"
        )
    if (
        revive
        and not persistent
        and service
        and service["lifetime"] == "session"
        and not claimed
    ):
        raise Refused("this session no longer owns the service; not reviving")
    return claimed


def _reuse_differs(
    page_dir: Path,
    existing: RunningService,
    host: str | None,
    persistent: bool,
    *,
    port: int | None,
) -> bool:
    """Whether serve flags (`--host`, `--port`, `--lifetime persistent`) ask to
    replace a running server rather than reuse it. A `--host` asks for what it binds
    as well as its name (`page_access`)."""
    asked = page_access(page_dir, host, port)
    return bool(
        asked["host"].lower() != existing["host"].lower()
        or asked["bind"] != existing["bind"]
        or asked.get("port") != existing["port"]
        or (persistent and existing["lifetime"] != "persistent")
    )


def _stop_for_replacement(
    page_dir: Path, host: str | None, persistent: bool, harness: Harness | None
) -> None:
    """End the running server only after checking the page, host and ownership. The
    page stays to be served, so its owner's watcher revives it if the new start
    fails."""
    if host:
        page_access(page_dir, host)
    check_servable(page_dir)
    if persistent or harness is None:
        refuse_held(page_dir, harness)
    service = read_service(page_dir)
    assert service is not None
    _end_for_replacement(page_dir, service)


def _reuse_server(
    page_dir: Path,
    host: str | None,
    persistent: bool,
    *,
    port: int | None = None,
) -> str | None:
    """Read a compatible running server's URL, or say a fresh bind is needed.

    A server another Leaf started keeps serving a page this Leaf cannot write, so the
    page is judged here as a fresh bind judges it (`http.page_endpoint`), before its
    URL is handed out as this Leaf's."""
    from leaf.source.registry.storage import require_layer

    existing = running_server(page_dir)
    if not existing:
        return None
    require_layer(page_dir)
    if _reuse_differs(page_dir, existing, host, persistent, port=port):
        return None
    return existing["url"]


def _take_server_lease(page_dir: Path):
    """Take the process lease after checking reuse under the page lock.

    A holder the page's record doesn't name is a server on its way out, as one is
    whose stop or replacement was cut short, so this waits for it to exit."""

    def clear_identity(held):
        held.truncate(0)
        held.flush()

    while True:
        lease = take_lease(page_dir / SERVER_LOCK, prepare=clear_identity)
        if lease is not None:
            return lease
        others = SERVICE.others(page_dir / SERVICE_FILE)
        if others or running_server(page_dir) is not None:
            break
        time.sleep(0.05)
    if others:
        # Its record is of a shape this Leaf doesn't read, so no start can reuse
        # the server or ask it to stop; a stop removes that record (`cmd_stop`).
        raise Refused(
            f"a server another Leaf version started is serving {page_dir}, and this "
            f"Leaf can't read its record, so a start can't reuse or replace it: run "
            f"`leaf server stop {page_dir}`, then `leaf server start {page_dir}`, "
            "which serves the page at a new address"
        )
    raise Refused(f"another server run is serving {page_dir}; re-run")


def _service_record(
    access: ServiceRecord | PageAddress,
    httpd: LeafHTTPServer,
    persistent: bool,
    claimed: bool,
    runtime: dict,
) -> ServiceRecord:
    """The durable desired state for a newly bound server."""
    lifetime = (
        "persistent"
        if persistent or access.get("lifetime") == "persistent" or not claimed
        else "session"
    )
    return {
        "host": access["host"],
        "bind": access["bind"],
        "port": httpd.server_address[1],
        "enabled": True,
        "lifetime": lifetime,
        "runtime": runtime,
        "server_id": httpd.server_id,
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
    with (
        preparing_delivery(harness),
        serving_locked(page_dir),
        PageTransaction(page_dir) as page,
        page.publishing_claim(claim),
    ):
        pass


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


def cmd_serve(
    page_dir: Path,
    host: str | None = None,
    persistent: bool = False,
    revive: bool = False,
    *,
    port: int | None = None,
    harness: Harness | None,
    handshake: Handshake | None = None,
    acquire: bool = False,
    prepared_claim: dict | None = None,
    write: Callable[[dict], object] = write_json_line,
) -> None:
    """Prepare a serving resource for `harness`, the session its starter acts
    for, then publish it and ownership on acceptance.

    The page lock serializes preparation through commitment, so another start
    cannot adopt an uncommitted listener. Binding and delivery preparation happen
    before publication. Only the accepted commit takes a claim and enables a new
    service, in a short page transaction. The page-listing publisher is prepared
    privately with its server incarnation and starts only after commitment,
    outside the page lock. The live lease names this exact HTTP incarnation;
    private preparation cannot advertise a retained service or page listing.
    A revival takes no acquisition; every other serve that takes the page for
    `harness` passes the claim its starter prepared (`prepared_claim`).

    A detached serve acts under the serving lock and delivery its starter holds
    (`_starting_server`), and holds the lock with it until it serves or exits. `server
    run`, with no `handshake`, is its own starter, and lets both go once it has
    committed, before it serves.
    """
    from leaf.agents.delivery import retire_gone_deliveries
    from leaf.serving.handover_pass import HandoverPass
    from leaf.serving.http import page_endpoint
    from leaf.serving.page_listing_publisher import PageListingPublisher

    lease = None
    httpd = None
    held = contextlib.ExitStack()
    try:
        if handshake is None:
            if harness is not None and prepared_claim is not None:
                held.enter_context(preparing_delivery(harness))
            held.enter_context(serving_locked(page_dir))
            existing = running_server(page_dir) if acquire else None
            if existing is not None and _reuse_differs(
                page_dir, existing, host, persistent, port=port
            ):
                _stop_for_replacement(page_dir, host, persistent, harness)
        with page_locked(page_dir):
            previous_service = service = read_service(page_dir)
            with PageTransaction(page_dir) as page:
                claimed = (
                    bool(not persistent and harness is not None)
                    if acquire
                    else _serve_claim(
                        page_dir, page, service, persistent, revive, harness
                    )
                )
            url = _reuse_server(page_dir, host, persistent, port=port)
            if url is None:
                if not claimed:
                    # A serve that takes no claim starts a server for no session.
                    refuse_held(page_dir, harness)
                access = page_access(page_dir, host, port)
                token = host_key()
                endpoint = page_endpoint(page_dir, token)
                lease = _take_server_lease(page_dir)
                address = (access["bind"], access.get("port", 0))
                try:
                    httpd = LeafHTTPServer(address, endpoint)
                except OSError as error:
                    raise Refused(
                        f"can't serve {page_dir} at {page_origin(*address)}: {error}. "
                        "`leaf server start` serves it elsewhere with `--port PORT`, or "
                        "with `--host NAME` where this machine no longer has the "
                        "address; the user then needs the URL it prints"
                    ) from error
                lease.write(httpd.server_id.encode())
                lease.flush()
                service = _service_record(
                    access,
                    httpd,
                    persistent,
                    claimed,
                    payload_provenance(include_path=True),
                )
                load_copy()
                url = page_url(page_dir, service["host"], service["port"], token)
                publisher = PageListingPublisher(page_dir, httpd.server_id, url)
                httpd.on_admitted = publisher.nudge

            def commit() -> dict:
                try:
                    with PageTransaction(page_dir) as page:
                        if acquire and claimed:
                            with page.publishing_claim(prepared_claim) as taken:
                                claim = taken.claim
                                if httpd is not None:
                                    assert service is not None
                                    write_service(page_dir, service)
                        else:
                            _serve_claim(
                                page_dir, page, service, persistent, revive, harness
                            )
                            claim = page.claim if claimed else None
                            if httpd is not None:
                                assert service is not None
                                write_service(page_dir, service)
                except BaseException:
                    # A freshly bound resource is ours to withdraw. Reused servers
                    # have no mutation to undo. Once acquisition published, owner
                    # cleanup instead governs the accepted, unconfirmed start.
                    if httpd is not None and (
                        prepared_claim is None
                        or not same_claim(page_claim(page_dir), prepared_claim)
                    ):
                        if previous_service is None:
                            SERVICE.remove(page_dir / SERVICE_FILE)
                        else:
                            write_service(page_dir, previous_service)
                    raise
                if httpd is not None:
                    # Before the URL leaves this process, so that a stop sent as
                    # soon as it arrives also ends through `exit_serving`.
                    exit_serving_on_signals(page_dir)
                return {"url": url, "claim": claim}

            if handshake is not None:
                announced = handshake.announce(
                    {
                        "url": url,
                        "claim": prepared_claim if acquire else None,
                        "fresh": httpd is not None,
                    },
                    commit=commit,
                )
            else:
                commit()
                write(with_held(started_server(page_dir, url, harness=harness)))
                announced = True
        held.close()
        if httpd is None or not announced:
            return
        if handshake is not None:
            handshake.stands()
        threading.Thread(target=publisher.run, daemon=True).start()
        threading.Thread(
            target=HandoverPass(page_dir).run, args=(publisher.moved,), daemon=True
        ).start()
        threading.Thread(target=retire_gone_deliveries, daemon=True).start()
        threading.Thread(target=retire_dead_sessions, daemon=True).start()
        threading.Thread(target=expire_observations, daemon=True).start()
        threading.Thread(
            target=stop_when_service_ends,
            args=(page_dir, httpd.server_id),
            daemon=True,
        ).start()
        detail = None
        try:
            httpd.serve_forever()
        except BaseException as error:
            # exit_serving skips the interpreter's exception report.
            traceback.print_exc()
            detail = fault_detail(error)
        exit_serving(1, page_dir, "serve-ended", detail=detail)
    finally:
        held.close()
        if httpd is not None:
            httpd.server_close()
        if lease is not None:
            release_lease(lease)


@dataclass(frozen=True)
class PageStart:
    """A prepared serving address and acquisition, committed on context exit.

    Consumers capture ownership while preparation is still unpublished. They
    hand the address to the user only after the context confirms commitment.
    """

    url: str
    claim: dict | None
    page: Path
    # Whether this start bound the server, rather than reusing one already serving.
    fresh: bool


@contextlib.contextmanager
def _starting_server(
    page_dir: Path,
    host: str | None = None,
    persistent: bool = False,
    revive: bool = False,
    *,
    port: int | None = None,
    harness: Harness | None,
    lock: int,
    acquire: bool = False,
    claim: dict | None = None,
    deadline: float | None = None,
):
    """Prepare a private serving resource and expose its owner before accepting, or
    leave the start to finish by itself at `deadline`, a `time.monotonic()` reading,
    for a caller that holds the page's serving lock, `lock` (`leases.serving_locked`). A
    start that fails or is cancelled after it took `claim` stops that claim's
    service, and only where its server committed that claim (`_stop`)."""
    try:
        with starting_detached(
            [
                "server",
                "_serve",
                str(page_dir),
                *(["--host", host] if host else []),
                *(["--port", str(port)] if port is not None else []),
                "--lifetime",
                "persistent" if persistent else "session",
                *(["--revive"] if revive else []),
                *(["--acquire"] if acquire else []),
                *(["--claim", json.dumps(claim)] if claim is not None else []),
                "--harness",
                harness_argument(harness),
            ],
            harness=harness,
            what=f"the server for {page_dir}",
            lock=lock,
            deadline=deadline,
        ) as ready:
            yield PageStart(ready["url"], ready["claim"], page_dir, ready["fresh"])
    except BaseException:
        if claim is not None:
            _stop(page_dir, owner=claim)
        raise


def start_server(
    page_dir: Path,
    host: str | None = None,
    persistent: bool = False,
    revive: bool = False,
    *,
    harness: Harness | None,
    deadline: float | None = None,
) -> PageStart:
    """Start or reuse a server for `harness` without acquiring page ownership,
    under the page's serving lock (`leases.serving_locked`).

    A revival commits only while the desired service remains enabled and
    `harness`'s session still owns it. The detached producer checks those facts
    while holding the page lock. Every revival retains the recorded
    address. One that waited for another change to the page's server finds what
    that change left, and reuses a server it started (`PageStart.fresh`).

    A hook passes its `deadline`, and a revival not up by then goes on without it
    (`detached.StillStarting`), still holding the serving lock.
    """
    with (
        serving_locked(page_dir, deadline=deadline) as lock,
        _starting_server(
            page_dir,
            host,
            persistent,
            revive,
            harness=harness,
            lock=lock,
            deadline=deadline,
        ) as started,
    ):
        pass
    return started


@contextlib.contextmanager
def claim_and_start(page_dir: Path):
    """Prepare delivery and serving, expose their acquisition, then commit, under
    the page's serving lock (`leases.serving_locked`), which comes after delivery.

    Preparation failures and cancellation before acceptance publish no takeover.
    The caller captures its exact acquisition inside this context and exposes the
    URL only after exit confirms publication. Once accepted, cancellation cannot
    restore a superseded owner; the captured acquisition governs owner cleanup.
    """
    harness = session_harness()
    claim = None
    delivery = contextlib.nullcontext()
    if harness is not None:
        claim = prepare_claim(harness, page_dir)
        delivery = preparing_delivery(harness)
    with (
        delivery,
        serving_locked(page_dir) as lock,
        _starting_server(
            page_dir, harness=harness, lock=lock, acquire=True, claim=claim
        ) as ready,
    ):
        yield ready


def start_page(
    page_dir: Path,
    host: str | None,
    persistent: bool,
    *,
    port: int | None = None,
    alongside: bool = False,
    claim: dict | None,
) -> PageStart:
    """`leaf server start`: take the page by the prepared `claim`, or for a persistent
    server or no session take none, and serve it with this Leaf, restarting
    in place when another Leaf started the running server
    (`layer.other_serving_leaf`) or when `--host`, `--port`, or
    `--lifetime persistent` asks to change how it serves (`_reuse_differs`).

    A server keeps the Leaf it started under, and markup and layout contracts move
    between commits with no protocol change, so the agent asking to serve a page
    must get the Leaf whose `page check` it read, not one an older session or a
    deleted checkout left running.

    As on a fresh bind or reuse, `cmd_serve` publishes a claim only once the
    server is ready. The recorded address and lifetime carry over unless the
    flags change them (`page_access`, `_service_record`)."""
    harness = session_harness()
    delivery = contextlib.nullcontext()
    if harness is not None and claim is not None:
        if not alongside:
            _refuse_other_owned(page_dir, harness, offer_persistent=True)
        delivery = preparing_delivery(harness)
    with delivery, serving_locked(page_dir) as lock:
        existing = running_server(page_dir)
        if existing is not None and (
            other_serving_leaf(page_dir) is not None
            or _reuse_differs(page_dir, existing, host, persistent, port=port)
        ):
            _stop_for_replacement(page_dir, host, persistent, harness)
        with _starting_server(
            page_dir,
            host,
            persistent,
            port=port,
            harness=harness,
            lock=lock,
            acquire=True,
            claim=claim,
        ) as started:
            pass
        return started


def check_servable(page_dir: Path) -> None:
    """Refuse a page this Leaf can't serve, as a fresh bind decides it
    (`http.page_endpoint`), before a restart takes the page from the Leaf serving
    it, so a refusal leaves that Leaf serving."""
    from leaf.serving.http import page_endpoint

    with page_locked(page_dir):
        page_endpoint(page_dir, host_key())


class _StopScope(Enum):
    ANY_OWNER = auto()


def cmd_stop(
    page_dir: Path, *, owner: dict | None | _StopScope = _StopScope.ANY_OWNER
) -> bool:
    """Disable the desired service, wait until its process lease is released, and
    say whether a server was running (`_stop`), under the page's serving lock
    (`leases.serving_locked`): a stop made while another change to the page's
    server runs, such as a restart, waits for it and then stops what it left."""
    with serving_locked(page_dir):
        return _stop(page_dir, owner=owner)


def _stop(
    page_dir: Path, *, owner: dict | None | _StopScope = _StopScope.ANY_OWNER
) -> bool:
    """`cmd_stop` for a caller that holds the page's serving lock.

    The barrier is taking the lease under the page lock, without waiting. The wait
    between attempts is outside the page lock, since a serving process may need it
    to withdraw an uncommitted start.

    `owner` limits the stop to a page whose claim is still the acquisition it names:
    a start that failed stops its server only where that server committed its claim
    (`_starting_server`), and a preview leaves a page another session took from it.
    Every other claim change waits for the serving lock this stop's caller holds."""
    stopped = False
    while True:
        with page_locked(page_dir):
            if owner is not _StopScope.ANY_OWNER and not same_claim(
                page_claim(page_dir), owner
            ):
                return stopped
            # The server may release its lease immediately after we disable it.
            service = read_service(page_dir)
            others = SERVICE.others(page_dir / SERVICE_FILE)
            # Whether a server runs is the lease's to say: one a Leaf of another
            # `SERVICE` shape started holds it while that shape's record stands,
            # whatever this shape's says. A private preparation holds the lease too,
            # but has no service record and has not become a running service.
            stopped = (
                stopped
                or running_server(page_dir) is not None
                or (bool(others) and lock_is_held(page_dir / SERVER_LOCK))
            )
            # A stop ends the page's service at every shape (`state.Record`), and
            # a server another shape's Leaf started exits once its record is gone.
            for other in others:
                other.unlink(missing_ok=True)
            if service is not None and service["enabled"]:
                write_service(page_dir, {**service, "enabled": False})
            lease = take_lease(page_dir / SERVER_LOCK)
            if lease is not None:
                release_lease(lease)
                return stopped
        time.sleep(0.05)


def _end_for_replacement(
    page_dir: Path, service: ServiceRecord, deadline: float | None = None
) -> None:
    """End the server running `service`, if one is, for another to take its place, and
    return once it has released its lease. The caller holds the page's serving lock.

    The record goes on saying to serve the page throughout, unlike a stop's (`_stop`),
    so a replacement cut short anywhere leaves what a dead server does: a page that its
    session's watcher or next prompt serves again. It names another server until this
    one has gone, which is what ends it (`server_lifetime.service_ended`). A hook past
    its `deadline` is refused and leaves a running server serving; one that has asked
    the server to end waits the second or two that takes."""
    while True:
        with page_locked(page_dir):
            if (lease := take_lease(page_dir / SERVER_LOCK)) is not None:
                release_lease(lease)
                write_service(page_dir, service)
                return
            if running_server(page_dir) is not None:
                if deadline is not None and time.monotonic() >= deadline:
                    raise ServerChanging(
                        f"the hook had no time left to replace {page_dir}'s server"
                    )
                write_service(page_dir, {**service, "server_id": secrets.token_hex(16)})
        time.sleep(0.05)


@contextlib.contextmanager
def restarting_server(
    page_dir: Path,
    harness: Harness | None,
    *,
    lock: int,
    deadline: float | None = None,
):
    """Hold a page's server down for the block, and start it again after, for the
    session `harness` names.

    The caller holds the page's serving lock, `lock` (`leases.serving_locked`), from the
    reading that decided the restart, so nothing else starts or stops the page's
    server, or takes its claim, between this stop and this start: a stop made
    meanwhile waits, and then stops the server this started, a start or revival
    waits, and then finds it, and a claim waits, and then takes the page from the
    session this restarted it for.

    `page init` rewrites a page's layer record inside this, since a server reads the
    record once, as it starts, and one an older Leaf started runs that Leaf's code.
    The page stays to be served throughout (`_end_for_replacement`), and a watcher that
    finds it down meanwhile waits for the serving lock and then finds the new server.

    Only an enabled service comes back, under its recorded lifetime and address; a
    stopped one stays stopped, and a page never served has nothing to hold down. A
    service on a page another session holds is refused before anything stops,
    whatever its lifetime, since only that session's Leaf serves the page
    (`service.refuse_held`). A session service comes back only for the session
    holding its claim, and claims nothing to do it: the claim is still that
    session's, and taking it again would reopen a turn the Stop hook closed. One
    whose session has ended has no owner to come back for, so it stays down, as when
    such a server retires, for the session's next prompt or a `server start`.

    A block that fails or is interrupted, or a start the server refuses, leaves the
    page as a dead server does, for the holder's watcher or next prompt to serve again.
    That start judges the page the block left as any start does (`http.page_endpoint`).
    At a hook's `deadline` the start goes on by itself (`detached.StillStarting`).
    """
    service = read_service(page_dir)
    # A server runs over a record this version cannot read, as one an older
    # Leaf started does.
    unread = service is None and lock_is_held(page_dir / SERVER_LOCK)
    if unread or (service and service["enabled"]):
        refuse_held(page_dir, harness)
    held = page_claim(page_dir)
    if unread:
        # It has no lifetime this version could bring back, so it stops and stays
        # stopped.
        _stop(page_dir)
        note(Finding("server-stays-stopped", values={"page": str(page_dir)}))
        yield
        return
    if not service or not service["enabled"]:
        yield
        return
    persistent = service["lifetime"] == "persistent"
    _end_for_replacement(page_dir, service, deadline)
    if not persistent and not claim_is_active(held):
        note(Finding("server-unowned", values={"page": str(page_dir)}))
        yield
        return
    try:
        yield
    except BaseException:
        note(Finding("server-down", values={"page": str(page_dir)}))
        raise
    try:
        with (
            contextlib.suppress(StillStarting),
            _starting_server(
                page_dir,
                persistent=persistent,
                revive=True,
                harness=harness,
                lock=lock,
                deadline=deadline,
            ),
        ):
            pass
    except StartRefused as error:
        raise Refused(f"the page's server did not start again: {error}") from error


def move_server(page_dir: Path, server_id: str, lock: int) -> None:
    """`server _move`: restart at its address, under this Leaf, the server
    `server_id` names, which another copy started, as the hooks of the session holding
    the page ask (`reconnect`). The caller holds the page's serving lock, `lock`.

    A server another start put in its place keeps running, and a page this Leaf can't
    serve stays with the server serving it. A restart that fails, as one another update
    cuts short, leaves the page to be served, so the session's next prompt serves it or
    says why it can't."""
    held, service = page_claim(page_dir), read_service(page_dir)
    if (
        service is None
        or service["server_id"] != server_id
        or not claim_is_active(held)
    ):
        return
    check_servable(page_dir)
    with restarting_server(page_dir, claim_harness(held), lock=lock):
        pass
