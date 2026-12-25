"""`packages/fleet/scripts/answer.ts`: the agent holding Fleet answers a request in a
thread it opens, and says how the request stands, as the page's `fleet-answers`
data."""

from __future__ import annotations

import json
import subprocess
from http.server import ThreadingHTTPServer

import pytest
from fleet_support import FleetPage
from interact_support import STATED_TIMEOUT, running_http_server

LOG = [
    {"id": "a1", "kind": "action", "verb": "launch", "detail": {"request": "r1"}},
    {"id": "a2", "kind": "action", "verb": "close", "detail": {"request": "r2"}},
    {"id": "a4", "kind": "action", "verb": "park", "detail": {"parked": {}}},
    {"id": "a5", "kind": "comment", "text": "Looks good"},
]


@pytest.fixture
def fleet(tmp_path):
    """A served Fleet page whose log is `LOG`."""
    page = FleetPage(tmp_path / "fleet")
    log = "".join(json.dumps(event) + "\n" for event in LOG)
    (page.beside / "events.jsonl").write_text(log, encoding="utf-8")
    server = ThreadingHTTPServer(("127.0.0.1", 0), page.handler)
    with running_http_server(server):
        page.serve(server.server_address[1])
        yield page


def answers(fleet: FleetPage) -> dict:
    return fleet.sources["fleet-answers"]["value"]["answers"]


def opened(fleet: FleetPage) -> list[list[str]]:
    return [call[3:] for call in fleet.calls() if call[:2] == ["thread", "create"]]


def test_the_first_answer_opens_a_thread_and_later_ones_change_the_words(fleet):
    def answer(*arguments):
        result = fleet.run("answer.ts", str(fleet.directory), *arguments)
        assert result.returncode == 0, result.stderr
        return result.stdout

    asks = ["--title", "Bench flake", "--text", "Trust ~/work?", "--question"]
    untrusted = "Couldn't start: folder untrusted"
    assert answer("a1", untrusted, "--failed", *asks) == "t1\n"
    assert answer("a2", "Closed", "--title", "Survey", "--text", "Closed it.") == "t2\n"
    assert opened(fleet) == [asks, ["--title", "Survey", "--text", "Closed it."]]
    closed = {"thread": "t2", "line": "Closed", "failed": False}
    assert answers(fleet) == {
        "r1": {"thread": "t1", "line": untrusted, "failed": True},
        "r2": closed,
    }

    started = "Started · Claude Code in leaf"
    assert answer("a1", started) == "t1\n"
    assert len(opened(fleet)) == 2
    assert answers(fleet) == {
        "r1": {"thread": "t1", "line": started, "failed": False},
        "r2": closed,
    }


def test_an_answer_the_row_could_not_show_is_refused(fleet):
    message = ("--title", "Bench flake", "--text", "Started it.")

    def refused(*arguments):
        result = fleet.run("answer.ts", str(fleet.directory), *arguments)
        assert (result.returncode, result.stdout) == (2, "")
        return result.stderr

    for action in ("a3", "a4", "a5"):
        assert f"no request {action}" in refused(action, "Started", *message)
    assert "needs --title and --text" in refused("a1", "Started")
    assert "--fail" in refused("a1", "Started", "--fail", *message)
    assert "3 arguments" in refused("a1", *message)
    assert opened(fleet) == []
    first = fleet.run("answer.ts", str(fleet.directory), "a1", "Started", *message)
    assert first.returncode == 0, first.stderr
    assert "thread t1 holds this request's answer" in refused("a1", "Closed", *message)


def test_answers_given_at_once_each_stand(fleet):
    """Each takes its turn to read the answers, open its thread and write them back. The
    `leaf` here holds the first thread open while the other answer has time to read."""
    (fleet.beside / "together").touch()
    running = [
        subprocess.Popen(
            fleet.command(
                "answer.ts",
                *(str(fleet.directory), action, line),
                *("--title", line, "--text", "Done."),
            ),
            env=fleet.env(),
        )
        for action, line in (("a1", "Started"), ("a2", "Closed"))
    ]
    assert [each.wait(STATED_TIMEOUT) for each in running] == [0, 0]
    assert {request: held["line"] for request, held in answers(fleet).items()} == {
        "r1": "Started",
        "r2": "Closed",
    }
