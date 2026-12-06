"""Page availability and the `leaf wait` watch.

A watch discovers its pages before loading delivery or page projections, and
loads the HTTP server only to revive a dead one. Status writes use those same
projections without importing a server. Receipt remains `delivery`'s."""

import shlex
import time
from collections.abc import Callable, Sequence
from dataclasses import dataclass, field
from datetime import datetime
from pathlib import Path
from typing import TYPE_CHECKING, Literal, NamedTuple

from leaf.agents.agent_queue import QUEUED, waking
from leaf.agents.delivery import quoted_input
from leaf.agents.presence import read_work, turn_ending
from leaf.agents.wake import left_owed_page, note_woken, wake_session
from leaf.base.claims import CLAIM, claims_home, session_claims
from leaf.base.detached import StartRefused
from leaf.base.files import file_stamp
from leaf.base.findings import Finding, note, with_held
from leaf.base.harness import claim_harness, session_harness
from leaf.base.harnesses.base import HOOK_TIMEOUT_S, Harness
from leaf.base.leases import (
    end_if_terminated,
    release_lease,
    take_wait_lease,
    waiter_lease_path,
)
from leaf.base.loaded_copy import CopyReplaced, LoadedCopy
from leaf.base.locations import path_location, paths_same
from leaf.base.refusals import PageUnreadable, Refused, reading_page
from leaf.base.schema import ANSWER_INSTRUCTION
from leaf.base.server import read_service, running_server
from leaf.base.sessions import SESSION, SESSION_SUFFIX, session_record, turn_closed
from leaf.base.state import session_file, still_named
from leaf.log.event_log import write_json_line
from leaf.log.file_changes import FileChanges, target_paths
from leaf.log.interaction_log import record_command, record_watch
from leaf.records.activity import answer_command, blocking_obligations, unanswered
from leaf.records.transaction import PageTransaction, owned_pages, unacknowledged
from leaf.source.page_inputs import outside_inputs, page_input, page_reading, page_roots

if TYPE_CHECKING:
    from leaf.records.work_state import WorkState

# How often a watch rechecks a live page's server. It is also the longest a watch goes
# without a pass on a page whose files have not moved: nothing else a pass reads
# changes on the clock alone.
REVIVAL_CHECK_S = 5


def set_status(page: PageTransaction, state: str) -> dict:
    """Append the page's `open` or `closed` declaration, a `status` event in the
    posting session's voice that `activity.declaration` reads, and return the record.

    The work the agent has in hand is no status: it is the log's `start` events, and
    a declaration puts every start before it down (`todos.item_starts`)."""
    from leaf.records.event_contracts import append_admitted

    record, _ = append_admitted(
        page, {"kind": "status", "author": "agent", "state": state}
    )
    return record


def cmd_waiting(page_dir: Path) -> dict:
    """Keep the page open for feedback, which puts down every start that stands
    (`todos.item_starts`), and return the declaration's record with a compact
    summary of where the page stands (`on_user`, `on_agent`, `source_error`). The
    updates still owed an answer, which the page goes on showing over it, are
    noted with the command that answers each."""
    from leaf.records.revisioning import activate_source
    from leaf.serving.served_state.context import read_page
    from leaf.serving.served_state.page import read_served_page

    with PageTransaction(page_dir) as page:
        activation = activate_source(page_dir, transaction=page)
        status = set_status(page, "open")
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
        **status,
        "on_user": len(queues["on_user"]),
        "on_agent": len(queues["on_agent"]),
        "source_error": activation.error,
    }


