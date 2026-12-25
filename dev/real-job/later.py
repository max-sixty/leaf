"""How long each message after the first page takes to reach the person.

    uv run --frozen python dev/real-job/later.py plan-meals leaf --ref HEAD --run 1
    uv run --frozen python dev/real-job/later.py plan-meals plain --run 1

One session of one side (`side.py`), with the messages of `run.py`'s person fixed in
`MESSAGES`, so no model plays the person. A tab opened when the page is first handed over
stays open to the end and is read twice a second. For the plain side, which has no way to
reach an open tab, a second tab reads the file each time it is written, as a person who
reloads at once would. `timing.json` holds the table's row for each message, `seen.jsonl`
every change either tab showed, and `end/` the page as it stands in the tab that stayed
open and in a fresh one.
"""

import argparse
import difflib
import json
import os
import re
import shutil
import signal
import sys
import tempfile
import time
from pathlib import Path

from playwright.sync_api import Error, sync_playwright
from run import ASKS, SCRATCH, Side, request
from score import at, leaf_calls, lines, model_calls, spent

from leaf_dev.arms import arm_commit, build_arm
from leaf_dev.sandbox import stop_left_running
from leaf_dev.serving import STOP_SIGNALS, terminated

# Each message's words, and what the page shows once it has been acted on. `about` finds
# the sentence the second message points at, which Leaf's person selects and the other's
# quotes. The words are those the model playing the person wrote in earlier runs.
MESSAGES = {
    "plan-meals": [
        {
            "say": "Three things. Friday: a mild vegetable curry with rice instead, same "
            "for everyone. Thursday: he'll cook omelettes with peas, he can manage that. "
            "The pesto: yes, use it one night, but only if the label turns out to have no "
            "cashews or any other nut in it. I haven't looked at the jar yet and won't "
            "until tonight.",
            "shows": r"curry",
        },
        {
            "say": "Could any of this be done on Monday night, so there's less to do on "
            "Tuesday?",
            "about": r"6[:.]30|(by|before|at) (7|6[:.]5\d)",
            "shows": r"Monday",
        },
        {
            "say": "Changed my mind on Friday, not curry after all. Fajitas please, and "
            "for five people, the 9 year old is having a friend over. I'm off out now, "
            "back later",
            "shows": r"fajita",
        },
    ],
    "compare-options": [
        {
            "say": "Read it, thanks. Three decisions. 1) We're going with Loomvoice, but "
            "only if they drop the 12 month contract and let us pay month to month. I've "
            "emailed them to ask, no reply yet. 2) Priya has agreed to go up to $420 a "
            "month, so that's the limit now, not $300. 3) Whitlock: take it off the page, "
            "nobody here is going to run a server. Please update the page to match.",
            "shows": r"\$420",
        },
        {
            "say": "What would this come to in a month with 500 hours?",
            "about": r"\$407",
            "shows": r"\$479",
        },
        {
            "say": "Changed my mind on Whitlock: keep it on the page after all, but "
            "marked as ruled out, with the reason (nobody here will run a server). Priya "
            "will ask why it isn't there. I'm heading out for the afternoon, carry on "
            "without me.",
            "shows": r"Whitlock",
        },
    ],
}

# The page's own words, and all a person can read, Leaf's threads and status included.
READ = """() => {
  const words = [];
  const walk = (root) => {
    for (const el of root.querySelectorAll("*"))
      if (el.shadowRoot) { words.push(...[...el.shadowRoot.children].map((c) => c.innerText ?? "")); walk(el.shadowRoot); }
  };
  walk(document);
  return { page: (document.querySelector("main") ?? document.body)?.innerText ?? "",
           all: [document.body?.innerText ?? "", ...words].join("\\n") };
}"""
FIND = """(pattern) => {
  const wanted = new RegExp(pattern, "i");
  const found = [...document.querySelectorAll("p, li, td, dd, h1, h2, h3, div, span")]
    .filter((el) => wanted.test(el.innerText ?? "") && el.checkVisibility() &&
      !el.closest("button, a, label, summary, [hidden]") && el.getBoundingClientRect().width > 40)
    .filter((el, _i, all) => !all.some((other) => other !== el && el.contains(other)));
  const long = found.find((el) => el.innerText.length > 25 && el.innerText.length < 400) ??
    found.find((el) => el.innerText.length < 400);
  if (!long) return null;
  long.setAttribute("data-rig-about", "");
  return long.innerText.replace(/\\s+/g, " ");
}"""


