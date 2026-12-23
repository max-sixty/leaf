"""Page and neighboring-leaf presence readings, and the page's work folded with its
presence (`read_work`)."""

import hashlib
import json
import threading
import time
from datetime import datetime
from pathlib import Path
from typing import TYPE_CHECKING, NamedTuple

from leaf.base.files import file_stamp, latest_revision
from leaf.base.harness import claim_harness
from leaf.base.leases import lock_is_held, wait_is_live, waiter_lease_path
from leaf.base.page_listings import (
    PAGE_LISTING,
    PAGE_LISTINGS_DIR,
    page_listing_path,
    read_page_listing,
)
from leaf.base.page_memory import memo
from leaf.base.refusals import PageUnreadable
from leaf.base.schema import SERVER_LOCK, SERVING_LOCK, UNNAMED_AGENT
from leaf.base.server import host_key, page_url, read_service, running_server
from leaf.base.service import claim_is_active, claim_records, page_claim
from leaf.base.sessions import unanswered_wake
from leaf.base.state import now_iso, page_key, state_home
from leaf.records.activity import (
    Turn,
    blocking_answers,
    claimant_turn,
    handover,
)
from leaf.records.transaction import (
    PageTransaction,
    acknowledged,
    held_pages,
    reading_page,
    unacknowledged,
)
from leaf.source.revision_artifact import latest_title, read_revision

if TYPE_CHECKING:
    from leaf.records.work_state import WorkState

# Presence is deliberately a short-lived reading: process and lock leases can change
# without touching a page file. Readers share one observation for two seconds, while
# a changed page file invalidates it immediately.
PRESENCE_CACHE_S = 2.0
# (page-listings directory stamp, producer publications): the machine's, so one slot.
_candidates = ((), ())
_candidates_lock = threading.Lock()
_listing_files = {}
_listing_home = None


class _Neighbors:
    """One page's neighbour-listing observation; its own publication never
    invalidates it."""

    def __init__(self):
        self.lock = threading.Lock()
        self.token = None


def neighbor_reading(page_dir: Path) -> list:
    """The page's reading of its neighbours (`other_pages`), which a `pages` event
    of the news stream sends beside its `pages_reading` (`serving/news.py`). Nothing the page's own state
    or reading holds takes it, so a neighbour's change moves only this list, and a
    tab reads this page's state again for its own changes alone.

    Local page writes do not invalidate it. Producer writes invalidate it
    immediately; kernel lease changes have the same bounded two-second observation
    interval as the page's other live facts.
    """
    candidates = neighbor_candidates()
    own = page_dir.resolve()
    stamp = tuple((path, record) for path, record in candidates if path != own)
    now = time.monotonic()
    kept = memo(page_dir, _Neighbors)
    with kept.lock:
        if kept.token is None or kept.token[0] != stamp or now >= kept.token[1]:
            kept.token = (stamp, now + PRESENCE_CACHE_S, other_pages(page_dir))
        return kept.token[2]


def pages_reading(pages: list) -> str:
    """The token naming a list of other pages (`neighbor_reading`), which a `pages`
    event of the news stream sends beside the list (`serving/news.py`)."""
    return hashlib.sha256(
        json.dumps(pages, sort_keys=True, default=str).encode()
    ).hexdigest()[:8]


class _Presence:
    """What a page keeps of its presence between readings.

    The lock is held through a whole observation, so concurrent freshness readers on the
    page share one reading rather than racing into one parse each."""

    def __init__(self) -> None:
        self.lock = threading.RLock()
        # (page reading and wait lease; expiry; the token given)
        self.token: tuple | None = None


