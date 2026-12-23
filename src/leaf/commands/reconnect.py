"""As a session is resumed, and at each prompt, serve again the pages the session still
means to serve; then, at the prompt and at the first hook to run a new copy for the
session, have this copy of Leaf restart each of the session's page servers that another
Leaf started.

A resumed session holds the claims its earlier process made, which name an owner
that has ended, and the servers of those pages retired with it; a server can also die
under a session that lives on. Either way the user's tab has no server.

So the start hook of a resumed session (`serve_resumed`) takes up the generation the
session left, starts each page's server and wakes the session for what they still wait on
(`session-lifetime.md`, "Serving again").

The prompt hook does the whole of it where no start hook did, as on Codex, where a
start could not serve the page, or where the server died since. It takes back and
serves each such page for its session as `leaf server start` would: it renews the
page's layer (`vendoring.renew_for_serve`), prepares the harness's delivery and starts
the server under a new claim (`hosting.claim_and_start`). It does this before the
prompt opens the turn and before it reads the session's pages, so the turn joins the
generation the claim starts (`sessions.ensure_session`) and the input waiting on a page
reaches that same turn. The agent hears only of a page that did not start, and why, and
each prompt tries again while the page's service stays enabled. A renewal for a session
no longer live stops the service (`hosting.restarting_server`), and only the start
re-enables it, so a page whose start then fails waits for the agent's own `leaf server
start`.

A page qualifies, whatever its service's lifetime, while its last claim names this
session under this harness, or is a claim of another shape that the session's locator
says it holds (`claims.pages_at_another_shape`), it is initialized and carries no `preview.json`, its
service is enabled, and its ownership or its server is down. That leaves out a page
the agent closed, stopped or released, a preview, which its own command serves, a
page another session took, and a page never served.

Only a start that resumes a session serves pages here. One after `/clear` has a new
session id, with no claims, and one after a compaction is in a session that never
ended. The start claims nothing itself, since a claim in a session with no live
generation opens a turn (`sessions.ensure_session`). Between turns the watch revives a
dead server once for each page it watches (`session.Watch`), and the next prompt tries
again where that failed.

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
the same (`hooks.cmd_hook`), since a prompt need not come first. A page at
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
from leaf.base.findings import Finding
from leaf.base.harness import owner_lives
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
from leaf.base.sessions import (
    record_hook_seen,
    session_live,
    session_record,
    take_up_session,
)
from leaf.log.event_log import initialized


def serve_again(
    harness: Harness, started: float, directory: str | None
) -> list[Finding]:
    """Serve each page `harness`'s session still means to serve whose ownership or
    server is down, under a claim naming the session's `directory` as the prompt's
    payload does, and say what kept any of them from serving; then have this copy
    restart each server another Leaf started (`follow_session_copy`).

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
    follow_session_copy(harness, started)
    return found


def serve_resumed(harness: Harness) -> None:
    """As `harness`'s session is resumed, take up the generation it left, where its
    record or its owner has ended, and start each server `to_serve` names. It claims
    nothing. A page that doesn't start waits for the prompt, which tries again and tells
    the agent why.

    Then wake the session for what its pages still wait on, since its watch starts only
    as a turn ends. A prompt that came first has opened the turn that takes it."""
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
                start_server(page_dir, revive=True, harness=harness)

    from leaf.agents.wake import wake_session

    wake_session(harness.session)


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
