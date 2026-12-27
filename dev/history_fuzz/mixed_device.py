"""A device a person holds: an engine, a hand (mouse, touch or keys alone) and a network of
its own. It knows how to press, select, type and look; what is worth doing is in
`mixed_acts.py`."""

import json
import re
import time
from contextlib import suppress

from playwright.sync_api import Error

HELPER = r"""() => {
  // A tab the browser drops tells the page nothing.
  for (const [on, kinds] of [[window, ["pagehide", "beforeunload", "unload"]], [document, ["visibilitychange", "freeze"]]])
    for (const kind of kinds) on.addEventListener(kind, (e) => { if (window.mxDropped) e.stopImmediatePropagation(); }, true);
  if (window.mx) return;
  const up = (e) => e.parentNode ?? e.host;
  const near = (e, at) => { for (; e; e = up(e)) if (e.matches?.(at)) return e; return null; };
  const seen = (e) => Boolean(e) && e.checkVisibility({ opacityProperty: true, visibilityProperty: true }) && e.getClientRects().length > 0;
  const deep = () => { let a = document.activeElement; while (a?.shadowRoot?.activeElement) a = a.shadowRoot.activeElement; return a; };
  const all = (at, root = document, out = []) => { out.push(...root.querySelectorAll(at)); for (const e of root.querySelectorAll("*")) if (e.shadowRoot) all(at, e.shadowRoot, out); return out; };
  const FIELD = "leaf-text,input:not([type=radio]):not([type=checkbox]),textarea,.cm-content,[contenteditable]:not([contenteditable=false])";
  const value = (f) => f.value ?? f.textContent;
  const place = (f) => {
    if (near(f, ".lf-msg-editor")) return "edit";
    if (near(f, ".lf-options-write")) return "own:" + near(f, "lf-options").id;
    if (near(f, "lf-playground")) return "field:" + f.getAttribute("name");
    if (near(f, "lf-draft")) return "letter:" + near(f, "lf-draft").id;
    if (near(f, "lf-file-editor")) return "file:" + near(f, "lf-file-editor").id;
    if (near(f, "[data-lf-thread]") || f.getAttribute("name") === "reply") return "reply:" + (near(f, "[data-lf-thread]")?.dataset.lfThread ?? "");
    if (near(f, ".lf-anchored-comment-box, .lf-fp-field")) return "comment";
    return "other:" + (f.getAttribute("name") ?? f.getAttribute("aria-label") ?? "");
  };
  // The control itself, where the selector meets one that is in view, else the first.
  const one = (at) => { const some = all(at); return some.find(seen) ?? some[0]; };
  const fits = (b) => b.top >= 60 && b.bottom <= Math.min(innerHeight, visualViewport.height) - 110;
  window.mx = {
    all, one, seen, near, said: [], clicks: [],
    here: (at) => seen(one(at)),
    count: (at) => all(at).filter(seen).length,
    view: () => {
      const f = near(deep(), FIELD);
      return { place: f ? place(f) : null, text: f ? value(f) : null, focus: deep()?.cloneNode(false).outerHTML?.slice(0, 160) ?? null,
        revision: Number(document.querySelector('meta[name="lf-revision"]')?.content), touch: matchMedia("(pointer: coarse)").matches,
        threads: [...new Set(all("#lf-margin-preview [data-lf-thread], .lf-fp-view [data-lf-thread]").filter(seen).map((t) => t.dataset.lfThread))] };
    },
    boxes: () => { const got = []; for (const f of all(FIELD)) { const parent = near(up(f), "leaf-text"); if (!parent && value(f)) got.push([place(f), value(f)]); } return got; },
    traffic: () => JSON.parse(document.documentElement.getAttribute("data-lf-traffic") ?? "{}"),
    // The thread the keyboard is in.
    into: () => near(deep(), "[data-lf-thread], #lf-margin-preview, .lf-fp-view") !== null,
    // What stands at a spot, by its ids.
    ids: (x, y) => { const got = []; for (let e = document.elementFromPoint(x, y); e; e = up(e)) if (e.id) got.push(e.id); return got; },
    // Where to press a control: brought into view first, as a person would.
    spot: (at, dx, dy) => {
      const e = one(at);
      if (!seen(e)) return null;
      let b = e.getBoundingClientRect();
      if (!fits(b) && !near(e, ".lf-fp-view, #lf-margin-preview, .lf-anchored-comment-box")) { e.scrollIntoView({ block: "center", behavior: "instant" }); b = e.getBoundingClientRect(); }
      const x = b.left + (dx === null ? b.width / 2 : Math.min(dx, b.width / 2)), y = b.top + (dy === null ? b.height / 2 : Math.min(dy, b.height / 2));
      let hit = document.elementFromPoint(x, y);
      while (hit?.shadowRoot) { const inner = hit.shadowRoot.elementFromPoint(x, y); if (!inner || inner === hit) break; hit = inner; }
      let clear = false;
      for (let h = hit; h; h = up(h)) if (h === e) clear = true;
      return { x, y, clear };
    },
    // The box of some words, wherever they are drawn.
    words: (root, words) => {
      const top = document.getElementById(root);
      if (!top) return null;
      const texts = [], walk = (n) => { for (const c of n.childNodes) { if (c.nodeType === 3) texts.push(c); else { if (c.shadowRoot) walk(c.shadowRoot); walk(c); } } };
      if (top.shadowRoot) walk(top.shadowRoot);
      walk(top);
      const r = document.createRange();
      const t = texts.find((t) => { const i = t.data.indexOf(words); if (i < 0) return false; r.setStart(t, i); r.setEnd(t, i + words.length); return r.getClientRects().length > 0; });
      if (!t) return null;
      let b = r.getBoundingClientRect();
      if (!fits(b)) { scrollBy({ top: b.top - innerHeight / 2, behavior: "instant" }); b = r.getBoundingClientRect(); }
      let hit = document.elementFromPoint(b.left + b.width / 2, b.top + b.height / 2), clear = false;
      for (let h = t.parentElement; h; h = up(h)) if (h === hit) clear = true;
      return { x: b.left, y: b.top, w: b.width, h: b.height, clear, range: r };
    },
    select: (root, words) => {
      const at = mx.words(root, words);
      if (!at) return false;
      document.activeElement?.blur(); getSelection().removeAllRanges(); getSelection().addRange(at.range);
      return true;
    },
    taps: (x, y, clicks) => {
      let el = document.elementFromPoint(x, y);
      while (el?.shadowRoot) { const inner = el.shadowRoot.elementFromPoint(x, y); if (!inner || inner === el) break; el = inner; }
      const at = { bubbles: true, cancelable: true, composed: true, clientX: x, clientY: y };
      for (const pointerId of [7, 8]) for (const type of ["pointerdown", "pointerup"])
        el.dispatchEvent(new PointerEvent(type, { ...at, isPrimary: true, pointerType: "touch", pointerId }));
      for (const detail of clicks) for (const type of ["mousedown", "mouseup", "click"])
        el.dispatchEvent(new MouseEvent(type, { ...at, detail }));
    },
    kept: (at) => {
      const e = one(at), b = e?.getBoundingClientRect(), held = e && near(deep(), at);
      return Boolean(e && fits(b) && !held && !/not saved/i.test(e.shadowRoot?.textContent ?? "") && !/not saved/i.test(e.textContent));
    },
    focus: (at) => { const e = one(at); if (!e?.getClientRects().length) return false; if (!fits(e.getBoundingClientRect())) e.scrollIntoView({ block: "center", behavior: "instant" }); e.focus({ preventScroll: true }); return Boolean(near(deep(), "*") && (e === document.activeElement || e.contains(document.activeElement) || e === deep() || near(deep(), at))); },
    state: () => ({
      chosen: Object.fromEntries(all("lf-options").map((g) => [g.id, [...new Set([...g.querySelectorAll(":scope > lf-option[selected]")].map((o) => o.hasAttribute("data-lf-gen") ? "own" : o.id))].sort()])),
      done: Object.fromEntries(all("lf-options").map((g) => [g.id, g.querySelector(".lf-done")?.getAttribute("aria-pressed") === "true"])),
      used: document.querySelector("#pg-use")?.getAttribute("aria-pressed") === "true",
      rows: Object.fromEntries([...document.querySelectorAll("#rows tbody tr[id]")].map((r) => [r.id, r.querySelector("[role=radio][aria-checked=true]")?.closest("[data-lf-answer]").dataset.lfAnswer ?? null])),
      rowdone: document.querySelector("#rows .lf-table-done")?.getAttribute("aria-pressed") === "true",
      cards: Object.fromEntries([...document.querySelectorAll("#bd lf-card")].map((c) => [c.id, c.closest("lf-column").id])),
      fields: Object.fromEntries([...(document.querySelector("#pg form")?.elements ?? [])].filter((e) => e.name).map((e) => [e.name, e.type === "checkbox" ? e.checked : e.value])),
      letter: document.querySelector("#dr .lf-draft-body")?.dataset.lfSourceWords ?? null,
      card: document.querySelector("#deck > [data-lf-view]:not([hidden])")?.id ?? null, deck: [...document.querySelectorAll("#deck > [data-lf-view]")].map((c) => c.id),
      tab: document.querySelector("#t-ta")?.checkVisibility() ?? null, fold: document.querySelector("#fold")?.open ?? null,
      ids: [...document.querySelectorAll("main [id]")].map((e) => e.id),
    }),
  };
  addEventListener("click", (e) => { const t = e.composedPath()[0]; mx.clicks.push([near(t, "lf-options")?.id ?? null, near(t, "lf-option")?.id ?? null, near(t, "[id]")?.id ?? null, e.detail]); }, true);
  const hear = () => { for (const live of document.querySelectorAll(".lf-live, [role=alert], [role=status]")) { const said = live.textContent.trim(); if (said && mx.said.at(-1) !== said) mx.said.push(said); } };
  new MutationObserver(hear).observe(document, { subtree: true, childList: true, characterData: true });
}"""

