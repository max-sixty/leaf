"""Plays one person on each page and logs every step with the clock: visit.py [REQUEST-SIDE-RUN...], into visits/<request>-<side>-<run>.json.

The person is a fresh agent with one tool, `page`, whose commands do what a hand does in a real browser and answer with
what then stands in the window (`see.js`), so it reads only what it has scrolled to. This process carries each command
out and is the one clock: `t0` is when a command arrived and `t1` when its answer left, so what lies between one `t1` and
the next `t0` is the player thinking and writing. A picture is kept of every step under .tmp/seconds/pictures."""

import base64
import json
import os
import queue
import re
import subprocess
import sys
import tempfile
import threading
import time
import uuid
from concurrent.futures import ThreadPoolExecutor
from contextlib import contextmanager, nullcontext
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path

from leaf_dev import ROOT, plain_html
from leaf_dev.arms import environment
from leaf_dev.browser import WINDOWS, headless_shell, tab
from leaf_dev.eval_user import CLIPBOARD_PERMISSIONS, COPY_SPY
from leaf_dev.sandbox import scratch
from leaf_dev.serving import live_copies
from leaf_dev.sessions import run_agent
from leaf_dev.traces import trace_result, trace_summary

HERE = Path(__file__).parents[1]
OUT, WORK = HERE / os.environ.get("SECONDS_OUT", "visits"), ROOT / ".tmp/seconds"
MODEL = "claude-opus-5-6"
INDEX = {entry["name"]: entry for entry in json.loads((HERE / "requests/index.json").read_text())}
BEFORE = json.loads((HERE / "requests/beforehand.json").read_text())
SEE = (Path(__file__).parent / "see.js").read_text().split("\n", 1)[1]
CHROME = ".lf-chrome, [data-lf-runtime]"  # the runtime's own name for its surfaces (readings/passages.ts, LEAF_SURFACE)


class Fresh(plain_html.StaticHandler):
    """Nothing is cached, so that a page's own scripts are never an old copy."""

    def end_headers(self):
        self.send_header("Cache-Control", "no-store")
        super().end_headers()


plain_html.StaticHandler = Fresh


@contextmanager
def attended(copy):
    """Hold a Leaf page for a session that waits on it, as its author's does when the person opens the page."""
    env = environment(XDG_STATE_HOME=str(copy.state), CLAUDE_CODE_SESSION_ID=str(uuid.uuid4()), CLAUDE_PID=str(os.getpid()))
    leaf = str(copy.arm / "bin/leaf")
    subprocess.run([leaf, "page", "claim", str(copy.directory)], env=env, capture_output=True, check=True, timeout=120)
    over, live = threading.Event(), []

    def keep_waiting():
        while not over.is_set():
            live[:] = [subprocess.Popen([leaf, "wait", str(copy.directory)], env=env, stdout=subprocess.PIPE, stderr=subprocess.DEVNULL, text=True)]
            told = live[0].communicate()[0]
            if over.is_set():
                return
            with (WORK / "waits.log").open("a") as f:
                f.write(told[-900:] + "\n")
            if found := re.search(r"leaf delivery (?:ack|acknowledge)\S* (\S+?)[\"'`\s]", told):
                subprocess.run([leaf, "delivery", "ack", found[1]], env=env, capture_output=True, timeout=60)
            over.wait(1)

    held = threading.Thread(target=keep_waiting, daemon=True)
    held.start()
    try:
        yield
    finally:
        over.set()
        for process in live:
            process.kill()
        held.join(10)


CLIENT = """#!/bin/bash
printf '%s\\0' "$@" | curl -s --noproxy '*' --data-binary @- http://127.0.0.1:{port}/
"""

