"""W2: a comment a save moved, then the page exported, the comment taken back, the state
read. Also a reply that places its own thread while its revision drops the words."""

import json

from common import cli, fresh, html

from leaf.base.event_reader import read_events
from leaf.records.event_contracts import append_admitted
from leaf.records.revisioning import activate_source
from leaf.records.transaction import PageTransaction
from leaf.serving.served_state.service import LivePage, PageStateService

page = fresh("moved")


def said(event):
    with PageTransaction(page) as opened:
        return append_admitted(opened, event)[0]


def anchors():
    state = PageStateService(page, source=LivePage(page)).page_state()
    view = state["browser"]["views"][str(state["active"]["revision"])]
    return {thread["id"]: thread["anchor"] for thread in view["thread"]["threads"]}


(page / "index.html").write_text(
    html("<p id='p'>Alpha words.</p><p id='q'>Other words.</p>")
)
assert activate_source(page).created
first = said(
    {
        "kind": "comment",
        "author": "user",
        "revision": 1,
        "text": "Why?",
        "anchor": {"element": "p", "quote": "Alpha"},
    }
)
second = said(
    {
        "kind": "comment",
        "author": "user",
        "revision": 1,
        "text": "And?",
        "anchor": {"element": "q", "quote": "Other"},
    }
)
(page / "index.html").write_text(
    html("<p id='p'>Beta words.</p><p id='q'>Other words.</p>")
)
assert activate_source(page).created
print(
    "after the save:",
    anchors()[first["id"]],
    "| moved:",
    read_events(page)[-1].get("moved") == {first["id"]: {"element": "p"}},
)
out = page.parent / "out.html"
done = cli("page", "export", page, "--draft", "--runtime", "--out", out)
print(
    "export:",
    done.returncode,
    done.stderr.strip()[-200:],
    "| holds a comment's words:",
    "Why?" in out.read_text() if out.exists() else None,
)
print("state command:", cli("page", "state", page).returncode)
said({"kind": "undo", "author": "user", "undoes": first["id"]})
print("after the undo:", list(anchors()) == [second["id"]])

(page / "index.html").write_text(
    html("<p id='p'>Beta words.</p><p id='q'>Changed words.</p>")
)
done = cli(
    "thread", "reply", page, second["id"], "--element", "p", "--text", "Moved this up."
)
print("reply:", done.returncode, done.stderr.strip()[-300:])
event = next(e for e in reversed(read_events(page)) if e["kind"] == "reply")
print(
    "the reply's own place wins:",
    anchors()[second["id"]],
    "| revision",
    event.get("activation", "")[:3],
    "| moved",
    event.get("moved"),
)
print(json.dumps([e["kind"] for e in read_events(page)]))
