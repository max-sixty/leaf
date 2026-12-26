"""Plays Claude Code around a page: its turns, its hooks as `hooks/claude-code.ts` and
`hooks/hooks.json` run them, the watch that wakes it, the socket the page's server
messages it by, and a person whose comments land at each moment of that.

    uv run python dev/history_fuzz/waking.py --histories 200 --jobs 6 [--seed N]
    uv run python dev/history_fuzz/waking.py --replay FILE [--times 3]

What must hold: each comment reaches the agent once, with its words; a session is woken
once for it; a woken session finds what woke it; a wake comes soon; an undo is said once;
and no command answers with a stack."""

import argparse
import json
import os
import random
import shutil
import signal
import socket
import sys
import tempfile
import time
import traceback
from collections import Counter
from pathlib import Path

HERE = Path(__file__).parent
sys.path.insert(0, str(HERE))

import races
import world
from driver import History
from rules import Fault, hold

# How long a comment to an idle session may take to reach it: the hold after a wake that
# opened no turn (`SUCCESSOR_SECONDS`), a watch's next look, and a loaded machine.
SOON = 14
# A comment may be said again where the hook that handed it over was cut off.
CUT = "cut"


class Claude:
    """One Claude Code session in a page, run by one loop (`pump`)."""

    def __init__(self, root, setup):
        self.setup = setup
        self.h = History(root / "w", {"session": True, "pi": False, "kills": 0})
        self.w = self.h.w
        self.page = self.w.page
        # A session may hold two pages, whose servers and logs are each their own.
        self.pages = [self.page, self.w.root / "second"][: setup.get("pages", 1)]
        self.urls = {}
        self.really: Counter = Counter()
        self.log = []
        self.began = time.monotonic()
        self.transcript = self.w.root / "transcript.jsonl"
        self.sessions = self.w.root / "claude" / "sessions"
        self.sessions.mkdir(parents=True)
        (self.w.root / "claude" / "settings.json").write_text('{"crossSessionInbound": "accept"}')
        self.running = []  # (begun, what to do with its end)
        self.queue = []  # Prompts waiting to open a turn: (source, text, when)
        self.due = []  # Comments to send: (when, text)
        self.posts = []
        self.sent = {}  # id -> {"text", "at", "seq"}
        self.heard = Counter()
        self.heard_at = {}
        self.unsure = set()
        self.wakes = []  # {"source", "at", "text", "names"}
        self.refs = {}
        self.busy = False
        self.paused = False
        self.waiting = self.ran_leaf = False
        self.follower = None
        self.prompts = self.count = 0
        self.watch = None
        self.delays = []
        self.undone = {}
        self.socket = None
        self.server_kills = 0
        self.nothing = []
        self.opening, self.raced = False, set()
        self.begun, self.forked = set(), []
        self.chances, self.slow = random.Random(setup.get("luck", 0)), False
        self.undone_at, self.replied_at = {}, {}
        self.others, self.taken_at = [], float("inf")

    def say(self, *what):
        self.log.append(f"{time.monotonic() - self.began:7.2f} " + " ".join(str(x) for x in what))

    # Claude Code's own record of the session, and the socket others message it by

    def register(self, status):
        pid = self.w.holder
        self.status = status
        record = {"sessionId": self.w.session, "pid": pid, "status": status, "name": "Shelves",
                  "statusUpdatedAt": int(time.time() * 1000), "cwd": str(self.w.root),
                  "messagingSocketPath": str(self.w.root / f"s{pid}.sock")}
        (self.sessions / f"{pid}.json").write_text(json.dumps(record))

    def open_session(self):
        pid = self.w.holder
        (self.sessions / f"{pid}.ab.key").write_text('{"peerToken": "made-up"}')
        self.socket = socket.socket(socket.AF_UNIX)
        self.socket.bind(str(self.w.root / f"s{pid}.sock"))
        self.socket.listen(16)
        self.socket.setblocking(False)
        self.register("idle")

    def close_session(self):
        pid = self.w.holder
        for p in self.sessions.glob(f"{pid}.*"):
            p.unlink()
        self.socket.close()
        (self.w.root / f"s{pid}.sock").unlink(missing_ok=True)

    # The loop

    def begin(self, *args, stdin="", then=None, **how):
        begun = self.w.begin(*args, stdin=stdin, **how)
        entry = [begun, then, time.monotonic(), None]
        self.running.append(entry)
        return entry

    def tick(self):
        for entry in [*self.running]:
            (pid, args, base, trigger), then, _, _ = entry
            done, status = os.waitpid(pid, os.WNOHANG)
            if not done:
                continue
            self.running.remove(entry)
            out, err = (Path(f"{base}{n}").read_text() for n in (".out", ".err"))
            ran = world.Ran(args, os.waitstatus_to_exitcode(status), out, err)
            entry[3] = ran
            stack = [x for x in err.split("\n") if x.strip().startswith("at ") and ":" in x]
            hold(not stack, "command-crashed", repr(ran))
            if then:
                then(ran)
        for pid, read, text, page in [*self.posts]:
            done, _ = os.waitpid(pid, os.WNOHANG)
            if done:
                self.posts.remove((pid, read, text, page))
                with open(read) as f:
                    said = json.loads(f.read() or "null")
                hold(said and said["ok"], "ordinary-gesture-refused", [text, said])
                self.sent[said["id"]] = {"text": text, "at": said["at"], "idle": not self.busy, "page": page}
                self.say("sent", said["id"], text)
                if text.startswith("{"):
                    self.undone_at[json.loads(text)["undoes"]] = said["at"]
        now = time.monotonic()
        for due in [*self.due]:
            if now >= due[0]:
                self.due.remove(due)
                self.post(due[1])
        try:
            other, _ = self.socket.accept()
            other.settimeout(2)
            data = b""
            while part := other.recv(65536):
                data += part
            for line in data.decode().split("\n"):
                if line and (said := json.loads(line)).get("type") == "user":
                    if self.chances.random() < self.setup.get("deaf", 0):
                        # Claude Code took the message and opened no turn for it.
                        self.say("NUDGE OPENS NO TURN", said["message"]["content"][:160])
                        self.really["a nudge opened no turn"] += 1
                        self.slow = True
                        continue
                    self.woken("nudge", said["message"]["content"])
        except (BlockingIOError, OSError):
            pass
        if self.follower:
            text = Path(f"{self.follower[0][2]}.out")
            lines = text.read_text().split("\n")[:-1] if text.exists() else []
            if lines:
                listed = json.loads(lines[-1])
                self.waiting = listed["waiting"]
                if self.setup.get("forks") and not self.paused:
                    for told in listed.get("do") or []:
                        self.carry(told)
        for due in [*self.forked]:
            if now >= due[0]:
                self.forked.remove(due)
                due[1]()

    def pump(self, seconds=0.0, until=None, most=60):
        """Run the loop for a time, or until something holds."""
        start = time.monotonic()
        while True:
            self.tick()
            now = time.monotonic()
            if until is not None and until():
                return True
            if until is None and now >= start + seconds:
                return True
            if until is not None and now > start + most:
                return False
            time.sleep(0.004)

    def post(self, text):
        read, write = os.pipe()
        self.count += 1
        command = {"kind": "comment", "revision": 1, "text": text, "viewing": ["g-opt"],
                   "attempt": f"attempt-{self.count:012d}"}
        page = self.pages[self.count % len(self.pages)]
        if isinstance(text, dict):
            page = self.sent[text["undoes"]]["page"]
            command, text = {**text, "attempt": command["attempt"]}, json.dumps(text)
        sys.stdout.flush()
        pid = os.fork()
        if not pid:
            said = None
            self.w.url = self.urls[page]
            try:
                until = time.monotonic() + 45
                while time.monotonic() < until:
                    try:
                        said = self.w.request("POST", "/api/event", command, {"Leaf-Layer": self.layer, "Leaf-View-Revision": "1"})
                    except OSError:
                        said = None
                    if said and (said[1].get("ok") or said[1].get("final")):
                        break
                    time.sleep(0.05)
                said = said and {"ok": bool(said[1].get("ok")), "error": said[1].get("error"),
                                 "id": (said[1].get("event") or {}).get("id"), "at": time.monotonic()}
                os.write(write, json.dumps(said).encode())
            finally:
                os._exit(0)
        os.close(write)
        self.posts.append((pid, read, text, page))

    def comment(self, after=0.0):
        self.said = getattr(self, "said", 0) + 1
        self.due.append((time.monotonic() + after, f"Remark {self.said}."))

    # The hooks

    def payload(self, event, turn=None, **more):
        return json.dumps({"hook_event_name": event, "session_id": self.w.session,
                           "transcript_path": str(self.transcript), "cwd": str(self.w.root),
                           **({"prompt_id": turn} if turn else {}), **more})

    def start_watch(self, event, prompt):
        """`hooks.json`'s background hook, whose exit 2 wakes the session."""
        if self.paused:
            return  # Without LEAF_DELIVERS it stands down at once.
        session = self.w.session

        def ended(ran):
            self.say("watch ended", ran.code, ran.err.strip()[:120])
            hold(ran.code in (0, 2) or ran.code < 0, "a-watch-fails", repr(ran))
            if ran.code == 2 and session == self.w.session:
                self.woken("watch", ran.err)
            elif ran.code == 2:
                # It may have been on its way as the other session took the page.
                late = [s for s in self.sent.values() if s["text"] in ran.err and s["at"] > self.taken_at + 0.5]
                self.really["the session before was woken"] += 1
                hold(not late, "a-session-is-woken-for-a-page-it-gave-up", [late, ran.err[:400]])

        self.watch = self.begin("_watch-rewake", "hook", "--harness", "claude-code", "--if-claimed", "--watch",
                                stdin=self.payload(event, prompt), then=ended)
        self.really["watch"] += 1

    def woken(self, source, text):
        names = [i for i, s in self.sent.items() if s["text"] in text]
        self.say("WOKEN by", source, names, " ".join(text.split())[:200])
        self.wakes.append({"source": source, "at": time.monotonic(), "text": text, "names": names,
                           "heard": {i for i in names if self.heard[i]}, "busy": self.busy})
        for i in names:
            # The reader of the log and the reader of the clock are a moment apart.
            back = self.undone_at.get(i)
            hold(not back or time.monotonic() < back + 1.5, "woken-with-words-taken-back", [text, self.sent[i]])
            answered = self.replied_at.get(i)
            hold(not answered or time.monotonic() < answered + 1.5, "woken-for-what-was-answered", [text, self.sent[i]])
            self.really["a wake's words checked"] += 1
        if any(earlier in self.raced for _, earlier, _ in self.queue):
            # The wake too many of fault 1 opens a turn of its own, which takes this one's words.
            self.raced.add(text)
        self.queue.append((source, text, time.monotonic()))
        if self.opening:
            # Fault: the watch of the last turn's end doesn't know that a prompt has come.
            self.really["known: woken as a prompt opened its turn"] += 1
            hold(races.KNOWN, "woken-for-what-the-turn-is-about-to-read", [names, text])
            self.raced.add(text)
        elif self.busy and self.paused:
            # The hook that would have opened the turn was killed, and Leaf's record of turns
            # is all that this watch goes by, as in fault 1.
            self.really["known: woken amid a turn whose hook was killed"] += 1
            self.raced.add(text)
        self.really[f"woken by the {source}"] += 1

    def follow(self):
        if self.paused or (self.follower and self.follower in self.running):
            return
        self.follower = self.begin("hook", "--harness", "claude-code", "--if-claimed", "--pages",
                                   stdin=self.payload("Pages"))

    def carry(self, told):
        """The module runs each instruction once, and reports what it came to."""
        if told["id"] in self.begun:
            return
        self.begun.add(told["id"])
        chance, came = random.Random(f"{told['id']}"), {}
        self.say("LEAF ASKS", told["do"], told["id"])
        self.really[f"asked for a {told['do']}"] += 1

        def report():
            # A report still out as its session gives the page up goes in as that session's.
            self.begin("hook", "--harness", "claude-code", "--if-claimed", "--fork", then=answered,
                       stdin=json.dumps({"hook_event_name": "Fork", "session_id": session, "running": [],
                                         "done": told["id"], "do": told["do"], "basis": told["basis"], **came}))

        def answered(ran):
            hold(ran.code == 0, "a-fork-reports", repr(ran))
            said = json.loads(ran.out) if ran.out.strip() else {}
            if "outcome" in said:
                self.really[f"a line {said['outcome']}"] += 1
                self.say("a line", said["outcome"], said.get("why", ""))
            for more in said.get("do") or []:
                self.carry(more)

        session, after = self.w.session, 0
        if told["do"] != "report":
            line = json.dumps({"line": f"On it {len(self.begun)}"})
            came = {"failed": "no answer"} if chance.random() < 0.1 else {"answer": line}
            after = chance.random() * 3
        self.forked.append((time.monotonic() + after, report))

    def module(self, event, turn, enters=True, kill=None, **more):
        """The module's own hook, and the words it hands the turn."""
        if self.paused and event != "UserPromptSubmit":
            return
        entry = self.begin("hook", "--harness", "claude-code", "--if-claimed",
                           stdin=self.payload(event, turn, **more), **({"kill": kill} if kill else {}))
        self.really[f"hook {event}"] += 1
        hold(self.pump(until=lambda: entry[3], most=40), "hook-answers", [event, "ran past 40 s"])
        ran = entry[3]
        if ran.killed:
            self.say(event, "hook killed")
            self.really["hook killed"] += 1
            self.kill_doubt()
            self.paused = True
            return
        hold(ran.code == 0, "hook-answers", repr(ran))
        self.paused = False
        context = ""
        for line in filter(None, ran.out.split("\n")):
            context += (json.loads(line).get("hookSpecificOutput") or {}).get("additionalContext", "")
        self.take(event, turn, context, enters)

    def kill_doubt(self):
        self.unsure |= {i for i in self.sent if not self.heard[i]}

    def take(self, event, prompt, context, enters=True):
        if not enters:
            self.say(event, "cancelled; its words never entered", len(context))
            return
        records = []
        if event == "UserPromptSubmit":
            records.append({"type": "user", "promptId": prompt, "message": {"content": "Go on"}})
        if context:
            records.append({"type": "attachment", "attachment": {
                "type": "hook_additional_context", "content": [context], "hookName": event}})
        with open(self.transcript, "a") as f:
            f.writelines(json.dumps(r) + "\n" for r in records)
        self.reads(event, context)

    def reads(self, by, context):
        """The model reads what it was given: a delivery whole, or the way to it."""
        from leaf.agents.delivery import inline_delivery
        import re

        self.say(by, "read", " ".join(context.split())[:160] if context else "nothing")
        found = inline_delivery(context)
        batches = found[0]["batches"] if found else []
        if not found and "<leaf-delivery" in context:
            ref = re.search(r"leaf delivery read (\w+)", context).group(1)
            ran = self.command("delivery", "read", ref)
            batches = self.h.whole(ran.json)["batches"]
        self.batches(batches)
        for ref in re.findall(r"`leaf thread reply (\w+:[^`]+)`", context):
            self.refs[ref.split(":")[0]] = ref.split()[0]
        if context and not batches:
            self.really["a hook reminded"] += 1
            wrong = [s["text"] for i, s in self.sent.items() if s["text"] in context
                     and (i in self.replied_at or time.monotonic() > self.undone_at.get(i, 1e18) + 1.5)]
            hold(not wrong, "reminded-of-what-is-settled", [wrong, context[:900]])
        return batches

    def batches(self, batches):
        for batch in batches:
            for e in batch["events"]:
                i = e["id"]
                self.heard[i] += 1
                self.heard_at.setdefault(i, time.monotonic())
                self.say("  heard", i, e["kind"], (e.get("text") or "")[:40])
                if i in self.sent and e["kind"] == "comment":
                    hold(e.get("text") == self.sent[i]["text"], "heard-in-their-words", e)
                if ref := (e.get("answer") or {}).get("ref"):
                    self.refs[i] = ref

    def command(self, *args, **how):
        entry = self.begin(*args, **how)
        hold(self.pump(until=lambda: entry[3], most=80), "command-answers", args)
        self.ran_leaf = True
        ran = entry[3]
        hold(ran.killed or ran.code in (0, 1, 2), "command-exit", repr(ran))
        return ran

    # A turn

    def turn(self, p, source="user", text="Go on", interrupted=False, after=(), kill=None):
        """One turn, from its prompt to its end; `after` are the moments, counted from
        its end, at which the user comments."""
        self.prompts += 1
        prompt = f"prompt-{self.prompts}"
        self.busy = True
        self.register("busy")
        if source == "user":
            # The wake had gone when the user submitted their prompt, whose turn takes it.
            for _, sent, _ in self.queue:
                self.raced.add(sent)
                self.really["a wake crossed the user's prompt"] += 1
        before = {i for i in self.sent if not self.heard[i]}
        heard = sum(self.heard.values())
        self.say("TURN", prompt, source)
        self.start_watch("UserPromptSubmit", prompt)
        cancel = interrupted and p.chance(30)
        self.opening = True
        self.module("UserPromptSubmit", prompt, enters=not cancel, kill=kill, prompt=text)
        self.opening = False
        self.follow()
        if source != "user" and "hands it to you" in text and sum(self.heard.values()) == heard:
            self.really["a wake pointed to leaf wait"] += 1
        if source == "nudge" and "hands you" in text:
            # The hooks don't deliver, so the message names the command that does.
            self.waits()
        # What was taken back before it was read goes unread (#11749).
        before -= {i for i in self.undone_at if not self.heard[i]}
        nothing = source != "user" and not cancel and not interrupted and not self.paused
        # An interrupted turn left it: the transcript showed its words to the agent only as the
        # wake went, so the prompt names the update and how to answer it.
        if nothing and sum(self.heard.values()) == heard and "you were stopped doing" in text:
            self.really["woken for what an interrupted turn had just heard"] += 1
            nothing = False
        if nothing and sum(self.heard.values()) == heard and "your turn left" not in text and text not in self.raced:
            self.nothing.append([source, text[:400]])
            self.say("  NOTHING HERE for this wake")
        if source != "user" and not cancel and not self.paused:
            left = before - {i for i in self.heard if self.heard[i]}
            hold(not left, "a-woken-session-finds-what-woke-it", [source, text[:900], sorted(left)])
        hold(cancel or self.paused or not {i for i in before if not self.heard[i]},
             "the-agent-hears-each-act", sorted(before))
        steps = p.below(4)
        if not cancel:
            for _ in range(steps):
                self.step(p, prompt)
            if not interrupted or p.chance(40):
                self.answer(p)
                if self.waiting or self.ran_leaf:
                    self.batch(prompt)
                    self.answer(p)
        now = time.monotonic()
        for at in after:
            self.said = getattr(self, "said", 0) + 1
            self.due.append((now + 0.7 + at, f"Remark {self.said}."))
        if after:
            self.pump(0.7)
        if self.setup.get("silent") is None:
            self.finish(p, prompt, interrupted)

    def finish(self, p, prompt, interrupted):
        self.say("END", prompt, "interrupted" if interrupted else "")
        if interrupted:
            self.busy = False
            self.register("idle")
            self.really["interrupted"] += 1
            return
        moves = [
            (p.below(4) * 0.03, lambda: self.start_watch("Stop", prompt)),
            (p.below(8) * 0.05, lambda: stop()),
            (p.below(8) * 0.05, lambda: self.register("idle")),
        ]
        stopping = []

        def stop():
            if not self.paused:
                stopping.append(self.begin("hook", "--harness", "claude-code", "--if-claimed",
                                           stdin=self.payload("Stop", prompt)))
                self.really["hook Stop"] += 1

        start = time.monotonic()
        for at, move in sorted(moves, key=lambda m: m[0]):
            self.pump(until=lambda: time.monotonic() >= start + at)
            move()
        self.busy = False
        # A prompt queued behind the turn starts at once, but its hook waits for Stop's.
        hold(self.pump(until=lambda: all(s[3] for s in stopping), most=40), "hook-answers", "Stop")
        for s in stopping:
            hold(s[3].code == 0, "hook-answers", repr(s[3]))
        self.follow()

    def step(self, p, prompt):
        kind = p.below(5)
        if kind == 0:
            self.pump(p.below(10) / 10)
        elif kind == 1:
            self.comment()
            self.pump(p.below(10) / 10)
        elif kind == 2:
            self.command("page", "state", self.page)
        elif kind == 3:
            self.comment()
            self.answer(p)
        else:
            self.command("task", "create", self.page, "page", "--title", "Sort")
            # Its own task would be a reminder of its own.
            tasks = [e["id"] for e in self.events(self.page) if e["kind"] == "task" and e["author"] == "agent"]
            self.command("task", "status", self.page, tasks[-1], "done", "--text", "Sorted")
        if self.waiting or self.ran_leaf:
            self.batch(prompt)

    def batch(self, prompt):
        self.ran_leaf = False
        self.module("PostToolBatch", prompt)

    def server_of(self, page):
        return next((pid for pid, line in self.w.processes() if f" _serve {page} " in line), None)

    def serve(self, page):
        ran = self.command("server", "start", page, *(["--alongside"] if page != self.page else []))
        hold(ran.code == 0, "server-starts", repr(ran))
        self.urls[page] = ran.json["url"]

    def events(self, page=None):
        raw = b"".join((p / "events.jsonl").read_bytes() + b"\n" for p in ([page] if page else self.pages))
        found = []
        for line in raw.split(b"\n"):
            try:
                found.append(json.loads(line))
            except ValueError:
                pass
        return found

    def answer(self, p):
        """The agent answers what it was handed, but for the odd one it forgets."""
        for i, ref in [*self.refs.items()]:
            if p.chance(self.setup["forgets"]):
                self.really["left unanswered"] += 1
                del self.refs[i]
                continue
            ran = self.command("thread", "reply", ref, "--done", "--text", f"Answer to {i}")
            hold(ran.code == 0, "agent-command-lands", repr(ran))
            self.really["answered"] += 1
            self.refs.pop(i, None)
            self.replied_at[i] = time.monotonic()

    def waits(self):
        ran = self.command("wait")
        if ran.code:
            self.say("wait", ran.code, ran.err[:200])
            return
        said = self.h.whole(ran.json)
        self.batches(said["batches"])
        self.command("delivery", "ack", said["id"])
        self.really["leaf wait"] += 1

    def drain(self, p, seconds):
        """Idle for a time, opening a turn for whatever wakes the session."""
        until = time.monotonic() + seconds
        while time.monotonic() < until:
            self.pump(until=lambda: self.queue or time.monotonic() >= until)
            if self.queue:
                source, text, _ = self.queue.pop(0)
                # Claude Code takes a moment to open the turn.
                self.pump(p.below(6) / 10)
                more = [q for q in self.queue]
                self.turn(p, source, text)
                until = max(until, time.monotonic() + min(seconds, 4))
                del more

    # The steps

    def moment(self, p):
        return p.below(21) / 10 - 0.7

    def step_turn(self, p):
        self.turn(p)
        self.drain(p, p.below(20) / 10)

    def step_at_end(self, p):
        """A comment at a moment of a turn's end."""
        self.turn(p, after=[self.moment(p)])
        self.drain(p, 2)

    def step_two(self, p):
        """Two in a row, about a turn's end."""
        at = self.moment(p)
        self.turn(p, after=[at, at + p.below(12) / 10])
        self.drain(p, 3)

    def step_idle(self, p):
        """A comment to an idle session, and perhaps another while its wake is on its way."""
        self.comment()
        if p.chance(60):
            self.comment(p.below(25) / 10)
        self.drain(p, 4)

    def step_interrupt(self, p):
        """The user stops the turn, having commented or about to."""
        for _ in range(p.below(3)):
            self.comment(p.below(20) / 10)
        self.turn(p, interrupted=True, after=[self.moment(p)] if p.chance(60) else ())
        self.drain(p, 4)

    def step_resume(self, p):
        """The session's process ends and another takes it up, as a comment lands."""
        for _ in range(p.below(2)):
            self.comment(p.below(12) / 10)
        clean = p.chance(70)
        self.say("SESSION ENDS", "with its hook" if clean else "without")
        if self.follower in self.running:
            os.kill(self.follower[0][0], signal.SIGTERM)
        for entry in [*self.running]:
            if entry[0][1][0] == "_watch-rewake":
                os.killpg(entry[0][0], signal.SIGTERM)
        if clean:
            self.begin("session-end", stdin=self.payload("SessionEnd"))
        self.close_session()
        old = self.w.holder
        os.kill(old, signal.SIGTERM)
        self.pump(p.below(5) / 10)
        os.waitpid(old, 0)
        self.queue = []
        self.pump(p.of([0, 0.2, 1, 3]))
        self.w.hold()
        self.open_session()
        self.say("SESSION RESUMES")
        self.paused = False
        self.comment(p.below(30) / 10)
        self.begin("hook", "--harness", "claude-code", "--if-claimed",
                   stdin=self.payload("SessionStart", source="resume"))
        self.follower = None
        self.pump(p.below(10) / 10)
        self.follow()
        self.really["resumed"] += 1
        self.drain(p, 6)

    def step_background(self, p):
        """The user exits to the background, idle or amid a turn: Claude Code ends the session
        and goes on with its conversation in a new one, whose job's record says so."""
        for _ in range(p.below(3)):
            self.comment(p.below(20) / 10)
        amid = p.chance(60)
        if amid:
            before = {*self.refs}
            self.turn(p, interrupted=True)
            left = {*self.refs} - before
            # What the turn heard and left unanswered is told again where it goes on.
            answered = {e["parent"] for e in self.events() if e["kind"] == "reply" and not e.get("ephemeral")}
            self.unsure |= {i for i in self.sent if i not in answered}
        clean = p.of(["before", "before", "after", "never"])
        self.say("MOVES TO THE BACKGROUND", "amid a turn" if amid else "idle", "SessionEnd", clean)
        for entry in [*self.running]:
            if entry[0][1][0] == "_watch-rewake" or entry == self.follower:
                os.killpg(entry[0][0], signal.SIGTERM)
        last = self.w.session
        ending = self.payload("SessionEnd")
        if clean == "before":
            entry = self.begin("session-end", stdin=ending)
            if p.chance(50):
                self.pump(until=lambda: entry[3])
        self.close_session()
        old = self.w.holder
        os.kill(old, signal.SIGTERM)
        os.waitpid(old, 0)
        self.queue = []
        self.moves = getattr(self, "moves", 0) + 1
        self.w.session = f"moved{self.moves}"
        self.w.job = self.w.root / f"job{self.moves}"
        self.w.job.mkdir()
        (self.w.job / "state.json").write_text(json.dumps(
            {"sessionId": self.w.session, "movedFromSessionId": last, "name": "Shelves"}))
        kept = self.transcript.read_bytes() if self.transcript.exists() else b""
        self.transcript = self.w.root / f"moved{self.moves}.jsonl"
        self.transcript.write_bytes(kept)
        self.pump(p.of([0, 0.2, 1]))
        self.w.hold()
        self.open_session()
        self.paused, self.follower = False, None
        moved, since = len(self.wakes), time.monotonic()
        self.comment(p.below(30) / 10)
        entry = self.begin("hook", "--harness", "claude-code", stdin=self.payload("SessionStart", source="fork"))
        hold(self.pump(until=lambda: entry[3], most=40), "hook-answers", "SessionStart")
        hold(entry[3].code == 0, "hook-answers", repr(entry[3]))
        self.say("GOES ON AS", self.w.session, entry[3].out[:200])
        if clean == "after":
            self.begin("session-end", stdin=ending)
        self.follow()
        self.really["moved to the background"] += 1
        if amid and left and not self.slow:
            told = lambda: any("your turn left" in w["text"] for w in self.wakes[moved:]) or left <= {*self.replied_at}
            until = time.monotonic() + 20
            while not told() and time.monotonic() < until and not self.slow:
                self.drain(p, 1)
            hold(told() or self.slow, "a-moved-session-hears-what-its-turn-left",
                 [[self.sent.get(i, i) for i in left], [w["text"][:300] for w in self.wakes[moved:]]])
            self.really["told what the turn before the move left"] += 1
        self.drain(p, 6)

    def step_take(self, p):
        """Another session takes the page while the last one stands idle, as comments land."""
        for _ in range(p.below(3)):
            self.comment(p.below(30) / 10)
        self.pump(p.below(12) / 10)
        self.queue = []  # Those are the last session's.
        self.taken_at = float("inf")
        self.others.append((self.w.session, self.w.holder, self.socket))
        self.w.session = f"s{len(self.others) + 1}"
        self.w.hold()
        self.transcript = self.w.root / f"transcript{len(self.others)}.jsonl"
        self.refs, self.follower, self.paused = {}, None, False
        self.open_session()
        self.say("ANOTHER SESSION", self.w.session)
        self.prompts += 1
        prompt = f"prompt-{self.prompts}"
        self.busy = True
        self.register("busy")
        if p.chance(60):
            self.begin("hook", "--harness", "claude-code", "--if-claimed",
                       stdin=self.payload("SessionStart", source="startup"))
        self.start_watch("UserPromptSubmit", prompt)
        self.module("UserPromptSubmit", prompt, prompt="Take the page over")
        # What the last session heard and didn't answer is this one's to hear.
        answered = {e.get("answers") or e.get("parent") for e in self.events() if e["kind"] == "reply" and not e.get("ephemeral")}
        self.unsure |= {i for i in self.sent if i not in answered}
        for page in self.pages:
            ran = self.command("page", "claim", page, *(["--alongside"] if page != self.page else []))
            hold(ran.code == 0, "agent-command-lands", repr(ran))
        self.taken_at = time.monotonic()
        self.unsure |= {i for i in self.sent if i not in answered}
        for page in self.pages:
            self.serve(page)
        self.follow()
        self.batch(prompt)
        left = [s["text"] for i, s in self.sent.items() if s["at"] < self.taken_at and self.wants(i) and not self.heard[i]]
        hold(not left, "a-session-that-takes-a-page-hears-what-waits", left)
        self.answer(p)
        self.really["taken by another session"] += 1
        if p.chance(50):
            os.kill(self.others[-1][1], signal.SIGTERM)
            os.waitpid(self.others[-1][1], 0)
        at = self.moment(p)
        self.said = getattr(self, "said", 0) + 1
        self.due.append((time.monotonic() + 0.7 + at, f"Remark {self.said}."))
        self.pump(0.7)
        self.finish(p, prompt, False)
        self.drain(p, 4)

    def step_kill_server(self, p):
        """The page's server dies, and a comment waits for the next."""
        page = p.of(self.pages)
        pid = self.server_of(page)
        if pid:
            self.say("SERVER KILLED")
            os.kill(pid, signal.SIGKILL)
            self.server_kills += 1
            self.really["server killed"] += 1
        self.comment(p.below(20) / 10)
        self.drain(p, 7)
        if not self.server_of(page) and not any(e[0][1][0] == "_watch-rewake" for e in self.running):
            # Nothing watches from a resume to the first prompt, whose hook serves the page
            # again (`session-lifetime.md`, "Lifetime").
            self.really["a page waited for a prompt to be served"] += 1
            self.turn(p)
        if not self.server_of(page):
            self.say("NO SERVER YET")
            ok = self.pump(until=lambda: bool(self.server_of(page)) or self.queue, most=45)
            hold(ok, "a-page-stays-served", self.w.processes())
        self.drain(p, 3)

    def step_prompt_beside(self, p):
        """A comment lands on an idle session just as the user submits a prompt."""
        self.drain(p, 1.5)
        self.comment(p.below(12) / 10)
        self.turn(p)
        self.drain(p, 3)

    def step_compact(self, p):
        """The conversation is compacted partway through a turn."""
        self.comment(p.below(10) / 10)
        self.begin("hook", "--harness", "claude-code", "--if-claimed",
                   stdin=self.payload("SessionStart", source="compact"))
        self.turn(p)
        self.really["compacted"] += 1
        self.drain(p, 2)

    def step_hook_killed(self, p):
        """The prompt's hook dies as it hands over what waits."""
        if p.chance(70):
            self.comment()
            self.pump(p.below(6) / 10)
        self.turn(p, kill=(1 + p.below(14), p.of(["before", "after", "half"])))
        self.drain(p, 3)

    def step_undo(self, p):
        """The user takes back a comment, heard or not."""
        mine = [i for i in self.sent if i not in self.undone and self.sent[i]["text"].startswith("Remark")]
        if not mine:
            return self.step_idle(p)
        i = p.of(mine[-2:])
        self.undone[i] = True
        self.due.append((time.monotonic(), {"kind": "undo", "undoes": i}))
        self.drain(p, 3)

    # The whole

    def play(self, steps):
        from driver import Pick

        w = self.w
        ran = w.leaf("page", "init", self.page)
        hold(ran.code == 0, "page-init", repr(ran))
        self.h.saved = self.h.source
        self.h.write(self.h.source.files())
        self.open_session()
        self.h.serve()
        self.layer = self.h.layer()
        self.urls[self.page] = self.w.url
        for page in self.pages[1:]:
            ran = w.leaf("page", "init", page)
            hold(ran.code == 0, "page-init", repr(ran))
            for name, data in self.h.source.files().items():
                (page / name).parent.mkdir(parents=True, exist_ok=True)
                (page / name).write_bytes(data)
            self.serve(page)
            self.really["a second page held"] += 1
        self.follow()
        self.turn(Pick([0]))
        for name, numbers in steps:
            self.say("STEP", name)
            getattr(self, f"step_{name}")(Pick(numbers))
            self.really[f"step {name}"] += 1
        self.end()

    def end(self):
        from driver import Pick

        p = Pick([1, 1, 1, 1])
        # A turn after a pause sets the hooks going again.
        if self.paused:
            self.turn(p)
        ok = self.pump(until=lambda: not self.due and not self.posts, most=50)
        hold(ok, "gesture-answered", [self.due, self.posts])
        if self.slow:
            # A session with no watch has one message for the ending of a turn, and one
            # that Claude Code took and dropped leaves the comment to the user's next prompt
            # (`session-lifetime.md`, "Nudging a session with no watcher").
            self.drain(p, 12)
            self.turn(p)
        until = time.monotonic() + 45
        while time.monotonic() < until and [i for i in self.sent if self.wants(i) and not self.heard[i]]:
            self.drain(p, 1)
        self.drain(p, 7)
        self.judge()

    def wants(self, i):
        return i not in self.undone and self.sent[i]["text"].startswith("Remark")

    def judge(self):
        log = {e["id"]: e for e in self.events()}
        hold(not self.nothing, "a-woken-session-finds-what-woke-it", self.nothing)
        lost = [self.sent[i] for i in self.sent if self.wants(i) and not self.heard[i]]
        hold(not lost, "never-reached-the-agent", lost)
        twice = [[self.sent[i]["text"], n] for i, n in self.heard.items()
                 if n > 1 and i in self.sent and i not in self.unsure]
        hold(not twice, "reached-the-agent-twice", twice)
        for i in self.undone:
            undo = [e["id"] for e in log.values() if e.get("undoes") == i]
            hold(all(self.heard[u] <= 1 for u in undo) or i in self.unsure, "an-undo-is-said-once", undo)
        lines, spoke = Counter(), set()
        for e in log.values():
            if e["kind"] != "reply" or e["author"] != "agent":
                continue
            if e.get("ephemeral"):
                hold(e["parent"] not in spoke, "a-line-comes-before-the-answer", e)
                lines[e["parent"]] += 1
            else:
                spoke.add(e["parent"])
        hold(all(n == 1 for n in lines.values()), "a-round-has-one-line", lines)
        for i, sent in self.sent.items():
            named, told = [], set()
            for w in self.wakes:
                # A wake for a newer comment quotes an older one the agent has yet to answer.
                if "your turn left" not in w["text"] and w["text"] not in self.raced and i in w["names"] and {*w["names"]} <= told | {i}:
                    named.append(w)
                told |= {*w["names"]}
            hold(len(named) <= 1 or i in self.unsure, "woken-twice-for-one-comment",
                 [sent, [[w["source"], round(w["at"] - self.began, 2), w["text"][:300]] for w in named]])
            left = [w for w in self.wakes if i in w["names"] and "your turn left" in w["text"]]
            # A session that is handed it again may be reminded again (`reminded`).
            hold(len(left) <= 1 or i in self.unsure, "reminded-twice-of-one-comment",
                 [sent, [[w["source"], round(w["at"] - self.began, 2), w["text"][:300]] for w in left]])
            late = i in self.heard_at and self.heard_at[i] - sent["at"]
            if self.wants(i):
                self.delays.append(round(late, 2))
                hold(late < SOON or self.slow, "a-comment-waits-long", [sent, late])
        answered = {e.get("answers") or e.get("parent") for e in log.values()
                    if e["kind"] == "reply" and not e.get("ephemeral")}
        for page in self.pages:
            state = self.w.leaf("page", "state", page)
            hold(state.code == 0, "command-exit", repr(state))
            said = {a["id"] for a in state.json["activity"]["answers"]}
            wrong = [i for i in said if i in answered]
            hold(not wrong, "page-state-asks-again-for-an-answer", [wrong, state.json["activity"]])
            hold(self.server_of(page), "a-page-stays-served", f"{page.name} at the end")


