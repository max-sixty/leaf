// Fault 2, injected: each change of the thread's scroller as Save is drawn.
(() => {
  const T = (m) => (window.__trace ??= []).push(Math.round(performance.now()) + " " + m);
  const scrolls = () => { const m = deep().filter((e) => e.matches(".lf-msg") && e.getAttribute("data-lf-author") === "user" && shows(e)).at(-1); for (let e = m?.parentElement; e; e = e.parentElement ?? e.getRootNode().host) if (/auto|scroll/.test(getComputedStyle(e).overflowY) && e !== document.documentElement && e !== document.body) return e; return null; };
  const say = (why, box) => { const m = deep().filter((e) => e.matches(".lf-msg") && e.getAttribute("data-lf-author") === "user").at(-1); const words = m?.querySelector(".lf-msg-text, .lf-msg-body"); T(`${why}: scrollTop ${box.scrollTop} of ${box.scrollHeight - box.clientHeight}, content ${box.scrollHeight}, field ${m?.querySelector("leaf-text") ? "in" : "gone"}, words ${words ? words.textContent.trim().length + " letters " + Math.round(words.getBoundingClientRect().height) + "px" : "none"}, message ${Math.round(m?.getBoundingClientRect().height ?? 0)}px`); };
  const to = Element.prototype.scrollTo;
  Element.prototype.scrollTo = function (...a) { if (window.__watch === this) { say("before a write of " + JSON.stringify(a[0]?.top), this); const r = to.apply(this, a); say("after the write", this); T("  by " + new Error().stack.split("\n").slice(2, 6).map((l) => l.trim().replace(/https?:\/\/[^/]+/, "").replace(/^at /, "").slice(0, 90)).join(" < ")); return r; } return to.apply(this, a); };
  window.watchSave = (words) => { window.__mine = words; const box = (window.__watch = scrolls()); if (!box) return T("no scroller"); say("at rest, editing", box); new MutationObserver((l) => { const names = [...new Set(l.flatMap((r) => [...r.removedNodes].map((n) => "-" + (n.className || n.nodeName)).concat([...r.addedNodes].map((n) => "+" + (n.className || n.nodeName)))))].slice(0, 6).join(" "); say("draw [" + String(names).slice(0, 160) + "]", box); }).observe(box, { subtree: true, childList: true, characterData: true }); box.addEventListener("scroll", () => say("scroll event", box)); };
})();
// And each write to the message's own nodes, in the order the renderer makes them.
(() => {
  const T = (m) => window.__watch && (window.__trace ??= []).push(Math.round(performance.now()) + " " + m);
  const name = (n) => (n?.nodeType === 3 ? `"${n.data.slice(0, 20)}"` : n?.nodeType === 1 ? (n.className || n.localName) : n?.nodeName);
  const mine = (n) => n?.nodeType === 1 && n.isConnected && n.closest?.(".lf-msg-body, .lf-msg");
  const size = () => ` (content ${window.__watch.scrollHeight}, room ${window.__watch.clientHeight}, scrollTop ${window.__watch.scrollTop})`;
  for (const [proto, fn] of [[Node.prototype, "insertBefore"], [Node.prototype, "appendChild"], [Node.prototype, "removeChild"], [Element.prototype, "remove"], [Element.prototype, "append"], [Element.prototype, "replaceChildren"], [Element.prototype, "replaceWith"], [Element.prototype, "before"], [Element.prototype, "after"], [Element.prototype, "moveBefore"]]) {
    const was = proto[fn]; if (!was) continue;
    proto[fn] = function (...a) { const at = window.__watch && (mine(this) || (fn === "remove" && mine(this.parentNode))); const r = was.apply(this, a); if (at) T(`${fn} ${fn === "remove" ? name(this) : name(this) + " ⟵ " + a.filter((x) => x instanceof Node).map(name).slice(0, 1).join()}` + (window.__sizes ? size() : "")); return r; };
  }
})();
