"""`packages/fleet/scripts/order.py`: the agent holding Fleet lists the sidebar's rows,
writes its order as the page's `fleet-order` data, and is woken when what waits on the
user changes in a row."""

from __future__ import annotations

import importlib.util
import json
from pathlib import Path

import pytest
from interact_support import leaf
from model_folds import leaf_page

from leaf.base.state import PLUGIN_ROOT
from leaf.source import data as data_model

SCRIPT = PLUGIN_ROOT / "packages" / "fleet" / "scripts" / "order.py"
CASES = json.loads(
    (Path(__file__).parents[1] / "fixtures" / "fleet-waiting.json").read_text()
)["cases"]


@pytest.fixture
def order():
    spec = importlib.util.spec_from_file_location("fleet_order", SCRIPT)
    assert spec is not None and spec.loader is not None
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module


def row(key: str, *, asks=(), unread=(), **activity) -> dict:
    """A row as the Fleet server's `/api/pages` serves it."""
    return {
        "page_key": key,
        "url": f"http://leaf.test:4100{len(key)}/{key}?t=key",
        "title": key.upper(),
        "session_cwd": f"/work/{key}",
        "agent": "Claude",
        "activity": {
            "presence": "here",
            "state": "done",
            "reason": None,
            "next_actor": None,
            "detail": "",
            "ts": None,
            **activity,
        },
        "on_user_items": [
            {
                "id": id,
                "kind": "widget",
                "title": f"Q {id}",
                "target": None,
                "thread": None,
            }
            for id in asks
        ],
        "threads": {"open": len(unread), "unread": len(unread)},
        "unread_threads": [{"id": id, "title": f"T {id}"} for id in unread],
    }


def serve(monkeypatch, order, page: Path, rows: list[dict], own=()) -> None:
    """Fleet at `page`, held by session `holder`, which also holds the pages of `own`."""
    entry = {
        "page": str(page),
        "url": "http://leaf.test:4000/?t=key",
        "claim_session": "holder",
    }
    held = [
        {"page": f"/pages/{r['page_key']}", "url": r["url"], "claim_session": "holder"}
        for r in rows
        if r["page_key"] in own
    ]
    monkeypatch.setattr(order, "fleet_listing", lambda _page: (entry, [entry, *held]))
    monkeypatch.setattr(order, "fetch_rows", lambda _url: rows)


def test_waiting_changed_answers_the_cases_the_widget_answers_too(order):
    for case in CASES:
        assert (
            order.waiting_changed(case["before"], case["after"]) == case["changed"]
        ), case["name"]


def test_rows_and_set_write_the_order_as_page_data_and_mark_what_changed_since(
    order, tmp_path, monkeypatch, capsys
):
    monkeypatch.chdir(tmp_path)
    page = tmp_path / "fleet"
    initialized = leaf("page", "init", "--package", "ui", "--package", "fleet", page)
    assert initialized.exit_code == 0, initialized.output
    body = '<lf-fleet id="fleet" source="fleet-order"></lf-fleet>'
    (page / "index.html").write_text(leaf_page("Fleet", body, layout="workspace"))

    def run_leaf(*arguments, stdin=None):
        result = leaf(*arguments, input=stdin)
        assert result.exit_code == 0, result.output
        return result.output

    monkeypatch.setattr(order, "leaf", run_leaf)
    serve(
        monkeypatch,
        order,
        page,
        [row("a", asks=["w:1"]), row("b", unread=["t1"]), row("c")],
    )
    order.cmd_rows(page)
    listing = capsys.readouterr().out
    assert "Order them from scratch" in listing
    assert (
        '[1] A\n    Claude · /work/a\n    agent: idle\n    waiting on the user: "Q w:1"'
        in listing
    )

    # A repeated row keeps its first place, and a number outside the listing is skipped.
    answer = tmp_path / "answer.json"
    answer.write_text(
        json.dumps(
            {
                "order": [
                    {"row": 2, "why": "B first"},
                    {"row": 1, "why": "A next"},
                    {"row": 2, "why": "again"},
                    {"row": 9, "why": "no such row"},
                ]
            }
        )
    )
    order.cmd_set(page, str(answer))
    assert capsys.readouterr().out.splitlines() == [
        "1. B | B first",
        "2. A | A next",
        "Left out, so Fleet puts them after the ranked rows: C",
    ]
    stored = json.loads(
        data_model.PUBLICATION.file(
            data_model.source_file(page, "fleet-order")
        ).read_text()
    )
    assert stored["value"] == {
        "order": [
            {
                "page_key": "b",
                "title": "B",
                "waiting": {"on_user": [], "unread": ["t1"]},
                "why": "B first",
            },
            {
                "page_key": "a",
                "title": "A",
                "waiting": {"on_user": ["w:1"], "unread": []},
                "why": "A next",
            },
        ]
    }

    # `a` gains a question, `b` leaves, `d` arrives; the listing follows the last order.
    serve(monkeypatch, order, page, [row("a", asks=["w:1", "w:2"]), row("c"), row("d")])
    order.cmd_rows(page)
    listing = capsys.readouterr().out
    assert (
        'Gone since your last order (answered, quiet or closed): "B" (your last reason: B first).'
        in listing
    )
    assert "[1] (changed) A" in listing
    assert "    your last reason: A next" in listing
    assert "[2] (new) C" in listing
    assert "[3] (new) D" in listing


def test_watch_wakes_on_what_waits_on_the_user_and_keep_acknowledges_it(
    order, tmp_path, monkeypatch, capsys
):
    page = tmp_path / "fleet"
    order.write_state(
        page,
        {
            "read": {
                "mine": {"on_user": [], "unread": []},
                "read-thread": {"on_user": [], "unread": ["t1"]},
                "asks": {"on_user": ["w:1"], "unread": []},
            }
        },
    )
    rows = [
        # The holder's own page gaining a question, and the user reading a thread, wake
        # no one; a question asked in another row does.
        row("mine", asks=["w:9"]),
        row("read-thread"),
        row("asks", asks=["w:1", "w:2"]),
    ]
    serve(monkeypatch, order, page, rows, own={"mine"})
    order.cmd_watch(page)
    assert capsys.readouterr().out == "What waits on the user changed in: ASKS\n"

    order.cmd_keep(page)
    read = order.read_state(page)["read"]
    assert order.changed_rows(read, rows, own=set()) == []
    with pytest.raises(SystemExit, match="Nothing to keep"):
        order.cmd_keep(page)
