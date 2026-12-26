"""Command boundary for mutable-source validation.

`page check` returns one JSON object, which the CLI prints and exits with its status
(`cli.Reported`): `status`, the exit status; `findings`, every finding as
`findings.Finding.json` gives it, the markup checks' first; and `browser`, the browser
gates `asked` for and those that `ran`, in which browser or why none could, at which
window, with the saved screens even where a gate reports findings, unless the page
was not ready for them: the window as the page opens, and with `--render` the render
check's. Each gate runs on a page an earlier one failed where the page can still be
drawn, so one check names every fault it can see. Refused markup that leaves nothing to
draw ends the check, and `browser` is null: a source with no capture to serve, as one
naming a file the page lacks, or a page its own markup keeps from getting ready.
The agent's render check leaves its reading (`render_reading`) for `page state` and for
the page's server (`handover_pass`), which runs the same check without its screens
(`check_page`) and keeps its own reading. The render check's findings include each
open thread on a part its visual didn't draw (`anchor_capture.undrawn_threads`). Beside the source's own findings it names
the drafts a Leaf of another version left in the page directory
(`other_version_drafts`).
"""

from dataclasses import replace
from pathlib import Path

from leaf.base.event_reader import read_events
from leaf.base.files import list_revisions
from leaf.base.findings import Finding
from leaf.base.leases import page_locked
from leaf.base.schema import DRAFTS_FILE
from leaf.log.thread_context import active_threads
from leaf.records.authored_checks.source import (
    check_source,
    covered_rewrites,
    dropped_quotes,
    moved_threads,
    source_advice,
)
from leaf.records.revision_activation import prospective_activation
from leaf.serving.handover_pass import remember_reading
from leaf.source.anchor_capture import undrawn_threads
from leaf.source.layer import selected_layer
from leaf.source.package_lint import lint_page_packages
from leaf.source.registry.contract import RegistryError
from leaf.source.registry.storage import layer_record


def cmd_check(page_dir: Path, render: bool = False) -> dict:
    """`page check` as the agent runs it, whose render check leaves a reading of every
    finding it reported, since the agent has read them all."""
    report, read = check_page(page_dir, render)
    if read is not None:
        remember_reading(page_dir, *read)
    return report


def other_version_drafts(page_dir: Path) -> list[Finding]:
    """A note naming each drafts store a Leaf of another shape of it kept in the page
    directory, which this Leaf reads none of (`state.Record.others`): the user's
    unsent words, which only the user can say are no longer wanted. The page's other
    records of other shapes are disposable, so `page check` names none of them."""
    from leaf.serving.drafts import DRAFTS

    return [
        Finding(
            "other-version-drafts", values={"page": str(page_dir), "file": str(file)}
        )
        for file in DRAFTS.others(page_dir / DRAFTS_FILE)
    ]


def check_page(page_dir: Path, render: bool = False, *, screens: bool = True):
    """`page check`'s report, and where a render check read a source that can go live,
    the digest of the revision it read and the version of the data it read it with
    (`data.data_version`), with what the browser read
    (`render_check.command.BrowserCheck`), else None. Freezes the checked source and data
    before running slow, read-only browser work. The browser starts while the source is
    checked."""
    from leaf.pages.render_check.command import starting_render_check, user_engine

    with starting_render_check(user_engine(page_dir)) as run:
        return _check_page(page_dir, render, screens, run)


def _check_page(page_dir: Path, render: bool, screens: bool, run):
    """`check_page`, reading the page in the browser that `run` reads in."""

    def reported(status, findings, browser=None):
        return {
            "status": status,
            "findings": [f.json() for f in findings],
            "browser": browser.json() if browser else None,
        }

    with page_locked(page_dir):
        # A page this Leaf can neither serve nor write (`layer_record`), or whose
        # layer can't be composed to serve it, passes no check of its source: the
        # repair it names comes first. The check composes the layer here because
        # reading the page needs only its vocabulary (`layer.LayerVocabulary`).
        try:
            if (record := layer_record(page_dir)) is not None:
                selected_layer(record, page_dir)
        except RegistryError as error:
            return reported(1, list(error.findings)), None
        events = read_events(page_dir)
        result = check_source(page_dir, events)
        active = max(list_revisions(page_dir), default=0)
        found = [
            *result.errors,
            *moved_threads(page_dir, events, active - 1, result),
            *dropped_quotes(page_dir, events, result),
            *source_advice(page_dir, result),
            *(lint_page_packages(page_dir) if result.registry is not None else ()),
            *other_version_drafts(page_dir),
        ]
        # A refused source is drawn for its author, whose next look then has every
        # fault in it. The page's server, which asks for no screens, reads only what it
        # serves, and a refused source never goes live.
        if result.artifact is None or (result.errors and not screens):
            return reported(1, found), None
        from leaf.pages.page_snapshot import capture_page_snapshot

        # The candidate shows as putting it live would leave the page: with the
        # record of what it replaces, such as the ranks it translates moves to.
        activation = prospective_activation(page_dir, events, result)
        log = [*events, activation] if activation else events
        found.extend(covered_rewrites(page_dir, log, active - 1, result))
        snapshot = capture_page_snapshot(
            page_dir,
            result.document,
            result.revision.candidate,
            url="/",
            artifact=result.artifact,
            log=log,
        )

    from leaf.pages.render_check.command import browser_check

    browser = browser_check(
        page_dir,
        snapshot,
        run,
        render=render,
        screens=screens,
    )
    read_through = browser.render is not None and browser.render.complete
    if result.errors and browser.screens is None and not read_through:
        # The page never got ready, and the refusal is why, as where the page's own
        # `<base>` sends Leaf's files elsewhere, so what the browser saw is its echo.
        return reported(1, found), None
    if browser.render is not None and browser.render.visuals:
        # The threads the drawn page held, judged by what it drew: the reading the
        # agent and the page's server keep holds these beside what the browser found.
        threads = active_threads(page_dir, events)
        undrawn = undrawn_threads(threads, browser.render.visuals)
        render_reading = replace(
            browser.render, findings=[*browser.render.findings, *undrawn]
        )
        browser = replace(browser, render=render_reading)
    status = 1 if result.errors else browser.status
    report = reported(status, [*found, *browser.findings()], browser)
    read = (result.artifact.digest, snapshot.context.data["version"], browser)
    return report, read if render and not result.errors else None
