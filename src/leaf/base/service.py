"""Page claims, and the page-directory records the claimant's watch reads.

A page's claim names the session that receives its updates (`page_claim`). Whether
that session still lives (`claim_is_active`), and who holds the page for a reader
deciding whether it may act on it (`page_holder`), are read here. The page's
transaction (`transaction.PageTransaction`) takes, restores and marks claims, and
`retire_dead_sessions` sweeps unclaimed sessions whose lifetime or owner ended. Cold
harness hooks read claims, so this module stands below the event log and the page
model.

A developer preview's identity, `preview.json` (`PREVIEW`), stands here too, since a
page that carries one owes no watcher, which the hooks ask beside the claim."""

from __future__ import annotations

import os
import secrets
import shlex
from pathlib import Path

from leaf.base.claims import (
    CLAIM,
    claim_path,
    claims_lock,
    drop_locator,
    held_claims,
    session_claims,
)
from leaf.base.files import read_json
from leaf.base.harness import owner_lives
from leaf.base.harnesses.base import Harness
from leaf.base.machine import pid_alive, sandbox_remedy
from leaf.base.refusals import Refused
from leaf.base.schema import PREVIEW_FILE
from leaf.base.sessions import (
    SESSION,
    SESSION_SUFFIX,
    ensure_session,
    hooks_behind,
    retire_if_unchanged,
    session_live,
    session_record,
)
from leaf.base.state import (
    Record,
    described,
    flocked,
    fsync_parents,
    launcher,
    now_iso,
    session_file,
    sessions_home,
)


def publish_claim(page_dir: Path, claim: dict) -> dict[Path, bytes]:
    """Prepare discovery, then commit ownership in the canonical payload: the one
    writer of a claim.

    Discovery validates the payload's owner against the partition. A transfer's
    old locator therefore stops being current at the canonical commit, which also
    admits the prepared new locator. Failed preparation leaves ownership intact.
    Resident writers retain the same flat payload path, so their atomic updates
    cannot destroy discovery. The claims lock keeps a retirement from removing
    what this publishes (`claims.retire_claim`). A claim of another shape goes with
    the claim this replaces, since it would otherwise hold the page beside it
    (`page_holder`); its bytes, unread, are returned for a rollback to write back
    (`transaction.PageTransaction.restore_claim`).
    """
    path = claim_path(page_dir)
    name = CLAIM.file(path).name
    locator = session_claims(claim["id"]) / name
    with flocked(claims_lock()):
        locator.parent.mkdir(parents=True, exist_ok=True)
        previous = CLAIM.read(path)
        if previous is not None and previous["id"] == claim["id"]:
            claim = {**claim, "ts": previous["ts"]}
        # The locator names the same payload across every acquisition and wake.
        # A symlink appears whole, even before its target exists.
        if not locator.is_symlink():
            locator.symlink_to(Path("..") / name)
        fsync_parents([locator])
        CLAIM.write(path, claim)
        displaced = {other: other.read_bytes() for other in CLAIM.others(path)}
        for other in displaced:
            other.unlink(missing_ok=True)
        if previous is not None and previous["id"] != claim["id"]:
            drop_locator(previous["id"], name)
    return displaced


def claim_reading(claim: dict | None) -> dict | None:
    """A claim as its readers take it: the record, with its session's lifetime and
    turn while the session is still in the generation the claim names.

    It reads a claim whatever harness it names, a later Leaf's included; only code
    that acts through the claimant's harness asks for one this Leaf knows
    (`harness.claim_harness`). Every reader goes through `page_claim` or
    `claim_records`."""
    if claim is None:
        return None
    record = session_record(claim["id"])
    if record is None or claim["generation"] != record["generation"]:
        return {
            **claim,
            "turn": None,
            "turn_opened": None,
            "turn_closed": None,
            "session_began": None,
        }
    return {
        **claim,
        **record["owner"],
        "turn": record["turn"],
        "turn_opened": record["turn_opened"],
        "turn_closed": record["turn_closed"],
        "session_began": record["began"],
    }


def page_claim(page_dir: Path) -> dict | None:
    """The page's last claim, including one whose session or lifetime ended."""
    return claim_reading(CLAIM.read(claim_path(page_dir)))


def claim_is_active(claim: dict | None) -> bool:
    """Whether a claim still names a live owner: its session's generation, not
    ended, with a lifetime that still lives (`harness.owner_lives`). Cold hooks
    and the CLI both call it."""
    if not claim:
        return False
    record = session_record(claim["id"])
    if record is None or record["generation"] != claim["generation"]:
        return False
    return owner_lives({"id": claim["id"], **record["owner"]}, record)


