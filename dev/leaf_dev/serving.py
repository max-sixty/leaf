"""Building, serving, and talking to Leaf pages from a versioned arm.

`serving` runs a temporary server for a page directory under an isolated state home;
`serving_source` and `live_copies` build or copy authored pages on top of it.
`PageClient` posts events and reads state over HTTP as a browser tab does, and
`read_page_state` reads canonical page state through the arm's CLI.
"""

import http.cookiejar
import json
import shutil
import signal
import subprocess
import tempfile
import urllib.error
import urllib.parse
import urllib.request
from collections.abc import Iterable
from contextlib import ExitStack, contextmanager
from contextvars import ContextVar
from dataclasses import replace
from functools import partial
from pathlib import Path
from typing import NamedTuple

import click

from leaf.source.registry.kernel import kernel_event_kinds
from leaf_dev import plain_html
from leaf_dev.arms import environment, run_leaf
from leaf_dev.page_fixtures import (
    admit_events,
    prepare_page,
    read_event_lines,
    read_fixture,
    record_run_context,
    refresh_composition,
)


def pages(*roots: Path) -> list[Path]:
    """Initialized page directories under the private workspace or state homes."""
    return sorted({p.parent for root in roots for p in root.rglob("events.jsonl")})


@contextmanager
def serving(arm: Path, state: Path, page: Path):
    """Serve `page` with the arm's `leaf server run --lifetime temporary` under the state home
    `state`, and yield the tokened URL it prints. Retirement joins the owned process
    through its active requests and sample cleanup before the caller reuses its page."""
    server = subprocess.Popen(
        [
            str(arm / "bin" / "leaf"),
            "server",
            "run",
            "--lifetime",
            "temporary",
            str(page),
        ],
        env=environment(XDG_STATE_HOME=str(state)),
        stdout=subprocess.PIPE,
        stderr=subprocess.DEVNULL,
        text=True,
        start_new_session=True,
    )
    assert server.stdout is not None
    try:
        yield json.loads(server.stdout.readline())["url"]
    finally:
        server.terminate()
        server.wait()


def build_source(
    arm: Path, state: Path, source: Path, page: Path, *packages: str
) -> None:
    """Build the authored `source` into the page directory `page` with the arm's own
    launcher under the state home `state`, to serve or check from that arm. A
    generated source, such as the corpus, is generated first (`refresh_composition`).
    The page selects `packages` after the source's own.
    """
    refresh_composition(source)
    fixture = read_fixture(
        source, runtime=arm, env=environment(XDG_STATE_HOME=str(state))
    )
    prepare_page(
        page,
        replace(fixture, packages=(*fixture.packages, *packages)),
        partial(run_leaf, arm, state, check=True),
    )
    record_run_context(page, purpose="automated", run=state, authored_source=source)


class ServedPage(NamedTuple):
    """A page `serving_source` or `live_copies` serves: its directory, its address,
    and the arm that serves it under the state home `state`."""

    directory: Path
    address: str
    arm: Path
    state: Path

    def leaf(
        self, *args: str, timeout: float | None = None, session: str | None = None
    ) -> subprocess.CompletedProcess:
        """Run the arm's launcher under the state home, refusing a failed command.
        With `session`, the command runs as that agent session, for an event that
        must carry the agent's voice, as a summary or a thread's title does."""
        voice = {"LEAF_SESSION_ID": session} if session is not None else {}
        return run_leaf(
            self.arm,
            self.state,
            *args,
            env=environment(**voice),
            check=True,
            timeout=timeout,
        )


# The page `serving_source` serves while it does, for an input that writes to it from
# outside the tab, as the agent or another tab does (states.py, `held_news`).
served_page: ContextVar[ServedPage] = ContextVar("served_page")


@contextmanager
def serving_source(arm: Path, source: Path, scratch: Path, log: Path | None = None):
    """Build `source` into a page under `scratch` (`build_source`), admit `log`'s
    events after its own history, unacknowledged as a writer's would be
    (`admit_events`), serve it (`serving`), and yield the address, all from `arm`."""
    state, page = scratch / "state", scratch / "page"
    build_source(arm, state, source, page)
    if log is not None:
        admit_events(
            arm,
            page,
            read_event_lines(log),
            log=log,
            env=environment(XDG_STATE_HOME=str(state)),
        )
    with serving(arm, state, page) as address:
        bound = served_page.set(ServedPage(page, address, arm, state))
        try:
            yield address
        finally:
            served_page.reset(bound)


