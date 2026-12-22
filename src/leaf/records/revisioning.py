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
change and makes the revision. The answer stands while only the history (the log)
moves. A source that is the active revision stays so, because
admission checked each event against the revision it names. A refused source stays
refused until it is saved again, so an update never pays for a whole check of the
source. A few findings compare the source with the log, such as an id a message
already holds, and an event can clear one of those; the next save checks again. A
stamp leaves the answer for the source it activated (`hold_activated`), so the next
read in that process doesn't check the same source again.

A check of a large page takes a second, and the user's own writes wait for whoever
holds the page's transaction. So a command that will activate the source checks it
before opening one (`check_ahead`), and the check stands under the transaction if
nothing it read has moved since (`checked_source`).
"""

from collections.abc import Generator
from contextlib import contextmanager
from pathlib import Path
from typing import NamedTuple

from leaf.base.event_reader import read_events
from leaf.base.files import latest_revision
from leaf.base.page_memory import Stamped, memo, once
from leaf.records.authored_checks.source import SourceCheck, check_source
from leaf.records.revision_activation import Activation, activate_checked_source
from leaf.records.transaction import PageTransaction
from leaf.source.page_inputs import source_readings

# How many checks run ahead of the transaction before one runs under it, so a page
# written faster than it checks still goes live. Where only the log moved, as the user
# commenting moves it, the one under it reads no document again (`check_source`).
CHECKS_AHEAD = 2


class _Answer(NamedTuple):
    source: str
    activation: Activation


class _Held:
    """The page's last activation answer and the source reading it was given for."""

    answer: _Answer | None = None


class _Checked(Stamped):
    """The page's last check of its saved source, under the source and history readings
    taken before it."""


def checked_source(page_dir: Path) -> tuple[str, SourceCheck]:
    """The saved source's reading, and a check of the source against the log as both
    stand. The page keeps the check until either moves, and readers that ask for it at
    once share one (`page_memory.once`).

    The readings are taken before anything is read, so a write that lands during the
    check moves the page past it and the next call checks again."""
    readings = source_readings(page_dir)
    return readings[0], once(
        memo(page_dir, _Checked).of("source", readings),
        "check",
        lambda: check_source(page_dir, read_events(page_dir)),
    )


def check_ahead(page_dir: Path) -> None:
    """Check the saved source for a caller about to open the page's transaction, and
    once more if something moved meanwhile."""
    for _ in range(CHECKS_AHEAD):
        checked_source(page_dir)


@contextmanager
def activated_page(page_dir: Path) -> Generator[tuple[PageTransaction, Activation]]:
    """The page's transaction with its saved source activated, checked before the
    transaction opens where the source has moved."""
    if held_activation(page_dir, source_readings(page_dir)[0]) is None:
        check_ahead(page_dir)
    with PageTransaction(page_dir) as page:
        yield page, _activate_source(page_dir, page)


def activate_source(page_dir: Path, *, transaction=None) -> Activation:
    """Activate complete valid source inputs, or keep the last good revision.

    An activation that wrote a revision is held as the answer the next call
    would give: the source is now the active revision, and nothing was created."""
    if transaction is not None:
        return _activate_source(page_dir, transaction)
    with activated_page(page_dir) as (_page, activation):
        return activation


def held_activation(page_dir: Path, source: str) -> Activation | None:
    """The answer `activate_source` would give without checking anything, while the
    one it holds was given for this source reading (`source_readings`), else None."""
    answer = memo(page_dir, _Held).answer
    return answer.activation if answer and answer.source == source else None


def _activate_source(page_dir: Path, page: PageTransaction) -> Activation:
    if (held := held_activation(page_dir, source_readings(page_dir)[0])) is not None:
        return held
    source, checked = checked_source(page_dir)
    try:
        activation = activate_checked_source(page, checked)
    except OSError as error:
        # The disk is full, or Leaf may not write here. The next read tries again.
        unstored = (
            f"Leaf couldn't save this version ({error.strerror}), so the page still "
            "shows the last one"
        )
        return Activation(latest_revision(page_dir), unstored, False)
    hold_activated(page_dir, source, activation)
    return activation


def hold_activated(page_dir: Path, source: str, activation: Activation) -> None:
    """Hold an activation as the answer the next `activate_source` gives.

    `source` is the source reading taken before the check that activated it. A stamp
    checks the source and activates it as the active revision, so a state read in the
    same process, such as a page server beside the command, finds it active rather than
    checking it again; a write since that reading moves the page past this answer."""
    memo(page_dir, _Held).answer = _Answer(source, activation._replace(created=False))
