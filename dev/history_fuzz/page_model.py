"""What should be true of a page, worked out from what the author saved and what each
side did, by the statements in `src/leaf/events.md` and `src/leaf/page-storage.md`.
It shares no code with Leaf's own readings."""

import difflib
import hashlib
import re
from copy import deepcopy
from html import escape
from typing import Any

PICTURES = [
    f'<svg xmlns="http://www.w3.org/2000/svg" width="{n}0" height="9"/>'.encode()
    for n in range(1, 4)
]
WORDS = "amber basil cedar delta ember fjord grove hazel".split()


# The file a diff compares the page's against.
PATH = "app.py"
BASE = [
    "import os",
    "def first(row):",
    "    if not row:",
    "        return None",
    "    return row.id",
    "def second(row):",
    "    return None",
    "def third(row):",
    "        return None",
    "    return row.total",
    "def fourth(row):",
    "    log(row)",
    "    return None",
    "    # end",
]


def patch(code):
    was, now = ([f"{line}\n" for line in lines] for lines in (BASE, code))
    lines = difflib.unified_diff(was, now, f"a/{PATH}", f"b/{PATH}")
    return f"diff --git a/{PATH} b/{PATH}\n" + "".join(lines)


def patch_lines(code):
    """Each line the patch draws: the key a comment on it has, its words, and what the
    page calls it, and its gutter. An unchanged line is named in the new text."""
    drawn = []
    given: dict[str, dict[int, str]] = {"old": {}, "new": {}}
    old = new = 0
    for line in patch(code).splitlines()[3:]:
        if hunk := re.match(r"@@ -(\d+)\S* \+(\d+)", line):
            old, new = int(hunk[1]), int(hunk[2])
            continue
        sign, text = line[0], line[1:]
        called = {
            "-": f"old line {old}",
            "+": f"new line {new}",
            " ": f"old line {old} · new line {new}",
        }[sign]
        gutter = called if sign != " " else f"old and new line {old} {new}"
        at = ("old", old) if sign == "-" else ("new", new)
        drawn.append((at, text, f"{PATH} · {called}", f"{PATH} · {gutter}"))
        if sign != "+":
            given["old"][old] = text
            old += 1
        if sign != "-":
            given["new"][new] = text
            new += 1
    return [(line_key(given[at[0]], *at), *rest) for at, *rest in drawn]


def line_key(lines, side, number):
    """A line's words, with those of one line on either side, or three, where another
    line of its side reads the same, and its number where those are the same too."""

    def named(at, reach):
        beside = [n for n in range(at - reach, at + reach + 1) if n != at]
        return [lines[at], *(lines.get(n) for n in beside)]

    for reach in (0, 1, 3):
        own = named(number, reach)
        if [named(n, reach) for n in lines].count(own) == 1:
            return [PATH, side, *own]
    return [PATH, side, number]


# How a page is laid out, for the person who works by hand, and what else it holds.
LOOKS = {
    "column": "main{max-width:44rem;margin:auto} main>*{margin-block:2.5rem}",
    "wide": "main>*{margin-block:1.5rem}",
    "right": "main{max-width:26rem;margin-left:auto}",
    "grid": "main{display:grid;grid-template-columns:1fr 1fr;gap:1rem}",
    "zoomed": "main{max-width:40rem;margin:auto;zoom:1.25} #sx{transform:translate(8px,0)}",
    "scaled": "main{max-width:40rem;margin:auto;zoom:1.25}",
    "body-zoomed": "body{zoom:1.15} main{max-width:44rem;margin:auto}",
    "body-moved": "body{zoom:1.1;transform:translate(0,0)} main{max-width:40rem}",
    "tight": "main{max-width:50rem;margin:auto;line-height:1.15} main *{margin-block:2px}",
}
PLACES = {f"q{n}": [f"{w}{n}q" for w in WORDS[: 3 + n % 5]] for n in range(8)}
PLACES |= {f"u{n}": [f"{w}{n}u" for w in WORDS[: 1 + n % 3]] for n in range(5)}
PLACES |= {f"z{n}": [f"{w}{n}z" for w in WORDS[: 2 + n % 6]] for n in range(8)}


