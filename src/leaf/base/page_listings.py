"""The listing a serving page publishes for its neighbours: its record, where it lives
in the state home, and the read that takes only the live server's own.

`page_listing_publisher` writes it; `presence` reads the machine's page listings for
a page's neighbours, `leaf page list`, and the `pages` events of a tab's news stream."""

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

# The record carries only the definitions its listing uses so a change elsewhere
# in the served state leaves its `since` alone.
_LISTING_DEFS = {
    name: schema
    for name, schema in read_json(
        Path(__file__).parents[1] / "serving" / "served_state" / "state.schema.json"
    )["$defs"].items()
    if name
    in {
        "PageListing",
        "CompactActivity",
        "WorkState",
        "StallReason",
        "Intervention",
        "WorkKind",
    }
}


def compact_activity(activity: dict) -> dict:
    """The bounded presentation contract; the answers owed and reply bodies stay local."""
    return {key: activity[key] for key in _LISTING_DEFS["CompactActivity"]["required"]}


def page_listing_path(page_dir: Path) -> Path:
    return state_home() / PAGE_LISTINGS_DIR / f"{page_key(page_dir)}.json"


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
                "listing": {"$ref": "#/$defs/PageListing"},
            }
        )
        | {"$defs": _LISTING_DEFS},
    ),
    since=7,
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
