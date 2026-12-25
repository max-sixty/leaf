"""The website container's routes and Codex harness, with the helpers its product
test modules share."""

import json
import urllib.request
from collections.abc import Callable
from email.message import Message
from pathlib import Path

import pytest
from interact_support import (
    PAGE,
    answer_refs,
    append_command,
    declare_on_page,
    route_answer_error,
    stamp_version,
)
from model.interact_contract import _stateful_page_declaration

from leaf.agents.codex import record_taken
from leaf.agents.delivery import read_delivery
from leaf.agents.thread import post_answer
from leaf.base.sessions import session_record, start_session_turn, turn_open
from leaf_website import server as website_server


def accept_in_turn(prepared, thread_id: str, turn: str = "app-server-turn") -> None:
    """Open the provider turn and record that it took the `prepared` delivery, as
    `HostedTurn.begin` does."""
    assert start_session_turn(thread_id, turn, session_record(thread_id))
    assert turn_open(session_record(thread_id), turn)
    assert record_taken(prepared.payload, thread_id, turn)


@pytest.fixture(name="_no_harness_outlives_its_test", autouse=True)
def _no_harness_outlives_its_test_fixture(monkeypatch):
    """Close every website harness a test made, as `_no_page_outlives_its_test` stops
    every page server.

    Closing stops the App Server a harness started and releases the waiter lease it
    holds over a Codex thread. The harness is the subject here, built in each test
    body with the paths that test needs, so the sweep takes every construction
    rather than routing them through a fixture. `close` is idempotent, so a test
    whose subject is closing still closes where its assertion reads the result.
    """
    made = []

    class Swept(website_server.WebsiteCodexHarness):
        def __init__(self, *arguments, **named):
            super().__init__(*arguments, **named)
            made.append(self)

    monkeypatch.setattr(website_server, "WebsiteCodexHarness", Swept)
    yield
    for harness in made:
        harness.close()


@pytest.fixture(name="_no_publications_outlive_their_test", autouse=True)
def _no_publications_outlive_their_test_fixture(monkeypatch):
    """Close every server's publications a test made, as `_no_harness_outlives_its_test`
    closes every harness, so no follower of one test's page publishes into the next
    test's page store, which the process's environment names by then. `restore` makes
    them, so the sweep takes every construction."""
    from leaf_website import storage

    made = []

    class Swept(storage.Publications):
        def __init__(self, *arguments, **named):
            super().__init__(*arguments, **named)
            made.append(self)

    monkeypatch.setattr(storage, "Publications", Swept)
    yield
    for publications in made:
        publications.close()


# The response headers as the message, not a plain dict: header names are
# case-insensitive and arrive lowercased, as they do in a browser.
def get(url: str) -> tuple[bytes, Message]:
    with urllib.request.urlopen(url) as response:
        return response.read(), response.headers


def post(url: str, body: dict, headers: dict | None = None) -> tuple[dict, Message]:
    request = urllib.request.Request(
        url,
        data=json.dumps(body).encode(),
        headers={"Content-Type": "application/json", **(headers or {})},
    )
    with urllib.request.urlopen(request) as response:
        raw = response.read()
    if error := route_answer_error(url, raw):
        raise AssertionError(f"{url} answered outside its schema: {error}")
    return json.loads(raw), response.headers


def write_manifest(site: Path, pages: dict[str, tuple[str, str]]) -> None:
    """Give a focused server fixture the same generated routing authority as a build."""
    manifest = {
        "release": "0" * 64,
        "pages": {
            route: {
                "directory": directory,
                "assets": f"/_leaf-release/{'0' * 64}/{route.strip('/').replace('/', '--') or 'root'}",
                "states": {},
                "revisions": [],
                "kind": kind,
                "title": f"The {route} page",
                "description": f"What a user does at {route}.",
                "image": "/media/card.png",
            }
            for route, (directory, kind) in pages.items()
        },
    }
    target = site / website_server.SITE_MANIFEST
    target.parent.mkdir(parents=True, exist_ok=True)
    target.write_text(json.dumps(manifest), encoding="utf-8")


def hosted_follower(
    harness,
    page_dir,
    prepared,
    socket=None,
    *,
    turn_id: str = "app-server-turn",
    thread_id: str = "hosted-thread",
):
    """Build the follower a dispatch builds, for a delivery a test prepared.

    A follower is made from one `turn/start` answer on one connection, so a test
    gives it the same three things the dispatch does: the delivery it sent, the
    turn App Server named for it, and the connection that named it. Opening the
    Leaf turn stays the follower's own first step.
    """
    admitted = start_session_turn(thread_id, turn_id, session_record(thread_id))
    assert admitted is not None
    return website_server.HostedTurn(
        harness,
        page_dir,
        thread_id,
        prepared.payload,
        tuple(
            event["id"]
            for batch in prepared.payload["batches"]
            for event in batch["events"]
        ),
        turn_id,
        socket,
        lifecycle=admitted,
    )


def answer_as_the_agent(delivery_id: str, text: str) -> None:
    """Answer each update a delivery owes as the hosted agent does during its turn:
    with Leaf's reply writer at the update's `answer.ref`, which is what
    `leaf thread reply <answer.ref> --done` calls."""
    for ref in answer_refs(read_delivery(delivery_id)):
        post_answer(ref, text)


def page_with_a_request(page_dir: Path) -> None:
    """Give the page a widget of its own, `row`, whose `archive` asks the agent to act and
    owes no answer, and whose `edit` asks for nothing."""
    declaration = _stateful_page_declaration(page_dir, "lf-archive")
    verb = {"unit": "widget", "detail": {}}
    declaration["verbs"] = {"archive": {**verb, "attention": True}, "edit": verb}
    declare_on_page(
        page_dir, lambda registry: registry.__setitem__("lf-archive", declaration)
    )
    (page_dir / "index.html").write_text(
        PAGE.replace(
            "</section>", '<lf-archive id="row">Archive</lf-archive></section>'
        )
    )
    stamp_version(page_dir)


def row_action(verb: str) -> dict:
    return {
        "kind": "action",
        "revision": 1,
        "widget": "row",
        "verb": verb,
        "detail": {},
    }


def press_row(page_dir: Path, verb: str = "archive") -> dict:
    return append_command(page_dir, {"author": "user", **row_action(verb)})


class FakeCodexHarness:
    def __init__(self):
        self.attached = []

    def attach(self, page_dir: Path, event_id: str) -> str | None:
        inputs = website_server.pending_agent_inputs(page_dir)
        if event_id not in inputs:
            return None
        thread_id = inputs[event_id]
        if thread_id is not None:
            return thread_id
        self.attached.append(page_dir)
        return "codex-thread"

    def take_up(self, page_dir: Path, publish: Callable[[], None]) -> None:
        pass

    def failure_answer(
        self, page_dir: Path, event_id: str, failure: str
    ) -> dict | None:
        return website_server.WebsiteCodexHarness("codex").failure_answer(
            page_dir, event_id, failure
        )
