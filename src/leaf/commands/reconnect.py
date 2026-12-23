"""As a session is resumed, and at each prompt, serve again the pages the session still
means to serve; then, at the prompt, move to this copy of Leaf the session's page
servers and adapter that another Leaf runs.

A resumed session holds the claims its earlier process made, which name an owner
that has ended, and the servers of those pages retired with it; a server can also die
under a session that lives on. Either way the user's tab has no server.

So the start hook of a resumed session (`serve_resumed`) takes up the generation the
session left and starts each page's server (`session-lifetime.md`, "Serving again").

The prompt hook does the whole of it where no start hook did, as on Codex, where a
start could not serve the page, or where the server died since. It takes back and
serves each such page for its session: it claims the page, renews its layer
(`vendoring.renew_layer`) and starts its server (`hosting.start_server`). It does this
before the prompt opens the turn and before it reads the session's pages, so the turn
joins the generation the claim starts (`sessions.ensure_session`) and the input waiting
on a page reaches that same turn. The agent hears only of a page whose start was
refused, and why, and each prompt tries again while the page's service stays enabled.

A session that carries on another's conversation under a new id, as one the user exits
to the background does, takes that one's pages at its start hook (`take_moved`) and
serves them the same way. Claude Code runs that hook before the session's first turn,
which waits for it.

A page qualifies, whatever its service's lifetime, while its last claim names this
session under this harness, or is a claim of another shape that the session's locator
says it holds (`claims.pages_at_another_shape`), it is initialized and carries no `preview.json`, its
service is enabled, and its ownership or its server is down. That leaves out a page
the agent closed, stopped or released, a preview, which its own command serves, a
page another session took, and a page never served.

Only a start that resumes a session, or carries one on, serves pages here. One after `/clear` has a new
session id, with no claims, and one after a compaction is in a session that never
ended. A resume's start claims nothing itself, since a claim in a session with no live
generation opens a turn (`sessions.ensure_session`). Between turns the watch revives a
dead server once for each page it watches (`session.Watch`), and the next prompt tries
again where that failed.

Telling the agent to run `leaf server start` instead leaves the user's tab without
a server until the agent acts, which an agent can put off or never do.

A page whose server still runs in the grace its earlier session left it keeps that
server, and the prompt then moves it as it moves any other (`to_move`).

After an update of Leaf, a page's server goes on running the Leaf that started it, whether
the update installed another copy beside that one or replaced it (`loaded_copy.py`).
The agent then checks a page with one Leaf while the user's tab draws it with another,
and under a lifecycle of a newer shape the old server can't read who holds the page, so
it shows the session as gone and wakes it no more.

So the session's hooks, which run the new copy, move its processes there. Once the pages
above are served, the prompt hook has this copy's `server _move` restart at its address
(`hosting.move_server`) each held page's server that another Leaf started
(`layer.other_serving_leaf`), unless a git checkout at another path started it or the
page is a preview. It replaces an adapter another Leaf runs too
(`codex_adapter.preparing_adapter`). The hook waits for neither, so both run beside the
turn. The first hook of any kind that runs a copy at another path for the session, such
as a compaction's straight after a reload, moves the servers too (`hooks.cmd_hook`),
since a prompt need not come first.

A page at another page protocol is left to the hook's renewal, which restarts its server
under this Leaf (`vendoring.renew_held`), or, at a newer one, is a page this Leaf can't
serve. A move that doesn't start is tried again at the next prompt, and meanwhile `page
check` names the Leaf serving the page. A page no session holds has no prompt to move
it: its persistent server goes on under its own Leaf until `leaf server start` or a
session that claims the page.
"""

import contextlib
import time
from dataclasses import replace
from pathlib import Path

from leaf.base import state
from leaf.base.claims import held_claims, pages_at_another_shape
from leaf.base.detached import StillStarting
from leaf.base.event_reader import read_events
from leaf.base.findings import Finding
from leaf.base.harness import owner_lives
from leaf.base.harnesses.base import Harness
from leaf.base.leases import ServerChanging, serving_locked
from leaf.base.refusals import PageUnreadable, Refused
from leaf.base.service import (
    claim_is_active,
    claim_records,
    claimant_matches,
    is_preview,
    page_claim,
    prepare_claim,
)
from leaf.base.sessions import (
    carry_on_session,
    end_session,
    record_hook_seen,
    session_live,
    session_record,
    take_up_session,
)
from leaf.log.event_log import initialized
from leaf.records.transaction import PageTransaction, reading_page


