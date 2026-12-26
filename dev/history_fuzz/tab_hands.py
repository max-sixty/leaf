"""What a tab does for the person who works by hand: the letters on the page as they are
drawn, what each reads as, where a press on one went, and the box being typed in."""

import json
import os
import time

# Every press and landing since a letter was typed, and what each thing on a page is.
HANDS = r"""() => {
  const up = (e) => e.parentElement ?? e.getRootNode().host ?? null;
  const near = (e, at) => { for (; e; e = up(e)) if (e.matches?.(at)) return e; return null; };
  const deep = (root, out = []) => {
    for (const e of root.querySelectorAll("*")) {
      out.push(e);
      if (e.shadowRoot) deep(e.shadowRoot, out);
    }
    return out;
  };
  const rect = (e) => {
    const b = e.getBoundingClientRect();
    return [b.left, b.top, b.width, b.height].map((n) => Math.round(n * 10) / 10);
  };
  const seen = (e) => e.checkVisibility({ opacityProperty: true, visibilityProperty: true });
  const PRESS = "button,a[href],summary,leaf-text,input,textarea,select,[role=button],[role=tab],[role=menuitem],[tabindex='0'],.lf-pick,.lf-margin-entry";
  const what = (e) => {
    let at;
    if ((at = near(e, ".lf-pick"))) {
      const option = near(at, "lf-option");
      return option?.hasAttribute("data-lf-gen") ? ["own", ""] : ["option", option?.id];
    }
    if (near(e, ".lf-done")) return ["done", ""];
    if ((at = near(e, ".lf-group-comment"))) return ["group", near(at, "lf-group")?.id];
    if ((at = near(e, ".lf-margin-entry")))
      return [/thread/i.test(at.getAttribute("aria-label") ?? "") ? "entry" : "mark", near(at, "[data-lf-margin-for]")?.dataset.lfMarginFor ?? null];
    if ((at = near(e, ".lf-resolve")))
      return ["resolve", ""];
    if ((at = near(e, "leaf-text"))) {
      if (near(at, ".lf-options-write")) return ["write", near(at, "lf-options")?.id];
      return ["field", at.getAttribute("aria-label") ?? at.getAttribute("name") ?? ""];
    }
    if ((at = near(e, "main a[href]"))) return ["link", at.id];
    if ((at = near(e, "main summary"))) return ["fold", ""];
    if ((at = near(e, PRESS)))
      return ["other", (at.getAttribute("aria-label") ?? at.innerText ?? "").slice(0, 40)];
    return ["none", e?.localName ?? ""];
  };
  const focus = () => {
    let a = document.activeElement;
    while (a?.shadowRoot?.activeElement) a = a.shadowRoot.activeElement;
    return a;
  };
  const threads = (root) =>
    [...new Set([...root.querySelectorAll("[data-lf-thread]")].filter(seen).map((t) => t.dataset.lfThread))];
  window.fuzzHand = {
    pressed: [],
    chips: () =>
      [...document.querySelectorAll(".lf-key-hint[data-lf-hint-code]")]
        .filter((c) => getComputedStyle(c).visibility === "visible" && c.getClientRects().length)
        .map((c) => ({
          code: c.dataset.lfHintCode,
          box: rect(c),
          kind: c.dataset.lfGoToKind ?? null,
          current: c.classList.contains("lf-current"),
        }))
        // One carried past the window's edge with its target is out of sight.
        .filter(({ box: [x, y, wide, high] }) => x >= 0 && y >= 0 && x + wide <= innerWidth && y + high <= innerHeight),
    // What stands nearest a letter among everything on the page that a press works.
    reads: ({ box: [left, top, width, height], kind }) => {
      const x = left + width / 2, y = top + height / 2;
      // A letter over Leaf's panel names something in it, not the page underneath.
      const under = document.elementsFromPoint(x, y).find((e) => !near(e, ".lf-key-chips"));
      const panel = near(under, ".lf-floating-panel, .lf-margin-preview");
      const found = deep(document)
        .filter((e) => e.matches(PRESS) && !near(e, ".lf-key-chips") && seen(e) && (!panel || panel.contains(e)))
        .map((e) => {
          const b = e.getBoundingClientRect();
          const dx = Math.max(b.left - x, 0, x - b.right), dy = Math.max(b.top - y, 0, y - b.bottom);
          return { e, off: Math.hypot(dx, dy), corner: Math.hypot(b.left - x, b.top - y), area: b.width * b.height };
        })
        .filter(({ area }) => area)
        .sort((a, b) => a.off - b.off || a.area - b.area);
      const own = found[0];
      if (!own || own.off > 40) return null;
      return { what: what(own.e), off: own.off, next: found.slice(1, 4).map((f) => [what(f.e), Math.round(f.off)]) };
    },
    // Each thing's box, and the box of what is drawn in it.
    drawn: () =>
      Object.fromEntries(
        [...document.querySelectorAll("main [id]")].filter(seen).map((e) => {
          let [left, top, width, height] = rect(e);
          const pane = e.closest("#pn")?.getBoundingClientRect();
          if (pane) {
            height = Math.max(0, Math.min(top + height, pane.bottom) - Math.max(top, pane.top));
            top = Math.max(top, pane.top);
          }
          const walk = document.createTreeWalker(e, NodeFilter.SHOW_TEXT);
          const range = document.createRange();
          let box = null;
          while (walk.nextNode()) {
            if (!walk.currentNode.data.trim()) continue;
            range.selectNodeContents(walk.currentNode);
            for (const b of range.getClientRects()) {
              const to = [Math.max(b.left, left), Math.max(b.top, top), Math.min(b.right, left + width), Math.min(b.bottom, top + height)];
              if (to[2] <= to[0] || to[3] <= to[1]) continue;
              box = box ? [Math.min(box[0], to[0]), Math.min(box[1], to[1]), Math.max(box[2], to[2]), Math.max(box[3], to[3])] : to;
            }
          }
          return [e.id, box ? [box[0], box[1], box[2] - box[0], box[3] - box[1]] : [-9999, -9999, 0, 0]];
        }),
      ),
    places: () =>
      Object.fromEntries(
        [...document.querySelectorAll("main [id]")]
          .filter((e) => seen(e) && e.getClientRects().length && !near(e, ".lf-ui"))
          .map((e) => [e.id, rect(e)]),
      ),
    entries: () =>
      deep(document).filter((e) => e.matches(".lf-margin-entry") && seen(e) && what(e)[0] === "entry" && (() => {
        const b = e.getBoundingClientRect();
        const x = b.left + b.width / 2, y = b.top + b.height / 2;
        return near(document.elementFromPoint(x, y), ".lf-margin-entry") === e;
      })()),
    entry: (n) => {
      const all = fuzzHand.entries();
      if (!all.length) return null;
      const e = all[n % all.length], b = e.getBoundingClientRect();
      return { x: b.left + b.width / 2, y: b.top + b.height / 2, what: what(e)[1] };
    },
    // Whole words in the window, nearest the edge asked for.
    words: (n, edge) => {
      const wide = innerWidth, high = innerHeight, found = [];
      for (const p of document.querySelectorAll("main p[id], main li[id]")) {
        if (!seen(p) || near(p, "lf-suggestion")) continue;
        const walk = document.createTreeWalker(p, NodeFilter.SHOW_TEXT);
        while (walk.nextNode()) {
          if (walk.currentNode.parentElement !== p) continue;
          for (const m of walk.currentNode.data.matchAll(/\S+/g)) {
            const range = document.createRange();
            range.setStart(walk.currentNode, m.index);
            range.setEnd(walk.currentNode, m.index + m[0].length);
            const b = range.getBoundingClientRect();
            if (b.top < 2 || b.left < 2 || b.right > wide - 2 || b.bottom > high - 2 || !b.width) continue;
            if (near(document.elementFromPoint((b.left + b.right) / 2, (b.top + b.bottom) / 2), "p,li") !== p) continue;
            found.push({ box: [b.left, b.top, b.right, b.bottom], words: m[0], id: p.id, many: p.textContent.split(m[0]).length > 2 });
          }
        }
      }
      const off = { top: (f) => f.box[1], bottom: (f) => high - f.box[3], left: (f) => f.box[0], right: (f) => wide - f.box[2] }[edge];
      found.sort((a, b) => off(a) - off(b));
      const all = found.filter((f) => !f.many && !f.id.startsWith("sug")).slice(0, 3);
      return all.length ? all[n % all.length] : null;
    },
    read: () => {
      const a = focus();
      const f = a && near(a, "leaf-text");
      const card = document.getElementById("lf-margin-preview");
      const view = document.querySelector(".lf-fp-view");
      const shown = card && seen(card) && card.getClientRects().length ? card : view && seen(view) ? view : null;
      let surface = null, thread = null, clear = true, cover = null;
      if (f) {
        const write = near(f, ".lf-options-write");
        surface = near(f, ".lf-anchored-comment-box") ? "box"
          : near(f, "#lf-margin-preview") ? "reply"
          : write ? `write:${near(f, "lf-options")?.id}`
          : near(f, "#dr") ? "letter"
          : /^Reply/.test(f.getAttribute("aria-label") ?? "") ? "panel" : "page";
        thread = near(f, "[data-lf-thread]")?.dataset.lfThread ?? null;
        const b = f.getBoundingClientRect();
        const x = b.left + Math.min(b.width / 2, 40), y = b.bottom - Math.min(b.height / 2, 14);
        let at = document.elementFromPoint(x, y);
        while (at?.shadowRoot) {
          const inner = at.shadowRoot.elementFromPoint(x, y);
          if (!inner || inner === at) break;
          at = inner;
        }
        const own = near(f, ".lf-anchored-comment-box, #lf-margin-preview, lf-options, lf-draft, .lf-floating-panel") ?? near(f, ".lf-chrome > *");
        clear = Boolean(at && (near(at, "leaf-text") === f || at.contains(f) || own?.contains(at)));
        cover = at && `${at.localName}.${at.className}`.slice(0, 80);
      }
      const menu = [...document.querySelectorAll(".lf-response-options, .lf-react-palette")].filter(
        (m) => seen(m) && m.getClientRects().length)[0];
      return {
        active: a?.localName ?? "none",
        focus: a?.cloneNode(false).outerHTML?.slice(0, 160),
        surface, thread, clear, cover,
        writing: Boolean(f),
        text: f ? f.value : (document.querySelector(".lf-anchored-comment-box leaf-text")?.value ?? null),
        field: f ? rect(f) : null,
        menu: menu ? rect(menu) : null,
        card: shown ? rect(shown) : null,
        threads: shown ? threads(shown) : [],
        window: [innerWidth, innerHeight],
        scrolled: Math.round(scrollY),
        pinch: visualViewport.scale,
      };
    },
  };
  const hear = (event) => {
    const e = event.composedPath()[0];
    if (e instanceof Element) fuzzHand.pressed.push([event.type, what(e)]);
  };
  addEventListener("click", hear, true);
  addEventListener("focusin", hear, true);
}"""


