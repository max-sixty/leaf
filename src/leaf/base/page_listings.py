"""The listing a serving page publishes for its neighbours: its record, where it lives
in the state home, and the read that takes only the live server's own.

`page_listing_publisher` writes it; `presence` reads the machine's page listings for
a page's neighbours, `leaf page list`, and `/api/pages`."""

from collections.abc import Mapping
from pathlib import Path

from leaf.base.files import read_json
from leaf.base.state import (
    STRING,
    Record,
    described,
    object_schema,
    page_key,
    state_home,
)

PAGE_LISTINGS_DIR = "page-listings"

# The compact activity shape a page listing carries, as `/api/pages` serves it.
ACTIVITY_FIELDS = frozenset(
    read_json(
        Path(__file__).parents[1] / "serving" / "served_state" / "state.schema.json"
    )["$defs"]["CompactActivity"]["required"]
)
COUNT_FIELDS = frozenset({"running", "waiting", "stalled", "undelivered"})


def compact_activity(activity: dict) -> dict:
    """The bounded presentation contract; the answers owed and reply bodies stay local."""
    return {key: activity[key] for key in ACTIVITY_FIELDS}


def page_listing_path(page_dir: Path) -> Path:
    return state_home() / PAGE_LISTINGS_DIR / f"{page_key(page_dir)}.json"


COUNT = {"type": "integer", "minimum": 0}

PAGE_LISTING = Record(
    "page-listing",
    described(
        "A serving page's listing, which other pages and `leaf page list` show it by, "
        "in the state home's `page-listings/<page key>.json`.",
        object_schema(
            {
                "page": described("The page directory.", STRING),
                "page_key": described("The page's key (`state.page_key`).", STRING),
                "server_id": described(
                    "The server incarnation that published the listing; a reader "
                    "takes only the live service's own.",
                    STRING,
                ),
                "listing": described(
                    "What other pages show of it.",
                    object_schema(
                        {
                            "title": described("The page's title.", STRING),
                            "session_cwd": described(
                                "The claimant session's working directory, or null.",
                                {"type": ["string", "null"]},
                            ),
                            "agent": described(
                                "The name the page calls its agent (`presence.page_agent`).",
                                STRING,
                            ),
                            "activity": described(
                                "The page's activity, bounded to the fields a page "
                                "listing shows (`compact_activity`).",
                                {
                                    "type": "object",
                                    "properties": {
                                        "counts": {
                                            "type": "object",
                                            "required": sorted(COUNT_FIELDS),
                                        }
                                    },
                                    "required": sorted(ACTIVITY_FIELDS),
                                },
                            ),
                            "on_user_items": described(
                                "On Me's rows in On Me's order (`service._on_user_items`), "
                                "empty on a developer preview: each row's question or task id, "
                                "source kind, collapsed title when named, scroll target id "
                                "when on the page, and thread id when in a thread.",
                                {
                                    "type": "array",
                                    "items": object_schema(
                                        {
                                            "id": STRING,
                                            "kind": {
                                                "enum": ["widget", "message", "update"]
                                            },
                                            "title": {"type": ["string", "null"]},
                                            "target": {"type": ["string", "null"]},
                                            "thread": {"type": ["string", "null"]},
                                        }
                                    ),
                                },
                            ),
                            "threads": described(
                                "What the floating panel counts of the threads (`thread_counts`): "
                                "the open threads, and of those the ones the user hasn't read.",
                                object_schema({"open": COUNT, "unread": COUNT}),
                            ),
                            "unread_threads": described(
                                "Open threads holding words the user hasn't read, each "
                                "named by its id and collapsed title when titled, with "
                                "the id of its newest message the user hasn't read "
                                "(`service._unread_threads`).",
                                {
                                    "type": "array",
                                    "items": object_schema(
                                        {
                                            "id": STRING,
                                            "title": {"type": ["string", "null"]},
                                            "last_unread": STRING,
                                        }
                                    ),
                                },
                            ),
                        }
                    ),
                ),
            }
        ),
    ),
    since=3,
)


def read_page_listing(
    page_dir: Path, service: Mapping[str, object], *, record=None
) -> dict | None:
    """The live page as its neighbours see it, with the key its server published
    and the URL at which that same server is running."""
    if record is None:
        record = PAGE_LISTING.read(page_listing_path(page_dir))
    if record is None or record["server_id"] != service["server_id"]:
        return None
    return {**record["listing"], "page_key": record["page_key"], "url": service["url"]}