def dead_session(claim: dict) -> str:
    """Why a claim just prepared has no live session. Its session can end between
    preparing and publishing, but where a sandbox runs the command in a process
    namespace of its own, as Claude Code's does on Linux, the session's process
    was never visible to it, and only a command run outside the sandbox can claim."""
    if "pid" in claim and not pid_alive(claim["pid"]) and (remedy := sandbox_remedy()):
        return f"the session's process ({claim['pid']}) is not visible here: {remedy}"
    return "the prepared acquisition no longer has a live session"


def claim_names_session(claim: dict | None, session_id: str) -> bool:
    """Whether the page is still `session_id`'s to record what its task took from
    the page and answered there: the claim names that session, and the session
    has not ended.

    Unlike `claim_is_active`, this survives the session's own restart. A new
    lifetime begins its generation before it publishes that generation's claim,
    and a task that holds several pages claims them back one at a time, so the
    claim may name an older generation, or a lifetime that has gone, of a session
    still running. What that session's task received and answered stays its own
    to record; only another session's claim takes the page from it."""
    if not claim or claim["id"] != session_id:
        return False
    return session_live(session_record(session_id))


def may_receive(page_dir: Path, claim: dict | None, session_id: str | None) -> bool:
    """Whether `session_id` may ack `page_dir`'s input under `claim`
    (`delivery.receive_batch`): the claim names it, or, for a reader with no
    session, no one holds the page (`page_holder`)."""
    if session_id is None:
        return page_holder(page_dir, claim, None) is None
    return claim_names_session(claim, session_id)


def page_holder(
    page_dir: Path, claim: dict | None, session_id: str | None
) -> dict | str | None:
    """Who holds `page_dir`, as this Leaf sees it for a reader acting for the session
    `session_id`, or for no session: `claim`, the page's claim at this shape, while
    its session lives (`claim_is_active`); a holder this Leaf reads as holding the
    page without reading it (`state.Record`), as words naming it: `claim`'s session
    where a lifecycle of another shape of it stands that this Leaf's record doesn't
    match and hasn't seen end, unless that session is the reader's, which takes its
    page again (`reconnect`), or else a claim of another shape; or None where no one
    holds the page. Every reader that decides whether it may act on a page someone
    else holds asks this: `held_elsewhere`, `may_receive`,
    `transaction.PageTransaction.owned_by` and a server's retirement
    (`server_lifetime.stop_when_service_ends`)."""
    if claim is not None and claim_is_active(claim):
        return claim
    if claim is not None and claim["id"] != session_id:
        record = session_record(claim["id"])
        if (
            record is None
            or (record["generation"] != claim["generation"] and record["ended"] is None)
        ) and SESSION.others(session_file(claim["id"], SESSION_SUFFIX)):
            return f"session {claim['id']}, whose lifecycle another Leaf version keeps"
    if others := CLAIM.others(claim_path(page_dir)):
        return f"a session of another Leaf version, by the claim {others[0]}"
    return None


def claimant_matches(claim: dict | None, harness: Harness | None) -> bool:
    """Whether the record names this harness, or neither names a claimant.

    Harness identity is independent of liveness: readers pass the active claim
    when asking which harness owns the page now. Resource retirement instead uses
    the exact acquisition reading (`same_claim`).
    """
    if harness is None:
        return claim is None
    return bool(
        claim and (claim["harness"], claim["id"]) == (harness.name, harness.session)
    )


def held_elsewhere(page_dir: Path, harness: Harness | None) -> str | None:
    """Who holds `page_dir`, where a session other than `harness`'s does, or None
    (`page_holder`), whatever harness the holder names."""
    holder = page_holder(
        page_dir, CLAIM.read(claim_path(page_dir)), harness.session if harness else None
    )
    if isinstance(holder, dict):
        return None if claimant_matches(holder, harness) else f"session {holder['id']}"
    return holder


def refuse_held(page_dir: Path, harness: Harness | None) -> None:
    """Refuse to serve `page_dir` or change its layer record for anyone but the
    session holding it (`held_elsewhere`). Another session takes the page over first
    by claiming it (`leaf page claim`)."""
    if (holder := held_elsewhere(page_dir, harness)) is None:
        return
    raise Refused(
        f"{page_dir} is held by {holder}, and only that session serves it or changes "
        "its layer. Work on the page through that session, or take it over first by "
        f"running `leaf page claim {page_dir}` in an agent session"
    )