HOW = """You use the page with one command, `{page}`. It works the browser as a hand would, and answers with what then stands in the window: the words you can see, in order, with each control numbered, like `[4 button] Save`.

  page look                    what's in the window now
  page scroll down             nearly one window on; `up` goes back; `page scroll down 3` goes three windows. It scrolls what the pointer is over
  page click 4                 presses control 4 of the last answer. `page click "some words"` presses those words, `page click 640 300` that point
  page type "words"            types where the cursor is; click into a box first
  page press Enter             presses a key, or a chord such as Control+a
  page choose 4 "Option"       picks from a menu
  page mark "some words"       drags over those words, to select them
  page hover 4                 points without pressing
  page reload, page back
  page wait 2                  waits two seconds
  page say "words"             sends a message to the assistant in the chat beside the page

The picture of the window is always in {picture}: look at it with Read when how it looks matters, such as a drawing or a mark with no words. The window is {window}. Run one command at a time and look at its answer before the next. Use the page only as a person would: don't run other programs, read its source or files, open other addresses, or look around this machine."""

PROMPT = """You are the person who typed this request to an assistant:

<request>
{request}
</request>

You use web pages all day, and this work is yours, so you know its terms. You haven't used this kind of page before.

It has come back with a page, open in front of you.

{how}

Do it in two parts.

Part one: find the answers to these three questions on the page. Read as you really would. What you know from your own request, or from working it out yourself, doesn't count: if the page doesn't tell you, the answer is `unsaid`. As soon as you have all three, say so with `{page} answers yes no unsaid`, giving your own three in order.
{questions}

Part two: leave what you came to leave, and then anything else you want done. {decides} If the page has a place for it, leave it there, and finish it, so that it's done and you could close the page. Where the page has no place for it, say it in the chat with `{page} say`. What you send in either place is delivered; nobody will reply while you're here, so don't wait for an answer. Send nothing that you don't really want to say. Then run `{page} done`.

After that, report what happened, plainly. Leave a list empty if there is nothing for it."""
STR = {"type": "string"}
LIST = lambda words: {"type": "array", "items": STR, "description": words}
REPORT = {
    "type": "object",
    "properties": {
        "passages": {**LIST("for each of the three questions, the page's exact words that answer it, or empty"), "minItems": 3, "maxItems": 3},
        "left": {**STR, "description": "what you left, where (which control, or the chat), and what the page then showed; empty if you left nothing"},
        "wanted_to_and_could_not": LIST("each thing you wanted to do on the page and couldn't, naming the control or what was missing"),
        "misled": LIST("each thing that made you think or do something wrong, quoted, and what you then found"),
        "slowed": LIST("each thing that cost you time without stopping you"),
        "finished": {"type": "boolean", "description": "whether you did all you came for"},
    },
    "required": ["passages", "left", "wanted_to_and_could_not", "misled", "slowed", "finished"],
    "additionalProperties": False,
}


def decides(name):
    wanted = json.loads(os.environ.get("SECONDS_WISHES", "{}")).get(name) or BEFORE[name]["decides"]
    return f"What you came to leave: {wanted}." if wanted else "You came only to read this or pass it on, so there may be nothing to leave."