def cmd_idle(page_dir: Path) -> dict:
    """Idle, putting down every start that stands, unless the page still owes its
    user an answer.

    Idling over an event nobody has answered ends the leaf on a user still
    owed one — unread, or read and left. The watcher's whole batch, not the
    user-facing count, so a worker's report cannot be left in place as
    provisional state forever either. The answers it holds the page for are
    `activity.blocking_obligations`, a started update's included: the Stop hook lets
    the turn that started one end over it, but closing the page answers nothing. It
    holds the page for every open to-do too, which only its ending discharges.
    The check and the transition share the log lock, so an event arriving
    or an acknowledgement advancing the cursor orders against them."""
    with PageTransaction(page_dir) as page:
        events = page.events
        work = read_work(page_dir, events)
        state: dict = work.activity_state()
        claim = page.active_claim
        harness = claim_harness(claim)
        pending = len(unacknowledged(events, page.cursor))
        if pending:
            holder = page.holder(None)
            if harness:
                remedy = harness.input_unpicked(page_dir, listening=state["listening"])
            elif isinstance(holder, str):
                remedy = (
                    f"{holder} holds the page; `leaf server start {page_dir}` in an "
                    "agent session takes it over."
                )
            else:
                remedy = "`leaf wait` prints them."
            raise Refused(
                f"{pending} event{'s' if pending != 1 else ''} nobody has picked up, "
                f"so the page cannot close yet. {remedy}"
            )
        owed = blocking_obligations(state)
        if owed:
            raise Refused(
                f"{unanswered(owed, page_dir, 'acknowledged')}; answer before closing. "
                + ANSWER_INSTRUCTION
            )
        # A to-do is work the agent still owes, which closing the page would leave
        # open on a page nobody holds.
        if todos := work.durable.log.owed:
            named = "; ".join(
                f"{todo['id']} ({todo['prompt']['text']})" for todo in todos
            )
            raise Refused(
                f"{len(todos)} open to-do{'s' if len(todos) != 1 else ''}: {named}. "
                "End each before closing with "
                '`leaf task status <page> <id> done --text "<where the result is>"`, or '
                '`leaf task status <page> <id> dropped --text "<why>"`.'
            )
        return set_status(page, "closed")


class PageTick(NamedTuple):
    """Where one page stands at one pass of the watch."""

    page_dir: Path
    status: dict
    batch: list
    live: bool
    watch_state: str
    lost: bool
    restarted: str | None
    transaction: PageTransaction
    # The page's work the pass read its batch by (`presence.read_work`), or None
    # on a page the watch has lost, whose batch it does not read.
    work: "WorkState | None" = None


RevivalPhase = Literal["healthy", "unserved", "revived_once", "lost"]


@dataclass(frozen=True)
class PageRevival:
    """Per-page server revival state held by a `Watch`: `healthy`, `unserved`
    (no `service.json` yet, which reads as lost until one is written),
    `revived_once` (one revival succeeded since last seen running), or `lost`
    (revival was refused or the server died again after revival)."""

    phase: RevivalPhase = "healthy"
    check_at: float = 0.0

    @property
    def is_lost(self) -> bool:
        return self.phase in {"unserved", "lost"}


def step_revival(
    state: PageRevival,
    *,
    watching: bool,
    live: bool,
    service_exists: bool,
    service_enabled: bool,
    now: float,
    server_running: Callable[[], bool],
) -> tuple[PageRevival, bool]:
    """Advance one page's revival state machine and return `(next_state, revive)`.

    Desired service state owns revival: a disabled service is neither revived
    nor lost, an `unserved` page may still take its first revival once a service
    file appears, and a page already `lost` after a failed or dying revival
    stays `lost` instead of re-attempting revival every `REVIVAL_CHECK_S` unless
    an external start brings its server back (`server_running()`)."""
    if not watching or not live:
        return PageRevival("healthy", state.check_at), False
    if not service_exists:
        return PageRevival("unserved", state.check_at), False
    if not service_enabled:
        return PageRevival("healthy", state.check_at), False
    if now <= state.check_at:
        return state, False
    next_check = now + REVIVAL_CHECK_S
    if server_running():
        return PageRevival("healthy", next_check), False
    if state.phase in {"revived_once", "lost"}:
        return PageRevival("lost", next_check), False
    return PageRevival("healthy", next_check), True


def revival_outcome(state: PageRevival, *, started: bool) -> PageRevival:
    """Record the outcome of one server revival attempt."""
    return PageRevival("revived_once" if started else "lost", state.check_at)