STEPS = {"turn": 3, "at_end": 8, "two": 8, "idle": 5, "interrupt": 5, "resume": 5,
         "kill_server": 3, "compact": 2, "hook_killed": 3, "undo": 2,
         "prompt_beside": 3, "take": 4, "background": 4}


def generate(seed):
    rng = random.Random(seed)
    return {
        "seed": seed,
        "setup": {"forgets": rng.choice([0, 0, 0, 25]), "prompt": True, "pages": 1 + (rng.random() < 0.4),
                  "forks": rng.random() < 0.7, "luck": seed,
                  "deaf": 0.5 if rng.random() < 0.25 else 0},
        "steps": [[rng.choices(list(STEPS), list(STEPS.values()))[0],
                   [rng.randrange(10**6) for _ in range(40)]] for _ in range(rng.randint(3, 7))],
    }


def play(history):
    root = Path(tempfile.mkdtemp(prefix="lw", dir="/dev/shm"))
    c = None
    try:
        c = Claude(root, history["setup"])
        c.play(history["steps"])
        return {"ok": True, "really": c.really, "delays": c.delays, "log": c.log}
    except Fault as fault:
        return {"ok": False, "rule": fault.rule, "said": str(fault)[:6000], "really": c.really if c else {},
                "delays": c.delays if c else [], "log": c.log if c else [],
                "events": [json.dumps(e)[:400] for e in c.events()] if c else []}
    except Exception:
        said = traceback.format_exc()
        return {"ok": False, "rule": "player:" + said.strip().splitlines()[-1][:80], "said": said,
                "really": c.really if c else {}, "delays": [], "log": c.log if c else []}
    finally:
        if c:
            for _, pid, _ in c.others:
                try:
                    os.kill(pid, signal.SIGTERM)
                    os.waitpid(pid, 0)
                except (ProcessLookupError, ChildProcessError):
                    pass
            c.w.close()
        shutil.rmtree(root, ignore_errors=True)


