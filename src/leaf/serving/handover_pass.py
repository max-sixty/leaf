"""The render check a page's server runs on what the agent hands over, and the reading
each render check leaves behind.

`page check --render` blocks the agent for the whole browser pass, so an agent making a
quick edit can hand the page over without it. So the server reads the revision itself,
and the agent hears what it found at its next delivery.

**What starts a reading.** A live claimant has handed the page over
(`activity.source_handed_over`, the same handover boundary the served state uses to
surface a failing save's `source_error`), no file its revision
is built from has been written for `QUIET_S` (`revision_written`), and its live revision
is not the one the latest reading read. A handover is the turn's end, as the activity
fold reads it (`presence.claimant_reading`), or a `handover` event (from
`leaf wait` or a host) after its last save, whichever its harness records first: a
turn record can close only as the session ends, if at all. The event keeps its time to
the millisecond, so one made in the millisecond of the save counts as after it. Saves
inside a turn coalesce into the one reading at its handover, and `QUIET_S` coalesces
saves that keep landing after it, such as a build the agent left running. The server
makes a save live only once a reading is due, so on a page with no tab open the saves
inside a turn make no revisions. A page nobody holds has nobody to tell, so its revision
waits for the session that takes it up. The reading
outlives the server, so a page served again reads only a revision no reading has read:
an older page, its first time served by this Leaf, is read once. A reading runs in a process of its own at low priority, away from the server that
answers the user's updates, and a server waits for its reading before it looks again.
Readings of different pages run side by side, with no lock across the state home to run
one at a time: on a real page such a lock rarely holds anything back, and a reading that
never ends would stop every page's. A server started again while its predecessor's
reading still runs may read that revision a second time. The first of the two to tell,
inside the page's transaction, tells the revision, and the other tells nothing and
leaves its reading. A reading that runs past `DEADLINE_S` is ended by its own alarm.
Only a page whose own script never stops gets there, so its server tells the agent, as
a failure, that the revision couldn't be read, and keeps that as the revision's
reading, so the page costs the deadline once. Until the alarm, its server reads no
later revision of the page. A handover right after the last save waits `QUIET_S` for
the revision to stand, then for the reading.

A save Leaf refuses to show has no revision to read. The agent hears why at once, as an
`error` event, since the user still sees the page before it.

**What it costs.** A reading costs a little less than `page check --render`, which also
saves the screens, and more on larger pages; on a page that fails plain check it stops
at the markup check, as the check does, its browser started and unread. Under load a
reading takes as long at this niceness as at 0. A session saving 100 times in one turn
pays one reading. A page that nothing moves costs nothing, since its server looks only
once its listing publisher finds that the page or its session moved
(`PageListingPublisher.moved`) and once a save handed over has stood.

**What it tells.** The findings the page's latest reading didn't hold, as a `render`
event (`events.md`) whose handling clause tells failures from advice. A reading is kept
only once the agent has heard every finding in it, advice of one kind as a count: an
agent's own `page check --render`
reports them all, and the server keeps its reading once it has told the agent what was
new in it. A reading whose revision a save has replaced since the check froze the source
tells nothing and leaves the page's reading as it was, so the next reading tells its
findings. Under the `error` event's clause agents change the page for advice; this
clause keeps failures fixed and has agents mostly leave the advice. A failure wakes the
agent: failures are rare on real pages, and those found are real. Advice alone wakes
nobody and goes with the agent's next delivery (`delivery.deliverable`), one finding
for each kind (`folded`), since real
pages often hold only advice, and a wake for it would mostly spend a turn
deciding to leave the page alone. A finding keeps its place by the element it names
(`_place`), so an edit that moves a measurement doesn't tell it again and a fault fixed
and reintroduced is told again. A failure told once isn't told again while it stands, so
an agent that can't fix it isn't woken for each attempt, and a revision the agent
checked itself is neither read twice nor told back to it.

A reading a browser couldn't finish (`findings.Finding.unread`) says nothing of the
page, so it leaves no reading. A reading refuses nothing: recording a layout fault
breaks no guarantee a stamp keeps, so `page stamp` takes a version whatever its
reading found.
"""

import os
import signal
import subprocess
import sys
import threading
import time
from collections import Counter
from collections.abc import Callable
from datetime import datetime
from pathlib import Path

from leaf.agents.presence import claimant_reading
from leaf.agents.wake import wake_page
from leaf.base.findings import Finding
from leaf.base.harness import detached_environment
from leaf.log.event_log import read_events
from leaf.log.observation_log import note
from leaf.records.activity import source_handed_over
from leaf.records.event_contracts import append_admitted
from leaf.records.render_reading import read_reading, write_reading
from leaf.records.revisioning import activate_source
from leaf.records.transaction import PageTransaction, requires_agent_attention
from leaf.source.page_inputs import source_readings
from leaf.source.revision_artifact import read_revision, revision_written