class Watch:
    """A session's watch, one locked page reading at a time.

    A tick yields while the page's log lock remains held. The caller decides how
    to deliver the batch before asking for the next tick, so claim transfer,
    SessionEnd, event arrival, and delivery have one order. Pickup is recorded
    later, when the consumer confirms the delivery under its own transaction.
    A revival releases that transaction before waiting for the service
    transition, then rereads under a new transaction; no delivery snapshot
    crosses that unlocked interval.
    `watch_state` is ownership/lifetime; `lost` separately says the server is
    down with nothing left to bring it back: never served, or dead after a
    revival that did not hold. A stopped service is not lost: `server stop` is
    the agent's own choice, and `page init` stops a served page to re-initialize it and
    starts it again, so the wait watches a disabled service without reviving it.

    Between passes native subscriptions follow this session's claim partition,
    canonical targets (including prepared claims), lifecycle, and each page a pass
    found. A subscription is installed before its observation; its generation
    retains a write landing during the pass. Timed
    passes check process and lease facts, while a quiet wait performs no repeated
    page-tree stat scans.
    """

    def __init__(self, harness: Harness | None, pages: tuple[Path, ...] = ()):
        self.harness = harness
        self.session_id = harness.session if harness else None
        self.explicit_pages = pages
        targets = (None,) if harness else pages
        lease_paths = []
        for page in targets:
            path = waiter_lease_path(page, self.session_id)
            assert path is not None
            lease_paths.append(path)
        self.lease_paths = tuple(lease_paths)
        self.leases = []
        self._revival: dict[str, PageRevival] = {}
        self.claims = (
            session_claims(self.session_id) if self.session_id else claims_home()
        )
        # The lines Leaf queued for the session's next step, some of which wake it
        # (`agent_queue.waking`); no page's reading stamps them.
        self.told = (
            QUEUED.file(session_file(self.session_id, QUEUED.kind)).resolve()
            if self.session_id
            else None
        )
        self.watched: list[Path] = []
        self.changes = None
        self.change_pages = None

    def acquire(self, *, supersede: bool = False) -> bool:
        """Hold the session lease, or every explicitly watched standalone page,
        taking it from a live holder where `supersede` says to."""
        if self.leases:
            return True
        for path in self.lease_paths:
            lease = take_wait_lease(path, supersede=supersede)
            if lease is None:
                self.release()
                return False
            self.leases.append(lease)
        return True

    def holds(self) -> bool:
        """Whether no later watch has superseded this one's leases."""
        return all(
            still_named(lease.fileno(), path)
            for lease, path in zip(self.leases, self.lease_paths, strict=True)
        )

    def pages(self) -> list:
        """Read the current ownership set and include explicitly named pages."""
        watched = owned_pages(self.session_id) if self.harness is not None else []
        locations = {path_location(page) for page in watched}
        for page in self.explicit_pages:
            if path_location(page) not in locations:
                watched.append(page)
                locations.add(path_location(page))
        return watched

    def discovery_targets(self) -> set[Path]:
        """Canonical payloads named by this session's prepared or admitted locators."""
        if not self.session_id:
            return set()
        return {
            CLAIM.file(self.claims.parent / locator.name)
            for locator in CLAIM.glob(self.claims)
        }

    def reading(self, discovery: set[Path] | None = None) -> tuple:
        """Stamp discovery and its payloads before a claim can enter the page set."""
        if discovery is None:
            discovery = self.discovery_targets()
        return (
            file_stamp(self.claims),
            tuple((target, file_stamp(target)) for target in sorted(discovery)),
            tuple(map(file_stamp, self.lease_paths)),
            self.told and file_stamp(self.told),
            *map(_page_reading_or_none, self.watched),
        )

    def mark(self) -> tuple:
        """What the next pass starts from, taken before it reads, so a write that
        lands during the pass moves the stamps `await_news` compares against."""
        pages = tuple(self.watched)

        def plan():
            discovery = self.discovery_targets()
            targets = discovery | {
                target for page in pages for target in outside_inputs(page)
            }
            if self.session_id:
                targets.add(
                    SESSION.file(
                        session_file(self.session_id, SESSION_SUFFIX)
                    ).resolve()
                )
            if self.told:
                targets.add(self.told)
            targets.update(path.resolve() for path in self.lease_paths)
            roots = {self.claims} | {target.parent for target in targets}
            for page in pages:
                roots |= page_roots(page)
            return discovery, (pages, frozenset(targets)), dict.fromkeys(roots, False)

        def holds(key, roots):
            return (
                self.changes is not None
                and key == self.change_pages
                and self.changes.matches(roots)
            )

        def install(key, roots):
            watched = target_paths(key[1])
            previous = self.changes
            self.changes = FileChanges(
                roots,
                lambda changed: (
                    changed == self.claims
                    or changed.parent == self.claims
                    or changed in watched
                    or any(page_input(page, changed) for page in pages)
                ),
            )
            self.change_pages = key
            if previous is not None:
                previous.close()

        while True:
            discovery, key, roots = plan()
            if not holds(key, roots):
                install(key, roots)
            assert self.changes is not None
            # Stamp the subscribed set. A locator added during installation must
            # differ at the next comparison, so its target is subscribed in turn.
            reading = self.reading(discovery)
            generation = self.changes.mark()
            # The roots follow each page's subdirectories, so a plan taken after
            # the generation must still match: one created before it is
            # subscribed now, and one created after it wakes the wait.
            if holds(*plan()[1:]):
                return (list(pages), reading, generation)

    def await_news(self, mark: tuple, timeout: float = REVIVAL_CHECK_S) -> bool:
        """Return True once anything the pass since `mark` read has moved, or False
        after `timeout` with nothing moved. A pass that found a different set of
        pages returns True at once: `mark` stamped the old set."""
        watched, before, generation = mark
        if self.watched != watched:
            return True
        assert self.changes is not None
        deadline = time.monotonic() + timeout
        while True:
            if self.reading() != before:
                return True
            remaining = deadline - time.monotonic()
            # A stop whose raise a finalizer discarded ends the watch here, since
            # nothing would interrupt the wait (`release_on_termination`).
            end_if_terminated()
            if remaining <= 0 or not self.changes.wait(generation, remaining):
                return False
            # Native APIs may coalesce diagnostics with their parent directory,
            # or deliver pre-subscription changes late. A notification schedules
            # the authoritative comparison; it is not itself an application write.
            generation = self.changes.mark()

    def tick(self):
        """Yield each page while its ownership and delivery lock is held."""
        if len(self.leases) != len(self.lease_paths):
            return
        self.watched = self.pages()
        for page_dir in self.watched:
            # Every act uses the reading under the lock below: a claim or
            # SessionEnd can win after page selection, and _read must then decline
            # every stale act.
            try:
                with reading_page(), PageTransaction(page_dir) as page:
                    reading, revive = self._read(page)
                    if not revive:
                        yield reading
                        continue
            except FileNotFoundError:
                # Discovery can race deletion; a missing marker is no page.
                continue
            except PageUnreadable:
                # The hooks name it to the agent (`hook_transport.read_plans`).
                continue

            try:
                from leaf.pages.hosting import start_server

                started = start_server(page_dir, revive=True, harness=self.harness)
            except StartRefused as error:
                note(
                    Finding(
                        "revive-refused",
                        values={"page": str(page_dir), "error": str(error)},
                    )
                )
                started = None
            key = str(page_dir)
            self._revival[key] = revival_outcome(
                self._revival.get(key, PageRevival()), started=bool(started)
            )

            # Ownership or status may have changed while the service transition
            # ran. Only this second transactional reading may be delivered.
            try:
                with PageTransaction(page_dir) as page:
                    reading, _ = self._read(page)
                    if (
                        started
                        and reading.watch_state == "watching"
                        and reading.live
                        and not reading.lost
                    ):
                        reading = reading._replace(restarted=started.url)
                    yield reading
            except FileNotFoundError:
                continue

    def _read(self, page: PageTransaction) -> tuple[PageTick, bool]:
        """Read one page transaction and say whether revival is due."""
        page_dir = page.page_dir
        watch_state = page.watch_state(self.harness)
        status = page.status
        live = status["state"] != "closed"
        from leaf.agents.delivery import deliverable

        work = read_work(page_dir, page.events) if watch_state != "lost" else None
        batch = deliverable(page, work) if work is not None else []
        service = read_service(page_dir)
        enabled = bool(service and service["enabled"])
        key = str(page_dir)
        revival, revive = step_revival(
            self._revival.get(key, PageRevival()),
            watching=watch_state == "watching",
            live=live,
            service_exists=service is not None,
            service_enabled=enabled,
            now=time.monotonic(),
            server_running=lambda: bool(running_server(page_dir)),
        )
        self._revival[key] = revival
        return (
            PageTick(
                page_dir,
                status,
                batch,
                live,
                watch_state,
                revival.is_lost,
                None,
                page,
                work,
            ),
            revive,
        )

    def release(self) -> None:
        """Release this watcher's liveness proof, however it ended."""
        for lease in self.leases:
            release_lease(lease)
        self.leases.clear()
        if self.changes is not None:
            self.changes.close()
            self.changes = None


