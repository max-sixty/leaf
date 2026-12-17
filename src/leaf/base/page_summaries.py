"""The summary a serving page publishes for its neighbours: its record, where it lives
in the state home, and the read that takes only the live server's own.

`page_summary_publisher` writes it; `presence` reads the machine's page summaries for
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

PAGE_SUMMARIES_DIR = "page-summaries"

# The compact activity shape a page summary carries, as `/api/pages` serves it.
ACTIVITY_FIELDS = frozenset(
    read_json(
        Path(__file__).parents[1] / "serving" / "served_state" / "state.schema.json"
    )["$defs"]["LivePage"]["properties"]["activity"]["required"]
)
COUNT_FIELDS = frozenset({"running", "waiting", "stalled", "undelivered"})


def compact_activity(activity: dict) -> dict:
    """The bounded presentation contract; the answers owed and reply bodies stay local."""
    return {key: activity[key] for key in ACTIVITY_FIELDS}


def page_summary_path(page_dir: Path) -> Path:
    return state_home() / PAGE_SUMMARIES_DIR / f"{page_key(page_dir)}.json"


COUNT = {"type": "integer", "minimum": 0}

PAGE_SUMMARY = Record(
    "page-summary",
    described(
        "A serving page's summary, which other pages and `leaf page list` show it by, "
        "in the state home's `page-summaries/<page key>.json`.",
        object_schema(
            {
                "page": described("The page directory.", STRING),
                "page_key": described("The page's key (`state.page_key`).", STRING),
                "server_id": described(
                    "The server incarnation that published the summary; a reader "
                    "takes only the live service's own.",
                    STRING,
                ),
                "summary": described(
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
                                "summary shows (`compact_activity`).",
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
                                "named by its id and collapsed title when titled "
                                "(`service._unread_threads`).",
                                {
                                    "type": "array",
                                    "items": object_schema(
                                        {
                                            "id": STRING,
                                            "title": {"type": ["string", "null"]},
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
    since=1,
)


def read_page_summary(
    page_dir: Path, service: Mapping[str, object], *, record=None
) -> dict | None:
    """The summary this live service's own incarnation published for the page, from
    `record` where the caller has already read it."""
    if record is None:
        record = PAGE_SUMMARY.read(page_summary_path(page_dir))
    if record is None or record["server_id"] != service["server_id"]:
        return None
    return record["summary"]
