"""Do a person's exact words reach the log, a tab, the agent and a server started again?

    python3 dev/history_fuzz/words.py [TEXTS] [--seed N]

Each text is drawn from what breaks readers: characters of every width, joined emoji,
right-to-left marks, line separators, NUL and other controls, half a surrogate pair,
Markdown and HTML, spaces at either end, and lengths past a pipe's and a socket's buffer.
Each is sent as a comment, as a letter's edit and as typed words. What was refused is
printed, so the two sides can be compared.
"""

import json
import random
import shutil
import sys
import tempfile
from pathlib import Path

import driver
import world

ODD = [
    "a", " ", "é", "e\u0301", "ß", "한", "漢字", "😀", "👩‍👩‍👧‍👦", "🇫🇷", "\u200f", "\u202e", "\u2028", "\u2029",
    "\u0085", "\ufeff", "\t", "\n", "\r\n", "\r", "\u0000", "\u001b", "\u007f", "\u000b", "\\", '"', "'", "`", "```\n",
    "<b>", "</script>", "<!--", "&amp;", "&", "*x*", "_", "[a](b)", "# ", "- ", "| a |", "$x$", "{{", "\ufffd", "\uffff",
    "\U0010ffff", "\\u0041", "%s", "%00", "\u00a0", "\u200b",
]
HALF = ["\ud83d", "\ude00"]


def main():
    many = int(next((a for a in sys.argv[1:] if a.isdigit()), 40))
    seed = int(sys.argv[sys.argv.index("--seed") + 1]) if "--seed" in sys.argv else 90000000
    rng = random.Random(seed)
    root = Path(tempfile.mkdtemp(prefix="lh", dir="/dev/shm"))
    h = driver.History(root / "w", {"session": True, "pi": False, "kills": 0})
    wrong, taken = [], {}
    try:
        h.w.leaf("page", "init", h.w.page)
        h.saved = h.source
        h.write(h.source.files())
        h.serve()
        h.layer()
        headers = {"Leaf-Layer": h.last_layer, "Leaf-View-Revision": "1"}
        held = None
        for n in range(many):
            parts = [rng.choice(ODD) for _ in range(rng.choice([1, 3, 10, 60]))]
            if rng.random() < 0.1:
                parts.insert(rng.randrange(len(parts) + 1), rng.choice(HALF))
            text = "".join(parts) * rng.choice([1, 1, 1, 1, 700])
            kind = rng.randrange(3)
            if kind == 2:
                body = {"context": "general", "expect": [held] if held else [], "record": {"attempt": f"typing-{n:012d}", "text": text}}
                answer = h.w.request("POST", "/api/draft", body)
                if answer and answer[0] == 200:
                    held = body["record"]["attempt"]
                    said = [d for d in json.loads(json.dumps(h.w.request("GET", "/api/drafts")[1]["drafts"])).values()]
                    if text not in [x for d in said for x in driver.strings(d)]:
                        wrong.append(f"typed {n} {text[:40]!r}: {str(said)[:200]!r}")
                else:
                    print("refused typed", n, ascii(text[:60]), str(answer)[:160].encode("utf-8", "replace").decode())
                continue
            command = {"revision": 1, "attempt": f"attempt-words-{n:06d}"}
            command |= [{"kind": "comment", "text": text, "viewing": ["g-opt"]},
                        {"kind": "action", "widget": "dr", "verb": "edit", "detail": {"value": text}, "answered": True}][kind]
            answer = h.w.request("POST", "/api/event", command, headers)
            if answer and answer[1].get("ok"):
                taken[answer[1]["event"]["id"]] = (n, text)
            else:
                print("refused sent", n, kind, ascii(text[:60]), str(answer)[:160].encode("utf-8", "replace").decode())

        def compare(events, where):
            by = {e["id"]: e for e in events if "id" in e}
            for id, (n, text) in taken.items():
                e = by.get(id)
                got = e and (e.get("text") if e["kind"] == "comment" else e["detail"]["value"])
                if got != text:
                    at = next((i for i, (a, b) in enumerate(zip(got or "", text)) if a != b), min(len(got or ""), len(text)))
                    wrong.append(f"{where}: {n} differs at {at}: {ascii(text[at - 3:at + 9])} came as {ascii((got or '')[at - 3:at + 9])}")

        lines = (h.w.page / "events.jsonl").read_bytes().split(b"\n")[:-1]
        compare([json.loads(line) for line in lines], "the log")
        printed = h.w.leaf("page", "events", h.w.page)
        compare([json.loads(line) for line in printed.out.split("\n") if line], "page events")
        waited = h.w.leaf("wait", h.w.page, timeout=60)
        heard = [e for b in waited.json["batches"] for e in b["events"]]
        gone = {id for id in taken if id not in {e["id"] for e in heard}}
        kept, whole = {k: v for k, v in taken.items() if k not in gone}, dict(taken)
        comments = [id for id in gone if any(json.loads(x)["id"] == id and json.loads(x)["kind"] == "comment" for x in lines)]
        if comments:
            wrong.append(f"the agent isn't handed {len(comments)} comments")
        taken.clear()
        taken.update(kept)
        compare(heard, "wait")
        taken.clear()
        taken.update(whole)
        h.w.leaf("server", "stop", h.w.page)
        h.w.leaf("server", "start", h.w.page)
        compare(h.w.request("GET", "/api/state")[1]["events"], "a server started again")
    finally:
        h.w.close()
        shutil.rmtree(root, ignore_errors=True)
    print(f"{len(taken)} sent and kept")
    for line in wrong:
        print("WRONG", line.encode("utf-8", "replace").decode()[:400])
    sys.exit(bool(wrong))


if __name__ == "__main__":
    world.preload()
    main()
