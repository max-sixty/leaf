"""At the session's next prompt, serve again the pages it still means to serve, and move
to this copy of Leaf the session's page servers and adapter that another Leaf runs.

A resumed session holds the claims its earlier process made, which name an owner
that has ended, and the servers of those pages retired with it; a server can also die
under a session that lives on. Either way the user's tab has no server. So the prompt
hook takes back and serves each such page for its session as `leaf server start`
would: it renews the page's layer (`vendoring.renew_for_serve`), prepares the harness's
delivery and starts the server under a new claim (`hosting.claim_and_start`). It does
this before the prompt opens the turn and before it reads the session's pages, so the
turn joins the generation the claim starts (`sessions.ensure_session`) and the input
waiting on a page reaches that same turn. The agent hears only of a page that did
not start, and why, and each prompt tries again while the page's service stays
enabled. A renewal for a session no longer live stops the service
(`hosting.restarting_server`), and only the start re-enables it, so a page whose
start then fails waits for the agent's own `leaf server start`.

A page qualifies, whatever its service's lifetime, while its last claim names this
session under this harness, or is a claim of another shape that the session's locator
says it holds (`claims.pages_at_another_shape`), it is initialized and carries no `preview.json`, its
service is enabled, and its ownership or its server is down. That leaves out a page
the agent closed, stopped or released, a preview, which its own command serves, a
page another session took, and a page never served.

Only the prompt hook serves pages here. A session's start opens no turn, and a claim
in a session with no live generation would open one; a resumed session's first
prompt follows. Between turns the watch revives a dead server once for each page it
watches (`session.Watch`), and the next prompt tries again where that failed.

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
(`vendoring.move_server`) each held page's server that another Leaf started
(`layer.other_serving_leaf`), unless a git checkout at another path started it or the
page is a preview. It returns once that command has taken the restart on, which runs
beside the turn. It then replaces an adapter another Leaf runs
(`codex_adapter.preparing_adapter`). The first hook of any kind that runs a copy at
another path for the session, such as a compaction's straight after a reload, moves the
servers too (`hooks.cmd_hook`), since a prompt need not come first. A page at another
page protocol is left to the hook's renewal, which restarts its server under this Leaf
(`vendoring.renew_held`), or, at a newer one, is a page this Leaf can't serve. A move
that doesn't start is tried again at the next prompt, and meanwhile `page check` names
the Leaf serving the page. A page no session holds has no prompt to move it: its
persistent server goes on under its own Leaf until `leaf server start` or a session that
claims the page.
"""

import contextlib
import time
from pathlib import Path

from leaf.base import state
from leaf.base.claims import held_claims, pages_at_another_shape
from leaf.base.findings import Finding
from leaf.base.harnesses.base import Harness
from leaf.base.refusals import Refused
from leaf.base.service import (
    claim_is_active,
    claim_records,
    claimant_matches,
    is_preview,
    page_claim,
    prepare_claim,
)
from leaf.log.event_log import initialized


def serve_again(
    harness: Harness, started: float, directory: str | None
) -> list[Finding]:
    """Serve each page `harness`'s session still means to serve whose ownership or
    server is down, under a claim naming the session's `directory` as the prompt's
    payload does, and say what kept any of them from serving; then move to this copy
    each server (`move_servers`) and the adapter another Leaf runs.

    The starts share the hook's one deadline, `CONFIRM_WITHIN` after `started`, its
    `time.monotonic()` as it began. A start takes about a second, or several on a
    loaded machine, and one not ready and confirmed by the deadline is refused, so
    the hook exits inside its timeout; a start that took the time the hook had to
    hand over input inline leaves that input to a pointer instead
    (`hook_transport`). An address another listener holds refuses at once
    (`hosting.listening_socket`)."""
    found = []
    if pages := to_serve(harness):
        from leaf.pages.hosting import claim_and_start, preparing_delivery
        from leaf.pages.vendoring import renew_for_serve

        deadline = _deadline(started)
        for page_dir in pages:
            try:
                if unready := renew_for_serve(page_dir, harness, deadline=deadline):
                    found.append(unready)
                if time.monotonic() >= deadline:
                    raise Refused("the prompt had no time left to start it")
                prepared = prepare_claim(harness, page_dir, directory)
                with (
                    preparing_delivery(harness, deadline),
                    claim_and_start(
                        page_dir, prepared_claim=prepared, deadline=deadline
                    ),
                ):
                    if not _still_held(page_dir, harness):
                        raise Refused(
                            "another session has taken the page, or it was released"
                        )
            except Refused as error:
                found.append(
                    Finding(
                        "revive-refused",
                        values={"page": str(page_dir), "error": str(error)},
                    )
                )
    move_servers(harness, started)
    if harness.adapter and held_claims(harness.session):
        from leaf.pages.hosting import preparing_delivery

        with (
            contextlib.suppress(Refused, OSError),
            preparing_delivery(harness, _deadline(started)),
        ):
            pass
    return found


def _still_held(page_dir: Path, harness: Harness) -> bool:
    """Whether the page's last claim is still `harness`'s session's, at either shape,
    since another session may have taken the page after `to_serve` read it."""
    return claimant_matches(
        page_claim(page_dir), harness
    ) or page_dir in pages_at_another_shape(harness.session)


def move_servers(harness: Harness, started: float) -> None:
    """Have this copy's `server _move` restart each server `to_move` names, within the
    deadline of the hook that began at `started`. One that doesn't start, or that the
    deadline leaves no time for, is tried again at the next prompt."""
    if moves := to_move(harness):
        from leaf.base.detached import starting_detached

        deadline = _deadline(started)
        for page_dir, server_id in moves:
            if time.monotonic() >= deadline:
                return
            # The child's environment names no session, as a server a hook starts runs;
            # it reads the session from the page's claim.
            with (
                contextlib.suppress(Refused, OSError),
                starting_detached(
                    ["server", "_move", str(page_dir), "--server-id", server_id],
                    harness=None,
                    what=f"the restart of the server for {page_dir}",
                    deadline=deadline,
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
