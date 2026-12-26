"""One browser that `reader.py` keeps across its histories, driven over stdin and stdout,
a JSON line each way: a fresh context for each history, the presses a person makes in it,
and what the page then shows, read without any of Leaf's own readings."""

import json
import os
import sys
import time
from contextlib import suppress
from typing import Any, cast
from urllib.parse import urlsplit

from playwright.sync_api import Error, sync_playwright

from leaf.source.render_probes import wait_until_ready

# Every block of the page the author wrote carries `data-b`. Its letters are its words
# without the space between them, counted in code points, less what Leaf draws in it.
PAGE = r"""() => {
  if (window.fz) return;
  const up = (n) => n.parentNode ?? n.host ?? null;
  const near = (n, at) => { for (; n; n = n.assignedSlot && false ? null : up(n)) if (n.matches?.(at)) return n; return null; };
  const roots = (root = document, out = []) => {
    out.push(root);
    for (const e of root.querySelectorAll("*")) if (e.shadowRoot && !near(e, ".lf-ui")) roots(e.shadowRoot, out);
    return out;
  };
  const blocks = () => {
    const found = new Map();
    for (const r of roots()) for (const e of r.querySelectorAll("[data-b]"))
      if (!near(e, ".lf-ui")) found.set(e.dataset.b, e);
    return found;
  };
  const letters = (s) => [...s.replace(/\s+/gu, "")];
  const texts = (block) => {
    const walk = document.createTreeWalker(block, NodeFilter.SHOW_TEXT), out = [];
    while (walk.nextNode()) {
      const n = walk.currentNode;
      if (near(n, ".lf-ui,[data-lf-gen],style,script")) continue;
      if (near(n, "[data-b]") !== block) continue;
      out.push(n);
    }
    return out;
  };
  // Where a node and offset stand, in letters of the block over it.
  const at = (node, offset) => {
    const block = near(node, "[data-b]");
    if (!block || node.nodeType !== 3) return null;
    let n = 0;
    for (const t of texts(block)) {
      if (t === node) return [block.dataset.b, n + letters(t.data.slice(0, offset)).length];
      n += letters(t.data).length;
    }
    return null;
  };
  // The node and offset of a letter of a block; `end` for the place after it.
  const place = (name, n, end) => {
    const block = blocks().get(name);
    if (!block) return null;
    let left = n;
    for (const t of texts(block)) {
      let i = 0;
      for (const c of t.data) {
        if (!/\s/u.test(c)) { if (left === 0) return [t, end ? i + c.length : i]; left--; }
        i += c.length;
      }
    }
    return null;
  };
  const seen = (e) => e && e.checkVisibility({ opacityProperty: true, visibilityProperty: true }) && e.getClientRects().length > 0;
  const covered = (range, into, from) => {
    // Each piece of text a range covers, as [block, from, to].
    const [a, i] = [range.startContainer, range.startOffset], [b, j] = [range.endContainer, range.endOffset];
    const live = document.createRange();
    try { live.setStart(a, i); live.setEnd(b, j); } catch { return; }
    const top = live.commonAncestorContainer;
    const walk = document.createTreeWalker(top.nodeType === 3 ? top.parentNode : top, NodeFilter.SHOW_TEXT);
    while (walk.nextNode()) {
      const n = walk.currentNode;
      if (!live.intersectsNode(n)) continue;
      const s = n === a ? i : 0, e = n === b ? j : n.data.length;
      if (!letters(n.data.slice(s, e)).length) continue;
      const place = at(n, s);
      if (near(n, ".lf-ui,[data-lf-gen]") && !place) continue;
      into.push(place ? [place[0], place[1], place[1] + letters(n.data.slice(s, e)).length] : ["?", n.data.slice(s, e).slice(0, 60), from]);
    }
  };
  const field = () => {
    let a = document.activeElement;
    while (a?.shadowRoot?.activeElement) a = a.shadowRoot.activeElement;
    return near(a, "leaf-text,input,textarea,select");
  };
  window.fz = {
    said: [],
    at, place, blocks,
    words: () => Object.fromEntries([...blocks()].map(([n, b]) => [n, texts(b).map((t) => t.data).join("")])),
    shown: () => Object.fromEntries([...blocks()].map(([n, b]) => [n, Boolean(seen(b))])),
    marks: () => {
      const out = {};
      for (const [name, highlight] of CSS.highlights) {
        if (!name.startsWith("lf-")) continue;
        const into = [];
        for (const range of highlight) covered(range, into, name);
        if (into.length) out[name] = into;
      }
      return out;
    },
    choose: ([from, to, end]) => {
      const a = place(from[0], from[1], false), b = place(to[0], to[1], true);
      if (!a || !b) return null;
      const box = (p, end) => {
        const r = document.createRange();
        const c = String.fromCodePoint(p[0].data.codePointAt(end ? 0 : p[1]));
        if (end) { r.setStart(p[0], Math.max(0, p[1] - 1)); r.setEnd(p[0], p[1]); }
        else { r.setStart(p[0], p[1]); r.setEnd(p[0], p[1] + c.length); }
        const rects = [...r.getClientRects()], q = rects[end ? rects.length - 1 : 0];
        return q && [q.left, q.top, q.right, q.bottom];
      };
      return { a: box(a, false), b: box(b, true) };
    },
    reveal: ([from]) => {
      const a = place(from[0], from[1], false);
      a[0].parentElement.scrollIntoView({ block: "center", behavior: "instant" });
    },
    select: ([from, to]) => {
      const a = place(from[0], from[1], false), b = place(to[0], to[1], true);
      document.activeElement?.blur();
      getSelection().setBaseAndExtent(a[0], a[1], b[0], b[1]);
    },
    chosen: () => {
      const s = getSelection();
      if (!s.rangeCount || s.isCollapsed) return null;
      const shadows = roots().filter((r) => r !== document);
      let range = s.getRangeAt(0);
      if (s.getComposedRanges) {
        try { [range] = s.getComposedRanges({ shadowRoots: shadows }); } catch { }
      }
      const into = [];
      covered(range, into, "selection");
      return into;
    },
    tops: () => Object.fromEntries([...blocks(),
      // A question at the top of the window holds its place as well as any block.
      ...[...document.querySelectorAll("lf-group, lf-options, lf-options *, lf-playground *")].map((e, i) => [`ask ${i}`, e]),
    ].filter(([, b]) => seen(b)).map(([n, b]) => {
      const r = b.getBoundingClientRect();
      return [n, [Math.round(r.top * 10) / 10, Math.round(r.bottom * 10) / 10]];
    })),
    view: () => {
      const f = field(), a = document.activeElement;
      const b = f?.getBoundingClientRect();
      const card = document.getElementById("lf-margin-preview");
      const held = (q) => { const e = document.querySelector(q); return e && seen(e) ? e.value ?? null : null; };
      return {
        revision: Number(document.querySelector('meta[name="lf-revision"]')?.content),
        writing: f ? (near(f, ".lf-anchored-comment-box") ? "box" : near(f, ".lf-msg-editor") ? "edit"
          : near(f, "#lf-margin-preview") ? "reply" : near(f, ".lf-options-write") ? "own"
          : near(f, "lf-playground") ? `play:${f.name}` : near(f, "lf-draft") ? "letter"
          : near(f, ".lf-fp-field") ? `panel:${near(f, "leaf-text")?.getAttribute("name")}` : near(f, ".lf-thread") ? "reply" : "other") : null,
        text: f ? f.value : null,
        rect: b && [b.left, b.top, b.right, b.bottom].map(Math.round),
        box: held(".lf-anchored-comment-box leaf-text"),
        panel: held('.lf-fp-field leaf-text'),
        thread: near(f ?? a, "[data-lf-thread]")?.dataset.lfThread ?? null,
        card: card && seen(card) ? [...card.querySelectorAll("[data-lf-thread]")].map((t) => t.dataset.lfThread) : [],
        focus: a?.cloneNode(false).outerHTML?.slice(0, 160),
        said: fz.said.slice(-12),
        window: [innerWidth, innerHeight], scroll: [Math.round(scrollY), document.documentElement.scrollHeight],
        chosen: Object.fromEntries([...document.querySelectorAll("lf-options")].map((g) => [g.id,
          [...g.querySelectorAll(":scope > lf-option[selected]:not([data-lf-gen])")].map((o) => o.id)])),
        own: Object.fromEntries([...document.querySelectorAll("lf-options")].map((g) => [g.id,
          [...g.querySelectorAll(":scope > lf-option[data-lf-gen] .lf-own-words")].map((o) => o.textContent.trim())])),
        fields: Object.fromEntries([...document.querySelectorAll("lf-options")].map((g) => [g.id,
          g.querySelector(".lf-options-write leaf-text")?.value ?? null])),
        done: Object.fromEntries([...document.querySelectorAll("lf-options .lf-done")].map((d) => [near(d, "lf-options").id, d.getAttribute("aria-pressed")])),
        play: Object.fromEntries([...document.querySelectorAll("lf-playground form")].map((g) => [near(g, "lf-playground").id,
          Object.fromEntries([...g.elements].filter((e) => e.name && e.type !== "submit" && (e.type !== "radio" || e.checked)).map((e) => [e.name, e.type === "checkbox" ? e.checked : e.value]))])),
        sent: Object.fromEntries([...document.querySelectorAll("lf-playground form button:not([type=reset])")].map((d) => [near(d, "lf-playground").id, d.getAttribute("aria-pressed")])),
      };
    },
  };
  const hear = () => {
    for (const live of document.querySelectorAll(".lf-live, [role=alert]")) {
      const said = live.textContent.trim();
      if (said && fz.said.at(-1) !== said) fz.said.push(said);
    }
  };
  new MutationObserver(hear).observe(document, { subtree: true, childList: true, characterData: true });
}"""