class Browser:
    """One window: does a command, waits until the window stands still, and says what stands in it."""

    def __init__(self, view, window, pictures):
        self.view, self.touch, (self.w, self.h), self.pictures = view, window.touch, window.size, pictures
        self.seen, self.notes, self.last, self.steps = set(), [], None, []
        self.devtools = view.context.new_cdp_session(view)
        view.on("dialog", self.dialog)
        view.on("download", lambda d: self.notes.append(f"(the browser saved a file: {d.suggested_filename})"))
        view.context.on("page", lambda p: self.notes.append("(a new tab opened)"))
        self.at, self.height = (self.w / 2, self.h / 2), None

    def dialog(self, dialog):
        self.notes.append(f'(the browser asked: "{dialog.message}", and you agreed)')
        dialog.accept()

    def see(self):
        for _ in range(20):
            try:
                return self.view.evaluate(SEE)
            except Exception as error:  # the page is being replaced
                if "context" not in str(error).lower() and "navigat" not in str(error).lower():
                    raise
                self.view.wait_for_timeout(100)
        raise RuntimeError("the page never came back")

    def still(self, since):
        """Look until 180 ms have passed with nothing changed; the last change is when the page had settled."""
        now, changed = self.see(), since
        quiet = time.monotonic()
        while time.monotonic() - quiet < 0.18 and time.monotonic() - since < 6:
            self.view.wait_for_timeout(50)
            again = self.see()
            if again["sig"] != now["sig"]:
                now, changed = again, time.monotonic()
                quiet = changed
        return now, changed - since

    def words_at(self, phrase):
        """The run of words standing in the window that says `phrase`."""
        want, words = re.findall(r"\S+", phrase), [w for w in self.last["words"] if len(w) > 3]
        bare = lambda w: re.sub(r"\W+", "", w).lower() or w
        # The words as they stand first, so that "Comment…" is the box and not a page's "comment".
        for same in (lambda w: w, bare):
            for i in range(len(words) - len(want) + 1):
                if want and all(same(words[i + j][1]) == same(w) for j, w in enumerate(want)):
                    return words[i], words[i + len(want) - 1]
        return None

    def place(self, args):
        """Where a press lands, and what on: a control's number, a point, or words."""
        if len(args) == 2 and all(re.fullmatch(r"\d+(\.\d+)?", a) for a in args):
            x, y = map(float, args)
            near = [c for c in self.last["controls"] if abs(c["x"] - x) < 12 and abs(c["y"] - y) < 12]
            return x, y, near[0] if near else {"kind": "point", "name": f"{args[0]}, {args[1]}"}
        if re.fullmatch(r"\[?\d+\]?", args[0]):
            n = int(args[0].strip("[]"))
            found = next((c for c in self.last["controls"] if c["n"] == n), None)
            if not found:
                raise ValueError(f"no control {n} stands in the window")
            return found["x"], found["y"], found
        phrase = " ".join(args)
        for c in self.last["controls"]:
            if not c["mute"] and c["name"].lower() == phrase.lower():
                return c["x"], c["y"], c
        found = self.words_at(phrase)
        if not found:
            raise ValueError(f"those words don't stand in the window: {phrase}")
        return (found[0][5] + found[0][6]) / 2, found[0][4], {"kind": "words", "name": phrase, "leaf": found[0][2]}

    def act(self, name, args):
        view, mouse = self.view, self.view.mouse
        if name == "look":
            return None
        if name == "click":
            x, y, target = self.place(args)
            self.at = (x, y)
            if self.touch:
                view.touchscreen.tap(x, y)
            else:
                mouse.move(x, y, steps=4)
                mouse.click(x, y)
            return target
        if name == "hover":
            x, y, target = self.place(args)
            self.at = (x, y)
            mouse.move(x, y, steps=4)
            return target
        if name == "mark":
            found = self.words_at(" ".join(args))
            if not found:
                raise ValueError("those words don't all stand in the window")
            a, b = found
            if self.touch:  # a finger holds a word, then the page's handles are dragged: the selection itself is what both leave
                raise ValueError("holding a finger on words doesn't select them here; press them instead")
            mouse.move(a[5] + 1, a[4])
            mouse.down()
            mouse.move((a[5] + b[6]) / 2, (a[4] + b[4]) / 2, steps=5)
            mouse.move(b[6] - 1, b[4], steps=5)
            mouse.up()
            self.at = (b[6], b[4])
            return {"kind": "words", "name": " ".join(args)}
        if name == "type":
            words = " ".join(args)
            view.keyboard.type(words) if len(words) < 400 else view.keyboard.insert_text(words)
            return None
        if name == "press":
            view.keyboard.press(args[0])
            return None
        if name == "choose":
            x, y, target = self.place(args[:1])
            handle = view.evaluate_handle("([x, y]) => { let e = document.elementFromPoint(x, y); while (e?.shadowRoot) e = e.shadowRoot.elementFromPoint(x, y); return e.closest('select') }", [x, y]).as_element()
            if not handle:
                raise ValueError("that isn't a menu the browser draws; press it instead")
            options = [o.strip() for o in handle.evaluate("e => [...e.options].map(o => o.textContent.trim())")]
            wanted = " ".join(args[1:])
            pick = next((o for o in options if o == wanted), None) or next((o for o in options if wanted.lower() in o.lower()), None)
            if pick is None:
                raise ValueError(f"it offers {options}")
            handle.select_option(index=options.index(pick))
            return {**target, "chose": pick}
        if name == "reload":
            view.reload(wait_until="load")
            return None
        if name == "back":
            view.go_back()
            return None
        if name == "wait":
            view.wait_for_timeout(min(float(args[0]) if args else 1, 20) * 1000)
            return None
        raise ValueError(f"no such command: {name}")

    def picture(self, name):
        data = self.devtools.send("Page.captureScreenshot", {"format": "jpeg", "quality": 70})["data"]
        (self.pictures / name).write_bytes(base64.b64decode(data))
        return base64.b64decode(data)

    def new(self, now):
        fresh = [w for w in now["words"] if w[0] not in self.seen]
        self.seen.update(w[0] for w in fresh)
        return {"page": " ".join(w[1] for w in fresh if not w[2]), "leaf": " ".join(w[1] for w in fresh if w[2]), "page_n": sum(not w[2] for w in fresh), "leaf_n": sum(bool(w[2]) for w in fresh)}

    def do(self, name, args, arrived):
        """One step, logged. A scroll of several windows stops in each, since a person passes them all."""
        before = self.last
        turns = 1
        if name == "scroll":
            way = -1 if args and args[0].startswith("u") else 1
            count = float(args[1]) if len(args) > 1 and re.fullmatch(r"[\d.]+", args[1]) else 1.0
            turns = max(1, min(12, round(count)))
        target, trouble, new, moved, settled = None, None, None, 0.0, 0.0
        for _ in range(turns):
            began = time.monotonic()
            y = self.last["y"] if self.last else 0
            try:
                if name == "scroll":
                    self.view.mouse.move(*self.at)
                    step = way * (min(count, 1) * 0.88 * self.h)
                    for _ in range(4):
                        self.view.mouse.wheel(0, step / 4)
                        self.view.wait_for_timeout(16)
                    if self.touch:
                        self.at = (self.w / 2, self.h / 2)
                else:
                    target = self.act(name, args)
            except Exception as error:
                trouble = str(error).split("\n")[0][:300]
            acted = time.monotonic()
            now, late = self.still(acted)
            settled += late
            part = self.new(now)
            new = part if new is None else {k: (new[k] + part[k] if k.endswith("_n") else (new[k] + "\n" + part[k]).strip()) for k in part}
            if name == "scroll":
                same = self.last and now["sig"] == self.last["sig"]
                moved += abs(now["y"] - y) / self.h if now["y"] != y else 0 if same else abs(step) / self.h
                if same:
                    self.last = now
                    break
            self.last = now
        notes, self.notes = self.notes, []
        if trouble:
            notes.append(f"({trouble})")
        elif name == "scroll" and not moved:
            notes.append("(nothing moved: that's the end)")
        elif before and name in ("click", "press", "type", "choose", "hover") and before["text"] == now["text"]:
            notes.append("(the words in the window are the same as before)")
        picture = f"{len(self.steps):02d}.jpg"
        shot = self.picture(picture)
        self.steps.append({
            "do": name, "args": args, "target": target, "trouble": trouble, "notes": notes, "acted_s": round(acted - began, 3), "settled_s": round(settled, 3),
            "windows": round(moved, 2), "y": now["y"], "height": now["height"], "new": new, "in_window": len(now["words"]), "t0": arrived,
        })  # fmt: skip
        below, above = now["height"] - now["y"] - now["H"], now["y"]
        where = f"-- {'top of the page' if above < 5 else f'{above / now['H']:.1f} windows down'}, {'nothing below' if below < 5 else f'{below / now['H']:.1f} more below'} --"
        return "\n".join([*notes, now["text"], where]) + "\n", shot


