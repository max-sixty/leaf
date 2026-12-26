"""The agent's side of `gone.py`, in a process of its own: a Claude Code session with its
hooks, its watch and its socket (`waking.Claude`), whose turns run while a person works in
a browser. It reads one JSON command a line, and answers each by a line.

    {"n": 3, "do": "prompt"}  ->  {"n": 3, "ok": true, ...}

Whatever the person does is read from the page's log as it lands, so what the agent was
handed is held against the log itself."""

import json
import os
import re
import select
import signal
import sys
import time
import traceback
from pathlib import Path

HERE = Path(__file__).parent
sys.path.insert(0, str(HERE))

import world
from rules import Fault, hold
from waking import Claude
from reader import Pick


class Quit(Exception):
    """The session's process ends amid whatever it was doing."""


class Agent(Claude):
    def __init__(self, root, setup):
        super().__init__(root, setup)
        self.w.copy = setup.get("copy", 0)
        self.p = Pick(setup["numbers"])
        self.told = []  # Commands read and not yet done.
        self.partial = b""
        self.at, self.known = 0, {}
        self.alive, self.may_quit = True, False
        self.stopped = False
        self.after_quit = set()
        self.last_turn_heard = set()
        self.refused = []

    # The log, read as it grows

    def follow_log(self):
        try:
            raw = (self.page / "events.jsonl").read_bytes()
        except FileNotFoundError:
            return
        if len(raw) == self.at:
            return
        for line in raw[self.at :].split(b"\n")[:-1]:
            e = json.loads(line)
            self.known[e["id"]] = e
            # An undo of what the agent never heard of is nothing it must hear.
            if e["author"] == "user" and e.get("attention") and (e["kind"] != "undo" or self.heard[e["undoes"]]):
                text = e.get("text") or f"<{e['kind']} {e.get('widget', '')} {e['id']}>"
                self.sent[e["id"]] = {"text": text, "at": time.monotonic(), "idle": not self.busy, "page": self.page, "kind": e["kind"]}
            if e["kind"] == "undo":
                self.undone_at[e["undoes"]] = time.monotonic()
                self.undone[e["undoes"]] = True
        self.at = raw.rfind(b"\n") + 1

    def tick(self):
        self.follow_log()
        ready, _, _ = select.select([0], [], [], 0)
        if ready:
            more = os.read(0, 65536)
            if not more:
                raise SystemExit
            self.partial += more
            *lines, self.partial = self.partial.split(b"\n")
            for line in lines:
                self.told.append(json.loads(line))
        if self.alive:
            super().tick()
        else:
            for entry in [*self.running]:  # Nothing of the session's is left to hear.
                done, _ = os.waitpid(entry[0][0], os.WNOHANG)
                if done:
                    self.running.remove(entry)
                    entry[3] = world.Ran(entry[0][1], 0, "", "")
        if self.may_quit and any(c["do"] == "quit" and not c.get("polite") for c in self.told):
            raise Quit

    # What the page's log decides rather than a list of posts

    def woken(self, source, text):
        """As Claude Code hears a wake. A word here ends in its own number, so one text
        never stands inside another's."""
        kept = self.sent
        self.sent = {i: s for i, s in kept.items() if re.search(re.escape(s["text"]) + r"(?!\w)", text)}
        try:
            super().woken(source, text)
        finally:
            self.sent = kept

    def batches(self, batches):
        for batch in batches:
            for e in batch["events"]:
                i = e["id"]
                self.heard[i] += 1
                self.heard_at.setdefault(i, time.monotonic())
                self.last_turn_heard.add(i)
                self.say("  heard", i, e["kind"], e.get("widget", ""), e.get("verb", ""), (e.get("text") or "")[:40])
                if ref := (e.get("answer") or {}).get("ref"):
                    self.refs[i] = ref

    def step(self, p, prompt):
        if p.chance(50):
            self.pump(p.below(10) / 10)
        else:
            self.command("page", "state", self.page)
        if self.waiting or self.ran_leaf:
            self.batch(prompt)

    def command(self, *args, **how):
        entry = self.begin(*args, **how)
        hold(self.pump(until=lambda: entry[3], most=80), "command-answers", args)
        self.ran_leaf = True
        return entry[3]

    def answer(self, p):
        """The agent answers what it was handed, but for the odd one it forgets."""
        for i, ref in [*self.refs.items()]:
            del self.refs[i]
            if p.chance(self.setup["forgets"]):
                self.really["left unanswered"] += 1
                continue
            ran = self.command("thread", "reply", ref, "--done", "--text", f"Answer to {i}")
            if ran.code:
                self.refused.append([i, i in self.undone, (ran.out + ran.err)[:400]])
                self.really["an answer refused"] += 1
                self.say("answer refused", i, (ran.out + ran.err)[:300])
                continue
            self.really["answered"] += 1
            self.replied_at[i] = time.monotonic()

    def turn(self, p, source="user", text="Go on", **how):
        self.last_turn_heard = set()
        super().turn(p, source, text, **how)

    # The commands

    def server_up(self):
        return self.server_of(self.page)

    def do_prompt(self, c):
        self.turn(self.p, interrupted=c.get("interrupted", False))
        return {}

    def do_update(self, c):
        """`/reload-plugins` moves the session to another copy, whose hooks run from the
        next prompt on. The background watch that is running goes on under the old one."""
        self.w.copy = c["copy"]
        self.say("UPDATE to", c["copy"])
        if self.follower in self.running:
            os.kill(self.follower[0][0], signal.SIGTERM)
        self.paused = False
        self.follower = None
        self.really[f"updated to copy {c['copy']}"] += 1
        if c.get("prompt"):
            self.turn(self.p)
        return {}

    def do_stop(self, c):
        ran = self.command("server", "stop", self.page)
        self.stopped = True
        self.say("server stop", ran.code, ran.out[:100], ran.err[:200])
        return {"code": ran.code, "said": (ran.out + ran.err)[:300]}

    def do_start(self, c):
        for _ in range(30):
            ran = self.command("server", "start", self.page)
            if "Address already in use" not in ran.out + ran.err:
                break
            self.pump(0.5)
        self.stopped = False
        self.say("server start", ran.code, ran.out[:200], ran.err[:300])
        if ran.code == 0:
            self.w.url = self.urls[self.page] = ran.json["url"]
            self.follow()
        return {"code": ran.code, "said": (ran.out + ran.err)[:600], "url": self.w.url}

    def do_quit(self, c):
        """The session's process ends, by the user's word or with none."""
        self.say("SESSION ENDS", "with its hook" if c.get("clean") else "without", "amid a turn" if self.busy else "idle")
        self.unsure |= self.last_turn_heard | {i for i in self.sent if not self.heard[i]}
        for entry in [*self.running]:
            if entry == self.follower or entry[0][1][0] in ("_watch-rewake", "hook", "thread", "page"):
                try:
                    os.killpg(entry[0][0], signal.SIGTERM)
                except ProcessLookupError:
                    pass
        if c.get("clean"):
            self.begin("session-end", stdin=self.payload("SessionEnd"))
        self.close_session()
        old = self.w.holder
        os.kill(old, signal.SIGTERM)
        os.waitpid(old, 0)
        self.queue, self.busy, self.alive, self.refs = [], False, False, {}
        self.forked = []
        self.really["session ended amid a turn" if c.get("amid") else "session ended"] += 1
        return {}

    def do_resume(self, c):
        self.w.hold()
        self.alive, self.opening = True, False
        self.open_session()
        self.say("SESSION RESUMES")
        self.paused = False
        self.begin("hook", "--harness", "claude-code", "--if-claimed",
                   stdin=self.payload("SessionStart", source="resume"))
        self.follower = None
        self.follow()
        self.really["session resumed"] += 1
        return {}

    def do_take(self, c):
        """Another session takes the page, with the last one still open or gone."""
        if self.alive:
            self.others.append((self.w.session, self.w.holder, self.socket))
        self.takes = getattr(self, "takes", 0) + 1
        self.w.session = f"taker{self.takes}"
        self.w.hold()
        self.alive = True
        self.transcript = self.w.root / f"transcript{self.takes}.jsonl"
        self.refs, self.follower, self.paused, self.queue = {}, None, False, []
        self.open_session()
        self.say("ANOTHER SESSION", self.w.session)
        self.prompts += 1
        prompt = f"prompt-{self.prompts}"
        self.busy = True
        self.register("busy")
        self.start_watch("UserPromptSubmit", prompt)
        self.module("UserPromptSubmit", prompt, prompt="Take the page over")
        answered = {e.get("answers") or e.get("parent") for e in self.known.values() if e["kind"] == "reply" and not e.get("ephemeral")}
        self.unsure |= {i for i in self.sent if i not in answered}
        ran = self.command("page", "claim", self.page)
        hold(ran.code == 0, "agent-command-lands", repr(ran))
        self.taken_at = time.monotonic()
        self.serve(self.page)
        self.stopped = False
        self.w.url = self.urls[self.page]
        self.follow()
        self.batch(prompt)
        self.answer(self.p)
        self.finish(self.p, prompt, False)
        self.really["taken by another session"] += 1
        return {"url": self.w.url}

    def do_say(self, c):
        """The agent says something of its own on a thread, as a step in no turn."""
        ran = self.command("thread", "reply", self.page, c["thread"], "--text", c["text"])
        return {"code": ran.code}

    def do_state(self, c):
        return {"server": self.server_up(), "busy": self.busy, "stopped": self.stopped, "queue": len(self.queue),
                "watch": any(e[0][1][0] == "_watch-rewake" for e in self.running), "url": self.w.url}

    def do_settle(self, c):
        """Until what the person did has been heard, or `most` seconds have gone."""
        until = time.monotonic() + c.get("most", 20)
        while time.monotonic() < until and self.unheard():
            self.quietly(0.5)
        return {"unheard": self.unheard()}

    def unheard(self):
        return [i for i in self.sent if i not in self.undone and not self.heard[i] and self.sent[i]["kind"] != "undo"]

    def quietly(self, seconds):
        """Idle for a time, opening a turn for whatever wakes the session."""
        until = time.monotonic() + seconds
        while time.monotonic() < until:
            self.pump(until=lambda: self.queue or time.monotonic() >= until)
            if self.queue:
                source, text, _ = self.queue.pop(0)
                self.pump(self.p.below(6) / 10)
                self.turn(self.p, source, text)

    def do_judge(self, c):
        """Everything of the person's that the agent must hear, it has heard once."""
        self.stopped_long = False
        self.do_settle({"most": c.get("most", 25)})
        prompted = False
        if self.unheard():
            # Some waits are for the user's next prompt by contract, which is counted.
            self.really["acts that waited for the next prompt"] += len(self.unheard())
            late = [[self.sent[i], i] for i in self.unheard()]
            self.say("A PROMPT, for what nothing woke it for", late)
            self.turn(self.p)
            prompted = late
            self.do_settle({"most": 10})
        self.quietly(3)
        lost = [[self.sent[i]["text"], i] for i in self.unheard()]
        twice = [[self.sent[i]["text"], i, n] for i, n in self.heard.items() if n > 1 and i in self.sent and i not in self.unsure]
        undos = [i for i, s in self.sent.items() if s["kind"] == "undo"]
        unsaid = [[i, self.known[i]["undoes"]] for i in undos
                  if self.heard[self.known[i]["undoes"]] and not self.heard[i]
                  and self.heard_at[self.known[i]["undoes"]] < self.sent[i]["at"] - 2]
        # Which wakes named an act, but the ones that remind of what a turn left.
        woke = []
        for i, sent in self.sent.items():
            named = [w for w in self.wakes if i in w["names"] and "your turn left" not in w["text"]
                     and w["text"] not in self.raced and len(w["names"]) == 1]
            if len(named) > 1 and i not in self.unsure:
                woke.append([sent["text"], [[w["source"], round(w["at"] - self.began, 2), w["text"][:200]] for w in named]])
        return {"lost": lost, "twice": twice, "unsaid": unsaid, "woke": woke, "nothing": self.nothing,
                "prompted": prompted, "refused": self.refused}

    # The loop

    def serve_first(self):
        ran = self.w.leaf("page", "init", self.page, "--package", "ui", "--package", "playground", "--package", "table")
        hold(ran.code == 0, "page-init", repr(ran))
        (self.page / "index.html").write_text(Path(self.setup["html"]).read_text())
        self.open_session()
        ran = self.w.leaf("server", "start", self.page)
        hold(ran.code == 0, "server-starts", repr(ran))
        self.w.url = self.urls[self.page] = ran.json["url"]
        hold(not ran.json.get("source_error"), "driver:the-page-is-taken", repr(ran))
        self.layer = None
        self.follow()
        self.turn(Pick([0]))

    def loop(self):
        while True:
            if self.told:
                c = self.told.pop(0)
                try:
                    self.may_quit = c["do"] not in ("quit", "judge")
                    said = getattr(self, f"do_{c['do']}")(c)
                except Quit:
                    said = {"cut": True}
                finally:
                    self.may_quit = False
                self.answer_to(c, said)
                continue
            try:
                self.may_quit = True
                if self.queue and self.alive:
                    source, text, _ = self.queue.pop(0)
                    self.pump(self.p.below(6) / 10)
                    self.turn(self.p, source, text)
                else:
                    self.pump(0.03)
            except Quit:
                pass
            finally:
                self.may_quit = False

    def answer_to(self, c, said):
        print(json.dumps({"n": c.get("n", 0), **said}, default=str), flush=True)

    def summary(self):
        return {"really": dict(self.really), "log": self.log, "began": self.began}


def main():
    root, setup = Path(sys.argv[1]), json.loads(Path(sys.argv[2]).read_text())
    shown = Path(sys.argv[3])
    a = None
    try:
        a = Agent(root, setup)
        a.serve_first()
        print(json.dumps({"n": 0, "url": a.w.url, "session": a.w.session}), flush=True)
        a.loop()
    except SystemExit:
        pass
    except Fault as fault:
        print(json.dumps({"fault": fault.rule, "said": str(fault)[:6000]}), flush=True)
    except BaseException:
        print(json.dumps({"fault": "driver:agent " + traceback.format_exc().strip().splitlines()[-1][:80], "said": traceback.format_exc()}), flush=True)
    finally:
        if a:
            shown.write_text(json.dumps(a.summary()))
            for _, pid, _ in a.others:
                try:
                    os.kill(pid, signal.SIGTERM)
                    os.waitpid(pid, 0)
                except (ProcessLookupError, ChildProcessError):
                    pass
            a.w.close()


if __name__ == "__main__":
    main()
