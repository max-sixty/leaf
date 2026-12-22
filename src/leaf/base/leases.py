"""Process-backed locks and leases for page and session transitions.

Lease files are stable coordination points, created on first use and retained
after release. Only the descriptor's exclusive kernel lock proves a holder is
live; file existence says nothing. `release_lease` or process exit releases the
lease, including a crash. Holders never remove these files; `supersede_lease`
replaces one, to take its lease from a live holder, and a session's
end removes its unheld ones (`sessions.end_session`). A taker verifies the
acquired inode still has its name, since another process may have removed or
replaced the shared path while it was opening it, and a holder that can be
superseded asks the same of its own descriptor.
"""

import contextlib
import fcntl
import functools
import json
import os
import signal
import sys
from collections.abc import Callable
from pathlib import Path
from typing import BinaryIO

from leaf.base.refusals import Refused
from leaf.base.schema import SERVING_LOCK, WAITER_LOCK
from leaf.base.state import (
    flocked_descriptor,
    flocked_for_start,
    kernel_protocol,
    session_file,
    still_named,
)


def lock_is_held(path: Path) -> bool:
    """Whether an exclusive lease is held on this file.

    The kernel releases the lease on exit, crash, or reboot. A durable record
    can therefore outlive its writer without being mistaken for a live process.

    The question is asked with a shared lock, which every lease here refuses and
    no reading takes for longer than the question. An exclusive probe would be
    answered by another reading's probe as readily as by a lease, so two
    processes asking at once would tell each other a lease was held. A file the
    name no longer reaches answers nothing either way: `supersede_lease` may have
    displaced it, its holder still running or gone, while the lease at the name
    began or ended. So the question is asked again of the file the name reaches.
    The probe only reads, so a process that may not write the file, as a command
    in Claude Code's sandbox may not, can ask too (`bridge.run`).
    """
    while True:
        try:
            with open(path, "rb") as probe:
                try:
                    fcntl.flock(probe, fcntl.LOCK_SH | fcntl.LOCK_NB)
                except OSError:
                    held = True
                else:
                    held = False
                    fcntl.flock(probe, fcntl.LOCK_UN)
                if still_named(probe.fileno(), path):
                    return held
        except OSError:
            return False


def take_lease(path: Path, *, prepare: Callable[[BinaryIO], None] | None = None):
    """Take the exclusive lease on this file and return it held, or None when
    another process holds it.

    The one way a lease is taken without waiting: a wait's, a server's, an
    adapter's, a preview slot's, and the barrier a stop takes once the server it
    disabled has exited. The caller holds the returned file for as long as it
    holds the lease and gives it back with `release_lease`; exiting releases it
    too. The stable file remains unheld for the next taker. The lease's directory
    must already exist, so a stop naming a page that is gone cannot create it.

    A refused exclusive lock means a lease or a `lock_is_held` question, whose
    shared lock is momentary. A shared lock of its own tells them apart, since
    only a lease refuses one, so a question asked at the instant a lease is taken
    does not turn that lease away.

    A producer that must prepare descriptor metadata supplies `prepare`. It runs
    under a shared lock before promotion to the live exclusive lease, so probes
    see preparation as unheld and can never pair old metadata with a new holder.
    The caller serializes those preparations; promotion waits for the momentary
    shared probes rather than refusing a legitimate lease.
    """
    while True:
        record = open(path, "a+b")
        if prepare is not None:
            try:
                fcntl.flock(record, fcntl.LOCK_SH | fcntl.LOCK_NB)
            except BlockingIOError:
                record.close()
                return None
            try:
                if still_named(record.fileno(), path):
                    prepare(record)
                    fcntl.flock(record, fcntl.LOCK_EX)
                    if still_named(record.fileno(), path):
                        return record
            except BaseException:
                record.close()
                raise
            record.close()
            continue
        try:
            fcntl.flock(record, fcntl.LOCK_EX | fcntl.LOCK_NB)
        except BlockingIOError:
            try:
                fcntl.flock(record, fcntl.LOCK_SH | fcntl.LOCK_NB)
            except BlockingIOError:
                record.close()
                return None
        else:
            if still_named(record.fileno(), path):
                return record
        record.close()


def supersede_lease(path: Path, content: bytes = b""):
    """Take the exclusive lease on this file whether or not another process holds
    it, and return it held, as `take_lease` does, holding `content`.

    The lease moves to a fresh file that takes the name with its lock already held
    and its content written, so a probe of the name never finds it unheld or empty.
    A process it displaces still holds a lock, on a file the name no longer
    reaches, and learns it lost the lease from `still_named`."""
    staged = path.with_name(f"{path.name}.{os.getpid()}")
    record = open(staged, "w+b")
    try:
        fcntl.flock(record, fcntl.LOCK_EX)
        record.write(content)
        record.flush()
        os.replace(staged, path)
    except BaseException:
        record.close()
        staged.unlink(missing_ok=True)
        raise
    return record