# Set to `off` by a caller whose pages must hold only what it wrote: the suite.
VARIABLE = "LEAF_RENDER_PASS"
# How long a revision stands before anyone reads it.
QUIET_S = 10
# The whole reading, which only a page whose own script never stops should reach: 47
# times the 38 s of the slowest real reading, and 5 times the 384 s of the corpus, the
# heaviest page the suite renders. The reading's own alarm ends it, so a reading
# outlives its server by no more.
DEADLINE_S = 1800
# Lower than the user's and other sessions' work, without the throttling of a background
# QoS, which holds headless Chrome to about 10 fps and breaks a timed reading.
NICENESS = 10


def remember_reading(page_dir: Path, digest: str, data: str, checked) -> None:
    """Leave what `checked`, a `command.BrowserCheck`, read of the revision `digest`
    with the data version `data` as the page's latest reading, where a browser finished
    it: the agent that ran the check read every finding. It writes inside the page's
    transaction, so a server's reading that `_tell` is weighing under it can't replace
    this one unseen."""
    if (found := _finished(checked)) is not None:
        with PageTransaction(page_dir):
            write_reading(page_dir, digest, data, *found)


def _finished(checked) -> tuple[list[dict], dict[str, dict]] | None:
    """Every finding of a browser that finished reading the page, as
    `findings.Finding.json` gives it, with what each visual drew
    (`RenderReading.visuals`, none where failing page code ended the check before the
    render check), or None where it didn't."""
    findings = checked.findings()
    if any(f.unread for f in findings):
        return None
    visuals = checked.render.visuals if checked.render is not None else {}
    return [finding.json() for finding in findings], visuals


def _place(finding: dict) -> tuple[str, str]:
    """What makes two readings' findings one fault: its code and the element it names,
    whose measurements an edit may move. One that names none is placed by the thread it
    concerns (`values["thread"]`), as a thread the page couldn't draw, or by the message
    it carries (`values["text"]`), as two console errors differ only by theirs, and
    otherwise by its code alone, since its words carry measurements, such as how far
    the page scrolls sideways."""
    values = finding.get("values", {})
    named = finding.get("at") or values.get("thread") or values.get("text", "")
    return finding["code"], named


def untold(before: dict | None, findings: list[dict]) -> list[dict]:
    """The `findings` the reading `before` didn't hold, as a `render` event carries
    them: their words, with no measurements behind them."""
    heard = {_place(finding) for finding in (before or {"findings": []})["findings"]}
    return [
        {key: value for key, value in finding.items() if key != "values"}
        for finding in findings
        if _place(finding) not in heard
    ]


def folded(findings: list[dict]) -> list[dict]:
    """`findings` with each kind of advice on an element told once, on the first. A
    page whose every field moves the list below it otherwise fills the delivery that
    brings the user's next words, and the agent has to fetch those with a command."""

    def foldable(finding: dict) -> bool:
        return finding["severity"] == "advice" and bool(finding.get("at"))

    alike = Counter(finding["code"] for finding in findings if foldable(finding))
    kept, told = [], set()
    for finding in findings:
        code, more = finding["code"], alike[finding["code"]] - 1
        if foldable(finding) and more > 0:
            if code in told:
                continue
            told.add(code)
            finding = {
                **finding,
                "text": f"{finding['text']} (and {more} more like it)",
            }
        kept.append(finding)
    return kept


def read_and_tell(page_dir: Path, check: Callable) -> None:
    """Read the page's live revision, where no reading has read it, and tell its agent
    what it hasn't heard, in a `render` event on that revision, unless a save has since
    moved the page past it: the next reading tells them. A diagnostic records what a
    reading cost. `check` is `validation.command.check_page`, which reads the page as
    `page check --render` does; its caller passes it in, since the check sits above
    the page's server that runs this pass."""
    if _unread(page_dir):
        _read_and_tell(page_dir, check)


def cmd_read(page_dir: Path, check: Callable) -> None:
    """`leaf page _read`, the process a server starts for each reading
    (`HandoverPass._read`): it reads at `NICENESS`, and its own alarm ends it at
    `DEADLINE_S`. Both settings last as long as the process, so only this process makes
    them: an alarm left armed in another caller of `read_and_tell` would end it
    `DEADLINE_S` later."""
    signal.alarm(DEADLINE_S)
    os.nice(NICENESS)
    read_and_tell(page_dir, check)


def _read_and_tell(page_dir: Path, check: Callable) -> None:
    started = time.monotonic()
    report, read = check(page_dir, render=True, screens=False)
    told = []
    if read is None:
        outcome = "source-refused"
        codes = [finding["code"] for finding in report["findings"]]
    elif (found := _finished(read[2])) is None:
        outcome = "unread"
        codes = [finding.code for finding in read[2].findings()]
    else:
        outcome = "read"
        codes = [finding["code"] for finding in found[0]]
        told = _tell(page_dir, read[0], read[1], *found)
    _note_pass(page_dir, started, outcome, codes, told)


def _note_pass(
    page_dir: Path, started: float, outcome: str, codes: list[str], told: list[dict]
) -> None:
    """What the pass observed, including checks that produced no page reading."""
    note(
        page_dir,
        {
            "type": "render_pass",
            "outcome": outcome,
            "durationMs": round((time.monotonic() - started) * 1000),
            "findingCodes": codes,
            "told": len(told),
        },
    )


