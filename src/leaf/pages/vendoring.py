"""Page initialization, and the layer record that selects a page's packages.

A page records its selection (`registry.storage.LAYER`); every Leaf that reads it
composes the layer itself (`layer.selected_layer`). A package selected by name is the
reading Leaf's, bundled or installed on its machine. A package selected by path is
copied into the page's `package-copies/` and recorded as that copy, since the path names a
directory relative to where `page init` ran, which no other reader can find: the
Codex adapter, a server started elsewhere, or the website's container. Edits to it
reach the page at the next `page init --package`. Changing the selection, or
taking the page to this Leaf's page protocol, refreshes an active revision from
valid source before returning, so deliveries use the new vocabulary without needing
a browser or state read first. Invalid source keeps its last good revision and
reports its check errors. A page with no active revision stays unactivated. A server
another copy of Leaf started hands its page to this one (`follow_copy`),
which renews the page's layer where it needs that and restarts the server under
this Leaf.

A page's look is one of the packages it lists, Leaf's own `reading` among them: Leaf
composes the mandatory layer and then the listed packages in order
(`layer.layer_inputs`), and adds none of its own. The user chose this over a theme
selected apart from the packages, and over composing `reading` under every page. One
list keeps a look an ordinary package, which a page builds on by listing it first and
replaces by leaving it out; a look Leaf added would be one each such page had to
decline. A page that lists no look draws in the browser's defaults, so the shipped
instructions tell an author to list one (`skills/leaf/SKILL.md`, "Author the page"),
and `page init` returns the selection it recorded.
"""

from __future__ import annotations

import contextlib
import os
import re
import shutil
import sys
from collections.abc import Callable, Sequence
from pathlib import Path
from typing import NamedTuple

from leaf.base.claims import claim_path, remove_claim
from leaf.base.event_reader import read_events
from leaf.base.files import refuse_stray_link
from leaf.base.findings import Finding, hold, note, release
from leaf.base.harness import claim_harness, session_harness
from leaf.base.harnesses.base import Harness
from leaf.base.leases import page_locked, serving_locked
from leaf.base.loaded_copy import LoadedCopy
from leaf.base.locations import (
    first_overlap,
    path_is_within,
    path_location,
    paths_same,
)
from leaf.base.machine import user_instructions
from leaf.base.refusals import PageUnreadable, Refused
from leaf.base.schema import (
    HTML_NAME,
    PACKAGES_DIR,
    PAGE_OWNED_DIRS,
    PAGE_OWNED_FILES,
)
from leaf.base.server import read_service
from leaf.base.service import (
    claim_is_active,
    claimant_matches,
    held_elsewhere,
    is_preview,
    page_claim,
    refuse_held,
    refuse_past_hooks,
)
from leaf.log.event_log import initialized, start_log
from leaf.pages.hosting import (
    check_servable,
    hide_from_git,
    restarting_server,
    serving_incarnation,
)
from leaf.records.transaction import PageTransaction, reading_page
from leaf.serving.server_lifetime import follow_server
from leaf.source.layer import (
    compose_layer,
    layer_roots,
    read_layer,
    refuse_overlap,
    ships,
)
from leaf.source.package import Package, read_package
from leaf.source.registry.kernel import kernel_event_kinds
from leaf.source.registry.storage import (
    IncompatibleLayer,
    layer_packages,
    layer_record,
    write_layer,
)


