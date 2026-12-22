"""Page availability and the `leaf wait` watch.

A watch discovers its pages before loading delivery or page projections, and
loads the HTTP server only to revive a dead one. Status writes use those same
projections without importing a server. The ack remains `delivery`'s."""

import contextlib
import shlex
import time
from collections.abc import Callable, Sequence
from dataclasses import dataclass, field
from datetime import datetime
from pathlib import Path
from typing import TYPE_CHECKING, Literal, NamedTuple

from leaf.agents.agent_queue import QUEUED, heard, waking
from leaf.agents.presence import read_work, turn_ending
from leaf.agents.wake import (
    Left,
    input_line,
    left_line,
    left_owed,
    note_woken,
    record_reminder,
    wake_session,
)
from leaf.base.claims import CLAIM, claims_home, session_claims
from leaf.base.detached import StartRefused
from leaf.base.files import file_stamp
from leaf.base.findings import Finding, note, with_held
from leaf.base.harness import session_harness
from leaf.base.harnesses.base import HOOK_TIMEOUT_S, Harness
from leaf.base.leases import (
    end_if_terminated,
    release_lease,
    take_wait_lease,
    waiter_lease_path,
)
from leaf.base.loaded_copy import CopyReplaced, LoadedCopy
from leaf.base.locations import path_location, paths_same
from leaf.base.refusals import PageUnreadable
from leaf.base.server import read_service, running_server
from leaf.base.sessions import (
    SESSION,
    SESSION_SUFFIX,
    count_input_wake,
    input_wakes,
    session_live,
    session_record,
    turn_closed,
)
from leaf.base.state import session_file, still_named
from leaf.log.event_log import write_json_line
from leaf.log.file_changes import FileChanges, target_paths
from leaf.log.observation_log import record_command, record_watch
from leaf.records.event_contracts import hand_over, write_refusal
from leaf.records.transaction import PageTransaction, held_pages, reading_page
from leaf.source.page_inputs import outside_inputs, page_input, page_reading, page_roots

if TYPE_CHECKING:
    from leaf.records.work_state import WorkState

# How often a watch rechecks a live page's server. It is also the longest a watch goes
# without a pass on a page whose files have not moved: nothing else a pass reads
# changes on the clock alone.
REVIVAL_CHECK_S = 5