SIZES = {"mouse": (1280, 900), "keys": (1280, 900), "touch": (390, 844)}


class Device:
    def __init__(self, h, name, engine, hand, browser):
        self.h, self.name, self.engine, self.hand = h, name, engine, hand
        wide, high = SIZES[hand]
        more = {"has_touch": True} if hand == "touch" else {}
        if hand == "touch" and engine != "firefox":
            more["is_mobile"] = True
        self.context = browser.new_context(viewport={"width": wide, "height": high}, reduced_motion="reduce", **more)
        self.context.add_init_script(f"({HELPER})()")
        self.mode, self.held, self.offline = "pass", [], False
        self.errors: list[str] = []
        self.sends: list[dict] = []
        self.tapped = (-99, -99, 0.0)
        # What happens between the next press being aimed and its landing.
        self.aimed = None
        self.open()

    # The network

    def open(self):
        self.page = self.context.new_page()
        self.page.on("pageerror", lambda e: self.errors.append(str(e)[:300]))
        self.page.on("dialog", lambda d: d.accept())
        self.page.route("**/api/event*", self.route)
        self.held = []
        if not self.offline:
            self.goto()

    def drop(self, same, silent):
        """The browser drops the tab without a word to the page, and loads it again in the
        same tab, whose own storage it kept, once the signal is back. Or the person closes the
        tab, or ends the browser, which is `silent`, and opens the page again from its link."""
        if silent:
            # A form keeps what is typed once the typing pauses. No hand ends a browser sooner.
            self.h.pump(1500)
        if same or silent:
            self.js("() => { window.mxDropped = true; }")
        if same:
            self.page.goto("about:blank")
        else:
            self.page.close()
        time.sleep(0.3)
        self.h.net(self, "pass")
        if same:
            self.goto()
        else:
            self.open()

    def goto(self):
        # What the page said goes with the loading.
        with suppress(Exception):
            self.h.notices += self.js("mx.said")
        for turn in range(30):
            # A server that is starting refuses for a while.
            try:
                self.page.goto(self.h.leaf.url, timeout=30000)
                self.page.wait_for_function("document.body?.hasAttribute('data-lf-presented')", timeout=30000)
                return
            except Error:
                if turn == 29:
                    raise
                self.h.pump(500)

    def route(self, route):
        with suppress(Exception):
            self.sends.append({**json.loads(route.request.post_data or "{}"), "how": self.mode})
        with suppress(Error):
            if self.mode == "pass":
                route.continue_()
            elif self.mode == "hold":
                self.held.append((0, route))
            elif self.mode == "refuse":
                route.abort("connectionreset")
            elif self.mode == "deaf":
                # The server hears it, and its answer is lost on the way.
                route.fetch()
                route.abort("connectionreset")
            else:
                self.held.append((time.monotonic() + self.mode, route))

    def tick(self):
        for due, route in [x for x in self.held if x[0] and x[0] <= time.monotonic()]:
            self.held.remove((due, route))
            with suppress(Error):
                route.continue_()

    def net(self, how):
        if how == "offline" or self.offline:
            self.offline = how == "offline"
            self.context.set_offline(self.offline)
        self.mode = "pass" if how == "offline" else how
        if how == "pass":
            held, self.held = self.held, []
            for _, route in held:
                with suppress(Error):
                    route.continue_()

    # Looking

    def js(self, script, *args):
        for turn in range(4):
            try:
                return self.page.evaluate(script, *args)
            except Error as error:
                # The page loads itself again for another Leaf.
                if turn == 3 or not re.search("context was destroyed|mx is not defined|navigat", str(error)):
                    raise
                self.h.count_as("asked a page as it loaded itself again")
                with suppress(Error):
                    self.page.wait_for_function("document.body?.hasAttribute('data-lf-presented') && window.mx", timeout=20000)

    def view(self):
        return self.js("mx.view()")

    def state(self):
        return self.js("mx.state()")

    def sees(self, at):
        return self.js("(at) => mx.here(at)", at)

    # The hands

    def key(self, *keys):
        for key in keys:
            self.page.keyboard.press(key)

    def type(self, words):
        self.page.keyboard.type(words)

    def tap(self, x, y, times=1, gap=0):
        # Two presses at once on one spot are a double one, which only `times` means here.
        wx, wy, at = self.tapped
        if abs(x - wx) < 40 and abs(y - wy) < 40:
            self.h.pump(max(0, 1050 - (time.monotonic() - at) * 1000))
        if self.hand == "touch" and self.engine == "webkit" and times == 2:
            # What Safari sends for a quick double tap on an iPhone: the second tap's click
            # alone, or the first tap's too, before it or after it.
            self.js("([x, y, clicks]) => mx.taps(x, y, clicks)", [x, y, self.clicks])
        elif self.hand == "touch":
            # A page wider than the phone is drawn smaller, and a tap goes by the glass.
            tx, ty = self.js("([x, y]) => { const v = visualViewport; return [(x - v.offsetLeft) * v.scale, (y - v.offsetTop) * v.scale]; }", [x, y])
            for n in range(times):
                if n and gap:
                    self.h.pump(gap)
                self.page.touchscreen.tap(tx, ty)
        elif gap and times > 1:
            for n in range(times):
                if n:
                    self.h.pump(gap)
                self.page.mouse.click(x, y)
        else:
            self.page.mouse.click(x, y, click_count=times)
        self.tapped = (x, y, time.monotonic())
        for entry in self.h.typed.values():
            if entry.get("reloaded") and entry["device"] == self.name and not self.js("([x, y]) => Boolean(document.elementFromPoint(x, y)?.closest('#dr'))", [x, y]):
                entry["away"] = True

    def press(self, at, dx=None, dy=None, times=1, gap=0):
        """A press on a control, where it stands now. Whether it could be pressed."""
        if self.hand == "keys":
            if not self.js("(at) => mx.focus(at)", at):
                return False
            for _ in range(times):
                self.key("Enter")
            return True
        for turn in range(3):
            spot = self.js("([at, x, y]) => mx.spot(at, x, y)", [at, dx, dy])
            if spot is None:
                return False
            if spot["clear"]:
                if self.aimed:
                    aimed, self.aimed = self.aimed, None
                    aimed(self.js("([x, y]) => mx.ids(x, y)", [spot["x"], spot["y"]]))
                self.tap(spot["x"], spot["y"], times, gap)
                return True
            if turn == 1:
                self.quiet()
            self.h.pump(120)
        return False

    def choose(self, words):
        """A choice of the menu that a clash in the file opened."""
        choice = self.page.locator("#ed .lf-file-editor-choices").get_by_text(words, exact=True)
        if not choice.count() or not choice.is_visible():
            return False
        if self.hand == "keys":
            choice.focus()
            self.key("Enter")
        elif self.hand == "touch":
            choice.tap(timeout=3000)
        else:
            choice.click(timeout=3000)
        return True

    def quiet(self):
        """Back to the page, a layer at a time."""
        for _ in range(6):
            view = self.view()
            if not view["place"] and not view["threads"] and not self.sees(".lf-anchored-comment-box"):
                break
            self.key("Escape")
            self.h.pump(60)
        self.js("() => { document.activeElement?.blur(); getSelection().removeAllRanges(); }")

    def select(self, root, words):
        """Select some words, by the hand's own way. Whether the page has them selected."""
        if self.hand == "mouse":
            at = self.js("([a, b]) => { const w = mx.words(a, b); return w && { ...w, range: null }; }", [root, words])
            if not at or not at["clear"]:
                return False
            if " " in words:
                y = at["y"] + at["h"] / 2
                self.page.mouse.move(at["x"] + 1, y)
                self.page.mouse.down()
                self.page.mouse.move(at["x"] + at["w"] / 2, y, steps=3)
                self.page.mouse.move(at["x"] + at["w"] - 1, y, steps=3)
                self.page.mouse.up()
            else:
                self.page.mouse.dblclick(at["x"] + at["w"] / 2, at["y"] + at["h"] / 2)
            # A selection in a shadow tree isn't told the same way in every engine.
            if root != "df" and words.split()[0] not in self.js("String(getSelection())"):
                return False
        elif not self.js("([a, b]) => mx.select(a, b)", [root, words]):
            return False
        self.h.pump(120 if self.hand == "touch" else 30)
        return True
