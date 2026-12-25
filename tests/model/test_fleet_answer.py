"""`packages/fleet/scripts/answer.py`: the agent holding Fleet answers a request in a
thread it opens, and says how the request stands, as the page's `fleet-answers`
data."""

from __future__ import annotations

import importlib.util
import json
import threading

import pytest
from interact_support import STATED_TIMEOUT, lock_contention

from leaf.base.state import PLUGIN_ROOT

SCRIPTS = PLUGIN_ROOT / "packages" / "fleet" / "scripts"
LOG = [
    {"id": "a1", "kind": "action", "verb": "launch", "detail": {"request": "r1"}},
    {"id": "a2", "kind": "action", "verb": "close", "detail": {"request": "r2"}},
    {"id": "a4", "kind": "action", "verb": "park", "detail": {"parked": {}}},
    {"id": "a5", "kind": "comment", "text": "Looks good"},
]


@pytest.fixture
def script(monkeypatch):
    monkeypatch.syspath_prepend(str(SCRIPTS))
    spec = importlib.util.spec_from_file_location("fleet_answer", SCRIPTS / "answer.py")
    assert spec is not None and spec.loader is not None
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module


@pytest.fixture
def answer(monkeypatch, tmp_path, script):
    """Runs the script over a page holding `LOG`, and gives the data it left and the
    threads it opened."""
    sources: dict = {}
    opened: list = []

    def leaf(*arguments, stdin=""):
        if arguments[:2] == ("page", "events"):
            return "".join(json.dumps(event) + "\n" for event in LOG)
        if arguments[:3] == ("thread", "create", str(tmp_path)):
            opened.append(arguments[3:])
            return json.dumps({"id": f"t{len(opened)}"})
        assert arguments == ("data", "set", str(tmp_path), "fleet-answers")
        sources["fleet-answers"] = {"value": json.loads(stdin)}
        return ""

    monkeypatch.setattr(script, "leaf", leaf)
    monkeypatch.setattr(script, "fleet_listing", lambda _page: ({"url": "u"}, []))
    monkeypatch.setattr(script, "fetch", lambda _u, _p: {"data": {"sources": sources}})

    def run(*arguments):
        script.main([str(tmp_path), *arguments])
        return sources["fleet-answers"]["value"]["answers"], opened

    return run


def test_the_first_answer_opens_a_thread_and_later_ones_change_the_words(answer):
    asks = ("--title", "Bench flake", "--text", "Trust ~/work?", "--question")
    answer("a1", "Couldn't start: folder untrusted", "--failed", *asks)
    answers, opened = answer(
        "a2", "Closed", "--title", "Survey", "--text", "Closed it."
    )
    assert opened == [asks, ("--title", "Survey", "--text", "Closed it.")]
    closed = {"thread": "t2", "line": "Closed", "failed": False}
    untrusted = "Couldn't start: folder untrusted"
    assert answers == {
        "r1": {"thread": "t1", "line": untrusted, "failed": True},
        "r2": closed,
    }

    started = "Started · Claude Code in leaf"
    answers, opened = answer("a1", started)
    assert len(opened) == 2
    assert answers == {
        "r1": {"thread": "t1", "line": started, "failed": False},
        "r2": closed,
    }


def test_an_answer_the_row_could_not_show_is_refused(answer, capsys):
    message = ("--title", "Bench flake", "--text", "Started it.")

    def refused(*arguments):
        with pytest.raises(SystemExit):
            answer(*arguments)
        return capsys.readouterr().err

    for action in ("a3", "a4", "a5"):
        assert f"no request {action}" in refused(action, "Started", *message)
    assert "needs --title and --text" in refused("a1", "Started")
    answer("a1", "Started", *message)
    assert "thread t1 holds this request's answer" in refused("a1", "Closed", *message)


def test_answers_given_at_once_each_stand(answer, script, monkeypatch, tmp_path):
    """The second starts while the first is opening its thread, and waits its turn."""
    message = ("--title", "Survey", "--text", "Closed it.")
    second = threading.Thread(target=answer, args=("a2", "Closed", *message))
    waiting = lock_contention(
        monkeypatch, script.state_file(tmp_path).with_suffix(".answers-lock")
    )
    create = script.leaf

    def leaf(*arguments, **options):
        if arguments[0] == "thread" and second.ident is None:
            second.start()
            assert waiting.wait(STATED_TIMEOUT), "the second never waited its turn"
        return create(*arguments, **options)

    monkeypatch.setattr(script, "leaf", leaf)
    answer("a1", "Started", "--title", "Bench flake", "--text", "Started it.")
    second.join(STATED_TIMEOUT)
    answers, _ = answer("a1", "Started")
    assert {request: held["line"] for request, held in answers.items()} == {
        "r1": "Started",
        "r2": "Closed",
    }
