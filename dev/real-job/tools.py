#!/usr/bin/env python3
"""The person's commands, one file under four names: chat, wait, away and browser.

`desk.json` beside it, which `run.py` writes, says where each agent's terminal is, what
request and browser command each has. Every use is logged to `used.jsonl` with its times.
"""

import json
import pathlib
import subprocess
import sys
import time

HERE = pathlib.Path(__file__).resolve().parent
NAME = pathlib.Path(sys.argv[0]).name


def lines(path):
    return [json.loads(line) for line in path.open()] if path.exists() else []


def status(desk):
    return json.loads((desk / "status.json").read_text())


def news(label, desk, *, keep=True):
    """What the agent said since the person last looked."""
    mark = HERE / f".seen-{label}"
    seen = int(mark.read_text()) if mark.exists() else 0
    chat = lines(desk / "chat.jsonl")
    if keep:
        mark.write_text(str(len(chat)))
    return [entry["text"] for entry in chat[seen:] if entry["from"] == "agent"]


def show(label, desk):
    said, now = news(label, desk), status(desk)
    print("\n\n".join(said) if said else "(nothing new in the chat)")
    if now["menu"]:
        print(f"\n[The terminal is asking you:]\n{now['menu']}")
    elif now["state"] == "exited":
        print("\n[The agent's terminal has closed.]")
    else:
        busy = now["state"] not in ("idle", None)
        print(f"\n[Agent {label} is {'working' if busy else 'idle'}.]")


def put(desk, request):
    path = desk / "in" / f"{time.time_ns()}.json"
    draft = path.with_suffix(".draft")
    draft.write_text(json.dumps(request))
    draft.rename(path)
    while path.exists():
        time.sleep(0.1)


def settled(desk, limit, done):
    """Wait until `done`, told how long this has waited, how long the agent has been
    idle and whether it worked meanwhile, says so."""
    started = time.monotonic()
    idle_since, worked = None, False
    while time.monotonic() - started < limit:
        now = status(desk)
        if now["menu"] or now["state"] == "exited":
            return
        if now["state"] == "idle":
            idle_since = idle_since or time.monotonic()
            if done(time.monotonic() - started, time.monotonic() - idle_since, worked):
                return
        else:
            idle_since, worked = None, True
        time.sleep(0.4)


def main():
    if len(sys.argv) < 2 or sys.argv[1] not in ("A", "B"):
        sys.exit(f"usage: ./{NAME} A ...")
    label, args = sys.argv[1], sys.argv[2:]
    side = json.loads((HERE / "desk.json").read_text())[label]
    desk = pathlib.Path(side["desk"])
    started, code = time.time(), 0
    if NAME == "chat":
        if not args:
            show(label, desk)
        elif args[0] == "--request":
            put(desk, {"say": side["request"]})
            print("Sent your request.")
        elif args[0] == "--keys":
            put(desk, {"keys": args[1:]})
            show(label, desk)
        elif len(args) == 1:
            put(desk, {"say": args[0]})
            print("Sent.")
        else:
            sys.exit('usage: ./chat A "your message"')
    elif NAME == "wait":
        # Three seconds after it finishes, whether it answered here or on its page.
        settled(
            desk,
            600,
            lambda _all, idle, worked: (
                (idle >= 3 and (worked or news(label, desk, keep=False))) or idle >= 45
            ),
        )
        show(label, desk)
    elif NAME == "away":
        settled(desk, 1500, lambda all_, idle, _worked: idle >= 90 and all_ >= 240)
        print("You are back at your desk. Your windows are as you left them.")
    else:
        code = subprocess.run([*side["browser"], *args], cwd=HERE).returncode
    with (HERE / "used.jsonl").open("a") as log:
        log.write(
            json.dumps(
                {"label": label, "tool": NAME, "args": args, "at": started,
                 "until": time.time(), "code": code}
            ) + "\n"
        )  # fmt: skip
    sys.exit(code)


main()
