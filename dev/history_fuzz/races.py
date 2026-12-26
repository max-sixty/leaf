"""Steps for what a page server on Bun does in a way of its own: tabs and an agent
writing at once, a server killed amid that, a log thousands of events long, files that
change several times a second, a hook beside a command, a connection that sleeps, and a
restart into another copy of Leaf."""

import http.client
import json
import os
import signal
import threading
import time
import urllib.parse
from pathlib import Path
from typing import Any

import world
from rules import hold

KNOWN = bool(os.environ.get("HISTORY_FUZZ_KNOWN"))  # Play past the faults already listed.
HEARS = "a-tab-hears-of-each-change"


class Feed:
    """What a tab holds open to hear of changes (`/api/news`)."""

    def __init__(self, w):
        split = urllib.parse.urlsplit(w.url)
        self.connection = http.client.HTTPConnection(split.hostname, split.port, timeout=20)
        self.connection.request("GET", f"/api/news?{split.query}")
        self.answer = self.connection.getresponse()
        self.last: Any = None
        self.ended, self.fresh = False, 0
        self.said = threading.Condition()
        self.answer.fp.raw._sock.settimeout(None)
        threading.Thread(target=self.listen, daemon=True).start()

    def listen(self):
        """Take in each line as it comes. A read that a timeout ends leaves Python's
        socket file deaf, so nothing here times out."""
        name = None
        try:
            while line := self.answer.readline().decode():
                line = line.rstrip("\n")
                if line.startswith("event: "):
                    name = line[7:]
                elif line.startswith("data: ") and name == "news":
                    with self.said:
                        self.last, self.fresh = json.loads(line[6:]), self.fresh + 1
                        self.said.notify_all()
        except (OSError, ValueError, AttributeError, http.client.HTTPException):
            pass
        with self.said:
            self.ended = True
            self.said.notify_all()

    def read(self, until, want=None):
        """Read on until the last news is `want`, or the time is up, or it ends, which
        it says by False. With no `want`, until any news not yet read."""
        with self.said:
            while not self.ended and time.monotonic() < until:
                if self.last == want if want is not None else self.fresh:
                    break
                self.said.wait(max(0.01, until - time.monotonic()))
            self.fresh = 0
            return not self.ended

    def close(self):
        self.connection.close()