def places():
    said = {i: " ".join(words) for i, words in PLACES.items()}
    line = lambda i: f'<p id="{i}">{said[i]}</p>'
    return (
        '<section id="sx"><h2 id="hx">Further</h2>'
        + "".join(line(f"q{n}") for n in range(4))
        + '<p id="qa">See <a id="la" href="#q7">one</a>, <a id="lb" href="#p0">two</a>'
        ' and <a id="lc" href="#u3">three</a>.</p>'
        '<ul id="ul">'
        + "".join(f'<li id="u{n}">{said[f"u{n}"]}</li>' for n in range(5))
        + "</ul></section>"
        '<details id="fd"><summary>Folded</summary>' + line("q4") + "</details>"
        '<div id="pn" tabindex="0" style="height:150px;overflow:auto;border:1px solid">'
        + "".join(line(f"z{n}") for n in range(8))
        + "</div>"
        + "".join(line(f"q{n}") for n in range(5, 8))
    )


class Source:
    """One authored page: its structure, and the files it is written as."""

    def __init__(self):
        self.paras = {"p0": ["amber0", "basil0"], "p1": ["cedar1", "delta1"]}
        self.options = {"opt": ["oa", "ob", "oc"], "optm": ["ma", "mb", "mc"]}
        self.words = {}
        # A letter's paragraphs, each opening with a name of its own, so two versions of
        # it are compared by name.
        self.letter = {n: f"{n}: First words." for n in ("a1", "b2", "c3")}
        self.columns = {"todo": ["ca", "cb"], "doing": ["cc"]}
        self.restated = set()
        # What the agent marks as chosen in chat, and the questions it ended so.
        self.chosen = set()
        self.settled = set()
        self.picture = None
        self.media = None
        self.script = None
        self.notes = None
        self.bad = None
        self.layer = []
        self.suggestion = None
        # A table's rows, and the file a diff shows, where the page has them.
        self.rows: dict[str, list[str]] = {}
        self.code: Any = None
        self.look: Any = None

    @property
    def draft(self):
        return "\n\n".join(self.letter.values())

    def same(self, other):
        return self.files() == other.files() and self.layer == other.layer

    def copy(self):
        return deepcopy(self)

    def ids(self):
        return {
            *self.paras,
            *self.options,
            *(o for options in self.options.values() for o in options),
            "dr",
            "board",
            *self.rows,
            *(["tb", "df"] if self.rows else []),
            *([self.suggestion["id"]] if self.suggestion else []),
            *self.columns,
            *(c for cards in self.columns.values() for c in cards),
            *(PLACES if self.look else []),
            *(("sx", "hx", "qa", "la", "lb", "lc", "ul", "fd", "pn") if self.look else ()),
            *(f"g-{g}" for g in self.options if self.look),
        }

    def said(self, element):
        """The words of a paragraph or a row."""
        fixed = PLACES.get(element, []) if self.look else []
        return [*self.paras.get(element, []), *self.rows.get(element, []), *fixed]

    def files(self) -> dict[str, bytes]:
        mark = lambda i: " restated" if i in self.restated else ""
        paras = "".join(
            f'<p id="{i}">{" ".join(w)}</p>\n' for i, w in self.paras.items()
        )
        groups = "".join(
            f'<lf-group id="g-{g}" label="Which {g}?"><h2>Which {g}?</h2>'
            f'<lf-options id="{g}"{" multiple" if g == "optm" else ""}{mark(g)}{" settled" if g in self.settled else ""}>'
            + "".join(
                f'<lf-option id="{o}"{mark(o)}{" selected" if o in self.chosen else ""}>{self.words.get(o, o.upper())}</lf-option>'
                for o in options
            )
            + "</lf-options></lf-group>\n"
            for g, options in self.options.items()
        )
        board = (
            '<lf-board id="board">'
            + "".join(
                f'<lf-column id="{c}" label="{c}">'
                + "".join(
                    f'<lf-card id="{i}" label="{i}"{mark(i)}>{i}</lf-card>'
                    for i in cards
                )
                + "</lf-column>"
                for c, cards in self.columns.items()
            )
            + "</lf-board>\n"
        )
        extra = ""
        if self.picture is not None:
            extra += '<img id="pic" alt="A bar" src="/page/pic.svg">\n'
        if self.media is not None:
            extra += f'<img id="shot" alt="A shot" src="{self.media}">\n'
        if self.suggestion:
            i, resolves = self.suggestion["id"], self.suggestion["resolves"]
            extra += (
                f'<lf-suggestion id="{i}"'
                + (f' resolves="{resolves}"' if resolves else "")
                + f'{mark(i)}><lf-old><p id="{i}-old">The old way.</p></lf-old>'
                f'<lf-new><p id="{i}-new">The new way.</p></lf-new></lf-suggestion>\n'
            )
        if self.rows:
            extra += '<table id="tb"><tbody>'
            for i, cells in self.rows.items():
                extra += f'<tr id="{i}"><td>{"</td><td>".join(cells)}</td></tr>'
            extra += "</tbody></table>\n"
            extra += (
                f'<lf-diff id="df"><pre>{escape(patch(self.code))}</pre>'
                if self.code
                else '<lf-diff id="df" source="patch">'
            )
            extra += "</lf-diff>\n"
        head = (
            '<script type="module" src="/page/app.js"></script>'
            if self.script is not None
            else ""
        )
        if self.rows:
            # Room beside the diff for the marks of its threads.
            head += "<style>main { max-width: 60rem; margin: auto }</style>"
        if self.look:
            head += f"<style>{LOOKS[self.look]}</style>"
            extra += places()
        if self.bad == "duplicate":
            extra += '<p id="p-again">x</p><p id="p-again">y</p>'
        elif self.bad == "missing":
            extra += '<img id="gone" alt="Gone" src="/page/gone.svg">'
        elif self.bad == "import":
            extra += '<script type="module" src="/page/gone.js"></script>'
        html = (
            f'<!doctype html>\n<html lang="en"><head><title>Page</title>{head}</head>'
            f"<body><main>\n<h1>Page</h1>\n{paras}{groups}"
            f'<lf-draft id="dr"{mark("dr")}><pre>{self.draft}</pre></lf-draft>\n'
            f"{board}{extra}</main></body></html>\n"
        )
        files = {"index.html": html.encode()}
        if self.picture is not None:
            files["page/pic.svg"] = PICTURES[self.picture]
        if self.script is not None:
            files["page/app.js"] = f"window.build = {self.script};\n".encode()
        if self.notes is not None:
            files["page/sub/notes.txt"] = f"notes {self.notes}\n".encode()
        return files

    def digest(self):
        return {n: hashlib.sha256(d).hexdigest() for n, d in self.files().items()}


