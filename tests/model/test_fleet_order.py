"""`packages/fleet/scripts/order.py`: the agent holding Fleet lists the sidebar's
sessions, each with its pages, writes its order of them as the page's `fleet-order`
data, and is woken when what waits on the user changes in a page."""

from __future__ import annotations

import datetime
import importlib.util
import io
import json
from pathlib import Path

import pytest
from interact_support import (
    TOKEN,
    append_carried_log_record,
    leaf,
    neighbour_page,
    page_publisher,
    record_claim,
)
from model_folds import leaf_page

from leaf.base import state as state_model
from leaf.base.state import PLUGIN_ROOT
from leaf.pages import hosting as hosting_model
from leaf_dev.states import fleet_row

SCRIPT = PLUGIN_ROOT / "packages" / "fleet" / "scripts" / "order.py"
CASES = json.loads(
    (Path(__file__).parents[1] / "fixtures" / "fleet-waiting.json").read_text()
)["cases"]
ORIGIN = "http://leaf.test:4000"


@pytest.fixture
def order(monkeypatch):
    monkeypatch.syspath_prepend(str(SCRIPT.parent))
    spec = importlib.util.spec_from_file_location("fleet_order", SCRIPT)
    assert spec is not None and spec.loader is not None
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module


def test_waiting_changed_answers_the_cases_the_widget_answers_too(order):
    for case in CASES:
        assert (
            order.waiting_changed(case["before"], case["after"]) == case["changed"]
        ), case["name"]


def test_the_listing_follows_the_last_order_and_marks_what_changed_since(order):
    rows = [
        fleet_row(ORIGIN, "asks", "Asks", "Claude", 2, 0),
        fleet_row(ORIGIN, "arrived", "Arrived", "Codex", 0, 1),
    ]
    asks = fleet_row(ORIGIN, "asks", "Asks", "Claude", 1, 0)
    waiting = order.session_waiting([asks])
    previous = [
        {
            "session": "session-asks",
            "title": "Asks",
            "why": "Unblocks the push",
            "waiting": waiting,
        },
        {"session": "gone", "title": "Gone", "why": "One click", "waiting": waiting},
    ]
    now = datetime.datetime.now(datetime.UTC)
    listing = order.order_request(order.sessions_of(rows), previous, now)
    assert (
        'Gone since your last order (answered, quiet or ended): "Gone" '
        "(your last reason: One click)." in listing
    )
    assert (
        "[1] (changed) Asks\n    Claude · /Users/max/workspace/aviary.asks\n"
        '    page "Asks"\n' in listing
    )
    assert "    your last reason: Unblocks the push" in listing
    assert "[2] (new) Arrived" in listing
    assert "Order them from scratch" in order.order_request(
        order.sessions_of(rows), None, now
    )


def test_a_session_s_pages_are_one_row_to_rank(order):
    """Fleet's sidebar ranks sessions, so the listing numbers each once, by its name,
    over its pages; what waits in it is read across them, each item by its page, as the
    widget reads it (`entryWaiting`); and a page no session holds is left out."""
    rows = [
        fleet_row(
            ORIGIN, "a", "Launch posts", "Claude", 1, 0, session="p", name="Prose"
        ),
        fleet_row(ORIGIN, "solo", "Solo", "Codex", 0, 0),
        fleet_row(ORIGIN, "b", "Principles", "Claude", 1, 1, session="p"),
        fleet_row(ORIGIN, "copy", "Copy", "Agent", 1, 0, presence="gone"),
    ]
    sessions = order.sessions_of(rows)
    assert [(s["session"], s["title"], len(s["pages"])) for s in sessions] == [
        ("p", "Prose", 2),
        ("session-solo", "Solo", 1),
    ]
    assert order.session_waiting(sessions[0]["pages"]) == {
        "questions": ["a:w:0", "b:w:0"],
        "unread": ["b:m0"],
    }
    listing = order.order_request(sessions, None, datetime.datetime.now(datetime.UTC))
    assert "There are 2 sessions; return all 2." in listing
    # The agent reads a session its harness names nothing by its working directory.
    unnamed = [fleet_row(ORIGIN, key, key, "Codex", 0, 0, session="q") for key in "cd"]
    assert [s["title"] for s in order.sessions_of(unnamed)] == [
        "/Users/max/workspace/aviary.q"
    ]
    assert (
        '[1] Prose\n    Claude · /Users/max/workspace/aviary.p\n    page "Launch'
        in (listing)
    )