def cmd_init(
    page_dir: Path,
    selected: tuple[str, ...] | None = None,
    *,
    dry_run: bool = False,
) -> dict:
    """Create a page, or rewrite an existing one's layer record inside a restart of
    its service. The result names the page and the packages its record now selects,
    with `user_instructions` first when `instructions` is set in `config.toml`, so
    whoever chose them reads the whole selection back, as after an init that
    replaced it, with a note naming each package the replaced selection held and
    the new one leaves out.

    Everything that can refuse the rewrite is decided first, in a dry run with the
    page still served, so a refused one leaves its server untouched: a restart
    would bring this Leaf's server back over a record it may not serve. A page a
    live session holds is rewritten only for that session (`service.refuse_held`).
    An unchanged record and package copies need no transition, so neither
    files nor the server change. `dry_run` reports this decision without committing.
    Only a changed contract takes the service down (`hosting.restarting_server`)
    for the init itself, which decides again under the page transaction, since the page may
    have moved in between: the restart's stop needs the page lock, so neither step
    can hold it across the gap. The page's serving lock spans the second decision
    and the restart (`_reinit`).

    The page lock is the directory itself, so a page that does not exist yet is
    made first, owner-only: the directory holds the discussion and service state
    whose URL carries the machine key. A directory the caller already made keeps
    the mode they chose, and a refused init takes back the empty directory it made.
    """
    instructions = user_instructions()
    made = not page_dir.exists()
    if dry_run and made:
        raise Refused(
            f"{page_dir} does not exist; initialize it before planning a change"
        )
    if made:
        _refuse_package_target(page_dir, layer_roots(selected or ()))
        page_dir.mkdir(mode=0o700, parents=True, exist_ok=True)
    harness = session_harness()
    plan = None
    if not initialized(page_dir):
        if dry_run:
            raise Refused(f"{page_dir} is not initialized")
        # A page with no log has no server to hold down, and a refused init leaves
        # the directory as it found it. Another init may make the page first, and
        # serve it, so this one then rewrites that page as an existing one, below.
        with page_locked(page_dir):
            if not initialized(page_dir):
                try:
                    _, plan = _init_page(page_dir, selected)
                except BaseException:
                    if made and not any(page_dir.iterdir()):
                        page_dir.rmdir()
                    raise
    if plan is None:
        refuse_held(page_dir, harness)
        _refuse_held_past_hooks(page_dir, harness)
        if dry_run:
            with page_locked(page_dir):
                plan = _plan_page(page_dir, selected, fresh=False)
            return {"page": str(page_dir), "changed": plan.changed}
        errors, plan = _reinit(page_dir, selected, harness)
        if unready := _unready(page_dir, errors):
            note(unready)
    # A plan is missing only where a `still` turned false, and this init passes none.
    assert plan is not None
    hide_from_git(page_dir)
    # What the selected packages advise their authors, who chose them here.
    note(*plan.advice)
    result = {"page": str(page_dir), "packages": plan.record["packages"]}
    return {"user_instructions": instructions, **result} if instructions else result


def _can_renew(page_dir: Path, harness: Harness | None) -> bool:
    """Whether `page_dir` is at an older page protocol and not held elsewhere for
    `harness` (`event_contracts.write_refusal`, `service.held_elsewhere`)."""
    from leaf.records.event_contracts import write_refusal

    refusal = write_refusal(page_dir)
    return (
        refusal is not None
        and refusal.code == "foreign-layer"
        and held_elsewhere(page_dir, harness) is None
    )


def _refuse_held_past_hooks(page_dir: Path, harness: Harness | None) -> None:
    """`service.refuse_past_hooks` where `harness`'s session holds the page. Any Leaf
    changes a page nobody holds, since hooks read only the pages their session holds,
    and a command that takes the page is refused as it prepares its claim
    (`service.prepare_claim`)."""
    if harness is not None and claimant_matches(page_claim(page_dir), harness):
        refuse_past_hooks(page_dir, harness)


