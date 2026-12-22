"""The serving process's lifetime: what it loads to outlive its install
(`hold_install`), how it ends (`exit_serving`), the signals that end it, the check
inside the server that stops it once its service ends and hands its restart to the
copy now at its path (`stop_when_service_ends`), and the start of that restart under
another copy (`start_follow`)."""

from __future__ import annotations

import atexit
import contextlib
import os
import signal
import sys
import threading
import time
import traceback
from pathlib import Path
from typing import NoReturn

from leaf.base import state
from leaf.base.detached import retry_delay, starting_detached
from leaf.base.leases import end_if_terminated
from leaf.base.loaded_copy import LoadedCopy
from leaf.base.refusals import Refused
from leaf.base.schema import ORPHAN_GRACE_SECS
from leaf.base.server import read_service
from leaf.base.service import page_claim, page_holder
from leaf.log.event_log import initialized
from leaf.log.observation_log import append_observations
from leaf.records.transaction import PageTransaction


def hold_install() -> None:
    """Load what this server's requests need of its install and nothing has read yet:
    the modules only functions import, which spares the hooks and commands that never
    call those functions, and the files the runtime's identity names.

    A server outlives its install. Claude Code deletes a copy it has replaced, once no
    session runs it, while a persistent page's server still does, and has been seen to
    delete part of one a session was running. A server that read these at a request
    then answered it with an error, for the rest of its life. It holds its layer the
    same way (`layer._held`). `hosting.cmd_serve` calls this once the start is
    confirmed, so a start takes no longer for it, and before anything else runs."""
    import anyio._backends._asyncio  # noqa: F401
    import anyio.from_thread  # noqa: F401
    import jmespath  # noqa: F401
    import markdown_it  # noqa: F401
    import mdit_py_plugins.tasklists  # noqa: F401
    import psutil  # noqa: F401
    import regress  # noqa: F401
    import tree_sitter  # noqa: F401
    import tree_sitter_javascript  # noqa: F401
    import watchdog.observers  # noqa: F401
    import watchdog.observers.polling  # noqa: F401

    import leaf.agents.llm  # noqa: F401
    import leaf.records.authored_checks.declarations  # noqa: F401
    import leaf.serving.http_connections  # noqa: F401
    import leaf.serving.page_inspection  # noqa: F401
    import leaf.source.registry.validation  # noqa: F401
    from leaf.source.runtime_selection import serving_runtime

    _ = serving_runtime().identity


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


