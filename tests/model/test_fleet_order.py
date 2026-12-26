"""`packages/fleet/scripts/order.ts`: the agent holding Fleet lists the sidebar's
sessions, each with its pages, writes its order of them as the page's `fleet-order`
data, and is woken when what waits on the user changes in a page."""

from __future__ import annotations

import json
import os
import subprocess
import sys
from http.server import ThreadingHTTPServer

import pytest
from fleet_support import BUN, SCRIPTS, FleetPage
from interact_support import (
    TOKEN,
    append_carried_log_record,
    leaf,
    neighbour_page,
    page_publisher,
    read_page_data,
    record_claim,
    running_http_server,
)
from model_folds import leaf_page

from leaf.base import state as state_model
from leaf.pages import hosting as hosting_model
from leaf_dev.states import fleet_row

ORIGIN = "http://leaf.test:4000"
CHANGED = "What waits on the user changed since your last order:\n"


@pytest.fixture
def fleet(tmp_path):
    page = FleetPage(tmp_path / "fleet")
    server = ThreadingHTTPServer(("127.0.0.1", 0), page.handler)
    with running_http_server(server):
        page.port = server.server_address[1]
        page.serve(page.port)
        yield page


def order(fleet: FleetPage, command: str, *listings, stdin: str = "") -> str:
    """What `order.ts` prints as the page's news gives `listings` in turn."""
    fleet.listings = list(listings)
    result = fleet.run("order.ts", command, str(fleet.directory), stdin=stdin)
    assert (result.returncode, result.stderr) == (0, "")
    return result.stdout


def refused(fleet: FleetPage, command: str, *listings) -> str:
    fleet.listings = list(listings)
    result = fleet.run("order.ts", command, str(fleet.directory))
    assert (result.returncode, result.stdout) == (1, "")
    return result.stderr


def ranked(*numbers: int) -> str:
    """The answer that ranks the sessions so numbered in the last listing."""
    return json.dumps({"order": [{"row": n, "why": f"Reason {n}"} for n in numbers]})


def settle_order(fleet: FleetPage, rows: list[dict]) -> None:
    """Have the agent read `rows` and order them as listed."""
    order(fleet, "rows", rows)
    order(fleet, "set", stdin=ranked(*range(1, len(rows) + 1)))


def test_the_listing_follows_the_last_order_and_marks_what_changed_since(fleet):
    asks = fleet_row(ORIGIN, "asks", "Asks", "Claude", 1, 0)
    gone = fleet_row(ORIGIN, "gone", "Gone", "Claude", 1, 0)
    still = fleet_row(ORIGIN, "still", "Still", "Codex", 0, 2)
    first = order(fleet, "rows", [gone, still, asks])
    assert "Order them from scratch" in first
    assert "(new)" not in first and "last reason" not in first
    assert order(fleet, "set", stdin=ranked(3, 1, 2)).splitlines() == [
        "1. Asks | Reason 3",
        "2. Gone | Reason 1",
        "3. Still | Reason 2",
    ]

    rows = [
        fleet_row(ORIGIN, "arrived", "Arrived", "Codex", 0, 1),
        # Reading a thread is no change.
        fleet_row(ORIGIN, "still", "Still", "Codex", 0, 1),
        fleet_row(ORIGIN, "asks", "Asks", "Claude", 2, 0, state="running"),
    ]
    listing = order(fleet, "rows", rows)

    assert (
        'Gone since your last order (answered, quiet or ended): "Gone" '
        "(your last reason: Reason 1)." in listing
    )
    assert (
        "[1] (changed) Asks\n"
        "    Claude · /Users/max/workspace/aviary.asks\n"
        '    page "Asks"\n'
        "      agent: working (last activity 1h ago)\n"
        '      waiting on the user: "untitled"; "untitled"\n'
        "    your last reason: Reason 3\n"
        "[2] Still\n" in listing
    )
    assert "[3] (new) Arrived" in listing
    assert '      unread threads: "t0"\n' in listing


def test_a_session_s_pages_are_one_row_to_rank(fleet):
    """Fleet's sidebar ranks sessions, so the listing numbers each once, by its name,
    over its pages; what waits in it is read across them, each item by its page; and a
    page no session holds is left out."""
    rows = [
        fleet_row(
            ORIGIN, "a", "Launch posts", "Claude", 1, 0, session="p", name="Prose"
        ),
        fleet_row(ORIGIN, "solo", "Solo", "Codex", 0, 0),
        fleet_row(ORIGIN, "b", "Principles", "Claude", 1, 1, session="p"),
        fleet_row(ORIGIN, "copy", "Copy", "Agent", 1, 0, presence="gone"),
        # The agent reads a session its harness names nothing by its working directory.
        *(fleet_row(ORIGIN, key, key, "Codex", 0, 0, session="q") for key in "cd"),
    ]
    listing = order(fleet, "rows", rows)
    assert "There are 3 sessions; return all 3." in listing
    assert (
        '[1] Prose\n    Claude · /Users/max/workspace/aviary.p\n    page "Launch'
        in listing
    )
    assert '    page "Principles"\n' in listing
    assert "[2] Solo\n" in listing
    assert "[3] /Users/max/workspace/aviary.q\n" in listing

    # A repeated row and one past the listing drop out, and a session left out is named.
    assert order(fleet, "set", stdin=ranked(1, 1, 3, 4, 0)) == (
        "1. Prose | Reason 1\n"
        "2. /Users/max/workspace/aviary.q | Reason 3\n"
        "Left out, so Fleet puts them after the ranked sessions: Solo\n"
    )
    [prose, _] = fleet.sources["fleet-order"]["value"]["order"]
    assert prose == {
        "session": "p",
        "title": "Prose",
        "why": "Reason 1",
        "waiting": {"questions": ["a:w:0", "b:w:0"], "unread": ["b:m0"]},
    }


