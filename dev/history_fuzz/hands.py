"""A person who works by the letters `g` and Select mode draw, and one who writes in boxes
and cards near a window's edges, as the agent saves and answers, the server restarts, and
the window scrolls, resizes and zooms under them."""

import os
import signal
import time
from typing import Any

from marks import Marks
from person import KEPT, SENT, field
from rules import hold, note

SEAT = "a-letter-goes-where-it-is-drawn"
VIEW = "a-box-being-typed-in-stays-in-view"
FOCUS = "focus-stays-in-the-box"
LANDS = "a-letter-lands-the-person"
SIZES = [(1280, 800), (390, 760), (1000, 560), (390, 560), (1600, 1000), (720, 900)]
SENDS = ("action", "undo", "comment", "reply", "resolve", "reopen", "edit")


def off(box, x, y):
    """How far a point is from a box."""
    left, top, width, height = box
    dx = max(left - x, 0, x - left - width)
    dy = max(top - y, 0, y - top - height)
    return (dx * dx + dy * dy) ** 0.5


def holds_box(outer, inner):
    return (
        outer[0] <= inner[0] + 1
        and outer[1] <= inner[1] + 1
        and outer[0] + outer[2] >= inner[0] + inner[2] - 1
        and outer[1] + outer[3] >= inner[1] + inner[3] - 1
    )


