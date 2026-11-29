"""leaf.page's page commit provider (`transaction.commit_provider`), which the container
names in `LEAF_PAGE_COMMIT` once it has restored its pages. Every page transaction a
Leaf process in the container finishes calls `publish`, and every write of a page's
drafts calls `publish_drafts`. `storage` does the publishing.

A transaction publishes only once the page's reading (`record_reading`) has moved since
the container last published the page (`PUBLISHED`). So a change to a file that no
reading stamps, such as the agent's notes, reaches the record with the next commit
whose reading moved. Codex's tool hook commits the page after every tool call, and
nearly always finds the reading where the last publication left it. So `publish`
compares the readings first, and only once they differ imports `storage`, which loads
the website's server to render the page's saved responses.

The comparison comes before the page's source is activated. The last publication
activated the source at the reading it recorded, so while that reading stands,
activating again would change nothing. That holds only if no write landed while the
publication checked the source, so `publish` records a publication's reading only
while the source reading (`source_readings`) it took before the check still holds.
Otherwise the next commit activates the source again, since the record of the
publication before is gone by then: the store may already hold this one.
"""

from __future__ import annotations

import json
import os
from pathlib import Path
from typing import TYPE_CHECKING

from leaf.base.state import (
    STRING,
    Record,
    described,
    object_schema,
    page_key,
    state_home,
)
from leaf.source.page_inputs import record_reading, source_readings
from leaf_website import SITE_MANIFEST

if TYPE_CHECKING:
    from leaf.records.transaction import PageTransaction

# What the container sets `LEAF_PAGE_COMMIT` to.
PUBLISHER = __name__

PUBLISHED = Record(
    "website-publication",
    described(
        "What leaf.page's container last published of a page, in its state home's "
        "`website-publications/<page key>.json`, so an unchanged page is not "
        "published again.",
        object_schema(
            {
                "fingerprint": described(
                    "The page reading the publication was made from "
                    "(`record_reading`).",
                    STRING,
                ),
            }
        ),
    ),
    since=51,
)


def publish(page: PageTransaction) -> None:
    """Publish a page whose reading moved since this container last published it,
    under the caller's append lease; failure remains a failed commit."""
    if not os.environ.get("LEAF_PAGE_STORE_URL"):
        return
    if (site := _page_root(page.page_dir)) is None:
        return
    token = _published(page.page_dir)
    published = PUBLISHED.read(token)
    if published is not None and published["fingerprint"] == record_reading(
        page.page_dir
    ):
        return
    from leaf_website.storage import publish_record

    source, _history = source_readings(page.page_dir)
    PUBLISHED.remove(token)
    fingerprint = publish_record(page, *site)
    if source_readings(page.page_dir)[0] != source:
        return
    token.parent.mkdir(parents=True, exist_ok=True)
    PUBLISHED.write(token, {"fingerprint": fingerprint})


def publish_drafts(page_dir: Path, drafts: dict, replaces: dict | None) -> dict | None:
    """Replace the Durable Object's copy of a page's drafts store where it still holds
    `replaces`, the store and version the container's file held (None for none), and
    return the store the object holds once it answers, None for none. `drafts.py`
    calls this under the store's lock before it replaces the file; failure fails the
    write."""
    if (site := _page_root(page_dir)) is None:
        return drafts
    from leaf_website.storage import save_drafts

    _site_root, manifest, root = site
    return save_drafts(manifest["release"], root, drafts, replaces)


def _published(page_dir: Path) -> Path:
    return state_home() / "website-publications" / f"{page_key(page_dir)}.json"


def _page_root(page_dir: Path) -> tuple[Path, dict, str] | None:
    """The site, its manifest and the root the site serves `page_dir` at, or None
    where it serves the directory at none."""
    site_root = Path(os.environ["LEAF_SITE_ROOT"]).resolve()
    manifest = json.loads((site_root / SITE_MANIFEST).read_text())
    for root, value in manifest["pages"].items():
        if (site_root / value["directory"]).resolve() == page_dir.resolve():
            return site_root, manifest, root
    return None