@contextmanager
def live_copies(pages: Iterable[Path], arm: Path, *, plain: bool):
    """Serve a disposable copy of each saved page directory in `pages`, under its own
    name, and yield their `ServedPage`s in order. What serving writes, and any edit a
    reader makes, lands in the copies, so the saved pages stay as their author left
    them. `plain` pages are ordinary HTML, served as written (`plain_html.serving`);
    any others are Leaf pages, which `arm` serves under one state home, as the pages
    they were saved from shared one (`serving`)."""
    with (
        tempfile.TemporaryDirectory(prefix="leaf-live-copies-") as scratch,
        ExitStack() as servers,
    ):
        state = Path(scratch) / "state"
        copies = []
        for page in pages:
            copy = shutil.copytree(page, Path(scratch) / "pages" / page.name)
            address = servers.enter_context(
                plain_html.serving(copy) if plain else serving(arm, state, copy)
            )
            copies.append(ServedPage(copy, address, arm, state))
        yield copies


# The signals that stop a process serving Leaf in the foreground, such as a preview.
STOP_SIGNALS = (signal.SIGINT, signal.SIGTERM)


def terminated(signum, _frame) -> None:
    """Begin shutdown once and let its cleanup finish despite later stop signals.

    Ignore both SIGINT and SIGTERM before unwinding so another stop cannot
    interrupt the watcher or service cleanup.
    """
    for stop_signal in STOP_SIGNALS:
        signal.signal(stop_signal, signal.SIG_IGN)
    raise SystemExit(128 + signum)


class PageClient:
    """A served page's API, reached the way a tab reaches it: token and cookies."""

    def __init__(self, url: str) -> None:
        parts = urllib.parse.urlsplit(url)
        self.origin = f"{parts.scheme}://{parts.netloc}"
        self.token = urllib.parse.parse_qs(parts.query)["t"][0]
        self.opener = urllib.request.build_opener(
            urllib.request.HTTPCookieProcessor(http.cookiejar.CookieJar())
        )

    @property
    def state_url(self) -> str:
        return f"{self.origin}/api/state?t={self.token}"

    def state(self) -> dict:
        with self.opener.open(self.state_url, timeout=20) as response:
            return json.loads(response.read())

    def post(self, event: dict) -> dict:
        """Post one move as the page's tab does, and return the event the log holds
        for it, as the server's answer names it. The caller names the retry key.

        The move is posted keyed and on the served layer. Any move may name the
        revision it was made on, as a tab's is made on the revision it shows, and is
        otherwise made on the active one. The revision goes with the move only where
        its kind's record has one (`$events.kinds` in the kernel registry). One state
        read gives the layer and the active revision. A kind the kernel doesn't
        declare goes as it is, for the server to refuse.

        An answer naming another layer than the one posted on admitted nothing: the
        page was re-initialized between the state read and the post. A tab reloads onto
        that layer and the user moves again, so the move is posted again under it.
        """
        read = self.state()
        layer = read["layer"]["identity"]
        event = dict(event)
        if contract := kernel_event_kinds().get(event.get("kind")):
            made_on = event.pop("revision", None)
            if "revision" in contract["record"]["properties"]:
                event["revision"] = made_on or read["active"]["revision"]
        while True:
            request = urllib.request.Request(
                f"{self.origin}/api/event?t={self.token}",
                data=json.dumps(event).encode(),
                headers={"Content-Type": "application/json", "Leaf-Layer": layer},
            )
            try:
                with self.opener.open(request, timeout=20) as response:
                    answered = response.headers["Leaf-Layer"]
                    answer = json.loads(response.read())
            except urllib.error.HTTPError as error:
                raise click.ClickException(
                    f"posting {event}: HTTP {error.code} {error.read().decode()}"
                ) from error
            if answered == layer:
                return answer["event"]
            layer = answered


def read_page_state(arm: Path, state: Path, page: Path) -> dict:
    """Read this arm's canonical page, including its keyed server address.

    Live drivers choose their write destination here. Agent text and tool output
    can name other pages and remain only evidence of what the agent handed over.
    """
    return json.loads(
        run_leaf(arm, state, "page", "state", str(page), check=True).stdout
    )