def renew_layer(
    page_dir: Path,
    harness: Harness | None,
    lock: int | None = None,
    *,
    deadline: float | None = None,
) -> Finding | None:
    """Take a page at an older page protocol, which this Leaf cannot serve
    (`event_contracts.write_refusal`), to this Leaf's, for the session `harness`
    names, and say what still holds the page back, for its agent to act on.

    A plugin update that bumps the page protocol reaches a session once its hooks
    run the update (`session-lifetime.md`, "Which Leaf runs a session"), and its
    Leaf then refuses every page the session holds until the agent runs the
    `leaf page init` the refusal names. That init keeps the page's log, and so
    its threads and decisions, its source and its selection, so it asks nothing of
    the agent's judgment, and the first Leaf to act for the page's session makes it
    instead: a write command naming the page (`cli.resolve_dir`, `cli.claim`,
    `renew_for_serve`), the prompt hook
    serving the page again (`reconnect`), a hook that reads the session's pages
    (`renew_held`), or the restart of a page server that follows the session's copy
    (`follow_copy`). A command that only reads the page leaves it as it is.
    Only the session holding the page renews it, or any caller while no live
    session does: another session may still run the
    Leaf that initialized the page, which renewing would lock out of it, and its own
    first hook under this Leaf renews it. Nor does it renew a page a newer Leaf
    initialized, which `_plan_page` refuses, and it raises
    `service.refuse_past_hooks`'s refusal for a page whose session's hooks run an older
    Leaf. A caller that holds the page's serving lock already passes it as `lock`
    (`leases.serving_locked`). A hook passes its
    `deadline`, past which it won't wait for another change to the page's server
    (`_reinit`).

    What it finds is why the renewal was refused, or the `page check` errors that
    keep index.html from activating under the new layer, since a source an older
    Leaf accepted may fail this one's checks. A log this Leaf can't read, or an
    earlier version whose package broke, raises `refusals.PageUnreadable` instead:
    the page is refused rather than the renewal, so a command naming the page stops,
    and a reader of all the session's pages skips it. None where the page needed no
    renewal or took one cleanly. Each of these readings is
    taken again under the page lock and transaction the renewal holds, since another
    Leaf, newer or older, may re-initialize the page or another session take it in
    between."""

    def renewable() -> bool:
        return _can_renew(page_dir, harness)

    if not renewable():
        return None
    _refuse_held_past_hooks(page_dir, harness)
    try:
        errors, _ = _reinit(page_dir, None, harness, renewable, lock, deadline)
    except PageUnreadable:
        raise
    except Refused as error:
        return Finding(
            "renewal-refused", values={"page": str(page_dir), "error": str(error)}
        )
    return _unready(page_dir, errors)


def renew_for_serve(page_dir: Path, harness: Harness | None) -> Finding | None:
    """`renew_layer` before `server start` or `server run` serves the page, refusing
    a page at an older page protocol that a session other than `harness`'s holds
    (`service.refuse_held`). Only the holding session renews such a page, so
    another takes it over first with `leaf page claim`, which renews it, and the
    refusal names that claim: the serve's own refusal of the old layer would name
    `leaf page init`, which refuses a held page in turn."""
    from leaf.records.event_contracts import write_refusal

    refusal = write_refusal(page_dir)
    if refusal is not None and refusal.code == "foreign-layer":
        refuse_held(page_dir, harness)
    return renew_layer(page_dir, harness)


def renew_held(
    page_dir: Path,
    session_id: str,
    lock: int | None = None,
    *,
    deadline: float | None = None,
) -> Finding | None:
    """`renew_layer` for a reader acting for `session_id`, the session holding the
    page: a hook that reads the session's pages (`hook_transport.read_plans`), as the
    prompt and Stop hooks do and a tool boundary does with something to carry or a
    status check due, and the restart of a page server under another copy
    (`follow_copy`). After an update in place that moves the page protocol, the
    restart's renewal comes before the session's next hook, so the successors of the
    session's watch and of Codex's adapter, which only read the page, deliver its
    input once the renewal lands.

    A page another session holds is left alone, and so is a developer preview
    (`service.is_preview`), whose preview watcher owns its runtime and protocol. A
    server another harness's copy started, replaced in place, can serve a page a
    session of another harness took since, whose hooks run an older Leaf, so its
    renewal is refused (`service.refuse_past_hooks`). `lock` and a hook's `deadline`
    are `renew_layer`'s."""
    held = page_claim(page_dir)
    if held is None or held["id"] != session_id or is_preview(page_dir):
        return None
    return renew_layer(page_dir, claim_harness(held), lock, deadline=deadline)