def refuse_past_hooks(page_dir: Path, harness: Harness) -> None:
    """Refuse to leave `harness`'s session holding `page_dir` at this Leaf's page
    protocol while its hooks run an older Leaf (`sessions.hooks_behind`), as when an
    agent runs a checkout's `bin/leaf`, or a newer installed copy's by its path. Those
    hooks can't read the page, so they would hand over nothing the user writes on it,
    and only the user can load a newer copy into the session. A developer preview
    (`is_preview`) runs its checkout's Leaf whatever the hooks run."""
    if is_preview(page_dir) or (root := hooks_behind(harness.session)) is None:
        return
    own = shlex.quote(str(root / "bin" / "leaf"))
    this = shlex.quote(str(launcher()))
    raise Refused(
        f"this session's hooks run an older Leaf, which can't read pages at this "
        f"Leaf's page protocol, so what the user writes on {page_dir} would never "
        f"reach you. Run `{own}`, the Leaf your hooks run, on every page this session "
        "holds or takes. It can't open a page this newer Leaf made; recreate such a "
        f"page with `{own} page init <new directory>`. To try this newer Leaf, run "
        f"`{this} server start <page> --lifetime persistent` on a page this session "
        "doesn't hold, which serves the page without taking it"
    )


def same_claim(left: dict | None, right: dict | None) -> bool:
    """Whether two readings name the same acquisition, including no claimant.

    Lifecycle projection may change between readings; acquisition is the exact
    publication a resource owner may retire or a failed start may restore.
    """
    if left is None or right is None:
        return left is right
    return left["acquisition"] == right["acquisition"]


def claim_records(session_id: str | None = None) -> list:
    """Claims on this machine with each claimant's current lifetime and turn."""
    return [claim_reading(claim) for claim in held_claims(session_id)]


def prepare_claim(
    harness: Harness, page_dir: Path, directory: str | None = None
) -> dict:
    """Capture an unpublished acquisition in the claimant's process, for a page the
    session's hooks can read (`refuse_past_hooks`). Every claim is prepared here, and a
    command that takes a page prepares it before changing the page.

    Lifetime and cwd come from the launching harness, not a detached child: the
    session's `directory` as a hook's payload names it, or else the directory the
    claiming command runs in. Preparing the canonical session is independent of any
    page ownership publication.
    """
    refuse_past_hooks(page_dir, harness)
    session = ensure_session(harness.session, harness.owner())
    return {
        "page": str(page_dir),
        "ts": now_iso(),
        "id": harness.session,
        "generation": session["generation"],
        "acquisition": secrets.token_hex(16),
        "harness": harness.name,
        "agent": harness.agent,
        "cwd": directory or os.getcwd(),
    }


# The page receives it whole, so its shape is the served state's `preview`.
PREVIEW = Record(
    "preview",
    described(
        "What a developer preview shows in browser chrome, as `leaf-dev preview` "
        "writes it to the page directory's `preview.json`.",
        read_json(
            Path(__file__).parents[1] / "serving" / "served_state" / "state.schema.json"
        )["$defs"]["Reading"]["properties"]["preview"],
    ),
    since=13,
)


def is_preview(page_dir: Path) -> bool:
    """Whether `page_dir` is a developer preview (`PREVIEW`), which exempts it from
    the Stop hook's watcher guard, prompt reconnect, hook-driven protocol renewal and
    `refuse_past_hooks`."""
    return PREVIEW.file(page_dir / PREVIEW_FILE).exists()


def retire_dead_sessions() -> None:
    """Remove unlocked files of sessions of this `SESSION` shape that no claim
    names and that ended, or whose declared owner ended without a SessionEnd.

    Each page server runs this once as it starts (`hosting.cmd_serve`), matching
    `delivery.retire_gone_deliveries`. Checks claims before `owner_lives` to skip
    claimed sessions without external RPCs, and skips live sessions with no owner
    yet, which `owner_lives` cannot tell from dead ones."""
    for path in SESSION.glob(sessions_home(), f"*.{SESSION_SUFFIX}"):
        record = SESSION.read(path)
        if record is None:
            continue
        session_id = record["id"]
        live = session_live(record)
        if (live and not record["owner"]) or held_claims(session_id):
            continue
        if live and owner_lives({"id": session_id, **record["owner"]}, record):
            continue
        retire_if_unchanged(session_id, record)
