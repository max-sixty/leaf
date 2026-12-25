// What stands in the window, as a person sees it: its words in page order, with each control numbered. Read by visit.py.
(want) => {
  const W = innerWidth, H = innerHeight, box = new Map(), nth = new Map();
  const up = (n) => n.assignedSlot ?? n.parentElement ?? (n.getRootNode() instanceof ShadowRoot ? n.getRootNode().host : null);
  const clip = (e) => {
    if (!e || e === document.body || e === document.documentElement) return [0, 0, W, H];
    if (box.has(e)) return box.get(e);
    const s = getComputedStyle(e);
    let r = s.position === "fixed" ? [0, 0, W, H] : clip(up(e));
    if (s.overflowX !== "visible" || s.overflowY !== "visible") {
      const b = e.getBoundingClientRect();
      r = [Math.max(r[0], b.left), Math.max(r[1], b.top), Math.min(r[2], b.right), Math.min(r[3], b.bottom)];
    }
    box.set(e, r);
    return r;
  };
  const hit = (x, y) => {
    let e = document.elementFromPoint(x, y);
    while (e?.shadowRoot) { const d = e.shadowRoot.elementFromPoint(x, y); if (!d || d === e) break; e = d; }
    return e;
  };
  const holds = (a, b) => { for (let n = b; n; n = up(n)) if (n === a) return true; return false; };
  const shown = (e, r) => {
    const c = clip(e), x0 = Math.max(r.left, c[0]), x1 = Math.min(r.right, c[2]), y0 = Math.max(r.top, c[1]), y1 = Math.min(r.bottom, c[3]);
    if (x1 - x0 < 1 || y1 - y0 < Math.min(4, r.height * 0.4)) return null;
    const x = (x0 + x1) / 2, y = (y0 + y1) / 2, h = hit(x, y);
    return h && (holds(e, h) || holds(h, e)) ? [x, y, x0, y0, x1, y1] : null;
  };
  const alive = (e) => e.checkVisibility({ opacityProperty: true, visibilityProperty: true, contentVisibilityAuto: true });
  const CONTROL = 'a[href],button,input:not([type=hidden]),select,textarea,summary,[contenteditable=""],[contenteditable=true],[role=button],[role=tab],[role=radio],[role=checkbox],[role=switch],[role=option],[role=menuitem],[role=slider],[role=textbox]';
  const isLeaf = (e) => { for (let n = e; n; n = up(n)) if (n.matches?.(window.__leafChrome ?? "never")) return true; return false; };
  const out = [], controls = [], words = [];
  let gap = true;
  const kind = (e) => e.getAttribute("role") ?? ({ A: "link", BUTTON: "button", SELECT: "menu", TEXTAREA: "text box", SUMMARY: "opener" }[e.tagName] ?? (e.tagName === "INPUT" ? { checkbox: "checkbox", radio: "radio", range: "slider", submit: "button", button: "button" }[e.type] ?? `${e.type} box` : "text box"));
  const label = (e) => (e.getAttribute("aria-label") || (e.getAttribute("aria-labelledby") ?? "").split(" ").map((i) => i && e.getRootNode().getElementById?.(i)?.textContent).join(" ").trim() || e.labels?.[0]?.innerText || e.title || e.placeholder || "").trim().replace(/\s+/g, " ").slice(0, 80);
  const block = (e) => { while (e && /^(inline|contents)/.test(getComputedStyle(e).display) && getComputedStyle(e).display !== "inline-flex") e = up(e); return e; };
  const control = (e) => {
    const r = e.getBoundingClientRect(), s = r.width && alive(e) ? shown(e, r) : null;
    const input = e.matches("input[type=radio],input[type=checkbox]");
    if (!s) {
      const l = input ? e.labels?.[0] : null, lr = l?.getBoundingClientRect(), ls = l && alive(l) ? shown(l, lr) : null;
      if (!ls) return;
      return add(e, ls, input);
    }
    add(e, s, input);
  };
  const add = (e, s, input) => {
    const n = controls.length + 1, k = kind(e), state = [];
    for (const a of ["aria-pressed", "aria-checked", "aria-selected"]) if (e.getAttribute(a) === "true") state.push("on");
    if (input) state.push(e.checked ? "on" : "off");
    if (e.getAttribute("aria-expanded")) state.push(e.getAttribute("aria-expanded") === "true" ? "open" : "closed");
    if (e.tagName === "SUMMARY") state.push(e.parentElement.open ? "open" : "closed");
    if (e.disabled || e.getAttribute("aria-disabled") === "true") state.push("greyed out");
    let value = "";
    if (e.tagName === "SELECT") value = e.selectedOptions[0]?.textContent.trim() ?? "";
    else if (!input && "value" in e && e.tagName !== "BUTTON") value = String(e.value);
    const own = (e.innerText ?? "").trim();
    // A mark with no words is told as that: the name a screen reader gets, such as Leaf's icon's "Threads · Claude awaits", isn't on screen.
    const mute = !own && !input && /button|link|opener/.test(k), name = mute ? "a mark with no words, see the picture" : own && !/TEXTAREA|SELECT|INPUT/.test(e.tagName) ? "" : label(e);
    controls.push({ n, x: s[0], y: s[1], kind: k, name: (own || label(e)).replace(/\s+/g, " ").slice(0, 120), leaf: isLeaf(e), mute, state: state.join(","), tag: e.tagName.toLowerCase() });
    if (value) value.split(/\s+/).filter(Boolean).forEach((w, i) => words.push([`v|${label(e)}|${value.slice(0, 400)}|${i}`, w, isLeaf(e)]));
    out.push({ b: e, y: s[1], t: `[${n} ${k}${state.length ? ", " + state.join(", ") : ""}${name ? `, "${name}"` : ""}${value || /box/.test(k) ? `: ${JSON.stringify(value.slice(0, 1500))}` : ""}]`, c: true });
    if (e.tagName === "SELECT") out.at(-1).t += ` (offers: ${[...e.options].map((o) => o.textContent.trim()).join(" / ").slice(0, 300)})`;
  };
  const text = (n) => {
    const p = n.parentNode instanceof ShadowRoot ? n.parentNode.host : n.parentElement, raw = n.data;
    if (!raw.trim()) return void (gap = true);
    if (!p || /^(SCRIPT|STYLE|NOSCRIPT|TEMPLATE|TITLE|OPTION|TEXTAREA)$/.test(p.tagName)) return;
    const joined = !gap && !/^\s/.test(raw);
    gap = /\s$/.test(raw);
    const flat = raw.trim().replace(/\s+/g, " "), o = (nth.get(flat) ?? 0) + 1;
    nth.set(flat, o);
    const range = document.createRange();
    range.selectNodeContents(n);
    const all = range.getBoundingClientRect();
    if (!all.width || all.bottom < 0 || all.top > H || all.right < 0 || all.left > W || !alive(p)) return;
    const leaf = isLeaf(p), b = block(p);
    let i = -1, line = null;
    for (const m of raw.matchAll(/\S+/g)) {
      i++;
      range.setStart(n, m.index); range.setEnd(n, m.index + m[0].length);
      const r = range.getClientRects()[0];
      if (!r || r.width < 1) continue;
      const s = shown(p, r);
      if (!s) continue;
      words.push([`${o}|${flat.slice(0, 400)}|${i}`, m[0], leaf, Math.round(s[0]), Math.round(s[1]), Math.round(r.left), Math.round(r.right)]);
      if (line && Math.abs(line.y - s[1]) < 5) line.t += " " + m[0];
      else out.push((line = { b, y: s[1], t: m[0], leaf, tight: joined && m.index === 0 }));
    }
  };
  const walk = (n) => {
    if (n.nodeType === 3) return text(n);
    if (n.nodeType !== 1) return;
    if (n.matches(CONTROL)) control(n);
    else if (n.matches("canvas,img,svg") && n.getBoundingClientRect().width > 80 && alive(n)) {
      const s = shown(n, n.getBoundingClientRect());
      if (s) out.push({ b: n, y: s[1], t: `(a drawing${n.alt || n.getAttribute("aria-label") ? "" : ""}; see the picture)` });
    }
    if (n.tagName === "SLOT" && n.assignedNodes().length) return n.assignedNodes().forEach(walk);
    (n.shadowRoot ?? n).childNodes.forEach(walk);
    // The words sent-words.css adds in its trial, which no text node holds.
    const sent = window.__sentWords && /Sent to \w+/.exec(getComputedStyle(n, "::after").content)?.[0];
    if (sent) {
      const r = n.getBoundingClientRect(), y = n.matches("button") ? (r.top + r.bottom) / 2 : r.bottom - 12;
      if (shown(n, r) && y < H) {
        sent.split(" ").forEach((w, i) => words.push([`sent|${n.id}|${i}`, w, true, Math.round(r.right - 60), Math.round(y), Math.round(r.right - 80), Math.round(r.right - 40)]));
        out.push({ b: n, y, t: sent, leaf: true });
      }
    }
  };
  walk(document.body);
  let said = "", last = null;
  for (const p of out) {
    const row = (e) => e?.closest?.("tr,[role=row]");
    if (last && Math.abs(last.y - p.y) < 6 && (last.b === p.b || last.c || p.c)) said += (p.tight && last.b === p.b && !last.c ? "" : " ") + p.t;
    else if (last && last.b === p.b) said += "\n" + p.t;
    else if (last && row(p.b) && row(p.b) === row(last.b)) said += " | " + p.t;
    else said += "\n" + p.t;
    last = p;
  }
  const s = document.scrollingElement;
  return { y: scrollY, height: s.scrollHeight, H, text: said.trim(), controls, words, sig: `${scrollY}|${s.scrollHeight}|${words.length}|${said.length}|${controls.map((c) => c.state + Math.round(c.y)).join()}` };
}
