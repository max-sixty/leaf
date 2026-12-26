() => {
  if (window.fe) return;
  const up = (n) => n.parentNode ?? n.host ?? null;
  const near = (n, at) => { for (; n; n = up(n)) if (n.matches?.(at)) return n; return null; };
  const deep = () => { let a = document.activeElement; while (a?.shadowRoot?.activeElement) a = a.shadowRoot.activeElement; return a; };
  const field = () => near(deep(), "leaf-text,input:not([type=radio]):not([type=checkbox]),textarea");
  const walk = (el, out = []) => {
    for (const n of el.childNodes) {
      if (n.nodeType === 3) out.push(n);
      else if (n.nodeType === 1 && !n.matches("style,script,template,.lf-ui,[data-lf-gen],svg") && n.checkVisibility?.()) { if (n.shadowRoot) walk(n.shadowRoot, out); walk(n, out); }
    }
    return out;
  };
  const words = (el) => walk(el).flatMap((t) => [...t.data.matchAll(/\S+/g)].map((m) => [t, m.index, m.index + m[0].length]));
  const box = ([t, a, b]) => { const r = document.createRange(); r.setStart(t, a); r.setEnd(t, b); const q = r.getClientRects(); const f = q[0], l = q[q.length - 1]; return f && [f.left, f.top, l.right, l.bottom, f.bottom, l.top]; };
  const name = (e) => {
    if (!e || e === document.body || e === document.documentElement) return "body";
    const root = e.getRootNode(), host = root.host ? near(root.host, "leaf-text") ?? e : e;
    const id = near(host, "[id]"), t = near(host, "[data-lf-thread]");
    const label = host.getAttribute?.("aria-label") ?? host.getAttribute?.("name") ?? (host.matches?.("leaf-text") ? "" : host.textContent.trim().replace(/\s+/g, " ").slice(0, 24));
    return `${host.localName}.${[...(host.classList ?? [])].filter((c) => c.startsWith("lf-")).slice(0, 2).join(".")}|${id?.id ?? ""}|${t?.dataset.lfThread ?? ""}|${label}`;
  };
  window.fe = {
    count: (at) => words(document.querySelector(at)).length,
    // The box of one word of an element, with whether a press there meets it.
    word: ([at, n]) => { const w = words(document.querySelector(at)); return w.length ? box(w[Math.min(n, w.length - 1)]) : null; },
    chosen: () => { const s = getSelection(); return s.isCollapsed ? "" : String(s); },
    name: () => name(deep()),
    focus: () => {
      const a = deep(), f = field(), b = (f ?? a)?.getBoundingClientRect();
      return { name: name(a), body: !a || a === document.body, rect: b && [b.left, b.top, b.right, b.bottom].map((x) => Math.round(x)), text: f?.value ?? null,
        caret: f ? [f.selectionStart, f.selectionEnd] : null, window: [innerWidth, innerHeight], scroll: Math.round(scrollY),
        shown: a?.checkVisibility?.({ opacityProperty: true, visibilityProperty: true }) ?? true, chrome: Boolean(near(a, ".lf-ui")) };
    },
    // Where each block the reader could be on stands.
    tops: () => Object.fromEntries([...document.querySelectorAll("main > [id], main lf-options, main lf-option[id], main tr[id]")].filter((e) => e.checkVisibility()).map((e) => { const b = e.getBoundingClientRect(); return [e.id, [Math.round(b.top * 10) / 10, Math.round(b.bottom * 10) / 10, e.localName]]; })),
    dialogs: () => [...document.querySelectorAll("dialog[open],[popover]:popover-open")].map(name),
    // What a synthetic drop or paste of this carries comes to.
    give: ([kind, text, png]) => {
      const f = field(), at = deep(), data = new DataTransfer();
      if (png) data.items.add(new File([Uint8Array.from(atob(png), (c) => c.charCodeAt(0))], "dot.png", { type: "image/png" }));
      else data.setData("text/plain", text);
      const b = f.getBoundingClientRect(), more = { bubbles: true, cancelable: true, composed: true, clientX: b.left + 14, clientY: b.top + 12 };
      const fire = (type, field) => { const e = type === "paste" ? new Event(type, more) : new DragEvent(type, more); Object.defineProperty(e, field, { value: data }); at.dispatchEvent(e); return e.defaultPrevented; };
      if (kind === "paste") return fire("paste", "clipboardData");
      return [fire("dragenter", "dataTransfer"), fire("dragover", "dataTransfer"), fire("drop", "dataTransfer")];
    },
  };
}
