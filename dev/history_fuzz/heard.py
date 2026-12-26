"""Does the agent hear each act once, while people go on sending and the server is killed?

    python3 dev/history_fuzz/heard.py [SECONDS] [--seed N] [--no-kills] [--hooks]

Two tabs send comments without a pause. The agent waits, acknowledges what it is handed
and waits again. A wait is sometimes killed, whose words may then come again, and so may
those of an acknowledgement that was. With `--hooks` a turn's first hook runs at the same
moment as each wait, and the transcript says the model saw what the hook added.
"""

import argparse
import collections
import json
import os
import random
import shutil
import signal
import sys
import tempfile
import threading
import time
from pathlib import Path

import driver
import world


def main():
    ask = argparse.ArgumentParser()
    ask.add_argument("seconds", type=int, nargs="?", default=30)
    ask.add_argument("--seed", type=int, default=90000000)
    ask.add_argument("--no-kills", action="store_true")
    ask.add_argument("--hooks", action="store_true")
    ask.add_argument("--show", action="store_true", help="print each wait that failed")
    a = ask.parse_args()
    rng = random.Random(a.seed)
    root = Path(tempfile.mkdtemp(prefix="lh", dir="/dev/shm"))
    h = driver.History(root / "w", {"session": True, "pi": False, "kills": 0})
    w, ran, wrong = h.w, collections.Counter(), []
    sent, over, doubt = {}, threading.Event(), set()
    handed = collections.Counter()
    # The passes of the loop that handed each act over. A wait's delivery stands until it is
    # acknowledged (`session-lifetime.md`), so a hook that opens another turn beside it is
    # handed the same acts, and only a later pass hands an act twice.
    passes, now = collections.defaultdict(set), 0

    def tab(n):
        r, k = random.Random(f"{a.seed}-{n}"), 0
        while not over.is_set():
            k += 1
            command = {"kind": "comment", "revision": 1, "text": f"Tab {n} says {k}", "viewing": ["g-opt"], "attempt": f"attempt-{n}-{k:08d}"}
            while True:
                answer = w.request("POST", "/api/event", command, {"Leaf-Layer": h.last_layer, "Leaf-View-Revision": "1"})
                if answer and answer[1].get("ok"):
                    sent[answer[1]["event"]["id"]] = command["text"]
                    break
                time.sleep(0.1)
            time.sleep(r.random() * 1.5)

    try:
        w.leaf("page", "init", w.page)
        h.saved = h.source
        h.write(h.source.files())
        h.serve()
        h.layer()
        h.run = lambda *args, **how: (w.leaf(*args, **how), None)  # No model of the log here.
        tabs = [threading.Thread(target=tab, args=(n,), daemon=True) for n in range(2)]
        for t in tabs:
            t.start()
        until, last, prompt = time.monotonic() + a.seconds, False, 0
        while True:
            if time.monotonic() > until and not last:
                over.set()
                for t in tabs:
                    t.join(30)
                last = True
            if not w.server_pid():
                w.leaf("server", "start", w.page)
            if last and all(handed[i] for i in sent):
                break
            if last and ran["waits after the last"] > 6:
                break
            ran["waits after the last"] += last
            now += 1
            kill = not a.no_kills and not last and rng.random() < 0.3
            begun = w.begin("wait", w.page)
            hook = None
            if a.hooks and rng.random() < 0.6:
                time.sleep(rng.random() * 0.4)
                prompt += 1
                payload = {"hook_event_name": "UserPromptSubmit", "session_id": w.session, "prompt_id": f"prompt-{prompt}",
                           "transcript_path": str(w.root / "transcript.jsonl"), "cwd": str(w.root), "prompt": "Go on"}
                hook = w.begin("hook", "--harness", "claude-code", stdin=json.dumps(payload))
            if not a.no_kills and not last and rng.random() < 0.3 and (pid := w.server_pid()):
                time.sleep(rng.random())
                try:
                    os.kill(pid, signal.SIGKILL)
                    ran["servers killed"] += 1
                except ProcessLookupError:
                    pass
            if hook:
                said = w.finish(hook)
                ran["hooks"] += 1
                context = ""
                for line in filter(None, said.out.split("\n")):
                    context += (json.loads(line).get("hookSpecificOutput") or {}).get("additionalContext", "")
                records = [{"type": "user", "promptId": f"prompt-{prompt}", "message": {"content": "Go on"}}]
                if context:
                    records.append({"type": "attachment", "attachment": {"type": "hook_additional_context", "content": [context], "hookName": "UserPromptSubmit"}})
                with open(w.root / "transcript.jsonl", "a") as f:
                    f.writelines(json.dumps(r) + "\n" for r in records)
                ids = {e["id"] for b in h.handed(context) for e in b["events"]}
                ran["handed by hooks"] += len(ids)
                for i in ids:
                    handed[i] += 1
                    passes[i].add(now)
            try:
                said = w.finish(begun, timeout=25 if last or a.hooks else 60, kill_after=rng.random() * 1.2 if kill else None)
            except AssertionError:
                ran["waits with nothing due"] += 1
                continue
            if said.code < 0:
                ran["waits killed"] += 1
                doubt |= set(sent)
                continue
            if said.code:
                ran[f"waits that ended {said.code}"] += 1
                if a.show:
                    print(said)
                continue
            ran["waits"] += 1
            batch = said.json
            ids = [e["id"] for b in h.whole(batch)["batches"] for e in b["events"]]
            if len(ids) != len(set(ids)):
                wrong.append(f"one wait handed an act twice: {ids}")
            for i in set(ids):
                handed[i] += 1
                passes[i].add(now)
            ack = w.leaf("delivery", "ack", batch["id"])
            if ack.code:
                wrong.append(f"an acknowledgement failed: {ack!r}"[:500])
        lost = [i for i in sent if not handed[i]]
        twice = [i for i in sent if len(passes[i]) > 1 and i not in doubt]
        ran["handed by a wait and the hook beside it"] = sum(handed[i] > len(passes[i]) for i in sent)
        ran["sent"], ran["handed twice"] = len(sent), len([i for i in sent if handed[i] > 1])
        if lost:
            wrong.append(f"{len(lost)} never reached the agent: {[sent[i] for i in lost][:5]}")
        if twice:
            wrong.append(f"{len(twice)} reached it twice with no wait killed: {[(sent[i], handed[i]) for i in twice][:5]}")
    finally:
        over.set()
        w.close()
        shutil.rmtree(root, ignore_errors=True)
    print(json.dumps(ran))
    for line in wrong:
        print("WRONG", line)
    sys.exit(bool(wrong))


if __name__ == "__main__":
    world.preload()
    main()