class PageTick(NamedTuple):
    """Where one page stands at one pass of the watch."""

    page_dir: Path
    batch: list
    owned: bool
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
    if not watching:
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
    `owned` is ownership/lifetime; `lost` separately says the server is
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
        self.skipped: PageUnreadable | None = None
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
        """The explicitly named pages, then the rest of the current ownership set, so
        a named page's refusal (`skip`) comes before other pages' input."""
        held = held_pages(self.session_id) if self.harness is not None else []
        return list(
            {
                path_location(page): page for page in (*self.explicit_pages, *held)
            }.values()
        )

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
        self.skipped = None
        for page_dir in self.watched:
            # Every act uses the reading under the lock below: a claim or
            # SessionEnd can win after page selection, and _read must then decline
            # every stale act.
            try:
                with reading_page(page_dir), PageTransaction(page_dir) as page:
                    reading, revive = self._read(page)
                    if not revive:
                        yield reading
                        continue
            except FileNotFoundError:
                # Discovery can race deletion; a missing marker is no page.
                continue
            except PageUnreadable as unreadable:
                self.skip(unreadable)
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
                with reading_page(page_dir), PageTransaction(page_dir) as page:
                    reading, _ = self._read(page)
                    if started and started.fresh and reading.owned and not reading.lost:
                        reading = reading._replace(restarted=started.url)
                    yield reading
            except FileNotFoundError:
                continue
            except PageUnreadable as unreadable:
                self.skip(unreadable)

    def skip(self, unreadable: PageUnreadable) -> None:
        """Leave a page this Leaf can't read out of the pass, since the hooks name it to
        the agent (`hook_transport.read_plans`), or refuse with it where the watch was
        given that page."""
        if any(paths_same(unreadable.page_dir, page) for page in self.explicit_pages):
            raise unreadable
        self.skipped = self.skipped or unreadable

    def _read(self, page: PageTransaction) -> tuple[PageTick, bool]:
        """Read one page transaction and say whether revival is due."""
        page_dir = page.page_dir
        owned = page.owned_by(self.harness)
        from leaf.agents.delivery import deliverable

        work = read_work(page_dir, page.events) if owned else None
        batch = deliverable(page, work) if work is not None else []
        service = read_service(page_dir)
        enabled = bool(service and service["enabled"])
        key = str(page_dir)
        revival, revive = step_revival(
            self._revival.get(key, PageRevival()),
            watching=owned,
            service_exists=service is not None,
            service_enabled=enabled,
            now=time.monotonic(),
            server_running=lambda: bool(running_server(page_dir)),
        )
        self._revival[key] = revival
        return (
            PageTick(
                page_dir,
                batch,
                owned,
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
    acknowledging it and starting the next wait.

    Printing is not an ack, so the reader acknowledges it with `leaf delivery
    ack` before handling the batch, then starts the next `leaf wait` once the
    batch is handled (so `cmd_wait`'s `handover` follows the batch's last save
    and clears lingering starts). A reader with no harness
    session names the page again, since it has no ownership set for an unnamed
    wait to watch, and its wait named one page, so the delivery carries that
    page alone. It is stated once for the delivery, ahead of the batches, where
    output cut off partway still shows it."""
    rearm = "leaf wait" if harness else shlex.join(["leaf", "wait", str(page_dir)])
    run_ack = (harness or Harness).run_ack

    def acknowledge(delivery_id: str) -> str:
        return (
            "If the output was cut off, reread it with "
            f"`leaf delivery read {delivery_id}` and follow any `next` commands. "
            f"Then, before any other work, run `leaf delivery ack {delivery_id}` "
            f"to acknowledge it. Once the batch is handled, {run_ack(rearm)}."
        )

    return acknowledge


def delivery_record(reading: PageTick, harness: Harness | None) -> dict:
    """Freeze a watcher reading and present its bounded first part, as `delivery
    read` prints it."""
    from leaf.agents.delivery import batch_data, delivery_reading, freeze_delivery

    with reading_page(reading.page_dir):
        batch = batch_data(
            reading.page_dir,
            reading.transaction,
            reading.batch,
            work=reading.work,
        )
    payload = freeze_delivery(
        [batch],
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
        if not reading.owned:
            if named is not None and paths_same(reading.page_dir, named):
                note(_lost([reading], watch.harness))
                return _WatchPass(readings, live, 2)
            continue
        if reading.restarted:
            note(
                Finding(
                    "server-restarted",
                    values={"page": str(reading.page_dir), "url": reading.restarted},
                )
            )
        # A batch outranks a lost server: a wait already holding events owes
        # them to the agent, so a page whose server is gone still delivers here.
        if ready(reading):
            try:
                return _WatchPass(readings, live, 0, deliver(reading))
            except PageUnreadable as unreadable:
                watch.skip(unreadable)
                readings.pop()
                continue
        if not reading.lost:
            live.append(reading)
        elif named is not None and paths_same(reading.page_dir, named):
            # A session-wide watcher still serves its other leaves. Treat the
            # unavailable page as fatal only when it is the named watch, or when
            # the completed pass finds no live page left to carry.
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
    if transferred := [reading for reading in readings if not reading.owned]:
        note(_lost(transferred, harness))
    else:
        page = str(page_dir) if page_dir is not None else None
        note(Finding("nothing-to-watch", values={"page": page}))
    return 2


def _hand_over(readings: Sequence[PageTick], harness: Harness) -> None:
    """Hand each held page over before blocking in `leaf wait`, which hands over its
    prior saves (`activity.source_handed_over`) and puts down its lingering starts
    (`tasks.item_starts`)."""
    for reading in readings:
        if write_refusal(reading.page_dir) is not None:
            continue
        with (
            contextlib.suppress(FileNotFoundError),
            PageTransaction(reading.page_dir) as page,
        ):
            if page.owned_by(harness):
                hand_over(page)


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
        """Print immutable input; only the consumer can acknowledge it.

        An explicit wait is a complete delivery route. Earlier successful hooks
        cannot prove that a later one will run, so it never delegates its input
        to the next hook. The native between-turn watch owns hook wakes, and a
        wait it has superseded prints nothing, since that watch carries the input.
        The delivery carries what the wait noted before it (`with_held`). Where no hook
        records the turn that the wait's end opens, the wait records the wake.
        """
        if not watch.holds():
            return False
        write_json_line(with_held(delivery_record(reading, harness)))
        if harness and harness.hooks_silent():
            note_woken(harness.session)
        return True

    opened = False
    try:
        while watch.holds():
            mark = watch.mark()
            reading = read_watch_pass(watch, page_dir, print_delivery)
            if reading.delivered is False:
                break
            if reading.outcome is not None:
                return reading.outcome
            if not reading.live:
                if watch.skipped:
                    raise watch.skipped
                return _ended_watch(reading.readings, page_dir, harness)
            if harness is not None and not opened:
                _hand_over(reading.live, harness)
                opened = True
            watch.await_news(mark)
        note(Finding("watch-taken-over"))
        return 2
    finally:
        watch.release()


# How long a watch leaves input to the watch that follows it, in seconds. Claude Code
# starts that one as the turn ends, before Leaf closes the turn, so this is ten times
# its start-up. On a machine slower than that both wake the session, and the second
# wake finds nothing new.
SUCCESSOR_S = 5


@dataclass
class WatchGate:
    """Turn-boundary wake gate for `watch_between_turns`.

    Holds the watch's startup grace (`began_epoch` in wall-clock POSIX seconds
    to compare against logged event timestamps, and `settled_monotonic` in
    `time.monotonic()` seconds), the turn it follows (`followed`, None for a
    prompt's watch), whether an Interrupt started it, and when each later prompt
    Escape dropped was first seen (`successor_due`, monotonic) so a subsequent watch
    has `SUCCESSOR_S` to take over before this watch wakes."""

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
        within `SUCCESSOR_S`. None comes for a turn that an API error or a
        declined permission ended, which Claude Code runs no Stop command hook
        for, so input that arrives later than that wakes the session at once."""
        if turn_closed(claim):
            closed = datetime.fromisoformat(claim["turn_closed"]).timestamp()
            return time.time() > closed + SUCCESSOR_S
        live = live_turn()
        if live is None:
            return not self.at_prompt
        if live["state"] != "idle":
            return False
        if not prompt_dropped(claim["turn"]):
            return True
        seen = self.successor_due.setdefault(turn_ending(claim), now_monotonic)
        return now_monotonic > seen + SUCCESSOR_S

    def should_wake(
        self,
        claim: dict | None,
        event_epoch_timestamps: Sequence[float],
        *,
        now_monotonic: float,
        live_turn: Callable[[], dict | None],
        prompt_dropped: Callable[[str], bool],
    ) -> bool:
        """Whether wakeable events on a page, or a line queued for the session, may
        wake the session now, by the turn `claim` reads: a page's claim, or the
        record of the live session, whose turn its claims carry."""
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


# How often the session is woken for input that never enters its conversation before a
# watch stops, the page server's nudges included (`wake.wake_page`). Each wake opens a
# turn, which the user pays for. After the last, the input waits for the next prompt or
# for newer input.
MAX_INPUT_WAKES = 2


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
    Settled thread input alone never wakes; it remains in the next delivery batch.
    Input that never enters the conversation wakes it `MAX_INPUT_WAKES` times.
    Once the turn has closed, the watch also wakes for what it left owed
    (`wake.left_owed`), and for a line Leaf queued that tells the session of work it
    now owes, such as why Leaf held back or refused a renewal of one of its pages
    (`agent_queue.waking`). The wake says either whole and records that it did, so
    neither comes twice (`wake.record_reminder`, `agent_queue.heard`). Such a line
    belongs to no page, so the watch follows the queue's file itself (`Watch.told`) and reads the
    turn from the session's record. Until the session ends, the line wakes it
    whether or not a page it holds reads, and keeps the watch running while no
    page is left to watch. Escape leaves the turn open, so after it both wait for the
    user's next prompt, as input the stopped turn confirmed does. The session lease
    and each page transaction retain ownership of delivery, revival and
    competing-watch decisions. The newest watch takes the lease from any holder, and
    a watch superseded that way ends without a word, save a reminder it has recorded: the newest runs the Leaf its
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

    def wakes_for(reading: PageTick) -> list[dict] | Left | None:
        """What the session would wake for on this page: new input; or, unless
        Escape ended the turn, what the closed turn left owed."""
        from leaf.agents.delivery import wake_inputs

        # A pass hands `ready` only pages it has not lost, whose work it read.
        assert reading.work is not None
        if inputs := wake_inputs(reading.batch, reading.work):
            page = str(reading.transaction.page_dir)
            woken = input_wakes(harness.session, page, inputs[-1]["id"])
            return inputs if woken < MAX_INPUT_WAKES else None
        if interrupted:
            return None
        # The pass's own reading of the page's work, which each pass takes afresh,
        # so a start that lapses with no write, as when another session's start goes
        # quiet, is read at the next.
        return left_owed(reading.transaction, reading.work)

    # What `ready` found to wake for, on the page the pass then delivers.
    found: list[dict] | Left | None = None

    def woken_by(tick: PageTick) -> str | None:
        # Superseded during the pass, it leaves what it found to its successor.
        if not watch.holds():
            return None
        assert found is not None
        page = tick.transaction
        if not isinstance(found, Left):
            count_input_wake(harness.session, str(page.page_dir), found[-1]["id"])
            return input_line(page, found)
        record_reminder(page, found)
        return left_line(page, found)

    def may_wake(claim: dict | None, timestamps: Sequence[float] = ()) -> bool:
        return gate.should_wake(
            claim,
            timestamps,
            now_monotonic=time.monotonic(),
            live_turn=harness.live_turn,
            prompt_dropped=lambda turn: harness.prompt_dropped(payload, turn),
        )

    def ready(reading: PageTick) -> bool:
        nonlocal found
        found = wakes_for(reading)
        if found is None:
            return False
        arrivals = [] if isinstance(found, Left) else found
        return may_wake(
            reading.transaction.active_claim,
            [datetime.fromisoformat(event["ts"]).timestamp() for event in arrivals],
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
            woke = reading.delivered
            # A reminder is on record by now, so it is said even where another watch
            # has come meanwhile.
            if not watch.holds() and not (woke and isinstance(found, Left)):
                ended = "superseded"
                return None
            # A line Leaf queued to tell the session of work it now owes belongs to
            # no page, so the session's record says whether the session lives and
            # its turn has closed, and the line keeps the watch running while no
            # page is left to watch.
            record = session_record(harness.session)
            told = (
                waking(harness.session)
                if session_live(record) and not interrupted
                else []
            )
            if woke is None and told and turn_closed(record) and may_wake(record):
                heard(harness.session, told)
                woke = "\n".join(told)
            if woke is not None:
                ended = "woke"
                note_woken(harness.session)
                return woke
            if not reading.live and not told:
                # No page it watches is live, or none has a server and reviving
                # them failed. It ends without waking the session: the next
                # prompt's hook serves a session page again or says why it can't
                # (`reconnect`).
                ended = "no-pages" if reading.outcome is None else "server-down"
                return None
            watch.await_news(mark)
        ended = "harness-exited"
    finally:
        watch.release()
        record_watch(watch.watched, harness.session, began, ended)
    # Input admitted while this watch held the lease was not nudged, so now the
    # lease is gone, any such input is nudged as admission would have.
    wake_session(harness.session)
    return None