def paragraphs(letter):
    """A letter's paragraphs by the name each opens with, or None where one name opens
    two of them, as in words an undo put ahead of others."""
    parts = [part for part in letter.split("\n\n") if part]
    named = {part.split(":")[0]: part for part in parts}
    return named if len(named) == len(parts) else None


def merges(over, own, now, saved):
    """Whether `saved` is the letter a person saves who began from `over` and wrote
    `own`, where the page has come to say `now`: their changes over its."""
    was, mine, theirs, got = (paragraphs(x) for x in (over, own, now, saved))
    if was is None or mine is None or theirs is None or got is None:
        return {*own.split()} - {*over.split()} <= {*saved.split()}
    want = {
        name: (theirs if mine.get(name) == was.get(name) else mine).get(name)
        for name in was.keys() | mine.keys()
    }
    # One rewrite of the page's may add a paragraph beside one the person changed too.
    clash = [n for n in was if was[n] != mine.get(n) and was[n] != theirs.get(n)]
    # A paragraph both changed holds the sentences each added or kept (#11846).
    for n in clash:
        old, own_, new, both = (
            {part.strip(".") for part in x.get(n, "").split(". ") if part}
            for x in (was, mine, theirs, got)
        )
        if n in mine and n in theirs and both == (own_ | new) - (old - own_) - (old - new):
            want[n] = got[n]
    added = {n: t for n, t in theirs.items() if n not in want}
    if not clash:
        want |= added
    return got == {n: t for n, t in want.items() if t is not None} or (
        bool(clash)
        and got == {n: t for n, t in (want | added).items() if t is not None}
    )