def _page_reading_or_none(page_dir: Path) -> str | None:
    """A page's reading, or None once its directory is gone."""
    try:
        return page_reading(page_dir)
    except (FileNotFoundError, NotADirectoryError):
        return None


@dataclass(frozen=True)
class _WatchPass[DeliveryResult]:
    """What one complete pass observed, or the outcome that ended it early."""

    readings: list[PageTick]
    live: list[PageTick]
    outcome: int | None
    delivered: DeliveryResult | None = None


def wait_acknowledgement(
    harness: Harness | None, page_dir: Path
) -> Callable[[str], str]:
    """What a `leaf wait` delivery of `page_dir` tells its reader about
    acknowledging it.

    Printing is not receipt, so the reader of the wait confirms it and starts the
    next wait in one command, in the way its harness runs a wait; `&&` starts no
    wait after a refused acknowledgement. A reader with no harness session names
    the page again, since it has no ownership set for an unnamed wait to watch,
    and its wait named one page, so the delivery carries that page alone. It is
    stated once for the delivery, ahead of the batches, where output cut off
    partway still shows it."""
    rearm = "leaf wait" if harness else shlex.join(["leaf", "wait", str(page_dir)])
    run_ack = (harness or Harness).run_ack

    def acknowledge(delivery_id: str) -> str:
        command = f"leaf delivery ack {delivery_id} && {rearm}"
        return (
            "If the output was cut off, reread it with "
            f"`leaf delivery read {delivery_id}` and follow any `next` commands. "
            f"Then, before any other work, {run_ack(command)}, which confirms "
            "this delivery and waits for the next. If you forward the delivery "
            "instead of handling it, acknowledge once it arrives where you sent it."
        )

    return acknowledge


