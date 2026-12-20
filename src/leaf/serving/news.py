"""The news a tab follows: one held answer to `GET /api/news` per visible document,
which the page's server writes to only when what the tab follows moves.

The answer is a stream of Server-Sent Events. It opens with the page's news as it
stands, so a tab that connects again needs no event id to catch up, and sends it again
whenever it moves:

- `news`: the page's own reading (`PageSource.news`, the one an `/api/state` answer
  carries) and the store and version of the user's drafts (`drafts.py`), which a
  keystroke moves without moving the reading. The tab reads `/api/state` when the
  reading differs from the one it holds, and `/api/drafts` when the drafts do.
- `pages`, only for a request naming `pages`: the machine's other live pages
  (`presence.neighbor_reading`) and the token naming them (`presence.pages_reading`),
  which nothing in the page's own reading follows. A sample lists none, since it
  answers with wildcard CORS under a scoped capability URL and must not expose other
  live pages or their host-key URLs.

The server learns that news moved from the files that make it: the page's inputs
(`file_changes.page_changes`), its drafts file, which those leave out, and, for
`pages`, the folder every serving page writes its listing to. The presence half of the
reading moves with processes and leases that no file records (`presence.live_facts`),
and a page whose server ended may leave its listing behind, so the stream also looks
again every `PRESENCE_CACHE_S`, the interval presence already caches its facts for.
A look takes a worker thread for the moment it reads; between looks the stream waits on
the serving loop (`file_changes.changed`), so a held answer holds no thread.

A look that finds nothing new says a comment line, which keeps a proxy between the
server and the tab from closing the stream as idle and tells the tab its server still
answers (`SILENCE_MS` in `host/state-feed.ts`). The server sends the stream unbuffered
(`X-Accel-Buffering`, which nginx reads), since a proxy that held its lines back would
leave the tab hearing nothing. The stream ends when the tab leaves, and when the server
begins to stop (`ending`). A look that fails cuts it off, after the server records the
fault (`PageEndpoint.record_fault`): the tab counts that as a lost stream and asks for
state, which names the fault where the page can't be read. A capture's news never
moves, so its stream says it once and ends.

A held answer takes one of the six connections a browser opens to an origin over
HTTP/1.1, so the browser holds one per visible top-level document and none in a
sample (`host/state-feed.js`).
"""

import asyncio
import json
import math
from collections.abc import AsyncIterator, Iterable, Mapping
from functools import cache, partial
from pathlib import Path
from typing import Protocol

import anyio
from starlette.responses import StreamingResponse

from leaf.agents.presence import PRESENCE_CACHE_S, pages_reading
from leaf.base.page_listings import PAGE_LISTINGS_DIR
from leaf.base.schema import DRAFTS_FILE
from leaf.base.state import record_name, state_home
from leaf.log.file_changes import FileChanges, changed, page_changes
from leaf.serving.served_state.service import PageSource


class NewsServer(Protocol):
    """What a stream reads of the server holding it."""

    @property
    def ending(self) -> asyncio.Event: ...


class NewsEndpoint(Protocol):
    """What a stream reads of the request it answers."""

    page_dir: Path
    page_snapshot: object | None
    housekeeping: bool

    @property
    def query(self) -> Mapping[str, list[str]]: ...

    @property
    def server(self) -> NewsServer: ...

    @property
    def source(self) -> PageSource: ...

    @property
    def parent(self) -> object | None: ...

    def record_fault(self, error: Exception) -> None: ...


def news_route(endpoint: NewsEndpoint) -> StreamingResponse:
    """The tab's held answer. The first look runs here, inside the request's fault
    boundary, so a page that can't be read answers with its fault rather than a stream
    that ends at once."""
    endpoint.housekeeping = True
    pages = "pages" in endpoint.query
    return StreamingResponse(
        _held(endpoint, pages, _readings(endpoint, pages)),
        media_type="text/event-stream",
        headers={"X-Accel-Buffering": "no"},
    )


