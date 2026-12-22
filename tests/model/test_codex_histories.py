"""Seeded histories of a stand-in Codex against Leaf's hooks, adapter and commands."""
import html, json, os, random, re, shutil
from pathlib import Path
import pytest
from conftest import CLAUDE_IDENTITY
from interact_support import adapter_lease, append_carried_log_record, codex_loop, record_claim
from datetime import datetime, UTC
class CodexRollout:
    def __init__(self, path, session="codex-thread"):
        self.path = path; self.write("session_meta", id=session)
    def write(self, kind, **payload):
        stamp = datetime.now(UTC).isoformat(timespec="milliseconds").replace("+00:00", "Z")
        with self.path.open("a") as f: f.write(json.dumps({"timestamp": stamp, "type": kind, "payload": payload}) + "\n")
    def started(self, t): self.write("event_msg", type="task_started", turn_id=t)
    def completed(self, t): self.write("event_msg", type="task_complete", turn_id=t)
    def aborted(self, t): self.write("event_msg", type="turn_aborted", turn_id=t)
    def hooked(self, output):
        a = json.loads(output); stop = "decision" in a
        text = f'<hook_prompt hook_run_id="stop:0">{html.escape(a["reason"])}</hook_prompt>' if stop else a["hookSpecificOutput"]["additionalContext"]
        self.write("response_item", type="message", role="user" if stop else "developer", content=[{"type": "input_text", "text": text}])
from leaf.agents import codex as codex_model
from leaf.agents import codex_adapter as ca
from leaf.agents import delivery as dm
from leaf.agents import thread as thread_model
from leaf.base import codex_transcript, sessions, leases, state as st
from leaf.base.harnesses import codex as chm
from leaf.base.refusals import Refused
from leaf.commands import codex_run, delivery_ack, hook_transport, hooks, session as session_model
from leaf.log import event_log
from leaf.records.transaction import acknowledged

MAIN = hasattr(ca, "offer_queued_delivery")
SEEDS = range(int(os.environ.get("SIM_FROM", 0)), int(os.environ.get("SIM_TO", 40)))
OUT = os.environ.get("SIM_OUT")
SID = "codex-thread"

class Crash(BaseException):
    pass