class Watch:
    """Every change in what a tab shows, with its time."""

    def __init__(self, out: Path, browser) -> None:
        self.out, self.browser = out, browser
        self.tab = self.disk = None
        self.last: dict[tuple[str, str], list[str]] = {}
        self.seen: list[dict] = []
        self.errors: list[dict] = []
        self.written = None

    def open(self, address: str):
        page = self.browser.new_context(
            viewport={"width": 1280, "height": 800}
        ).new_page()
        page.on(
            "pageerror",
            lambda error: self.errors.append({"at": time.time(), "error": str(error)}),
        )
        page.goto(address)
        return page

    def read(self, name: str, page) -> None:
        try:
            words = page.evaluate(READ)
        except Error:
            return  # Between two documents, as during a reload.
        for part, text in words.items():
            now = [line.strip() for line in text.splitlines() if line.strip()]
            before = self.last.get((name, part))
            self.last[name, part] = now
            if before is None or before == now:
                continue
            change = {
                "at": time.time(), "tab": name, "part": part,
                "gone": [x for x in before if x not in now],
                "new": [x for x in now if x not in before],
            }  # fmt: skip
            self.seen.append(change)
            with (self.out / "seen.jsonl").open("a") as log:
                log.write(json.dumps(change, ensure_ascii=False) + "\n")

    def look(self) -> None:
        if self.tab:
            self.read("open", self.tab)
        if self.disk:
            page, path = self.disk
            stamp = path.stat().st_mtime if path.exists() else None
            if stamp != self.written:
                self.written = stamp
                try:
                    page.reload()
                except Error:
                    return
            self.read("reloaded", page)


def state(side: Side) -> str | None:
    return json.loads((side.desk / "status.json").read_text())["state"]


def until_done(side: Side, watch: Watch, *, limit: float = 1200) -> float:
    """Watch until the session has worked and then been idle for ten seconds, and return
    when it went idle."""
    worked, idle, end = False, None, time.time() + limit
    while time.time() < end:
        watch.look()
        now = state(side)
        if now == "exited":
            raise RuntimeError("the session's terminal closed")
        if now == "idle":
            idle = idle or time.time()
            if time.time() - idle > (10 if worked else 90):
                return idle
        else:
            worked, idle = True, None
        time.sleep(0.5)
    return time.time()


def address(side: Side) -> tuple[str, Path | None]:
    said = "\n".join(
        entry["text"]
        for entry in lines(side.desk / "chat.jsonl")
        if entry["from"] == "agent"
    )
    if side.kind == "leaf":
        return re.findall(r"http://127\.0\.0\.1:\d+/[^\s)*`>]*", said)[-1], None
    pages = sorted(
        side.root.glob("work/**/*.html"), key=lambda path: path.stat().st_mtime
    )
    return pages[-1].as_uri(), pages[-1]


def comment(page, about: str, words: str) -> str | None:
    """Select the sentence with the pointer and ask about it, as Leaf's person does."""
    sentence = page.evaluate(FIND, about)
    if sentence is None:
        return None
    page.locator("[data-rig-about]").first.click(click_count=3)
    time.sleep(0.5)
    page.keyboard.press("c")
    time.sleep(0.7)
    page.keyboard.type(words)
    time.sleep(0.3)
    page.keyboard.press("Enter")
    return sentence