def neighbor_candidates() -> tuple:
    """Serving publishers discover themselves through their disposable page listings.

    Claims and directories holding idle pages are not a directory of servers.
    Every server already publishes a page listing, including pages outside pages/, so
    its publication is the one discovery surface. Atomic replacements move
    page-listings/'s stamp; readers hold the parsed envelopes until a producer changes
    them. Server leases are still checked on every observation, independent of files.
    """
    global _candidates, _listing_home, _listing_files
    home = state_home()
    listings = home / PAGE_LISTINGS_DIR
    stamp = (home, file_stamp(listings))
    with _candidates_lock:
        if _listing_home != listings:
            _listing_files = {}
            _listing_home = listings
        if _candidates[0] == stamp:
            return _candidates[1]
        # Atomic producer publications move the directory stamp. Scan only when
        # it changes; the parsed listings retain their per-file stamps between scans.
        current = set(PAGE_LISTING.glob(listings)) if listings.is_dir() else set()
        for path in _listing_files.keys() - current:
            del _listing_files[path]
        for path in current:
            key = file_stamp(PAGE_LISTING.file(path))
            if key is None:
                _listing_files.pop(path, None)
            elif path not in _listing_files or _listing_files[path][0] != key:
                _listing_files[path] = (key, *_listing_reading(path, PAGE_LISTING))
        found = tuple(
            (page, record) for _key, page, record in _listing_files.values() if page
        )
        _candidates = (stamp, found)
        return _candidates[1]


def _listing_reading(path: Path, kind) -> tuple:
    """The page and current-format listing, or neither when no readable listing
    remains."""
    try:
        record = kind.read(path)
    except (OSError, ValueError):
        return None, None
    return (Path(record["page"]), record) if record else (None, None)


def other_pages(page_dir: Path) -> list:
    """Live neighboring pages, from their own compact canonical publications.

    A page stays listed while its server runs; a persistent server keeps a page
    listed after its session closes it, as it does a page no session ever held.

    Each candidate costs its server lease/service and one disposable listing read.
    Never open another page's log, document, or projection. A listing belongs to
    the server incarnation that computed it; absent or older listings stay absent.
    Nothing else removes a listing, so this scan deletes one whose server lease no
    process holds. A server that takes the lease again republishes its missing
    listing within one look (`PageListingPublisher.refresh`).

    Each entry names its page by `page_key`, the identity the page's own state-home
    records already use, and links it by `url`. The two are separate because a page
    outlives its server: a restart may serve the same page at a new port, which
    changes where the entry leads and not which page it is.
    """
    own = page_dir.resolve()
    return [entry for candidate, entry in live_pages() if candidate != own]


def _restarting_service(page_dir: Path):
    """The page's service record while a change to which server runs it, such as a
    restart, holds the page's serving lock (`leases.serving_locked`), or None. A stop
    holds it too, until the old server has exited."""
    service = read_service(page_dir)
    return service if service and lock_is_held(page_dir / SERVING_LOCK) else None


def unlisted_page_status(page_dir: Path) -> tuple[dict | None, bool, str | None]:
    """`(listing, restarting, url)` for a page that had no live listing when
    `live_pages` ran. Its server may have published its first listing since, as a
    restarted one does while `page_list` scans."""
    server = running_server(page_dir)
    if server is not None:
        listing = read_page_listing(page_dir, server)
        return listing, listing is None, server["url"]
    if service := _restarting_service(page_dir):
        url = page_url(page_dir, service["host"], service["port"], host_key())
        return None, True, url
    return None, False, None


def live_servers(among: set[Path] | None = None):
    """Each page a listing names whose server holds its lease, by its directory, with
    its listing record and running service (`server.running_server`); only those
    `among` resolved page directories, where given, whose leases alone it then
    checks. Every such server serves with this state home's key
    (`server.host_key`). The listing of a page whose lease no process holds is deleted
    here (`other_pages`), except while a change to its server holds the page's
    serving lock (`_restarting_service`)."""
    for candidate, record in neighbor_candidates():
        if among is not None and candidate not in among:
            continue
        # A neighbour's fault stays its own. This is the one read of state some
        # other page owns: a directory deleted mid-scan (stale pages are deleted
        # and made again) or a file a disk fault corrupted would otherwise 500
        # every open page's state read on the machine, blaming the page that asked.
        try:
            info = running_server(candidate)
            if (
                info is None
                and not lock_is_held(candidate / SERVER_LOCK)
                and _restarting_service(candidate) is None
            ):
                PAGE_LISTING.remove(page_listing_path(candidate))
        except Exception:
            continue
        if info is not None:
            yield candidate, record, info


def live_pages(among: set[Path] | None = None) -> list:
    """Each live page, by its directory, with its listing entry, in title order
    (`other_pages` says what each costs and holds); only those `among` resolved
    page directories, where given, whose leases alone it then checks."""
    leaves = []
    for candidate, record, info in live_servers(among):
        try:
            listing = read_page_listing(candidate, info, record=record)
            if listing is not None:
                leaves.append((candidate, listing))
        except Exception:
            continue
    return sorted(leaves, key=lambda leaf: leaf[1]["title"].lower())