def read_hand(page):
    return {"hand": page.evaluate("window.fuzzHand ? fuzzHand.read() : null")}


SIZE: dict = {}


def hands(page, kind, rest):
    """One thing the person does by hand; whether it is one."""
    if kind == "size":
        SIZE["at"] = rest
        page.set_viewport_size({"width": rest[0], "height": rest[1]})
        page.wait_for_timeout(120)
    elif kind == "zoom":
        # A browser's zoom gives the page a smaller window, in its own pixels.
        now = page.viewport_size
        page.set_viewport_size(
            {n: max(320, round(now[n] / rest[0])) for n in ("width", "height")}
        )
        page.wait_for_timeout(120)
        page.set_viewport_size(now)
        page.wait_for_timeout(120)
    elif kind == "pinch":
        if page.context.browser.browser_type.name == "chromium":
            devtools = page.context.new_cdp_session(page)
            for scale in (1.6, 1):
                devtools.send("Emulation.setPageScaleFactor", {"pageScaleFactor": scale})
                page.wait_for_timeout(120)
            devtools.detach()
    elif kind == "wheel":
        size = page.viewport_size
        page.mouse.move(size["width"] - 6, size["height"] // 3)
        if rest[0]:
            page.mouse.wheel(0, rest[0])
        still(page)
    elif kind == "wait":
        page.wait_for_timeout(rest[0])
    elif kind == "keys":
        first = True
        for part in rest[0].split("\n"):
            if not first:
                page.keyboard.press("Shift+Enter")
            page.keyboard.type(part)
            first = False
    elif kind == "quiet":
        # Back to the page, a layer at a time.
        for _ in range(7):
            at = page.evaluate("fuzzHand.read()")
            if not at["writing"] and not at["threads"] and at["active"] == "body":
                break
            page.keyboard.press("Escape")
            page.wait_for_timeout(60)
        page.evaluate("document.activeElement?.blur()")
    elif kind == "menu":
        menu = page.locator(
            ".lf-anchored-comment-box .lf-response-trigger:visible"
        )
        if menu.count():
            menu.click(timeout=4000)
            page.wait_for_timeout(150)
    elif kind == "send":
        button = page.locator(
            ".lf-anchored-comment-box .lf-compose-submit:visible,"
            " .lf-thread-send:visible"
        ).last
        box, high = button.bounding_box(), page.viewport_size["height"]
        # Send fades where the words reach it.
        drawn = button.evaluate("(b) => Number(getComputedStyle(b).opacity)")
        if drawn > 0.9 and box and 0 < box["y"] < high - box["height"]:
            button.click(timeout=20000)
        else:
            # Out of sight.
            page.keyboard.press("Control+Enter")
    elif kind == "enter":
        at = {
            "box": ".lf-anchored-comment-box leaf-text",
            "reply": "#lf-margin-preview leaf-text",
        }.get(rest[0])
        if rest[0].startswith("write:"):
            at = f"#{rest[0][6:]} .lf-options-write leaf-text"
        if at:
            page.locator(at).last.evaluate(
                """(b) => { b.focus(); b.setSelectionRange(b.value.length, b.value.length); }"""
            )
        else:
            page.keyboard.press("c")
            page.keyboard.press("Control+End")
    else:
        return False
    return True


def still(page):
    """Wait out a scroll."""
    page.wait_for_timeout(150)
    was = None
    for _ in range(30):
        now = page.evaluate("[scrollX, scrollY]")
        if now == was:
            return
        was = now
        page.wait_for_timeout(60)


def settled_chips(page):
    """The letters once they stand still."""
    last = None
    for _ in range(60):
        now = page.evaluate("fuzzHand.chips()")
        if now and json.dumps(now) == json.dumps(last):
            return now
        last = now
        page.wait_for_timeout(50)
    return last or []


def letter(page, asked):
    """Raise the letters, or follow one."""
    if asked["do"] == "arm":
        page.keyboard.press(asked["key"])
        return {"chips": settled_chips(page)}
    if asked["do"] == "words":
        found = page.evaluate("([n, edge]) => fuzzHand.words(n, edge)", [asked["pick"], asked["edge"]])
        if not found:
            return {"chosen": None}
        left, top, right, bottom = found["box"]
        page.mouse.dblclick((left + right) / 2, (top + bottom) / 2)
        page.wait_for_timeout(200)
        got = page.evaluate("getSelection().toString().trim()")
        return {"chosen": [found["id"], got] if got == found["words"] else None}
    if asked["do"] == "entry":
        found = page.evaluate("(n) => fuzzHand.entry(n)", asked["pick"])
        if not found:
            return {"chosen": None}
        page.mouse.click(found["x"], found["y"])
        page.wait_for_timeout(300)
        return {"chosen": found["what"]}
    chips = settled_chips(page)
    chips = [c for c in chips if c["kind"] != "Page edge"]
    if asked["map"] == "g":
        # The margin's rows may still be moving after an edit, under still letters.
        reads = None
        for _ in range(20):
            was = reads
            reads = page.evaluate("(cs) => cs.map((c) => [c, fuzzHand.reads(c)])", chips)
            if reads == was:
                break
            page.wait_for_timeout(100)
        named = lambda kinds: [(c, r) for c, r in reads if r and r["what"][0] in kinds]
        chosen = named(asked["kinds"]) or named(asked.get("else", ()))
    else:
        chosen = [(c, None) for c in chips]
    if not chosen:
        return {"chip": None}
    chip, reads = chosen[asked["pick"] % len(chosen)]
    places = page.evaluate("fuzzHand.places()")
    drawn = page.evaluate("fuzzHand.drawn()")
    page.evaluate("fuzzHand.pressed.length = 0")
    if shots := os.environ.get("HISTORY_FUZZ_SHOTS"):
        at = f"{shots}/{int(time.time() * 1000)}-{asked['map']}-{chip['code']}.png"
        page.screenshot(path=at)
    chip["walk"] = False
    if asked["walk"]:
        for _ in range(len(chips) + 8):
            page.keyboard.press("Tab")
            page.wait_for_timeout(20)
            now = [c for c in page.evaluate("fuzzHand.chips()") if c["current"]]
            if now and now[0]["code"] == chip["code"]:
                chip["walk"] = True
                break
        page.keyboard.press("Enter")
    else:
        # What is drawn when the letter is pressed, some time after it was read.
        page.wait_for_timeout(float(os.environ.get("HISTORY_FUZZ_AIM", 0)))
        chip["then"] = next((c for c in page.evaluate("fuzzHand.chips()") if c["code"] == chip["code"]), None)
        if chip["then"]:
            chip["then"]["reads"] = page.evaluate("(c) => fuzzHand.reads(c)", chip["then"])
        chip["version"] = page.evaluate("document.documentElement.dataset.lfRevision || location.href")
        page.keyboard.type(chip["code"])
    page.wait_for_timeout(250)
    pressed = page.evaluate("fuzzHand.pressed.slice()")
    # A press if there was one, else where the person landed.
    clicks = [w for kind, w in pressed if kind == "click"]
    lands = [w for kind, w in pressed if kind == "focusin"]
    hit = (clicks or lands or [None])[0]
    return {
        "chip": chip,
        "near": reads and reads["what"],
        "reads": reads,
        "hit": hit,
        "pressed": pressed,
        "places": places,
        "drawn": drawn,
    }
