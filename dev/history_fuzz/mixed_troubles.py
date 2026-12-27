"""What happens around a person as they act: the agent writes, the other device acts, the
server or the network goes and comes back.

`trouble` draws one, aimed at the thing the person is at, and begins it; it returns its
name. What is broken stays so until `mend`, which the next steps call by chance and every
rest calls for all of it. A new trouble is one method and one weight in `TROUBLES`."""

import time
from contextlib import suppress

import mixed_acts as acts
import mixed_leaf
from mixed_acts import No
from playwright.sync_api import TimeoutError as Late

TROUBLES = {"agent": 9, "other": 6, "server": 5, "network": 4}


class Troubles:
    def __init__(self):
        # What is broken now, by what mends it.
        self.broken: dict[str, object] = {}

    def troubled(self):
        """Whether the server is away."""
        return "server" in self.broken

    def trouble(self, d, thing, p, when, soon=False, stays=False):
        weights = dict(TROUBLES)
        if len(self.devices) < 2 or thing is None:
            del weights["other"]
        if stays:
            del weights["agent"]
        kind = p.by_weight(weights)
        try:
            name = getattr(self, f"trouble_{kind}")(d, thing, p)
        except No as no:
            name = f"none, as {no}"
        except Late:
            name = "none, as a control went as it was pressed"
        self.say("  trouble:", name, "with", when)
        self.count_as("trouble: " + name)
        self.count_as("moment: " + when)
        self.pump(p.of([0, 0, 60, 300]) if soon else p.of([0, 100, 400, 900, 1600]))
        if not stays and p.chance(60):
            self.mend(p)
        return name

    # The agent

    def trouble_agent(self, d, thing, p):
        return self.agent(thing, p)

    def agent(self, thing, p):
        thread = next((t for t in self.threads() if "thread:" + t["id"] == thing), None)
        if thread and p.chance(70):
            page, how = self.leaf.page, p.by_weight({"resolve": 4, "reply": 3})
            if how == "resolve":
                self.commands.append(self.leaf.begin("thread", "reopen" if thread["closed"] else "resolve", page, thread["id"]))
                name = "the agent " + ("reopens" if thread["closed"] else "resolves") + " the thread"
            else:
                self.commands.append(self.leaf.begin("thread", "reply", page, thread["id"], "--text", "Seen, and done."))
                name = "the agent replies"
            # The command takes a moment to start, which the person doesn't see.
            with suppress(Exception):
                self.commands[-1].process.wait(3)
            return name
        if thing == "ed" and p.chance(50):
            return self.agent_writes_file(0, also=p.chance(30))
        near = thread["on"] if thread else thing
        if near == "dr" and self.holds and p.chance(60):
            self.rewrite_letter(p)
        what = self.source.change(p, near)
        if self.source.restated == {"dr"}:
            what += ", and restate dr"
        self.save()
        self.rewrote()
        if p.chance(20):
            what += ", and " + self.source.change(p, near)
            self.pump(p.of([50, 400]))
            self.save()
            self.rewrote()
        self.say("  the agent writes:", what)
        # Its first words say what kind it was, and the rest which thing.
        return "the agent writes: " + ", and ".join(" ".join(x.split()[:-1]) for x in what.split(", and "))

    def rewrite_letter(self, p):
        """The next version puts its own letter in place of what stands (`restated`). An
        agent that knows of a save writes on from it, so no word of the person's goes. One
        that doesn't writes from its own last version, and Leaf holds that back."""
        saves = [e for e in self.standing() if e.get("widget") == "dr" and e.get("verb") == "edit"]
        if saves:
            knows = saves[-1]["id"] in self.told()
            if not knows and p.chance(50):
                ran = self.leaf.run("task", "status", self.leaf.page, saves[-1]["id"], "running", "--text", "Reading your edit.")
                knows = ran.code == 0
                self.count_as("the agent takes up a saved letter")
            if knows:
                self.source.take_up(saves[-1]["detail"]["value"])
        self.source.rewrites = True

    def agent_writes_file(self, line, also=False):
        """Some words more on a line of the file, and on the other end of it."""
        path = self.leaf.root / "notes.md"
        lines = path.read_text().split("\n")
        for at in {line, -1 - line} if also else {line}:
            self.wrote.append((f"g{len(self.wrote)}z", at))
            lines[at] += " " + self.wrote[-1][0]
        fresh = path.with_suffix(".new")
        fresh.write_text("\n".join(lines))
        fresh.replace(path)
        self.say("  the agent writes the file on lines", line, "and the other end" if also else "")
        return "the agent writes: the file"

    def rewrote(self):
        """What the page owed of a thing the agent has written anew can't be told."""
        for at in self.source.touched:
            self.forget(at)
        self.rewritten |= self.source.touched
        if "dr" in self.source.touched:
            self.unread |= {e["id"] for e in self.events() if e.get("widget") == "dr" and e["id"] not in self.heard}
        self.source.touched.clear()

    # The other device

    def trouble_other(self, d, thing, p):
        other = self.other(d)
        if other.offline:
            self.net(other, "pass")
            return "the other device comes back"
        how = p.by_weight({"press": 5, "write": 5, "undo": 2})
        self.last[thing] = (other, time.monotonic())
        try:
            if how == "undo":
                self.undo(other)
            elif how == "press":
                name, thing = self.draw(p, acts.PRESSES, thing)
                self.press(other, name, thing, p, quick=True)
                how = f"presses {name}"
            else:
                name, place = self.box if d.view()["place"] and self.box else (None, None)
                if name in (None, "drag") or p.chance(30):
                    name, thing = self.draw(p, {k: v for k, v in acts.WRITES.items() if k != "drag"}, thing)
                else:
                    self.same = place
                    self.count_as("both devices write in one box")
                self.write(other, name, thing, p, quick=True, ending=p.of(["send", "send", "leave"]))
                how = f"writes {name}"
                if other.hand != "touch" and p.chance(30):
                    self.pump(p.of([200, 1000]))
                    self.undo(other)
                    how += " and takes it back"
        finally:
            self.same = None
            self.forget(thing)
            d.page.bring_to_front()
        return f"the other device {how}"

    # The server

    def trouble_server(self, d, thing, p):
        if self.troubled():
            raise No("the server is away")
        how = p.by_weight({"killed": 3, "stopped": 2, "frozen": 2, "restarted": 2, "updated": 3 if len(mixed_leaf.COPIES) > 1 else 0})
        leaf = self.leaf
        if how == "killed":
            leaf.signal(9)
        elif how == "frozen":
            leaf.freeze()
        else:
            leaf.run("server", "stop", leaf.page)
        self.broken["server"] = time.monotonic()
        self.hurts += 1
        if how == "updated":
            leaf.copy = next(c for c in mixed_leaf.COPIES if c != leaf.copy)
        if how in ("restarted", "updated"):
            self.mend_server()
        return f"the server is {how}"

    def mend_server(self):
        self.broken.pop("server", None)
        if self.leaf.frozen:
            self.leaf.thaw()
        else:
            self.commands.append(self.leaf.begin("server", "start", self.leaf.page))
        self.say("  the server is back")

    # The network

    def trouble_network(self, d, thing, p):
        if d.offline or d.mode != "pass":
            self.net(d, "pass")
            return "the network comes back"
        how = p.by_weight({"offline": 4, "hold": 2, "slow": 2, "deaf": 2, "refuse": 1})
        self.net(d, 1.2 if how == "slow" else how)
        return f"the network is {how}"

    def net(self, d, how):
        self.say("  the network of", d.name, "is", how)
        d.net(how)
        if how == "pass":
            self.broken.pop(d.name, None)
        else:
            self.broken[d.name] = how
            self.hurts += 1

    def mend(self, p):
        if self.broken:
            self.mend_one(p.of(list(self.broken)))

    def mend_one(self, what):
        if what == "server":
            self.mend_server()
        else:
            self.net(next(d for d in self.devices if d.name == what), "pass")

    def mend_all(self):
        for what in list(self.broken):
            self.mend_one(what)
        for command in self.commands:
            with suppress(Exception):
                command.process.wait(60)
        if not self.leaf.server():
            self.say("  the server had not come back, and is started again")
            self.leaf.start()