def test_a_reply_after_the_user_read_a_thread_wakes_the_holder(
    order, tmp_path, monkeypatch, capsys
):
    """The case an existing thread meets every day: the agent reports, the user reads
    it, and the agent replies in the same thread. The thread's id is unread, read, then
    unread again, so only its newest unread message tells the reply from the report.
    Reading the first of two unread messages first is no arrival, and wakes no one."""
    monkeypatch.chdir(tmp_path)
    fleet = tmp_path / "fleet"
    initialized = leaf("page", "init", "--package", "ui", "--package", "fleet", fleet)
    assert initialized.exit_code == 0, initialized.output
    body = '<lf-fleet id="fleet" source="fleet-order"></lf-fleet>'
    (fleet / "index.html").write_text(leaf_page("Fleet", body, layout="workspace"))
    server = hosting_model.TemporaryPageServer(fleet, token=TOKEN).start()
    monkeypatch.setattr(
        order,
        "fleet_listing",
        lambda _page: (
            {"url": f"{server.origin}/?t={TOKEN}", "claim_session": None},
            [],
        ),
    )

    def run_leaf(*arguments, stdin=None):
        result = leaf(*arguments, input=stdin)
        if result.exit_code != 0:
            raise SystemExit(result.output)
        return result.output

    monkeypatch.setattr(order, "leaf", run_leaf)
    neighbor = state_model.state_home() / "pages" / "neighbor"
    neighbour_page(neighbor, title="Neighbor")
    record_claim(neighbor)

    def say(event):
        append_carried_log_record(neighbor, event)
        page_publisher(neighbor, "fixture-server").refresh()

    agent = {"author": "agent", "agent": "Claude", "session": "s1"}

    def reply(id, text):
        say({"kind": "reply", "id": id, "parent": "t", "text": text, **agent})

    def read(message):
        reading = [{"message": message, "version": message}]
        say({"kind": "read", "author": "user", "messages": reading})

    def changed():
        rows = next(order.pages_listings(f"{server.origin}/?t={TOKEN}"))["pages"]
        return order.changed_rows(order.read_state(fleet)["read"], rows, set())

    try:
        say({"kind": "comment", "id": "t", "text": "Green, nothing to do", **agent})
        reply("r0", "The numbers are below")
        order.cmd_rows(fleet)
        capsys.readouterr()
        # The answer goes in on stdin; a repeated row and one past the listing drop out.
        answer = [{"row": 1, "why": "FYI only"}, {"row": 1, "why": "again"}, {"row": 2}]
        monkeypatch.setattr("sys.stdin", io.StringIO(json.dumps({"order": answer})))
        order.main(["set", str(fleet)])
        assert capsys.readouterr().out == "1. Neighbor | FYI only\n"
        # A blank reason is refused, so the agent hears of it.
        blank = {"order": [{"row": 1, "why": " "}]}
        monkeypatch.setattr("sys.stdin", io.StringIO(json.dumps(blank)))
        with pytest.raises(SystemExit, match="fleet-order"):
            order.main(["set", str(fleet)])
        # The next listing reads the order the page publishes.
        order.cmd_rows(fleet)
        listing = capsys.readouterr().out
        assert "[1] Neighbor\n" in listing
        assert "    your last reason: FYI only" in listing

        read("t")
        assert changed() == []
        read("r0")
        reply("r", "Blocked on you")
        [key] = changed()
        order.cmd_watch(fleet)
        assert capsys.readouterr().out == (
            "What waits on the user changed since your last order:\n"
            '- Neighbor: new messages in "Green, nothing to do · The numbers are below"\n'
        )

        # Once kept, another reply while the thread is still unread counts too.
        order.cmd_keep(fleet)
        assert changed() == []
        reply("r2", "Still blocked")
        assert changed() == [key]
    finally:
        server.close()


def test_watch_skips_the_holders_own_pages_and_a_thread_the_user_read(
    order, tmp_path, monkeypatch, capsys
):
    page = tmp_path / "fleet"
    rows = [
        fleet_row(ORIGIN, "mine", "Mine", "Claude", 1, 0),
        fleet_row(ORIGIN, "read", "Read", "Claude", 0, 0),
        fleet_row(ORIGIN, "asks", "Asks", "Claude", 2, 0),
    ]
    rows[2]["questions"][1]["title"] = "Which column?"
    before = [
        fleet_row(ORIGIN, "mine", "Mine", "Claude", 0, 0),
        fleet_row(ORIGIN, "stopped", "Stopped", "Claude", 1, 0),
        fleet_row(ORIGIN, "read", "Read", "Claude", 0, 1),
        fleet_row(ORIGIN, "asks", "Asks", "Claude", 1, 0),
    ]
    order.write_state(
        page, {"read": {r["page_key"]: order.waiting_on(r) for r in before}}
    )
    # Both held pages restart after the watch starts. One returns at another URL
    # and the other disappears from the serving list.
    pages = [
        {"page_key": key, "url": f"http://leaf.test:{port}", "claim_session": "holder"}
        for key, port in (("fleet", 4000), ("mine", 4001), ("stopped", 4002))
    ]
    monkeypatch.setattr(order, "fleet_listing", lambda _page: (pages[0], pages))
    monkeypatch.setattr(
        order, "pages_listings", lambda _url: iter([{"reading": "r1", "pages": rows}])
    )
    order.cmd_watch(page)
    assert capsys.readouterr().out == (
        "What waits on the user changed since your last order:\n"
        '- Asks: a question asked, "Which column?"\n'
    )
    order.cmd_keep(page)
    assert order.read_state(page)["read"]["asks"] == order.waiting_on(rows[2])
    with pytest.raises(SystemExit, match="Nothing to keep"):
        order.cmd_keep(page)


