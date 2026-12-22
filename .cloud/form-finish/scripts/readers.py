"""Fresh readers on the live page, one picture a move, who say what a press will do before it.

    uv run python .tmp/readers.py OUT --root CHECKOUT --page plan-new [--view wide|phone] [-n 2]
"""

import argparse
import base64
import json
import os
import re
import subprocess
import tempfile
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path

from leaf_dev.browser import Window, launch, load, settle, tab
from leaf_dev.serving import served_page, serving_source

PAGES = Path(__file__).resolve().parent.parent / ".cloud/form-finish/pages"
VIEWS = {"wide": Window((1280, 800), False), "phone": Window((390, 844), True)}
BACK = "You no longer want to ask for anything. Take it back so that Claude has no answer from you, and put the page back to how you found it."
AWAY = "You went to lunch and have just come back, so the page has been loaded again. Without pressing anything, say whether Claude has your answer, and which."
JOBS = {
    "plan": (
        "Claude made this page so you can choose your pottery studio's booking plan.",
        [
            "Choose the School plan for 12 teachers. Before you send anything, say what Claude will be told when you do. Then let Claude know that is what you want.",
            AWAY,
            "You've changed your mind: it should be 8 teachers. Make sure that is what Claude has from you now.",
            BACK,
        ],
    ),
    "email": (
        "Claude made this page so you can settle how your restaurant's booking email looks.",
        [
            "You want a serif heading and a pill button. Before you send anything, say what Claude will be told when you do. Then let Claude know that is what you want.",
            AWAY,
            "You've changed your mind: a square button instead, the rest as it is. Make sure that is what Claude has from you now.",
            BACK,
        ],
    ),
    "tickets": (
        "Claude made this page so you can say what should happen to each ticket from your ferry desk.",
        [
            "Answer the first two tickets only: do the ferry times this week, with the note “before the clocks change”, and refuse the refund one. Then let Claude know.",
            AWAY,
            "You've changed your mind: the refund ticket should wait until next month. Make sure that is what Claude has from you now.",
            BACK,
        ],
    ),
    "release": (
        "Claude made this page so you can decide whether a release goes out on Thursday.",
        [
            "You want to hold the release. Let Claude know.",
            AWAY,
            "You've changed your mind: ship it. Make sure that is what Claude has from you now.",
            BACK,
        ],
    ),
}
RULES = """You are a person using a web page for the first time, in a {w} by {h} window{touch}. {setting}

I will show you the window after every move. You can't see the page's code, only the picture. Answer every picture with one JSON object and nothing else:
{{"thinking": "one sentence: what you see and why this move", "move": "click", "x": 0, "y": 0, "expect": "what you think this press will do, said before you know"}}
Other moves: {{"move": "scroll", "dy": 500}} (over the point x, y if you give one), {{"move": "drag", "x": 0, "y": 0, "to_x": 0, "to_y": 0}}, {{"move": "key", "key": "Tab"}}, {{"move": "type", "text": "words for the field that has focus"}}, {{"move": "hover", "x": 0, "y": 0}}. To replace what a field holds, click it, press ControlOrMeta+a, then type.
When you believe the step is finished, answer {{"thinking": "...", "move": "done", "claude_has": "what Claude has been told, word for word where the page shows it, or nothing", "how_you_know": "what on the page says so", "sure": "0 to 10, how sure you are of claude_has", "unsure": "any moment you weren't sure, or none"}}.
If you're stuck, answer with "move": "stuck" and say why in "thinking". Coordinates are pixels in the picture, from its top left. Behave as an ordinary person would: don't hunt through menus unless you need to."""
HIT = """([x, y]) => { const e = document.elementFromPoint(x, y); if (!e) return null; const b = e.closest('button, label, input, select, summary, a, textarea') || e;
  return (b.className && String(b.className).split(' ')[0] || b.localName) + ' | ' + (b.getAttribute('aria-label') || b.innerText || '').replace(/\\s+/g, ' ').trim().slice(0, 60); }"""


class Reader:
    """One `claude -p` conversation fed pictures over stream-json."""

    def __init__(self, cwd, model):
        env = {
            k: v
            for k, v in os.environ.items()
            if not k.startswith(("CLAUDE", "LEAF", "CODEX"))
        }
        env["TMPDIR"] = str(cwd)
        command = ["claude", "-p", "--safe-mode", "--tools", "", "--model", model]
        command += ["--no-session-persistence", "--input-format", "stream-json"]
        command += ["--output-format", "stream-json", "--verbose"]
        self.proc = subprocess.Popen(
            command,
            stdin=subprocess.PIPE,
            stdout=subprocess.PIPE,
            stderr=open(cwd / "err.txt", "w"),
            text=True,
            cwd=cwd,
            env=env,
        )
        self.cost = 0

    def ask(self, words, picture=None):
        content = [{"type": "text", "text": words}]
        if picture:
            data = base64.b64encode(picture).decode()
            source = {"type": "base64", "media_type": "image/png", "data": data}
            content.append({"type": "image", "source": source})
        said = {"type": "user", "message": {"role": "user", "content": content}}
        self.proc.stdin.write(json.dumps(said) + "\n")
        self.proc.stdin.flush()
        for line in self.proc.stdout:
            event = json.loads(line)
            if event.get("type") == "result":
                self.cost = event.get("total_cost_usd", 0)
                return event.get("result") or ""
        raise RuntimeError("the reader ended")

    def close(self):
        self.proc.stdin.close()
        self.proc.terminate()
        self.proc.wait()


