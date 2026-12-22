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

An adapter runs the copy of Leaf it loaded (`loaded_copy.load_copy`) until a prompt
under another copy starts that copy's adapter (`codex_adapter.preparing_adapter`). The
new one takes the task's watch and waits for this one, which ends at its next pass, to
let its adapter lease go, so only one offers the task input.
"""

import json
import sys
import time
from contextlib import ExitStack

from leaf.agents.codex import needs_turn
from leaf.agents.codex_adapter import (
    Offers,
    adapter_log_path,
    adapter_start_lock_path,
    check_queue_command,
)
from leaf.agents.codex_dialog import CodexDialog
from leaf.base.detached import Handshake, retry_delay
from leaf.base.harnesses.base import Harness
from leaf.base.leases import adapter_lease_path
from leaf.base.loaded_copy import load_copy
from leaf.base.sessions import note_dialog, session_record, turn_open
from leaf.base.state import flocked
from leaf.commands.session import Watch
from leaf.records.transaction import held_pages
from leaf.source.layer import payload_provenance


def run_adapter(
    harness: Harness, codex_path: str, handshake: Handshake | None = None
) -> int:
    """Own the session watch until every claimed page ends or transfers, or another
    watch takes it, as the adapter of another copy of Leaf does.

    A detached adapter announces its readiness through `handshake` once it holds
    its leases and its queue command answers, and exits if `leaf page claim` left
    without committing that start."""
    with ExitStack() as resources:
        # Read before the load, whose check then covers it.
        running = payload_provenance(include_path=True)
        load_copy()
        check_queue_command(codex_path)
        watch = Watch(harness)
        watch.acquire(supersede=True)
        resources.callback(watch.release)
        lease = resources.enter_context(flocked(adapter_lease_path(harness.session)))
        lease.truncate(0)
        lease.write(json.dumps(running).encode())
        lease.flush()
        dialog = CodexDialog(harness.session)
        resources.callback(dialog.close)
        start_lock = adapter_start_lock_path(harness.session)

        if handshake is not None and not handshake.announce():
            return 1
        offers = Offers(codex_path, harness)
        failures = 0
        while watch.holds():
            mark = watch.mark()
            try:
                if not held_pages(harness.session):
                    # A start holding this lock may be waiting for this adapter to end,
                    # so a pass that can't take it asks again whether it still watches.
                    with flocked(start_lock, deadline=time.monotonic() + 1):
                        if not held_pages(harness.session):
                            # No successor starts under the start lock, so the leases
                            # and this run's log go together.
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
        return 0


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