def test_a_reply_after_the_user_read_a_thread_wakes_the_holder(tmp_path, monkeypatch):
    """The case an existing thread meets every day: the agent reports, the user reads
    it, and the agent replies in the same thread. The thread's id is unread, read, then
    unread again, so only its newest unread message tells the reply from the report.
    The page, its server and `leaf` are Leaf's own."""
    monkeypatch.chdir(tmp_path)
    fleet = tmp_path / "fleet"
    initialized = leaf("page", "init", "--package", "ui", "--package", "fleet", fleet)
    assert initialized.exit_code == 0, initialized.output
    body = '<lf-fleet id="fleet" source="fleet-order"></lf-fleet>'
    (fleet / "index.html").write_text(leaf_page("Fleet", body, layout="workspace"))
    server = hosting_model.TemporaryPageServer(fleet, token=TOKEN).start()
    url = f"{server.origin}/?t={TOKEN}"
    # `leaf page list` doesn't list a server the test runs in its own process.
    listed = {"page": str(fleet), "url": url, "claim_session": None}
    door = tmp_path / "leaf"
    door.write_text(
        f"#!{sys.executable}\nimport os, sys\n"
        "if sys.argv[1:3] == ['page', 'list']:\n"
        f"    print({json.dumps({'pages': [listed]})!r})\n"
        "else:\n"
        f"    os.execv({str(state_model.launcher())!r}, ['leaf', *sys.argv[1:]])\n",
        encoding="utf-8",
    )
    door.chmod(0o755)
    neighbor = state_model.state_home() / "pages" / "neighbor"
    neighbour_page(neighbor, title="Neighbor")
    record_claim(neighbor)

    def run(command, stdin=""):
        return subprocess.run(
            [*BUN, str(SCRIPTS / "order.ts"), command, str(fleet)],
            env={**os.environ, "LEAF_BIN": str(door)},
            input=stdin,
            capture_output=True,
            text=True,
            check=False,
        )

    def said(command, stdin=""):
        result = run(command, stdin)
        assert result.returncode == 0, result.stderr
        return result.stdout

    def say(event):
        append_carried_log_record(neighbor, event)
        page_publisher(neighbor, "fixture-server").refresh()

    agent = {"author": "agent", "agent": "Claude", "session": "s1"}

    def reply(id, text):
        say({"kind": "reply", "id": id, "parent": "t", "text": text, **agent})

    def read(message):
        reading = [{"message": message, "version": message}]
        say({"kind": "read", "author": "user", "messages": reading})

    try:
        say({"kind": "comment", "id": "t", "text": "Green, nothing to do", **agent})
        reply("r0", "The numbers are below")
        said("rows")
        answer = json.dumps({"order": [{"row": 1, "why": "FYI only"}]})
        assert said("set", answer) == "1. Neighbor | FYI only\n"
        # A blank reason is refused, so the agent hears of it.
        blank = run("set", json.dumps({"order": [{"row": 1, "why": " "}]}))
        assert blank.returncode == 1 and "fleet-order" in blank.stderr
        # The next listing reads the order the page publishes.
        listing = said("rows")
        assert "[1] Neighbor\n" in listing
        assert "    your last reason: FYI only" in listing

        read("t")
        read("r0")
        reply("r", "Blocked on you")
        woken = CHANGED + '- Neighbor: new messages in "an untitled thread"\n'
        assert said("watch") == woken

        # Once kept, another reply while the thread is still unread counts too.
        said("keep")
        reply("r2", "Still blocked")
        assert said("watch") == woken
    finally:
        server.close()


