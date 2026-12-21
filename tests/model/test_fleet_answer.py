"""`packages/fleet/scripts/answer.py`: the agent holding Fleet records which thread
answers a launch or End session request and how the request stands, as the page's
`fleet-answers` data."""

from __future__ import annotations

import importlib.util
import json
import sys

import pytest

from leaf.base.state import PLUGIN_ROOT

SCRIPTS = PLUGIN_ROOT / "packages" / "fleet" / "scripts"
LOG = [
    {"id": "a1", "kind": "action", "verb": "launch", "detail": {"request": "r1"}},
    {"id": "a2", "kind": "action", "verb": "end", "detail": {"request": "r2"}},
    {"id": "t1", "kind": "comment"},
    {"id": "t2", "kind": "comment"},
]


@pytest.fixture
def answer(monkeypatch, tmp_path):
    """Runs the script over a page holding `LOG`, and gives the data it left."""
    monkeypatch.syspath_prepend(str(SCRIPTS))
    spec = importlib.util.spec_from_file_location("fleet_answer", SCRIPTS / "answer.py")
    assert spec is not None and spec.loader is not None
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    sources: dict = {}

    def leaf(*arguments, stdin=""):
        if arguments[:2] == ("page", "events"):
            return "".join(json.dumps(event) + "\n" for event in LOG)
        assert arguments == ("data", "set", str(tmp_path), "fleet-answers")
        sources["fleet-answers"] = {"value": json.loads(stdin)}
        return ""

    monkeypatch.setattr(module, "leaf", leaf)
    monkeypatch.setattr(module, "fleet_listing", lambda _page: ({"url": "u"}, []))
    monkeypatch.setattr(module, "fetch", lambda _u, _p: {"data": {"sources": sources}})

    def run(*arguments):
        monkeypatch.setattr(sys, "argv", ["answer.py", str(tmp_path), *arguments])
        module.main()
        return sources["fleet-answers"]["value"]["answers"]

    return run


def test_a_later_answer_replaces_its_request_s_and_keeps_the_others(answer):
    answer("a1", "t1", "Couldn't start: folder untrusted", "--failed")
    ended = {"thread": "t2", "line": "Ended", "failed": False}
    assert answer("a2", "t2", "Ended") == {
        "r1": {
            "thread": "t1",
            "line": "Couldn't start: folder untrusted",
            "failed": True,
        },
        "r2": ended,
    }
    started = "Started · Claude Code in leaf"
    assert answer("a1", "t1", started) == {
        "r1": {"thread": "t1", "line": started, "failed": False},
        "r2": ended,
    }


def test_an_id_the_page_lacks_is_refused(answer):
    with pytest.raises(SystemExit, match="no launch or end action t1"):
        answer("t1", "t1", "Ended")
    with pytest.raises(SystemExit, match="no thread a1"):
        answer("a1", "a1", "Ended")