def serve_again(
    harness: Harness, started: float, directory: str | None
) -> list[Finding]:
    """Serve each page `harness`'s session still means to serve whose ownership or
    server is down, under a claim naming the session's `directory` as the prompt's
    payload does, and say what kept any of them from serving; then move to this copy
    the adapter and each server that another Leaf runs (`move_servers`).

    The starts share the hook's one deadline, `CONFIRM_WITHIN` after `started`, its
    `time.monotonic()` as it began, so the hook exits inside its timeout. A start takes
    about a second, or many on a loaded machine, and one not up by the deadline goes on
    without the hook (`hosting.start_server`), as does each after it; a start that
    took the time the hook had to hand over input inline leaves that input to a pointer
    instead (`hook_transport`). An address another listener holds refuses at once
    (`hosting.listening_socket`)."""
    found = []

    def refused(page_dir: Path, error: Refused) -> None:
        values = {"page": str(page_dir), "error": str(error)}
        found.append(Finding("revive-refused", values=values))

    # The claims come first, unlike a `leaf server start`'s, since the pages are
    # this session's already. Once they stand, its watcher brings a page back too,
    # and a start that outlives the hook still has a session to serve for.
    claimed = []
    for page_dir in to_serve(harness):
        try:
            _claim_from(harness, page_dir, harness, started, directory)
            claimed.append(page_dir)
        except ServerChanging as error:
            # The session's watch can be bringing up a page the session holds.
            if not claim_is_active(page_claim(page_dir)):
                refused(page_dir, error)
        except Refused as error:
            refused(page_dir, error)
    # Without what carries input between turns the pages are served all the same, and
    # Stop keeps the turn going for the input nothing would carry
    # (`session-lifetime.md`, "The hook").
    if harness.adapter and held_claims(harness.session):
        from leaf.pages.hosting import preparing_delivery

        with (
            contextlib.suppress(Refused, OSError),
            preparing_delivery(harness, _deadline(started)),
        ):
            pass
    if claimed:
        from leaf.pages.hosting import start_server
        from leaf.pages.vendoring import renew_layer

        deadline = _deadline(started)
        for page_dir in claimed:
            try:
                if unready := renew_layer(page_dir, harness, deadline=deadline):
                    found.append(unready)
                with reading_page(page_dir):
                    read_events(page_dir)
                start_server(page_dir, revive=True, harness=harness, deadline=deadline)
            except (StillStarting, ServerChanging):
                # It comes up by itself, or whatever holds the page's serving lock,
                # such as the session's watch, is bringing it up.
                pass
            except PageUnreadable:
                # The hook names each such page the session holds
                # (`hook_transport.read_plans`).
                pass
            except Refused as error:
                refused(page_dir, error)
    move_servers(harness, started)
    return found


def _claim_from(
    holder: Harness,
    page_dir: Path,
    harness: Harness,
    started: float,
    directory: str | None,
) -> None:
    """Claim for `harness` a page whose last claim is `holder`'s, unless that changed."""
    claim = prepare_claim(harness, page_dir, directory)
    with (
        reading_page(page_dir),
        serving_locked(page_dir, deadline=_deadline(started)),
        PageTransaction(page_dir) as page,
        page.publishing_claim(claim),
    ):
        if not _still_held(page_dir, holder):
            raise Refused("another session has taken the page, or it was released")


def take_moved(harness: Harness, started: float, directory: str | None) -> None:
    """As a session starts, take every page of the one whose conversation its harness
    moved into it (`Harness.moved_from`), opening no turn. The harness's word is that
    the earlier session has ended, so this ends it where its own end hasn't reached
    Leaf yet, and that end then finds nothing to do. Only a session with no record
    takes them, so none does twice, as where the user has since resumed the earlier
    one."""
    if (
        session_record(harness.session) is not None
        or (moved := harness.moved_from()) is None
        or (over := session_record(moved)) is None
    ):
        return
    holder = replace(harness, session=moved)
    pages = [
        Path(claim["page"])
        for claim in claim_records(moved)
        if claimant_matches(claim, holder)
    ]
    if not pages:
        return
    end_session(moved)
    carry_on_session(over, harness.session, harness.owner())
    # Hooks named the earlier session's turns, so this one's input reaches it.
    if over["provider"]:
        record_hook_seen(harness.session)
    for page_dir in pages:
        with contextlib.suppress(Refused):
            _claim_from(holder, page_dir, harness, started, directory)