class Codex:
    def __init__(self, seed, pages, rollout, monkeypatch, capsys):
        self.r = random.Random(seed); self.pages = pages; self.rollout = rollout
        self.mp = monkeypatch; self.capsys = capsys
        self.turn = None; self.n = 0; self.queue = []; self.active = False
        self.unread = []; self.acks = []
        self.comments = {}; self.entries = {}; self.answered = set()
        self.log = []; self.bad = []; self.crash_queue = False
        self.nested = 0
        monkeypatch.setattr(ca, "queue_delivery", self.accept)
        self.harness = chm.CodexHarness(SID, "Codex")
        self.pending = []
        self.desktop = bool(os.environ.get("SIM_DESKTOP"))
        if self.desktop:
            monkeypatch.setenv("CODEX_INTERNAL_ORIGINATOR_OVERRIDE", "Codex Desktop")
            from contextlib import contextmanager
            from leaf.agents import codex_desktop as cd
            self.cd = cd
            @contextmanager
            def router(): yield self
            monkeypatch.setattr(cd, "_router", router)
        self.start_adapter()
        real = hook_transport.freeze_delivery
        def freeze(*a, **k):
            if self.nested:
                self.nested = 0
                self.racing = self.hook("PostToolUse")
            return real(*a, **k)
        self.racing = ""
        if not MAIN:
            monkeypatch.setattr(hook_transport, "freeze_delivery", freeze)

    # adapter
    def start_adapter(self):
        self.lease = adapter_lease(SID); self.watch = session_model.Watch(self.harness)
        assert self.watch.acquire()
        if not MAIN: self.offers = ca.Offers("codex", self.harness)
    def stop_adapter(self):
        self.watch.release(); leases.release_lease(self.lease)
    def sending(self, env, route):
        """Leaf hands over now: whatever the model already holds is a known repeat."""
        for b in env["batches"]:
            for e in b["events"]:
                if e["id"] in self.entries: self.bad.append(("KNOWN-REPEAT-SENT:" + route, e["text"][:5], self.entries[e["id"]][0]))
    def accept(self, _c, _s, prompt):
        self.sending(dm.read_delivery(re.search(r'id="(\w+)"', prompt)[1]), "queue")
        self.queue.append(prompt)
        if self.crash_queue:
            self.crash_queue = False
            raise Crash
    def passes(self):
        if MAIN:
            if codex_model.recover_codex_acks(SID): return True
            if ca.offer_queued_delivery("codex", SID): return True
            return bool(session_model.read_watch_pass(self.watch, None, deliver=lambda t: ca.capture_batch(SID, t.transaction, t.batch, work=t.work)).delivered)
        return codex_run.adapter_pass(self.watch, self.offers)

    # the desktop app's router
    def owner(self, _s):
        if self.r.random() < .15: raise ValueError("no owner")
        return "window"
    def start(self, _o, _s, params):
        from leaf.agents.app_server import AppServerRequestRejected
        x = self.r.random()
        if x < .1: raise AppServerRequestRejected("refused")
        out = params["toolOutput"]["output"]
        self.sending(dm.inline_delivery(out)[0], "start")
        if x < .5: return {"turn": {"id": self.run_start(out)}}
        if x < .65: self.run_start(out)
        elif x < .85: self.pending.append(out)
        raise OSError("lost")
    def run_start(self, out):
        if self.turn is None:
            self.n += 1; self.turn = f"t{self.n}"; self.active = False; self.unread = []; self.acks = []
            self.rollout.started(self.turn)
        self.rollout.write("event_msg", type="item_completed", turn_id=self.turn, item={"type": "FunctionCallOutput", "id": "f", "name": "leaf_delivery", "output": out})
        self.reached(dm.inline_delivery(out)[0], "start")
        return self.turn
    def op_late(self):
        if self.pending: self.run_start(self.pending.pop(0))
    def op_expire(self):
        where = self.cd if hasattr(self.cd, "SETTLE_WINDOW") else ca
        was = where.SETTLE_WINDOW; where.SETTLE_WINDOW = -1
        reached = {i for i in self.entries}
        before = self.failed()
        try: self.op_pass()
        finally: where.SETTLE_WINDOW = was
        for i in self.failed() - before:
            if i in reached: self.bad.append(("failed-though-read", self.comments[i][2]))
    def failed(self):
        return {e.get("responds") or e["parent"] for p in self.pages for e in event_log.read_events(p) if e["kind"] == "reply" and e.get("failure")}

    # hooks
    def hook(self, event, **payload):
        held = self.capsys.readouterr().out
        hooks.cmd_hook("codex", {"hook_event_name": event, "session_id": SID, "turn_id": self.turn,
            "transcript_path": str(self.rollout.path), **payload})
        return self.capsys.readouterr().out
    def enter(self, output):
        if not output: return
        self.rollout.hooked(output)
        a = json.loads(output)
        ctx = a["reason"] if "decision" in a else a["hookSpecificOutput"]["additionalContext"]
        inline = dm.inline_delivery(ctx)
        if inline:
            env = inline[0]
            self.sending(env, "inline")
            self.reached(env, "inline")
            if env["ack"] == "required": self.acks.append(env["id"])
        elif re.match(r"Leaf has \d+ update", ctx):
            did = re.search(r'<leaf-delivery id="(\w+)"', ctx)[1]
            self.pointed(did, "hook-pointer")
    def pointed(self, did, how):
        ids = {e["id"] for b in dm.read_delivery(did)["batches"] for e in b["events"]}
        for d, h in self.unread:
            other = {e["id"] for b in dm.read_delivery(d)["batches"] for e in b["events"]}
            if ids & other and h == how and how == "hook-pointer" and self.last_hook != "Stop":
                self.bad.append(("pointed-twice-in-turn", self.turn))
        if self.last_hook == "Stop":  # the newest pointer stands for the ones before it
            self.unread = []
        self.unread.append((did, how))
    def reached(self, env, how, noted=False):
        for b in env["batches"]:
            for e in b["events"]:
                if e["id"] not in self.comments: continue
                prior = self.entries.setdefault(e["id"], [])
                if prior:
                    self.bad.append((f"dup:{how}" + (":noted" if noted else ""), e["text"][:5], prior[0], self.turn))
                prior.append((how, self.turn))

    # ops
    def op_comment(self):
        page = self.r.choice(self.pages); i = len(self.comments)
        text = f"c{i:03d} " + ("漢" * 4000 if self.r.random() < .2 else "short")
        e = append_carried_log_record(page, {"kind": "comment", "author": "user", "text": text})
        self.comments[e["id"]] = (page, e["seq"], i)
    def op_two_comments(self):
        self.op_comment(); self.op_pass(); self.op_comment(); self.op_pass()
    def open(self, prompt):
        self.n += 1; self.turn = f"t{self.n}"; self.active = False; self.unread = []; self.acks = []
        if self.r.random() < .8: self.rollout.started(self.turn)
        else: self.late = True
        self.last_hook = "UserPromptSubmit"
        out = self.hook("UserPromptSubmit", prompt=prompt)
        if not self.rollout.path.read_text().count(f'"task_started", "turn_id": "{self.turn}"'):
            self.rollout.started(self.turn)
        self.enter(out)
        m = re.search(r'<leaf-delivery id="(\w+)"', prompt)
        if m: self.pointed(m[1], "queue-pointer")
    def op_prompt(self):
        if os.environ.get("SIM_ORDER") and self.queue: return self.op_dispatch()
        if self.turn is None: self.open("do it")
    def op_dispatch(self):
        if self.turn is None and self.queue: self.open(self.queue.pop(0))
    def op_step(self, calm=False):
        if self.turn is None: return
        outs = []
        self.last_hook = "PostToolUse"
        for _ in range(self.r.randint(1, 3)):
            self.nested = 0 if calm else int(self.r.random() < .3)
            out = self.hook("PostToolUse"); self.nested = 0
            outs += [self.racing, out]; self.racing = ""
        x = 1 if calm else self.r.random()
        if x < .1: return self.op_interrupt()
        if x < .15: return self.op_crash()
        for o in outs: self.enter(o)
    def op_agent(self, keen=False):
        if self.turn is None: return
        for did in self.acks:
            if keen or self.r.random() < .9:
                try: delivery_ack.cmd_delivery_ack(did)
                except Refused as e: self.log.append(f"ack refused {e}"[:80])
        self.acks = []
        left = []
        for did, how in self.unread:
            if keen or self.r.random() < .7:
                self.capsys.readouterr()
                try:
                    part = delivery_ack.cmd_delivery_read(did)
                    while part.get("next"):
                        part = delivery_ack.cmd_delivery_read(did, part=part["part"] + 1)
                except Refused as e: self.log.append(f"read refused {e}"[:80]); continue
                self.reached(dm.read_delivery(did), how, "delivery-repeated" in self.capsys.readouterr().err)
            else: left.append((did, how))
        self.unread = left
        for i in list(self.entries):
            if i not in self.answered and (keen or self.r.random() < .5):
                page = self.comments[i][0]
                try: thread_model.post_reply(page, {"parent": i, "responds": i}, "Done.")
                except Refused as e: self.log.append(f"reply refused {e}"[:80]); continue
                self.answered.add(i)
    def op_stop(self):
        if self.turn is None: return
        self.last_hook = "Stop"
        out = self.hook("Stop", **({"stop_hook_active": True} if self.active else {}))
        if out and "decision" in json.loads(out):
            self.active = True; self.enter(out)
        else:
            self.enter(out) if out else None
            self.rollout.completed(self.turn); self.turn = None
    def op_interrupt(self):
        if self.turn is None: return
        self.rollout.aborted(self.turn)
        if self.r.random() < .7: self.hook("Interrupt")
        self.turn = None
    def op_crash(self):
        """The Codex process dies, and the user starts it again and prompts."""
        self.stop_adapter()
        self.turn = None
        sessions.ensure_session(SID, {"pid": os.getppid() if self.n % 2 else os.getpid()})
        gen = sessions.session_record(SID)
        for p in self.pages:
            record_claim(p, id=SID, harness="codex", agent="Codex", pid=gen["owner"]["pid"], turn=gen["turn"], turn_opened=gen["turn_opened"], turn_closed=gen["turn_closed"])
        self.start_adapter()
        self.open("resume")
    def op_pass(self):
        for _ in range(3):
            if not self.passes(): break
    def op_restart(self):
        self.stop_adapter(); self.start_adapter()
    def op_queue_crash(self):
        self.crash_queue = True
        try: self.op_pass()
        except Crash: self.op_restart()
        self.crash_queue = False
    def op_compact(self):
        if self.turn:
            self.rollout.write("compacted", message="summary", replacement_history=[])
            self.hook("SessionStart", source="compact")

    def check(self, op):
        self.log.append(op)
        if MAIN: return
        for p in self.pages:
            cur = acknowledged(event_log.read_events(p))
            for i, (page, seq, n) in self.comments.items():
                if page == p and seq <= cur and i not in self.entries and i not in self.failed():
                    self.bad.append(("acked-unread", n, op))
    def quiesce(self):
        for _ in range(25):
            self.op_pass()
            if self.turn:
                self.op_step(calm=True); self.op_agent(keen=True); self.op_step(calm=True); self.op_agent(keen=True)
                self.op_stop()
            elif self.queue: self.op_dispatch()
            else:
                quiet = 0
                while quiet < 2 and not self.queue and not self.turn:
                    before = len(self.failed())
                    if self.desktop: self.op_expire()
                    self.op_pass()
                    if self.pending: self.op_late()
                    quiet = quiet + 1 if len(self.failed()) == before and not getattr(getattr(self, "offers", None), "handed", None) else 0
                if not self.queue and not self.turn: break
        else: self.bad.append(("never-quiet",))
        self.check("quiesce")
    def missing(self): return [n for i, (_, _, n) in self.comments.items() if i not in self.entries and i not in self.failed()]

