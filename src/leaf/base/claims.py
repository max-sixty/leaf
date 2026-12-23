"""Page claim record storage, per-session discovery locators, and retirement.

`CLAIM` is the persisted record for the session receiving a page's updates. Payloads
live flat under `<state-home>/claims/` by page key, and each session keeps a
directory of symlink locators (`session_claims`) so a session can discover its own
pages without scanning unrelated claims. Every Leaf reads a locator at every shape
(`pages_at_another_shape`), so its directory (`session_claims`), its name (`page_key`,
`Record.file`) and its target, the page directory, stay as they are through any change to
`CLAIM`. `claims_lock` serializes payload and locator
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
                "ts": described(
                    "When the session took the page, which publishing its claim "
                    "again keeps (`service.publish_claim`).",
                    TIME,
                ),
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


def held_claims(session_id: str | None = None) -> list[dict]:
    """The claims on pages still here, for one session or every session.

    A session scans only its locators. The name picks out the canonical
    payload, whose owner decides whether the claim stands. Leave a locator
    whose payload is missing or names another session alone. Publication
    prepares the locator before it commits the payload.
    """
    home = claims_home()
    directory = home if session_id is None else session_claims(session_id)
    held = []
    for path in CLAIM.glob(directory):
        payload = home / path.name
        stored = CLAIM.read(payload)
        if stored is None or (
            session_id is not None and stored.get("id") != session_id
        ):
            continue
        if pages_gone(named_pages(stored)):
            retire_claim(payload, stored)
        elif claim_path(Path(stored["page"])) == payload:
            held.append(stored)
    return held


def pages_at_another_shape(session_id: str) -> list[Path]:
    """The pages the session holds by a claim of another shape, told by its locators
    and by which payloads stand, with no payload of that shape read.

    A takeover or release removes the page's payload at every shape, so a locator it
    left behind names none. Where two sessions have a locator for the payload, or the
    page has a claim of a second shape, the session may not be the holder, so the page
    is left out."""
    home = claims_home()
    pages = []
    for locator in CLAIM.others(session_claims(session_id) / "*.json"):
        # An older Leaf may be removing the locator.
        with contextlib.suppress(FileNotFoundError):
            page = locator.readlink()
            payload = claim_path(page)
            if (
                CLAIM.read(payload) is None
                and CLAIM.others(payload) == [home / locator.name]
                and list(home.glob(f"*/{locator.name}")) == [locator]
            ):
                pages.append(page)
    return pages


def known_pages() -> list[Path]:
    """Existing page directories known to `state_home()`: subdirectories under
    `pages/` and existing directories named by claims under `claims/`.
    Read-only: retires nothing."""
    root = state_home().resolve()
    pages = root / "pages"
    found = (
        {p.resolve() for p in pages.iterdir() if p.is_dir()}
        if pages.is_dir()
        else set()
    )
    for path in CLAIM.glob(claims_home()):
        if (stored := CLAIM.read(path)) and (page := Path(stored["page"])).is_dir():
            found.add(page.resolve())
    return sorted(found)


def claims_lock() -> Path:
    """The lock under which a claim's payload and its locator change together:
    publication (`service.publish_claim`), removal and retirement. It is taken
    last, after any page or session lock, and nothing else is taken under it."""
    return state_home().resolve() / "claims.lock"


def remove_claim(payload: Path) -> None:
    """Remove a page's claim payload (across shapes) and the locator its claimant holds for it."""
    with flocked(claims_lock()):
        _drop_claim(payload, CLAIM.read(payload))
        CLAIM.remove_all(payload)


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