def follow_copy(page_dir: Path, server_id: str, lock: int) -> None:
    """`server _follow`: restart at its address, under this Leaf, the server
    `server_id` names, which another copy started: the copy this Leaf replaced at
    the same path, as that server asks (`server_lifetime.stop_when_service_ends`), or
    another Leaf, as the hooks of a session running this Leaf ask for a
    page the session holds (`reconnect`).

    A page at an older page protocol, as an update can leave it, is renewed first,
    while the server `server_id` names still serves it, for the live session holding the page (`renew_held`) or while none does
    (`renew_layer`). After an update in place, no hook runs before this
    renewal, so the successors of the session's watch and of Codex's adapter read the
    page once it lands. The renewal restarts the server itself.

    Otherwise the restart (`hosting.restarting_server`) follows, for the session
    holding the page, unless the page changed since the follow was asked: a server
    another start put in place of the one `server_id` names, such as a checkout's or
    the renewal's, keeps running; a page this Leaf still can't serve, as one whose
    renewal was refused, stays with the server serving it
    (`hosting.check_servable`); a disabled service stays stopped; and a session
    service whose session has ended retires after its grace, as it would have on the
    old copy. The follow restarts any enabled service whose record still names
    `server_id`, even when no server is running, so a successor revives a service
    whose old server a displaced follow stopped before its own restart failed. If
    another in-place update replaces this copy before or during the restart, the
    follow hands over to the copy now at `state.PLUGIN_ROOT`
    (`server_lifetime.follow_server`). The follow holds the page's serving lock,
    `lock`, throughout (`leases.serving_locked`), so any other change to the page's
    server, another follow included, comes wholly before or after it.

    Nothing reads a follow's output, so what it notes, such as what holds a renewal
    back or a restart that leaves the server stopped, and why it refused a page, is
    queued for the live session holding the page (`wake.queue_waking`)."""
    hold()
    try:
        _follow_copy(page_dir, server_id, lock)
    finally:
        told = [str(found) for found in release()]
        if (
            told
            and (held := page_claim(page_dir)) is not None
            and claim_is_active(held)
        ):
            from leaf.agents.wake import queue_waking

            queue_waking(held["id"], told)


def _follow_copy(page_dir: Path, server_id: str, lock: int) -> None:
    loaded = LoadedCopy()

    def displaced() -> bool:
        return loaded.replaced() or not Path(sys.executable).exists()

    hand_over = False
    try:
        if displaced():
            hand_over = True
        elif serving_incarnation(page_dir) == server_id:
            held = page_claim(page_dir)
            try:
                if held is None or not claim_is_active(held):
                    renew_layer(page_dir, None, lock)
                elif unready := renew_held(page_dir, held["id"], lock):
                    note(unready)
            except PageUnreadable as unreadable:
                note(
                    Finding(
                        "page-unreadable",
                        values={"page": str(page_dir), "error": str(unreadable)},
                    )
                )
                return
            if displaced():
                hand_over = True
            elif serving_incarnation(page_dir) == server_id:
                check_servable(page_dir)
                service = read_service(page_dir)
                held = page_claim(page_dir)
                live = claim_is_active(held)
                if service and service["lifetime"] == "session" and not live:
                    return
                with restarting_server(
                    page_dir, claim_harness(held) if live else None, lock=lock
                ):
                    pass
    except Exception:
        if not displaced():
            raise
        hand_over = True
    if hand_over:
        # The follow that takes over takes the lock for itself.
        os.close(lock)
        follow_server(page_dir, server_id)