def delivery_record(reading: PageTick, harness: Harness | None) -> dict:
    """Freeze a watcher reading and present its bounded first part, as `delivery
    read` prints it."""
    from leaf.agents.delivery import batch_data, delivery_reading, freeze_delivery

    payload = freeze_delivery(
        [
            batch_data(
                reading.page_dir,
                reading.transaction,
                reading.batch,
                work=reading.work,
            )
        ],
        acknowledge=wait_acknowledgement(harness, reading.page_dir),
    )
    return delivery_reading(payload)


def read_watch_pass[DeliveryResult](
    watch: Watch,
    named: Path | None,
    deliver: Callable[[PageTick], DeliveryResult],
    ready: Callable[[PageTick], bool] = lambda reading: bool(reading.batch),
) -> _WatchPass[DeliveryResult]:
    """Read pages until this pass completes or one page ends the wait, delivering
    the first page the watch is `ready` to wake for: by default one with a batch
    to hand over. A page it is not ready for waits for a later pass."""
    readings = []
    live = []
    for reading in watch.tick():
        readings.append(reading)
        if reading.watch_state == "lost":
            if named is not None and paths_same(reading.page_dir, named):
                note(_lost([reading], watch.harness))
                return _WatchPass(readings, live, 2)
            continue
        if reading.live and not reading.lost:
            live.append(reading)
        if reading.restarted:
            note(
                Finding(
                    "server-restarted",
                    values={"page": str(reading.page_dir), "url": reading.restarted},
                )
            )
        # A batch outranks the page's state: a wait already holding events owes
        # them to the agent whatever became of the leaf, so an idled page still
        # delivers here — it just no longer holds the wait open below.
        if ready(reading):
            return _WatchPass(readings, live, 0, deliver(reading))
        if reading.lost:
            # A session-wide watcher still serves its other leaves. Treat the
            # unavailable page as fatal only when it is the named watch, or when
            # the completed pass finds no live page left to carry.
            if named is None or not paths_same(reading.page_dir, named):
                continue
            note(_server_down(reading))
            return _WatchPass(readings, live, 2)
    lost = [reading for reading in readings if reading.lost]
    if lost and not live:
        note(*map(_server_down, lost))
        return _WatchPass(readings, live, 2)
    return _WatchPass(readings, live, None)


def _server_down(reading: PageTick) -> Finding:
    return Finding("server-down", values={"page": str(reading.page_dir)})


def _lost(readings: list[PageTick], harness: Harness | None) -> Finding:
    """Why a wait stopped watching pages another session holds: its own session
    no longer does, or, for a wait acting for no session, which names one page,
    a session does."""
    pages = [str(reading.page_dir) for reading in readings]
    if harness is None and (holder := readings[0].transaction.holder(None)):
        if isinstance(holder, dict):
            holder = f"session {holder['id']}"
        return Finding(
            "held-for-a-session", values={"page": pages[0], "holder": holder}
        )
    return Finding("not-owned", values={"pages": pages})


