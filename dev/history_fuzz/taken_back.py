"""A comment, a reply under it, Ctrl+Z twice and a reload, over and over (#11940).

    python dev/history_fuzz/taken_back.py --tries 250 --jobs 4 --out DIR [--losses 3]

Every request waits 50, 150 or 400 ms on its way. A try says where the reply's words stand
once the page has opened again: `with the comment`, in a draft of its own (`apart`), in the
log (`sent`, where its undo never landed), or nowhere (`LOST`). A lost try leaves its whole
recording in DIR: each press, each request, each answer and each console line, in order. Half the pages also
record the answers' bodies, from inside the page. HISTORY_FUZZ_COPIES=PATH plays it on
another checkout of Leaf."""

import argparse
import json
import os
import random
import re
import shutil
import sys
import tempfile
import time
import traceback
from collections import Counter
from contextlib import suppress
from pathlib import Path

sys.path.insert(0, str(Path(__file__).parent))

from hurried import Hurried, Pick
from playwright.sync_api import sync_playwright
from rules import Fault

# Keeps what the page asks and hears, over a reload too.
LISTEN = """() => {
  const key = 'fz-net', was = JSON.parse(sessionStorage.getItem(key) || '[]'), net = [...was];
  const keep = () => sessionStorage.setItem(key, JSON.stringify(net.slice(-900)));
  const say = (...x) => { net.push([Date.now(), ...x]); };
  window.fzNet = net; addEventListener('pagehide', () => { say('pagehide'); keep(); });
  addEventListener('keydown', (e) => say('key', e.key), true);
  const real = window.fetch;
  window.fetch = async function (input, init) {
    const url = new URL(input.url ?? input, location.href).pathname.split('/api/')[1];
    if (!url || url.startsWith('interaction')) return real.apply(this, arguments);
    const n = net.length;
    say('asks', n, url, init?.method ?? 'GET', typeof init?.body === 'string' ? init.body : null, !!init?.keepalive);
    try {
      const answer = await real.apply(this, arguments), copy = answer.clone();
      say('answered', n, url, answer.status);
      (async () => {
        const reader = copy.body?.getReader(), text = new TextDecoder();
        while (reader) { const { done, value } = await reader.read(); if (done) break; say('hears', n, url, text.decode(value, { stream: true }).slice(0, 6000)); }
      })().catch(() => {});
      return answer;
    } catch (error) { say('failed', n, url, String(error)); throw error; }
  };
}"""