def restated_by(sources, n):
    """The ids version `n` marks `restated` and the one before it didn't."""
    before = sources[n - 2].restated if n > 1 else set()
    return sources[n - 1].restated - before


class Standing:
    """The decisions in force, by widget, unit and verb, and each question's answer."""

    def __init__(self):
        self.at = {}
        self.floors = {}
        self.said = {}
        self.asked = {}
        self.where = {}
        self.source: Any = None

    def revision(self, n: int, sources: list[Source]):
        self.source = source = sources[n - 1]
        # A mark counts in the revision that adds it, not in each one that keeps it.
        restated = restated_by(sources, n)
        for i in restated:
            self.floors[i] = n
        for key, held in self.at.items():
            stands = []
            for a in held:
                a = self.read(a)
                # One that stops applying takes those it replaced with it.
                stands = [*stands, a] if a else []
            self.at[key] = stands
        asking = dict(source.options)
        if source.suggestion:
            asking[source.suggestion["id"]] = []
        for widget, options in asking.items():
            if restated & {widget, *options}:
                self.said[widget] = False
                self.asked[widget] = (n, set())

    def read(self, action):
        gone = {i for i, n in self.floors.items() if n > action["revision"]}
        if action["verb"] == "choose":
            kept = [v for v in action["value"] if v not in gone]
            if action["value"] and not kept and not action["words"]:
                return None  # Emptied by the revision, not by the user (#11775).
            return {**action, "value": kept}
        rests = {action["widget"], action["unit"]}
        if action["verb"] == "answer":
            # Done sends what stands across the list.
            rests |= {*self.source.options[action["widget"]]}
        return None if rests & gone else action

    def act(self, event):
        detail = event["detail"]
        verb, widget = event["verb"], event["widget"]
        unit = detail["unit"] if verb == "move" else widget
        action = {
            "id": event["id"],
            "widget": widget,
            "unit": unit,
            "verb": verb,
            "value": detail.get("value", detail.get("outcome")),
            "words": detail.get("words", []),
            "revision": event["revision"],
        }
        self.where[event["id"]] = (widget, unit, verb)
        n, since = self.asked.get(widget, (0, set()))
        current = event["revision"] >= n
        if current:
            since.add(event["id"])
        if action := self.read(action):
            self.at.setdefault((widget, unit, verb), []).append(action)
            if "answered" in event:
                self.said[widget] = event["answered"] and current

    def undo(self, event):
        key = self.where.get(event["undoes"])
        if key is None:
            return
        self.at[key] = [a for a in self.at.get(key, []) if a["id"] != event["undoes"]]
        if "answered" in event:
            asked = self.asked.get(key[0])
            if asked:
                asked[1].discard(event["undoes"])
            self.said[key[0]] = event["answered"] and (not asked or bool(asked[1]))

    def winners(self):
        return {key: held[-1] for key, held in self.at.items() if held}

    def value(self, widget, unit, verb):
        held = self.at.get((widget, unit, verb))
        if not held and verb == "choose":
            # With no pick in force, the page shows what the markup marks `selected`.
            return [o for o in self.source.options.get(widget, ()) if o in self.source.chosen] or None
        return held[-1]["value"] if held else None

    def answered_after(self, widget, but=None, pick=None):
        """What the widget says of its question, once the event `but` is withdrawn, or
        `pick`, a value and words, is sent."""
        if widget == "optm":
            return self.done_stands(but, pick)
        verb = {"optm": "answer", "dr": "edit"}.get(widget, "choose")
        if widget.startswith("sug"):
            verb = "decide"
        held = [a for a in self.at.get((widget, widget, verb), []) if a["id"] != but]
        if verb == "choose" and held:
            return bool(held[-1]["value"] or held[-1]["words"])
        return bool(held)

    def done_stands(self, but=None, pick=None):
        """Whether the last Done sent what the picks still say. One that says nothing of
        them, as before #11303, stands whatever is picked after."""
        done, chose = (
            [a for a in self.at.get(("optm", "optm", verb), []) if a["id"] != but]
            for verb in ("answer", "choose")
        )
        if not done:
            return False
        if pick is None and chose:
            pick = chose[-1]["value"], chose[-1]["words"]
        if done[-1]["value"] is None or pick is None:
            return True
        return [sorted(done[-1]["value"]), done[-1]["words"]] == [
            sorted(pick[0]),
            list(pick[1]),
        ]

    def words(self, widget):
        """The user's answers in words of their own."""
        held = self.at.get((widget, widget, "choose"))
        return held[-1]["words"] if held else []

    def draft(self):
        """The letter as the page shows it."""
        return self.value("dr", "dr", "edit") or self.source.draft


