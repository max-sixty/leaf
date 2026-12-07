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
import ipaddress
import json
import logging
import os
import secrets
import shlex
import socket
import sys
import threading
import time
import traceback
from collections.abc import Callable
from dataclasses import dataclass
from enum import Enum, auto
from pathlib import Path
from typing import TYPE_CHECKING
from urllib.parse import urlsplit

from leaf.base.detached import Handshake, StartRefused, starting_detached
from leaf.base.findings import Finding, note, with_held
from leaf.base.harness import (
    claim_harness,
    harness_argument,
    session_harness,
)
from leaf.base.harnesses.base import Harness
from leaf.base.leases import (
    end_if_terminated,
    lock_is_held,
    page_locked,
    release_lease,
    take_lease,
)
from leaf.base.machine import caller_exited
from leaf.base.refusals import Refused
from leaf.base.schema import SERVER_LOCK, SERVICE_FILE
from leaf.base.server import (
    SERVICE,
    host_key,
    loopback_only,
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
    page_claim,
    prepare_claim,
    refuse_held,
    same_claim,
)
from leaf.log.event_log import write_json_line
from leaf.records.transaction import PageTransaction
from leaf.serving.server_lifetime import (
    exit_serving,
    exit_serving_on_signals,
    stop_when_service_ends,
)
from leaf.source.layer import other_serving_leaf, payload_provenance

if TYPE_CHECKING:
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

# Linux refuses a SO_REUSEADDR bind beside any listener on an overlapping address
# (socket(7)). BSD kernels, macOS among them, admit one at a specific address beside
# a wildcard listener.
REUSE_EXCLUDES_LISTENERS = sys.platform == "linux"


def listening_socket(bind: str, port: int) -> socket.socket:
    """Open an exclusive listener, rebinding a fixed address over its own TIME_WAIT.

    A new service asks the OS for a port with zero; a recorded address binds its
    port again. The kernel's bind checks keep two Leaf listeners, in any processes,
    off overlapping addresses; no port lease or record stands beside them. Every
    fixed-port bind sets SO_REUSEADDR so it passes TIME_WAIT and FIN_WAIT_2 left
    by connections a stopped server closed. EADDRINUSE therefore means another
    socket holds an overlapping address, which outside a concurrent start's
    probes is a live listener, and it raises at once: a previous Leaf server
    closes its listener before it releases the lease a restart waits on
    (`cmd_stop`), so waiting would not move the holder. Other failures keep their
    original error.

    On Linux every bind sets SO_REUSEADDR, the first one included, because Linux
    passes a TIME_WAIT connection only when the listener that accepted it set the
    option too, and Linux already refuses a reusing bind beside any overlapping
    listener. On BSD kernels only a fixed-port bind sets it, because there the
    new socket's option alone decides. Each such bind binds first and then probes
    the other side, so of two overlapping binds at least one sees the other: a
    specific bind probes each wildcard that covers it
    (`_refuse_wildcard_listener`), and a wildcard bind probes each local
    interface address (`_refuse_specific_listeners`).

    Resetting connections, so that the server never holds TIME_WAIT, was rejected:
    the server exits with its keep-alive connections open (`stop_when_service_ends`),
    so every close would have to be abortive, and an abortive close can discard a
    response the client has not yet read.

    A stated host binds both IP families. Only `::` falls back to IPv4 when IPv6
    is unavailable; a literal IPv6 address never widens to every interface.
    """
    reuse = REUSE_EXCLUDES_LISTENERS or bool(port)

    def bound(family: int, host: str) -> socket.socket:
        sock = socket.socket(family, socket.SOCK_STREAM)
        try:
            if reuse:
                sock.setsockopt(socket.SOL_SOCKET, socket.SO_REUSEADDR, 1)
            if family == socket.AF_INET6:
                sock.setsockopt(socket.IPPROTO_IPV6, socket.IPV6_V6ONLY, 0)
            sock.bind((host, port))
            sock.listen(socket.SOMAXCONN)
            if reuse and not REUSE_EXCLUDES_LISTENERS:
                if ipaddress.ip_address(host).is_unspecified:
                    _refuse_specific_listeners(family, port)
                else:
                    _refuse_wildcard_listener(family, port)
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