def _reinit(
    page_dir: Path,
    selected: tuple[str, ...] | None,
    harness: Harness | None,
    still: Callable[[], bool] = lambda: True,
    lock: int | None = None,
    deadline: float | None = None,
) -> tuple[list[Finding], _PagePlan | None]:
    """Rewrite an initialized page's layer record inside a restart of its service,
    returning the errors that keep its index.html from activating under the new
    layer, and the plan the page now stands at (`_PagePlan`), or None where `still`
    no longer wanted the rewrite. Everything that can refuse is decided first, with
    the page still served, and an unchanged record restarts nothing (`cmd_init`).
    `still` says, under each lock, whether the rewrite is still wanted.

    A rewrite holds the page's serving lock (`leases.serving_locked`) from `still`'s
    second reading through the restart, since the page lock can't span the restart
    whose stop takes it. So no start lands on the page while its record is
    rewritten, and two renewals at once, as a hook reading the session's pages and
    the restart of a server that follows the session's copy can make, take turns:
    the second finds the page renewed and changes nothing. A caller that holds the
    lock already passes it as `lock`. A hook passes its
    `deadline`, past which it is refused rather than wait for the lock or end a running
    server, and leaves a start under way to finish by itself. A re-initialization that
    changes nothing takes no lock and so writes nothing; the plan is taken again
    only under the transaction (`_init_page`)."""
    with page_locked(page_dir):
        if not still():
            return [], None
        plan = _plan_page(page_dir, selected, fresh=False)
    if not plan.changed:
        return [], plan
    with reading_page(page_dir):
        _refuse_unreadable(page_dir, read_events(page_dir))
    with (
        serving_locked(page_dir, deadline=deadline)
        if lock is None
        else contextlib.nullcontext(lock)
    ) as lock:
        with page_locked(page_dir):
            if not still():
                return [], None
        with (
            restarting_server(page_dir, harness, lock=lock, deadline=deadline),
            page_locked(page_dir),
        ):
            return _init_page(page_dir, selected, still)


def _refuse_unreadable(page_dir: Path, events: list[dict]) -> None:
    """Refuse a page this Leaf can't read, whose log is `events`, before a renewal takes
    it from the Leaf that can: every reading skips an event of a type this Leaf doesn't
    know, as one an update renamed or dropped, and what was said on a version whose
    files it can't find would be read on another, or nowhere. The page keeps its record,
    so each later renewal refuses it again, and its server goes on serving the user."""
    from leaf.source.revision_artifact import manifest_path

    if unknown := {event["kind"] for event in events} - kernel_event_kinds().keys():
        raise PageUnreadable(
            f"its log holds events of types this Leaf doesn't know: "
            f"{', '.join(sorted(unknown))}",
            page_dir,
        )
    names = {e["revision"]: e["activation"] for e in events if "activation" in e}
    for revision in sorted({e["revision"] for e in events if "revision" in e}):
        if (name := names.get(revision)) is None or not manifest_path(
            page_dir, name
        ).is_file():
            raise PageUnreadable(
                f"this Leaf finds no files for r{revision}, a revision its log names",
                page_dir,
            )


def _unready(page_dir: Path, errors: list[Finding]) -> Finding | None:
    """What a re-initialization that left `errors` tells the agent, or None for
    none."""
    if not errors:
        return None
    return Finding(
        "unready-reinit",
        values={"page": str(page_dir), "errors": [str(error) for error in errors]},
    )


def start_throwaway_page(page_dir: Path, package: Package) -> None:
    """Start a page in an empty directory that selects a copy of `package`, for a
    reading Leaf takes and then deletes, as `package check --render` does with a
    package's worked examples. The mandatory layer needs no selection, and the page
    selects nothing beside the package, so the reading is the same on every machine."""
    copies = {package.name: package}
    if any(paths_same(package.root, root) for root in layer_roots()):
        copies = {}
    record = {"packages": [f"./{PACKAGES_DIR}/{name}" for name in copies]}
    _write_record(page_dir, _PagePlan(record, copies, True, [], ()))
    start_log(page_dir)