class Races:
    """The steps, for `driver.History`."""

    # A log thousands of events long

    def lengthen(self, p, many):
        """The log of a page worked in for weeks: acts the page took, over and over."""
        self.ensure()
        self.layer()
        before = len(self.events)
        n = len(self.live)
        for option in ("oa", "ob"):
            command = {"kind": "action", "widget": "opt", "verb": "choose", "revision": n,
                       "detail": {"value": [option]}, "answered": True}
            self.post(command)
        for card, column in (("ca", "doing"), ("ca", "todo")):
            self.post({"kind": "action", "widget": "board", "verb": "move", "revision": n,
                       "detail": {"unit": card, "value": column, "rank": "i"}})
        root = self.post({"kind": "comment", "revision": n, "text": "A long thread",
                          "anchor": {"element": "p0"}})["id"]
        self.post({"kind": "reply", "revision": n, "parent": root, "text": "And on"})
        self.agent_acks(len(self.events))
        self.run("server", "stop", self.w.page)
        self.up = False
        pattern = [e for e in self.events[before:] if e["author"] == "user"]
        sent = {s["id"]: s["command"] for s in self.sent}
        raw = {json.loads(x)["id"]: json.loads(x) for x in self.raw.split(b"\n") if x}
        lines = []
        for i in range(many):
            e = raw[pattern[i % len(pattern)]["id"]]
            if e["id"] == root:
                e = raw[pattern[-1]["id"]]
            fresh = {**e, "id": f"{0xE0000000 + i:08x}", "attempt": f"long-{i:012d}"}
            command = {**sent[e["id"]], "attempt": fresh["attempt"]}
            if "text" in fresh:
                fresh["text"] = command["text"] = f"Reply {i}"
            lines.append(json.dumps(fresh, ensure_ascii=False, separators=(",", ":")))
            self.sent.append({"command": command, "id": fresh["id"]})
        # The agent has heard it all, as an acknowledgement like its first says.
        stands = (self.w.page / "events.jsonl").read_bytes()
        heard = [json.loads(x) for x in stands.split(b"\n") if x]
        # A turn takes up what no pickup names, whatever was acknowledged.
        took = [e for e in heard if e["kind"] == "pickup"][-1]
        due = [json.loads(x) for x in lines]
        due = [e["id"] for e in due if e["kind"] != "action" or e.get("answered")]
        lines.append(json.dumps({**took, "id": "e1000001", "events": due}))
        last = [e for e in heard if e["kind"] == "ack"][-1]
        lines.append(json.dumps({**last, "id": "e1000000", "through": len(heard) + many}))
        with open(self.w.page / "events.jsonl", "a") as log:
            log.write("\n".join(lines) + "\n")
        self.explain(("action", "comment", "reply"))
        self.really["a long log"] += 1
        for e in self.events:
            self.delivered[e["id"]] = 1
            self.told_at[e["id"]] = len(self.events)

    def agent_acks(self, through):
        """The agent takes the whole of it, so what follows is what it is due."""
        self.ensure()
        ran, _ = self.run("wait", self.w.page, timeout=90)
        hold(ran.code == 0, "wait-delivers", repr(ran)[:900])
        said = self.whole(ran.json)
        [batch] = said["batches"]
        carried = [e["id"] for e in batch["events"]]
        hold(len(carried) == len(set(carried)), "delivered-once-in-a-batch", carried[:9])
        ran, _ = self.run("delivery", "ack", said["id"])
        hold(ran.code == 0, "ack-lands", repr(ran)[:900])
        hold(self.cursor() >= through, "the-agent-hears-each-act", [self.cursor(), through])
        for e in self.events:
            if e.get("attention") and e["seq"] <= self.cursor():
                self.delivered[e["id"]] = 1
                self.told_at[e["id"]] = len(self.events)
        self.take_refs([batch])

    # Tabs and an agent at once

    def step_burst(self, p):
        """Two tabs send one act after another while the agent's commands write too,
        and the page's server may be killed amid them. Each tab sends again what had no
        answer."""
        self.shown(p)
        n, source = len(self.live), self.live[-1]
        plans = []
        for tab in range(2 + p.below(2)):
            plan = []
            for _ in range(2 + p.below(5)):
                self.count += 1
                command = {"revision": n, "attempt": f"attempt-{self.count:012d}"}
                command |= p.of([
                    {"kind": "comment", "text": f"Tab {tab} says {self.count}", "viewing": ["g-opt"]},
                    {"kind": "comment", "text": f"Tab {tab} \u2028 {self.count}" + " on" * 9000, "viewing": ["g-opt"]},
                    {"kind": "action", "widget": "opt", "verb": "choose",
                     "detail": {"value": [p.of(source.options["opt"])]}, "answered": True},
                    {"kind": "action", "widget": "dr", "verb": "edit",
                     "detail": {"value": f"Burst {self.count}"}, "answered": True},
                ])
                plan.append(command)
            plans.append(plan)
        kills = p.chance(50)
        trigger = Path(f"{self.w.trigger}.server")
        if kills:
            import faults

            faults.arm(trigger, 1 + p.below(12), p.of(["before", "after", "half", "short"]))
        layer = {"Leaf-Layer": self.last_layer, "Leaf-View-Revision": str(n)}
        tabs = [self.begin_tab(plan, layer) for plan in plans]
        choices = [
            (("page", "state", self.w.page), None),
            (("task", "create", self.w.page, "page", "--title", "Burst"), "task"),
            (("thread", "create", self.w.page, "--title", "T", "--text", "Burst"), "comment"),
            (("thread", "create", self.w.page, "--title", "T", "--text", "Burst"), "comment"),
        ]
        begun = [(self.w.begin(*args), kind) for args, kind in
                 (p.of(choices) for _ in range(1 + p.below(3)))]
        died = False
        until = time.monotonic() + 60
        open_tabs = list(tabs)
        while open_tabs and time.monotonic() < until:
            if not died and not self.w.server_pid():
                died = True
                self.kills += 1
                self.up = False
                self.w.leaf("server", "start", self.w.page)
                self.up = True
            open_tabs = [t for t in open_tabs if not os.waitpid(t[0], os.WNOHANG)[0]]
            time.sleep(0.02)
        if kills:
            faults.disarm(trigger)
        ran = [(self.w.finish(b), kind) for b, kind in begun]
        hold(not open_tabs, "gesture-answered", "a tab never got its answers")
        answers = [json.loads(Path(t[1]).read_text()) for t in tabs]
        for t in tabs:
            Path(t[1]).unlink()
        if not self.w.server_pid():
            self.kills += 1
            self.up = False
            self.serve()
        self.really["a server died amid a burst"] += died
        before = len(self.events)
        self.explain(("comment", "action", "task"))
        fresh = self.events[before:]
        for r, kind in ran:
            hold(r.code == 0, "agent-command-lands", repr(r))
        want = sorted(kind for _, kind in ran if kind)
        theirs = sorted(e["kind"] for e in fresh if e["kind"] in ("task", "comment") and e["author"] != "user")
        hold(theirs == want, "each-command-lands-once", [theirs, want])
        mine = [e for e in fresh if e["author"] == "user" and e["kind"] in ("comment", "action")]
        by_attempt = {}
        for e in mine:
            hold(e["attempt"] not in by_attempt, "gesture-in-log-once", e)
            by_attempt[e["attempt"]] = e
        for plan, said in zip(plans, answers, strict=True):
            seqs = []
            for command, answer in zip(plan, said, strict=True):
                hold(answer["ok"], "ordinary-gesture-refused", [command, answer])
                e = by_attempt.get(command["attempt"])
                hold(e and e["id"] == answer["id"], "gesture-in-log-once", [str(command)[:300], answer, e and e["id"]])
                seqs.append(e["seq"])
            hold(seqs == sorted(seqs), "a-tabs-acts-in-the-order-made", seqs)
        commands = {c["attempt"]: c for plan in plans for c in plan}
        hold(by_attempt.keys() == commands.keys(), "gesture-in-log-once", sorted(by_attempt))
        for e in mine:
            self.sent.append({"command": commands[e["attempt"]], "id": e["id"]})

    def begin_tab(self, plan, layer):
        """A tab's acts, sent in order from a process of its own, each until answered."""
        self.tabs = getattr(self, "tabs", 0) + 1
        out = self.w.root / "out" / f"tab{self.tabs}"
        pid = os.fork()
        if not pid:
            said = []
            try:
                for command in plan:
                    answer = None
                    for _ in range(400):
                        answer = self.w.request("POST", "/api/event", command, layer)
                        if answer and (answer[1].get("ok") or answer[1].get("final")):
                            break
                        time.sleep(0.05)
                    said.append({
                        "ok": bool(answer and answer[1].get("ok")),
                        "error": answer and answer[1].get("error"),
                        "id": answer and (answer[1].get("event") or {}).get("id"),
                    })
            finally:
                out.write_text(json.dumps(said))
                os._exit(0)
        return pid, out

    # Files that change several times a second

    def step_flurry(self, p):
        """The agent's editor saves the page's files several times in a second, each in
        one move, as tabs read and write."""
        self.ensure()
        self.layer()
        source = (self.saved or self.source).copy()
        source.bad, source.restated = None, set()
        n = len(self.live)
        for _ in range(3 + p.below(8)):
            source = source.copy()
            self.count += 1
            kind = p.below(6)
            if kind == 0 and "page/app.js" in self.written:
                source.script = self.count
            elif kind == 1 and "page/sub/notes.txt" in self.written:
                source.notes = self.count
            else:
                source.paras[p.of(source.paras)] = [f"flurry{self.count}", "words"]
            files = source.files()
            changed = [name for name in files if files[name] != self.written.get(name)]
            if len(changed) != 1 or files.keys() != self.written.keys():
                self.explain(())
                self.write(files, source)
                continue
            self.saved = source
            self.saves.append(source)
            path = self.w.page / changed[0]
            fresh = path.with_name(f"{path.name}~")
            fresh.write_bytes(files[changed[0]])
            fresh.replace(path)
            self.written = files
            self.really["a save in a flurry"] += 1
            time.sleep(p.of([0, 0, 0.02, 0.05, 0.1, 0.2, 0.3]))
            if p.chance(25):
                self.count += 1
                self.post({"kind": "comment", "revision": n, "text": f"Flurry {self.count}",
                           "viewing": ["g-opt"]})
        # With nobody reading, the server puts the last save live by itself.
        until = time.monotonic() + (6 if KNOWN else 15)
        while self.pending() is not None and time.monotonic() < until:
            time.sleep(0.05)
            self.explain(())
        if self.pending() is not None and KNOWN:
            # Fault 1 of the list before this one, counted and played past.
            self.really["known: a flurry's last save waits for a reader"] += 1
            self.state()
        hold(self.pending() is None, "a-valid-save-goes-live", "by itself, within 15 s")

    # A hook beside a command

    def step_beside(self, p):
        """A turn's hook runs at the same moment as the agent's commands and an act."""
        if not self.w.session or self.w.pi:
            return self.step_burst(p)
        if self.hooked is False:
            self.step_turn(p)
        self.shown(p)
        n = len(self.live)
        for _ in range(p.below(3)):
            self.step_comment(p)
        due = [e["id"] for e in self.stirring() if not self.delivered[e["id"]]]
        prompt = f"prompt-{len(self.events)}-{self.w.ran}"
        transcript = self.w.root / "transcript.jsonl"
        event = p.of(["UserPromptSubmit", "UserPromptSubmit", "PostToolBatch", "Stop"])
        payload = {"hook_event_name": event, "session_id": self.w.session, "prompt_id": prompt,
                   "transcript_path": str(transcript), "cwd": str(self.w.root), "prompt": "Go on"}
        choices = [
            (("page", "state", self.w.page), None),
            (("task", "create", self.w.page, "page", "--title", "Beside"), "task"),
            (("thread", "create", self.w.page, "--title", "T", "--text", "Beside"), "comment"),
            (("server", "start", self.w.page), None),
        ]
        first = p.chance(50)
        hook = lambda: self.w.begin("hook", "--harness", "claude-code", stdin=json.dumps(payload))
        running = [hook()] if first else []
        begun = [(self.w.begin(*args), kind) for args, kind in
                 (p.of(choices) for _ in range(1 + p.below(2)))]
        running = running or [hook()]
        self.count += 1
        command = {"kind": "comment", "revision": n, "text": f"Beside {self.count}",
                   "viewing": ["g-opt"], "attempt": f"attempt-{self.count:012d}"}
        layer = {"Leaf-Layer": self.last_layer, "Leaf-View-Revision": str(n)}
        time.sleep(p.below(6) / 10)
        [answer] = self.w.finish_posts(self.w.begin_posts([command], layer))
        hold(answer and answer["ok"], "ordinary-gesture-refused", [command, answer])
        ran = self.w.finish(running[0])
        others = [(self.w.finish(b), kind) for b, kind in begun]
        hold(ran.code == 0 and "Traceback" not in ran.err, "hook-answers", repr(ran))
        self.sent.append({"command": command, "id": answer["id"]})
        self.explain(("comment", "task"))
        for r, _ in others:
            hold(r.code == 0, "agent-command-lands", repr(r))
        context = ""
        for line in filter(None, ran.out.split("\n")):
            context += (json.loads(line).get("hookSpecificOutput") or {}).get("additionalContext", "")
        records: list = [{"type": "user", "promptId": prompt, "message": {"content": "Go on"}}]
        if context:
            records.append({"type": "attachment", "attachment": {
                "type": "hook_additional_context", "content": [context], "hookName": event}})
        with open(transcript, "a") as f:
            f.writelines(json.dumps(r) + "\n" for r in records)
        self.take_context(context)
        if event == "UserPromptSubmit":
            missing = [i for i in due if not self.delivered[i]]
            hold(not missing, "the-agent-hears-each-act", [due, missing])
        self.step_turn(p)

    # A connection that sleeps

    def step_nap(self, p):
        """The machine, or the way to it, stands still while a tab listens, and then the
        tab hears of all that changed meanwhile."""
        self.ensure()
        self.layer()
        feed = Feed(self.w)
        feed.read(time.monotonic() + 10)
        hold(feed.last, HEARS, "no news as the tab opened")
        pid = self.w.server_pid()
        n = len(self.live)
        kind = p.of(["server", "tab", "tab"])
        if kind == "server":
            os.kill(pid, signal.SIGSTOP)
        acts = 1 + p.below(4)
        try:
            for _ in range(acts):
                if kind == "server":
                    # Only the agent's own commands write while the server stands still.
                    self.run("task", "create", self.w.page, "page", "--title", "Nap", kinds=("task",))
                elif p.chance(50):
                    self.count += 1
                    self.post({"kind": "comment", "revision": n, "viewing": ["g-opt"],
                               "text": f"Nap {self.count}"})
                else:
                    self.step_flurry(p)
            time.sleep(p.of([0, 0.5, 2, 6]))
        finally:
            if kind == "server":
                os.kill(pid, signal.SIGCONT)
        self.really[f"a nap of the {kind}"] += 1
        # The tab may hear of a reading and then of what reading it wrote.
        until = time.monotonic() + 12
        while True:
            fresh = Feed(self.w)
            fresh.read(time.monotonic() + 10)
            want = fresh.last
            fresh.close()
            feed.read(time.monotonic() + 1.5, want)
            if feed.last == want or time.monotonic() > until:
                break
        hold(feed.last == want, HEARS, [kind, feed.last, want])
        feed.close()
        self.explain((), activates=True)

    # Another copy of Leaf

    def step_upgrade(self, p):
        """The agent's harness moves to another copy of Leaf, whose first command or
        start takes the page over."""
        copies = world.COPIES
        if len(copies) < 2:
            return self.step_replace_server(p)
        self.settle()
        self.w.copy = (self.w.copy + 1) % len(copies)
        if world.ONE_WAY and self.w.copy == 0:
            self.w.copy = 1
        if p.chance(30):
            self.step_stop(p)
        elif p.chance(30):
            self.step_kill_server(p)
        self.w.leaf("page", "state", self.w.page)
        self.explain((), activates=True)
        self.tab = None
        self.documents.clear()  # A version is drawn by the Leaf that serves it.
        self.serve()
        self.really[f"a restart into copy {self.w.copy}"] += 1