def _probe_reuse_bind(
    family: int,
    sockaddr: tuple,
    *,
    v6only: bool = False,
) -> None:
    """Bind a temporary SO_REUSEADDR socket without listening, raising EADDRINUSE
    while another listener holds `sockaddr`."""
    try:
        probe = socket.socket(family, socket.SOCK_STREAM)
    except OSError as error:
        if error.errno == errno.EAFNOSUPPORT:
            return
        raise
    with probe:
        probe.setsockopt(socket.SOL_SOCKET, socket.SO_REUSEADDR, 1)
        if v6only and family == socket.AF_INET6:
            probe.setsockopt(socket.IPPROTO_IPV6, socket.IPV6_V6ONLY, 1)
        try:
            probe.bind(sockaddr)
        except OSError as error:
            if error.errno in (
                errno.EADDRNOTAVAIL,
                errno.EAFNOSUPPORT,
                errno.ENODEV,
            ):
                return
            raise


def _refuse_specific_listeners(family: int, port: int) -> None:
    """Raise EADDRINUSE while a specific-address listener covered by a BSD
    wildcard holds `port`.

    A BSD kernel matches a SO_REUSEADDR bind only against sockets at the same
    address. After the wildcard listener is bound, a reusing bind of each local
    specific address in the covered families (with IPV6_V6ONLY set for IPv6)
    passes our own wildcard listener and every TIME_WAIT or FIN_WAIT_2
    connection, and fails with EADDRINUSE only while another listener holds that
    specific address.
    """
    import psutil

    families = (
        {socket.AF_INET, socket.AF_INET6}
        if family == socket.AF_INET6
        else {socket.AF_INET}
    )
    targets: list[tuple[int, str]] = [(socket.AF_INET, "127.0.0.1")]
    if socket.AF_INET6 in families:
        targets.append((socket.AF_INET6, "::1"))
    seen = set(targets)
    for addresses in psutil.net_if_addrs().values():
        for entry in addresses:
            if entry.family not in families:
                continue
            key = (int(entry.family), entry.address)
            if (
                key in seen
                or ipaddress.ip_address(entry.address.split("%", 1)[0]).is_unspecified
            ):
                continue
            seen.add(key)
            targets.append(key)
    for addr_family, address in targets:
        try:
            infos = socket.getaddrinfo(
                address,
                port,
                addr_family,
                socket.SOCK_STREAM,
                0,
                socket.AI_NUMERICHOST,
            )
        except socket.gaierror:
            continue
        for fam, _, _, _, sockaddr in infos:
            _probe_reuse_bind(fam, sockaddr, v6only=True)