def _refuse_package_target(page_dir: Path, roots: list[Path]) -> None:
    """Refuse a page directory inside one of its own layer's packages.

    This runs before anything is written, since a rejected init must not put page
    state inside an input it was trying to protect."""
    target = page_dir.resolve()
    if package := next((root for root in roots if path_is_within(target, root)), None):
        raise Refused(f"{page_dir} is inside package {package}, not a page directory")


def _init_page(
    page_dir: Path,
    selected: tuple[str, ...] | None,
    still: Callable[[], bool] = lambda: True,
) -> tuple[list[Finding], _PagePlan | None]:
    """Start or re-select the page under its lock and its service's restart, and
    return what keeps a re-selected index.html from activating, with the plan the
    page now stands at (`_PagePlan`); a re-selection `still` no longer wants under
    the transaction commits nothing and returns no plan."""
    from leaf.records.authored_checks.source import check_source
    from leaf.records.revision_activation import activate_checked_source

    # A directory the caller prepared is still a fresh page until it is
    # `initialized`: it keeps the caller's chosen mode, takes no PageTransaction
    # yet, and a failed validation leaves it untouched.
    if not initialized(page_dir):
        from leaf.records.render_reading import clear_reading
        from leaf.serving.http_connections import clear_connections
        from leaf.source.file_bindings import clear_bindings

        plan = _plan_page(page_dir, selected, fresh=True)
        # Page-keyed state outside the directory follows the resolved path.
        # Recreating a deleted path creates a new page, so it must not inherit
        # the deleted page's owner, grants, or prior render reading
        # (`handover_pass.untold` suppresses repeated findings across digests).
        remove_claim(claim_path(page_dir))
        clear_connections(page_dir)
        clear_bindings(page_dir)
        clear_reading(page_dir)
        _write_record(page_dir, plan)
        start_log(page_dir)
        return [], plan
    # The page lock serializes this operation with other inits; an existing
    # page also has its ordinary transaction, which gives the record one order
    # against every browser append. No path takes the page transaction and then
    # the page lock, so this order cannot invert.
    with reading_page(page_dir), PageTransaction(page_dir) as page:
        if not still():
            return [], None
        plan = _plan_page(page_dir, selected, fresh=False)
        if not plan.changed:
            return [], plan
        _refuse_unreadable(page_dir, page.events)
        _write_record(page_dir, plan)
        checked = check_source(page_dir, page.events)
        if checked.revision.active:
            activate_checked_source(page, checked)
        return checked.errors, plan


class _PagePlan(NamedTuple):
    """An admitted init, decided before anything is written: the record it writes,
    the packages it copies into the page, by the name of each copy,
    whether either differs from the page's, the packages the selection it replaces
    holds and the record leaves out, and what the selected packages advise their
    authors of their own declarations (`authored_checks.declarations.layer_advice`),
    which `page init` says beside the page."""

    record: dict
    copies: dict[str, Package]
    changed: bool
    dropped: list[str]
    advice: tuple[Finding, ...]