def parse(said):
    found = re.search(r"\{.*\}", said, re.S)
    try:
        return json.loads(found[0]) if found else {"move": "stuck", "thinking": said}
    except json.JSONDecodeError:
        return {"move": "again", "thinking": said[:400]}


def read(out, root, name, view, n, model):
    setting, steps = JOBS[re.split(r"-", name)[0].replace("emailtop", "email")]
    window = VIEWS[view]
    here = out / f"{name}-{view}-{n}"
    if (here / "said.json").exists():
        return
    here.mkdir(parents=True, exist_ok=True)
    said = {"page": name, "view": view, "n": n, "steps": []}
    reader = Reader(here, model)
    try:
        with (
            tempfile.TemporaryDirectory() as scratch,
            serving_source(root, PAGES / f"{name}.html", Path(scratch)) as address,
            launch("chromium") as browser,
            tab(browser, window, motion="no-preference") as page,
        ):
            load(page, address)
            log = served_page.get().directory / "events.jsonl"
            shot = 0

            def picture():
                nonlocal shot
                settle(page)
                page.wait_for_timeout(500)
                seen = page.screenshot()
                (here / f"{shot:02d}.png").write_bytes(seen)
                shot += 1
                return seen

            for number, step in enumerate(steps, 1):
                if step == AWAY:
                    page.wait_for_timeout(1500)
                    page.reload()
                    settle(page)
                moves = []
                words = f"Step {number}: {step}\n\nHere is the window now."
                if number == 1:
                    touch = ", on a phone" if window.touch else ""
                    w, h = window.size
                    words = RULES.format(w=w, h=h, touch=touch, setting=setting) + "\n\n" + words
                for _ in range(24):
                    move = parse(reader.ask(words, picture()))
                    at = [move.get("x"), move.get("y")]
                    if move["move"] in ("click", "drag", "hover") and None not in at:
                        move["hit"] = page.evaluate(HIT, at)
                    moves.append(move)
                    kind = move["move"]
                    if kind in ("done", "stuck"):
                        break
                    words = "The window after that move."
                    if kind == "click":
                        if window.touch:
                            page.touchscreen.tap(*at)
                        else:
                            page.mouse.click(*at)
                    elif kind == "hover":
                        page.mouse.move(*at)
                        page.wait_for_timeout(700)
                    elif kind == "scroll":
                        if window.touch:
                            page.evaluate(
                                "dy => scrollBy({top: dy, behavior: 'instant'})", move["dy"]
                            )
                        else:
                            middle = (window.size[0] / 2, window.size[1] / 2)
                            page.mouse.move(*(at if None not in at else middle))
                            page.mouse.wheel(0, move["dy"])
                    elif kind == "drag":
                        page.mouse.move(*at)
                        page.mouse.down()
                        page.mouse.move(move["to_x"], move["to_y"], steps=6)
                        page.mouse.up()
                    elif kind == "key":
                        page.keyboard.press(move["key"])
                    elif kind == "type":
                        page.keyboard.type(move["text"])
                    else:
                        words = "I couldn't read that as one JSON object. The window now."
                page.wait_for_timeout(1200)
                events = [json.loads(line) for line in log.read_text().splitlines()]
                chose = [
                    e for e in events if e.get("verb") == "choose" or e.get("kind") == "undo"
                ]
                said["steps"].append(
                    {
                        "step": number,
                        "moves": moves,
                        "log": [json.dumps(e.get("detail") or e["kind"])[:500] for e in chose],
                    }
                )
            said["last"] = reader.ask(
                "The job is over. In two or three plain sentences: where on this page did you have to guess, did any button's words mislead or puzzle you (name them), and what would have made it obvious? Say so if nothing did."
            )
            said["cost"] = reader.cost
    finally:
        reader.close()
    (here / "said.json").write_text(json.dumps(said, indent=1, ensure_ascii=False))
    ends = [step["moves"][-1]["move"] for step in said["steps"]]
    counts = [len(step["moves"]) for step in said["steps"]]
    print(name, view, n, counts, ends, round(said["cost"], 2), flush=True)


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("out", type=Path)
    parser.add_argument("--root", type=Path, required=True)
    parser.add_argument("--page", action="append", required=True)
    parser.add_argument("--view", action="append")
    parser.add_argument("-n", type=int, default=2)
    parser.add_argument("--par", type=int, default=3)
    parser.add_argument("--model", default="claude-opus-5-6")
    a = parser.parse_args()
    jobs = [
        (a.out.resolve(), a.root.resolve(), name, view, n, a.model)
        for n in range(a.n)
        for view in a.view or ["wide"]
        for name in a.page
    ]

    def one(job):
        try:
            read(*job)
        except Exception as error:
            print("failed", job[2:5], repr(error)[:600], flush=True)

    with ThreadPoolExecutor(a.par) as pool:
        list(pool.map(one, jobs))


main()
