// What the recorder of Leaf's own controls runs in the page. Like `in_page.mjs`, `install`
// is sent whole and reads the page after each frame it draws, but it reads every element
// of the page rather than a playground's form, and follows what the user holds: the words
// being typed and their caret, the selection, focus, the scroll and what is under the pointer.
export const install = () => {
  if (window.faults) return;
  const CONTROL = "button, a[href], select, summary, textarea, input:not([type=hidden]), leaf-text, label, [role=button], [role=radio], [role=switch], [role=tab], [role=checkbox], [role=option], [role=menuitem], lf-option";
  const SKIP = new Set(["SCRIPT", "STYLE", "TEMPLATE", "LINK", "BR", "DEFS"]);
  const CHROME = ".lf-chrome, .lf-ui, dialog, [popover], .lf-tooltip, [data-lf-gen]";
  const clock = () => performance.now();
  const round = (n) => Math.round(n * 2) / 2;
  const tidy = (w, n = 60) => (w ?? "").replace(/\s+/g, " ").trim().slice(0, n);
  const face = (e) => [...e.classList].find((c) => !/^lf-(ui|ui-face|symbol-action|inline-action|mark-action|btn|row)$/.test(c)) ?? e.classList[0];
  const up = (e) => e.parentElement ?? e.getRootNode().host ?? null;
  const keys = new WeakMap();
  const pathOf = (el) => {
    if (keys.has(el)) return keys.get(el);
    const parts = [];
    for (let e = el; e && e !== document.body && parts.length < 8; e = up(e)) {
      if (e.id) { parts.unshift(`#${e.id}`); break; }
      let at = 1;
      for (let b = e.previousElementSibling; b; b = b.previousElementSibling) if (b.localName === e.localName && face(b) === face(e)) at++;
      const held = e.getAttribute("data-lf-key") ?? e.getAttribute("data-lf-thread") ?? e.getAttribute("data-lf-event");
      parts.unshift(`${e.localName}${face(e) ? `.${face(e)}` : ""}${held ? `[${held.slice(0, 14)}]` : at > 1 ? `:${at}` : ""}`);
    }
    const key = parts.join(">");
    keys.set(el, key);
    return key;
  };
  const wordsIn = (e) => {
    let out = "";
    for (let n = e.firstChild; n; n = n.nextSibling) if (n.nodeType === 3) out += n.nodeValue;
    return tidy(out, 120);
  };
  const nameOf = (e) => (e ? tidy(e.getAttribute("aria-label") || e.innerText || e.getAttribute("title") || face(e) || e.localName) : "");
  const isFloat = (e) => e.closest(".lf-margin-preview, .lf-anchored-comment-box, dialog, [popover], .lf-tooltip, .lf-preview");
  const regionOf = (e) => {
    if (e.closest(".lf-tooltip, [role=tooltip]")) return "tooltip";
    if (e.closest(".lf-live, [aria-live]")) return "live";
    if (e.closest(".lf-key-badge, .lf-key-chips")) return "keys";
    if (e.closest(".lf-floating-panel")) return "panel";
    if (e.closest(".lf-margin-preview")) return "card";
    if (e.closest(".lf-anchored-comment-box")) return "box";
    if (e.closest(".lf-margin-projection, .lf-margin-bars")) return "margin";
    if (e.closest("dialog")) return "dialog";
    return e.closest(CHROME) ? "chrome" : "page";
  };
  const controlAt = (e) => {
    for (let n = e; n; n = up(n)) if (n.matches?.(CONTROL)) return n;
    return null;
  };
  const deepAt = (x, y) => {
    let e = document.elementFromPoint(x, y);
    while (e?.shadowRoot) {
      const inner = e.shadowRoot.elementFromPoint(x, y);
      if (!inner || inner === e) break;
      e = inner;
    }
    return e;
  };
  const deepActive = () => {
    let e = document.activeElement;
    while (e?.shadowRoot?.activeElement) e = e.shadowRoot.activeElement;
    return e;
  };
  const shows = (e) => e.checkVisibility({ opacityProperty: true, visibilityProperty: true, contentVisibilityAuto: true });
  const boxOf = (e) => { const r = e.getBoundingClientRect(); return [round(r.left), round(r.top), round(r.width), round(r.height)]; };

  // ---------- reading ----------
  let act = null;
  let reads = new Map();
  let dirty = true;
  const watched = new WeakSet();
  const watch = (root) => { if (!watched.has(root)) { watched.add(root); new MutationObserver(() => (dirty = true)).observe(root, { childList: true, subtree: true, attributes: true, attributeFilter: ["id"] }); } };
  const every = function* (root) {
    watch(root);
    for (const e of root.querySelectorAll("*")) {
      if (SKIP.has(e.tagName)) continue;
      if (e.ownerSVGElement) continue;
      yield e;
      if (e.shadowRoot) yield* every(e.shadowRoot);
    }
  };
  const collect = () => {
    dirty = false;
    const seen = new Set();
    for (const e of every(document.body)) {
      const words = wordsIn(e);
      const ctl = e.matches(CONTROL);
      let key = keys.get(e);
      const media = e.localName === "svg" || e.localName === "img";
      const s = getComputedStyle(e);
      const scrolls = /auto|scroll/.test(s.overflowY) && e.scrollHeight > e.clientHeight + 2;
      if (!words && !ctl && !media && !scrolls && !(key && reads.has(key))) {
        if (s.display === "contents" || (s.backgroundColor === "rgba(0, 0, 0, 0)" && s.borderTopWidth === "0px" && s.boxShadow === "none")) continue;
      }
      key ??= pathOf(e);
      for (let n = 2; seen.has(key); n++) key = `${key.replace(/\+\d+$/, "")}+${n}`;
      keys.set(e, key);
      seen.add(key);
      const rec = reads.get(key);
      if (rec && rec.e === e) { rec.scrolls = scrolls; continue; }
      reads.set(key, { e, key, region: regionOf(e), ctl, media, scrolls, worded: Boolean(words), style: s, runs: rec?.runs ?? {}, last: rec?.last ?? {}, place: rec?.place });
    }
  };
  const note = (rec, facet, value, t) => {
    if (facet in rec.last && rec.last[facet] === value) return;
    const first = !(facet in rec.last);
    rec.last[facet] = value;
    (rec.runs[facet] ??= []).push([t, value]);
    if (!first || act.marks.length) act.moved = t;
  };
  const art = (e) => (e.localName === "svg" ? `svg ${(e.querySelector("path,use,circle,rect,line,polyline")?.outerHTML ?? "").slice(0, 60)}` : e.localName === "img" ? `img ${e.currentSrc.slice(-30)}` : "·");
  const readOne = (rec, t) => {
    const { e, style } = rec;
    if (!e.isConnected) { if (rec.last.show !== null && "show" in rec.last) note(rec, "show", null, t); return; }
    const r = e.getBoundingClientRect();
    const near = r.bottom > -400 && r.top < innerHeight + 400;
    if (!near && rec.place === undefined) return;
    const on = r.width >= 2 && r.height >= 2 && shows(e);
    note(rec, "show", on ? wordsIn(e) || art(e) : null, t);
    if (!on) return;
    rec.place = [round(r.left), round(r.top), round(r.width), round(r.height)];
    note(rec, "fade", Math.round(style.opacity * 20) / 20, t);
    if (rec.ctl || rec.worded || rec.region === "page") note(rec, "box", rec.place.join(), t);
    if (rec.scrolls) note(rec, "scroll", Math.round(e.scrollTop), t);
    const ring = style.outlineStyle === "none" ? "" : `${style.outlineColor} ${style.outlineWidth}`;
    note(rec, "paint", `${style.color}|${style.backgroundColor}|${style.borderTopColor}|${style.boxShadow === "none" ? "" : style.boxShadow}|${style.textDecorationLine}|${ring}`, t);
  };
  let point = null;
  let target = null; // what the act presses
  const facet = (name, value, t) => {
    const all = (act.facts[name] ??= []);
    if (!all.length || all.at(-1)[1] !== value) { if (all.length) act.moved = t; all.push([t, value]); }
  };
  const field = () => {
    const a = document.activeElement;
    return a && (a.localName === "leaf-text" || /^(input|textarea)$/.test(a.localName)) ? a : null;
  };
  const openNow = () => [...document.querySelectorAll(".lf-margin-preview, .lf-anchored-comment-box, dialog[open], :popover-open, .lf-tooltip, .lf-preview")].filter((e) => shows(e) && e.getBoundingClientRect().width > 4).map((e) => `${face(e) ?? e.localName}${e.getAttribute("aria-label") ? ` «${tidy(e.getAttribute("aria-label"), 40)}»` : ""}`).concat(document.querySelector(".lf-floating-panel[data-lf-open]") ? [`panel ${document.querySelector(".lf-floating-panel").getAttribute("data-lf-open")}`] : []);
  const read = () => {
    const t = Math.round(clock() - act.t0);
    const began = clock();
    if (dirty) collect();
    for (const rec of reads.values()) readOne(rec, t);
    facet("scroll", Math.round(scrollY), t);
    const a = deepActive();
    facet("focus", !a || a === document.body ? "body" : `${pathOf(a)} «${nameOf(a)}»`, t);
    const f = field();
    facet("value", f ? f.value : null, t);
    facet("caret", f ? `${f.selectionStart},${f.selectionEnd}` : null, t);
    if (f) facet("field", boxOf(f).join(), t);
    if (f?.caretBox) { const b = f.caretBox; facet("caretAt", b && Number.isFinite(b.top ?? b.y) ? `${Math.round(b.left ?? b.x)},${Math.round(b.top ?? b.y)}` : "none", t); }
    facet("selection", tidy(String(getSelection()), 200), t);
    facet("open", openNow().sort().join(" + "), t);
    if (target) facet("target", target.isConnected ? (shows(target) ? boxOf(target).join() : "hidden") : "gone", t);
    if (point) {
      const hit = deepAt(...point);
      const c = controlAt(hit);
      facet("hit", !hit ? "outside" : c && c === target ? "target" : c ? `control ${pathOf(c)} «${nameOf(c)}»` : `${regionOf(hit)} ${pathOf(hit)}`, t);
      facet("cursor", hit ? getComputedStyle(hit).cursor : "", t);
    }
    act.frames++;
    const took = clock() - began;
    act.cost += took;
    act.worst = Math.max(act.worst, took);
  };
  let inputs = 0;
  for (const type of ["pointerdown", "pointerup", "pointercancel", "pointermove", "touchmove", "keydown", "keyup", "click", "input", "beforeinput", "contextmenu", "lostpointercapture"])
    addEventListener(type, (event) => {
      inputs++;
      const p = event.touches?.[0] ?? event;
      if ((type === "pointermove" || type === "pointerdown") && event.pointerType !== "touch" || type === "pointerdown") point = [p.clientX, p.clientY];
      if (act && !/move|input/.test(type)) {
        const on = controlAt(event.composedPath()[0]?.nodeType === 1 ? event.composedPath()[0] : event.target);
        act.events.push([Math.round(clock() - act.t0), type, event.key ?? "", on ? (on === target ? "target" : pathOf(on)) : "none", event.isTrusted]);
      }
    }, { capture: true, passive: true });
  const channel = new MessageChannel();
  channel.port1.onmessage = ({ data: [mine, had] }) => { if (act && act.id === mine && had === inputs) read(); };
  let ids = 0;
  const loop = (id) => () => { if (act?.id !== id) return; channel.port2.postMessage([id, inputs]); requestAnimationFrame(loop(id)); };
  const errors = [];
  addEventListener("error", (e) => errors.push(String(e.message)));

  /** The controls of a surface a person could press now. */
  const list = (scope) => {
    const out = [];
    const names = new Set();
    for (const e of every(document.body)) {
      if (!e.matches(CONTROL) || (scope && ![...document.querySelectorAll(scope)].some((s) => s.contains(e))) || !shows(e) || e.matches(":disabled")) continue;
      if (e.parentElement && controlAt(e.parentElement) && !e.matches("button, a[href]")) continue;
      const r = e.getBoundingClientRect();
      if (r.width < 6 || r.height < 6) continue;
      const mid = [r.left + Math.min(r.width / 2, 40), r.top + r.height / 2];
      if (mid[0] < 0 || mid[1] < 0 || mid[0] >= innerWidth || mid[1] >= innerHeight) continue;
      if (controlAt(deepAt(...mid)) !== e) continue;
      const kind = `${regionOf(e)} ${face(e) ?? e.localName} ${e.matches(".lf-msg-control, .lf-fp-thread, .lf-row") ? "" : nameOf(e).replace(/\d+/g, "#")}`;
      if (names.has(kind)) continue;
      names.add(kind);
      out.push({ key: pathOf(e), kind, name: nameOf(e), face: face(e) ?? e.localName, region: regionOf(e), at: mid, href: e.getAttribute("href"), tag: e.localName });
    }
    return out;
  };
  const find = (key) => { for (const e of every(document.body)) if (pathOf(e) === key) return e; return null; };
  window.faults = {
    list, find, errors, openNow,
    aim(key) { target = key ? find(key) : null; return Boolean(target); },
    aimFocus() { target = deepActive(); if (target?.getRootNode() !== document) target = target.getRootNode().host ?? target; return target ? { key: pathOf(target), name: nameOf(target), region: regionOf(target), tag: target.localName } : null; },
    begin() { reads = new Map(); act = { id: ++ids, t0: clock(), marks: [], events: [], frames: 0, cost: 0, worst: 0, moved: 0, facts: {} }; collect(); requestAnimationFrame(loop(act.id)); },
    mark(name) { act.marks.push([Math.round(clock() - act.t0), name]); act.moved = Math.round(clock() - act.t0); },
    quiet: (still, cap) => new Promise((done) => {
      const from = clock();
      const look = () => { const now = clock(); if (!act || now - Math.max(act.moved + act.t0, from) >= still || now - from >= cap) done(); else requestAnimationFrame(look); };
      requestAnimationFrame(look);
    }),
    end() {
      const a = act;
      act = null;
      const changed = [];
      for (const rec of reads.values()) {
        const runs = Object.fromEntries(Object.entries(rec.runs).filter(([, all]) => all.length > 1));
        if (!Object.keys(runs).length) continue;
        const c = rec.e.isConnected ? controlAt(rec.e) : null;
        changed.push({ key: rec.key, region: rec.region, ctl: rec.ctl, worded: rec.worded, media: rec.media, name: rec.ctl && rec.e.isConnected ? nameOf(rec.e) : "", mine: Boolean(target && (c === target || target.contains(rec.e) || rec.e.contains(target))), place: rec.place, runs });
      }
      const still = [...reads.values()].filter((r) => r.worded && r.region === "page" && r.place && r.place[1] > 0 && r.place[1] < innerHeight).length;
      return { epoch: performance.timeOrigin + a.t0, marks: a.marks, events: a.events, ended: Math.round(clock() - a.t0), frames: a.frames, ms: Math.round(a.cost), worst: Math.round(a.worst), watched: reads.size, still, facts: a.facts, changed, point, size: [innerWidth, innerHeight], errors: errors.splice(0) };
    },
  };
};