class Hands(Marks):
    step_stop: Any
    step_add_to_thread: Any

    def hand(self, *ops, posts=0):
        return self.ask_tab(do="act", ops=list(ops), posts=posts)

    def sent_by(self, before, count, ops):
        """The person's events since the log held `before`, once there are `count`."""
        until = time.monotonic() + 40
        while True:
            self.ensure()
            self.expecting = SENDS
            self.explain(())
            self.expecting = ()
            found = [
                e
                for e in self.events[before:]
                if e["author"] == "user" and e["kind"] not in ("read", "seen")
            ]
            if len(found) >= count or time.monotonic() > until:
                break
            time.sleep(0.1)
        for e in found:
            said = "kind attempt revision widget verb detail answered undoes text"
            command = {k: e[k] for k in said.split() if k in e}
            self.sent.append({"command": command, "id": e["id"]})
        hold(len(found) == count, SENT, [ops, found, count])
        return found

    # What happens meanwhile

    def meanwhile(self, p, kinds):
        """Something else arrives while the person is part way through. Says what."""
        kind = p.of(kinds)
        if kind == "save":
            self.step_save(p)
        elif kind == "passage":
            self.step_passage(p)
        elif kind == "reply":
            self.step_add_to_thread(p)
        elif kind == "restart":
            self.bounce(p)
        elif kind == "scroll":
            self.hand(["wheel", p.of([-900, -300, -120, 120, 300, 900])])
        elif kind == "size":
            self.hand(["size", *self.resize(p)])
        elif kind == "zoom":
            self.hand(["zoom", p.of([0.8, 1.25, 1.5, 2])])
        elif kind == "pinch":
            self.hand(["pinch"])
        if kind in ("save", "passage", "reply", "restart"):
            self.layer()
            self.explain((), activates=True)
        return kind

    def resize(self, p):
        self.size = p.of([s for s in SIZES if s != self.size])
        return self.size

    def bounce(self, p, typing=None):
        """The page's server goes and comes back at its address, and the person types
        `typing` or sends while it is gone."""
        self.ensure()
        was = self.w.url
        if p.chance(50):
            self.expecting = SENDS
            self.step_stop(p)
            self.expecting = ()
        else:
            os.kill(self.w.server_pid(), signal.SIGKILL)
            self.kills += 1
            self.up = False
        if typing:
            self.tell_tab(do="press", ops=typing)
        self.expecting = SENDS
        self.serve()
        self.expecting = ()
        hold(self.w.url == was, "a-page-comes-back-at-its-address", [was, self.w.url])

    # Writing in a box

    def in_view(self, said, ops):
        """The box the person types in is where they can see it, whole, or once they
        have scrolled, with the line they type on."""
        at = said["hand"]
        wide, high = at["window"]
        left, top, width, height = at["field"]
        inside = (
            left >= -1
            and left + width <= wide + 1
            and top >= -1
            and (top + height <= high + 1 or height > high)
        )
        if any(kind in ops for kind in ("scroll", "pinch")):
            inside = top + height >= 20 and min(top + height, high) - top >= 20
        self.see(inside and at["clear"], VIEW, [ops, at])

    def count_out_of_view(self, known, said, ops):
        rested = len(self.noted)
        self.in_view(said, ops)
        self.known[known] += len(self.noted) > rested
        del self.noted[rested:]

    def see(self, condition, rule, said):
        """As `note`. Where the page zooms its whole body, Leaf's own boxes with it, some
        stand past the window's edge, as they did before both changes, so those are
        counted."""
        if self.setup["look"].startswith("body-"):
            self.known[f"{rule}, in a zoomed body"] += not condition
        else:
            note(self.noted, condition, rule, said)

    def held_in(self, said, text, ops):
        at = said["hand"]
        hold(at["text"] == text, KEPT, [ops, text, at])

    def compose(self, p, ops, want, edges=False):
        """The person writes in the box they are in, as things happen, and sends it."""
        before = len(self.events)
        said = self.hand()
        surface, text = said["hand"]["surface"], said["hand"]["text"] or ""
        self.in_view(said, ops)
        log = list(ops)
        turns = 1 + p.below(4 if edges else 3)
        moves = ["scroll", "size", "zoom", "scroll", "pinch", "menu"]
        news = ["save", "passage", "reply", "restart"]
        for turn in range(turns):
            self.count += 1
            put = f"{' ' if text else ''}Said w{self.count}" + p.of(
                ["", "", ".\nAnd a line\nand another", " at some length" * 14, "\n" * 9 + "end"]
            )
            typed = [["type", put]] if p.chance(70) else [["keys", put]]
            menu = not text and turn == 0 and p.chance(25)
            if menu:
                # The box's own menu, opened and put away.
                said = self.hand(["menu"])
                log.append("menu")
                box = said["hand"]["menu"]
                if box:
                    wide, high = said["hand"]["window"]
                    self.see(
                        box[0] >= -1
                        and box[1] >= -1
                        and box[0] + box[2] <= wide + 1
                        and box[1] + box[3] <= high + 1,
                        "a-menu-stays-in-view",
                        [log, said["hand"]],
                    )
                    said = self.hand(["key", "Escape"])
                    note(
                        self.noted,
                        said["hand"]["active"] != "body",
                        FOCUS,
                        [log, "menu closed", said["hand"]],
                    )
                    if not said["hand"]["writing"]:
                        self.hand(["enter", surface])
            said = self.hand(*typed)
            text += put
            log.append(f"typed {put[:24]!r}")
            self.held_in(said, text, log)
            self.in_view(said, log)
            if turn == turns - 1 and not edges and p.chance(50):
                break
            what = self.meanwhile(p, moves[:-1] if edges and p.chance(75) else news)
            log.append(what if what != "size" else f"size {self.size}")
            said = self.hand()
            at = said["hand"]
            self.held_in(said, text, log)
            note(self.noted, at["writing"], FOCUS, [log, at])
            if not at["writing"]:
                self.hand(["enter", surface])
            elif what == "reply" and "anchor" in self.events[-1]:
                # The agent's answer moved the thread to other words, and its card went
                # with it, out of the window with the person writing in it. It did so
                # before both changes too, so it is counted rather than failed.
                self.count_out_of_view("a-moved-thread-takes-the-card-away", said, log)
                log.append("scroll")
            elif what == "size":
                # A window made narrower carries the box past its foot with the words it
                # stands by, until the next key, as before both changes.
                self.count_out_of_view("a-resize-hides-the-box-until-a-key", said, log)
            elif what not in ("scroll", "pinch"):
                self.in_view(said, log)
        if p.chance(15):
            # Put down, and taken up again.
            said = self.hand(["key", "Escape"], ["wait", 200])
            said = self.hand(["quiet"], ["key", "g"], ["wait", 250], ["key", "i"], ["wait", 300])
            log.append("put down and resumed")
            self.held_in(said, text, log)
        how = [["key", "Control+Enter"]] if p.chance(70) else [["send"]]
        if p.chance(12):
            log.append("sent with the server gone")
            self.bounce(p, how)
        else:
            self.hand(*how, posts=1)
            log.append("sent")
        [event] = self.sent_by(before, 1, log)
        hold(event.get("text", "").strip() == text.strip(), SENT, [log, event, text])
        want(event, log)
        said = self.hand(["wait", 150])
        note(self.noted, said["hand"]["active"] != "body", FOCUS, [log, said["hand"]])
        hold(not said["hand"]["text"], "a-sent-box-empties", [log, said["hand"]])
        return event

    # The letters

    def look_from(self, p, scroll=True):
        """A person at rest somewhere on the page."""
        page = self.look(p)
        if p.chance(20):
            self.hand(["size", *self.resize(p)])
        self.hand(["quiet"])
        if scroll:
            self.hand(["wheel", p.of([-1500, -500, -200, 0, 0, 200, 500, 1500])])
        return page

    def step_hand_select(self, p):
        """Select mode, a letter to something on the page, and a comment on it."""
        if not self.setup.get("hands"):
            return self.step_comment(p)
        self.look_from(p)
        said = self.ask_tab(do="arm", key="s")
        log: list = [["s", self.size]]
        if p.chance(35):
            log.append(
                self.meanwhile(p, ["save", "reply", "restart", "scroll", "size", "passage"])
            )
        said = self.ask_tab(do="letter", map="s", pick=p.below(1000), walk=p.chance(12))
        if not said["chip"]:
            self.hand(["key", "Escape"])
            return
        chip, places, drawn = said["chip"], said["places"], said["drawn"]
        log.append(["letter", chip["code"], chip["box"], "walk" if chip["walk"] else ""])
        at = said["hand"]
        hold(at["surface"] == "box" and at["writing"], LANDS, [log, at])

        def want(e, log):
            element = (e.get("anchor") or {}).get("element")
            hold(element, SEAT, [log, e, "no element"])
            self.seated(chip, element, places, drawn, [log, e.get("anchor")])

        self.compose(p, log, want)

    def seated(self, chip, element, places, drawn, said):
        """The letter was drawn at what it named, and nearer it than anything else that
        a letter could name."""
        own = places.get(element)
        if own is None:
            return
        left, top, width, height = chip["box"]
        x, y = left + width / 2, top + height / 2
        mine = off(own, x, y)
        # A group's letter stands out past those of what it holds.
        reach = 130 if own[1] <= y <= own[1] + own[3] else 60
        note(self.noted, chip["walk"] or mine <= reach, SEAT, [said, mine, own])
        for name, box in places.items():
            if name == element or holds_box(box, own) or holds_box(own, box):
                continue
            theirs = off(drawn[name], x, y)
            level = lambda of: of[1] <= y <= of[1] + of[3]
            if level(own) and not level(drawn[name]):
                # It stands on its own thing's line, however far along.
                continue
            note(
                self.noted,
                chip["walk"] or theirs >= mine - 5,
                SEAT,
                [said, "reads as", name, theirs, mine, box, own],
            )

    def step_hand_go(self, p):
        """`g`, a letter to a control, a question, a thread or a field, and what the
        person does there."""
        if not self.setup.get("hands"):
            return self.step_pick(p)
        self.look_from(p)
        self.ask_tab(do="arm", key="g")
        log: list = [["g", self.size]]
        if p.chance(35):
            log.append(
                self.meanwhile(p, ["save", "reply", "restart", "scroll", "size", "passage"])
            )
        page = self.page()
        before = len(self.events)
        want = p.of(
            [["option"], ["option", "done"], ["entry", "group"], ["entry", "group"],
             ["write"], ["link", "fold", "button"], ["entry"]]
        )
        said = self.ask_tab(
            do="letter",
            map="g",
            kinds=want,
            pick=p.below(1000),
            walk=p.chance(12),
            **{"else": ["option", "done", "entry", "group", "write", "link", "fold"]},
        )
        if not said["chip"]:
            self.hand(["key", "Escape"])
            return
        chip, near, hit = said["chip"], said["near"], said["hit"]
        log.append(["letter", chip["code"], chip["box"], near])
        kind, name = near
        self.expecting = SENDS
        if hit:
            hold(hit == near, SEAT, [log, "went to", hit, said["pressed"], chip.get("then"), chip.get("version")])
        if kind == "option":
            [group] = [g for g, held in self.live[-1].options.items() if name in held]
            chose = self.pressed(page, group, name)
            [event] = self.sent_by(before, 1, log)
            chose(event)
            said = self.hand()
            note(self.noted, said["hand"]["active"] != "body", FOCUS, [log, said["hand"]])
            if p.chance(40):
                before = len(self.events)
                self.hand(["key", "Control+z"], posts=1)
                [undo] = self.sent_by(before, 1, [*log, "undo"])
                self.undoes(event["id"])(undo)
                self.words_back(event, self.page())
        elif kind == "done":
            done = page.standing.at.get(("optm", "optm", "answer"))
            [event] = self.sent_by(before, 1, log)
            stands = page.standing.done_stands()
            (self.undoes(done[-1]["id"]) if stands else self.answers)(event)
        elif kind == "group":
            at = said["hand"]
            hold(at["writing"] or at["threads"], LANDS, [log, at])
            if at["surface"] == "box" and at["writing"]:

                def on_group(e, log):
                    hold((e.get("anchor") or {}).get("element") == name, SEAT, [log, e])

                self.compose(p, log, on_group)
            elif at["threads"]:
                self.in_thread(p, log, page, at, name)
        elif kind == "entry":
            at = said["hand"]
            hold(at["threads"], LANDS, [log, at])
            self.in_thread(p, log, page, at, name)
        elif kind == "write":
            at = said["hand"]
            hold(at["writing"] and at["surface"] == f"write:{name}", LANDS, [log, at])
            self.own_words(p, log, name)
        elif kind in ("link", "fold"):
            # A link to a paragraph the agent has since taken out goes nowhere.
            gone = name == "lb" and "p0" not in self.live[-1].paras
            landed = gone or said["hand"]["active"] != "body"
            note(self.noted, landed, FOCUS, [log, said["hand"]])
        self.expecting = ()

    def own_words(self, p, log, group):
        self.count += 1
        held = self.typed.get(field(group), {}).get("text", "")
        put = f"{' ' if held else ''}Own w{self.count}"
        said = self.hand(["key", "Control+End"], ["type", put])
        text = held + put
        self.held_in(said, text, log)
        self.in_view(said, log)
        self.typed[field(group)] = {"attempt": None, "text": text}
        if p.chance(50):
            log.append(self.meanwhile(p, ["save", "reply", "restart", "scroll", "size"]))
            said = self.hand()
            self.held_in(said, text, log)
            note(self.noted, said["hand"]["writing"], FOCUS, [log, said["hand"]])
            if not said["hand"]["writing"]:
                self.hand(["enter", f"write:{group}"])
        page = self.page()
        before = len(self.events)
        self.hand(["key", "Enter"], posts=1)
        want = self.worded(page, group)
        [event] = self.sent_by(before, 1, [*log, "sent own words"])
        want(event)

    def in_thread(self, p, log, page, at, element):
        """A thread's card or view, opened: the thread stands on what was pressed, and
        the person replies, resolves it, or leaves."""
        root = at["threads"][0]
        page = self.page()
        hold(root in page.threads, LANDS, [log, at])
        anchor = page.threads[root]["anchor"] or {}
        live = self.live[-1]
        if element and page.threads[root]["placed"] and anchor.get("element") in live.ids():
            named = anchor["element"]
            groups = {f"g-{g}": [g, *held] for g, held in live.options.items()}
            hold(
                named == element
                or named in groups.get(element, [])
                or element in groups.get(named, []),
                SEAT,
                [log, "opened", root, anchor, at],
            )
        note(self.noted, at["active"] != "body", FOCUS, [log, at])
        if p.chance(20) and not page.threads[root]["closed"] and not at["writing"]:
            before = len(self.events)
            self.ask_tab(do="arm", key="g")
            said = self.ask_tab(do="letter", map="g", kinds=["resolve"], pick=0, walk=False)
            log.append(["g", said["chip"] and said["chip"]["code"], "resolve"])
            if not said["chip"]:
                self.hand(["key", "Escape"])
                return
            [event] = self.sent_by(before, 1, log)
            hold(
                event["kind"] == "resolve" and event["thread"] in at["threads"],
                SEAT,
                [log, event, at],
            )
            return
        if at["surface"] not in ("reply", "panel"):
            said = self.hand(["key", "c"], ["wait", 150])
            log.append("c")
            at = said["hand"]
        hold(at["writing"], LANDS, [log, "c", at])
        root = at["thread"] or root

        def answers(e, log):
            hold(e["kind"] == "reply", SENT, [log, e])
            hold(self.page().thread_of[e["parent"]] == root, SENT, [log, e, root])

        self.compose(p, log, answers, edges=p.chance(50))

    # Boxes near the edges

    def step_hand_edge(self, p):
        """A box or a card opened near an edge of the window, written in as the window
        scrolls, resizes and zooms."""
        if not self.setup.get("hands"):
            return self.step_comment(p)
        self.look_from(p)
        how = p.below(10)
        if how < 6:
            said = self.ask_tab(do="words", pick=p.below(1000), edge=p.of(
                ["top", "bottom", "left", "right"]))
            if not said["chosen"]:
                return
            element, words = said["chosen"]
            log: list = [["chose words", element, words, self.size], "c"]
            said = self.hand(["key", "c"], ["wait", 200])
            at = said["hand"]
            hold(at["surface"] == "box" and at["writing"], LANDS, [log, at])

            def want(e, log):
                anchor = e.get("anchor") or {}
                hold(
                    (anchor.get("element"), anchor.get("quote")) == (element, words),
                    "a-comment-names-its-place",
                    [log, e],
                )

            self.compose(p, log, want, edges=True)
            return
        page = self.page()
        said = self.ask_tab(do="entry", pick=p.below(1000))
        if not said["chosen"]:
            return self.step_hand_select(p)
        log = [["pressed the margin entry", said["chosen"], self.size]]
        at = said["hand"]
        hold(at["threads"], LANDS, [log, at])
        self.in_thread(p, log, page, at, said["chosen"])
