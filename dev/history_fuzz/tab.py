"""A browser tab one history keeps open, driven over stdin and stdout, a JSON line each
way, so the driver that forks its commands holds no browser of its own."""

import json
import os
import sys
import time
from contextlib import suppress
from typing import Any, cast
from urllib.parse import urlsplit

from playwright.sync_api import Error, sync_playwright

from leaf.source.render_probes import wait_until_ready

from tab_hands import HANDS, hands, letter, read_hand

READ = r"""() => {
  const text = (id) => document.getElementById(id)?.textContent.trim() ?? null;
  const chosen = (id) =>
    [...document.querySelectorAll(`#${id} > lf-option[selected]:not([data-lf-gen])`)].map((o) => o.id);
  const own = (id) =>
    [...document.querySelectorAll(`#${id} > lf-option[data-lf-gen] .lf-own-words`)].map(
      (o) => o.textContent.trim().split(/\s+/).join(" "),
    );
  const held = (at) => document.querySelector(`${at} leaf-text`)?.value ?? null;
  return {
    revision: Number(document.querySelector('meta[name="lf-revision"]').content),
    paras: Object.fromEntries([0, 1, 2, 3].map((n) => [`p${n}`, text(`p${n}`)])),
    chosen: { opt: chosen("opt"), optm: chosen("optm") },
    own: { opt: own("opt"), optm: own("optm") },
    fields: { opt: held("#opt .lf-options-write"), optm: held("#optm .lf-options-write") },
    done: document.querySelector("#optm .lf-done")?.getAttribute("aria-pressed") === "true",
    letter: document.querySelector("#dr .lf-draft-body")?.dataset.lfSourceWords ?? null,
    editor: held("#dr"),
    comment: document.querySelector('.lf-fp-field leaf-text[name="comment"]')?.value ?? null,
    said: window.fuzzSaid ?? [],
    marking: held(".lf-anchored-comment-box") ?? "",
    seats: Object.fromEntries(
      [...document.querySelectorAll("#df .lf-page-thread[data-lf-thread]")].map((t) => {
        const seat = t.closest(".lf-diff-thread-outlet");
        const line = seat?.previousElementSibling?.querySelector("[data-lf-datum]");
        const file = seat?.matches(".lf-diff-file-thread-outlet");
        return [
          t.dataset.lfThread,
          file ? "file" : line && [line.dataset.lfDatumLabel, line.textContent],
        ];
      }),
    ),
    marked: [...(CSS.highlights.get("lf-mark") ?? [])].map((at) => [
      at.startContainer.parentElement?.closest("[id]:not(td)")?.id,
      at.startContainer.data?.slice(at.startOffset, at.endOffset),
    ]),
    writing: document.activeElement?.localName === "leaf-text",
    active: document.activeElement?.cloneNode(false).outerHTML.slice(0, 300),
    selected: getSelection().toString().slice(0, 80),
    field: document.querySelector(".lf-fp-field")?.innerText.slice(0, 200),
    cards: Object.fromEntries(
      [...document.querySelectorAll("lf-card")].map((c) => [c.id, c.closest("lf-column")?.id]),
    ),
  };
}"""


# Keeps each thing the page said in passing.
LISTEN = """() => {
  window.fuzzSaid = [];
  const hear = () => {
    const said = document.querySelector(".lf-live")?.textContent.trim();
    if (said && fuzzSaid.at(-1) !== said) fuzzSaid.push(said);
  };
  new MutationObserver(hear).observe(document, {
    subtree: true, childList: true, characterData: true,
  });
}"""