def _ended_watch(
    readings: list[PageTick], page_dir: Path | None, harness: Harness | None
) -> int:
    """Explain why a pass with no live pages has nowhere left to wait."""
    held = [
        str(reading.page_dir) for reading in readings if reading.watch_state != "lost"
    ]
    if not held:
        if transferred := [
            reading for reading in readings if reading.watch_state == "lost"
        ]:
            note(_lost(transferred, harness))
        else:
            page = str(page_dir) if page_dir is not None else None
            note(Finding("nothing-to-watch", values={"page": page}))
        return 2
    note(Finding("pages-idle", values={"pages": held}))
    return 2


# What a watch wakes the session for: new input on a page, an answer the closed turn
# left owed on it (`left_owed`), or a line Leaf queued that tells the session of work
# it now owes, such as a renewal Leaf held back (`agent_queue.waking`).
Wake = Literal["input", "owed", "told"]


def wake_line(
    page_dir: Path, wake: Wake, quoted: str, *, due_todo_only: bool = False
) -> str:
    """What a watch says as it wakes the session for `wake` on `page_dir`, where the
    harness's prompt hook carries what woke it into the turn. New input ends with
    what the user said or chose in it (`delivery.quoted_input`), `quoted`."""
    if wake == "input":
        line = (
            f"{page_dir} has new input; Leaf's prompt hook puts it in your context "
            "with this notification"
        )
        return f"{line}. {quoted}" if quoted else line
    if wake == "owed":
        if due_todo_only:
            return (
                f"{page_dir} has an active to-do waiting to be picked up or finished; "
                "Leaf's prompt hook names it in your context with this notification"
            )
        return (
            f"{page_dir} has an update still owed an answer; Leaf's prompt hook "
            "names it in your context with this notification"
        )
    return (
        "Leaf has word of work you now owe; Leaf's prompt hook puts it in your "
        "context with this notification"
    )


def cmd_wait(page_dir: Path | None = None) -> int:
    """Watch for the next batch.

    A named wait observes that page without taking ownership; an unnamed one
    watches the session's current ownership set, and a consumer with no harness
    session has none, so it names its page. Exit 0 carries the next immutable
    delivery; exit 2 names why the watch ended.
    """
    # Leaf's work ends here; the watch that follows is the agent waiting.
    record_command("wait")
    harness = session_harness()
    explicit = (page_dir,) if page_dir else ()
    watch = Watch(harness, pages=explicit)
    if not watch.acquire():
        target = "this session" if harness else ", ".join(map(str, explicit))
        note(Finding("wait-active", values={"target": target}))
        return 2

    def print_delivery(reading: PageTick) -> bool:
        """Print immutable input; only the consumer can confirm receipt.

        An explicit wait is a complete delivery route. Earlier successful hooks
        cannot prove that a later one will run, so it never delegates its input
        to the next hook. The native between-turn watch owns hook wakes, and a
        wait it has superseded prints nothing, since that watch carries the input.
        The delivery carries what the wait noted before it (`with_held`).
        """
        if not watch.holds():
            return False
        write_json_line(with_held(delivery_record(reading, harness)))
        return True

    try:
        while watch.holds():
            mark = watch.mark()
            reading = read_watch_pass(watch, page_dir, print_delivery)
            if reading.delivered is False:
                break
            if reading.outcome is not None:
                return reading.outcome
            if not reading.live:
                return _ended_watch(reading.readings, page_dir, harness)
            watch.await_news(mark)
        note(Finding("watch-taken-over"))
        return 2
    finally:
        watch.release()


def left_owed(page: PageTransaction) -> list[dict]:
    """The updates and stalled to-dos the claimant's closed turn left owed and no
    prompt has named since their newest progress (`wake.left_owed_page`). The Stop
    hook lets such a turn end on its answer, and the watch wakes a turn of its own
    for them, whose prompt hook names them."""
    updates, todos = left_owed_page(page)
    return [*updates, *todos]


