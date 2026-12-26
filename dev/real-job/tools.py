#!/usr/bin/env python3
"""The person's commands, one file under four names: chat, wait, away and browser.

`desk.json` beside it, which `run.py` writes, says where each agent's terminal is, what
request and browser command each has. Every use is logged to `used.jsonl` with its times.
"""

import hashlib
import json
import pathlib
import subprocess
import sys
import time

HERE = pathlib.Path(__file__).resolve().parent
NAME = pathlib.Path(sys.argv[0]).name


# Every word the page holds, and those it shows without anything being opened.
WORDS = """() => {
  const all = [], shown = [];
  const walk = (node) => {
    if (node.nodeType === 3) {
      const text = node.data.trim(), at = node.parentElement ?? node.getRootNode().host;
      if (!text || !at) return;
      all.push(text);
      if (at.checkVisibility({visibilityProperty: true, opacityProperty: true}) &&
          at.getClientRects().length) shown.push(text);
      return;
    }
    if (/^(SCRIPT|STYLE|TEMPLATE|NOSCRIPT)$/.test(node.nodeName)) return;
    for (const child of (node.shadowRoot ?? node).childNodes) walk(child);
    if (node.shadowRoot) for (const child of node.childNodes) walk(child);
  };
  walk(document.body);
  return JSON.stringify({url: location.href, title: document.title,
    scroll: scrollY, all: all.join(" "), shown: shown.join(" ")});
}"""


def looked(label, browser):
    """Keep what the window holds after the person acts in it, when it has changed: the
    page's words in `windows.jsonl` and a picture of the window in `windows/`. It is the
    person's own window, so nothing the page can tell is added to its readers."""
    said = subprocess.run(
        [*browser, "--raw", "eval", WORDS], cwd=HERE, capture_output=True, text=True
    ).stdout
    try:
        window = json.loads(said)
        window = json.loads(window) if isinstance(window, str) else window
    except ValueError:
        return
    if window["url"] == "about:blank":
        return
    mark = HERE / f".window-{label}"
    print_ = hashlib.sha256(json.dumps(window).encode()).hexdigest()
    if mark.exists() and mark.read_text() == print_:
        return
    mark.write_text(print_)
    reading(label, window["shown"], window["url"].split("?")[0].split("#")[0])
    at = time.time()
    picture = HERE / "windows" / f"{label}-{at:.1f}.png"
    picture.parent.mkdir(exist_ok=True)
    subprocess.run(
        [*browser, "screenshot", f"--filename={picture}"], cwd=HERE, capture_output=True
    )
    with (HERE / "windows.jsonl").open("a") as log:
        log.write(
            json.dumps({"label": label, "at": at, **window, "picture": picture.name})
            + "\n"
        )


# A person's pace: they read what was put in front of them since they last did something,
# at 230 words a minute, before they write or press again. It takes them at least 20
# seconds, and at most three minutes, since nobody reads all of a long page for one step.
READ, LEAST, MOST = 230 / 60, 20, 180
PRESSES = ("click", "dblclick", "press", "check", "uncheck", "select", "mousedown")


def reading(label, text, kind):
    """Count the words of `text` this person hasn't had before in their `kind` of window."""
    mark = HERE / f".pace-{label}.json"
    pace = json.loads(mark.read_text()) if mark.exists() else {}
    had = pace.setdefault("had", {}).setdefault(kind, {})
    now, new = {}, 0
    for word in text.split():
        now[word] = now.get(word, 0) + 1
        if now[word] > had.get(word, 0):
            had[word], new = now[word], new + 1
    if kind == "chat":
        pace["had"].pop("chat")
    if new:
        pace.setdefault("since", time.time())
        pace["due"] = pace.get("due", 0) + new
    mark.write_text(json.dumps(pace))


def paced(label):
    """Wait until they have read what they were given, and say how long that took."""
    mark = HERE / f".pace-{label}.json"
    pace = json.loads(mark.read_text()) if mark.exists() else {}
    if "last" not in pace and "since" not in pace:
        return 0
    need = max(LEAST, min(MOST, pace.get("due", 0) / READ))
    begun = max(pace.get("since", 0), pace.get("last", 0))
    left = max(0, begun + need - time.time())
    time.sleep(left)
    return round(left, 1)


def acted(label):
    mark = HERE / f".pace-{label}.json"
    pace = json.loads(mark.read_text()) if mark.exists() else {}
    pace.pop("since", None)
    mark.write_text(json.dumps({**pace, "due": 0, "last": time.time()}))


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
    reading(label, "\n".join(said), "chat")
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


def settled(desk, limit, done, spoke=lambda: False):
    """Wait until `done`, told how long this has waited, how long the agent has been
    idle and whether it worked meanwhile, says so, or until `spoke`."""
    started = time.monotonic()
    idle_since, worked = None, False
    while time.monotonic() - started < limit:
        now = status(desk)
        if now["menu"] or now["state"] == "exited" or spoke():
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
    acts = (
        bool(args) and args[0] != "--screen"
        if NAME == "chat"
        else NAME == "browser" and args[:1] and args[0] in PRESSES
    )
    waited = paced(label) if side.get("pace") and acts else 0
    if NAME == "chat":
        if not args:
            show(label, desk)
        elif args[0] == "--request":
            put(desk, {"say": side["request"]})
            print("Sent your request.")
        elif args[0] == "--keys":
            put(desk, {"keys": args[1:]})
            show(label, desk)
        elif args[0] == "--screen":
            put(desk, {"screen": args[1] if len(args) > 1 else ""})
            print((desk / "screen.txt").read_text())
        elif len(args) == 1 and not args[0].startswith("--"):
            put(desk, {"say": args[0]})
            print("Sent.")
        else:
            sys.exit('usage: ./chat A "your message"')
    elif NAME == "wait":
        heard = []

        def spoke():
            """In a review the person watches the terminal, so new words end the wait
            five seconds after they come, while the agent works on."""
            if side.get("review") and news(label, desk, keep=False):
                heard.append(time.monotonic())
            return bool(heard) and heard[-1] - heard[0] >= 5

        # Three seconds after it finishes, whether it answered here or on its page.
        settled(
            desk,
            min(600, float(args[0])) if args else 600,
            lambda _all, idle, worked: (
                (idle >= 3 and (worked or news(label, desk, keep=False)))
                or idle >= (15 if side.get("review") else 45)
            ),
            spoke,
        )
        show(label, desk)
    elif NAME == "away":
        least = 3 if side.get("pace") else 90
        settled(desk, 1500, lambda all_, idle, _worked: idle >= least and all_ >= 240)
        print("You are back at your desk. Your windows are as you left them.")
    else:
        code = subprocess.run([*side["browser"], *args], cwd=HERE).returncode
        if side.get("review") and args[:1] != ["screenshot"]:
            looked(label, side["browser"])
    if acts:
        acted(label)
    with (HERE / "used.jsonl").open("a") as log:
        log.write(
            json.dumps(
                {"label": label, "tool": NAME, "args": args, "at": started,
                 "until": time.time(), "code": code, "read_for": waited}
            ) + "\n"
        )  # fmt: skip
    sys.exit(code)


main()