def page_list() -> list[dict]:
    """The machine's pages and the sessions holding them, in title order, for `leaf
    page list`: each live page (`live_pages`), each page a claim names
    (`claim_records`), whether or not it is served, since which session holds a
    page matters most when its server is down, and any unclaimed page whose server
    is actively restarting. A page nothing claimed is otherwise found only while it
    serves.

    The counts a listing carries (`on_user`, `threads`) are a serving page's; a page
    with no live listing, stopped or restarting, has none here, and `page state`
    reads it whole. Its title is its latest revision's, or its directory's name where
    this Leaf can't read that revision."""
    listings = {page.resolve(): listing for page, listing in live_pages()}
    claims = {Path(claim["page"]).resolve(): claim for claim in claim_records()}
    unlisted: dict[Path, tuple[bool, str | None]] = {}
    for page in {c.resolve() for c, _ in neighbor_candidates()} | claims.keys():
        if page in listings:
            continue
        try:
            live_listing, restarting, url = unlisted_page_status(page)
        except Exception:
            if page in claims:
                raise
            continue
        if live_listing is not None:
            listings[page] = live_listing
        elif restarting or page in claims:
            unlisted[page] = (restarting, url)
    listed = []
    for page in listings.keys() | unlisted.keys():
        listing, claim = listings.get(page), claims.get(page)
        restarting, url = unlisted.get(page, (False, None))
        if listing is None:
            try:
                title = latest_title(page)[1] or page.name
            except PageUnreadable:
                title = page.name
            on_user = None
            threads = None
        else:
            title = listing["title"]
            url = listing["url"]
            on_user = len(listing["on_user_items"])
            threads = listing["threads"]
        listed.append(
            {
                "page": str(page),
                "page_key": page_key(page),
                "title": title,
                "url": url,
                "on_user": on_user,
                "threads": threads,
                "restarting": restarting,
                "harness": claim["harness"] if claim else None,
                "claim_session": claim["id"] if claim else None,
                "session_name": (
                    harness.session_name()
                    if (harness := claim_harness(claim))
                    else None
                ),
                "session_cwd": claim["cwd"] if claim else None,
                "session_alive": claim_is_active(claim) if claim else None,
            }
        )
    return sorted(listed, key=lambda entry: entry["title"].lower())


def live_facts(page_dir: Path, claim: dict | None, *, process: bool = True) -> dict:
    """The presence facts no page file records, read from processes and the harness
    at this moment: whether the claimant's wait lease is held, whether its
    owner stands, what its harness says of its turn (`Harness.live_turn`), and
    what the harness calls the session (`Harness.session_name`), which a harness
    may still know after the session ends. File stamps cannot say when these move,
    so every cache of a presence reading keys on them, and the freshness token
    carries them."""
    active = claim if claim_is_active(claim) else None
    harness = claim_harness(active)
    live = harness.live_turn() if harness else None
    return {
        "listening": process
        and wait_is_live(page_dir, active["id"] if active else None),
        "unanswered_wake": unanswered_wake(active, live) if active else None,
        # None when nothing claimed the page — leaf run outside an agent harness.
        "session_alive": active is not None if claim else None,
        "live_turn": live,
        "session_name": (
            named.session_name() if (named := claim_harness(claim)) else None
        ),
        # Whether a nudge would start the claimant's next turn (`Harness.input_wakes`).
        "input_wakes": bool(harness and harness.input_wakes()),
    }


# The keys `live_facts` returns.
LIVE_FACTS = (
    "listening",
    "unanswered_wake",
    "session_alive",
    "live_turn",
    "session_name",
    "input_wakes",
)


def page_agent(claim: dict | None, events: list) -> str:
    """The name the page calls its agent: the claimant's, who reads what the user
    writes; on a page no session holds now, the voice that last wrote on it, whose
    words the page shows; and `UNNAMED_AGENT` where neither names one. One name for
    the agent's side, so a page whose session ended still calls its agent what its
    messages do. A hosted copy's served state names its publication's agent instead
    (`served_state.page.read_served_page`)."""
    if claim:
        return claim["agent"]
    return next(
        (
            event["agent"]
            for event in reversed(events)
            if event["author"] == "agent" and event.get("agent")
        ),
        UNNAMED_AGENT,
    )


