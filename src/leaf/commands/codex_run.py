"""`leaf codex run`, the Codex delivery adapter: the detached process that carries Leaf
delivery into later turns of one Codex task.

Serving a claimed page, or explicitly running `leaf page claim`, leaves this process
running behind the turn that started it (`codex_adapter.preparing_adapter`), so a
user's later updates reach the same Codex task instead of waiting for the agent to ask
again. It holds the task's session watch (`session.Watch`), as `leaf wait` and a hook
harness's watch between turns do, which keeps the pages' servers up and says when a page
moves, and offers what waits on the pages, one delivery at a time
(`codex_adapter.Offers`). While a turn runs, it also asks Codex whether that turn waits
on the user in the terminal (`codex_dialog.py`). It holds the task's
wait lease and a lease of its own, since a generic wait lease cannot prove its output
can enter a later Codex turn.

An adapter outlives the hooks that start it, and Codex replaces its one copy in
place (`session-lifetime.md`, "Which Leaf runs a session"), deleting the old one,
environment included, so an adapter left running would load each module it imports
later from the new copy, beside the old modules it already holds. So the adapter
asks each pass whether another copy stands at its path
(`loaded_copy.LoadedCopy.replaced`), as a page server does
(`server_lifetime.stop_when_service_ends`), and once one does, hands its task to an
adapter from that copy (`_hand_over`). An update that moves the page protocol
leaves the task's pages at the old one, which the restart of each page's server
renews (`vendoring.follow_copy`), and the successor delivers their input once it
does.

Restarting the adapter from the task's prompt hook would leave it on its deleted
copy until the task's next prompt, which can come hours later. Replacing the process
with `exec` through the new copy's launcher would leave nothing to try again when the
new adapter fails to start,
and would carry the start lock across the exec only if the new adapter knew to
release it.
"""

import sys
import time
from contextlib import ExitStack

from leaf.agents.codex import needs_turn
from leaf.agents.codex_adapter import (
    Offers,
    adapter_log_path,
    adapter_start_lock_path,
    check_queue_command,
    start_adapter,
)
from leaf.agents.codex_dialog import CodexDialog
from leaf.base.detached import Handshake, retry_delay
from leaf.base.harness import session_harness
from leaf.base.harnesses.base import Harness
from leaf.base.harnesses.codex import CodexHarness
from leaf.base.leases import (
    adapter_is_live,
    adapter_lease_path,
    release_lease,
    take_lease,
    wait_is_live,
)
from leaf.base.loaded_copy import LoadedCopy
from leaf.base.refusals import Refused
from leaf.base.sessions import note_dialog, session_record, turn_open
from leaf.base.state import flocked, launcher
from leaf.commands.session import Watch
from leaf.records.transaction import held_pages


def run_adapter(codex_path: str, handshake: Handshake | None = None) -> int:
    """Own the session watch until every claimed page ends or transfers, or another
    copy stands at this one's path (`LoadedCopy.replaced`), in which case the adapter
    first starts its successor from that copy.

    A detached adapter announces its readiness through `handshake` once it holds
    its leases and its queue command answers, and exits if `leaf page claim` left
    without committing that start."""
    harness = session_harness()
    if harness is None or harness.name != CodexHarness.name:
        raise Refused("the Codex adapter needs a Codex task identity")
    with ExitStack() as resources:
        copy = LoadedCopy()
        lease = take_lease(adapter_lease_path(harness.session))
        if lease is None:
            raise Refused("a Codex delivery adapter is already active")
        resources.callback(release_lease, lease)
        watch = Watch(harness)
        if not watch.acquire():
            raise Refused(
                "another `leaf wait` is already active; stop it before starting delivery"
            )
        resources.callback(watch.release)
        dialog = CodexDialog(harness.session)
        resources.callback(dialog.close)
        start_lock = adapter_start_lock_path(harness.session)

        check_queue_command(codex_path)
        if handshake is not None and not handshake.announce():
            return 1
        offers = Offers(codex_path, harness)
        failures = 0
        while True:
            # What the last offer left unsettled is known to this process alone.
            if offers.handed is None and copy.replaced():
                return _hand_over(harness, codex_path, resources)
            mark = watch.mark()
            try:
                with flocked(start_lock):
                    if not held_pages(harness.session):
                        # No successor starts under the start lock, so the leases and
                        # this run's log go together.
                        resources.close()
                        adapter_log_path(harness.session).unlink(missing_ok=True)
                        return 0
                offered = adapter_pass(watch, offers)
            # Transport and page errors belong to this retry boundary; neither
            # may end the adapter and strand the pages it claims.
            except Exception as error:
                failures += 1
                if failures == 1:
                    print(
                        f"Codex delivery retry: {error}",
                        file=sys.stderr,
                        flush=True,
                    )
                time.sleep(retry_delay(failures))
                continue
            failures = 0
            # The offer above has read the transcript, so the record holds the turn a
            # queued delivery just opened.
            if turn_open(session_record(harness.session)):
                note_dialog(harness.session, dialog.shown())
            else:
                dialog.close()
                note_dialog(harness.session, False)
            if not offered:
                # A second a pass, as well as each time a page moves: a turn's end and
                # an unsettled start answer to Codex, not to the page's files.
                watch.await_news(mark, timeout=1)


def adapter_pass(watch: Watch, offers: Offers) -> bool:
    """Read each page the task holds once, which also serves again one whose server died,
    then offer what waits there. Return whether Codex took something. A page's status or
    server ends nothing here: the adapter belongs to the session's ownership, and a page
    idle now may take input later."""
    waits = False
    for tick in watch.tick():
        if tick.work is not None and needs_turn(
            tick.transaction, tick.batch, tick.work, offers.session_id
        ):
            waits = True
    return offers.step(waits)


def _hand_over(harness: Harness, codex_path: str, resources: ExitStack) -> int:
    """Hand this adapter's task to an adapter from the copy now at this one's path,
    and return once one holds the task, a `leaf wait` does, or the task owns no
    page.

    Under the start lock, this adapter lets `resources`, its leases, go before the
    successor takes them, so a claim meanwhile waits and then joins the successor.
    The successor starts through that copy's launcher, since this process's
    environment may have gone with its own copy. One that refuses or can't start is
    tried again on the retry ladder, with nothing held meanwhile."""
    start_lock = adapter_start_lock_path(harness.session)
    failures = 0
    while held_pages(harness.session):
        with flocked(start_lock):
            resources.close()
            if adapter_is_live(harness.session) or wait_is_live(None, harness.session):
                return 0
            try:
                start_adapter(harness, codex_path, launcher().resolve())
                return 0
            except (Refused, OSError) as error:
                failures += 1
                print(
                    f"Codex delivery handover retry: {error}",
                    file=sys.stderr,
                    flush=True,
                )
        time.sleep(retry_delay(failures))
    return 0
