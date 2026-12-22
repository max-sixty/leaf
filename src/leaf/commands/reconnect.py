"""At the session's next prompt, serve again the pages it still means to serve; then,
and at the first hook to run a new copy for the session, have this copy of Leaf
restart each of the session's page servers that another Leaf started.

A resumed session holds the claims its earlier process made, which name an owner
that has ended, and the servers of those pages retired with it; a server can also die
under a session that lives on. Either way the user's tab has no server. So the prompt
hook takes back and serves each such page for its session: it claims the page, renews
its layer (`vendoring.renew_layer`) and starts its server (`hosting.start_server`). It
does this before the prompt opens the turn and before it reads the session's pages, so
the turn joins the generation the claim starts (`sessions.ensure_session`) and the input
waiting on a page reaches that same turn. The agent hears only of a page whose start was
refused, and why, and each prompt tries again while the page's service stays enabled.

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
server, and the prompt then moves it as it moves any other (`to_follow`).

Claude Code installs an update as a new copy at a new path, and Antigravity,
Codex and Pi replace their one copy in place (`session-lifetime.md`, "Which Leaf
runs a session"). Either way a page's server can go on running the Leaf that
started it after the session's hooks run another, and the agent then checks a page
with one Leaf while the user's tab draws it with another. Once the prompt takes
such a page under a lifecycle of a newer shape, the old server can't read who
holds it, so it shows the session as gone and wakes it no more.

Once the pages above are served, the prompt hook has this copy's `server _follow`
restart at its address (`vendoring.follow_copy`) each held page's server that
another Leaf started (`layer.other_serving_leaf`), whether at another path or at
this one under another commit or install, unless a git checkout at another path
started it or the page is a preview. It returns once the follow has taken the
restart on, which runs beside the turn. The first hook of any kind that runs a
new copy for the session, such as a compaction's straight after a reload, does
the same (`hooks._cmd_hook`), since a prompt need not come first. A page at
another page protocol is left to the hook's renewal, which restarts its server
under this Leaf (`vendoring.renew_held`), or, at a newer one, is a page this Leaf
can't serve. A follow that doesn't start is tried again at the next prompt, and
meanwhile `page check` names the Leaf serving the page
(`layer.other_serving_leaf`). The server can't follow the session instead: it
would learn which copy the session runs from a record that copy may keep at a
shape the server's Leaf doesn't read (`state.Record`).
"""

import contextlib
import time
from pathlib import Path

from leaf.base import state
from leaf.base.claims import pages_at_another_shape
from leaf.base.detached import StillStarting
from leaf.base.event_reader import read_events
from leaf.base.findings import Finding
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
from leaf.log.event_log import initialized
from leaf.records.transaction import PageTransaction, reading_page


def serve_again(
    harness: Harness, started: float, directory: str | None
) -> list[Finding]:
    """Serve each page `harness`'s session still means to serve whose ownership or
    server is down, under a claim naming the session's `directory` as the prompt's
    payload does, and say what kept any of them from serving; then have this copy
    restart each server another Leaf started (`follow_session_copy`).

    The starts share the hook's one deadline, `CONFIRM_WITHIN` after `started`, its
    `time.monotonic()` as it began, so the hook exits inside its timeout. A start takes
    about a second, or many on a loaded machine, and one not up by the deadline goes on
    without the hook (`hosting.start_server`), as does each after it; a start that
    took the time the hook had to hand over input inline leaves that input to a pointer
    instead (`hook_transport`). An address another listener holds refuses at once
    (`hosting.listening_socket`)."""
    found = []
    if pages := to_serve(harness):
        from leaf.pages.hosting import preparing_delivery, start_server
        from leaf.pages.vendoring import renew_layer

        deadline = _deadline(started)

        def refused(page_dir: Path, error: Refused) -> None:
            values = {"page": str(page_dir), "error": str(error)}
            found.append(Finding("revive-refused", values=values))

        # The claims come first, unlike a `leaf server start`'s, since the pages are
        # this session's already. Once they stand, its watcher brings a page back too,
        # and a start that outlives the hook still has a session to serve for.
        claimed = []
        for page_dir in pages:
            try:
                claim = prepare_claim(harness, page_dir, directory)
                with (
                    reading_page(page_dir),
                    serving_locked(page_dir, deadline=deadline),
                    PageTransaction(page_dir) as page,
                    page.publishing_claim(claim),
                ):
                    if not _still_held(page_dir, harness):
                        raise Refused(
                            "another session has taken the page, or it was released"
                        )
                claimed.append(page_dir)
            except ServerChanging as error:
                # The session's watch can be bringing up a page the session holds.
                if not claim_is_active(page_claim(page_dir)):
                    refused(page_dir, error)
            except Refused as error:
                refused(page_dir, error)
        # Without what carries input between turns the pages are served all the same,
        # and Stop keeps the turn going for the input nothing would carry
        # (`session-lifetime.md`, "The hook").
        if claimed:
            with (
                contextlib.suppress(Refused),
                preparing_delivery(harness, deadline),
            ):
                pass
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
    follow_session_copy(harness, started)
    return found


def _still_held(page_dir: Path, harness: Harness) -> bool:
    """Whether the page's last claim is still `harness`'s session's, at either shape,
    since another session may have taken the page after `to_serve` read it."""
    return claimant_matches(
        page_claim(page_dir), harness
    ) or page_dir in pages_at_another_shape(harness.session)


def follow_session_copy(harness: Harness, started: float) -> None:
    """Have this copy's `server _follow` restart each server `to_follow` names,
    within the deadline of the hook that began at `started`. One that doesn't start,
    or that the deadline leaves no time for, is tried again at the next prompt."""
    if follows := to_follow(harness):
        from leaf.serving.server_lifetime import start_follow

        deadline = _deadline(started)
        for page_dir, server_id in follows:
            if time.monotonic() >= deadline:
                return
            with contextlib.suppress(Refused, OSError):
                start_follow(page_dir, server_id, deadline=deadline)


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


def to_follow(harness: Harness) -> list[tuple[Path, str]]:
    """Each page `harness`'s session holds whose running server another Leaf
    started (`layer.other_serving_leaf`), excluding a separate git checkout at
    another path, with that server's id, by the rules the module header gives."""
    from leaf.base.server import running_server

    follows = []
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
            follows.append((page_dir, server["server_id"]))
    return follows