class Tab:
    def __init__(self, browser):
        self.browser = browser
        self.context: Any = None
        self.page: Any = None
        self.url = None
        self.drop: list[str] = []
        self.dropped = 0
        self.forget()

    def forget(self):
        self.faults, self.heard, self.answered = [], [], []
        self.waiting: dict = {}

    def do_new(self, size, touch=False, **_):
        if self.context:
            with suppress(Error):
                self.context.close()
        self.forget()
        self.drop, self.dropped = [], 0
        more = {"has_touch": True} if touch else {}
        self.context = self.browser.new_context(
            viewport={"width": size[0], "height": size[1]}, **more
        )
        self.context.add_init_script(f"({PAGE})()")
        self.context.route("**/api/event*", self.route)
        self.page = self.watch(self.context.new_page())
        return {}

    def route(self, route):
        how = self.drop.pop(0) if self.drop else None
        if how is None:
            return route.continue_()
        self.dropped += 1
        if how == "before":
            return route.abort("connectionreset")
        # The server takes it, and its answer never arrives.
        with suppress(Error):
            route.fetch()
        with suppress(Error):
            route.abort("connectionreset")

    def watch(self, page):
        page.on("pageerror", lambda error: self.faults.append(str(error)[:600]))
        page.on("request", lambda r: self.waiting.setdefault(r, r.url[-60:]))
        page.on("requestfinished", lambda r: self.waiting.pop(r, None))
        page.on("requestfailed", lambda r: self.waiting.pop(r, None))
        page.on("console", lambda m: self.heard.append(m.text[:200]))

        def hear(r):
            if r.url.partition("?")[0].endswith("/api/event"):
                self.answered.append(r.status)

        page.on("response", hear)
        return page

    # What is asked

    def do_open(self, url, **_):
        self.url = url
        self.page.goto(url)
        return self.told()

    def do_reload(self, **_):
        self.page.reload()
        return self.told()

    def do_again(self, **_):
        """The tab closed, and the page opened in another."""
        self.page.close()
        self.page = self.watch(self.context.new_page())
        self.page.goto(self.url)
        return self.told()

    def do_drop(self, how, **_):
        self.drop[:] = how
        return {}

    def do_offline(self, on, **_):
        self.context.set_offline(on)
        return {}

    def do_read(self, **_):
        return self.told()

    def do_pump(self, **_):
        self.page.wait_for_timeout(30)
        return {}

    def do_view(self, **_):
        return self.page.evaluate("fz.view()")

    def told(self):
        for turn in range(6):
            try:
                if self.page.evaluate("location.href").startswith(("chrome-error", "about:neterror")):
                    self.page.goto(self.url)
                origin = urlsplit(self.url)
                state = self.page.request.get(
                    f"{origin.scheme}://{origin.netloc}/api/state"
                )
                wait_until_ready(self.page, state.json(), timeout_ms=30000)
                return self.page.evaluate(
                    "() => ({...fz.view(), marks: fz.marks(), words: fz.words(),"
                    " shown: fz.shown(), tops: fz.tops()})"
                )
            except Error as error:
                if "context was destroyed" not in str(error) or turn == 5:
                    raise
                self.page.wait_for_load_state()

    def do_rest(self, **_):
        """The person takes the caret out of whatever box holds it."""
        self.page.evaluate("""() => {
          let at = document.activeElement;
          while (at?.shadowRoot?.activeElement) at = at.shadowRoot.activeElement;
          at?.blur?.();
        }""")
        return {}

    def do_acts(self, ops, posts=0, settle=True, **_):
        before = len(self.answered)
        said = {}
        for kind, *rest in ops:
            said |= getattr(self, f"op_{kind}")(*rest) or {}
        until = time.monotonic() + 15
        while len(self.answered) < before + posts and time.monotonic() < until:
            self.page.wait_for_timeout(10)
        return {**(self.told() if settle else self.page.evaluate("fz.view()")), **said}

    def op_key(self, key):
        self.page.keyboard.press(key)

    def op_type(self, words):
        self.page.keyboard.type(words)

    def op_put(self, words):
        self.page.keyboard.insert_text(words)

    def op_wait(self, ms):
        self.page.wait_for_timeout(ms)

    def op_wheel(self, by):
        size = self.page.viewport_size
        self.page.mouse.move(size["width"] - 5, size["height"] // 2)
        self.page.mouse.wheel(0, by)
        self.still()

    def still(self):
        was = None
        for _ in range(40):
            self.page.wait_for_timeout(50)
            now = self.page.evaluate("[scrollX, scrollY]")
            if now == was:
                return
            was = now

    def op_click(self, at, *spot):
        where = {"x": spot[0], "y": spot[1]} if spot else None
        self.page.locator(at).first.click(position=where, timeout=6000)

    def op_check(self, at):
        self.page.locator(at).first.check(timeout=6000)

    def op_blur(self):
        self.page.evaluate("document.activeElement?.blur()")

    def op_quiet(self):
        """Back to the page, a layer at a time."""
        for _ in range(6):
            view = self.page.evaluate("fz.view()")
            if not view["writing"] and not view["card"] and view["focus"].startswith("<body"):
                break
            self.page.keyboard.press("Escape")
            self.page.wait_for_timeout(50)
        self.page.evaluate("document.activeElement?.blur()")

    def op_caret(self, at):
        self.page.locator(at).first.evaluate(
            "(b) => { b.focus(); const n = b.value.length; b.setSelectionRange(n, n); }"
        )

    def op_choose(self, start, end, how):
        """Select from one letter to another, as a drag or by the keyboard's ends."""
        page = self.page
        page.evaluate("(a) => fz.reveal(a)", [start])
        self.still()
        if how == "drag":
            boxes = page.evaluate("(a) => fz.choose(a)", [start, end])
            high = page.viewport_size["height"]
            a, b = boxes["a"], boxes["b"]
            if a and b and all(4 < y < high - 90 for y in (a[1], a[3], b[1], b[3])):
                page.mouse.move(int(a[0]) + 1, (a[1] + a[3]) / 2)
                page.mouse.down()
                page.mouse.move(b[2] - 1, (b[1] + b[3]) / 2, steps=6)
                page.mouse.move(b[2], (b[1] + b[3]) / 2)
                page.mouse.up()
                page.wait_for_timeout(60)
                got = page.evaluate("fz.chosen()")
                if got:
                    return {"chose": got, "by": "drag"}
        page.evaluate("(a) => fz.select(a)", [start, end])
        page.wait_for_timeout(120)
        return {"chose": page.evaluate("fz.chosen()"), "by": "select"}

    def op_press(self, x, y):
        self.page.mouse.click(x, y)

    def op_message(self):
        """Edit the first message of the thread that stands open."""
        page = self.page
        message = page.locator("#lf-margin-preview .lf-msg, .lf-fp-view .lf-msg").first
        message.locator(".lf-msg-text").first.dblclick(timeout=6000)

    def op_js(self, script, argument=None):
        return {"js": self.page.evaluate(script, argument)}

    def op_shot(self, path):
        self.page.screenshot(path=path)


def main():
    out = sys.stdout
    with sync_playwright() as playwright:
        browser = getattr(playwright, sys.argv[1]).launch()
        tab = Tab(browser)
        for line in sys.stdin:
            asked = json.loads(line)
            began = time.monotonic()
            try:
                said = getattr(tab, f"do_{asked.pop('do')}")(**asked) or {}
                answer = {"ok": True, **said}
            except Exception as error:
                answer = {
                    "ok": False,
                    "error": f"{type(error).__name__}: {error}"[:1200],
                    "heard": tab.heard[-12:],
                    "waiting": list(tab.waiting.values())[-8:],
                }
                if (shots := os.environ.get("HISTORY_FUZZ_SHOTS")) and tab.page:
                    with suppress(Error):
                        tab.page.screenshot(path=f"{shots}/{int(time.time())}.png")
            answer["faults"], tab.faults = tab.faults, []
            answer["took"] = round(time.monotonic() - began, 2)
            print(json.dumps(answer), file=out, flush=True)
        cast(Any, browser).close()


main()
