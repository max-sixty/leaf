"""Page claim record storage, per-session discovery locators, and retirement.

`CLAIM` is the persisted record for the session receiving a page's updates. Payloads
live flat under `<state-home>/claims/` by page key, and each session keeps a
directory of symlink locators (`session_claims`) so a session can discover its own
pages without scanning unrelated claims. `claims_lock` serializes payload and locator
updates together. Higher-level claim reading, liveness, ownership arbitration and
publication live in `service.py`."""

from __future__ import annotations

import contextlib
from pathlib import Path

from leaf.base.state import (
    STRING,
    TIME,
    Record,
    described,
    flocked,
    named_pages,
    object_schema,
    page_key,
    pages_gone,
    session_file,
    state_home,
)

CLAIM = Record(
    "claim",
    described(
        "The session that receives a page's updates, in the state home's "
        "`claims/<page key>.json` (`claim_path`).",
        object_schema(
            {
                "page": described("The page directory.", STRING),
                "ts": described("When the claim was published.", TIME),
                "id": described("The claimant session (`sessions.SESSION`).", STRING),
                "generation": described(
                    "The generation of the session this claim names.", STRING
                ),
                "acquisition": described(
                    "This publication's own identity (`same_claim`).", STRING
                ),
                "harness": described("The claimant's `Harness.name`.", STRING),
                "agent": described("The name the claimant shows.", STRING),
                "cwd": described("The claimant's working directory.", STRING),
            },
            {
                "wake": described(
                    "Wake delivery state for the current turn ending "
                    "(`wake.wake_due`, `PageTransaction.update_wake`).",
                    object_schema(
                        {
                            "ending": described(
                                "The turn incarnation this wake state covers "
                                "(`presence.turn_ending`).",
                                STRING,
                            ),
                            "state": described(
                                "Whether the ending was nudged, awaits a backoff "
                                "retry, or exhausted retries.",
                                {
                                    "type": "string",
                                    "enum": ["nudged", "backoff", "failed"],
                                },
                            ),
                            "attempts": described(
                                "Failed wake attempts recorded for this turn ending.",
                                {"type": "integer", "minimum": 0},
                            ),
                            "retry_at": described(
                                "POSIX epoch seconds when the next retry is allowed, "
                                "or null.",
                                {"type": ["number", "null"]},
                            ),
                        }
                    ),
                )
            },
        ),
    ),
    since=68,
)


def claims_home() -> Path:
    """The state home's `claims/`, resolved, as notifications name it: each page's
    claim payload (`claim_path`), and each session's locators (`session_claims`)."""
    return state_home().resolve() / "claims"


def claim_path(page_dir: Path) -> Path:
    """The page's one canonical payload, also written by resident page servers."""
    return claims_home() / f"{page_key(page_dir)}.json"


def session_claims(session_id: str) -> Path:
    """This session's discovery locators; payloads remain canonical by page."""
    return claims_home() / session_file(session_id, "claims").stem


def held_claims(session_id: str) -> list[Path]:
    """The session's locators whose claim payloads name it on a page that still
    stands.

    A payload naming the session on a page that is gone is retired here with its
    locator (`retire_claim`). A locator whose payload is missing or names another
    session stays: it may be one `service.publish_claim` has prepared and not yet
    committed."""
    held = []
    for locator in CLAIM.glob(session_claims(session_id)):
        payload = locator.parent.parent / locator.name
        stored = CLAIM.read(payload)
        if stored is None or stored.get("id") != session_id:
            continue
        if pages_gone(named_pages(stored)):
            retire_claim(payload, stored)
        else:
            held.append(locator)
    return held


def standing_claims() -> list[Path]:
    """Every claim payload of this shape on this machine whose page still stands,
    retiring those whose page is gone (`retire_claim`)."""
    standing = []
    for payload in CLAIM.glob(claims_home()):
        stored = CLAIM.read(payload)
        if stored is not None and pages_gone(named_pages(stored)):
            retire_claim(payload, stored)
        else:
            standing.append(payload)
    return standing


def known_pages() -> tuple[list[Path], int]:
    """Existing page directories known to `state_home()`: every subdirectory
    under `pages/` and every existing directory named by a claim under `claims/`,
    deduplicated by resolved path, with the count of unreadable directory or
    claim reads. Read-only: retires nothing."""
    root = state_home().resolve()
    found: set[Path] = set()
    unreadable = 0
    pages_dir = root / "pages"
    if pages_dir.is_dir():
        try:
            for entry in pages_dir.iterdir():
                if entry.is_dir():
                    found.add(entry.resolve())
        except OSError:
            unreadable += 1
    claims_dir = root / "claims"
    for path in CLAIM.glob(claims_dir):
        try:
            stored = CLAIM.read(path)
        except (OSError, ValueError):
            unreadable += 1
            continue
        if stored is None:
            continue
        try:
            page = Path(stored["page"])
            if page.is_dir():
                found.add(page.resolve())
        except OSError:
            unreadable += 1
    return sorted(found), unreadable


def claims_lock() -> Path:
    """The lock under which a claim's payload and its locator change together:
    publication (`service.publish_claim`), removal and retirement. It is taken
    last, after any page or session lock, and nothing else is taken under it."""
    return state_home().resolve() / "claims.lock"


def remove_claim(payload: Path) -> None:
    """Remove a page's claim payload and the locator its claimant holds for it."""
    with flocked(claims_lock()):
        _drop_claim(payload, CLAIM.read(payload))


def retire_claim(payload: Path, stored: dict) -> None:
    """Remove the claim `stored`, read from `payload`, of a page that is gone.

    No page lock guards a page that is gone, and the path could be made a page
    again and claimed between the reading and the removal, so the claim goes only
    if it is still the one that was read under the lock every publication takes."""
    with flocked(claims_lock()):
        if CLAIM.read(payload) == stored:
            _drop_claim(payload, stored)


def _drop_claim(payload: Path, stored: dict | None) -> None:
    CLAIM.remove(payload)
    if stored is not None:
        drop_locator(stored["id"], CLAIM.file(payload).name)


def drop_locator(session_id: str, name: str) -> None:
    """Remove a session's locator, and its partition once that holds no other.
    The caller holds the claims lock."""
    partition = session_claims(session_id)
    (partition / name).unlink(missing_ok=True)
    with contextlib.suppress(OSError):
        partition.rmdir()