def presence(page_dir: Path, events: list, *, process: bool = True) -> dict:
    """Gather the page's public presence: what a seat showing this page may know of
    the agent's claim, everything the directory holds that can answer for it, and
    where that agent is working.

    `read_served_page` spreads it into the page's own state answer, and the activity
    fold reads these fields to say whether the claimant's turn is running
    (`activity.claimant_turn`). The server's page-listing
    publication carries only the compact presentation fields derived from these facts.
    A captured host publication without a process keeps durable acknowledgement and
    pending input, while omitting claimant, watcher and turn facts, and the
    handover its log holds: whoever answers a hosted copy is the host's agent,
    which has handed nothing over, and which its served state names
    (`served_state.page.read_served_page`)."""
    handed = handover(events) if process else {}
    claim = page_claim(page_dir) if process else None
    facts = live_facts(page_dir, claim, process=process)
    active = claim if facts["session_alive"] else None
    # What the wait owner has acknowledged after the complete batch reached its
    # next durable consumer. An action past this seq has not reached that point,
    # which lets the runtime carry it forward onto versions written without it.
    cursor = acknowledged(events)
    reading = {
        "handover": handed,
        **facts,
        "cursor": cursor,
        # The user's number, not the watcher's: their own messages the agent
        # hasn't taken in. Reports ride the same cursor but are the agent's debt,
        # so the panel never tells a user that a worker's news is waiting on them.
        "user_unacknowledged": sum(
            1 for e in unacknowledged(events, cursor) if e["author"] == "user"
        ),
        # The page's agent, by the name every label naming the agent's side reads
        # (`page_agent`). Harness-specific facts stay out of this reading: it is what
        # a browser seat may know, and the browser has never had a use for which
        # program is running the agent.
        "agent": page_agent(claim, events),
        # Which session the turn-closed evidence belongs to. Thread updates carry
        # their posting session too, so a claim another session wrote — the page
        # task's, while a Codex watcher task holds the page — is not declared
        # abandoned because the claimant's turn ended under it.
        "claim_session": claim["id"] if claim else None,
        # Opaque identity of the claiming session's current turn on this page.
        # An opened delivery names this value; equality, rather than timestamps,
        # is what says that exact update is in the turn running now. It and the
        # stamps below keep the session record's names, so `sessions.turn_open` and
        # `sessions.turn_closed` read this state as they read a claim.
        "turn": claim["turn"] if claim else None,
        # When the claiming session's current turn closed, or None while it is open.
        # A `working` claim older than this is one that no later turn renewed
        # across the boundary — the same judgment the runtime's grace
        # makes, available at the moment it becomes true instead of a quarter of
        # an hour after it.
        "turn_closed": claim["turn_closed"] if claim else None,
        # When that turn opened, and whether an open turn of this session's takes
        # new input before it ends (`Harness.turn_takes_input`).
        "turn_opened": claim["turn_opened"] if claim else None,
        # When that session's current generation began, from which on a start of
        # its holds (`activity.start_holds`).
        "session_began": claim["session_began"] if claim else None,
        # When that session took the page, which ended every start another session
        # had written on it by then (`activity._lapse`).
        "claimed_at": claim["ts"] if claim else None,
        "turn_takes_input": bool(
            (harness := claim_harness(active)) and harness.turn_takes_input()
        ),
        # Whether Leaf brings the claimant its input (`Harness.input_reaches`).
        "input_reaches": harness is None or harness.input_reaches(),
        # Where the claimant is working (`prepare_claim`), shown in About this page and in
        # each entry `readLivePages` returns, so a widget can tell apart pages that share
        # a title. It outlives the session that wrote it, as every other fact in this
        # record does. None for a page nothing ever claimed.
        "session_cwd": claim.get("cwd") if claim else None,
    }
    return reading


def claimant_reading(page_dir: Path, events: list) -> tuple[dict, Turn]:
    """The page's presence and its claimant's turn, read the way the activity fold
    reads them (`activity.claimant_turn`), for a writer that asks outside a state
    read."""
    present = presence(page_dir, events)
    turn = claimant_turn(present, events, datetime.fromisoformat(now_iso()))
    return present, turn