def release_lease(lease) -> None:
    """Release the descriptor's kernel lock, retaining its coordination file.

    The lock belongs to the open file, which every copy of the descriptor shares,
    and closing one copy leaves it held while another stands. A process that holds
    a lease and starts subprocesses lends its descriptors to each child from fork
    until exec closes them, so closing alone could leave a released lease held for
    as long as a child on a busy machine waits to run. Unlocking releases the open
    file itself, whichever copies remain."""
    fcntl.flock(lease, fcntl.LOCK_UN)
    lease.close()


# The exit status of each stop signal this process received, for `end_if_terminated`.
_terminated: list[int] = []


def release_on_termination(
    stops: tuple[int, ...] = (signal.SIGTERM, signal.SIGHUP),
    status: int | None = None,
) -> None:
    """Unwind process-owned resources when a signal in `stops` ends a command, which
    exits with `status`, or with 128 plus the signal where that is None.

    Kernel leases release even without unwinding, but a command may also own
    pending work that its `finally` blocks must retire.
    SIGKILL still skips that application cleanup.

    The handler raises the exit wherever the main thread is, since only a raise
    ends a blocked lock or condition wait; a handler that returns resumes it.
    Python discards a raise that lands in a weakref callback, `__del__` or a GC
    callback, such as a page memory's finalizer joining its watcher threads, so
    the handler also records the exit, and what blocks under it calls
    `end_if_terminated` first, as `file_changes.wait` does.

    The raise can also land where unwinding then fails, as between
    `Condition.wait` releasing its lock and its `try` that takes it back, so
    leaving `with condition:` raises `RuntimeError` over the exit. The CLI's
    entry calls `end_if_terminated` on any exception, so a stopped command
    always exits with this status."""

    def terminate(signum: int, _frame) -> None:
        _terminated.append(128 + signum if status is None else status)
        sys.exit(_terminated[0])

    for terminating in stops:
        signal.signal(terminating, terminate)


def end_if_terminated() -> None:
    """Exit as `release_on_termination`'s handler would have, if its raise was
    lost."""
    if _terminated:
        sys.exit(_terminated[0])


def page_locked(page_dir: Path):
    """Serialize one page's service changes, `page init`, and contract-bearing
    writes.

    The lock is the page directory itself, flocked through a descriptor on it,
    so it writes nothing into the page (`page init` refuses a package without
    touching it) and it ends with the directory: nothing is left behind to
    retire. The directory has to exist, which `page init` sees to before taking
    it. A page deleted and made again at its path while this waited is another
    directory, so the lock is taken again on whichever the path names once it is
    held (`state.flocked_descriptor`); a page deleted for good raises
    FileNotFoundError, since the directory is opened, never created."""
    return flocked_descriptor(page_dir, os.O_RDONLY | os.O_DIRECTORY)


class ServerChanging(Refused):
    """A change to a page's server that a hook had no time left to make or wait for."""


@contextlib.contextmanager
def serving_locked(page_dir: Path, *, deadline: float | None = None):
    """Hold the page's serving lock, which every change to which server runs the
    page holds from the reading that decides it until the change is complete: a
    stop until the old server has released its lease, a start until the new server
    is ready or refused, a restart across its stop, its block and its start, and a
    revival (`hosting`). A second change waits, then decides from what the first
    left. Every change to which session holds the page, a claim's publication or
    withdrawal, holds it too (`transaction.PageTransaction.publishing_claim`), so a
    change to the page's server sees one holder throughout; a wake's update to the
    claim, which keeps its holder, does not.

    A page's server, the process holding its server lease, never takes it, for its
    commit, withdrawal or exit: a restart holding it waits for that server to exit.
    Nor does a step inside a change, since
    a second open of the file in the same process waits on the first; only a change's
    entry point takes it. It comes before the page lock (`page_locked`), which a
    change takes and lets go of on each step.

    It yields the lock's descriptor, for a process the change starts to hold as well
    (`detached.starting_detached`): the lock is free only once that process is serving
    or has exited, even where its starter was killed or left at a deadline. So at most
    one start is under way for a page.

    A `deadline`, a `time.monotonic()` reading, bounds the wait for a hook that must
    finish by its harness's, which is refused past it."""
    with contextlib.ExitStack() as held:
        try:
            lock = held.enter_context(
                flocked_for_start(page_dir / SERVING_LOCK, deadline=deadline)
            )
        except TimeoutError:
            raise ServerChanging(
                f"another change to {page_dir}'s server is still under way"
            ) from None
        yield lock


