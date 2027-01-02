// A person at a page and the agent working on it, both of them the rig's. A job (jobs.mjs)
// says what each does; this plays it at a person's pace, films it, and keeps a ledger of
// every word sent and answer given to hold against the page's log at the end.
import { mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import path from "node:path";
import { install } from "./watch.mjs";
import { judge } from "./judge.mjs";
const LEAF = path.resolve(process.env.LEAF ?? process.cwd());
const H = `${LEAF}/tests/e2e/harness`;
const { createIsolatedSession, FIREFOX_PREFS, LINUX_FONTCONFIG } = await import(`${H}/session.ts`);
const { startLeafHost } = await import(`${H}/leaf-host.ts`);
const { createPageTemplateCache, createServeFixture, authenticatedUrl } = await import(`${H}/serve.ts`);
const pw = await import(`${LEAF}/node_modules/playwright-core/index.js`);
// The agent's moments move from run to run, by a seed, so that its work lands at others.
export const jitter = { seed: 0 };
const rand = () => { jitter.seed = (jitter.seed * 1664525 + 1013904223) % 4294967296; return jitter.seed / 4294967296; };
export const nap = (ms) => new Promise((r) => setTimeout(r, ms));
const PAGES = new URL("pages/", import.meta.url).pathname;

export async function house(engine) {
  const s = createIsolatedSession(), host = startLeafHost(s.env), templates = createPageTemplateCache(host, s);
  const browser = await (pw[engine] ?? pw.default[engine]).launch({ env: { ...process.env, FONTCONFIG_FILE: LINUX_FONTCONFIG }, ...(engine === "firefox" && { firefoxUserPrefs: { ...FIREFOX_PREFS, "ui.prefersReducedMotion": 0 } }) });
  return { engine, browser, host, templates, close: async () => { await browser.close(); host.dispose(); s.cleanup(); } };
}

export async function sit(h, { page: name, touch = false, out, title, before, pace = 1, size, init }) {
  const own = createIsolatedSession(), serve = createServeFixture(own.dir, own.env, h.templates, h.host);
  const mine = /^(school-trip|ten-questions|lost-hives|hall-grant)$/.test(name);
  const s = await serve.authored(mine ? `${PAGES}${name}.html` : name);
  const say = await s.claimForCodex();
  const dir = path.join(out, title); mkdirSync(`${dir}/film`, { recursive: true });
  const source = path.join(s.pageDir, "index.html");
  const state = async () => (await fetch(authenticatedUrl(s.baseUrl, "api/state"))).json();
  const said = [], answers = {}, notes = [], looks = [];
  let p, ctx, step = "start", pending = [], films = 0, filming = true;
  const note = (...a) => { notes.push({ step, at: Date.now(), says: a }); if (process.env.LOUD) console.log("   ", step, "|", ...a.map((x) => (typeof x === "string" ? x : JSON.stringify(x)))); };

  // ---------- the agent ----------
  const agent = {
    state, dir: s.pageDir,
    html: () => readFileSync(source, "utf8"),
    async revise(edit) { const was = agent.html(), now = edit(was); if (now === was) throw new Error("the revision changed nothing"); writeFileSync(source, now); const r = await state(); if (r.source_error) throw new Error(JSON.stringify(r.source_error).slice(0, 400)); },
    swap: (from, to) => agent.revise((html) => { if (!html.includes(from)) throw new Error(`no «${from}»`); return html.replace(from, () => to); }),
    async lengthen(id, more = " I have added this sentence since you began reading, and it is long enough to run on to another line of the page.") { await agent.revise((html) => { const at = html.search(new RegExp(`<[a-z0-9]+[^>]*\\sid="${id}"`)); const tag = html.slice(at + 1).match(/^[a-z0-9]+/)[0]; const end = html.indexOf(`</${tag}>`, at); return html.slice(0, end).trimEnd() + more + html.slice(end); }); },
    log: () => s.readEvents(),
    async asked(text) { for (let i = 0; i < 50; i++) { const e = (await s.readEvents()).findLast((e) => e.author === "user" && (e.text ?? "").includes(text)); if (e) return e; await nap(100); } throw new Error(`the log never got «${text}»`); },
    take: (e) => s.pickUp([e.id]),
    reply: (e, text, o) => say({ parent: e.id ?? e, responds: e.id ?? e }, text, o),
    also: (e, text) => say({ parent: e.id ?? e }, text),
    title: (e, title) => s.appendEvent({ kind: "thread_title", author: "agent", agent: "Codex", thread: e.id ?? e, title }),
    open: (text, anchor, more) => s.appendEvent({ kind: "comment", author: "agent", agent: "Codex", revision: 1, text, ...(anchor && { anchor }), ...more }),
    run: (...args) => s.run(args),
  };
  // ---------- the window ----------
  const frames = [];
  const launch = async () => {
    const view = size ?? (touch ? { width: 390, height: 844 } : { width: 1440, height: 900 });
    ctx = await h.browser.newContext({ viewport: view, ...(touch && { hasTouch: true, isMobile: h.engine !== "firefox", deviceScaleFactor: 2 }) });
    if (h.engine === "chromium") await ctx.grantPermissions(["clipboard-read", "clipboard-write"]);
    p = await ctx.newPage(); p.setDefaultTimeout(9000);
    if (init) await p.addInitScript(init);
    await p.addInitScript(install);
    await p.goto(s.baseUrl, { timeout: 60000 });
    await p.waitForFunction(() => document.querySelector("main")?.checkVisibility()); await nap(1600);
    await p.screencast.start({ onFrame: ({ data, timestamp }) => { if (!filming) return; const f = `${dir}/film/${String(Math.round(timestamp))}.jpg`; frames.push({ at: timestamp, f }); writeFileSync(f, data); }, size: view, quality: 60 }).catch((e) => note("no film", e.message));
  };
  const post = (e) => s.postEvent(e);
  if (before) await before({ agent, post, s });
  const seeded = new Set((await s.readEvents()).map((e) => e.id));
  await launch();
  const facts = () => p.evaluate(() => window.sitting.now());
  const wait = (ms) => nap(ms * pace);
  const centre = async (loc) => { const b = await loc.boundingBox(); if (!b) throw new Error("nothing there to point at"); return [b.x + b.width / 2, b.y + b.height / 2, b]; };
  let at = [700, 450];
  const glide = async (x, y) => { const n = Math.max(4, Math.min(16, Math.round(Math.hypot(x - at[0], y - at[1]) / 50))); for (let i = 1; i <= n; i++) { await p.mouse.move(at[0] + ((x - at[0]) * i) / n, at[1] + ((y - at[1]) * i) / n); await nap(14); } at = [x, y]; };
  let cdp;
  const finger = async (type, a) => { cdp ??= await ctx.newCDPSession(p); await cdp.send("Input.dispatchTouchEvent", { type, touchPoints: a ? [{ x: a[0], y: a[1] }] : [] }); };
  // ---------- the person ----------
  const me = {
    get p() { return p; }, touch, engine: h.engine, agent, said, answers, post, s, note, facts, wait, glide, centre,
    async step(name, act, want = {}) {
      step = name; await p.evaluate((n) => window.sitting.mark(`step ${n}`), name);
      const had = (await s.readEvents()).length;
      try { await act(); } catch (e) { note("STUCK", String(e.message).split("\n")[0].slice(0, 260)); await me.look("stuck"); if (want.must) throw e; }
      await Promise.all(pending.splice(0)); await wait(want.rest ?? 700);
      const f = await facts(), log = (await s.readEvents()).slice(had).filter((e) => e.author === "user");
      const brief = log.map((e) => [e.kind, e.verb, e.text ?? e.emoji ?? JSON.stringify(e.detail?.value ?? e.detail ?? ""), e.widget ?? e.anchor?.element].filter(Boolean).join(" ").slice(0, 90));
      for (const [k, v] of Object.entries(want)) {
        if (k === "sends" && brief.length !== v) note(`WRONG: ${brief.length} things sent, not ${v}`, brief);
        if (k === "value" && f.value !== v) note("WRONG: words", f.value, "not", v);
        if (k === "open" && !v.test(f.open)) note("WRONG: open", f.open, "not", String(v));
        if (k === "focus" && !v.test(f.focus)) note("WRONG: focus", f.focus, "not", String(v));
      }
      note({ sent: brief, focus: f.focus, value: f.value, open: f.open });
      if (process.env.SNAP || want.look) await me.look(name);
    },
    /** The agent acts `ms` from now, while the person goes on. */
    meanwhile(ms, act, what = "agent") { if (jitter.seed) ms = Math.round(rand() * 2 * Math.max(ms, 400)); pending.push(nap(ms).then(async () => { await p.evaluate((w) => window.sitting.mark(w), what).catch(() => {}); await act(); }).catch((e) => note("AGENT FAILED", String(e.message).slice(0, 300)))); },
    async look(n) { const f = `${dir}/${String(++films).padStart(2, "0")}-${n.replace(/\W+/g, "-").slice(0, 50)}.png`; await p.screenshot({ path: f }).catch(() => {}); looks.push(f); return f; },
    async type(text, { ms = 62 } = {}) { for (const c of text) { await p.keyboard.type(c); await nap(ms * (0.6 + 0.8 * Math.random())); } },
    async key(k, rest = 350) { await p.keyboard.press(k, { delay: 55 }); await wait(rest); },
    /** Brings a control into the window by the wheel, or by script inside a box that scrolls. */
    async reach(loc) { for (let i = 0; i < 14; i++) { const b = await loc.boundingBox(), H = p.viewportSize().height; if (!b || (b.y > 40 && b.y + Math.min(b.height, 60) < H - 90) || (await loc.evaluate((e) => Boolean(e.closest(".lf-floating-panel, .lf-margin-preview, .lf-anchored-comment-box, dialog"))))) break; const was = await p.evaluate(() => scrollY); await me.wheel(Math.max(-600, Math.min(600, b.y - H * 0.4)), 5); if ((await p.evaluate(() => scrollY)) === was) break; } const y = (await loc.boundingBox())?.y; await loc.scrollIntoViewIfNeeded(); if ((await loc.boundingBox())?.y !== y) { await p.evaluate(() => window.sitting.moved()); note("moved into view by the rig"); } await nap(120); },
    async press(loc, { hold = 90, rest = 450, held, twice } = {}) {
      loc = typeof loc === "string" ? p.locator(loc).filter({ visible: true }).first() : loc.filter({ visible: true }).first();
      await loc.waitFor(); await me.reach(loc);
      const spot = async () => { const b = await loc.boundingBox(); if (!b) throw new Error("nothing there to point at"); const open = await loc.evaluate((e, b) => { for (const k of [0.5, 0.3, 0.7, 0.15, 0.85, 0.05, 0.95]) for (const q of [0.5, 0.25, 0.8]) { let h = document.elementFromPoint(b.x + b.width * k, b.y + b.height * q); while (h?.shadowRoot?.elementFromPoint(b.x + b.width * k, b.y + b.height * q) && h.shadowRoot.elementFromPoint(b.x + b.width * k, b.y + b.height * q) !== h) h = h.shadowRoot.elementFromPoint(b.x + b.width * k, b.y + b.height * q); for (let n = h; n; n = n.parentElement ?? n.getRootNode().host) if (n === e) return [k, q]; } return null; }, b); return open ? [b.x + b.width * open[0], b.y + b.height * open[1]] : null; };
      let to = await spot(); if (!to && !touch) { const [x, y] = await centre(loc); await glide(x, y); await nap(250); to = await spot(); } if (!to) { note("covered, so Escape first"); await me.key("Escape", 500); to = await spot(); } if (!to) throw new Error("covered"); const [x, y] = to;
      if (touch) { if (held && h.engine === "chromium") { await finger("touchStart", [x, y]); await nap(120); await held(); await nap(hold); await finger("touchEnd"); } else { await held?.(); await p.touchscreen.tap(x, y); } await wait(rest); return; }
      await glide(x, y); await nap(140); const [x2, y2] = (await spot().catch(() => null)) ?? [x, y]; if (Math.hypot(x2 - x, y2 - y) > 2) { await glide(x2, y2); await nap(80); }
      await p.mouse.down(); await nap(held ? 120 : hold); if (held) { await held(); await nap(hold); } await p.mouse.up();
      if (twice) { await nap(110); await p.mouse.down({ clickCount: 2 }); await nap(50); await p.mouse.up({ clickCount: 2 }); }
      await wait(rest);
    },
    async wheel(dy, n = 6) { if (touch) { if (h.engine === "chromium") { await finger("touchStart", [200, 600]); for (let i = 1; i <= n; i++) { await finger("touchMove", [200, 600 - (dy / n) * i * 0.9]); await nap(25); } await finger("touchEnd"); await nap(500); } else { await p.evaluate((d) => { window.sitting.moved(900); scrollBy({ top: d, behavior: "smooth" }); }, dy); await nap(600); } return; } for (let i = 0; i < n; i++) { await p.mouse.wheel(0, dy / n); await nap(45); } await nap(250); },
    /** Brings a block to the middle of the window as a reader does, by the wheel. */
    async goTo(sel, to = 0.4) { for (let i = 0; i < 24; i++) { const r = await p.locator(sel).first().evaluate((e) => { const b = e.getBoundingClientRect(); return [b.top, b.height, innerHeight]; }); const d = r[0] + Math.min(r[1], 200) / 2 - r[2] * to; if (Math.abs(d) < 90) return; const was = await p.evaluate(() => scrollY); await me.wheel(Math.max(-700, Math.min(700, d)), 5); if ((await p.evaluate(() => scrollY)) === was) return; } },
    /** Selects words in an element: by dragging over them, or on a phone as its handles leave them. */
    async select(sel, words) {
      await me.goTo(sel);
      const box = await p.evaluate(([sel, words]) => { const w = document.createTreeWalker(document.querySelector(sel), 4); let all = ""; const nodes = []; for (let n = w.nextNode(); n; n = w.nextNode()) { nodes.push([all.length, n]); all += n.data; } const flat = all.replace(/\s/g, " "); const i = flat.indexOf(words); if (i < 0) return null; const pt = (i, end) => { const [o, n] = nodes.findLast(([o]) => (end ? o < i : o <= i)); return [n, i - o]; }; const r = document.createRange(); r.setStart(...pt(i)); r.setEnd(...pt(i + words.length, true)); const q = [...r.getClientRects()].filter((x) => x.width > 1); const a = q[0], b = q.at(-1); window.__range = r; return [a.left, a.top + a.height / 2, b.right, b.top + b.height / 2]; }, [sel, words]);
      if (!box) throw new Error(`no words «${words}» in ${sel}`);
      if (touch) { await p.evaluate(() => { const g = getSelection(); g.removeAllRanges(); g.addRange(window.__range); }); await wait(900); return; }
      await glide(box[0] + 1, box[1]); await nap(100); await p.mouse.down(); await glide(box[2] - 1, box[3]); await nap(90); await p.mouse.up(); await wait(450);
    },
    box: () => p.locator(".lf-anchored-comment-box leaf-text").filter({ visible: true }).first(),
    /** Writes in the field that has the keyboard and sends it. */
    async send(text, { key = "Enter" } = {}) { await me.type(text); await nap(200); said.push(text); if (touch) { const b = p.locator(".lf-anchored-comment-box .lf-compose-submit, .lf-floating-panel .lf-compose-submit, .lf-floating-panel .lf-fp-send, .lf-options-write button, .lf-option-send").filter({ visible: true }).first(); if (await b.count()) { await me.press(b, { rest: 600 }); return; } note("no Send to press"); await p.evaluate(() => document.activeElement.blur()); await wait(500); return; } await p.keyboard.press(key); await wait(500); },
    async reload() { await p.reload(); await nap(1800); },
    async leave() { films++; await grab(); filming = false; await p.screencast.stop().catch(() => {}); await ctx.close(); filming = true; },
    async comeBack() { await launch(); step = "back"; },
  };
  const traces = [];
  const grab = async () => { const t = await p.evaluate(() => window.sitting.take()).catch(() => null); if (t) traces.push(t); };
  /** Holds the ledger against the log, judges the traces, and keeps only the film of what they name. */
  const end = async () => {
    await grab(); filming = false; await p.screencast.stop().catch(() => {});
    const log = await s.readEvents(), ledger = [];
    const bodies = log.filter((e) => e.author === "user").flatMap((e) => [e.text, ...(e.detail?.words ?? []), e.detail?.text].filter((t) => typeof t === "string" && t));
    for (const t of said) { const n = bodies.filter((b) => b === t).length; if (n !== 1) ledger.push(`«${t}» is in the log ${n} times`); }
    for (const e of log.filter((e) => e.author === 'user' && e.text !== undefined && !seeded.has(e.id))) { const b = e.text; if (!said.includes(b) && !before) ledger.push(`«${b}» was sent and never written so`); }
    const found = traces.flatMap((t, n) => judge(t.trace).map((f) => ({ ...f, part: n, epoch: t.epoch })));
    const keep = new Set();
    for (const f of found) for (const [d, k] of [[-120, "before"], [60, "then"], [700, "after"]]) { const fr = frames.findLast((x) => x.at <= f.epoch + f.t + d); if (fr) { keep.add(fr.f); (f.film ??= {})[k] = path.basename(fr.f); } }
    if (!process.env.FILM) for (const fr of frames) if (!keep.has(fr.f)) rmSync(fr.f, { force: true });
    const rec = { title, page: name, engine: h.engine, touch, ledger, found, errors: traces.flatMap((t) => t.errors), notes, answers, frames: traces.reduce((a, t) => a + t.frames, 0), perFrame: Math.round((10 * traces.reduce((a, t) => a + t.cost, 0)) / traces.reduce((a, t) => a + t.frames, 1)) / 10, inputs: traces.reduce((a, t) => a + t.trace.filter((e) => /down|click/.test(e.facet)).length, 0), log: log.map((e) => ({ kind: e.kind, author: e.author, verb: e.verb, widget: e.widget, text: e.text, detail: e.detail, thread: e.thread, parent: e.parent, id: e.id, emoji: e.emoji, anchor: e.anchor })) };
    writeFileSync(`${dir}/record.json`, JSON.stringify(rec, null, 1)); writeFileSync(`${dir}/trace.json`, JSON.stringify(traces));
    await ctx.close(); await serve.stopAll(); own.cleanup();
    return rec;
  };
  return { me, end };
}
export const show = (r) => {
  console.log(`\n== ${r.title} ${r.engine}${r.touch ? " touch" : ""}: ${r.frames} frames, ${r.perFrame} ms each, ${r.found.length} findings`);
  for (const l of r.ledger) console.log("  LEDGER", l);
  for (const n of r.notes) if (/WRONG|STUCK|FAILED/.test(String(n.says[0]))) console.log("  ", n.step, "|", ...n.says.map((x) => (typeof x === "string" ? x : JSON.stringify(x))));
  for (const e of r.errors) console.log("  ERROR", e);
  const cut = (v) => (v == null ? String(v) : String(v).slice(0, 110));
  const many = new Map(); for (const f of r.found) { const k = `${f.kind}|${f.step}`; if (many.has(k)) many.get(k).more = (many.get(k).more ?? 0) + 1; else many.set(k, f); }
  for (const f of many.values()) console.log(`  ● ${f.kind} [${f.step}] t=${f.t} since=${f.since} ${cut(f.was)} → ${cut(f.now)}${f.of ? ` of ${cut(f.of)}` : ""}${f.for ? ` for ${f.for}` : ""}${f.more ? ` (and ${f.more} more)` : ""}`);
};