WEIGHTS = dict(comment=5, two_comments=1, prompt=2, dispatch=3, step=6, agent=5, stop=3, interrupt=1, crash=.5, **{"pass": 6}, restart=.7, queue_crash=.5, compact=.5)

if os.environ.get("SIM_DESKTOP"): WEIGHTS.update(late=1.5, expire=.7)
for k in os.environ.get("SIM_OFF", "").split(): WEIGHTS[k] = 0
@pytest.mark.parametrize("seed", SEEDS)
def test_history(seed, page_dir, codex_loop, monkeypatch, capsys, tmp_path):
    other = tmp_path / "other"; shutil.copytree(page_dir, other)
    codex_loop(page_dir); codex_loop(other)
    sessions.close_session_turn(SID)
    rollout = CodexRollout(tmp_path / "rollout.jsonl")
    codex_transcript.sync_transcript_turn(SID, rollout.path)
    c = Codex(seed, [page_dir, other], rollout, monkeypatch, capsys)
    c.last_hook = ""
    try:
        c.open("start")
        names, w = zip(*WEIGHTS.items())
        for _ in range(40):
            op = c.r.choices(names, w)[0]
            getattr(c, "op_" + op)(); c.check(op)
        c.quiesce()
        prompted = c.missing()
        if prompted:
            c.op_prompt(); c.quiesce()
        lost = c.missing()
        res = dict(seed=seed, comments=len(c.comments), needs_prompt=prompted, lost=lost, bad=[list(map(str, b)) for b in c.bad], log=c.log)
        if OUT:
            with open(OUT, "a") as f: f.write(json.dumps(res) + "\n")
    finally:
        c.stop_adapter()