def stop_when_service_ends(page_dir: Path) -> None:
    """Apply desired state and session ownership from inside the server, exiting
    as the shutdown operation (`exit_serving`), and hand the server to the copy of
    Leaf that replaced its own in place.

    A pass reads service and ownership at least every two seconds, since a
    claimant that dies without ending its session writes nothing. Maintenance
    uses this timer alone: retained pages must not each hold a native watcher.

    A server outlives the hooks that start it. Where Codex, Pi or Antigravity
    updated the server's copy in place (`session-lifetime.md`, "Which Leaf runs a
    session"), the server has lost its environment: it would import each module it
    loads later from the new copy, beside the old modules it holds, and the browser
    would load the new copy's runtime from it. So each pass, while the service is
    persistent or held (`page_holder`), asks whether another copy stands at the
    server's path (`loaded_copy.LoadedCopy.replaced`), and has that copy restart it
    (`follow_server`). It asks once, so a copy that declines, as one that can't
    serve the page does, isn't asked on every pass. It asks once more when the
    page's holder moves to a record shape only another Leaf reads. Across an
    update that changes the shape of the session's lifecycle or claim, the new
    copy declines the first time, since it can read no holder, and can restart
    the server only once the session takes the page under the new shape
    (`reconnect`, `leaf page claim`). A server whose session has ended retires on
    its copy after its grace, which leaves its service enabled for a resumed
    session's prompt to serve again; a restart would instead disable it
    (`hosting.restarting_server`). A server another Leaf started is moved by the
    hooks of the session holding its page (`reconnect`)."""

    copy = LoadedCopy()
    asked: set[str] = set()
    orphaned_at = None
    last_error: str | None = None
    while True:
        try:
            service = read_service(page_dir)
            if not service or not service["enabled"]:
                exit_serving(
                    0,
                    page_dir,
                    "disabled" if service is not None else "service-removed",
                )
            persistent = service["lifetime"] == "persistent"
            held = page_claim(page_dir)
            holder = page_holder(page_dir, held, None)
            handover = "foreign" if isinstance(holder, str) else "owned"
            if (
                (persistent or holder is not None)
                and handover not in asked
                and copy.replaced()
            ):
                asked.add(handover)
                threading.Thread(
                    target=follow_server,
                    args=(page_dir, service["server_id"]),
                    daemon=True,
                ).start()
            if persistent:
                delay = 2.0
            else:
                if holder is not None:
                    orphaned_at = None
                elif orphaned_at is None:
                    orphaned_at = time.monotonic()
                elif time.monotonic() - orphaned_at >= ORPHAN_GRACE_SECS:
                    # A transfer may land after the unlocked observation above. Recheck
                    # beside process exit under the page transaction so a new live owner
                    # cannot inherit a server already committed to retiring.
                    try:
                        with PageTransaction(page_dir) as page:
                            service = read_service(page_dir)
                            if not service or not service["enabled"]:
                                exit_serving(
                                    0,
                                    page_dir,
                                    "disabled"
                                    if service is not None
                                    else "service-removed",
                                )
                            if (
                                service["lifetime"] == "persistent"
                                or page.holder(None) is not None
                            ):
                                orphaned_at = None
                            else:
                                exit_serving(0, page_dir, "orphaned")
                    except FileNotFoundError:
                        # Deleting the page removes its successful-init identity. The
                        # service has nothing left to preserve and must not recreate it.
                        exit_serving(0, page_dir, "page-removed")
                delay = min(2.0, ORPHAN_GRACE_SECS)
            last_error = None
        except Exception as error:
            last_error = note_server_fault(
                page_dir, "lifetime_check_failed", error, last_error
            )
            delay = 2.0
        time.sleep(delay)


def follow_server(page_dir: Path, server_id: str) -> None:
    """Hand the restart of the server `server_id` names to the copy now at this
    one's path (`start_follow`), and return once that copy runs and has taken it on,
    or once the service is disabled or another server has replaced `server_id`.

    It runs through that copy's launcher, since this process's environment may have
    gone with its own copy. A launch that fails, as one that can't build the
    environment or one between the two renames that replace a copy does, is tried
    again on the retry ladder (`detached.retry_delay`) while the service still names
    `server_id`."""
    failures = 0
    while True:
        service = read_service(page_dir)
        if (
            service is None
            or not service["enabled"]
            or service["server_id"] != server_id
        ):
            return
        try:
            start_follow(page_dir, server_id, launcher=state.launcher().resolve())
            return
        except (Refused, OSError) as error:
            failures += 1
            print(f"Leaf's new copy did not start: {error}", file=sys.stderr)
        time.sleep(retry_delay(failures))


def start_follow(
    page_dir: Path,
    server_id: str,
    *,
    launcher: Path | None = None,
    deadline: float | None = None,
) -> None:
    """Start `server _follow`, which restarts the server `server_id` names under the
    copy it runs (`vendoring.follow_copy`), through `launcher` or else this
    process's interpreter, and return once it has taken the restart on; one not
    started by `deadline`, a `time.monotonic()` reading, is refused
    (`detached.starting_detached`).

    The child's environment names no session, as a server a hook starts runs; it
    reads the session from the page's claim."""
    with starting_detached(
        ["server", "_follow", str(page_dir), "--server-id", server_id],
        harness=None,
        what=f"the restart of the server for {page_dir} under the new copy",
        launcher=launcher,
        deadline=deadline,
    ):
        pass