def row(sent: float, done: float, message: dict, side: Side, watch: Watch) -> dict:
    changes = [c for c in watch.seen if sent < c["at"] <= done + 5]
    said = [
        at(entry["at"])
        for entry in lines(side.desk / "chat.jsonl")
        if entry["from"] == "agent" and sent < at(entry["at"]) <= done + 5
    ]
    # The person's own words, drawn as they are sent, tell them nothing was heard.
    own = message["say"][:30]
    leaf = [
        c["at"]
        for c in changes
        if c["part"] == "all" and any(own not in line for line in c["new"])
    ]
    page = [c for c in changes if c["part"] == "page" and c["new"]]
    shows = [
        c["at"]
        for c in page
        if any(re.search(message["shows"], line, re.I) for line in c["new"])
    ]

    def after(times: list[float]) -> float | None:
        return round(min(times) - sent, 1) if times else None

    return {
        "heard_in_chat": after(said),
        "heard_on_page": after(leaf),
        "shows": after(shows),
        "last_page_change": round(page[-1]["at"] - sent, 1) if page else None,
        "done": round(done - sent, 1),
    }


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("job", choices=MESSAGES)
    parser.add_argument("kind", choices=ASKS)
    parser.add_argument("--ref", help="the Leaf to run; the working tree without it")
    parser.add_argument("--run", default="1")
    args = parser.parse_args()
    for stop in STOP_SIGNALS:
        signal.signal(stop, terminated)
    out = SCRATCH / "later" / f"{args.job}-{args.kind}-{args.run}"
    if out.exists():
        parser.error(f"{out} holds an earlier run; name another with --run")
    out.mkdir(parents=True)
    payload = None
    if args.kind == "leaf":
        commit = arm_commit(args.ref)
        payload = SCRATCH / (f"payload-{commit[:12]}" if args.ref else out / "payload")
        if not (payload / "built").exists():
            build_arm(args.ref, payload)
            (payload / "built").touch()
        (out / "commit.txt").write_text(commit + "\n")
    root = Path(tempfile.mkdtemp(prefix="work-")).resolve()
    side = Side("A", args.kind, root, out, payload)
    try:
        with sync_playwright() as playwright:
            browser = playwright.chromium.launch()
            watch = Watch(out, browser)
            asked = time.time()
            side.put(f"{request(args.job).strip()}\n\n{ASKS[args.kind]}")
            until_done(side, watch)
            url, path = address(side)
            watch.tab = watch.open(url)
            if path:
                watch.disk = watch.open(url), path
            ready = time.time()
            time.sleep(4)
            watch.look()
            rows, marks = [], []
            for message in MESSAGES[args.job]:
                quoted = None
                if "about" in message:
                    if args.kind == "leaf":
                        quoted = comment(watch.tab, message["about"], message["say"])
                    else:
                        quoted = watch.tab.evaluate(FIND, message["about"])
                sent = time.time()
                if "about" not in message or args.kind == "plain" or not quoted:
                    side.put(
                        f'It says "{quoted}". {message["say"]}'
                        if quoted
                        else message["say"]
                    )
                marks.append(sent)
                done = until_done(side, watch)
                rows.append(
                    {"about": quoted, **row(sent, done, message, side, watch)}
                )
                (out / "timing.json").write_text(json.dumps(rows, indent=1))
                time.sleep(3)
            end = out / "end"
            end.mkdir()
            fresh = watch.open(url)
            time.sleep(4)
            texts = {}
            for name, page in {"open": watch.tab, "fresh": fresh}.items():
                page.screenshot(path=end / f"{name}.png", full_page=True)
                texts[name] = page.evaluate(READ)["page"]
                (end / f"{name}.txt").write_text(texts[name])
            (end / "open-against-fresh.diff").write_text("\n".join(difflib.unified_diff(
                texts["open"].splitlines(), texts["fresh"].splitlines(),
                "open", "fresh", lineterm="", n=0,
            )))  # fmt: skip
            (end / "errors.json").write_text(json.dumps(watch.errors, indent=1))
            finished = time.time()
            browser.close()
        side.close()
        for mark, until, one in zip(marks, [*marks[1:], finished], rows, strict=True):
            for name, calls in {"session": model_calls, "hooks": leaf_calls}.items():
                before = spent(calls(side.out, mark))
                after = spent(calls(side.out, until))
                one[name] = {k: round(after[k] - before[k], 2) for k in after}
            one["dollars"] = round(
                one["session"]["dollars"] + one["hooks"]["dollars"], 2
            )
        (out / "timing.json").write_text(json.dumps(
            {"first_page": round(ready - asked, 1), "messages": rows}, indent=1,
        ))  # fmt: skip
        return 0
    finally:
        if side.process.poll() is None:
            side.close()
        stop_left_running(root)
        shutil.rmtree(root, ignore_errors=True)
        print(out)


if __name__ == "__main__":
    os.umask(0o077)
    sys.exit(main())
