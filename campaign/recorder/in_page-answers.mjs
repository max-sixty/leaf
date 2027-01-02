// What the recorder of answering widgets runs in the page (`recorder-answers.mjs`). It
// is `in_page.mjs` read wider: any element of any page, not a playground's form, and it
// says of each frame what stands under the pointer and what holds focus. `install` is
// sent whole, so it closes over nothing.
export const install = () => {
  if (window.ans) return;
  // What a person can use. An option's card takes a press wherever it lands.
  const CONTROL =
    "lf-option, button, select, summary, textarea, input:not([type=hidden]), label:has(input[type=radio], input[type=checkbox]), leaf-text, [contenteditable=true], [role=button], [role=radio], [role=switch], [role=slider], [role=tab], [role=checkbox], [role=menuitem], a[href^='#'], a.lf-shot-open";
  // Leaf's own surfaces round the page, which another run covers.
  const CHROME =
    "leaf-floating-panel, .lf-fp-icon, lf-icon, .lf-visual-actions, .lf-proxy, .lf-heading-link, .lf-tooltip, .lf-margin-marker, .lf-mark-note, [data-faults]";
  const SKIP = new Set(["SCRIPT", "STYLE", "OPTION", "OPTGROUP", "SOURCE", "BR", "TEMPLATE", "LINK", "HEAD"]);
  const FLOATS = ":popover-open, dialog[open], .lf-preview, .lf-tooltip, [role=dialog], [role=menu], :fullscreen";
  const keys = new WeakMap();
  const pathOf = (el) => {
    const parts = [];
    for (let e = el; e && e !== document.body && parts.length < 9; e = e.parentElement ?? e.getRootNode().host) {
      if (e.id && !/\d{5}|^:|^lf-gen/.test(e.id)) {
        parts.unshift(`#${e.id}`);
        break;
      }
      let at = 1;
      for (let b = e.previousElementSibling; b; b = b.previousElementSibling) if (b.localName === e.localName) at++;
      parts.unshift(`${e.localName}:${at}`);
    }
    return parts.join(">");
  };
  const keyOf = (e) => {
    if (!keys.has(e)) keys.set(e, pathOf(e));
    return keys.get(e);
  };
  const tidy = (s, n = 70) => (s ?? "").replace(/\s+/g, " ").trim().slice(0, n);
  const nameOf = (e) => tidy(e.getAttribute("aria-label") || e.innerText || e.labels?.[0]?.innerText || e.title || e.placeholder || e.name || e.id || e.localName);
  const wordsIn = (e) => {
    let out = "";
    for (let n = e.firstChild; n; n = n.nextSibling) if (n.nodeType === 3) out += n.nodeValue;
    return tidy(out, 140);
  };
  const seen = (e) => e.checkVisibility({ opacityProperty: true, visibilityProperty: true, contentVisibilityAuto: true });
  const round = (n) => Math.round(n * 2) / 2;
  const boxOf = (e) => {
    const r = e.getBoundingClientRect();
    return [round(r.left), round(r.top), round(r.width), round(r.height)];
  };
  const STATES = ["aria-checked", "aria-pressed", "aria-selected", "aria-expanded", "aria-disabled", "aria-valuenow", "aria-current", "disabled", "open"];
  const stateOf = (e) => {
    const out = [];
    for (const name of STATES) if (e.hasAttribute(name)) out.push(`${name.replace("aria-", "")}=${e.getAttribute(name)}`);
    if ("checked" in e && /radio|checkbox/.test(e.type)) out.push(`checked=${e.checked}`);
    else if (/^(INPUT|TEXTAREA|SELECT)$/.test(e.tagName)) out.push(`value=${e.value.slice(0, 80)}`);
    return out.join(" ");
  };
  const known = new Map();
  const usable = (e) => {
    // A draft's marks wait out of sight until the pointer comes, and take a press all the same.
    if (!e.checkVisibility({ visibilityProperty: !e.closest("lf-draft") }) || e.matches(":disabled, [inert] *, [aria-disabled=true]") || e.closest(CHROME)) return false;
    const r = e.getBoundingClientRect();
    return r.width >= 4 && r.height >= 4;
  };
  const controlAt = (e) => {
    while (e && !e.closest) e = e.parentNode;
    return e?.closest?.(CONTROL) ?? null;
  };
  // Controls a person would call the same kind are tried a few at a time.
  const LOOKS = /^(on|off|out|gone|fresh|picked|open|good|talked|tonight|added|leans|ready|ask|settled|missing|lf-ui.*|is-.*|hljs.*)$/;
  const signOf = (e) => {
    let host = e.parentElement;
    while (host && !host.localName.includes("-") && !host.matches("fieldset, header, footer, [role=group]")) host = host.parentElement;
    const own = [...e.classList].filter((c) => !LOOKS.test(c)).slice(0, 3).join(".");
    return `${e.localName}${e.type && e.localName === "input" ? `:${e.type}` : ""}${e.getAttribute("role") ? `[${e.getAttribute("role")}]` : ""}.${own}<${host?.localName ?? ""}.${[...(host?.classList ?? [])].filter((c) => !LOOKS.test(c))[0] ?? ""}`;
  };
  const fieldOf = (e) => e.matches("textarea, input:not([type=radio], [type=checkbox], [type=range], [type=button], [type=submit], [type=number]), leaf-text, [contenteditable=true]");
  const facts = (e) => {
    const key = keyOf(e);
    known.set(key, e);
    return {
      key,
      sign: signOf(e),
      name: nameOf(e),
      tag: e.localName,
      type: e.type && e.localName === "input" ? e.type : (e.getAttribute("role") ?? ""),
      cls: [...e.classList].slice(0, 4).join("."),
      kind: fieldOf(e) ? "field" : e.matches("[type=range], [role=slider]") ? "slider" : e.localName === "select" ? "select" : "press",
      state: stateOf(e),
    };
  };
  const draftOf = (key) => {
    const draft = find(key)?.closest("lf-draft");
    if (!draft) return null;
    draft.scrollIntoView({ block: "center", behavior: "instant" });
    const r = draft.getBoundingClientRect();
    return [Math.round(r.left + r.width / 2), Math.round(Math.max(90, r.top) + 12)];
  };
  const list = () => {
    const all = [...document.querySelectorAll(CONTROL)].filter((e) => usable(e) && !(e.matches("label") && e.querySelector("button")));
    const inner = (e) => e.matches("[contenteditable=true]") && e.closest("leaf-text");
    return all.filter((e) => !inner(e)).map(facts);
  };
  const find = (key, like) => {
    let e = known.get(key);
    if (e?.isConnected && keys.get(e) === key) return e;
    // A control the page drew anew is known by the same place.
    e = [...document.querySelectorAll(CONTROL)].find((c) => pathOf(c) === key) ?? (like && [...document.querySelectorAll(CONTROL)].find((c) => usable(c) && signOf(c) === like.sign && nameOf(c) === like.name));
    if (e) {
      keys.set(e, key);
      known.set(key, e);
    }
    return e ?? null;
  };
  const reach = (key, like) => {
    const e = find(key, like);
    if (!e || !usable(e)) return { gone: true };
    const spot = () => {
      const r = e.getBoundingClientRect();
      for (const fy of [0.5, 0.3, 0.7])
        for (const fx of [Math.min(0.5, 60 / r.width), 0.5, 0.25, 0.75, 0.1]) {
          const [x, y] = [r.left + r.width * fx, r.top + r.height * fy];
          if (x < 1 || y < 1 || x >= innerWidth - 1 || y >= innerHeight - 1) continue;
          const c = controlAt(document.elementFromPoint(x, y));
          if (c === e || (c && e.contains(c) && e.localName !== "lf-option") || (c?.localName === "input" && c.closest("label") === e)) return { x: Math.round(x), y: Math.round(y) };
        }
      return null;
    };
    const r = e.getBoundingClientRect();
    let at = r.top > 70 && r.bottom < innerHeight - 110 ? spot() : null;
    if (!at) {
      e.scrollIntoView({ block: "center", inline: "nearest", behavior: "instant" });
      at = spot();
    }
    const thumb = e.type === "range" && boxOf(e)[0] + 9 + ((boxOf(e)[2] - 18) * (e.value - (e.min || 0))) / ((e.max || 100) - (e.min || 0));
    return { ...(at ?? { hidden: true }), thumb, box: boxOf(e), state: stateOf(e), cursor: getComputedStyle(e).cursor };
  };

  // ---------- reading ----------
  let act = null;
  let reads = new Map();
  let dirty = true;
  let point = null;
  const restless = new Set();
  new MutationObserver(() => (dirty = true)).observe(document.body, { childList: true, subtree: true });
  const MEDIA = "img, canvas, svg, video, meter, progress, hr";
  const collect = () => {
    dirty = false;
    for (const e of document.body.querySelectorAll("*")) {
      if (SKIP.has(e.tagName) || e.ownerSVGElement || e.closest("[data-faults]")) continue;
      const key = keyOf(e);
      const had = reads.get(key);
      if (had?.e === e) continue;
      if (had && had.e.isConnected) {
        keys.set(e, `${key}+`);
        if (reads.get(`${key}+`)?.e === e) continue;
      }
      const ctl = e.matches(CONTROL);
      const style = getComputedStyle(e);
      const before = ctl || e.childElementCount === 0 ? getComputedStyle(e, "::before") : null;
      const after = before ? getComputedStyle(e, "::after") : null;
      const at = keyOf(e);
      const old = reads.get(at);
      reads.set(at, { e, key: at, ctl, media: e.matches(MEDIA), chrome: Boolean(e.closest(CHROME)), float: Boolean(e.closest(FLOATS) || e.closest("[popover]")), style, before, after, runs: old?.runs ?? {}, last: old?.last ?? {}, place: old?.place, swaps: (old?.swaps ?? -1) + 1 });
    }
  };
  const note = (rec, facet, value, t) => {
    if (facet in rec.last && rec.last[facet] === value) return;
    const first = !(facet in rec.last);
    rec.last[facet] = value;
    (rec.runs[facet] ??= []).push([t, value]);
    if (first) return;
    if (act.marks.length) {
      if (!restless.has(rec.key)) act.moved = t;
    } else if (act.rest) restless.add(rec.key);
  };
  const pseudo = (s) => (s && s.content !== "none" && s.content !== "normal" ? `${s.content.slice(0, 24)} ${s.backgroundColor} ${s.opacity}` : "");
  const readOne = (rec, t) => {
    const { e, style } = rec;
    if (!e.isConnected) {
      if ("show" in rec.last) note(rec, "show", null, t);
      return;
    }
    const r = e.getBoundingClientRect();
    const near = r.bottom > -40 && r.top < innerHeight + 40 && r.right > -40 && r.left < innerWidth + 40;
    const shows = near && r.width >= 2 && r.height >= 2 && seen(e);
    const own = wordsIn(e);
    if (!shows) {
      if ("show" in rec.last) note(rec, "show", null, t);
      else rec.last.show = null;
      return;
    }
    rec.place = [round(r.left), round(r.top), round(r.width), round(r.height)];
    note(rec, "show", own || "·", t);
    note(rec, "fade", Math.round(style.opacity * 20) / 20, t);
    const ring = style.outlineStyle === "none" ? "" : `${style.outlineColor} ${style.outlineWidth}`;
    note(rec, "paint", `${style.color}|${style.backgroundColor}|${style.borderTopColor}|${style.boxShadow}|${style.textDecorationLine}|${ring}|${pseudo(rec.before)}|${pseudo(rec.after)}`, t);
    note(rec, "box", rec.place.join(), t);
    if (rec.ctl) note(rec, "state", stateOf(e), t);
  };
  const facet = (name, value, t) => {
    const all = (act.facts[name] ??= []);
    if (!all.length || all.at(-1)[1] !== value) {
      if (all.length && act.marks.length) act.moved = t;
      all.push([t, value]);
    }
  };
  const holder = () => {
    let at = document.activeElement;
    while (at?.shadowRoot?.activeElement) at = at.shadowRoot.activeElement;
    return !at || at === document.body || at === document.documentElement ? null : at;
  };
  const read = () => {
    const began = performance.now();
    const t = Math.round(began - act.t0);
    if (dirty) collect();
    for (const rec of reads.values()) readOne(rec, t);
    const target = act.target && known.get(act.target);
    facet("scroll", `${round(scrollX)},${round(scrollY)}`, t);
    const at = holder();
    facet("focus", at ? keyOf(at) : "body", t);
    facet("selection", tidy(String(getSelection()), 80), t);
    if (target) facet("target", !target.isConnected ? "gone" : target.checkVisibility() ? boxOf(target).join() : "hidden", t);
    if (point) {
      const hit = document.elementFromPoint(...point);
      const c = controlAt(hit);
      const on = target && (c === target || target.contains(hit)) ? "target" : hit?.closest(FLOATS) ? `float ${nameOf(hit.closest(FLOATS)).slice(0, 40)}` : c ? `control ${keyOf(c)} «${nameOf(c).slice(0, 30)}»` : hit ? "none" : "outside";
      facet("hit", on, t);
      facet("cursor", hit ? getComputedStyle(hit).cursor : "", t);
    }
    facet("floats", [...document.querySelectorAll(FLOATS)].filter((e) => !e.parentElement?.closest(FLOATS) && seen(e) && boxOf(e)[2] > 4).map((e) => `${pathOf(e)} «${tidy(e.innerText, 40)}»`).join(" | "), t);
    act.frames++;
    act.worst = Math.max(act.worst, performance.now() - began);
    act.cost += performance.now() - began;
  };
  let inputs = 0;
  let clicks = [];
  for (const type of ["pointerdown", "pointerup", "pointercancel", "pointermove", "touchstart", "touchend", "keydown", "keyup", "input", "click"])
    addEventListener(
      type,
      (event) => {
        inputs++;
        if (type === "pointermove" || type === "pointerdown") point = [event.clientX, event.clientY];
        if (!act) return;
        if (type === "click" && event.isTrusted) act.clicks.push([Math.round(performance.now() - act.t0), act.target && (known.get(act.target)?.contains(event.target) ? "target" : controlAt(event.target) ? keyOf(controlAt(event.target)) : pathOf(event.target))]);
        const phase = { pointerdown: "down", pointerup: "up", keydown: "down", keyup: "up" }[type];
        if (phase && act.expects && !(type === "keydown" && event.repeat)) window.ans.mark(phase);
        if (type === "pointercancel") act.marks.push([Math.round(performance.now() - act.t0), "cancel"]);
      },
      { capture: true, passive: true },
    );
  const channel = new MessageChannel();
  channel.port1.onmessage = ({ data: [mine, had] }) => {
    if (act && act.id === mine && had === inputs) read();
  };
  let ids = 0;
  const loop = (id) => () => {
    if (act?.id !== id) return;
    channel.port2.postMessage([id, inputs]);
    requestAnimationFrame(loop(id));
  };
  window.ans = {
    list,
    reach,
    draftOf,
    begin(target, { rest = false, pointer = true, expects = false } = {}) {
      reads = new Map();
      if (!pointer) point = null;
      collect();
      if (target) find(target);
      act = { id: ++ids, t0: performance.now(), target, rest, expects, marks: [], frames: 0, cost: 0, worst: 0, moved: 0, facts: {}, clicks: [] };
      requestAnimationFrame(loop(act.id));
    },
    mark(name) {
      if (!act) return;
      act.marks.push([Math.round(performance.now() - act.t0), name]);
      act.moved = act.marks.at(-1)[0];
    },
    quiet: (still, cap) =>
      new Promise((done) => {
        const from = performance.now();
        const look = () => {
          const now = performance.now();
          const since = Math.max((act?.moved ?? 0) + (act?.t0 ?? 0), from);
          if (now - since >= still || now - from >= cap) done(Math.round(now - from));
          else requestAnimationFrame(look);
        };
        requestAnimationFrame(look);
      }),
    end() {
      const a = act;
      act = null;
      const target = a.target && known.get(a.target);
      const changed = [];
      for (const rec of reads.values()) {
        const runs = Object.fromEntries(Object.entries(rec.runs).filter(([, all]) => all.length > 1));
        if (!Object.keys(runs).length) continue;
        const c = rec.e.isConnected ? controlAt(rec.e) : null;
        changed.push({ key: rec.key, ctl: rec.ctl, chrome: rec.chrome, float: rec.float, restless: restless.has(rec.key), swaps: rec.swaps, tag: rec.e.localName, cls: (rec.e.getAttribute("class") ?? "").slice(0, 60), name: nameOf(rec.e).slice(0, 50), own: Boolean(target && (target === rec.e || target.contains(rec.e) || (c && c === target))), round: Boolean(target && rec.e.contains(target)), place: rec.place, runs });
      }
      return { epoch: performance.timeOrigin + a.t0, marks: a.marks, ended: Math.round(performance.now() - a.t0), frames: a.frames, ms: Math.round(a.cost), worst: Math.round(a.worst), watched: reads.size, facts: a.facts, clicks: a.clicks, changed, point, size: [innerWidth, innerHeight] };
    },
    focused() {
      const e = holder();
      if (!e) return null;
      const r = e.getBoundingClientRect();
      const hit = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2);
      return { key: keyOf(e), name: nameOf(e), tag: e.localName, chrome: Boolean(e.closest(CHROME)), ring: e.matches(":focus-visible"), inView: r.bottom > 0 && r.top < innerHeight, clear: !hit || e.contains(hit) || hit.contains(e), box: boxOf(e), field: Boolean(e.isContentEditable || fieldOf(e)) };
    },
    focus(key) {
      const e = find(key);
      if (!e) return false;
      const to = e.matches("a, button, input, select, textarea, summary, [tabindex]") ? e : (e.querySelector("[contenteditable=true], input, button, [tabindex='0'], [role=checkbox]") ?? e);
      to.scrollIntoView({ block: "nearest", behavior: "instant" });
      to.focus({ preventScroll: true, focusVisible: true });
      return document.activeElement === to;
    },
    /** Where an element stands among everything Tab reaches, as a share of the list. */
    place(key) {
      const tabs = [...document.querySelectorAll("a[href], button, input, select, textarea, summary, [tabindex='0'], [contenteditable=true]")].filter((e) => e.tabIndex >= 0 && seen(e) && !e.matches(":disabled"));
      const e = key ? find(key) ?? [...tabs].find((t) => keyOf(t) === key) : holder();
      if (!e) return [-1, tabs.length];
      const at = tabs.findIndex((t) => t === e || e.contains(t) || t.contains(e));
      return [at, tabs.length];
    },
    /** What a field holds, and what of it is selected. */
    field(key) {
      const e = find(key);
      if (!e) return null;
      const box = e.matches("input, textarea") ? e : (e.querySelector("textarea, [contenteditable=true], input") ?? e);
      const plain = "value" in box;
      const at = holder();
      return { value: plain ? box.value : (box.innerText ?? "").replace(/\u200b/g, "").trim(), selected: plain ? (box.type === "number" ? "" : box.value.slice(box.selectionStart, box.selectionEnd)) : String(getSelection()), caret: plain ? box.selectionEnd : null, focus: at === box || e.contains(at), at: at ? keyOf(at) : "body", box: boxOf(e) };
    },
    /** Every settled word and state the page shows, outside Leaf's own surfaces. */
    settled() {
      const out = {};
      for (const e of document.body.querySelectorAll("*")) {
        if (SKIP.has(e.tagName) || e.ownerSVGElement || e.closest(CHROME) || e.closest("#lf-anchored-comment-box-draft, #lf-comment-field, .lf-key-badge, lf-age, time, leaf-margin, .lf-margin-cluster, .lf-margin-toolbar, [aria-live]") || !e.checkVisibility()) continue;
        const ctl = e.matches(`${CONTROL}, details`);
        const words = wordsIn(e);
        const state = ctl && !e.closest("leaf-composition-field") ? stateOf(e) : "";
        if (words || state) out[pathOf(e)] = `${words}${state ? ` {${state}}` : ""}`;
      }
      return out;
    },
    open: () => [...document.querySelectorAll(FLOATS)].filter((e) => !e.parentElement?.closest(FLOATS) && seen(e) && boxOf(e)[2] > 4).map((e) => `${pathOf(e)} «${tidy(e.innerText, 30)}»`),
    rects: (selector) => [...document.querySelectorAll(selector)].filter(seen).map((e) => ({ key: (known.set(keyOf(e), e), keyOf(e)), name: nameOf(e), box: boxOf(e) })),
    count: () => document.body.querySelectorAll("*").length,
  };
};