def _plan_page(
    page_dir: Path,
    selected: tuple[str, ...] | None,
    *,
    fresh: bool,
) -> _PagePlan:
    """Read the selected layer, refusing a selection this Leaf cannot compose, and a
    page that holds a link where Leaf would write (`refuse_stray_link`), before
    anything is written.

    A page a newer Leaf initialized, at a higher page protocol, is refused rather
    than taken back to this Leaf's: a process the session started before its plugin
    updated, or an agent following an older Leaf's advice, would otherwise take the
    page down, and the newer Leaf's next command or hook up again, reloading the
    user's tabs each time. A page an older Leaf initialized keeps its selection
    (`layer_packages`)."""
    refuse_stray_link(page_dir)
    previous = None
    if not fresh:
        try:
            previous = layer_record(page_dir)
        except IncompatibleLayer as refused:
            if refused.findings[0].code == "newer-layer":
                raise
    held = () if fresh else tuple(layer_packages(page_dir) or ())
    # A selection the caller names resolves where they run; the page's own, against
    # the copies it holds.
    named = selected is not None
    if not named:
        selected = held
    roots = layer_roots(selected, Path.cwd() if named else page_dir)
    _refuse_package_target(page_dir, roots)
    from leaf.records.authored_checks.declarations import layer_advice
    from leaf.source.registry.validation import incoming_registry

    packages = read_layer(roots)
    refuse_overlap(packages)
    _refuse_input_destination_overlap(packages, page_dir.resolve())
    # Leaf's own suite composes the packages it ships, so a selection of those alone
    # needs only its vocabulary read.
    registry = (
        incoming_registry(packages)
        if all(map(ships, roots))
        else compose_layer(packages, shipped=False).vocabulary.registry
    )
    # Named by the packages the selection names, before any copy into the page.
    advice = tuple(layer_advice(packages, registry))
    copies = _copies(selected, packages) if named else {}
    record = {
        "packages": [
            f"./{PACKAGES_DIR}/{copies[value].name}" if value in copies else value
            for value in selected
        ]
    }
    dropped = [package for package in held if package not in record["packages"]]
    copied = {package.name: package for package in copies.values()}
    changed = record != previous or any(
        read_package(page_dir / PACKAGES_DIR / name).files != package.files
        for name, package in copied.items()
    )
    return _PagePlan(record, copied, changed, dropped, advice)


def _copies(
    selected: tuple[str, ...], packages: Sequence[Package]
) -> dict[str, Package]:
    """The one of `packages` each path in `selected` names, resolved against the
    working directory, refusing two whose copies in the page would share a name."""
    copies = {}
    for value in selected:
        if re.fullmatch(HTML_NAME, value):
            continue
        root = Path(value).expanduser().resolve()
        if other := next(
            (seen for seen, held in copies.items() if held.name == root.name), None
        ):
            raise Refused(
                f"packages {other!r} and {value!r} share the directory name "
                f"{root.name!r}; a page keeps each package it selects by path under "
                f"{PACKAGES_DIR}/ by that name"
            )
        package = next(each for each in packages if each.root.resolve() == root)
        copies[value] = Package(root, package.files)
    return copies


def _write_record(page_dir: Path, plan: _PagePlan) -> None:
    """Write `plan`'s copies into the page, then its record, and say which packages
    the record dropped from the selection it replaced, since no check reports a page
    that dropped its look (module header). The note is said as the record is
    written, so a step after the write that fails, such as the restart of the page's
    server, still carries it. A copy the new selection drops stays, since a stored
    revision's manifest may still name it."""
    held = page_dir / PACKAGES_DIR
    for name, package in plan.copies.items():
        target = held / name
        if package.root == target.resolve():
            continue
        staged = held / f"{name}.staged"
        shutil.rmtree(staged, ignore_errors=True)
        staged.mkdir(parents=True)
        package.write(staged)
        shutil.rmtree(target, ignore_errors=True)
        staged.rename(target)
    write_layer(page_dir, plan.record)
    if plan.dropped:
        note(Finding("dropped-packages", values={"packages": plan.dropped}))


def _refuse_input_destination_overlap(
    packages: Sequence[Package], page_target: Path
) -> None:
    # The page's own package copies are inputs `_write_record` writes.
    destinations = [
        *(page_target / name for name in PAGE_OWNED_FILES),
        *(page_target / sub for sub in PAGE_OWNED_DIRS if sub != PACKAGES_DIR),
    ]
    if overlap := first_overlap(
        [(path, path_location(path)) for each in packages for path in each.paths],
        [(path, path_location(path)) for path in destinations],
    ):
        package, destination = overlap
        raise Refused(
            f"package {package} overlaps page destination "
            f"{destination}; package and page paths must be separate"
        )
