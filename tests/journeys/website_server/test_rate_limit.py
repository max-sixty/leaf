"""What a visitor reads before the agent answers, as it says what it will change and as
the model account's rate limit holds it up: the website's real server process and Codex
on the site's own configuration, against a stand-in for the model."""

import json
import shlex
import threading
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path

import pytest
from interact_support import ROOT, STATED_TIMEOUT, running_http_server
from journeys.website_server.test_container_loss import Containers
from process.website_server import get
from process.website_server.test_saved_records import durable_page_store

from leaf.agents.delivery import answer_addresses, inline_delivery
from leaf_website import server as website_server

ANSWER = "Here is your answer."
ANNOUNCED = "I'll say at the top what this page is for."


class Model:
    """OpenAI's Responses API as Codex meets it: it refuses the turn's first `refusals`
    requests for its rate limit, holds the next until `free`, and then has the agent
    answer. Given `go`, the agent says what it will change in a message with its first
    command, which waits for that file."""

    url: str

    def __init__(self):
        self.free = threading.Event()
        self.asked = 0
        self.refusals = 2
        self.go: Path | None = None

    @staticmethod
    def message(text: str, phase: str) -> dict:
        return {
            "type": "message",
            "id": f"msg_{phase}",
            "role": "assistant",
            "phase": phase,
            "content": [{"type": "output_text", "text": text}],
        }

    def output(self, request: dict) -> list[dict] | None:
        """The items the model answers `request` with, or None to refuse it."""
        delivered = [
            item["output"]
            for item in request["input"]
            if item.get("name") == "leaf_delivery"
        ]
        ran = any(
            item["type"] == "custom_tool_call_output" for item in request["input"]
        )
        if ran or not delivered:
            return [self.message("Done.", "final_answer")]
        self.asked += 1
        if self.asked <= self.refusals:
            return None
        assert self.free.wait(STATED_TIMEOUT)
        handed = inline_delivery(delivered[0])
        assert handed is not None
        [address] = answer_addresses(handed[0])
        command = f"leaf thread reply {address['ref']} --done --text '{ANSWER}'"
        announced = []
        if self.go is not None:
            announced.append(self.message(ANNOUNCED, "commentary"))
            wait = f"until [ -e {shlex.quote(str(self.go))} ]; do sleep 0.05; done"
            command = f"{wait}; {command}"
        call = {
            "type": "custom_tool_call",
            "id": "ctc_1",
            "call_id": "call_1",
            "name": "exec",
            "input": f"await tools.exec_command({json.dumps({'cmd': command})})",
        }
        return [*announced, call]

    def handler(self):
        model = self

        class Handler(BaseHTTPRequestHandler):
            def do_POST(self):
                length = int(self.headers["Content-Length"])
                items = model.output(json.loads(self.rfile.read(length)))
                if items is None:
                    self.send_response(429)
                    self.send_header("Retry-After", "1")
                    self.end_headers()
                    return
                self.send_response(200)
                self.send_header("Content-Type", "text/event-stream")
                self.end_headers()
                response = {"id": "resp_1", "usage": None}
                for event in (
                    {"type": "response.created", "response": response},
                    *(
                        {"type": "response.output_item.done", "item": item}
                        for item in items
                    ),
                    {"type": "response.completed", "response": response},
                ):
                    self.wfile.write(
                        f"event: {event['type']}\ndata: {json.dumps(event)}\n\n".encode()
                    )

            def log_message(self, format, *_args):
                pass

        return Handler


@pytest.fixture
def model():
    model = Model()
    server = ThreadingHTTPServer(("127.0.0.1", 0), model.handler())
    with running_http_server(server):
        model.url = f"http://127.0.0.1:{server.server_address[1]}/v1"
        yield model
        model.free.set()


@pytest.fixture
def container(page_dir, tmp_path, spawn, model):
    home = tmp_path / "codex-home"
    home.mkdir()
    provider = "[model_providers.leaf-http]\n"
    config = (ROOT / "worker" / "codex-config.toml").read_text()
    assert provider in config
    (home / "config.toml").write_text(
        config.replace(provider, f'{provider}base_url = "{model.url}"\n')
    )
    with durable_page_store() as (store_url, stored):
        containers = Containers(page_dir, tmp_path, spawn, store_url, stored)
        containers.codex = ROOT / "node_modules" / ".bin" / "codex"
        containers.start("real", CODEX_HOME=str(home), OPENAI_API_KEY="stand-in")
        yield containers


def shown(container) -> list[tuple]:
    """Each message of the agent's in the served thread, with what took its place."""
    state = json.loads(get(f"{container.page}/api/state")[0])
    [view] = state["browser"]["views"].values()
    [thread] = view["thread"]["threads"]
    return [
        (message["text"], message.get("completed_by"))
        for message in thread["msgs"]
        if message["author"] == "agent"
    ]


def test_a_visitor_reads_that_the_demo_is_crowded_while_the_rate_limit_holds_them_up(
    container, model
):
    """The model refuses the agent twice before it answers. The visitor's comment says so
    once, as a progress message, which the answer then takes the place of."""
    comment = container.comment()

    def refused_twice():
        return model.asked == 3 and container.replies()

    [line] = container.wait(refused_twice)
    assert line["parent"] == comment
    assert shown(container) == [(website_server.CROWDED, None)]

    model.free.set()
    [_, answer] = container.wait(
        lambda: len(container.replies()) == 2 and container.replies()
    )
    assert answer["responds"] == comment
    assert shown(container) == [(website_server.CROWDED, answer["id"]), (ANSWER, None)]
    container.wait(container.saves_news)


def test_a_visitor_reads_what_the_agent_will_change_before_its_answer(
    container, model, tmp_path
):
    """The agent's message stands on the visitor's comment while its first command runs,
    the answer takes its place, and the message that ends the turn is never shown."""
    model.refusals = 0
    model.go = tmp_path / "go"
    model.free.set()
    comment = container.comment()

    [line] = container.wait(container.replies)
    assert line["parent"] == comment
    assert shown(container) == [(ANNOUNCED, None)]

    model.go.touch()
    container.wait(lambda: container.records("turn_following_ended"))
    [_, answer] = container.wait(
        lambda: len(container.replies()) >= 2 and container.replies()
    )
    assert answer["responds"] == comment
    assert shown(container) == [(ANNOUNCED, answer["id"]), (ANSWER, None)]
    container.wait(container.saves_news)
