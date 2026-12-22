"""What becomes of a visitor's comment when the container answering it goes: each
container here is the website's real server process, and the next one has only what the
page store holds."""

import json
import os
import shutil
import signal
import subprocess
import sys
import time
from contextlib import suppress
from http.client import HTTPException

import pytest
from interact_support import STATED_TIMEOUT
from process.website_server import get, post, write_manifest
from process.website_server.test_saved_records import durable_page_store

from leaf_website import server as website_server

UPLOADED = "1" * 64

# Codex's App Server as the container's harness meets it. `AGENT` says what its turn
# does with a visitor's comment: `works` posts any progress the test gives and never
# ends, `answers` answers, and a method's name ends the container at that request.
CODEX = """#!{python}
import json, os, signal, sys, threading, time
from pathlib import Path

from leaf.agents.delivery import answer_addresses, read_delivery
from leaf.agents.thread import post_answer
from leaf.log.event_log import read_events
from websockets.sync.server import unix_serve

container = os.getppid()
agent = os.environ["AGENT"]


def leave_with_the_container():
    while os.getppid() == container:
        time.sleep(0.05)
    os._exit(0)


def take(delivery_id):
    delivery = read_delivery(delivery_id)
    [batch] = delivery["batches"]
    while not any(
        event["kind"] == "pickup" and event["phase"] == "opened"
        for event in read_events(Path(batch["page"]))
    ):
        time.sleep(0.01)
    for address in answer_addresses(delivery):
        if agent == "answers":
            post_answer(address["ref"], "Here is your answer.")
        elif progress := os.environ.get("PROGRESS"):
            post_answer(address["ref"], progress, ephemeral=True)


def handle(socket):
    for raw in socket:
        message = json.loads(raw)
        if "id" not in message:
            continue
        method, params = message["method"], message.get("params") or {{}}
        if method == agent:
            os.kill(container, signal.SIGUSR1)
        delivery = params.get("clientUserMessageId")
        answer = {{"id": message["id"]}}
        if method == "config/read" or (method == "turn/start" and delivery is None):
            answer["error"] = {{"code": 1, "message": "no titles here"}}
        else:
            answer["result"] = {{
                "thread": {{"id": f"thread-{{os.getpid()}}", "status": {{"type": "idle"}}}},
                "turn": {{"id": f"turn-{{message['id']}}", "status": "inProgress", "items": []}},
            }}
        socket.send(json.dumps(answer))
        if delivery is not None:
            take(delivery)
            if agent == "answers":
                turn = {{**answer["result"]["turn"], "status": "completed"}}
                ended = {{"threadId": params["threadId"], "turn": turn}}
                socket.send(json.dumps({{"method": "turn/completed", "params": ended}}))


threading.Thread(target=leave_with_the_container, daemon=True).start()
unix_serve(handle, sys.argv[-1].removeprefix("unix://")).serve_forever()
"""


