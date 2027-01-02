// What recorder-explore.mjs runs in a page: in_page.mjs's reading of each drawn frame, taken from
// a playground's form to anything a page draws. It reads the whole composed tree in the
// window, shadow trees (closed ones too) and SVG marks included, and finds the controls
// by what they are (role, tag, tabindex), by the cursor they show, and, for a chart or
// timeline, one of each kind of mark. Sent whole as an init script, so it closes over nothing.
export const install = () => {
  if (window.faults || window.top !== window) return;
  const roots = new WeakMap();
  const attach = Element.prototype.attachShadow;
  Element.prototype.attachShadow = function (init) {
    const root = attach.call(this, init);
    roots.set(this, root);
    return root;
  };
  const shadowOf = (e) => roots.get(e) ?? e.shadowRoot;
  const clock = () => performance.now();
  const CONTROL = "button, a[href], select, summary, textarea, input:not([type=hidden]), label, [role=button], [role=radio], [role=switch], [role=slider], [role=tab], [role=checkbox], [role=separator][tabindex], [role=treeitem], [role=option], [role=link], [role=menuitem], [tabindex]:not([tabindex='-1']), [contenteditable=true], video, leaf-text";
  const SKIP = new Set(["SCRIPT", "STYLE", "SOURCE", "BR", "TEMPLATE", "LINK", "HEAD", "META", "TITLE", "defs", "marker", "clipPath"]);
  const keys = new WeakMap();
  const up = (e) => e.assignedSlot ?? e.parentElement ?? (e.getRootNode() instanceof ShadowRoot ? e.getRootNode().host : null);
  const parentOf = (e) => e.parentElement ?? (e.getRootNode() instanceof ShadowRoot ? e.getRootNode().host : null);
  const cls = (e) => (e.getAttribute("class") ?? "").split(/\s+/).filter((c) => c && !/hover|active|focus|select|open|current|on$|pressed/i.test(c));
  const pathOf = (el) => {
    const parts = [];
    for (let e = el; e && e !== document.body && parts.length < 14; e = parentOf(e)) {
      const edge = e.parentElement ? "" : "//";
      if (e.id) {
        parts.unshift(`${edge}#${e.id}`);
        if (!edge) break;
        continue;
      }
      let at = 1;
      for (let b = e.previousElementSibling; b; b = b.previousElementSibling) if (b.localName === e.localName) at++;
      const face = cls(e)[0];
      parts.unshift(`${edge}${e.localName}${face ? `.${face}` : ""}:${at}`);
    }
    return parts.join(">");
  };
  const keyOf = (e) => {
    let key = keys.get(e);
    if (!key) keys.set(e, (key = pathOf(e)));
    return key;
  };
  const within = (e, of) => {
    for (let p = e; p; p = parentOf(p)) if (p === of) return true;
    return false;
  };
  const closest = (e, sel) => {
    for (let p = e; p; p = parentOf(p)) if (p.matches(sel)) return p;
    return null;
  };
  const wordsIn = (e) => {
    if (/^(INPUT|TEXTAREA|SELECT)$/.test(e.tagName)) return `=${e.type === "checkbox" || e.type === "radio" ? e.checked : e.value}`.slice(0, 140);
    let out = "";
    for (let n = e.firstChild; n; n = n.nextSibling) if (n.nodeType === 3) out += n.nodeValue;
    return out.replace(/\s+/g, " ").trim().slice(0, 140);
  };
  const tidy = (w) => (w ?? "").replace(/\s+/g, " ").trim().slice(0, 70);
  const nameOf = (e) => tidy(e.getAttribute("aria-label") || e.innerText || e.textContent || e.getAttribute("title") || e.getAttribute("name") || e.id || e.localName);
  const widgetOf = (e) => {
    for (let p = e; p; p = parentOf(p)) if (/^lf-|^leaf-/.test(p.localName)) return p.localName;
    return closest(e, "section[id], main, figure")?.id || "page";
  };
  const walk = function* (root) {
    for (let e = root.firstElementChild; e; e = e.nextElementSibling) {
      if (SKIP.has(e.tagName)) continue;
      yield e;
      const s = shadowOf(e);
      if (s) yield* walk(s);
      yield* walk(e);
    }
  };
  const round = (n) => Math.round(n * 2) / 2;
  const boxOf = (e) => {
    const r = e.getBoundingClientRect();
    return [round(r.left), round(r.top), round(r.width), round(r.height)];
  };
  const seen = (e) => e.checkVisibility({ opacityProperty: true, visibilityProperty: true, contentVisibilityAuto: true });
  const deepAt = (x, y) => {
    let e = document.elementFromPoint(x, y);
    for (let s = e && shadowOf(e); s; s = e && shadowOf(e)) {
      const in_ = s.elementFromPoint(x, y);
      if (!in_ || in_ === e) break;
      e = in_;
    }
    return e;
  };
  const deepFocus = () => {
    let e = document.activeElement;
    for (let s = e && shadowOf(e); s?.activeElement; s = e && shadowOf(e)) e = s.activeElement;
    return e;
  };
  const CHROME = ".lf-chrome, leaf-floating-panel, [class*='lf-margin']";

  // ---------- what can be used ----------
  const known = new Map();
  const interactive = (e) => e.matches(CONTROL) && !e.matches(":disabled") && !closest(e, "[inert]");
  const ACT = /pointer|resize|grab|crosshair|zoom|move/;
  const list = () => {
    const out = [];
    const marks = new Map();
    const main = document.querySelector("main") ?? document.body;
    const shadow = shadowOf(main);
    const all = [...(shadow ? walk(shadow) : []), ...walk(main)];
    for (const e of all) {
      if (!e.checkVisibility({ visibilityProperty: true })) continue;
      const r = e.getBoundingClientRect();
      const svg = Boolean(e.ownerSVGElement);
      const ctl = interactive(e);
      let why = ctl ? "control" : "";
      if (!ctl) {
        const cursor = getComputedStyle(e).cursor;
        const p = parentOf(e);
        if (ACT.test(cursor) && !(p && getComputedStyle(p).cursor === cursor) && !closest(e, "label, button, a[href], summary")) why = `cursor ${cursor}`;
        else if (svg && /^(rect|circle|path|line|text|polygon|ellipse|polyline)$/.test(e.localName) && !closest(e, "button, summary, a[href], [role=button], [role=tab]")) why = "mark";
        else if (e.localName === "canvas") why = "canvas";
        else if (/^(img)$/.test(e.localName)) why = "image";
        else if (e.hasAttribute("title") || e.hasAttribute("data-tip") || e.hasAttribute("data-lf-tip")) why = "tip";
      }
      if (!why) continue;
      if (e.localName === "label" && !(e.control && /^(radio|checkbox)$/.test(e.control.type))) continue;
      if (e.localName === "input" && /^(radio|checkbox)$/.test(e.type) && e.labels?.length) continue;
      if (r.width < 2 && r.height < 2) continue;
      if (e.localName === "svg" && why === "mark") continue;
      const key = keyOf(e);
      known.set(key, e);
      const type = e.getAttribute("type") ?? "";
      const kind = [widgetOf(e), e.localName, e.getAttribute("role") ?? type, cls(e).slice(0, 2).join("."), why].join("|");
      if (why === "mark") {
        const n = marks.get(kind) ?? 0;
        marks.set(kind, n + 1);
        if (n > 4) continue;
      }
      out.push({
        key,
        kind,
        why,
        name: nameOf(e),
        tag: e.localName,
        type: e.type && typeof e.type === "string" ? e.type : type,
        role: e.getAttribute("role") ?? "",
        cursor: getComputedStyle(e).cursor,
        widget: widgetOf(e),
        href: e.getAttribute("href") ?? "",
        opens: e.localName === "summary" || e.hasAttribute("aria-expanded") || e.getAttribute("role") === "tab" || Boolean(e.getAttribute("popovertarget")),
      });
    }
    return out;
  };
  const owns = (hit, e) => hit && (within(hit, e) || (e.localName === "label" && hit === e.control) || (e.localName === "input" && closest(hit, "label")?.control === e));
  const reach = (key) => {
    const e = known.get(key);
    if (!e?.isConnected || !e.checkVisibility({ visibilityProperty: true })) return { gone: true };
    const find = () => {
      const r = e.getBoundingClientRect();
      // A wrapped link's middle may be off it.
      const q = e.getClientRects()[0] ?? r;
      for (const fy of [0.5, 0.25, 0.8, 0.05])
        for (const fx of [Math.min(0.5, 24 / q.width), 0.5, 0.25, 0.75, 0.05]) {
          const [x, y] = [q.left + q.width * fx, q.top + q.height * fy];
          if (x < 1 || y < 1 || x >= innerWidth - 1 || y >= innerHeight - 1) continue;
          if (owns(deepAt(x, y), e)) return { x, y };
        }
      // A curve's own line.
      if (e.getPointAtLength)
        for (const f of [0.5, 0.2, 0.8]) {
          try {
            const p = e.getPointAtLength(e.getTotalLength() * f).matrixTransform(e.getScreenCTM());
            if (deepAt(p.x, p.y) === e) return { x: p.x, y: p.y };
          } catch {}
        }
      return null;
    };
    const clear = () => {
      const r = e.getBoundingClientRect();
      return r.top >= 70 && r.bottom <= innerHeight - 70;
    };
    let at = clear() ? find() : null;
    if (!at) {
      e.scrollIntoView({ block: "center", inline: "nearest", behavior: "instant" });
      at = find();
    }
    return { ...(at ?? { hidden: true, over: (() => { const r = e.getBoundingClientRect(); const o = deepAt(r.left + r.width / 2, r.top + r.height / 2); return o && pathOf(o); })() }), box: boxOf(e), ...(e.type === "range" && { value: (e.value - (e.min || 0)) / ((e.max || 100) - (e.min || 0)) }) };
  };

  // ---------- reading ----------
  let act = null;
  const restless = new Set();
  let reads = new Map();
  let dirty = true;
  let cost = 0;
  const watched = new WeakSet();
  const observer = new MutationObserver(() => (dirty = true));
  const watch = (root) => {
    if (watched.has(root)) return;
    watched.add(root);
    observer.observe(root, { childList: true, subtree: true, attributes: true, attributeFilter: ["open", "hidden", "class", "popover", "aria-expanded", "aria-selected", "data-state"] });
  };
  for (const type of ["scroll", "toggle", "resize"]) addEventListener(type, () => (dirty = true), { capture: true, passive: true });

  const collect = () => {
    dirty = false;
    watch(document.body);
    let n = 0;
    const visit = (root) => {
      for (let e = root.firstElementChild; e; e = e.nextElementSibling) {
        if (SKIP.has(e.tagName)) continue;
        // The leaf in the panel's corner plays whenever the agent speaks.
        if ((e.localName === "svg" && closest(e, "leaf-floating-panel")) || e.hasAttribute("aria-live") || e.getAttribute("role") === "status" && e.matches(".lf-chrome > *")) continue;
        const s = shadowOf(e);
        if (s) watch(s);
        const r = e.getBoundingClientRect();
        const near = r.bottom > -50 && r.top < innerHeight + 50 && r.right > -50 && r.left < innerWidth + 50 && r.width + r.height > 0;
        if (near || keys.has(e)) take(e);
        // What a box holds may lie outside it, but not when the box is a long list's row.
        if (near || r.width + r.height === 0 || n++ < 400) {
          if (s) visit(s);
          visit(e);
        }
      }
    };
    const take = (e) => {
      const ctl = e.matches(CONTROL);
      let key = keys.get(e);
      if (!key) {
        key = pathOf(e);
        for (let other = reads.get(key); other && other.e !== e && other.e.isConnected; other = reads.get(key)) key += "+";
        keys.set(e, key);
      }
      const rec = reads.get(key);
      if (rec && rec.e === e) return;
      reads.set(key, { e, key, ctl, style: getComputedStyle(e), runs: rec?.runs ?? {}, last: rec?.last ?? {}, place: rec?.place });
    };
    visit(document.body);
  };
  const note = (rec, facet, value, t) => {
    if (facet in rec.last && rec.last[facet] === value) return;
    const first = !(facet in rec.last);
    // What is met for the first time once the act is under way has just come.
    if (first && act.frames > 1 && facet === "show" && value !== null) (rec.runs.show ??= []).push([0, null]);
    rec.last[facet] = value;
    (rec.runs[facet] ??= []).push([t, value]);
    if (!first) {
      if (!act.idle) act.moved = restless.has(`${rec.key} ${facet}`) ? act.moved : t;
      else restless.add(`${rec.key} ${facet}`);
    }
  };
  const readOne = (rec, t) => {
    const { e, style } = rec;
    if (!e.isConnected) {
      if (rec.last.show !== null && "show" in rec.last) note(rec, "show", null, t);
      return;
    }
    const r = e.getBoundingClientRect();
    const shows = (e.ownerSVGElement ? r.width + r.height >= 1 : r.width >= 2 && r.height >= 2) && r.bottom > 0 && r.top < innerHeight && r.right > 0 && r.left < innerWidth && seen(e);
    note(rec, "show", shows ? wordsIn(e) || "·" : null, t);
    if (!shows) return;
    rec.place = [round(r.left), round(r.top), round(r.width), round(r.height)];
    note(rec, "fade", Math.round(style.opacity * 20) / 20, t);
    const ring = style.outlineStyle === "none" ? "" : `${style.outlineColor} ${style.outlineWidth}`;
    const svg = e.ownerSVGElement ? `|${style.fill}|${style.stroke}|${style.strokeWidth}` : "";
    note(rec, "paint", `${style.color}|${style.backgroundColor}|${style.borderTopColor}|${style.boxShadow}|${style.textDecorationLine}|${ring}${svg}`, t);
    note(rec, "box", rec.place.join(), t);
    const states = ["aria-pressed", "aria-selected", "aria-expanded", "aria-checked", "aria-valuenow", "open"].map((a) => e.getAttribute(a)).join();
    if (states !== ",,,,,") note(rec, "state", states, t);
  };
  let point = null;
  const facet = (name, value, t) => {
    const all = (act.facts[name] ??= []);
    if (!all.length || all.at(-1)[1] !== value) {
      if (all.length) act.moved = t;
      all.push([t, value]);
    }
  };
  const holds = () => {
    const e = deepFocus();
    return !e || e === document.body ? "body" : keyOf(e);
  };
  const words = () => {
    let s = document.getSelection();
    return tidy(String(s ?? "")) ;
  };
  const read = () => {
    const t = Math.round(clock() - act.t0);
    const began = clock();
    if (dirty || cost < 4) {
      collect();
      cost = clock() - began;
    }
    for (const rec of reads.values()) readOne(rec, t);
    facet("scroll", `${round(scrollX)},${round(scrollY)}`, t);
    facet("focus", holds(), t);
    facet("selection", words(), t);
    const target = known.get(act.target);
    if (target) facet("target", target.isConnected ? (target.checkVisibility() ? boxOf(target).join() : "hidden") : "gone", t);
    if (point) {
      const hit = deepAt(...point);
      facet("hit", target && owns(hit, target) ? "target" : hit ? `${keyOf(hit)}` : "outside", t);
    }
    for (let p = target && parentOf(target), i = 0; p && p !== document.body; p = parentOf(p), i++) if (p.scrollHeight > p.clientHeight + 1 || p.scrollWidth > p.clientWidth + 1) if (p.scrollTop || p.scrollLeft || act.facts[`in ${i}`]) facet(`in ${i}`, `${round(p.scrollLeft)},${round(p.scrollTop)}`, t);
    act.frames++;
    act.cost += clock() - began;
    act.worst = Math.max(act.worst, clock() - began);
  };
  let inputs = 0;
  for (const type of ["pointerdown", "mousedown", "touchstart", "keydown", "pointerup", "mouseup", "touchend", "keyup", "pointermove", "touchmove", "input"])
    addEventListener(type, (ev) => {
      inputs++;
      const p = ev.touches?.[0] ?? ev;
      if (p.clientX !== undefined) point = [p.clientX, p.clientY];
      if (!act) return;
      const now = Math.round(clock() - act.t0);
      const phase = { pointerdown: "down", touchstart: "down", keydown: "down", pointerup: "up", touchend: "up", keyup: "up" }[type];
      if (phase && act.marks.at(-1)?.[1] !== phase && !ev.repeat) {
        act.marks.push([now, phase]);
        if (phase === "down" && ev.clientX !== undefined) act.point ??= point;
      }
      act.moved = now;
    }, { capture: true, passive: true });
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
  window.faults = {
    list,
    reach,
    begin(target, { idle = false, keys: byKey = false } = {}) {
      reads = new Map();
      if (byKey) point = null;
      act = { id: ++ids, t0: clock(), target, idle, marks: [], frames: 0, cost: 0, worst: 0, moved: 0, facts: {} };
      collect();
      read();
      requestAnimationFrame(loop(act.id));
    },
    mark(name) {
      act.marks.push([Math.round(clock() - act.t0), name]);
      act.moved = act.marks.at(-1)[0];
    },
    quiet: (still, cap) =>
      new Promise((done) => {
        const from = clock();
        const look = () => {
          const now = clock();
          if (now - Math.max(act.moved + act.t0, from) >= still || now - from >= cap) done(Math.round(now - from));
          else requestAnimationFrame(look);
        };
        requestAnimationFrame(look);
      }),
    end() {
      const a = act;
      act = null;
      const changed = [];
      const target = known.get(a.target);
      for (const rec of reads.values()) {
        const runs = Object.fromEntries(Object.entries(rec.runs).filter(([f, all]) => all.length > 1 && !restless.has(`${rec.key} ${f}`)));
        if (!Object.keys(runs).length) continue;
        changed.push({
          key: rec.key,
          ctl: rec.ctl,
          widget: widgetOf(rec.e),
          chrome: Boolean(closest(rec.e, CHROME)),
          own: Boolean(target && (within(rec.e, target) || within(target, rec.e))),
          self: Boolean(target && within(rec.e, target)),
          parent: rec.e.isConnected && parentOf(rec.e) ? keyOf(parentOf(rec.e)) : null,
          name: rec.ctl ? nameOf(rec.e) : "",
          place: rec.place,
          runs,
        });
      }
      return { epoch: performance.timeOrigin + a.t0, marks: a.marks, ended: Math.round(clock() - a.t0), frames: a.frames, ms: Math.round(a.cost), worst: Math.round(a.worst), watched: reads.size, facts: a.facts, changed, point: a.point ?? point, size: [innerWidth, innerHeight] };
    },
    focused() {
      const e = deepFocus();
      if (!e || e === document.body) return null;
      const key = keyOf(e);
      known.set(key, e);
      const r = e.getBoundingClientRect();
      const inMain = Boolean(closest(e, "main"));
      return { key, inMain, tag: e.localName, role: e.getAttribute("role") ?? "", type: typeof e.type === "string" ? e.type : "", name: nameOf(e), widget: widgetOf(e), kind: [widgetOf(e), e.localName, e.getAttribute("role") ?? "", cls(e).slice(0, 2).join(".")].join("|"), box: boxOf(e), inView: r.bottom > 0 && r.top < innerHeight && r.right > 0 && r.left < innerWidth, opens: e.localName === "summary" || e.hasAttribute("aria-expanded"), href: e.getAttribute("href") ?? "" };
    },
    holds,
    node: (key) => known.get(key),
    visible: (key) => Boolean(known.get(key)?.isConnected && known.get(key).checkVisibility()),
    floats: () => [...walk(document.body)].filter((e) => e.matches(":popover-open, dialog[open], [role=dialog], [role=menu], .lf-tooltip") && seen(e)).map((e) => `${keyOf(e)} ${tidy(e.textContent)}`),
    select(key, from, to) {
      const e = known.get(key) ?? document.querySelector(key);
      const n = document.createTreeWalker(e, 4).nextNode();
      document.getSelection().setBaseAndExtent(n, from, n, to);
    },
  };
};
