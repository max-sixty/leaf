"""Hosted website server helpers, state reads, and browser startup hooks still shared
by remaining Python evals and tests (`website_eval.py`, `eval_user.py`, and
`dev/tests/`).

The browser half, `website.js`, is installed before each navigation beside the
startup evidence every probe shares (`leaf_dev.startup`).
"""

from __future__ import annotations

import json
import os
import re
import select
import subprocess
import sys
import time
import urllib.error
import urllib.request
from collections.abc import Callable, Generator
from contextlib import contextmanager
from pathlib import Path
from typing import IO, Any, Protocol

from playwright.sync_api import APIRequestContext, APIResponse, Page, Request

from leaf_dev import ROOT
from leaf_dev.render_probes import collect_page_errors
from leaf_dev.startup import observe_startup as record_startup

# Canonical constants shared with `worker/server/{manifest,agent}.ts`.
SITE_MANIFEST = "_leaf/site.json"
HOSTED_PACKAGE = "worker/hosted-agent"
WEBSITE_AGENT = "Agent"
AGENT_START_PATH = "/_leaf/agent/start"
HOSTED_TURN_RECORDS = {
    "terminal": "turn_stream_completed",
    "following": "turn_following_ended",
}

SCRIPT = Path(__file__).parent / "in_page" / "website.js"


def serve_site(install: Path = ROOT) -> list[str]:
    """The website's Bun server as its container runs it, in `install`."""
    return [
        "bun",
        "--no-install",
        "--no-env-file",
        "--config=/dev/null",
        f"--tsconfig-override={install / 'server' / 'vendor' / 'tsconfig.json'}",
        str(install / "worker" / "server" / "main.ts"),
        "serve",
    ]


def hosted_model(install: Path = ROOT) -> str:
    """The canonical hosted model read from `server/agents/inference/types.ts`."""
    source = (install / "server" / "agents" / "inference" / "types.ts").read_text(
        encoding="utf-8"
    )
    match = re.search(r'^export const CODEX_MODEL = "([^"]+)";$', source, re.MULTILINE)
    if match is None:
        raise RuntimeError(f"CODEX_MODEL not found in {install}")
    return match.group(1)


def check[T](condition: T | None, message: str) -> T:
    if not condition:
        raise RuntimeError(message)
    return condition


class HttpResponse(Protocol):
    @property
    def ok(self) -> bool: ...

    @property
    def status(self) -> int: ...

    def text(self) -> str: ...


def answered[Response: HttpResponse](response: Response, url: str) -> Response:
    """Hold one API answer to being an answer, quoting what a refusal said (a Leaf
    fault's body is `{"error": "<class>: <message>"}`)."""
    if not response.ok:
        said = response.text().strip()[:400]
        raise RuntimeError(f"{url} returned {response.status}: {said}")
    return response


# Playwright retries a connection reset after 250 ms, doubling each time, so five
# retries keep one read going through about eight seconds of resets. The resets seen
# on the hosted site came before the Worker recorded the request, and the GET is
# idempotent besides.
STATE_RESET_RETRIES = 5


def read_state(
    request: APIRequestContext,
    url: str,
    *,
    headers: dict[str, str] | None = None,
) -> APIResponse:
    """Read state, retrying through connection resets (`STATE_RESET_RETRIES`).

    HTTP failures still surface through ``answered``. Publish-site's transport
    capture records failed attempts even when the retry succeeds.
    """
    return answered(
        request.get(url, headers=headers, max_retries=STATE_RESET_RETRIES),
        url,
    )


# How long a gesture the page sent may take to reach the log before the wait for it
# fails, as long as Playwright's own wait for an answer once took.
ADMISSION_LIMIT = 120