def serve(calls):
    class Handler(BaseHTTPRequestHandler):
        def do_POST(self):
            arrived = time.time()
            args = self.rfile.read(int(self.headers["Content-Length"])).decode().split("\0")[:-1]
            answer = queue.Queue()
            calls.put((arrived, args, answer))
            data = answer.get().encode()
            self.send_response(200)
            self.send_header("Content-Length", str(len(data)))
            self.end_headers()
            self.wfile.write(data)

        def log_message(self, *_):
            pass

    server = ThreadingHTTPServer(("127.0.0.1", 0), Handler)
    threading.Thread(target=server.serve_forever, daemon=True).start()
    return server


def written(trace):
    """What the player wrote between answers: characters it said or thought where they're shown, and the tokens it was billed for."""
    result = next((r for r in reversed(trace) if r.get("type") == "result"), {})
    return {"output_tokens": (result.get("usage") or {}).get("output_tokens"), "api_ms": result.get("duration_api_ms"), "turns": result.get("num_turns")}


def visit(key):
    name, side, run = key
    slug = f"{name}-{side}-{run}"
    out = OUT / f"{slug}.json"
    if out.exists():
        return
    plain, window = side == "plain", WINDOWS[INDEX[name]["device"]]
    saved = json.loads((HERE / "sides" / "leaf.json").read_text()) if not plain else {}
    # Any side but these two is a Leaf arms.py built, serving the request's first page, and `run` is then the person.
    arms = {} if side in ("plain", "leaf") else json.loads((HERE / "sides" / "arms.json").read_text())
    page = f"{name}-{1 if arms else run}"
    source = HERE / "pages/plain" / page if plain else Path(saved[page]["page"])
    arm = Path(ROOT if plain else arms[side]["payload"] if arms else saved[page]["payload"])
    evidence = Path(tempfile.mkdtemp(prefix=f"{slug}-", dir=WORK))
    pictures = WORK / "pictures" / slug
    pictures.mkdir(parents=True, exist_ok=True)
    calls, told = queue.Queue(), {}
    server = serve(calls)
    try:
        with live_copies([source], arm, plain=plain) as [copy], nullcontext() if plain else attended(copy):
            with scratch() as cwd, headless_shell() as engine, tab(engine, window, motion="no-preference") as view:
                view.context.grant_permissions(CLIPBOARD_PERMISSIONS)
                view.context.add_init_script(COPY_SPY)
                view.context.add_init_script(f"window.__leafChrome = {json.dumps(CHROME)}")
                view.goto(copy.address, wait_until="load")
                view.wait_for_timeout(2500)
                if os.environ.get("SECONDS_WORDS"):  # the trial of saying "Sent to Claude" where the answer stands
                    view.evaluate("window.__sentWords = true")
                    view.add_style_tag(content=(Path(__file__).parent / "sent-words.css").read_text())
                browser = Browser(view, window, pictures)
                browser.last = browser.see()
                opened, browser.height = browser.new(browser.last), browser.last["height"]
                command, picture = cwd / "page", cwd / "window.jpg"
                command.write_text(CLIENT.replace("{port}", str(server.server_port)))
                command.chmod(0o755)
                picture.write_bytes(browser.picture("open.jpg"))
                questions = "\n".join(f"   {n}. {fact['question']}" for n, fact in enumerate(INDEX[name]["facts"], 1))
                how = HOW.replace("{page}", "./page").replace("{picture}", str(picture)).replace("{window}", f"{window.size[0]} by {window.size[1]}, " + ("your phone; a press is a tap" if window.touch else "on your computer"))
                prompt = PROMPT.replace("{how}", how).replace("{request}", (HERE / "requests" / f"{name}.md").read_text().strip()).replace("{questions}", questions).replace("{decides}", decides(name)).replace("{page}", "./page")

                def person():
                    try:
                        told["trace"] = run_agent(
                            cwd, prompt, "--tools", "Bash,Read", "--json-schema", json.dumps(REPORT),
                            out=evidence / "stream.jsonl", err=evidence / "err.txt", env={"CLAUDE_CODE_DISABLE_ARTIFACT": "1"}, model=MODEL, limit=20 * 60,
                        )  # fmt: skip
                    except Exception as error:
                        told["error"] = repr(error)

                worker = threading.Thread(target=person, daemon=True)
                started, marks, chat = time.time(), {}, []
                worker.start()
                while worker.is_alive():
                    try:
                        arrived, args, answer = calls.get(timeout=0.25)
                    except queue.Empty:
                        view.wait_for_timeout(1)
                        continue
                    verb, rest = (args[0], args[1:]) if args else ("look", [])
                    if verb in ("answers", "say", "done"):
                        step = {"do": verb, "args": rest, "t0": arrived, "new": {"page": "", "leaf": "", "page_n": 0, "leaf_n": 0}, "acted_s": 0, "settled_s": 0, "windows": 0, "target": None, "trouble": None, "notes": [], "y": browser.last["y"], "height": browser.last["height"], "in_window": 0}
                        browser.steps.append(step)
                        if verb == "answers":
                            marks.setdefault("answers", rest)
                        said = {"answers": "Noted. Now part two.\n", "say": "Delivered to the assistant.\n", "done": "Done. Now report.\n"}[verb]
                        if verb == "say":
                            chat.append(" ".join(rest))
                    else:
                        try:
                            said, shot = browser.do(verb, rest, arrived)
                            picture.write_bytes(shot)
                        except Exception as error:
                            said = f"(the window didn't answer: {str(error)[:200]})\n"
                            browser.steps.append({"do": verb, "args": rest, "t0": arrived, "trouble": said, "new": {"page": "", "leaf": "", "page_n": 0, "leaf_n": 0}, "acted_s": 0, "settled_s": 0, "windows": 0, "target": None, "notes": [], "y": 0, "height": 0, "in_window": 0})
                    browser.steps[-1]["t1"] = time.time()
                    answer.put(said)
                copied = view.evaluate("() => globalThis.__leafEvalCopies ?? []")
            log = copy.directory / "events.jsonl"
            events = [json.loads(line) for line in log.read_text().splitlines()] if log.exists() else []
    finally:
        server.shutdown()
    if not told.get("trace"):
        raise RuntimeError(told.get("error") or "no trace")
    report = trace_result(told["trace"]).get("structured_output")
    if report is None or "answers" not in marks:
        raise RuntimeError(f"no report or no answers; see {evidence}")
    right = [a.strip().lower() == f["answer"] for a, f in zip(marks["answers"], INDEX[name]["facts"])]
    for step in browser.steps:
        step["t0"], step["t1"] = round(step["t0"] - started, 3), round(step["t1"] - started, 3)
    left = [{k: e.get(k) for k in ("kind", "widget", "verb", "text", "detail")} for e in events if e.get("author") == "user"]
    row = {"request": name, "side": side, "run": run, "right": right, "answers": marks["answers"], "report": report, "chat": chat, "copied": copied, "events": left, "player": written(told["trace"]), "dollars": trace_summary(told["trace"])["cost_usd"], "load": os.getloadavg()[0], "started": round(started), "opened": opened, "height": browser.height, "steps": browser.steps}
    OUT.mkdir(exist_ok=True)
    out.write_text(re.sub(r"[?&]t=[A-Za-z0-9_-]{12,}", "?t=(key)", json.dumps(row, indent=1, ensure_ascii=False)) + "\n")
    print(slug, right, "answered", next((s["t0"] for s in browser.steps if s["do"] == "answers"), None), "ended", browser.steps[-1]["t1"], "steps", len(browser.steps), round(row["dollars"] or 0, 2), flush=True)


if __name__ == "__main__":
    WORK.mkdir(parents=True, exist_ok=True)
    keys = [(*slug.rsplit("-", 2)[:2], int(slug.rsplit("-", 1)[1])) for slug in sys.argv[1:]]

    def attempt(key):
        try:
            visit(key)
        except Exception as error:  # a failed visit leaves a gap that a rerun fills
            print("FAILED", key, type(error).__name__, str(error)[-300:], flush=True)

    with ThreadPoolExecutor(3) as pool:
        list(pool.map(attempt, keys))