@dataclass
class WatchGate:
    """Turn-boundary wake gate for `watch_between_turns`.

    Holds the watch's startup grace (`began_epoch` in wall-clock POSIX seconds
    to compare against logged event timestamps, and `settled_monotonic` in
    `time.monotonic()` seconds), the turn it follows (`followed`, None for a
    prompt's watch), whether an Interrupt started it, and when each later turn's
    ending was first seen (`successor_due`, monotonic) so a subsequent watch has
    `HOOK_TIMEOUT_S` to take over before this watch wakes."""

    interrupted: bool
    at_prompt: bool
    followed: str | None
    began_epoch: float
    settled_monotonic: float
    successor_due: dict[str, float] = field(default_factory=dict)

    def later_turn_wakes(
        self,
        claim: dict,
        *,
        now_monotonic: float,
        live_turn: Callable[[], dict | None],
        prompt_dropped: Callable[[str], bool],
    ) -> bool:
        """Whether input wakes the session in a turn opened after `followed`.

        While that turn runs it takes input at its next tool boundary or Stop
        hook, so a wake would only show the user a second notice of input the
        turn is about to read. Escape ends a turn with no Stop hook and leaves
        its record open, so the harness's own `idle` is the reading that moves
        then. A harness that gives none keeps the immediate wake, except for a
        prompt's watch. Nothing follows a turn that Escape stopped while it ran,
        so this watch wakes at once for it.

        Two other endings start a watch that takes over from this one: a Stop
        hook that closes a turn, and a queued prompt Escape dropped before it
        ran (`prompt_dropped`), which Claude Code resubmits under a new id.
        After either ending, this watch wakes only if no successor has come
        within `HOOK_TIMEOUT_S`."""
        if not turn_closed(claim):
            live = live_turn()
            if live is None:
                return not self.at_prompt
            if live["state"] != "idle":
                return False
            if not prompt_dropped(claim["turn"]):
                return True
        seen = self.successor_due.setdefault(turn_ending(claim), now_monotonic)
        return now_monotonic > seen + HOOK_TIMEOUT_S

    def should_wake(
        self,
        claim: dict | None,
        event_epoch_timestamps: Sequence[float],
        *,
        now_monotonic: float,
        live_turn: Callable[[], dict | None],
        prompt_dropped: Callable[[str], bool],
    ) -> bool:
        """Whether wakeable events on a page may wake the session now."""
        if self.interrupted:
            return True
        if claim is not None and claim["turn"] != self.followed:
            return self.later_turn_wakes(
                claim,
                now_monotonic=now_monotonic,
                live_turn=live_turn,
                prompt_dropped=prompt_dropped,
            )
        return (
            turn_closed(claim)
            or any(ts >= self.began_epoch for ts in event_epoch_timestamps)
            or now_monotonic > self.settled_monotonic
        )