def _refuse_wildcard_listener(family: int, port: int) -> None:
    """Raise EADDRINUSE while a wildcard listener covering `family` holds `port`.

    A BSD kernel matches a SO_REUSEADDR bind only against sockets at the same
    address. A reusing bind of each wildcard that covers the listener's family
    therefore fails exactly while a listener holds that wildcard, and passes both
    the specific listener just bound and every TIME_WAIT connection, whose addresses
    are specific. The probe binds without listening and closes at once.
    """
    wildcards = [(socket.AF_INET6, "::")]
    if family == socket.AF_INET:
        wildcards.append((socket.AF_INET, "0.0.0.0"))
    for wildcard_family, host in wildcards:
        _probe_reuse_bind(wildcard_family, (host, port))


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
    handling and the order of a stop; every page response completes, so no held-open response
    needs a second stop flag or an application signal wrapper. The stop's timing is
    this server's own (`_page_uvicorn`).
    """

    # Initialized by http.page_app while constructing the server application.
    samples: dict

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
        self._uvicorn = _page_uvicorn()(
            uvicorn.Config(
                page_app(endpoint, self),
                log_config=None,
                access_log=False,
                timeout_keep_alive=KEEP_ALIVE_SECONDS,
                lifespan="off",
                # A page speaks HTTP. Left on, an upgrade would arrive as a scope the
                # page's own gate never sees, ahead of the key and the page's routes.
                ws="none",
            )
        )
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

    def server_close(self) -> None:
        """Release the listening socket after the serving loop has ended."""
        self.socket.close()
        self.samples.clear()


@functools.cache
def _page_uvicorn():
    """Uvicorn's server, stopping when asked rather than on its next poll, and
    never waiting on a client for longer than `STOP_GRACE_SECONDS`.

    Uvicorn notices `should_exit` on a 0.1 s tick, then sleeps a fixed 0.1 s after
    asking each connection to finish and polls every 0.1 s until they have. A page
    server that has nothing in flight therefore took ~0.18 s to stop, and the browser
    suite stops one per test. Here the tick also wakes on `wake()`, and the stop polls
    at 5 ms. The order is uvicorn's: close the listeners, ask each connection to
    finish, and wait for the connections and their requests, unless a second signal
    forces the exit.

    Two departures keep a client from holding the stop open. Uvicorn asks only the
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

        async def main_loop(self) -> None:
            self._woken = asyncio.Event()
            self._loop = asyncio.get_running_loop()
            counter = 0
            while not await self.on_tick(counter):
                counter = (counter + 1) % 864000
                with contextlib.suppress(asyncio.TimeoutError):
                    await asyncio.wait_for(self._woken.wait(), 0.1)

        def wake(self) -> None:
            if self._loop is None or self._woken is None:
                return  # not serving yet; the first tick reads `should_exit`
            # A loop that already closed has already stopped: nothing to wake.
            with contextlib.suppress(RuntimeError):
                self._loop.call_soon_threadsafe(self._woken.set)

        async def shutdown(self, sockets=None) -> None:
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
        return f"{self.origin}/?t={self.token}"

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
    server = TemporaryPageServer(page_dir)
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
    """A started server's URL and reading (`server_reading`) as one object, noting
    an address that stays on this machine (`server.loopback_only`), and adding the
    harness's sidecar URL where one embeds the page (`Harness.sidecar_url`)."""
    if loopback_only(page_dir):
        note(Finding("loopback-only"))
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
    if revive and service and service["lifetime"] == "session" and not claimed:
        raise Refused("this session no longer owns the service; not reviving")
    return claimed


def check_reuse_flags(
    existing: RunningService, host: str | None, persistent: bool
) -> None:
    """Refuse serve flags (`--host`, `--lifetime persistent`) that conflict with a
    running server (`_reuse_server`, `vendoring.renew_for_serve`)."""
    if host and urlsplit(existing["url"]).hostname != host.lower():
        raise Refused(
            f"already serving at {existing['url']}; "
            "leaf server stop first, then re-run with --host"
        )
    if persistent and existing["lifetime"] != "persistent":
        raise Refused(
            f"already serving as a session server at {existing['url']}; "
            "leaf server stop first, then re-run with --lifetime persistent"
        )


def _reuse_server(page_dir: Path, host: str | None, persistent: bool) -> str | None:
    """Read a compatible running server's URL, or say a fresh bind is needed.

    A server another Leaf started keeps serving a page this Leaf cannot write, so the
    page is judged here as a fresh bind judges it (`http.page_endpoint`), before its
    URL is handed out as this Leaf's."""
    from leaf.source.registry.storage import layer_metadata

    existing = running_server(page_dir)
    if not existing:
        return None
    layer_metadata(page_dir)
    check_reuse_flags(existing, host, persistent)
    return existing["url"]


def _take_server_lease(page_dir: Path):
    """Take the process lease after checking reuse under the page lock."""

    def clear_identity(held):
        held.truncate(0)
        held.flush()

    lease = take_lease(page_dir / SERVER_LOCK, prepare=clear_identity)
    if lease is not None:
        return lease
    if SERVICE.others(page_dir / SERVICE_FILE):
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