def test_a_row_out_of_the_listing_wakes_no_one(order, tmp_path, monkeypatch, capsys):
    """A page's server restart, as each in-place Leaf update brings to every page that
    Leaf serves, takes its row out of Fleet's listings until the restarted server lists
    it again, and restarts overlap when one update restarts several pages."""
    page = tmp_path / "fleet"
    a = fleet_row(ORIGIN, "a", "A", "Claude", 1, 0)
    b = fleet_row(ORIGIN, "b", "B", "Codex", 0, 0)
    b_asks = fleet_row(ORIGIN, "b", "B", "Codex", 1, 0)
    b_asks["questions"][0]["title"] = "Which column?"
    order.write_state(
        page, {"read": {row["page_key"]: order.waiting_on(row) for row in (a, b)}}
    )
    fleet = {"page_key": "fleet", "url": ORIGIN, "claim_session": "holder"}
    monkeypatch.setattr(order, "fleet_listing", lambda _page: (fleet, [fleet]))

    def watch(*listings):
        monkeypatch.setattr(
            order,
            "pages_listings",
            lambda _url: iter({"reading": "r", "pages": rows} for rows in listings),
        )
        order.cmd_watch(page)

    with pytest.raises(SystemExit, match="server stopped"):
        watch([a, b], [b], [], [a])
    # A question on B while A is out wakes the holder for B alone, and once the
    # holder keeps the order, A's return with the question it had wakes no one.
    watch([b_asks])
    assert capsys.readouterr().out == (
        "What waits on the user changed since your last order:\n"
        '- B: a question asked, "Which column?"\n'
    )
    order.cmd_keep(page)
    with pytest.raises(SystemExit, match="server stopped"):
        watch([a, b_asks])


def test_a_page_no_session_holds_wakes_no_one(order, tmp_path, monkeypatch, capsys):
    """Fleet's rail keeps a page no session holds in a band below every held page with
    something waiting or running, so a question there, as on an agent's test copy of
    its page, moves no row above it. Once a session holds the page, the question wakes
    the holder, even after a wake for another row that the holder kept."""
    page = tmp_path / "fleet"
    copy = fleet_row(ORIGIN, "copy", "Launch", "Agent", 0, 0)
    copy_asks = fleet_row(ORIGIN, "copy", "Launch", "Agent", 2, 0, presence="gone")
    held_asks = fleet_row(ORIGIN, "copy", "Launch", "Agent", 2, 0)
    other = fleet_row(ORIGIN, "other", "Other", "Codex", 0, 0)
    other_asks = fleet_row(ORIGIN, "other", "Other", "Codex", 1, 0)
    order.write_state(
        page,
        {"read": {row["page_key"]: order.waiting_on(row) for row in (copy, other)}},
    )
    fleet = {"page_key": "fleet", "url": ORIGIN, "claim_session": "holder"}
    monkeypatch.setattr(order, "fleet_listing", lambda _page: (fleet, [fleet]))

    def watch(*listings):
        monkeypatch.setattr(
            order,
            "pages_listings",
            lambda _url: iter({"reading": "r", "pages": rows} for rows in listings),
        )
        order.cmd_watch(page)

    with pytest.raises(SystemExit, match="server stopped"):
        watch([copy_asks, other])
    watch([copy_asks, other_asks])
    assert capsys.readouterr().out == (
        "What waits on the user changed since your last order:\n"
        '- Other: a question asked, "untitled"\n'
    )
    order.cmd_keep(page)
    watch([copy_asks, other_asks], [held_asks, other_asks])
    assert capsys.readouterr().out == (
        "What waits on the user changed since your last order:\n"
        '- Launch: a question asked, "untitled"; a question asked, "untitled"\n'
    )