async def _held(
    endpoint: NewsEndpoint, pages: bool, first: dict[str, str]
) -> AsyncIterator[bytes]:
    told: dict[str, str] = {}
    for event in _moved(told, first):
        yield event
    if endpoint.page_snapshot is not None:
        return
    drafts: FileChanges | None = None
    try:
        # Made here rather than on a worker thread, so no cancellation can leave it
        # open; the page's directory is usually scheduled already.
        drafts = _drafts_changes(endpoint.page_dir)
        while True:
            marks, readings = await _thread(_observed, endpoint, pages, drafts)
            for event in list(_moved(told, readings)) or [b":\n\n"]:
                yield event
            ending = endpoint.server.ending
            with anyio.move_on_after(PRESENCE_CACHE_S):
                await _quiet(marks, ending)
            if ending.is_set():
                return
    except Exception as error:
        endpoint.record_fault(error)
        raise
    finally:
        if drafts is not None:
            drafts.close()


def _moved(told: dict[str, str], readings: dict[str, str]) -> Iterable[bytes]:
    """The events for the readings that moved since `told`, which they then update."""
    for name, data in readings.items():
        if told.get(name) != data:
            told[name] = data
            yield f"event: {name}\ndata: {data}\n\n".encode()


def _readings(endpoint: NewsEndpoint, pages: bool) -> dict[str, str]:
    """Each event's data as it stands, by event name."""
    drafts = endpoint.source.drafts()
    readings = {
        "news": _data(
            {
                "reading": endpoint.source.news(),
                "drafts": {"store": drafts["store"], "version": drafts["version"]},
            }
        )
    }
    if pages:
        listed = [] if endpoint.parent is not None else endpoint.source.other_pages()
        readings["pages"] = _data({"reading": pages_reading(listed), "pages": listed})
    return readings


def _observed(
    endpoint: NewsEndpoint, pages: bool, drafts: FileChanges
) -> tuple[list[tuple[FileChanges, int]], dict[str, str]]:
    """The readings, and the marks of each subscription that would move them, taken
    first so a write landing while they are read wakes the next wait."""
    changes, generation = page_changes(endpoint.page_dir)
    marks = [(changes, generation), (drafts, drafts.mark())]
    if pages:
        listings = _listing_changes(state_home() / PAGE_LISTINGS_DIR)
        marks.append((listings, listings.mark()))
    return marks, _readings(endpoint, pages)


async def _quiet(marks: list[tuple[FileChanges, int]], ending: asyncio.Event) -> None:
    """Return once a subscription in `marks` hears a change or the server begins to
    stop."""
    waits = (
        asyncio.ensure_future(changed(marks)),
        asyncio.ensure_future(ending.wait()),
    )
    try:
        await asyncio.wait(waits, return_when=asyncio.FIRST_COMPLETED)
    finally:
        for wait in waits:
            wait.cancel()
    heard = waits[0]
    if heard.done() and not heard.cancelled():
        heard.result()  # A subscription's error, as `file_changes.wait` raises it.


def _drafts_changes(page_dir: Path) -> FileChanges:
    """A subscription to the page's drafts file, which its page inputs leave out
    (`page_inputs.UNWATCHED`). The page's directory is one of those inputs' roots, so
    this schedules no directory of its own."""
    return FileChanges(
        {page_dir: False},
        lambda path: path.parent == page_dir and record_name(path.name) == DRAFTS_FILE,
    )


@cache
def _listing_changes(listings: Path) -> FileChanges:
    """This process's watch of the folder every serving page writes its listing to,
    made when a tab first follows the other pages. The folder is made too, as its
    first listing would make it, since a watch of a missing folder watches its parent
    and would go on missing the listings."""
    listings.mkdir(parents=True, exist_ok=True)
    return FileChanges({listings: False}, lambda _path: True)


def _data(value: dict) -> str:
    return json.dumps(value, ensure_ascii=False, separators=(",", ":"))


async def _thread(work, *args):
    # Without a shared limit, as every request's own work runs (`http.py`).
    return await anyio.to_thread.run_sync(
        partial(work, *args), limiter=anyio.CapacityLimiter(math.inf)
    )