def page_of_tries(playwright, browser, options, seed, tell):
    R = random.Random(seed)
    deep = bool(seed % 2)
    root = Path(tempfile.mkdtemp(prefix="lt", dir="/dev/shm"))
    h = Hurried(root / "w", {"browser": options.browser, "window": "phone"}, playwright, browser)
    p = Pick([0] * 50)
    try:
        if deep:
            context = h.context

            def listening():
                made = context()
                made.add_init_script(f"({LISTEN})()")
                return made

            h.context = listening
        h.start()
        h.start_round("taken back")
        tab = h.tabs[0]
        seen: list = []
        now = lambda: round(time.time() * 1000)

        def asked(r):
            if "/api/" in r.url and "interaction" not in r.url:
                seen.append([now(), "asks", r.method, r.url.split("/api/")[1], r.post_data])

        def answered(r):
            if "/api/" in r.url and "interaction" not in r.url:
                seen.append([now(), "answered", r.request.method, r.url.split("/api/")[1], r.status, r.request.post_data and r.request.post_data[-120:]])

        def failed(r):
            if "/api/" in r.url and "interaction" not in r.url:
                seen.append([now(), "failed", r.method, r.url.split("/api/")[1], r.failure])

        tab.page.on("request", asked)
        tab.page.on("response", answered)
        tab.page.on("requestfailed", failed)
        console: list = []
        tab.page.on("console", lambda m: console.append([now(), m.text]))
        for n in range(8):
            gaps = [R.choice([0, 60, 200]) for _ in range(4)]
            seen.clear()
            console.clear()
            if deep:
                tab.js("() => { fzNet.length = 0; }")
            tab.mode = slow = R.choice([0.05, 0.15, 0.4])
            comment = h.act_comment(tab, p)
            h.pump(gaps[0])
            reply = h.act_reply(tab, p)
            if not comment or not reply:
                tell({"where": "driver: no comment or reply"})
                break
            h.pump(gaps[1])
            seen.append([now(), "press", "undo the reply"])
            h.undo(tab)
            h.pump(gaps[2])
            seen.append([now(), "press", "undo the comment"])
            h.undo(tab)
            h.pump(gaps[3])
            before = h.drafts()
            seen.append([now(), "reload"])
            with suppress(Fault):
                h.leave(tab, p, "reload")
            by_reload = list(console)
            tab.mode = "pass"
            h.pump(1200)
            word = re.compile(re.escape(reply["text"]) + r"\b")
            find = lambda: [k for k, d in h.drafts().items() if word.search(d["text"])]
            at = find()
            if not at:
                h.pump(2500)
                at = find()
            h.read_log()
            sent = any(word.fullmatch(e.get("text") or "") for e in h.standing())
            where = "with the comment" if any(k.startswith("comment:") for k in at) else "apart" if at else "sent" if sent else "LOST"
            split = [k for k, d in before.items() if comment["text"] in d["text"] and not word.search(d["text"])]
            row = {"seed": seed, "try": n, "slow": slow, "gaps": gaps, "deep": deep, "where": where, "load": os.getloadavg()[0], "comment alone before the reload": bool(split)}
            tell(row)
            if where == "LOST" or (where == "sent" and options.sent):
                whole = {**row, "comment": comment["text"], "reply": reply["text"], "drafts before the reload": before, "drafts after": h.drafts(), "said after": tab.js("fz.said"), "log": [e for e in h.events if e["author"] == "user"], "did": h.log[-12:], "seen by the driver": list(seen), "console": by_reload, "seen in the page": tab.js("fzNet") if deep else None}
                (options.out / f"{where}-{seed}-{n}.json").write_text(json.dumps(whole, indent=1, ensure_ascii=False))
            tab.quiet()
            h.stack.clear()
            h.undone.clear()
            h.typed.clear()
    finally:
        h.close()
        shutil.rmtree(root, ignore_errors=True)


def main():
    ask = argparse.ArgumentParser()
    ask.add_argument("--tries", type=int, default=250)
    ask.add_argument("--losses", type=int, default=3)
    ask.add_argument("--jobs", type=int, default=4)
    ask.add_argument("--seconds", type=int, default=1500)
    ask.add_argument("--seed", type=int, default=1)
    ask.add_argument("--sent", action="store_true", help="keep the recordings of the tries whose undo never landed")
    ask.add_argument("--browser", choices=["chromium", "firefox", "webkit"], default="chromium")
    ask.add_argument("--out", type=Path, required=True)
    options = ask.parse_args()
    options.out.mkdir(parents=True, exist_ok=True)
    rows = options.out / "tries.jsonl"
    rows.touch()
    until = time.monotonic() + options.seconds

    def so_far():
        said = [json.loads(x)["where"] for x in rows.read_text().splitlines()]
        return sum(not w.startswith("driver") for w in said), said.count("LOST")

    def enough():
        tries, lost = so_far()
        return tries >= options.tries or lost >= options.losses or time.monotonic() > until

    def tell(row):
        with rows.open("a") as f:
            f.write(json.dumps(row) + "\n")

    jobs = []
    for job in range(options.jobs):
        pid = os.fork()
        if not pid:
            seed = options.seed * 100000 + job * 1000
            with sync_playwright() as playwright:
                browser = getattr(playwright, options.browser).launch()
                while not enough():
                    seed += 1
                    try:
                        page_of_tries(playwright, browser, options, seed, tell)
                    except Exception as error:
                        traceback.print_exc()
                        tell({"seed": seed, "where": f"driver: {str(error)[:200]}"})
                browser.close()
            sys.stdout.flush()
            os._exit(0)
        jobs.append(pid)
    for pid in jobs:
        os.waitpid(pid, 0)
    said = [json.loads(x) for x in rows.read_text().splitlines()]
    print(Counter(r["where"][:60] for r in said), "comment alone before the reload:", sum(r.get("comment alone before the reload", False) for r in said))


if __name__ == "__main__":
    main()