def read_work(page_dir: Path, events: list) -> "WorkState":
    """The page's work as the served state folds it (`work_state.work_state`,
    `served_state.context.PageRead.work`): the log over the live revision, with the
    claim's presence, for a transport or command that reads no
    other part of the served page. The fold loads here, so a reader of presence
    alone, such as `leaf page list`, loads none of it."""
    from leaf.records.work_state import work_state

    revision = latest_revision(page_dir)
    source = read_revision(page_dir, revision) if revision is not None else None
    return work_state(
        page_dir,
        events,
        source,
        revision,
        presence(page_dir, events),
        now_iso(),
    )


def session_turn_running(session_id: str) -> bool:
    """Whether a page `session_id` holds reads that session's turn as running
    (`claimant_reading`), each page read under its own transaction."""
    for page_dir in held_pages(session_id):
        try:
            with reading_page(page_dir), PageTransaction(page_dir) as page:
                present, turn = claimant_reading(page_dir, page.events)
                if present["claim_session"] == session_id and turn.running:
                    return True
        except (FileNotFoundError, PageUnreadable):
            continue
    return False


def presence_fingerprint(present: dict) -> str:
    """The half of a reading that file stamps cannot supply, from the facts a state
    already carries: its `live_facts`."""
    facts = [present[key] for key in LIVE_FACTS]
    return hashlib.sha256(
        json.dumps(facts, sort_keys=True, default=str).encode()
    ).hexdigest()[:8]


def presence_reading(page_dir: Path, files: str) -> str:
    """The presence token shared by readers for one bounded freshness interval.

    It keys on `files`, the page's own reading (`page_inputs.page_reading`), which
    names every page input, and on the claimant's wait lease, the one input of
    presence outside them. A move in either invalidates it immediately; process
    and lock leases are refreshed when the interval expires. The facts are read
    the way `presence` and `read_served_page` read them, so a freshness answer and the
    state it prompts name the same reading once the bounded cache interval has
    elapsed.
    """
    claim = page_claim(page_dir)
    # A harness wait lease lives outside the page, and its lock state has no file
    # stamp of its own: `live_facts` checks it on every refresh, while its stamp
    # here invalidates the token when the lease is first created or removed. An
    # unclaimed page's lease is in the page directory, so `files` covers it.
    lease_path = waiter_lease_path(None, claim["id"]) if claim else None
    lease = file_stamp(lease_path) if lease_path is not None else None
    stamp = (files, lease)
    now = time.monotonic()
    kept = memo(page_dir, _Presence)
    with kept.lock:
        held = kept.token
        if held and held[0] == stamp and now < held[1]:
            return held[2]

        # Keep the lock while observing. Concurrent freshness reads then share one
        # complete reading instead of racing into one each; the lock and pid checks
        # remain part of this fresh observation.
        reading = presence_fingerprint(live_facts(page_dir, claim))
        kept.token = (stamp, now + PRESENCE_CACHE_S, reading)
        return reading


class PageDebt(NamedTuple):
    """Unfinished work still on a page: events not yet acknowledged, answers owed,
    and open own tasks, read once so `leaf page close` and `leaf page release` share one
    definition of what a page still owes."""

    unacknowledged: int
    owed: list[dict]
    own_tasks: list[dict]
    state: dict


def page_debt(page_dir: Path, events: list) -> PageDebt:
    """Unacknowledged events, answers owed, and open own tasks standing on `page_dir`."""
    work = read_work(page_dir, events)
    state: dict = work.activity_state()
    return PageDebt(
        unacknowledged=len(unacknowledged(events, acknowledged(events))),
        owed=blocking_answers(state),
        own_tasks=work.durable.log.open_own_tasks,
        state=state,
    )


def turn_ending(claim: dict) -> str:
    """The ending of the claimant's turn a wake or watch answers: the turn's id
    and its close stamp, or for an open/interrupted turn its last opening.

    Keying on `turn_closed` once closed keeps a mid-turn watch wake (`turn_opened`)
    from suppressing a post-close nudge when input arrives after the turn ends."""
    return f"{claim['turn']}@{claim['turn_closed'] or claim['turn_opened']}"
