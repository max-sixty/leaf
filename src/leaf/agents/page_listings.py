"""The listing a serving page publishes for its neighbours: where it lives in the state
home, and the read a neighbour takes of it.

`page_listing_publisher` writes it; `presence` reads the machine's page listings for
a page's neighbours, `leaf page list`, and the `pages` events of a tab's news stream.

A listing is one JSON object, in a file its page's key names: the directory of its
`page`, the `server_id` of the server that published it, and the page's `LivePage`
(`served_state/state.schema.json`), its address included, so a neighbour reads no other
record of the page. Any Leaf on the machine may have written it, so its file carries no
`since`, and any change may be made to it. A neighbour running another Leaf shows the
fields it can read and the schema's `default` for each other one, and leaves the page
out only where it can't read the page, the server or the address."""

from __future__ import annotations

import functools
from pathlib import Path
from typing import TYPE_CHECKING

from leaf.base.files import read_json
from leaf.base.state import page_key, state_home
from leaf.source.registry.schema import json_validator

if TYPE_CHECKING:
    from jsonschema.protocols import Validator

PAGE_LISTINGS_DIR = "page-listings"
_SERVED = read_json(
    Path(__file__).parents[1] / "serving" / "served_state" / "state.schema.json"
)["$defs"]
# What stands for each field a listing holds nothing readable for.
DEFAULTS = {
    name: field["default"]
    for name, field in _SERVED["PageListing"]["properties"].items()
}


def compact_activity(activity: dict) -> dict:
    """The bounded presentation contract; the answers owed and reply bodies stay local."""
    return {key: activity[key] for key in _SERVED["CompactActivity"]["required"]}


def page_listing_path(page_dir: Path) -> Path:
    return state_home() / PAGE_LISTINGS_DIR / f"{page_key(page_dir)}.json"


@functools.cache
def _live_page() -> Validator:
    return json_validator({"$ref": "#/$defs/LivePage", "$defs": _SERVED})


def read_page_listing(path: Path) -> tuple[Path, str, dict] | None:
    """The page the listing at `path` names, the server that published it, and the
    page's `LivePage`, or None where this Leaf can't read one of the three from it."""
    try:
        stored = read_json(path)
        page, server_id = Path(stored.pop("page")), stored.pop("server_id")
        listing = {**DEFAULTS, **stored, "page_key": path.stem}
        for error in list(_live_page().iter_errors(listing)):
            field = error.absolute_path[0]
            listing[field] = DEFAULTS[field]
    # Another Leaf wrote the file, so it may hold anything.
    except Exception:
        return None
    return page, server_id, listing
