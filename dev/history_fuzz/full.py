"""The disk fills as a person sends and types, and then has room again.

    python3 dev/history_fuzz/full.py FOLDER

FOLDER is on a file system of a few megabytes, for `page/` alone. What was refused must be
sent again by its tab and land once; what was answered must be there.
"""

import collections
import json
import shutil
import sys
import tempfile
import time
from pathlib import Path

import driver
import world


def main():
    small = Path(sys.argv[1])
    root = Path(tempfile.mkdtemp(prefix="lh", dir="/dev/shm"))
    h = driver.History(root / "w", {"session": True, "pi": False, "kills": 0})
    wrong, ran = [], collections.Counter()
    shutil.rmtree(small / "page", ignore_errors=True)
    try:
        (small / "page").mkdir()
        h.w.page.symlink_to(small / "page")
        said = h.w.leaf("page", "init", h.w.page)
        assert said.code == 0, said
        h.saved = h.source
        h.write(h.source.files())
        h.serve()
        h.layer()
        filler = small / "filler"
        answered, held = {}, None
        for n in range(24):
            full = n % 4 in (1, 2)
            if full:
                with filler.open("ab", buffering=0) as f:
                    size = 65536
                    while size:
                        try:
                            assert f.write(b"x" * size) == size
                        except (OSError, AssertionError):
                            size //= 2
                # A few bytes of room, so that a line can land in part.
                with filler.open("r+b") as f:
                    f.truncate(max(0, filler.stat().st_size - 4096 * (n % 3)))
            else:
                filler.unlink(missing_ok=True)
            command = {"kind": "comment", "revision": 1, "text": f"Said {n}" + " on" * 3000, "viewing": ["g-opt"], "attempt": f"attempt-full-{n:08d}"}
            write = {"context": "general", "expect": [held] if held else [], "record": {"attempt": f"typing-{n:012d}", "text": f"Typed {n}" + " on" * 3000}}
            for path, body in (("/api/event", command), ("/api/draft", write)):
                headers = {"Leaf-Layer": h.last_layer, "Leaf-View-Revision": "1"}
                answer = h.w.request("POST", path, body, headers)
                ok = answer and answer[0] == 200 and answer[1].get("ok", True)
                ran[("full " if full else "") + ("taken" if ok else f"refused {answer and answer[0]}")] += 1
                if not ok and path == "/api/event" and answer and answer[1].get("final"):
                    wrong.append(f"a send refused for good: {str(answer)[:300]}")
                if not ok:
                    if not full:
                        wrong.append(f"refused with room to spare: {str(answer)[:400]}")
                    filler.unlink(missing_ok=True)
                    for _ in range(5):
                        answer = h.w.request("POST", path, body, headers)
                        ok = answer and answer[0] == 200 and answer[1].get("ok", True)
                        if ok:
                            break
                        time.sleep(0.5)
                    else:
                        wrong.append(f"refused once there was room again: {str(answer)[:400]}")
                if ok and path == "/api/event":
                    answered[command["attempt"]] = answer[1]["event"]["id"]
                elif ok:
                    held = write["record"]["attempt"]
            drafts = h.w.request("GET", "/api/drafts")
            if held and held not in json.dumps(drafts):
                wrong.append(f"typed words lost at {n}: {str(drafts)[:300]}")
        filler.unlink(missing_ok=True)
        if not h.w.server_pid():
            wrong.append("the server has gone")
        found = collections.defaultdict(list)
        for line in (h.w.page / "events.jsonl").read_bytes().split(b"\n")[:-1]:
            try:
                e = json.loads(line)
                found[e.get("attempt")].append(e["id"])
            except ValueError:
                ran["torn lines"] += 1
        for attempt, id in answered.items():
            if found[attempt] != [id]:
                wrong.append(f"{attempt} answered as {id}, in the log as {found[attempt]}")
        state = h.w.request("GET", "/api/state")
        shown = json.dumps(state)
        for n in range(24):
            if f"Said {n} " not in shown:
                wrong.append(f"Said {n} isn't shown")
        ran["left"] = len(world.staged(h.w.page))
    finally:
        h.w.close()
        shutil.rmtree(root, ignore_errors=True)
        for p in small.iterdir():
            shutil.rmtree(p) if p.is_dir() else p.unlink()
    print(json.dumps(ran))
    for line in wrong:
        print("WRONG", line)
    sys.exit(bool(wrong))


if __name__ == "__main__":
    world.preload()
    main()