def contract_writer(function):
    """Keep a CLI event's validation and append on one layer record."""

    @functools.wraps(function)
    def locked(page_dir: Path, *args, **kwargs):
        with page_locked(page_dir):
            return function(page_dir, *args, **kwargs)

    return locked


def waiter_lease_path(page_dir: Path | None, session_id: str | None) -> Path | None:
    """The one lease a wait holds for its watch set.

    A harness wait covers every page its session owns, so its lease belongs to the
    session and takes only its id. Outside a harness, a named page is the entire
    watch set and holds a page-local lease. An unnamed bare-shell wait has no
    watch set and no lease.
    """
    if session_id:
        return session_file(session_id, "wait")
    return page_dir / WAITER_LOCK if page_dir is not None else None


def adapter_lease_path(session_id: str) -> Path:
    """The live proof for a detached harness delivery adapter.

    A wait lease says only that some process can read page events.  The Codex
    Stop hook needs the narrower fact that the process can durably hand those
    events to a later turn after the foreground turn ends, so the adapter holds
    a second lease for exactly that capability.
    """
    return session_file(session_id, "adapter")


def take_adapter_lease(session_id: str, running: dict):
    """Take the session's adapter lease for the Leaf `running` names
    (`layer.payload_provenance`), as `take_lease` does."""

    def prepare(record: BinaryIO) -> None:
        record.truncate(0)
        record.write(json.dumps(running).encode())
        record.flush()

    return take_lease(adapter_lease_path(session_id), prepare=prepare)


def adapter_leaf(session_id: str) -> dict | None:
    """The Leaf the session's running adapter named (`take_adapter_lease`), or None
    where none runs or one is still naming its Leaf."""
    if not adapter_is_live(session_id):
        return None
    named = adapter_lease_path(session_id).read_bytes()
    return json.loads(named) if named else None


def adapter_is_live(session_id: str) -> bool:
    """Whether this session's adapter is running right now."""
    return lock_is_held(adapter_lease_path(session_id))


def take_wait_lease(path: Path, *, supersede: bool = False):
    """Take a lease that holds the page protocol this Leaf speaks, which
    `lease_speaks_here` reads: a watch's wait lease, or a session's forks lane
    (`take_lane`). `take_lease`, or `supersede_lease` from a live holder where
    `supersede` says to."""
    speaks = str(kernel_protocol()).encode()
    if supersede:
        return supersede_lease(path, speaks)

    def prepare(record: BinaryIO) -> None:
        record.truncate(0)
        record.write(speaks)
        record.flush()

    return take_lease(path, prepare=prepare)


def wait_is_live(page_dir: Path | None, session_id: str | None) -> bool:
    """Whether this ownership scope's exact wait lease is held now by a watch that
    can read what this Leaf reads. A watch holds the page protocol its Leaf speaks
    (`take_wait_lease`). One an older Leaf runs, such as a session's plugin
    loaded before an update, can neither read nor write a page this Leaf
    initialized, so it carries no input, and admission nudges the session past it
    as though no watch ran (`wake.wake_page`)."""
    return lease_speaks_here(waiter_lease_path(page_dir, session_id))


def lane_path(session_id: str) -> Path:
    return session_file(session_id, "fork-lane")


def take_lane(session_id: str):
    """Hold the session's forks lane, from any earlier holder, while this follower
    lists the session's line forks (`hooks.cmd_pages`, `forks`)."""
    return take_wait_lease(lane_path(session_id), supersede=True)


def lane_up(session_id: str) -> bool:
    """Whether a follower holds the session's forks lane, and so lists a line fork,
    and the forks beside it, for each round that awaits a line (`forks`)."""
    return lease_speaks_here(lane_path(session_id))


def follower_path(session_id: str) -> Path:
    return session_file(session_id, "follower")


def follower_up(session_id: str) -> bool:
    """Whether a follower (`hooks.cmd_pages` or a test stand-in) is watching
    `session_id`'s completion requests now."""
    return lease_speaks_here(follower_path(session_id))


def lease_speaks_here(lease_path: Path | None) -> bool:
    """Whether a lease `take_wait_lease` took at `lease_path` is held now by a
    process whose Leaf speaks this Leaf's page protocol or a later one."""
    if not (lease_path and lock_is_held(lease_path)):
        return False
    try:
        return int(lease_path.read_bytes()) >= kernel_protocol()
    except (OSError, ValueError):
        return False
