"""The news a tab follows: `GET /api/news`, a stream of Server-Sent Events that the page's
server holds open and sends events on only when what the tab follows moves. The maintainer
chose this over tabs that poll. The events are:

- `news`: the page's own reading (`PageSource.news`), which an `/api/state` answer also
  carries, and the store and version of the user's drafts (`drafts.py`). A keystroke
  moves the drafts without moving the reading.
- `pages`, only for a request naming `pages`: the machine's other live pages and the
  token naming that list. A sample gets an empty list, since any origin can read its
  answers (`http_security.sample_cors_headers`) and the real list holds each page's URL
  with the host's key.

The stream opens with each event as it stands, so a tab that connects again needs no
event id to catch up. Between changes it waits on the serving loop, so a held answer
takes no thread.

No file records the processes and leases that presence rests on, so the stream also
looks again every `PRESENCE_CACHE_S`. A look that finds nothing new sends a comment
line, which keeps a proxy from closing the stream as idle and the tab from counting it
lost (`SILENCE_MS`, `host/state-feed.ts`).

A look that fails breaks the stream off rather than ending it. The tab reopens the
stream either way. After a break it also gives up on the requests it still waits for and
asks for state at once, whose answer names the fault. A capture never changes, so its
stream ends after one reading.

A held answer takes one of the six connections a browser opens to an origin over
HTTP/1.1, so a hidden tab and a sample hold none. A hidden tab asks for state now and
then instead (`host/state-feed.ts`).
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

from leaf.agents.page_listings import PAGE_LISTINGS_DIR
from leaf.agents.presence import PRESENCE_CACHE_S, pages_reading
from leaf.base.schema import DRAFTS_FILE
from leaf.base.state import record_name, state_home
from leaf.log.file_changes import FileChanges, changed, page_changes
from leaf.serving.served_state.service import PageSource


class NewsServer(Protocol):
    @property
    def ending(self) -> asyncio.Event: ...


class NewsEndpoint(Protocol):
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
    """The first look runs here, inside the request's fault boundary, so a page that
    can't be read answers with its fault rather than a stream that ends at once."""
    endpoint.housekeeping = True
    pages = "pages" in endpoint.query
    return StreamingResponse(
        _held(endpoint, pages, _readings(endpoint, pages)),
        media_type="text/event-stream",
        # nginx would otherwise buffer the stream, and the tab would hear nothing.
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
        # Made here rather than on a worker thread, so no cancellation can leave it open.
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
    """The events for the readings that moved since `told`, which this updates."""
    for name, data in readings.items():
        if told.get(name) != data:
            told[name] = data
            yield f"event: {name}\ndata: {data}\n\n".encode()


def _readings(endpoint: NewsEndpoint, pages: bool) -> dict[str, str]:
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
    """The readings, and a mark of each subscription that would move them. The marks are
    taken first, so a write that lands during the read ends the next wait."""
    changes, generation = page_changes(endpoint.page_dir)
    marks = [(changes, generation), (drafts, drafts.mark())]
    if pages:
        listings = _listing_changes(state_home() / PAGE_LISTINGS_DIR)
        marks.append((listings, listings.mark()))
    return marks, _readings(endpoint, pages)


async def _quiet(marks: list[tuple[FileChanges, int]], ending: asyncio.Event) -> None:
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
        heard.result()  # Raises a subscription's error.


def _drafts_changes(page_dir: Path) -> FileChanges:
    """The page's inputs leave its drafts file out (`page_inputs.UNWATCHED`)."""
    return FileChanges(
        {page_dir: False},
        lambda path: path.parent == page_dir and record_name(path.name) == DRAFTS_FILE,
    )


@cache
def _listing_changes(listings: Path) -> FileChanges:
    """This process's watch of the folder every serving page writes its listing to. The
    folder is made first, since a watch of a missing folder watches its parent and would
    go on missing the listings."""
    listings.mkdir(parents=True, exist_ok=True)
    return FileChanges({listings: False}, lambda _path: True)


def _data(value: dict) -> str:
    return json.dumps(value, ensure_ascii=False, separators=(",", ":"))


async def _thread(work, *args):
    # No shared limit, as for every request's own work (`http.py`).
    return await anyio.to_thread.run_sync(
        partial(work, *args), limiter=anyio.CapacityLimiter(math.inf)
    )