class Page:
    """The reading the log's events come to, over the versions the author saved."""

    def __init__(self, events: list[dict], sources: list[Source]):
        withdrawn = {e["undoes"] for e in events if e["kind"] == "undo"}
        self.withdrawn = withdrawn
        self.standing = Standing()
        self.threads = {}
        self.thread_of = {}
        self.messages = {}
        self.tasks = {}
        self.source: Any = None
        self.sources = sources
        # Each widget a message of the agent's holds, by its id: the thread it asks in.
        self.asks = {}
        # Those an edit of the agent's took out, whose picks are owed no answer while out.
        self.moot = set()
        self.closing = self.closes(events)
        self.brought = 0
        # The versions these events brought.
        self.brought_by = [e["id"] for e in events if "activation" in e]
        self.picks_owed = set()
        self.order = [e["id"] for e in events]
        self.log = events
        for e in events:
            self.step(e, sources)
        for message in self.messages.values():
            thread = self.threads[message["thread"]]
            thread["messages"].append(message)
        picks = {e["id"] for e in events if e.get("widget") in self.moot}
        for thread in self.threads.values():
            thread["owed"] = [i for i in thread["owed"] if i not in picks]
        standing_task = {t["thread"] for t in self.tasks.values() if t["thread"]}
        self.shown = {}
        for root, thread in self.threads.items():
            shown = [
                m for m in thread["messages"] if self.kept(m, thread, standing_task)
            ]
            # A progress line goes with the message it answered.
            if any(not m["ephemeral"] for m in shown):
                self.shown[root] = shown

    def kept(self, message, thread, standing_task):
        if message["id"] not in self.withdrawn:
            return True
        replied = any(
            m["parent"] == message["id"]
            and not m["ephemeral"]
            and self.kept(m, thread, standing_task)
            for m in thread["messages"]
        )
        return replied or (
            message["id"] == thread["id"] and thread["id"] in standing_task
        )

    def step(self, e, sources):
        kind, user = e["kind"], e["author"] == "user"
        gone = e["id"] in self.withdrawn
        if "activation" in e:
            self.brought = e["seq"]
            self.source = sources[e["revision"] - 1]
            self.standing.revision(e["revision"], sources)
            for thread in self.threads.values():
                self.place(thread, e["seq"])
        if kind == "action":
            self.standing.act(e)
            if (root := self.closing.get(e["id"])) in self.threads:
                self.threads[root]["closed"] = "agent"
            if e["widget"] in self.asks and e.get("answered") and not gone:
                root = self.thread_of[e["id"]] = self.asks[e["widget"]]
                self.picks_owed.add(e["id"])
                self.threads[root]["owed"].append(e["id"])
        elif kind == "undo":
            self.standing.undo(e)
        elif kind == "comment":
            self.threads[e["id"]] = {
                "id": e["id"],
                "anchor": e.get("anchor"),
                "placed": True,
                "closed": None,
                "owed": [],
                "settled": 0,
                "messages": [],
            }
            # A comment made on an earlier version may be on words the live one dropped,
            # and no version moves what it never held.
            anchor = e.get("anchor") or {}
            quote, element = anchor.get("quote"), anchor.get("element")
            held = self.source.said(element)
            if (element and element not in self.source.ids()) or (
                quote and quote not in held
            ):
                self.threads[e["id"]]["placed"] = False
            self.say(e, e["id"], None)
            if user and not gone:
                self.threads[e["id"]]["owed"].append(e["id"])
        elif kind == "reply":
            self.reply(e, user, gone)
        elif kind == "edit":
            message = self.messages[e["message"]]
            if gone:
                return
            message["text"] = e["text"]
            thread = self.threads[message["thread"]]
            if not user:
                # The message asks what it holds now, and no longer what it held.
                self.asks = {w: r for w, r in self.asks.items() if w not in message["holds"]}
                before, message["holds"] = message["holds"], self.offers(e, message["thread"])
                self.moot |= {*before} - {*message["holds"]}
                self.moot -= {*message["holds"]}
            if user and message["id"] not in self.withdrawn:
                thread["closed"] = None
                thread["owed"].append(e["id"])
        elif kind in ("resolve", "reopen") and not gone:
            thread = self.threads[self.thread_of[e["thread"]]]
            thread["closed"] = e["author"] if kind == "resolve" else None
            if kind == "resolve" and e["seq"] == self.brought + 1:
                # The reply that brought the version closed the thread with it.
                thread["placed"] = False
        elif kind == "task":
            subject = e["subject"]
            self.tasks[e["id"]] = {
                "thread": subject["id"] if subject["kind"] == "thread" else None,
                "state": e.get("state", "waiting"),
                "gates": e.get("gates", []),
                "open": True,
            }
        elif kind == "task_status" and e["item"] in self.tasks:
            state = e["state"]
            self.tasks[e["item"]] |= {
                "state": state,
                "open": state not in ("done", "failed", "dropped"),
            }
            if "gates" in e:
                self.tasks[e["item"]]["gates"] = e["gates"]
        elif kind == "start" and e["item"] in self.tasks:
            self.tasks[e["item"]]["state"] = "running"

    def keeps(self, widget, picks=True):
        """Whether the agent has the next move on the widget's question: an open task
        gates it, or a thread that stands on it is owed an answer."""
        within = {widget, f"g-{widget}", *self.source.options.get(widget, ())}
        gated = any(
            f"widget:{widget}" in t["gates"] for t in self.tasks.values() if t["open"]
        )
        return gated or any(
            [i for i in t["owed"] if picks or i not in self.picks_owed]
            and t["closed"] != "agent"
            and r in self.shown
            and (t["anchor"] or {}).get("element") in within
            for r, t in self.threads.items()
        )

    def offers(self, e, thread):
        """The widgets a message of the agent's holds, each asking in its thread."""
        offered = e.get("text") or "" if e["author"] == "agent" else ""
        found = re.findall(r'<lf-options id="(\w+)"', offered)
        self.asks |= {widget: thread for widget in found}
        return found

    def say(self, e, thread, parent):
        self.thread_of[e["id"]] = thread
        holds = self.offers(e, thread)
        self.messages[e["id"]] = {
            "id": e["id"],
            "thread": thread,
            "parent": parent,
            "author": e["author"],
            "text": e.get("text"),
            "holds": holds,
            "emoji": e.get("emoji"),
            "ephemeral": e.get("ephemeral", False),
        }

    def reply(self, e, user, gone):
        root = self.thread_of[e["parent"]]
        thread = self.threads[root]
        self.thread_of[e["id"]] = root
        if not e.get("no_reply"):
            self.say(e, root, e["parent"])
        if gone:
            return
        if user:
            thread["owed"].append(e["id"])
            if e.get("text") is not None:
                thread["closed"] = None
            return
        if "responds" in e:
            # It settles the inputs before the one it names too, though the user has
            # since taken that one back.
            through = self.order.index(e["responds"])
            thread["owed"] = [
                i for i in thread["owed"] if self.order.index(i) > through
            ]
        if "anchor" in e:
            thread["anchor"] = e["anchor"]
            thread["placed"] = True
        if e.get("ephemeral") or e.get("no_reply"):
            return
        if "task" in e:
            self.tasks[e["id"]] = {
                "thread": root,
                "state": (e["task"].get("state") or "waiting")
                if isinstance(e["task"], dict)
                else "waiting",
                "open": True,
                "gates": e["task"].get("gates", [])
                if isinstance(e["task"], dict)
                else [],
            }
        # Whether the user had it closed is asked as the message was posted.
        asks = e.get("question") or "<lf-options" in (e.get("text") or "")
        if self.closed_then(root, e["seq"]) != "user" or asks:
            thread["closed"] = None

    def closes(self, events):
        """The user's answers in force that close a thread, by the thread: each accepted
        suggestion that `resolves` one."""
        standing = Standing()
        found = {}
        for e in events:
            if "activation" in e:
                standing.revision(e["revision"], self.sources)
            if e["kind"] == "action":
                standing.act(e)
                made = self.sources[e["revision"] - 1].suggestion
                if (
                    made
                    and made["id"] == e["widget"]
                    and e["detail"]["outcome"] == "accept"
                ):
                    found[e["id"]] = made["resolves"]
            elif e["kind"] == "undo":
                standing.undo(e)
        held = {a["id"] for a in standing.winners().values()}
        return {i: root for i, root in found.items() if i in held}

    def closed_then(self, root, seq):
        """Whether the thread was closed as the log stood at `seq`, whatever the user
        has taken back since."""
        log = [e for e in self.log if e["seq"] < seq]
        withdrawn = {e["undoes"] for e in log if e["kind"] == "undo"}
        closed = None
        closing = self.closes(log)
        for e in log:
            if e["id"] in withdrawn:
                continue
            if closing.get(e["id"]) == root:
                closed = closed or "agent"
            kind, user = e["kind"], e["author"] == "user"
            where = e.get("thread") or e.get("parent") or e.get("message")
            if self.thread_of.get(where) != root:
                continue
            if kind == "resolve":
                # Theirs stands whoever else resolves the thread after.
                closed = "user" if closed == "user" else e["author"]
            elif kind == "reopen" or (kind == "edit" and user):
                closed = None
            elif kind == "reply" and user and e.get("text") is not None:
                closed = None
            elif kind == "reply" and not user and not e.get("ephemeral"):
                then = e.get("unannounced")
                if not e.get("no_reply") and not then:
                    closed = None
        return closed

    def place(self, thread, seq):
        """Where a revision leaves an open thread whose words it dropped."""
        anchor = thread["anchor"]
        if anchor is None or not thread["placed"]:
            return
        element, quote = anchor.get("element"), anchor.get("quote")
        if self.closed_then(thread["id"], seq):
            # A closed thread keeps the place it had, so what it reads as once open
            # again is not modelled.
            thread["placed"] = False
            return
        if element not in self.source.ids():
            thread["anchor"] = None
        elif quote and "datum" not in anchor and quote not in self.source.said(element):
            thread["anchor"] = {"element": element}