class Containers:
    """Each container a session has, one after another, over one page store."""

    def __init__(self, page_dir, tmp_path, spawn, store_url, stored):
        self.page_dir = page_dir
        self.tmp_path = tmp_path
        self.spawn = spawn
        self.store_url = store_url
        self.stored = stored
        self.count = 0
        self.codex = tmp_path / "codex"
        self.codex.write_text(CODEX.format(python=sys.executable))
        self.codex.chmod(0o755)

    def start(self, agent: str, **env) -> subprocess.Popen:
        """Start a container on the release the store serves, from its image alone, and
        read the page's state as the visitor's open tab does."""
        self.count += 1
        root = self.tmp_path / f"container-{self.count}"
        site = root / "site"
        shutil.copytree(self.page_dir, site / "page")
        write_manifest(site, {"/example": ("page", "example")})
        manifest = site / website_server.SITE_MANIFEST
        manifest.write_text(
            json.dumps(
                {**json.loads(manifest.read_text()), "release": self.stored["release"]}
            )
        )
        self.log = root / "container.log"
        launch = (
            "from leaf_website import server; harness = server.WebsiteCodexHarness; "
            f"server.WebsiteCodexHarness = lambda: harness({str(self.codex)!r}); "
            "server.main(['--port', '0'])"
        )
        with self.log.open("w") as output:
            container = self.spawn(
                [sys.executable, "-c", launch],
                env=os.environ
                | {
                    "AGENT": agent,
                    "LEAF_PAGE_STORE_URL": self.store_url,
                    "LEAF_SITE_ROOT": str(site),
                    "XDG_STATE_HOME": str(root / "state"),
                }
                | env,
                stdout=output,
                stderr=subprocess.STDOUT,
            )
        [ready] = self.wait(lambda: self.records("container_http_ready"))
        self.page = f"http://127.0.0.1:{ready['port']}/example"
        # A container the comment ends can go before it answers the tab.
        with suppress(OSError, HTTPException):
            self.state = json.loads(get(f"{self.page}/api/state")[0])
        return container

    def comment(self) -> str:
        """Comment as a visitor, and start the agent as the Worker does."""
        answer, _ = post(
            f"{self.page}/api/event",
            {
                "kind": "comment",
                "revision": self.state["active"]["revision"],
                "text": "What is this page for?",
                "attempt": "visitor-comment-01",
            },
            {"Leaf-Layer": self.state["layer"]["identity"]},
        )
        event = answer["event"]["id"]
        with suppress(OSError, HTTPException):
            post(f"{self.page}{website_server.AGENT_START_PATH}", {"event": event})
        return event

    def records(self, event: str) -> list[dict]:
        rows = [
            json.loads(line)
            for line in self.log.read_text().splitlines()
            if line.startswith("{")
        ]
        return [row for row in rows if row.get("event") == event]

    def events(self) -> list[dict]:
        """The page's log as the store holds it."""
        chunks = self.stored["records"]["/example"]["events.jsonl"]["chunks"]
        log = b"".join(self.stored["blobs"][digest] for digest in chunks)
        return [json.loads(line) for line in log.splitlines()]

    def replies(self) -> list[dict]:
        return [event for event in self.events() if event["kind"] == "reply"]

    def saves_news(self) -> bool:
        return "api/news" in self.stored["publications"][-1]["responses"]

    def wait(self, reading):
        deadline = time.monotonic() + STATED_TIMEOUT
        while not (found := reading()):
            assert time.monotonic() < deadline, self.log.read_text()
            time.sleep(0.02)
        return found


@pytest.fixture
def containers(page_dir, tmp_path, spawn):
    with durable_page_store() as (store_url, stored):
        yield Containers(page_dir, tmp_path, spawn, store_url, stored)


@pytest.mark.parametrize("progress", ["", "Reading the page."])
def test_a_comment_an_upload_cuts_off_is_answered_by_the_next_container(
    containers, progress
):
    """An upload stops the container in the middle of its turn, after the log says the
    agent has the comment, with a line of progress posted or not. The store refuses
    what the old container writes as it stops, and the new release's container answers
    the comment once the visitor's tab has reconnected to it."""
    old = containers.start("works", PROGRESS=progress)
    comment = containers.comment()

    def accepted():
        opened = any(
            event["kind"] == "pickup"
            and event["phase"] == "opened"
            and comment in event["events"]
            for event in containers.events()
        )
        return opened and (not progress or containers.replies())

    containers.wait(accepted)
    containers.stored["release"] = UPLOADED
    old.send_signal(signal.SIGTERM)
    old.wait(timeout=STATED_TIMEOUT)
    assert containers.records("page_publication_failed")
    assert [reply["text"] for reply in containers.replies()] == [progress] * bool(
        progress
    )

    containers.start("answers")

    def answered():
        return [reply for reply in containers.replies() if not reply.get("ephemeral")]

    [answer] = containers.wait(answered)
    assert (answer["responds"], answer["text"]) == (comment, "Here is your answer.")
    assert "failure" not in answer
    containers.wait(containers.saves_news)


@pytest.mark.parametrize("ends_at", ["thread/start", "turn/start"])
def test_a_comment_that_ends_its_containers_starts_one_more_and_then_fails(
    containers, ends_at
):
    """While the page is owed an answer it saves no news, so a tab left open asks for it
    from another container each time one goes. The second tries the comment again, and
    the third says there is no answer, whose saved news lets the tab rest."""
    first = containers.start(ends_at)
    comment = containers.comment()
    first.wait(timeout=STATED_TIMEOUT)
    assert not containers.saves_news()

    second = containers.start(ends_at)
    second.wait(timeout=STATED_TIMEOUT)
    [found] = containers.records("restored_update_found")
    assert (found["eventId"], found["retried"]) == (comment, True)
    assert containers.replies() == []
    assert not containers.saves_news()

    third = containers.start(ends_at)
    containers.wait(containers.saves_news)
    [found] = containers.records("restored_update_found")
    assert (found["eventId"], found["retried"]) == (comment, False)
    [answer] = containers.replies()
    assert (answer["responds"], answer["failure"]) == (comment, "turn_failed")
    assert third.poll() is None