def sent_gesture(
    page: Page,
    state_url: str,
    send: Callable[[], object],
    *,
    headers: dict[str, str] | None = None,
) -> tuple[dict, APIResponse]:
    """Run `send`, which makes the page post one gesture, and return the event the log
    holds for it with the state read that carried it.

    The gesture's request names its attempt, and state is read until an event carries
    it. The request's own answer may never arrive: the runtime cancels the request once
    a state read of its own shows the gesture admitted. A bookkeeping send (`seen`,
    `read`) can go out beside the gesture; only a gesture carries an attempt."""
    settled: list[Request] = []

    def settle(request: Request) -> None:
        settled.append(request)

    page.on("requestfinished", settle)
    page.on("requestfailed", settle)
    try:
        with page.expect_request(
            lambda request: (
                request.url.split("?")[0].endswith("/api/event")
                and request.method == "POST"
                and "attempt" in (request.post_data_json or {})
            )
        ) as sent:
            send()
        request = sent.value
        attempt = (request.post_data_json or {})["attempt"]
        deadline = time.monotonic() + ADMISSION_LIMIT
        while True:
            read = read_state(page.context.request, state_url, headers=headers)
            event = next(
                (
                    event
                    for event in read.json().get("events", [])
                    if event.get("attempt") == attempt
                ),
                None,
            )
            if event is not None:
                return event, read
            # Read the answer only once the request has settled, since
            # `Request.response()` waits on a standing one with no deadline. A
            # cancelled request has none, and the next read finds the event.
            answer = request.response() if request in settled else None
            if answer is not None and not answer.ok:
                raise RuntimeError(
                    f"{state_url} refused the gesture: {answer.status} "
                    + answer.text().strip()[:400]
                )
            if time.monotonic() >= deadline:
                raise RuntimeError(
                    f"{state_url} did not admit the gesture within {ADMISSION_LIMIT} s"
                )
            page.wait_for_timeout(250)
    finally:
        page.remove_listener("requestfinished", settle)
        page.remove_listener("requestfailed", settle)


def observe_startup(page: Page) -> list[Any]:
    """Every verifier page records milestones and the errors that stop reaching them."""
    record_startup(page)
    page.add_init_script(path=SCRIPT)
    failures: list[Any] = []
    collect_page_errors(page, failures)
    return failures


def write_fully(fd: int, data: bytes) -> None:
    """Write all of `data` to `fd`, waiting whenever the pipe behind it is full.

    Playwright's Node driver shares this process's stderr and makes the pipe
    non-blocking, so one large write to it can stop partway with `BlockingIOError`.
    """
    view = memoryview(data)
    while view:
        try:
            view = view[os.write(fd, view) :]
        except BlockingIOError:
            select.select([], [fd], [])


def answers(url: str) -> bool:
    """Whether `url` answers with a success status now."""
    try:
        with urllib.request.urlopen(url, timeout=1):
            return True
    except (urllib.error.URLError, TimeoutError):
        return False


def announced_origin(log: Path, event: str) -> str | None:
    """Read the bound address the child published, never a guessed free port."""
    for line in log.read_text().splitlines(keepends=True):
        if not line.endswith("\n") or not line.startswith("{"):
            continue
        record = json.loads(line)
        if record.get("event") == event:
            return f"http://127.0.0.1:{record['port']}"
    return None


@contextmanager
def logged(log: Path) -> Generator[IO[str]]:
    """Collect a local server's output in `log`, printing it beside any failure."""
    log.parent.mkdir(parents=True, exist_ok=True)
    with log.open("w") as output:
        try:
            yield output
        except BaseException:
            output.flush()
            sys.stderr.flush()
            write_fully(sys.stderr.fileno(), log.read_bytes())
            raise


@contextmanager
def serving(
    command: list[str],
    output: IO[str],
    ready: Callable[[], str | None],
    patience: float,
    **popen,
) -> Generator[str]:
    """Run a local server and yield the origin its readiness probe confirms."""
    with subprocess.Popen(
        command, stdout=output, stderr=subprocess.STDOUT, **popen
    ) as server:
        try:
            deadline = time.monotonic() + patience
            while (origin := ready()) is None:
                check(server.poll() is None, f"{command[0]} exited before serving")
                check(time.monotonic() < deadline, f"{command[0]} did not serve")
                time.sleep(0.1)
            yield origin
        finally:
            if server.poll() is None:
                server.terminate()
            server.wait()


def ready_origin(log: Path, event: str, path: str) -> str | None:
    """The child's announced origin once its HTTP endpoint answers."""
    origin = announced_origin(log, event)
    return origin if origin is not None and answers(f"{origin}{path}") else None