def watch_between_turns(harness: Harness, payload: dict) -> str | None:
    """Wake for meaningful unreceived input, without treating a log look as pickup,
    from the hook `payload` that started the watch: a Stop's, a prompt's, or an
    Interrupt's.

    Input already present at startup waits for the concurrent Stop hook to close
    the turn, since that hook may still continue it over what the turn owes; the
    input then gets a turn of its own (`hook_transport`). The turn's closing ends
    that bounded grace; input arriving while the watch runs wakes immediately,
    unless it arrives in a later turn than the one the watch follows
    (`later_turn_wakes`), which takes it itself. A watch after Escape
    wakes for what the stopped turn left deliverable: input that never entered its
    context, and input its hooks handed over that its transcript does not show
    (`delivery.deliverable`); input the turn confirmed waits for a prompt.
    Settled thread input alone never wakes; it remains in the next receipt batch.
    Once the turn has closed, the watch also wakes for an answer it left owed
    (`left_owed`), and for a line Leaf queued that tells the session of work it now
    owes, such as a renewal of one of its pages Leaf held back (`agent_queue.waking`),
    until a hook has printed it; the watch follows the queue's
    file itself (`Watch.told`), since no page's reading stamps it. Escape leaves the turn open, so after it both wait for the
    user's next prompt, as input the stopped turn confirmed does. The session lease
    and each page transaction retain ownership of delivery, revival and
    competing-watch decisions. The newest watch takes the lease from any holder, and
    a watch superseded that way ends without a word: the newest runs the Leaf its
    harness runs now, while an older one may run a Leaf the session has since left,
    one that cannot read a page the session now holds. Nor does a watch read a page
    once its harness has put another copy in place of the copy it loaded:
    it ends at its next pass, which comes within `REVIVAL_CHECK_S`, by raising
    `CopyReplaced`, and that copy's watch goes on in its place.
    """
    interrupted = payload.get("hook_event_name") == "Interrupt"
    at_prompt = payload.get("hook_event_name") == "UserPromptSubmit"
    # Event timestamps have millisecond precision. Include the startup millisecond
    # in immediate delivery rather than delaying an arrival in that millisecond.
    began = int(time.time() * 1000) / 1000
    # The concurrent Stop hook has its timeout to close the turn.
    settled = time.monotonic() + HOOK_TIMEOUT_S
    copy = LoadedCopy()
    watch = Watch(harness)
    watch.acquire(supersede=True)
    # The turn this watch follows, none for a prompt's watch, and when it first saw
    # each ending of a later turn that starts another watch (`turn_ending`).
    followed = (
        None if at_prompt else (session_record(harness.session) or {}).get("turn")
    )
    gate = WatchGate(
        interrupted=interrupted,
        at_prompt=at_prompt,
        followed=followed,
        began_epoch=began,
        settled_monotonic=settled,
    )

    # What `left_owed` found on each page, by the log, the turn and the harness's
    # word on the session it read, so a pass that finds nothing changed folds no
    # page. The session's background work ending lapses the starts it carried
    # without a log write (`activity.start_holds`).
    owed: dict[Path, tuple[tuple, list[dict]]] = {}

    def reminders(page: PageTransaction) -> list[dict]:
        claim = page.active_claim
        live = harness.live_turn() or {}
        key = (
            len(page.events),
            claim and claim["turn"],
            claim and claim["turn_closed"],
            tuple(sorted(live.items())),
        )
        if (kept := owed.get(page.page_dir)) is None or kept[0] != key:
            owed[page.page_dir] = kept = (key, left_owed(page))
        return kept[1]

    def wakes_for(reading: PageTick) -> tuple[Wake, list[dict]] | None:
        """What the session would wake for on this page, with the events behind
        it: new input; or, unless Escape ended the turn, an answer the closed turn
        left owed, or a queued line telling the session of work it now owes once
        its turn has closed."""
        from leaf.agents.delivery import wake_inputs

        page = reading.transaction
        # A pass hands `ready` only pages it has not lost, whose work it read.
        assert reading.work is not None
        if inputs := wake_inputs(reading.batch, reading.work):
            return "input", inputs
        if interrupted:
            return None
        if left := reminders(page):
            return "owed", left
        if turn_closed(page.active_claim) and waking(harness.session):
            return "told", []
        return None

    # What `ready` last found on each page, with the events behind it, which the
    # wake line names: a hook can take a line off the queue between the two, which
    # no page's lock orders.
    found_on: dict[Path, tuple[Wake, list[dict]]] = {}

    def woken_by(tick: PageTick) -> str:
        wake, events = found_on[tick.page_dir]
        quoted = (
            quoted_input(tick.page_dir, tick.transaction.events, events)
            if wake == "input"
            else ""
        )
        due_todo_only = (
            wake == "owed"
            and bool(events)
            and all(event["author"] == "agent" for event in events)
        )
        return wake_line(tick.page_dir, wake, quoted, due_todo_only=due_todo_only)

    def ready(reading: PageTick) -> bool:
        found = wakes_for(reading)
        if found is None:
            return False
        found_on[reading.page_dir] = found
        timestamps = [
            datetime.fromisoformat(event["ts"]).timestamp() for event in found[1]
        ]
        return gate.should_wake(
            reading.transaction.active_claim,
            timestamps,
            now_monotonic=time.monotonic(),
            live_turn=harness.live_turn,
            prompt_dropped=lambda turn: harness.prompt_dropped(payload, turn),
        )

    # How the watch ended, which its record in each page it read keeps.
    ended = "stopped"
    try:
        while harness.process_runs():
            if copy.replaced():
                ended = "copy-replaced"
                raise CopyReplaced
            mark = watch.mark()
            reading = read_watch_pass(
                watch,
                None,
                woken_by,
                ready,
            )
            # Superseded during the pass, it leaves what it found to its successor.
            if not watch.holds():
                ended = "superseded"
                return None
            if reading.delivered is not None:
                ended = "woke"
                note_woken(harness.session)
                return reading.delivered
            if reading.outcome is not None:
                # No page it watches has a server, and reviving them failed. It
                # ends without waking the session: the next prompt's hook serves
                # a session page again or says why it can't (`reconnect`).
                ended = "server-down"
                return None
            if not reading.live:
                ended = "no-pages"
                return None
            watch.await_news(mark)
        ended = "harness-exited"
    finally:
        copy.close()
        watch.release()
        record_watch(watch.watched, harness.session, began, ended)
    # Input admitted while this watch held the lease was not nudged, so now the
    # lease is gone, any such input is nudged as admission would have.
    wake_session(harness.session)
    return None
