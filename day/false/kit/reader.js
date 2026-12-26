// Every word the page shows now, whole page, in order, a line at a time, with each control numbered. `hidden` is the selector of what the checker isn't shown.
(arg) => {
  const { numbers, hidden } = arg;
  const up = (n) => n.assignedSlot ?? n.parentElement ?? (n.getRootNode() instanceof ShadowRoot ? n.getRootNode().host : null);
  // Words only a screen reader gets stand in a box clipped to nothing.
  const unseen = new Map();
  const clipped = (e) => {
    if (!e || e === document.body) return false;
    if (unseen.has(e)) return unseen.get(e);
    const s = getComputedStyle(e), q = e.getBoundingClientRect();
    const own = (s.overflow !== "visible" && (q.width <= 2 || q.height <= 2) && s.display !== "contents") || /inset\((50|100)%/.test(s.clipPath) || (s.position === "absolute" && /rect\((0|1)px,? (0|1)px,? (0|1)px,? (0|1)px\)/.test(s.clip));
    const out = own || clipped(up(e));
    unseen.set(e, out);
    return out;
  };
  const alive = (e) => !clipped(e) && e.checkVisibility({ opacityProperty: true, visibilityProperty: true, contentVisibilityAuto: false });
  const CONTROL = 'a[href],button,input:not([type=hidden]),select,textarea,summary,[contenteditable=""],[contenteditable=true],[role=button],[role=tab],[role=radio],[role=checkbox],[role=switch],[role=option],[role=menuitem],[role=slider],[role=textbox]';
  const flat = (s) => (s ?? "").trim().replace(/\s+/g, " ");
  const shownText = (e) => (e.shadowRoot && !flat(e.innerText) ? flat(e.shadowRoot.textContent) : flat(e.innerText));
  const label = (e) => flat(e.getAttribute("aria-label") || (e.getAttribute("aria-labelledby") ?? "").split(" ").map((i) => i && e.getRootNode().getElementById?.(i)?.textContent).join(" ").trim() || (e.labels?.[0] && e.labels[0].innerText) || e.title || e.placeholder || "").slice(0, 90);
  const kind = (e) => e.getAttribute("role") ?? ({ A: "link", BUTTON: "button", SELECT: "menu", TEXTAREA: "text box", SUMMARY: "opener" }[e.tagName] ?? (e.tagName === "INPUT" ? { checkbox: "checkbox", radio: "radio", range: "slider", submit: "button", button: "button" }[e.type] ?? `${e.type} box` : "text box"));
  const lines = [], controls = [], count = new Map(), els = [];
  let cur = null, gap = true, end = null;
  const block = (e) => { while (e && /^(inline|contents)/.test(getComputedStyle(e).display) && !/^inline-(flex|block|grid)/.test(getComputedStyle(e).display)) e = up(e); return e; };
  const row = (e) => { for (let n = e; n; n = up(n)) if (n.matches?.("tr,[role=row]")) return n; return null; };
  const cell = (e) => { for (let n = e; n; n = up(n)) if (n.matches?.("td,th,[role=cell],[role=gridcell]")) return n; return null; };
  const put = (t, e, inline, tight) => {
    const b = block(e), r = row(e), c = cell(e);
    if (cur && (cur.b === b || inline || cur.inline) && (!r || cur.c === c) && near(cur, e)) { cur.t += (tight ? "" : " ") + t; cur.b = b; cur.inline = inline; }
    else if (cur && r && cur.r === r) { cur.t += (cur.c === c ? " " : " | ") + t; cur.b = b; cur.c = c; cur.inline = inline; }
    else { cur = { t, b, r, c, inline }; lines.push(cur); }
    const q = e.getBoundingClientRect(); if (q.height) { cur.top = q.top; cur.bottom = q.bottom; }
  };
  const near = (line, e) => { const q = e.getBoundingClientRect(); return line.b === block(e) || (line.top < q.bottom && q.top < line.bottom && Math.min(line.bottom, q.bottom) - Math.max(line.top, q.top) > 6); };
  const sets = [];
  const groups = (e) => { const g = e.closest("[role=radiogroup]") ?? e.parentElement; if (!sets.includes(g)) sets.push(g); return sets.indexOf(g); };
  const control = (e) => {
    const input = e.matches("input[type=radio],input[type=checkbox]");
    const there = !clipped(e) && e.checkVisibility({ visibilityProperty: true }); // a page may draw its own box over a real one it makes see-through
    if (!there && !(input && e.labels?.[0] && alive(e.labels[0]))) return;
    if (e.tagName === "A" && !e.getAttribute("role") && !/^#./.test(e.getAttribute("href"))) return;
    const k = kind(e), state = [];
    let value = "";
    if (e.tagName === "SELECT") value = flat(e.selectedOptions[0]?.textContent);
    else if (!input && "value" in e && e.tagName !== "BUTTON") value = String(e.value);
    else if (e.isContentEditable) value = flat(e.innerText);
    for (const a of ["aria-pressed", "aria-checked", "aria-selected"]) if (e.hasAttribute(a)) state.push(e.getAttribute(a) === "true" ? "on" : "off");
    if (input) state.push(e.checked ? "on" : "off");
    if (e.getAttribute("aria-expanded")) state.push(e.getAttribute("aria-expanded") === "true" ? "open" : "closed");
    if (e.tagName === "SUMMARY") state.push(e.parentElement.open ? "open" : "closed");
    if (e.disabled || e.getAttribute("aria-disabled") === "true") state.push("greyed out");
    const own = shownText(e);
    const name = own && !/TEXTAREA|SELECT|INPUT/.test(e.tagName) && !e.isContentEditable ? own : label(e);
    const base = `${k}|${/^(link|opener|button|tab|radio|option)$/.test(k) || !name ? "" : name.replace(/^[a-z ]+: (?=.*\d+ of \d+$)/, "")}|${e.id || e.name || ""}`;
    const nth = (count.get(base) ?? 0) + 1;
    count.set(base, nth);
    const key = `${base}|${nth}`;
    const n = (numbers[key] ??= Object.keys(numbers).length + 1);
    els.push([n, e]);
    controls.push({ n, key, kind: k, name: name.slice(0, 120), value: value.slice(0, 2000), state: state.join(","), tag: e.tagName.toLowerCase(), type: e.type ?? "", min: e.min ?? "", max: e.max ?? "", step: e.step ?? "", options: e.tagName === "SELECT" ? [...e.options].map((o) => flat(o.textContent)) : null, group: e.type === "radio" ? e.name : e.getAttribute("role") === "radio" ? "g" + groups(e) : "" });
    const words = own && !/TEXTAREA|SELECT|INPUT/.test(e.tagName) && !e.isContentEditable;
    put(`[${n} ${k}${state.length ? ", " + state.join(", ") : ""}${!words && name ? `, "${name}"` : ""}${/ box$|menu|slider|textbox/.test(k) ? `: ${JSON.stringify(value.slice(0, 1500))}` : ""}]${e.tagName === "SELECT" ? ` (offers: ${[...e.options].map((o) => flat(o.textContent)).join(" / ").slice(0, 400)})` : ""}`, e, true, false);
  };
  // Words a style sheet draws, such as a badge.
  const drawn = (e, where) => {
    const c = getComputedStyle(e, where), said = [...c.content.matchAll(/"((?:[^"\\]|\\.)*)"/g)].map((m) => m[1]).join("").trim();
    if (/[\p{L}\p{N}]/u.test(said) && c.display !== "none" && c.visibility === "visible" && !/^attr|counter/.test(c.content) && alive(e)) put(said, e, false, false);
  };
  const text = (n) => {
    const p = n.parentNode instanceof ShadowRoot ? n.parentNode.host : n.parentElement, raw = n.data;
    if (!raw.trim()) return void (gap = true);
    if (!p || /^(SCRIPT|STYLE|NOSCRIPT|TEMPLATE|TITLE|OPTION|TEXTAREA)$/i.test(p.tagName) || !alive(p)) return;
    const range = document.createRange();
    range.selectNodeContents(n);
    const r = range.getBoundingClientRect();
    if (r.width < 2 || r.height < 2) return;
    // Two words set apart by space on the page and not by a space in its source are still two words.
    const at = [...range.getClientRects()], apart = end && p !== end.p && at[0] && (Math.abs(at[0].top - end.r.top) > 6 || at[0].left - end.r.right > 1.5);
    const tight = !gap && !/^\s/.test(raw) && !apart;
    end = at.length ? { p, r: at.at(-1) } : null;
    gap = /\s$/.test(raw);
    put(flat(raw), p, p.namespaceURI?.endsWith("svg") && false, tight);
  };
  const walk = (n) => {
    if (n.nodeType === 3) return text(n);
    if (n.nodeType !== 1) return;
    if (hidden && n.matches(hidden)) return;
    if (n.isContentEditable && n.matches("[contenteditable]")) return control(n);
    drawn(n, "::before");
    if (n.matches(CONTROL)) control(n);
    else if (n.matches("canvas,img,svg") && n.getBoundingClientRect().width > 80 && alive(n)) { cur = null; put("(a drawing; see the pictures)" + (n.querySelector?.("text") ? " its words:" : ""), n, false, false); cur = null; }
    if (n.title && alive(n) && n.tagName !== "IFRAME") put(`(on pointing: ${flat(n.title)})`, n, true, false);
    if (n.tagName === "SLOT" && n.assignedNodes().length) return n.assignedNodes().forEach(walk);
    if (n.tagName === "IFRAME") { try { n.contentDocument?.body && n.contentDocument.body.childNodes.forEach(walk); } catch {} return; }
    (n.shadowRoot ?? n).childNodes.forEach(walk);
    drawn(n, "::after");
  };
  walk(document.body);
  window.__els = new Map(els);
  return { lines: lines.map((l) => flat(l.t)).filter(Boolean), controls, numbers, title: document.title };
}
