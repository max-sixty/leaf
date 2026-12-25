"""The serving process's lifetime: how it ends (`exit_serving`), the signals that
end it, and the check inside the server that stops it once its service ends
(`stop_when_service_ends`)."""

from __future__ import annotations

import atexit
import contextlib
import os
import signal
import time
import traceback
from pathlib import Path
from typing import NoReturn

from leaf.base.leases import ServerChanging, end_if_terminated, serving_locked
from leaf.base.schema import ORPHAN_GRACE_SECS
from leaf.base.server import read_service
from leaf.base.service import page_claim, page_holder
from leaf.log.event_log import initialized
from leaf.log.observation_log import append_observations


def exit_serving(
    status: int,
    page_dir: Path,
    reason: str,
    *,
    detail: str | None = None,
) -> NoReturn:
    """End the serving process at once, which closes its listening socket, every
    accepted keep-alive socket and its live lease together; a graceful `shutdown()`
    can release the lease while a handler thread still owns an accepted connection.

    Before exiting, it notes a `server_exit` observation in `observations.jsonl`
    without waiting for the trace's lock, skipping pages whose event log is gone.

    Nothing unwinds, so what the process holds for its life is ended by its exit
    handlers, run first: each App Server it started, in a session of its own
    (`app_server.stop_private_app_servers`), and each temporary directory still open,
    such as a live sample's (`samples.Sample`)."""
    record: dict[str, object] = {
        "source": "server",
        "type": "server_exit",
        "status": status,
        "reason": reason,
    }
    if detail:
        record["detail"] = detail
    with contextlib.suppress(Exception):
        if initialized(page_dir):
            append_observations(page_dir, [record], wait=False)
    # The interpreter's own list, which it offers no public call to run and which
    # `multiprocessing` runs this way before its own `os._exit`.
    atexit._run_exitfuncs()
    os._exit(status)


def fault_detail(error: BaseException) -> str:
    """The last 1,000 characters of `error`'s traceback, as a server observation
    records it."""
    return "".join(traceback.format_exception(error))[-1000:].strip()


def note_server_fault(
    page_dir: Path, kind: str, error: Exception, last: str | None, **fields: object
) -> str | None:
    """Record a `kind` server observation of `error` in `observations.jsonl` unless
    its traceback repeats `last`, so a fault that persists across retries is noted
    once. Like `exit_serving`, it skips a page whose event log is gone and never
    waits on the trace's lock. Returns the caller's next `last`: the traceback once
    noted, or `last` again when the write failed (another writer held the lock), so
    the next retry tries to note it."""
    detail = fault_detail(error)
    if detail == last:
        return last
    record = {
        "source": "server",
        "type": kind,
        "error": type(error).__name__,
        "detail": detail,
        **fields,
    }
    try:
        if initialized(page_dir):
            append_observations(page_dir, [record], wait=False)
    except OSError:
        return last
    return detail


def exit_serving_on_signals(page_dir: Path) -> None:
    """End this serving process through `exit_serving` on SIGINT, SIGTERM or
    SIGHUP, as `server stop` ends it, with status 128 plus the signal's number.

    Unwinding instead would release the lease while the page-listing publisher and the
    lifetime check still run, long enough for them to overwrite a successor's listing
    or start a title App Server after the exit handlers stopped them.

    While it serves, uvicorn catches SIGINT and SIGTERM itself. It closes its
    listener, lets the responses in flight finish, and raises the signal again,
    which reaches this handler. A signal that arrived earlier, whose raise a
    finalizer discarded (`leases.release_on_termination`), ends the process here
    before the threads start."""
    end_if_terminated()
    for signum in (signal.SIGINT, signal.SIGTERM, signal.SIGHUP):
        signal.signal(
            signum,
            lambda signum, _frame: exit_serving(128 + signum, page_dir, "signal"),
        )


def stop_when_service_ends(page_dir: Path, server_id: str) -> None:
    """Apply desired state and session ownership from inside the server `server_id`
    names, exiting as the shutdown operation (`exit_serving`).

    A pass reads service and ownership every second, and a persistent server's every two, since a claimant that dies without
    ending its session writes nothing. Maintenance uses this timer alone: retained pages
    must not each hold a native watcher.

    A server whose session has ended retires after its grace, for a resumed session to
    serve again (`reconnect`)."""

    orphaned_at = None
    last_error: str | None = None
    while True:
        delay = 1.0
        try:
            service = read_service(page_dir)
            if service is None or not service["enabled"]:
                exit_serving(0, page_dir, "stopped")
            if service["server_id"] != server_id:
                exit_serving(0, page_dir, "replaced")
            # A persistent server runs whoever holds the page. Finding that nobody does
            # searches every claim on the machine, which would be most of its idle cost.
            if service["lifetime"] == "persistent":
                delay = 2.0
            elif page_holder(page_dir, page_claim(page_dir), None) is not None:
                orphaned_at = None
            elif orphaned_at is None:
                orphaned_at = time.monotonic()
            elif time.monotonic() - orphaned_at >= ORPHAN_GRACE_SECS:
                # A page whose serving lock is held is being seen to, as by the start
                # that has yet to publish the claim this server is for.
                with (
                    contextlib.suppress(ServerChanging),
                    serving_locked(page_dir, deadline=0.0),
                ):
                    if page_holder(page_dir, page_claim(page_dir), None) is None:
                        exit_serving(0, page_dir, "orphaned")
            last_error = None
        except Exception as error:
            last_error = note_server_fault(
                page_dir, "lifetime_check_failed", error, last_error
            )
        time.sleep(delay)