def do(page, op):
    """One thing the user does."""
    kind, *rest = op
    if kind == "click":
        at, *spot = rest
        where = {"x": spot[0], "y": spot[1]} if spot else None
        try:
            page.locator(at).click(position=where, timeout=4000)
        except Error as error:
            if "intercepts pointer events" not in str(error):
                raise
            # A thread open over it, which the user closes first.
            page.keyboard.press("Escape")
            page.locator(at).click(position=where, timeout=20000)
    elif kind == "tool":
        # A letter's tools show once the pointer is over it.
        page.mouse.move(2, 2)
        tool = page.locator(f'#dr [data-lf-draft-action="{rest[0]}"]')
        page.locator("#dr").hover(position={"x": 30, "y": 12}, timeout=20000)
        box = tool.bounding_box()
        if box:
            page.mouse.move(box["x"] + box["width"] / 2, box["y"] + box["height"] / 2)
        tool.click(timeout=20000)
    elif kind == "caret":
        at, start, end = rest
        page.locator(at).evaluate(
            """(box, [start, end]) => {
              box.focus();
              const last = box.value.length;
              box.setSelectionRange(start ?? last, end ?? last);
            }""",
            [start, end],
        )
    elif kind == "select":
        page.locator(rest[0]).evaluate(
            """(at, word) => {
              const walk = document.createTreeWalker(at, NodeFilter.SHOW_TEXT);
              while (walk.nextNode()) {
                const start = walk.currentNode.data.indexOf(word);
                if (start >= 0) {
                  document.activeElement?.blur();
                  getSelection().setBaseAndExtent(
                    walk.currentNode, start, walk.currentNode, start + word.length);
                  return;
                }
              }
              throw new Error(`no ${word}`);
            }""",
            rest[1],
        )
        page.wait_for_timeout(100)
    elif kind == "type":
        page.keyboard.insert_text(rest[0])
    elif kind == "key":
        page.keyboard.press(rest[0])
    elif kind == "comment":
        box = page.locator('.lf-fp-field leaf-text[name="comment"]')
        for _ in range(4):
            if box.count() and box.is_visible():
                break
            folded = page.locator(".lf-fp-leaf:visible")
            if page.locator(".lf-fp-field:visible").count() or not folded.count():
                page.keyboard.press("Escape")
            else:
                folded.click()
            page.wait_for_timeout(300)
        box.click(timeout=20000)
    elif not hands(page, kind, rest):
        raise AssertionError(op)


def told(page, url):
    """What the tab shows once it has taken in everything the server holds."""
    for _ in range(5):
        try:
            return shown(page, url)
        except Error as error:
            # The tab loaded a version as it was read.
            if "context was destroyed" not in str(error):
                raise
            page.wait_for_load_state()
    return shown(page, url)


def shown(page, url):
    if page.evaluate("location.href").startswith("chrome-error"):
        # The server died as the tab was loading a version, which leaves the browser's
        # own error page, and the user loads the page again.
        page.goto(url)
    origin = urlsplit(url)
    state = page.request.get(f"{origin.scheme}://{origin.netloc}/api/state")
    wait_until_ready(page, state.json(), timeout_ms=30000)
    return {**page.evaluate(READ), **read_hand(page)}