def test_leaf_stores_what_a_script_hands_it_over_a_socket(tmp_path):
    """Bun hands a child its input as a socket on macOS, and on Linux with memory files
    off, and Leaf reads a socket only where the command names its stdin. The scripts'
    `setData` and `leaf` are the real ones."""
    page = tmp_path / "fleet"
    initialized = leaf("page", "init", "--package", "ui", "--package", "fleet", page)
    assert initialized.exit_code == 0, initialized.output
    body = '<lf-fleet id="fleet" source="fleet-order"></lf-fleet>'
    (page / "index.html").write_text(leaf_page("Fleet", body, layout="workspace"))
    value = {"order": []}
    script = f"""
import {{ setData }} from {json.dumps(str(SCRIPTS / "lib/harnesses.ts"))};
const probe = 'console.log(require("node:fs").fstatSync(0).isSocket())';
const given = Bun.spawnSync([process.execPath, "-e", probe], {{ stdin: Buffer.from("x") }});
await Bun.write(Bun.stdout, given.stdout);
setData({json.dumps(str(page))}, "fleet-order", {json.dumps(json.dumps(value))});
"""
    stored = subprocess.run(
        [*BUN, "-e", script],
        env={
            **os.environ,
            "LEAF_BIN": str(state_model.launcher()),
            "BUN_FEATURE_FLAG_DISABLE_MEMFD": "1",
        },
        capture_output=True,
        text=True,
        check=False,
    )
    assert (stored.returncode, stored.stdout) == (0, "true\n"), stored.stderr
    assert read_page_data(page)["sources"]["fleet-order"]["value"] == value


def test_watch_skips_the_holders_own_pages_and_a_thread_the_user_read(fleet):
    settle_order(
        fleet,
        [
            fleet_row(ORIGIN, "mine", "Mine", "Claude", 0, 0),
            fleet_row(ORIGIN, "stopped", "Stopped", "Claude", 1, 0),
            fleet_row(ORIGIN, "read", "Read", "Claude", 0, 1),
            fleet_row(ORIGIN, "asks", "Asks", "Claude", 1, 0),
        ],
    )
    # The holder has two more pages, and both restart after the watch starts. One
    # returns at another URL and the other disappears from the serving list.
    fleet.serve(
        fleet.port,
        *({"page_key": key, "claim_session": "holder"} for key in ("mine", "stopped")),
        {"page_key": "asks", "claim_session": "session-asks"},
    )
    rows = [
        fleet_row(ORIGIN, "mine", "Mine", "Claude", 1, 0),
        fleet_row(ORIGIN, "read", "Read", "Claude", 0, 0),
        fleet_row(ORIGIN, "asks", "Asks", "Claude", 2, 0),
    ]
    rows[2]["questions"][1]["title"] = "Which column?"
    woken = CHANGED + '- Asks: a question asked, "Which column?"\n'
    assert order(fleet, "watch", rows) == woken
    order(fleet, "keep")
    assert "Nothing to keep" in refused(fleet, "keep")
    # What the holder kept is what it has read.
    assert "server stopped" in refused(fleet, "watch", rows)
    answered = [fleet_row(ORIGIN, "asks", "Asks", "Claude", 0, 0)]
    assert order(fleet, "watch", rows, answered) == (
        CHANGED + "- Asks: 2 questions answered\n"
    )


def test_a_row_out_of_the_listing_wakes_no_one(fleet):
    """A page's server restart, as each in-place Leaf update brings to every page that
    Leaf serves, takes its row out of Fleet's listings until the restarted server lists
    it again, and restarts overlap when one update restarts several pages."""
    a = fleet_row(ORIGIN, "a", "A", "Claude", 1, 0)
    b = fleet_row(ORIGIN, "b", "B", "Codex", 0, 0)
    b_asks = fleet_row(ORIGIN, "b", "B", "Codex", 1, 0)
    b_asks["questions"][0]["title"] = "Which column?"
    settle_order(fleet, [a, b])

    assert "server stopped" in refused(fleet, "watch", [a, b], [b], [], [a])
    # A question on B while A is out wakes the holder for B alone, and once the
    # holder keeps the order, A's return with the question it had wakes no one.
    assert order(fleet, "watch", [b_asks]) == (
        CHANGED + '- B: a question asked, "Which column?"\n'
    )
    order(fleet, "keep")
    assert "server stopped" in refused(fleet, "watch", [a, b_asks])


def test_a_page_no_session_holds_wakes_no_one(fleet):
    """Fleet's rail keeps a page no session holds in a band below every held page with
    something waiting or running, so a question there, as on an agent's test copy of
    its page, moves no row above it. Once a session holds the page, the question wakes
    the holder, even after a wake for another row that the holder kept."""
    copy = fleet_row(ORIGIN, "copy", "Launch", "Agent", 0, 0)
    copy_asks = fleet_row(ORIGIN, "copy", "Launch", "Agent", 2, 0, presence="gone")
    held_asks = fleet_row(ORIGIN, "copy", "Launch", "Agent", 2, 0)
    other = fleet_row(ORIGIN, "other", "Other", "Codex", 0, 0)
    other_asks = fleet_row(ORIGIN, "other", "Other", "Codex", 1, 0)
    settle_order(fleet, [copy, other])

    assert "server stopped" in refused(fleet, "watch", [copy_asks, other])
    assert order(fleet, "watch", [copy_asks, other_asks]) == (
        CHANGED + '- Other: a question asked, "untitled"\n'
    )
    order(fleet, "keep")
    assert order(fleet, "watch", [copy_asks, other_asks], [held_asks, other_asks]) == (
        CHANGED
        + '- Launch: a question asked, "untitled"; a question asked, "untitled"\n'
    )