def serve_resumed(harness: Harness, started: float) -> None:
    """As `harness`'s session is resumed, take up the generation it left, where its
    record or its owner has ended, and start each server `to_serve` names. It claims
    nothing and opens no turn. A page that doesn't start waits for the prompt, which
    tries again and tells the agent why."""
    record = session_record(harness.session)
    # A prompt that came first may have begun a generation nothing owns yet.
    if (
        record is not None
        and (record["owner"] or not session_live(record))
        and not owner_lives({"id": harness.session, **record["owner"]}, record)
    ):
        take_up_session(record, harness.owner())
        # Hooks named the session's turns, so its input reaches it, though the record
        # of that went with its end.
        if record["provider"]:
            record_hook_seen(harness.session)
    if pages := to_serve(harness):
        from leaf.pages.hosting import start_server

        for page_dir in pages:
            with contextlib.suppress(Refused):
                start_server(
                    page_dir, revive=True, harness=harness, deadline=_deadline(started)
                )


def _still_held(page_dir: Path, harness: Harness) -> bool:
    """Whether the page's last claim is still `harness`'s session's, at either shape,
    since another session may have taken the page after `to_serve` read it."""
    return claimant_matches(
        page_claim(page_dir), harness
    ) or page_dir in pages_at_another_shape(harness.session)


def move_servers(harness: Harness, started: float) -> None:
    """Have this copy's `server _move` restart each server `to_move` names, for the hook
    that began at `started`. It waits for no move, and only until its deadline for
    another change to the page's server. A move that fails is tried again at the next
    prompt."""
    if moves := to_move(harness):
        from leaf.base.detached import starting_detached

        for page_dir, server_id in moves:
            # The child's environment names no session, as a server a hook starts runs;
            # it reads the session from the page's claim.
            with (
                contextlib.suppress(Refused, OSError),
                serving_locked(page_dir, deadline=_deadline(started)) as lock,
                starting_detached(
                    ["server", "_move", str(page_dir), "--server-id", server_id],
                    harness=None,
                    what=f"the restart of the server for {page_dir}",
                    lock=lock,
                    deadline=time.monotonic(),
                ),
            ):
                pass


def _deadline(started: float) -> float:
    """When the hook's starts must be ready and confirmed, given its
    `time.monotonic()` as it began (`serve_again`)."""
    from leaf.commands.hook_transport import CONFIRM_WITHIN

    return started + CONFIRM_WITHIN


def to_serve(harness: Harness) -> list[Path]:
    """The pages `harness`'s session still means to serve whose ownership or server
    is down, by the rules the module header gives."""
    from leaf.base.server import read_service, running_server

    held = [
        (Path(claim["page"]), claim)
        for claim in claim_records(harness.session)
        if claimant_matches(claim, harness)
    ]
    held += [(page, None) for page in pages_at_another_shape(harness.session)]
    pages = []
    for page_dir, claim in held:
        if is_preview(page_dir) or not initialized(page_dir):
            continue
        service = read_service(page_dir)
        if (
            service is not None
            and service["enabled"]
            and not (claim_is_active(claim) and running_server(page_dir) is not None)
        ):
            pages.append(page_dir)
    return pages


def to_move(harness: Harness) -> list[tuple[Path, str]]:
    """Each page `harness`'s session holds whose running server another Leaf
    started (`layer.other_serving_leaf`), excluding a separate git checkout at
    another path, with that server's id, by the rules the module header gives."""
    from leaf.base.server import running_server

    moves = []
    for claim in claim_records(harness.session):
        page_dir = Path(claim["page"])
        if (
            not claimant_matches(claim, harness)
            or not claim_is_active(claim)
            or is_preview(page_dir)
            or (server := running_server(page_dir)) is None
        ):
            continue
        # Loaded only here, since the prompt hook of every session runs this.
        from leaf.records.event_contracts import write_refusal
        from leaf.source.layer import other_serving_leaf

        if (served := other_serving_leaf(page_dir)) is None:
            continue
        copy = Path(served.get("path") or state.PLUGIN_ROOT)
        if copy != state.PLUGIN_ROOT and (copy / ".git").exists():
            continue
        if write_refusal(page_dir) is None:
            moves.append((page_dir, server["server_id"]))
    return moves