def main():
    out = sys.stdout
    with sync_playwright() as playwright:
        engine = os.environ.get("HISTORY_FUZZ_BROWSER") or "chromium"
        browser = getattr(playwright, engine).launch()
        wide, high = (os.environ.get("HISTORY_FUZZ_WINDOW") or "1900x2400").split("x")
        context = browser.new_context(
            viewport={"width": int(wide), "height": int(high)}
        )
        context.add_init_script(f"({HANDS})()")
        context.add_init_script(f"({LISTEN})()")
        page = cast(Any, None)
        faults, url = [], None
        heard, answered, cut = [], [], []
        waiting, slow = {}, []

        def watch(page):
            page.on("pageerror", lambda error: faults.append(str(error)))
            page.on("request", lambda r: waiting.setdefault(r, r.url[-90:]))
            page.on("requestfinished", lambda r: waiting.pop(r, None))
            page.on(
                "requestfailed",
                lambda r: heard.append(f"failed {waiting.pop(r, None)} {r.failure}"),
            )
            page.on("framenavigated", lambda f: heard.append(f"at {f.url[-60:]}"))
            page.on("console", lambda message: heard.append(message.text[:300]))
            page.on("response", hear)
            return page

        def hear(r):
            heard.append(f"{r.status} {r.url[-90:]}")
            if r.url.partition("?")[0].endswith("/api/event"):
                answered.append(r.status)

        def stop(route):
            if cut and any(
                route.request.url.partition("?")[0].endswith(c) for c in cut
            ):
                route.abort("aborted")
            else:
                route.continue_()

        for line in sys.stdin:
            asked = json.loads(line)
            began = time.monotonic()
            try:
                said = {}
                if asked["do"] == "open":
                    url = asked["url"]
                    page = page or watch(context.new_page())
                    page.goto(url)
                    said = told(page, url)
                elif asked["do"] == "read":
                    said = told(page, url)
                elif asked["do"] == "act":
                    told(page, url)
                    before = len(answered)
                    for op in asked["ops"]:
                        do(page, op)
                    until = time.monotonic() + 20
                    while len(answered) < before + asked["posts"]:
                        if time.monotonic() > until:
                            break
                        page.wait_for_timeout(10)
                    said = told(page, url)
                elif asked["do"] in ("arm", "letter", "words", "entry"):
                    told(page, url)
                    more = letter(page, asked)
                    said = {**told(page, url), **more}
                elif asked["do"] == "cut":
                    cut[:] = asked["paths"]
                    if cut:
                        context.route("**/api/**", stop)
                    else:
                        context.unroute("**/api/**", stop)
                elif asked["do"] == "hold":
                    # What the page sends waits, and goes on last first where asked.
                    slow.clear()
                    context.route("**/api/event*", lambda route: slow.append(route))
                    for op in asked["ops"]:
                        do(page, op)
                        page.wait_for_timeout(asked["pause"])
                    sent = slow[::-1] if asked["reversed"] else slow[:]
                    for route in sent:
                        route.continue_()
                        page.wait_for_timeout(asked["pause"])
                    context.unroute("**/api/event*")
                    for route in slow[len(sent) :]:
                        # Unless the end of the hold let it go already.
                        with suppress(Error):
                            route.continue_()
                    # What it sends next goes once these are answered.
                    quiet = time.monotonic()
                    until = quiet + 20
                    while quiet + 0.3 > time.monotonic() < until:
                        page.wait_for_timeout(20)
                        if any("/api/event" in sending for sending in waiting.values()):
                            quiet = time.monotonic()
                    said = told(page, url)
                elif asked["do"] == "press":
                    # Whatever the server is doing, and without a wait for it.
                    for op in asked["ops"]:
                        do(page, op)
                elif asked["do"] == "blind":
                    # The server is gone, so nothing answers.
                    for op in asked["ops"]:
                        do(page, op)
                    page.wait_for_timeout(50)
                    page.close()
                    page = cast(Any, None)
                elif asked["do"] == "close":
                    page.close()
                    page = watch(context.new_page())
                    page.goto(url)
                    said = told(page, url)
                elif asked["do"] == "reload":
                    page.reload()
                    said = told(page, url)
                said["faults"], faults[:] = list(faults), []
                answer = {"ok": True, **said}
            except Exception as error:
                if page and (shots := os.environ.get("HISTORY_FUZZ_SHOTS")):
                    page.screenshot(path=f"{shots}/{int(time.time() * 1000)}-failed.png")
                answer = {
                    "ok": False,
                    "error": str(error)[:1500],
                    "heard": heard[-25:],
                    "waiting": list(waiting.values())[-12:],
                    "faults": faults[-5:],
                    "shows": page and page.evaluate("document.body.innerText")[-500:],
                }
            if times := os.environ.get("HISTORY_FUZZ_TIMES"):
                with open(times, "a") as f:
                    kind = [asked["do"], *(op[0] for op in asked.get("ops", []))]
                    print(round(time.monotonic() - began, 2), *kind, file=f)
            print(json.dumps(answer), file=out, flush=True)
        browser.close()


main()