def preparing_delivery(harness: Harness) -> contextlib.AbstractContextManager:
    """Prepare `harness`'s watcher before the caller publishes its page, and retain
    it until then. A harness whose delivery travels through the detached adapter's
    record (`Harness.delivery_receipt == "record"`) starts or joins it
    (`codex_adapter.preparing_adapter`); hooks, push wakes, or a host own every
    other harness's delivery, which needs no process of its own."""
    if harness.delivery_receipt != "record":
        return contextlib.nullcontext()
    from leaf.agents.codex_adapter import preparing_adapter

    return preparing_adapter(harness)


def claim_for_harness(
    page_dir: Path, harness: Harness, *, manual_delivery: bool = False
) -> None:
    """Prepare `harness`'s delivery and publish its claim on `page_dir`."""
    claim = prepare_claim(harness, page_dir)
    preparation = (
        contextlib.nullcontext() if manual_delivery else preparing_delivery(harness)
    )
    with (
        preparation,
        PageTransaction(page_dir) as page,
        page.publishing_claim(claim),
    ):
        pass


def handoff_page(page_dir: Path) -> dict:
    """Activate the saved source, reopen a closed page, and return a compact
    summary of where the page stands (`on_user`, `on_agent`, `source_error`).

    Updates still owed an answer are noted with the command that answers each.
    Returns an empty dict when this Leaf cannot write the page (for example,
    when `page claim` takes an older-protocol page whose renewal failed so the
    caller can repair it with `page init`)."""
    from leaf.records.activity import answer_command
    from leaf.records.event_contracts import set_status, write_refusal
    from leaf.records.revisioning import activate_source
    from leaf.serving.served_state.context import read_page
    from leaf.serving.served_state.page import read_served_page

    if write_refusal(page_dir) is not None:
        return {}
    with PageTransaction(page_dir) as page:
        activation = activate_source(page_dir, transaction=page)
        if page.status["state"] == "closed":
            set_status(page, "open")
        context = read_page(page_dir, page.events)
        served = read_served_page(context).state
        owed = context.work.obligations
    if owed:
        answers = [answer_command(item["answer"], page_dir) for item in owed]
        note(Finding("page-open-owes", values={"answers": answers}))
    active = served["active"]
    view = (
        served["browser"]["views"][str(active["revision"])]
        if active is not None and served["browser"] is not None
        else None
    )
    queues = view["queues"] if view is not None else {"on_user": [], "on_agent": []}
    return {
        "on_user": len(queues["on_user"]),
        "on_agent": len(queues["on_agent"]),
        "source_error": activation.error,
    }


def cmd_claim(page_dir: Path, *, manual_delivery: bool = False) -> dict:
    """Connect delivery before publishing ownership, without starting a server.

    An explicit watcher claims with manual_delivery before its first wait, in the
    same turn, and only a prompt hook serving a page again prepares an adapter
    (`reconnect`), so this interval leaves delivery to that watcher; once its wait is
    live, ordinary serving and reclaiming preserve the selected watch.
    """
    harness = session_harness()
    if harness is None:
        raise Refused("only an agent session can claim a page")
    claim_for_harness(page_dir, harness, manual_delivery=manual_delivery)
    return {"session": harness.session}


