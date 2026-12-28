#!/usr/bin/env python3
"""What the played person can do, one file under many names: say, look, screen, keys, wait,
browser, leave, note, open. `play.py` answers what is put in `~/desk/in`; `used.jsonl` keeps
every use with its times."""

import hashlib
import json
import pathlib
import subprocess
import sys
import time

HERE = pathlib.Path("/home/sam/desk")
NAME, ARGS = pathlib.Path(sys.argv[0]).name, sys.argv[1:]
BROWSER = ["node", "/opt/node-tools/node_modules/playwright/cli.js", "cli", "-s=me"]
SHOWN = "() => document.body ? document.body.innerText : ''"


def status():
    return json.loads((HERE / "status.json").read_text())


def ask(**what):
    path = HERE / "in" / f"{time.time_ns()}.json"
    path.with_suffix(".draft").write_text(json.dumps(what))
    path.with_suffix(".draft").rename(path)
    answer = path.with_suffix(".said")
    while not answer.exists():
        time.sleep(0.1)
    return answer.read_text()


def news(keep=True):
    mark, chat = HERE / ".seen", HERE / "chat.jsonl"
    said = [json.loads(x) for x in chat.read_text().splitlines()] if chat.exists() else []
    seen = int(mark.read_text()) if mark.exists() else 0
    if keep:
        mark.write_text(str(len(said)))
    return [s["text"] for s in said[seen:] if s["from"] == "agent"]


def browser(*words, raw=True):
    return subprocess.run([*BROWSER, *(["--raw"] if raw else []), *words], cwd=HERE,
                          capture_output=True, text=True, timeout=120)  # fmt: skip


def opened():
    """Open in the person's window what a program on their machine asked to open."""
    asked, mark = HERE / "opened.txt", HERE / ".opened"
    known = int(mark.read_text()) if mark.exists() else 0
    new = asked.read_text().split() if asked.exists() else []
    for address in new[known:]:
        browser("goto", address if "://" in address else f"file://{address}")
        print(f"[This has opened in your browser window: {address}]")
    mark.write_text(str(len(new)))
    return len(new) > known


def window():
    """Keep the window's words and a picture when they have changed, for the report."""
    said = browser("eval", SHOWN).stdout
    mark = hashlib.sha256(said.encode()).hexdigest()
    last = HERE / ".window"
    if len(said) < 8 or (last.exists() and last.read_text() == mark):
        return
    last.write_text(mark)
    at = f"{time.time():.1f}"
    browser("screenshot", f"--filename={HERE}/windows/{at}.png")
    with (HERE / "windows.jsonl").open("a") as log:
        log.write(json.dumps({"at": float(at), "words": said}) + "\n")


def tell():
    said, now = news(), status()
    print("\n\n".join(said) if said else "(nothing new in the terminal)")
    if now["menu"]:
        print(f"\n[The terminal is asking you something. Answer with ./keys]\n{now['menu']}")
    elif now["state"] == "gone":
        print("\n[No agent is running in the terminal.]")
    else:
        print(f"\n[The agent is {'idle' if now['state'] == 'idle' else 'working'}.]")


def wait():
    """Until the agent says something, stops or asks; the page changes; or, with `edit`, it
    has changed a file of the project."""
    edit = "edit" in ARGS
    limit = next((float(a) for a in ARGS if a.isdigit()), 240)
    began, idle, spoke = time.monotonic(), None, None
    first = browser("eval", SHOWN).stdout
    edits, looked = status()["edits"], 0.0
    while time.monotonic() - began < limit:
        now = status()
        if now["menu"] or now["state"] == "gone":
            break
        if edit and now["edits"] > (0 if "first" in ARGS else edits):
            print("[You see in the terminal that it has changed a file of the project.]")
            break
        idle = (idle or time.monotonic()) if now["state"] == "idle" else None
        if idle and time.monotonic() - idle > 4:
            break
        if not edit:
            spoke = spoke or (time.monotonic() if news(keep=False) else None)
            if spoke and time.monotonic() - spoke > 4:
                break
            if opened():
                time.sleep(2)
                break
            if time.monotonic() - looked > 3:
                looked = time.monotonic()
                fresh = set(browser("eval", SHOWN).stdout.split()) - set(first.split())
                if len([w for w in fresh if not any(c.isdigit() for c in w)]) >= 6:
                    print("[Something new shows in your browser window.]")
                    break
        time.sleep(0.4)
    opened()
    window()
    tell()


def main():
    code = 0
    if NAME == "say":
        print(ask(say=" ".join(ARGS)))
    elif NAME == "look":
        tell()
    elif NAME == "screen":
        print(ask(screen=ARGS[0] if ARGS else ""))
    elif NAME == "keys":
        ask(keys=ARGS)
        time.sleep(1)
        tell()
    elif NAME == "wait":
        wait()
    elif NAME in ("leave", "open"):
        print(ask(**{NAME: True}))
    elif NAME == "note":
        (HERE / "note.md").write_text(sys.stdin.read())
        print("Written down.")
    else:
        # As a hand does it: an element is pressed where it stands on the screen.
        done = browser(*ARGS, raw=False)
        print(done.stdout + done.stderr)
        code = done.returncode
        if ARGS[:1] not in (["screenshot"], ["snapshot"]):
            window()
    return code


if __name__ == "__main__":
    began = time.time()
    code = main()
    with (HERE / "used.jsonl").open("a") as log:
        log.write(json.dumps({"tool": NAME, "args": ARGS, "at": began, "until": time.time()}) + "\n")
    sys.exit(code)
