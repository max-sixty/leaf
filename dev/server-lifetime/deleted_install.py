"""E1: the copy a server started from is deleted, as Claude Code's cache GC deletes an
orphaned version, while the server runs. What still answers?"""

import json
import shutil
import sys
import time

from lab import Lab, get, wait

lifetime = sys.argv[1] if len(sys.argv) > 1 else "persistent"
# "early": deleted before any tab opened; "late": after a tab read the page
when = sys.argv[2] if len(sys.argv) > 2 else "late"
lab = Lab(f"gc-{lifetime}-{when}")
try:
    old = lab.copy("old")
    page = lab.page(old, "alpha")
    if lifetime == "persistent":
        started = lab.serve(old, page, "--lifetime", "persistent")
    else:
        lab.session("s1")
        started = lab.serve(old, page, sid="s1")
    url = started["url"]
    base, _, token = url.partition("/?t=")
    q = f"?t={token}"
    print("started", url)

    def probe(label):
        for path in ("/", "/api/state", "/registry.json"):
            status, headers, body = get(f"{base}{path}{q}", timeout=30)
            shown = body[:200] if status != 200 else len(body)
            print(f"  {label:18} GET {path:16} {status} {shown}")

    def comment(label, text):
        status, headers, state = get(f"{base}/api/state{q}")
        event = {
            "kind": "comment",
            "text": text,
            "attempt": f"attempt-{text}"[:40],
            "anchor": {"section": "intro"},
            "revision": 1,
        }
        status, _, body = get(
            f"{base}/api/event{q}",
            data=json.dumps(event).encode(),
            headers={"Content-Type": "application/json"},
            timeout=30,
        )
        print(f"  {label:18} POST comment     {status} {body[:260]}")

    if when == "late":
        probe("before")
        comment("before", "one")
    time.sleep(4)  # its first pass, as any server has had long before an update
    shutil.rmtree(old)
    print("copy deleted")
    time.sleep(3)
    print("server alive", lab.alive(page))
    probe("deleted")
    comment("deleted", "two")
    html = page / "index.html"
    html.write_text(html.read_text().replace("plain here", "changed here"))
    time.sleep(1)
    probe("deleted+edit")
    status, _, body = get(f"{base}/api/state{q}")
    if status == 200:
        state = json.loads(body)
        print(
            "  active",
            state["active"] and state["active"]["revision"],
            "source_error",
            state.get("source_error"),
        )
    time.sleep(8)
    print("server alive", lab.alive(page))
    for line in (page / "observations.jsonl").read_text().splitlines():
        record = json.loads(line)
        if record.get("source") == "server" and record["type"] != "request":
            print("  obs", json.dumps(record)[:700])
finally:
    lab.close()
