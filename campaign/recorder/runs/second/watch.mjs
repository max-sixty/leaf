// What runs in the page for the whole of a job. After each frame it reads what the person
// has: where they read, the words and caret they type with, the selection, focus, what is
// open, what is under the pointer and what Leaf says around the page. Each change is kept
// with how long ago the person's last input was, so a change that came by itself shows.
export const install = () => {
  if (window.sitting) return;
  const CONTROL = "button, a[href], select, summary, textarea, input:not([type=hidden]), leaf-text, label, [role=button], [role=radio], [role=switch], [role=tab], [role=checkbox], [role=option], [role=menuitem], lf-option, lf-card";
  const CHROME = ".lf-chrome, .lf-ui, dialog, [popover], .lf-tooltip, [data-lf-gen], .lf-floating-panel, .lf-margin-preview, .lf-anchored-comment-box";
  const tidy = (w, n = 70) => (w ?? "").replace(/\s+/g, " ").trim().slice(0, n);
  const up = (e) => e.parentElement ?? e.getRootNode().host ?? null;
  const shows = (e) => e.isConnected && e.checkVisibility({ opacityProperty: true, visibilityProperty: true, contentVisibilityAuto: true });
  const nameOf = (e) => tidy(e.getAttribute?.("aria-label") || e.innerText || e.getAttribute?.("title") || "", 50);
  const where = (e) => (e.closest(".lf-floating-panel") ? "panel" : e.closest(".lf-margin-preview") ? "card" : e.closest(".lf-anchored-comment-box") ? "box" : e.closest("dialog") ? "dialog" : e.closest(".lf-margin-projection, .lf-margin-bars") ? "margin" : e.closest("lf-draft") ? "draft" : e.closest(CHROME) ? "chrome" : "page");
  const label = (e) => !e ? "nothing" : e === document.body ? "body" : `${where(e)} ${e.localName}${e.id ? `#${e.id}` : e.classList[0] ? `.${[...e.classList].find((c) => !/^lf-(ui|btn|row|symbol|inline)/.test(c)) ?? e.classList[0]}` : ""} «${nameOf(e)}»`;
  const ids = new WeakMap(); let nextId = 0;
  const idOf = (e) => (e ? ids.get(e) ?? (ids.set(e, ++nextId), nextId) : 0);
  const controlAt = (e) => { for (let n = e; n; n = up(n)) if (n.matches?.(CONTROL)) return n; return null; };
  const deepAt = (x, y) => { let e = document.elementFromPoint(x, y); while (e?.shadowRoot) { const i = e.shadowRoot.elementFromPoint(x, y); if (!i || i === e) break; e = i; } return e; };
  const active = () => { let e = document.activeElement; while (e?.shadowRoot?.activeElement && e.localName !== "leaf-text") e = e.shadowRoot.activeElement; return e; };
  const field = () => { const a = active(); return a && (a.localName === "leaf-text" || /^(input|textarea)$/.test(a.localName)) ? a : null; };
  const trace = [], last = {}, t0 = performance.now(), now = () => Math.round(performance.now() - t0);
  let lastMove = -1e5, input = -1e5, kind = "", point = null, held = null, heldBox = null, marker = 0;
  // An element is the same one by its identity, since its label may change as it is read.
  const seen = {};
  const put = (facet, value, more, as = value) => { if (facet in seen && seen[facet] === as) { last[facet] = value; return; } const was = last[facet], fresh = !(facet in seen) || !(facet in last); seen[facet] = as; last[facet] = value; if (fresh) return; trace.push({ t: now(), facet, was, now: value, since: now() - input, after: kind, held: Boolean(held), ...more }); };
  for (const type of ["pointerdown", "pointerup", "pointercancel", "pointermove", "keydown", "keyup", "wheel", "touchstart", "touchmove", "touchend", "click", "scrollintent"])
    addEventListener(type, (ev) => {
      if (!ev.isTrusted) return;
      if (/pointer(move|down)/.test(type) && (ev.pointerType !== "touch" || type === "pointerdown")) point = [ev.clientX, ev.clientY];
      if (type === "pointermove") { lastMove = now(); if (!held) return; } 
      input = now(); kind = type + (ev.key ? ` ${ev.key}` : "");
      if (type === "pointerdown") { const c = controlAt(deepAt(ev.clientX, ev.clientY)); held = c ?? document.body; heldBox = c?.getBoundingClientRect(); trace.push({ t: now(), facet: "down", now: label(c), touch: ev.pointerType === "touch" }); }
      if (type === "pointerup" || type === "pointercancel") { trace.push({ t: now(), facet: "up", now: label(controlAt(deepAt(ev.clientX, ev.clientY))), same: held === (controlAt(deepAt(ev.clientX, ev.clientY)) ?? document.body) }); held = null; }
      if (type === "click") trace.push({ t: now(), facet: "click", now: label(controlAt(ev.composedPath()[0]?.nodeType === 1 ? ev.composedPath()[0] : ev.target)) });
      if (!/move|up$/.test(type)) anchor = null;
    }, { capture: true, passive: true });
  // The block being read: what stands a third of the way down, or under the pointer.
  let anchor = null, anchorTop = 0, cardAnchor = null, cardTop = 0;
  const BLOCK = "p, li, h1, h2, h3, tr, summary, figcaption, lf-option, lf-card, .lf-draft-body > *";
  const blockAt = (x, y, root) => { for (const dy of [0, 20, -20, 45, -45, 80]) { const e = deepAt(x, y + dy)?.closest?.(BLOCK); if (e && (!root || root.contains(e)) && (root || !e.closest(".lf-floating-panel, .lf-margin-preview, .lf-anchored-comment-box, dialog"))) return e; } return null; };
  const surface = () => [...document.querySelectorAll(".lf-margin-preview, .lf-floating-panel[data-lf-open], dialog[open]")].filter((e) => shows(e) && e.getBoundingClientRect().height > 120).at(-1) ?? null;
  const open = () => [...document.querySelectorAll(".lf-margin-preview, .lf-anchored-comment-box, dialog[open], :popover-open")].filter((e) => !e.matches(".lf-tooltip, [role=tooltip]") && (e.matches(".lf-margin-preview, .lf-anchored-comment-box, dialog") || e.querySelector("button, input, leaf-text, [role^=menuitem]")) && shows(e) && e.getBoundingClientRect().width > 4).map((e) => tidy(e.getAttribute("aria-label") ?? "", 40) ? `${e.classList[0] ?? e.localName} «${tidy(e.getAttribute("aria-label"), 40)}»` : e.classList[0] ?? e.localName).sort().join(" + ") + (document.querySelector(".lf-floating-panel[data-lf-open]") ? ` | panel ${document.querySelector(".lf-floating-panel").getAttribute("data-lf-open")}` : "");
  const said = (sel) => tidy([...document.querySelectorAll(sel)].filter(shows).map((e) => e.innerText).join(" ¶ "), 700);
  const read = () => {
    if (!document.body) return;
    const quiet = now() - input > 700;
    put("scroll", Math.round(scrollY));
    const a = active();
    put("focus", label(a), undefined, idOf(a));
    const f = field();
    put("field", f ? label(f).replace(/ «.*/, "") : null);
    put("value", f ? f.value : null);
    put("caret", f ? `${f.selectionStart},${f.selectionEnd}` : null);
    const fb = f?.getBoundingClientRect();
    put("fieldAt", fb ? `${Math.round(fb.left / 2) * 2},${Math.round(fb.top / 2) * 2}` : null);
    put("fieldSeen", fb ? fb.bottom > 0 && fb.top < innerHeight && shows(f) : null);
    put("selection", tidy(String(getSelection()), 200));
    put("open", open());
    if (point) { const c = controlAt(deepAt(...point)); put("under", label(c), { still: now() - lastMove }, idOf(c)); }
    if (held && held !== document.body) { const r = shows(held) ? held.getBoundingClientRect() : null; put("heldAt", r ? `${Math.round(r.left)},${Math.round(r.top)}` : "gone", { still: now() - lastMove }); } else (delete last.heldAt, delete seen.heldAt);
    if (!anchor?.isConnected) { if (quiet) { anchor = (point && blockAt(...point)) ?? blockAt(innerWidth * 0.4, innerHeight / 3); anchorTop = anchor?.getBoundingClientRect().top; } (delete last.place, delete seen.place); }
    else if (shows(anchor)) put("place", Math.round((anchor.getBoundingClientRect().top - anchorTop) / 2) * 2, { of: label(anchor) });
    const s = surface();
    if (!cardAnchor?.isConnected || !s?.contains(cardAnchor) || now() - input < 700) { cardAnchor = null; (delete last.cardPlace, delete seen.cardPlace); if (s && quiet) { const r = s.getBoundingClientRect(); cardAnchor = blockAt(r.left + r.width / 2, r.top + r.height / 2, s); cardTop = cardAnchor?.getBoundingClientRect().top; } }
    else put("cardPlace", Math.round((cardAnchor.getBoundingClientRect().top - cardTop) / 2) * 2, { of: label(cardAnchor) });
    put("panelSays", said(".lf-floating-panel"));
    put("cardSays", said(".lf-margin-preview"));
    put("boxSays", said(".lf-anchored-comment-box"));
    put("marks", [...document.querySelectorAll(".lf-margin-marker")].filter(shows).map((e) => tidy(e.getAttribute("aria-label"), 60)).join(" · "));
  };
  const errors = [];
  addEventListener("error", (e) => errors.push(String(e.message)));
  let frames = 0, cost = 0;
  const port = new MessageChannel();
  port.port1.onmessage = () => { const b = performance.now(); try { read(); } catch (e) { errors.push(`watch ${e.message}`); } cost += performance.now() - b; frames++; };
  const loop = () => { port.port2.postMessage(0); requestAnimationFrame(loop); };
  requestAnimationFrame(loop);
  window.sitting = {
    moved(ms = 0) { input = now() + ms; kind = "rig"; anchor = null; },
    mark(name) { trace.push({ t: now(), facet: "mark", now: name, n: ++marker }); },
    take() { return { epoch: performance.timeOrigin + t0, frames, cost: Math.round(cost), errors: errors.splice(0), trace: trace.splice(0) }; },
    now: () => ({ focus: label(active()), value: field()?.value ?? null, caret: field() ? [field().selectionStart, field().selectionEnd] : null, open: open(), scroll: Math.round(scrollY), selection: tidy(String(getSelection()), 100), bar: tidy(document.querySelector(".lf-floating-panel")?.innerText, 200) }),
    label, deepAt, controlAt,
  };
};
