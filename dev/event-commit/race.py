"""The interleavings the check made ahead of the transaction makes possible, which
`kills.py` leaves to chance.

`same N`: four processes take each of N saves live at the same moment.
`reply N`: a tab's read and a reply that brings the version race over each of N saves.
`steps`: a save is killed after each write, fsync and rename it makes, by SIGKILL, with
one more process then finishing it, for a read, a stamp and a reply."""

import json
import os
import signal
import subprocess
import sys
import time
from pathlib import Path

from common import ROOT, WORK, fresh, html

from leaf.base.event_reader import read_events
from leaf.base.files import list_revisions
from leaf.log.events import build_threads
from leaf.records.event_contracts import append_admitted
from leaf.records.revisioning import activate_source
from leaf.records.transaction import PageTransaction
from leaf.source.revision_artifact import read_artifact, read_revision

READ = """
import sys
from pathlib import Path
from leaf.records.revisioning import activate_source
page = Path(sys.argv[1])
def bring(turn, threads): activate_source(page)
"""
STAMP = """
import sys
from pathlib import Path
from leaf.records.stamping import cmd_stamp
page = Path(sys.argv[1])
def bring(turn, threads): cmd_stamp(page, f"take {turn}")
"""
REPLY = """
import sys
from pathlib import Path
from leaf.agents.thread import post_reply
page = Path(sys.argv[1])
def bring(turn, threads):
    post_reply(page, {"parent": threads[0]}, f"take {turn}", validate_source=True,
               resolve=turn == "last")
"""
RACER = """
import json
for line in sys.stdin:
    turn, at, threads = json.loads(line)
    import time
    while time.time() < at: pass
    try:
        bring(turn, threads); print("ok", flush=True)
    except Exception as error:
        print(type(error).__name__, str(error)[:200].replace(chr(10), " "), flush=True)
"""
DYING = """
import json, os, signal
stop, threads = int(sys.argv[2]), json.loads(sys.argv[3])
made = 0
def counted(call):
    def counting(*args, **kwargs):
        global made
        done = call(*args, **kwargs)
        made += 1
        if made == stop: os.kill(os.getpid(), signal.SIGKILL)
        return done
    return counting
os.fsync, os.replace = counted(os.fsync), counted(os.replace)
import leaf.records.transaction as transaction
write = transaction.append_records_unlocked
def appending(f, records, events, context):
    class Log:
        def __getattr__(self, name): return getattr(f, name)
        def write(self, data):
            global made
            made += 1
            if made == stop:  # half the line lands
                f.write(data[: len(data) // 2]); f.flush()
                os.kill(os.getpid(), signal.SIGKILL)
            return f.write(data)
    return write(Log(), records, events, context)
transaction.append_records_unlocked = appending
bring("last", threads)
print("survived", made)
"""


def body(word):
    return html(
        f"<p id='p'>It says {word} here.</p><p id='q'>And {word} there.</p>"
        + (f"<p id='gone'>Only {word}.</p>" if word == "first" else "")
    )


def commented(name):
    page = fresh(name)
    (page / "index.html").write_text(body("first"))
    activate_source(page)
    threads = []
    for element, quote in (("p", "says first"), ("q", "And first"), ("gone", "Only")):
        with PageTransaction(page) as opened:
            threads.append(
                append_admitted(
                    opened,
                    {
                        "kind": "comment",
                        "author": "user",
                        "revision": 1,
                        "text": "Why?",
                        "anchor": {"element": element, "quote": quote},
                    },
                )[0]["id"]
            )
    return page, threads


def script(name, text):
    path = WORK / f"{name}.py"
    path.write_text(text)
    return path


def sound(page, saves):
    """Every version opens, there is one per save, and each thread stands where the live
    page shows it."""
    numbers = list_revisions(page)
    assert numbers == list(range(1, saves + 2)), (numbers, saves)
    documents = [read_artifact(page, number).html for number in numbers]
    assert len(set(documents)) == len(documents)
    events = read_events(page)
    named = [event["revision"] for event in events if "activation" in event]
    assert named == numbers, named
    live = read_revision(page, numbers[-1])
    for thread in build_threads(events, live.within).values():
        anchor = thread["anchor"]
        if thread["resolved"]:
            continue
        assert anchor is None or anchor["element"] in live.document.ids, thread
        if anchor and anchor.get("quote"):
            assert anchor["quote"] in live.document.html, thread
    return events


def race(name, roles, saves):
    page, threads = commented(name)
    racers = [
        subprocess.Popen(
            [sys.executable, script(f"{name}{i}", role + RACER), page],
            stdin=subprocess.PIPE,
            stdout=subprocess.PIPE,
            text=True,
            env=os.environ,
            cwd=ROOT,
        )
        for i, role in enumerate(roles)
    ]
    said = {}
    for turn in range(saves):
        (page / "index.html").write_text(body(f"take{turn}"))
        line = json.dumps([turn, time.time() + 0.05, threads]) + "\n"
        for racer in racers:
            racer.stdin.write(line)
            racer.stdin.flush()
        for racer in racers:
            answer = racer.stdout.readline().strip()
            said[answer] = said.get(answer, 0) + 1
    for racer in racers:
        racer.stdin.close()
        racer.wait()
    events = sound(page, saves)
    brought = {}
    for event in events:
        if "activation" in event:
            brought[event["kind"]] = brought.get(event["kind"], 0) + 1
    replies = [e["text"] for e in events if e["kind"] == "reply"]
    assert len(replies) == len(set(replies)), replies
    print(f"{name}: {saves} saves | answers {said} | versions brought by {brought}")


def steps():
    for name, role in (("read", READ), ("stamp", STAMP), ("reply", REPLY)):
        dying = script(f"dying-{name}", role + DYING)
        stop, before, after = 0, 0, 0
        while True:
            stop += 1
            page, threads = commented(f"steps-{name}-{stop}")
            held = read_events(page)
            (page / "index.html").write_text(body("last"))
            done = subprocess.run(
                [sys.executable, dying, page, str(stop), json.dumps(threads)],
                capture_output=True,
                text=True,
                env=os.environ,
                cwd=ROOT,
            )
            events = read_events(page)
            if done.returncode != -signal.SIGKILL:
                assert "survived" in done.stdout, done.stderr
                break
            if list_revisions(page) == [1]:
                before += 1
                assert events == held
            else:
                after += 1
                moved = next(e for e in events if e.get("revision") == 2)["moved"]
                assert moved[threads[2]] is None and moved[threads[1]] == {
                    "element": "q"
                }
            # The page still takes a comment, and the next read finishes the save.
            with PageTransaction(page) as opened:
                append_admitted(
                    opened,
                    {"kind": "comment", "author": "user", "revision": 1, "text": "Hm"},
                )
            activate_source(page)
            sound(page, 1)
            assert not activate_source(page).created
        print(
            f"{name}: killed at {stop - 1} steps | the old version was live after "
            f"{before}, the new after {after} | one version each once read again"
        )


which = sys.argv[1]
count = int(sys.argv[2]) if len(sys.argv) > 2 else 60
if which == "same":
    race("same", (READ,) * 4, count)
elif which == "reply":
    race("reply", (READ, REPLY, READ), count)
else:
    steps()
