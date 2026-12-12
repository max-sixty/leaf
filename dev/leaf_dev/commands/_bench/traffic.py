"""CDP network capture and request attribution for `leaf-dev bench`'s paint pass.

Each paint tab records every HTTP request in every frame (`Request`), leaves the page
alone for `ALONE_S` so background starters name themselves, and splits each input
window's requests into those the input caused and the page's own (`Traffic.split`).
"""

import json
import time
from collections import Counter
from dataclasses import dataclass, field
from urllib.parse import urlsplit

# How long each paint pass leaves the page alone once it has loaded, so the requests it
# starts on its own name the code that starts them (`Traffic`).
ALONE_S = 2

# The runtime's one HTTP transport (browser/runtime/transport/http.ts), whose fetch is the
# top frame of every request the runtime sends.
TRANSPORT = "http.js"


@dataclass
class Request:
    """A request a paint tab started, as the browser reported it: the code that started
    it (`starter`), and when it started and ended, in epoch milliseconds."""

    url: str
    starter: str
    start: float
    # Seconds the browser's clock for request events stands behind the epoch.
    offset: float
    # The attempt an event POST carries, which `Traffic.answered` looks for.
    attempt: str | None = None
    bytes: int = 0
    end: float | None = None
    failed: bool = False


def starter(initiator: dict, url: str) -> str:
    """What started the request for `url`, as the browser's initiator names it: the
    function that called `fetch` or set a source, with its script's file name and
    position. A request no script was running for when it started, such as one the
    parser makes, a preflight, or the image of an element a script made and left,
    has no stack, and is named by the kind of initiator and its own file name, so it
    stands only for requests for that file. File names leave out the path, which names
    the page's revision, so a starter keeps its name across revisions and the live
    samples that load the same runtime.

    Every request the runtime sends starts in its one transport, so one started there
    is named by its API route as well (`route`): the page's own freshness reads and an
    input's event POST are told apart by what they ask for."""
    for frame in (initiator.get("stack") or {}).get("callFrames", ()):
        name = (
            f"{frame['functionName'] or '(anonymous)'} {file_name(frame['url'])}"
            f":{frame['lineNumber'] + 1}:{frame['columnNumber'] + 1}"
        )
        if file_name(frame["url"]) == TRANSPORT:
            name += f" {route(url)}"
        return name
    return f"{initiator['type']} {file_name(url)}"


def route(url: str) -> str:
    """The API route `url` asks for, `api/` and the route's name, such as `api/news` or
    `api/samples`, leaving out the page it names and the ids after the name; a URL
    outside the API is named by its file name."""
    parts = urlsplit(url).path.split("/")
    if "api" not in parts:
        return file_name(url)
    at = parts.index("api")
    return "/".join(parts[at : at + 2])


def file_name(url: str) -> str:
    return urlsplit(url).path.rsplit("/", 1)[-1]


@dataclass
class Traffic:
    """Every request one page's paint tabs started, in every frame, across the rounds,
    and when each tab left the page alone.

    The page keeps starting requests on its own, such as its freshness read every
    250 ms and its report of the reader's view. A request whose starter also started
    one while the page was left alone, in any round, is the page's own, and `split`
    counts each window's requests less those."""

    requests: dict[str, Request] = field(default_factory=dict)
    alone_spans: list[tuple[float, float]] = field(default_factory=list)

    def started(self, event: dict) -> None:
        """Record a request the browser is about to send. A redirect sends the same
        request again, which keeps its first start."""
        url = event["request"]["url"]
        if event["requestId"] in self.requests or not url.startswith("http"):
            return
        body = event["request"].get("postData")
        self.requests[event["requestId"]] = Request(
            url,
            starter(event["initiator"], url),
            event["wallTime"] * 1000,
            event["wallTime"] - event["timestamp"],
            json.loads(body).get("attempt")
            if body and url.endswith("/api/event")
            else None,
        )

    def ended(self, event: dict) -> None:
        """Record when a request's last byte arrived, or it failed, and its bytes."""
        if request := self.requests.get(event["requestId"]):
            request.end = (event["timestamp"] + request.offset) * 1000
            request.bytes = event.get("encodedDataLength", 0)
            request.failed = "errorText" in event

    def answered(self, attempt: str) -> float | None:
        """When the last byte of the answer to the event POST of `attempt` arrived. A
        retry answers the same attempt; its later answer stands."""
        ends = [
            request.end
            for request in self.requests.values()
            if request.attempt == attempt and request.end and not request.failed
        ]
        return max(ends, default=None)

    def alone(self) -> None:
        """Leave the page alone for ALONE_S, so each request it starts on its own names
        its starter."""
        began = time.time() * 1000
        time.sleep(ALONE_S)
        self.alone_spans.append((began, time.time() * 1000))

    def left_alone(self) -> dict:
        """What the page started while left alone: for how long, and per second its
        requests, their bytes and their starters."""
        seconds = sum(ended - began for began, ended in self.alone_spans) / 1000
        seen = [
            request
            for request in self.requests.values()
            if any(began <= request.start < ended for began, ended in self.alone_spans)
        ]
        return {
            "seconds": seconds,
            "requests": len(seen) / seconds,
            "bytes": sum(request.bytes for request in seen) / seconds,
            "starters": dict(Counter(request.starter for request in seen)),
        }

    def split(self, windows: list[dict]) -> None:
        """Split each window's requests into the ones its input caused and the page's
        own. A window's `requests` and `bytes` count the caused ones, `own_requests`
        and `own_bytes` the rest, and `entries` lists each.

        A starter the page uses both on its own and for an input counts as the page's
        own in every window once the page has used it alone, as `readStateEffectWith` would be
        if the page's 2 s clock read state while alone, which it does only to retry or
        repair a read or when an activity's next transition falls due."""
        starters = set(self.left_alone()["starters"])
        for window in windows:
            inside = [
                request
                for request in self.requests.values()
                if window["opened"] <= request.start < window["closed"]
            ]
            caused = [request for request in inside if request.starter not in starters]
            own = [request for request in inside if request.starter in starters]
            window.update(
                requests=len(caused),
                bytes=sum(request.bytes for request in caused),
                own_requests=len(own),
                own_bytes=sum(request.bytes for request in own),
                entries=[
                    {
                        "url": request.url,
                        "starter": request.starter,
                        "own": request.starter in starters,
                        "bytes": request.bytes,
                        "start": request.start,
                        "end": request.end,
                    }
                    for request in inside
                ],
            )