def cmd_serve(
    page_dir: Path,
    host: str | None = None,
    persistent: bool = False,
    revive: bool = False,
    *,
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
    service, in a short page transaction. The serving row producer is prepared
    privately with its server incarnation and starts only after commitment,
    outside the page lock. The live lease names this exact HTTP incarnation;
    private preparation cannot advertise a retained service or neighbor row.
    A revival takes no acquisition.
    """
    from leaf.agents.delivery import retire_gone_deliveries
    from leaf.serving.handover_pass import HandoverPass
    from leaf.serving.http import page_endpoint
    from leaf.serving.server_rows import RowPublisher

    lease = None
    httpd = None
    delivery = contextlib.nullcontext()
    if acquire and not persistent and harness is not None:
        prepared_claim = prepared_claim or prepare_claim(harness, page_dir)
        if handshake is None:
            # A detached serve's starter holds delivery for it (`claim_and_start`).
            delivery = preparing_delivery(harness)
    try:
        with delivery, page_locked(page_dir):
            previous_service = service = read_service(page_dir)
            with PageTransaction(page_dir) as page:
                claimed = (
                    bool(not persistent and harness is not None)
                    if acquire
                    else _serve_claim(
                        page_dir, page, service, persistent, revive, harness
                    )
                )
            url = _reuse_server(page_dir, host, persistent)
            if url is None:
                if not claimed:
                    # A serve that takes no claim starts a server for no session.
                    refuse_held(page_dir, harness)
                access = page_access(page_dir, host)
                token = host_key()
                endpoint = page_endpoint(page_dir, token)
                lease = _take_server_lease(page_dir)
                try:
                    httpd = LeafHTTPServer(
                        (access["bind"], access.get("port", 0)), endpoint
                    )
                except OSError as error:
                    raise Refused(f"can't serve {page_dir}: {error}") from error
                lease.write(httpd.server_id.encode())
                lease.flush()
                rows = RowPublisher(page_dir, httpd.server_id)
                service = _service_record(
                    access,
                    httpd,
                    persistent,
                    claimed,
                    payload_provenance(include_path=True),
                )
                url = page_url(service["host"], service["port"], token)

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
                    exit_serving_on_signals()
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
        if httpd is None or not announced:
            return
        threading.Thread(target=rows.run, daemon=True).start()
        threading.Thread(target=HandoverPass(page_dir).run, daemon=True).start()
        threading.Thread(target=retire_gone_deliveries, daemon=True).start()
        threading.Thread(
            target=stop_when_service_ends,
            args=(page_dir,),
            daemon=True,
        ).start()
        try:
            httpd.serve_forever()
        except BaseException:
            # exit_serving skips the interpreter's exception report.
            traceback.print_exc()
        exit_serving(1)
    finally:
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
    harness: Harness | None,
    acquire: bool = False,
    claim: dict | None = None,
    deadline: float | None = None,
):
    """Prepare a private serving resource and expose its owner before accepting,
    refusing a start that is not ready by `deadline`, a `time.monotonic()` reading."""
    with starting_detached(
        [
            "server",
            "_serve",
            str(page_dir),
            *(["--host", host] if host else []),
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
        deadline=deadline,
    ) as ready:
        yield PageStart(ready["url"], ready["claim"], page_dir, ready["fresh"])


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
    refusing a start not ready and confirmed by `deadline`, a `time.monotonic()`
    reading.

    A revival commits only while the desired service remains enabled and
    `harness`'s session still owns it. The detached producer checks those facts
    while holding
    the page transition lock. Every revival retains the recorded address.
    """
    with _starting_server(
        page_dir, host, persistent, revive, harness=harness, deadline=deadline
    ) as started:
        pass
    return started


@contextlib.contextmanager
def claim_and_start(
    page_dir: Path,
    host: str | None = None,
    persistent: bool = False,
    *,
    prepared_claim: dict | None = None,
    deadline: float | None = None,
):
    """Prepare delivery and serving, expose their acquisition, then commit.

    Preparation failures and cancellation before acceptance publish no takeover.
    The caller captures its exact acquisition inside this context and exposes the
    URL only after exit confirms publication. Once accepted, cancellation cannot
    restore a superseded owner; the captured acquisition governs owner cleanup.

    A caller whose environment does not imply the harness it acts for passes a
    claim it prepared, and holds delivery preparation through this commit: a prompt
    hook, whose payload names the session (`reconnect`). It also passes its own
    `deadline`; a start not ready and confirmed by then is refused.
    """
    harness = claim_harness(prepared_claim) if prepared_claim else session_harness()
    claim = prepared_claim
    delivery = contextlib.nullcontext()
    if claim is None and not persistent and harness is not None:
        claim = prepare_claim(harness, page_dir)
        delivery = preparing_delivery(harness)
    with delivery:
        try:
            with _starting_server(
                page_dir,
                host,
                persistent,
                harness=harness,
                acquire=True,
                claim=claim,
                deadline=deadline,
            ) as ready:
                yield ready
        except BaseException:
            if claim is not None:
                cmd_stop(page_dir, owner=claim)
            raise


def start_page(page_dir: Path, host: str | None, persistent: bool) -> PageStart:
    """`leaf server start`: take and serve the page (`claim_and_start`) with this
    Leaf, restarting at its address a running server another Leaf started
    (`layer.other_serving_leaf`).

    A server keeps the Leaf it started under, and markup and layout contracts move
    between commits with no protocol change, so the agent asking to serve a page
    must get the Leaf whose `page check` it read, not one an older session or a
    deleted checkout left running.

    Whether this Leaf can serve the page is decided first, as a fresh bind decides
    it (`http.page_endpoint`), so a refusal leaves the page with its owner and the
    other Leaf serving it. The restart is `page init`'s (`restarting_server`), made
    once the page is taken, since a session service comes back only for the
    session holding it; one that can't start again leaves the service enabled and
    down, for a revival to bring back. A server follows updates to its copy or to
    the session's hooks (`server_lifetime.stop_when_service_ends`); a watch reviving
    a page restarts nothing."""
    replacing = other_serving_leaf(page_dir) is not None
    if replacing:
        check_servable(page_dir)
    with claim_and_start(page_dir, host, persistent) as started:
        pass
    if replacing:
        with restarting_server(page_dir, session_harness()):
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
    page_dir: Path,
    restart: str | None = None,
    *,
    owner: dict | None | _StopScope = _StopScope.ANY_OWNER,
) -> bool:
    """Disable the desired service, wait until its process lease is released, and
    say whether a server was running.

    The barrier is taking the lease under the page lock, without waiting:
    held together, they keep a new start out of the gap between the old server's
    exit and this return. The wait between attempts is outside the transition,
    since a serving process may need it to withdraw an uncommitted start.

    `restart` marks the disabled record as `restarting_server`'s own. A plain stop
    writes an unmarked one even over a service already down, so a stop made while
    a restart holds the service down takes the restart's claim to it away. The
    record is this stop's to write once, on its first pass: a later pass only
    disables a service something enabled meanwhile, and keeps whatever mark the
    record then carries, so a restart waiting out the old server's lease does not
    write its mark back over a plain stop that landed during the wait."""
    stopped = False
    first = True
    while True:
        # A resource owner's cleanup cannot disable its successor's service.
        # Check that identity in every transition, including after waiting for
        # the former server to exit. Explicit stops supply no owner restriction.
        with (
            page_locked(page_dir),
            PageTransaction(page_dir)
            if owner is not _StopScope.ANY_OWNER
            else contextlib.nullcontext() as page,
        ):
            if owner is not _StopScope.ANY_OWNER:
                assert page is not None
                if not same_claim(page.claim, owner):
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
            if service is not None and first:
                disabled = service.copy()
                disabled.pop("restart", None)
                disabled["enabled"] = False
                if restart:
                    disabled["restart"] = restart
                if disabled != service:
                    write_service(page_dir, disabled)
            elif service is not None and service["enabled"]:
                write_service(page_dir, {**service, "enabled": False})
            first = False
            lease = take_lease(page_dir / SERVER_LOCK)
            if lease is not None:
                release_lease(lease)
                return stopped
        time.sleep(0.05)