def _tell(
    page_dir: Path,
    digest: str,
    data: str | None,
    found: list[dict],
    visuals: dict[str, dict],
) -> list[dict]:
    """Tell the agent the findings `found` of the revision `digest`, read with the data
    version `data`, that the page's latest reading didn't hold, and leave them, with
    the `visuals` it read, as its reading, where that revision is still live and no
    reading of it beside this one told first. The findings told."""
    with PageTransaction(page_dir) as page:
        live = _live(page_dir, page)
        before = read_reading(page_dir)
        # A reading of this revision beside this one that told first, under this
        # transaction, has told it.
        if live is None or live[1] != digest or _has_read(before, digest):
            return []
        told = untold(before, found)
        if told:
            event, _ = append_admitted(
                page,
                {
                    "kind": "render",
                    "author": "page",
                    "revision": live[0],
                    "findings": folded(told),
                },
            )
            if requires_agent_attention(event):
                wake_page(page)
        write_reading(page_dir, digest, data, found, visuals)
    return told


def _has_read(reading: dict | None, digest: str) -> bool:
    """Whether the page's latest reading, `reading`, read the revision `digest`."""
    return reading is not None and reading["digest"] == digest


def _live(page_dir: Path, transaction: PageTransaction) -> tuple[int, str] | None:
    """The page's live revision as of now, with its artifact digest, a save since a
    check froze the source included, made live as a tab would make it; None where the
    page has no valid revision."""
    revision = activate_source(page_dir, transaction=transaction).revision
    if revision is None:
        return None
    return revision, read_revision(page_dir, revision).digest


def _unread(page_dir: Path) -> str | None:
    """The digest of the revision the agent handed over, which this makes live where no
    tab has, where no reading has read it. None where Leaf refuses to show the save: the
    user still sees the revision before it, so this tells the agent why."""
    if not (page_dir / "index.html").is_file():
        return None
    with PageTransaction(page_dir) as page:
        made = activate_source(page_dir, transaction=page)
        if made.error is None:
            assert made.revision is not None
            digest = read_revision(page_dir, made.revision).digest
            return None if _has_read(read_reading(page_dir), digest) else digest
        # Once for each save: a data write or a new server looks at the same one again.
        text = f"Leaf can't show the last save of index.html: {made.error}"
        saved = revision_written(page_dir) / 1e9
        if not any(
            event.get("text") == text
            and datetime.fromisoformat(event["ts"]).timestamp() >= saved
            for event in page.events
        ):
            append_admitted(page, {"kind": "error", "author": "page", "text": text})
            wake_page(page)
    return None


class HandoverPass:
    """One page server's reading of what its claimant hands over. `settled` is the
    source reading (`source_readings`) it needs to ask nothing more about, so a page
    that hasn't moved costs a look its file stamps, as a neighbour's listing does."""

    def __init__(self, page_dir: Path):
        self.page_dir = page_dir
        self.settled: str | None = None

    def run(self, moved: threading.Event) -> None:
        """Look for this server's lifetime, each time `moved` is set. A reading that
        fails is the page's loss of an early reading and not of its server, so a failure
        here ends only this."""
        if os.environ.get(VARIABLE) == "off":
            return
        try:
            while True:
                moved.clear()
                moved.wait(self.look())
        except Exception as error:
            print(
                f"leaf server: {self.page_dir}: render pass stopped: {error}",
                file=sys.stderr,
                flush=True,
            )

    def look(self) -> float | None:
        """Start a reading if one is due ("What starts a reading"), and wait for it.
        The source's own time decides whether one is due, so nothing is made live
        before then. Returns the seconds until a save handed over will have stood, where
        that is all a reading waits for."""
        page_dir = self.page_dir
        source = source_readings(page_dir)[0]
        if source == self.settled:
            return None
        present, turn = claimant_reading(page_dir, read_events(page_dir))
        saved = revision_written(page_dir)
        if not present["session_alive"] or not source_handed_over(present, turn, saved):
            return None
        if (left := saved / 1e9 + QUIET_S - time.time()) > 0:
            return left
        if (digest := _unread(page_dir)) is not None:
            self._read(digest)
        self.settled = source
        return None

    def _read(self, digest: str) -> None:
        """Read the revision `digest` in a child that speaks for no harness session, so
        the claimant's command diagnostics don't count its seconds as the agent's. A
        child ended by its alarm told nothing, so this tells the agent that the revision
        couldn't be read."""
        started = time.monotonic()
        ended = subprocess.run(
            [sys.executable, "-P", "-m", "leaf", "page", "_read", str(self.page_dir)],
            stdin=subprocess.DEVNULL,
            stdout=subprocess.DEVNULL,
            env=detached_environment(None),
            check=False,
        ).returncode
        if ended == -signal.SIGALRM:
            overran = Finding("reading-overran", values={"seconds": DEADLINE_S})
            told = _tell(self.page_dir, digest, None, [overran.json()], {})
            _note_pass(self.page_dir, started, "timed-out", [overran.code], told)
        elif ended:
            _note_pass(self.page_dir, started, "failed", [], [])
