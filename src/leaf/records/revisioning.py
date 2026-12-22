"""Turn a page's saved source into numbered, immutable revisions as the page is
read.

`activate_source` makes the source the next revision when its artifact differs from
the active revision's and `check_source` finds no errors. Otherwise it refuses, and
the active revision stays live. A source whose artifact matches the active revision
is not a candidate, and `check_source` checks no transition for it (see its gate on
`PredecessorReading.unchanged`). How it activates the revision, with the events and
anchor moves the revision causes, is `revision_activation`'s.

Every state read of a live page activates the source first, and `page_memory` keeps
the last answer (`held_activation`), keyed on the source's reading (the first of
`page_inputs.source_readings`). That is how a saved `index.html` reaches an open
tab: the save moves the news, and the state read the news prompts sees the source
change and makes the revision. The answer stands while only the history (the log and
the revisions) moves. A source that is the active revision stays so, because
admission checked each event against the revision it names. A refused source stays
refused until it is saved again, so an update never pays for a whole check of the
source. A few findings compare the source with the log, such as an id a message
already holds, and an event can clear one of those; the next save checks again. A
stamp leaves the answer for the source it activated (`hold_activated`), so the next
read in that process doesn't check the same source again.
"""

import threading
from contextlib import contextmanager, nullcontext
from pathlib import Path
from typing import NamedTuple

from leaf.base.event_reader import read_events
from leaf.base.page_memory import memo
from leaf.records.authored_checks.source import check_source
from leaf.records.revision_activation import Activation, activate_checked_source
from leaf.records.transaction import PageTransaction
from leaf.source.page_inputs import source_readings


class _Answer(NamedTuple):
    source: str
    activation: Activation


class _Held:
    """The page's last activation answer and the source reading it was given for."""

    answer: _Answer | None = None

    def __init__(self) -> None:
        # Held by the reader checking the source, so the rest wait for its answer.
        self.checking = threading.Lock()


# How many checks of a save run outside the page transaction before one runs under it,
# so a page written faster than it checks is still read.
UNLOCKED_CHECKS = 2


@contextmanager
def checked_page(page_dir: Path):
    """The page's transaction, the reading of the source it holds and a check of that
    source. The check runs before the transaction opens, so nothing the user sends
    waits for it, and stands only where nothing it read has moved since."""
    for _ in range(UNLOCKED_CHECKS):
        readings = source_readings(page_dir)
        checked = check_source(page_dir, read_events(page_dir))
        with PageTransaction(page_dir) as page:
            if source_readings(page_dir) == readings:
                yield page, readings[0], checked
                return
    with PageTransaction(page_dir) as page:
        source = source_readings(page_dir)[0]
        yield page, source, check_source(page_dir, page.events)


@contextmanager
def activated_page(page_dir: Path):
    """The page's transaction, with the activation of the source it holds."""
    held = memo(page_dir, _Held)
    if held_activation(page_dir, source_readings(page_dir)[0]) is None:
        with held.checking:
            if held_activation(page_dir, source_readings(page_dir)[0]) is None:
                with checked_page(page_dir) as (page, source, checked):
                    _settle(page_dir, page, source, checked)
    with PageTransaction(page_dir) as page:
        yield page, activate_source(page_dir, transaction=page)


def activate_source(page_dir: Path, *, transaction=None) -> Activation:
    """Activate complete valid source inputs, or keep the last good revision.

    The readings are taken before anything is read, so a write that lands during
    the check moves the page past the answer held here and the next call checks
    again. An activation that wrote a revision is held as the answer the next call
    would give: the source is now the active revision, and nothing was created."""
    with (
        nullcontext(transaction)
        if transaction is not None
        else PageTransaction(page_dir) as page
    ):
        return _activate_source(page_dir, page)


def held_activation(page_dir: Path, source: str) -> Activation | None:
    """The answer `activate_source` would give without checking anything, while the
    one it holds was given for this source reading (`source_readings`), else None."""
    answer = memo(page_dir, _Held).answer
    return answer.activation if answer and answer.source == source else None


def _activate_source(page_dir: Path, page) -> Activation:
    source = source_readings(page_dir)[0]
    if (held := held_activation(page_dir, source)) is not None:
        return held
    return _settle(page_dir, page, source, check_source(page_dir, page.events))


def _settle(page_dir: Path, page, source: str, checked) -> Activation:
    """Activate a check of what `page`'s transaction holds, and hold the answer."""
    activation = activate_checked_source(page, checked)
    # A source Leaf couldn't store is tried again on the next read.
    if activation.error is None or checked.errors:
        settled = (
            activation._replace(created=False) if activation.created else activation
        )
        memo(page_dir, _Held).answer = _Answer(source, settled)
    return activation


def hold_activated(page_dir: Path, source: str, activation: Activation) -> None:
    """Hold an activation as the answer the next `activate_source` gives.

    `source` is the source reading taken before the check that activated it, as
    `_activate_source` takes its own. A stamp checks the source and activates it as
    the active revision, so a state read in the same process, such as a page server
    beside the command, finds it active rather than checking it again; a write since
    that reading moves the page past this answer."""
    memo(page_dir, _Held).answer = _Answer(source, activation._replace(created=False))