@contextlib.contextmanager
def restarting_server(
    page_dir: Path, harness: Harness | None, *, deadline: float | None = None
):
    """Hold a page's service down for the block, and start it again after, for the
    session `harness` names.

    `page init` rewrites a page's layer record inside this, since a server reads the
    record once, as it starts, and one an older Leaf started runs that Leaf's code.
    The service goes down through `cmd_stop`, since a disabled service is what keeps
    a revival and a second start out of the block. A watching `leaf wait` goes on
    watching through the gap: a stopped service does not end a wait
    (`session-lifetime.md`, "Lifetime").

    Only an enabled service comes back, under its recorded lifetime and address; a
    stopped one stays stopped, and a page never served has nothing to hold down. A
    service on a page another session holds is refused before anything stops,
    whatever its lifetime, since only that session's Leaf serves the page
    (`service.refuse_held`). A session service comes back only for the session
    holding its claim, and claims nothing to do it: the claim is still that
    session's, and taking it again would reopen a turn the Stop hook closed. One
    whose session has ended has no owner to come back for, so it is stopped and
    stays stopped for the next `server start` to claim.

    The service comes back only after a block that completed. The caller decides
    whatever can refuse before it enters, while the page is still served; a block
    that fails anyway, or is interrupted, leaves a page nobody vouches for, and a
    server started over it could run this Leaf's code against the layer the page
    kept. So the service stays stopped, and says so.

    Nor does it come back over a stop made during the block. The disabled record
    this writes carries a mark (`<pid>:<token>`), which any other stop replaces,
    and the service is enabled again only while the mark is still there. The mark
    stays on the record while `start_server` brings the replacement up (so
    `presence.page_list` recognizes the restart while the replacement binds and
    publishes its first row) until the new server's commit replaces the record, and
    is cleared if the block or start fails. Readers treat the mark as live only while the
    named pid still runs or `SERVER_LOCK` is held, so a killed restart reads as
    stopped rather than stuck restarting. The start that follows is a revival,
    "only if still enabled", so a stop after that is kept too. A start the server
    then refuses, or one not ready by `deadline`, a `time.monotonic()` reading,
    leaves the service enabled and down, as a dead server is, for a watching
    `leaf wait` to revive or report. The next start or stop overwrites any mark
    left by a killed restart.
    """
    service = read_service(page_dir)
    # A server runs over a record this version cannot read, as one an older Leaf
    # started does.
    unread = service is None and lock_is_held(page_dir / SERVER_LOCK)
    if unread or (service and service["enabled"]):
        refuse_held(page_dir, harness)
    if unread:
        # It has no lifetime this version could bring back, so it stops and stays
        # stopped.
        cmd_stop(page_dir)
        note(Finding("server-stays-stopped", values={"page": str(page_dir)}))
        yield
        return
    if not service or not service["enabled"]:
        yield
        return
    persistent = service["lifetime"] == "persistent"
    held = page_claim(page_dir)
    comes_back = persistent or claim_is_active(held)
    mark = f"{os.getpid()}:{secrets.token_hex(8)}" if comes_back else None

    def clear_restart() -> None:
        if not mark:
            return
        with page_locked(page_dir):
            current = read_service(page_dir)
            if current and current.get("restart") == mark:
                cleaned = current.copy()
                del cleaned["restart"]
                write_service(page_dir, cleaned)

    # The stop is the claim's this read decided for: a session that takes the page
    # meanwhile keeps its service, and the block does not run.
    cmd_stop(page_dir, restart=mark, owner=held)
    if not same_claim(page_claim(page_dir), held):
        clear_restart()
        raise Refused(
            f"another session took {page_dir} while it was being re-initialized; "
            "re-initialize it from there"
        )
    if not comes_back:
        note(Finding("server-unowned", values={"page": str(page_dir)}))
        yield
        return
    try:
        yield
    except BaseException:
        clear_restart()
        note(Finding("server-stays-stopped", values={"page": str(page_dir)}))
        raise
    with page_locked(page_dir):
        service = read_service(page_dir)
        resumed = bool(service and service.get("restart") == mark)
        if resumed:
            write_service(page_dir, {**service, "enabled": True})
    if not resumed:
        note(Finding("stopped-during-init", values={"page": str(page_dir)}))
        return
    try:
        start_server(
            page_dir,
            persistent=persistent,
            revive=True,
            harness=harness,
            deadline=deadline,
        )
    except StartRefused as error:
        raise Refused(f"the page's server did not start again: {error}") from error
    finally:
        clear_restart()