def main():
    ask = argparse.ArgumentParser()
    ask.add_argument("--histories", type=int, default=100)
    ask.add_argument("--seconds", type=float, default=55)
    ask.add_argument("--jobs", type=int, default=5)
    ask.add_argument("--seed", type=int, default=120000000)
    ask.add_argument("--out", type=Path, default=Path("/tmp/history-fuzz-waking"))
    ask.add_argument("--replay", type=Path)
    ask.add_argument("--times", type=int, default=1)
    ask.add_argument("--only", help="the numbers of the steps to keep, as 0,2")
    a = ask.parse_args()
    world.preload()
    if a.replay:
        history = json.loads(a.replay.read_text())
        if a.only:
            history["steps"] = [history["steps"][int(n)] for n in a.only.split(",")]
        for _ in range(a.times):
            result = play(history)
            if a.times == 1:
                print("\n".join(result["log"]))
                print("\n".join(result.get("events", [])))
            print("held" if result["ok"] else result["said"][:3000])
        return
    a.out.mkdir(parents=True, exist_ok=True)
    until = time.monotonic() + a.seconds
    for job in range(a.jobs):
        if not os.fork():
            with open(a.out / f"job{job}.jsonl", "w") as rows:
                for seed in range(a.seed + job, a.seed + a.histories, a.jobs):
                    if time.monotonic() > until:
                        break
                    history = generate(seed)
                    result = play(history)
                    row = {k: result.get(k) for k in ("ok", "rule", "really", "delays")} | {"seed": seed}
                    if not result["ok"]:
                        (a.out / f"fail-{seed}.json").write_text(json.dumps(
                            {**history, "rule": result["rule"], "said": result["said"], "log": result["log"],
                             "events": result.get("events")}, indent=1))
                    rows.write(json.dumps(row) + "\n")
                    rows.flush()
            os._exit(0)
    for _ in range(a.jobs):
        os.wait()
    rows = [json.loads(x) for j in range(a.jobs) for x in (a.out / f"job{j}.jsonl").read_text().splitlines()]
    really: Counter = Counter()
    for r in rows:
        really.update(r["really"])
        if not r["ok"]:
            print(r["seed"], r["rule"])
    delays = sorted(d for r in rows for d in r["delays"])
    print(len(rows), "histories,", sum(r["ok"] for r in rows), "held")
    if delays:
        print("heard after, in seconds: half", delays[len(delays) // 2], "most", delays[-5:])
    print("really ran", dict(sorted(really.items())))


if __name__ == "__main__":
    main()
