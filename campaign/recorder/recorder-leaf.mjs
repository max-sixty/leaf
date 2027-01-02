// Uses Leaf's own controls, the ones on every page, and reports the small faults a person
// meets, above all while the agent acts. README-leaf.md says how to run it.
//
//   recorder-leaf.mjs OUT --page=review-a-plan --browser=chromium --route=mouse
//     --states=card,cardtyped --agents=none,here --gestures=hold --only=REGEX --at=3
//
// An act opens a page of its own, puts the person somewhere (STATES), and presses one
// control there, or types, while the agent does one thing (AGENTS) in the middle of it.
import { mkdirSync, readFileSync, writeFileSync, existsSync } from "node:fs";
import path from "node:path";
import { rendered, waitUntilReady } from "../../server/render/readiness.ts";
import { install } from "./recorder-leaf-in_page.mjs";
import { judge } from "./recorder-leaf-judge.mjs";
import { PAGES, revised } from "./recorder-leaf-pages.mjs";
import { launch, leaf } from "./recorder-leaf-serve.mjs";

const args = process.argv.slice(2);
const option = (n, o) => args.find((a) => a.startsWith(`--${n}=`))?.slice(n.length + 3) ?? o;
const OUT = path.resolve(args.find((a) => !a.startsWith("--")) ?? "out");
mkdirSync(OUT, { recursive: true });
const pageName = option("page", "review-a-plan"), browser = option("browser", "chromium"), route = option("route", "mouse");
const touch = route === "touch";
const view = touch ? { width: 390, height: 844 } : { width: 1440, height: 900 };
const only = new RegExp(option("only", "."), "i");
const HOLD = 650;
const P = PAGES[pageName];
const nap = (ms) => new Promise((r) => setTimeout(r, ms));
const SAID = "Is this the whole of it?";

const L = await leaf();
const B = await launch(browser);

async function open(long = false) {
  const s = await L.open(pageName);
  const state = await (await fetch(s.baseUrl.replace(/\/[^/?]*(\?|$)/, "/api/state$1"))).json().catch(() => null);
  const revision = state?.active?.revision ?? s.version;
  const say = async (element, quote, text, title) => {
    const c = await s.postEvent({ kind: "comment", revision, text, ...(element && { anchor: { element, ...(quote && { quote }) } }) });
    await s.appendEvent({ kind: "thread_title", author: "agent", agent: "Codex", thread: c.id, title });
    return c.id;
  };
  const ids = {};
  ids.one = await say(P.on, P.quote, "Can you say why it works this way?", "Why it works this way");
  await s.reply({ parent: ids.one, responds: ids.one }, "Because the other order loses work when a run stops halfway.");
  ids.two = await say(P.near, P.nearQuote, "And this one?", "And this one");
  await s.reply({ parent: ids.two, responds: ids.two }, "This one follows from the first.");
  ids.done = await say(null, null, "Is the title right?", "The title");
  await s.reply({ parent: ids.done, responds: ids.done }, "Yes, I checked it.");
  await s.postEvent({ kind: "resolve", thread: ids.done });
  ids.page = await say(null, null, "Who will look after this once it is out?", "Who looks after it");
  await s.reply({ parent: ids.page, responds: ids.page }, "The team that owns accounts.");
  if (long) for (let i = 1; i <= 12; i++) {
    const own = await s.postEvent({ kind: "reply", revision, parent: ids.one, text: `Question ${i}: what happens in case ${i}?` });
    await s.reply({ parent: own.id, responds: own.id }, `Answer ${i}. In case ${i} the job notes where it stopped and goes on from there the next night, so nothing is done twice and nothing is left behind.`);
  }
  const ctx = await B.newContext({ viewport: view, ...(touch && { hasTouch: true, isMobile: browser !== "firefox", deviceScaleFactor: 1 }) });
  if (browser === "chromium") await ctx.grantPermissions(["clipboard-read", "clipboard-write"]);
  const p = await ctx.newPage();
  p.setDefaultTimeout(8000);
  await p.goto(s.baseUrl, { timeout: 60000 });
  await waitUntilReady(p).catch(() => p.waitForTimeout(1500));
  await p.evaluate(install);
  return { s, p, ctx, ids, close: async () => { await ctx.close(); await s.close(); } };
}

// ---------- where the person is ----------
const settle = async (p, ms = 350) => { await rendered(p).catch(() => {}); await nap(ms); };
const showPassage = (p) => p.evaluate((id) => { document.getElementById(id).scrollIntoView({ block: "center", behavior: "instant" }); }, P.on);
const press = (loc) => (touch ? loc.tap() : loc.click());
const words = (p) => p.evaluate(([id, quote]) => {
  const e = document.getElementById(id);
  const w = document.createTreeWalker(e, 4);
  let all = "", nodes = [];
  for (let n = w.nextNode(); n; n = w.nextNode()) { nodes.push([all.length, n]); all += n.data; }
  const from = Math.max(0, all.search(/\S/)), to = Math.min(all.length, from + 22);
  const pt = (i) => { const [o, n] = nodes.findLast(([o]) => o <= i); return [n, i - o]; };
  const r = document.createRange();
  r.setStart(...pt(from)); r.setEnd(...pt(to));
  const q = [...r.getClientRects()].find((x) => x.width > 20);
  return [q.left, q.top + q.height / 2, q.right];
}, [P.on, P.quote]);
const select = async (p) => {
  await showPassage(p); await settle(p);
  const [l, y, r] = await words(p);
  if (touch) {
    await p.evaluate(([l, y, r]) => { const at = (x) => { const c = document.caretPositionFromPoint?.(x, y); if (c) return [c.offsetNode, c.offset]; const k = document.caretRangeFromPoint(x, y); return [k.startContainer, k.startOffset]; }; const a = at(l + 1), b = at(r - 2); getSelection().setBaseAndExtent(...a, ...b); }, [l, y, r]);
  } else {
    await p.mouse.move(l + 1, y); await p.mouse.down(); await p.mouse.move(r - 2, y, { steps: 6 }); await p.mouse.up();
  }
  await p.locator(".lf-anchored-comment-box").waitFor(); await settle(p);
};
const mark = (p, id) => p.locator(`.lf-margin-marker[aria-label^="Thread"]`);
const openCard = async (p, x) => {
  await showPassage(p); await settle(p);
  if (pageName === "lunch-chat") return;
  // The marker whose row stands nearest the passage.
  const at = await p.evaluate((id) => { const top = document.getElementById(id).getBoundingClientRect().top; const all = [...document.querySelectorAll('.lf-margin-marker[aria-label*="hread"]')].filter((e) => e.checkVisibility()); const e = all.sort((a, b) => Math.abs(a.getBoundingClientRect().top - top) - Math.abs(b.getBoundingClientRect().top - top))[0]; if (!e) return null; const r = e.getBoundingClientRect(); return [r.left + r.width / 2, r.top + r.height / 2]; }, P.on);
  if (!at) throw new Error("no marker");
  if (touch) await p.touchscreen.tap(...at); else if (route === "keys") { await p.evaluate(() => 0); await p.mouse.click(...at); } else await p.mouse.click(...at);
  await p.locator(".lf-margin-preview, .lf-fp-view .lf-thread-reply-box").first().waitFor(); await settle(p);
};
const reply = (p) => p.locator('.lf-thread-reply leaf-text:visible').first();
const typeIn = async (p, loc, said = SAID) => { await press(loc); await settle(p, 100); await p.keyboard.type(said, { delay: 12 }); await settle(p); };
const panel = async (p, tab) => {
  await press(p.locator(".lf-fp-icon")); await settle(p);
  if (tab) { await press(p.locator(".lf-fp-filters button", { hasText: tab })); await settle(p); }
};
const CARD = ".lf-margin-preview", PANEL = ".lf-floating-panel", BOX = ".lf-anchored-comment-box";
const STATES = {
  rest: { scope: `${PANEL}, .lf-margin-projection, main .lf-ui`, go: async (p) => { await showPassage(p); await settle(p); } },
  selection: { scope: `${BOX}`, go: select },
  seltyped: { scope: `${BOX}`, types: true, go: async (p) => { await select(p); await typeIn(p, p.locator(`${BOX} leaf-text`)); } },
  pagetyped: { scope: `${PANEL}`, types: true, go: async (p) => { await showPassage(p); await settle(p); if (touch) await press(p.locator(".lf-fp-icon")); else await p.keyboard.press("c"); await settle(p); await typeIn(p, p.locator(`${PANEL} leaf-text:visible`).first()); } },
  element: { scope: `${BOX}`, types: true, go: async (p) => { await showPassage(p); await settle(p); await p.keyboard.press("s"); await settle(p); const hint = await p.evaluate((id) => { const top = document.getElementById(id).getBoundingClientRect().top; return [...document.querySelectorAll(".lf-select-mode-hints .lf-key-badge, .lf-select-mode-hints kbd, .lf-select-mode-hints *")].filter((e) => !e.children.length && e.textContent.trim()).sort((a, b) => Math.abs(a.getBoundingClientRect().top - top) - Math.abs(b.getBoundingClientRect().top - top))[0]?.textContent.trim(); }, P.on); for (const k of hint ?? "") await p.keyboard.press(k); await settle(p); await p.keyboard.press("c"); await settle(p); await p.keyboard.type(SAID, { delay: 12 }); await settle(p); } },
  card: { scope: CARD, go: openCard },
  cardtyped: { scope: CARD, types: true, go: async (p) => { await openCard(p); await typeIn(p, reply(p)); } },
  edit: { scope: CARD, types: true, go: async (p) => { await openCard(p); await press(p.locator(`${CARD} .lf-msg-edit`).first()); await settle(p); await p.keyboard.type(" More words.", { delay: 12 }); await settle(p); } },
  react: { scope: CARD, go: async (p) => { await openCard(p); await press(p.locator(`${CARD} .lf-react-trigger`).first()); await settle(p); } },
  threads: { scope: PANEL, go: async (p) => { await panel(p, "Threads"); } },
  questions: { scope: PANEL, go: async (p) => { await panel(p, "Questions"); } },
  tasks: { scope: PANEL, go: async (p) => { await panel(p, "Tasks"); } },
  menu: { scope: PANEL, go: async (p) => { await panel(p, "Menu"); } },
  versions: { scope: PANEL, go: async (p) => { await panel(p, "Menu"); await press(p.locator(`${PANEL} button:visible`, { hasText: "Versions" }).first()); await settle(p); } },
  search: { scope: PANEL, types: true, go: async (p) => { await panel(p, "Threads"); await press(p.locator(`${PANEL} [aria-label="Find a thread or message"]`)); await settle(p); await p.keyboard.type("works", { delay: 12 }); await settle(p); } },
  panelthread: { scope: PANEL, go: async (p) => { await panel(p, "Threads"); await press(p.locator(".lf-fp-thread", { hasText: "Who looks after" })); await settle(p, 600); } },
  long: { scope: CARD, long: true, go: openCard },
  longtyped: { scope: CARD, long: true, types: true, go: async (p) => { await openCard(p); await typeIn(p, reply(p)); } },
  longpanel: { scope: PANEL, long: true, types: true, go: async (p) => { await openCard(p); await press(p.locator(`${CARD} .lf-margin-preview-expand`)); await settle(p, 600); await typeIn(p, p.locator(`${PANEL} .lf-thread-reply leaf-text:visible`).first()); } },
  paneltyped: { scope: PANEL, types: true, go: async (p) => { await STATES.panelthread.go(p); await typeIn(p, p.locator(`${PANEL} .lf-thread-reply leaf-text:visible`).first()); } },
  resolved: { scope: PANEL, go: async (p) => { await panel(p, "Threads"); await press(p.locator(".lf-fp-settled")); await settle(p); await press(p.locator(".lf-fp-thread", { hasText: "The title" })); await settle(p); } },
  help: { scope: "dialog", go: async (p) => { await p.keyboard.press("?"); await settle(p); } },
  map: { scope: "dialog", go: async (p) => { await p.keyboard.press("g"); await p.keyboard.press("Shift+P"); await settle(p); } },
  walk: { scope: `${PANEL}, main lf-group`, go: async (p) => { await p.keyboard.press("q"); await settle(p, 800); } },
};

// ---------- what the agent does in the middle ----------
const revise = (x, how) => { const f = path.join(x.s.pageDir, "index.html"); writeFileSync(f, revised(readFileSync(f, "utf8"), P, how)); return fetch(x.s.baseUrl.replace(/\/[^/?]*(\?|$)/, "/api/state$1")).then((r) => r.json()).then((j) => { if (j.source_error) throw new Error(JSON.stringify(j.source_error)); }); };
const AGENTS = {
  none: null,
  here: (x, st) => { const id = /^(panelthread|paneltyped)$/.test(st) ? x.ids.page : st === "resolved" ? x.ids.done : x.ids.one; return x.s.reply({ parent: id }, "One more thing about this: the order also matters when two runs start at once, so I kept a lock around both steps and wrote a test for it."); },
  other: (x) => x.s.reply({ parent: x.ids.two }, "I have checked this one again, and it holds for both."),
  above: (x) => revise(x, "above"),
  rewrite: (x) => revise(x, "rewrite"),
  remove: (x) => revise(x, "remove"),
  twice: async (x) => { await revise(x, "above"); await nap(350); await revise(x, "near"); },
  both: async (x, st) => { await revise(x, "above"); await AGENTS.here(x, st); },
};

// ---------- the hand ----------
async function hand(x) {
  const { p } = x;
  if (!touch) return { down: (a) => p.mouse.down(), move: (a) => p.mouse.move(...a), up: () => p.mouse.up(), holds: true };
  if (browser !== "chromium") { let at; return { holds: false, down: async (a) => (at = a), move: async () => {}, up: () => p.touchscreen.tap(...at) }; }
  const cdp = await p.context().newCDPSession(p);
  const send = (type, a) => cdp.send("Input.dispatchTouchEvent", { type, touchPoints: a ? [{ x: a[0], y: a[1] }] : [] });
  return { holds: true, down: (a) => send("touchStart", a), move: (a) => send("touchMove", a), up: () => send("touchEnd") };
}
const film = async (p) => {
  if (option("film", "") === "none") return { cut() {}, frames: () => [], stop: async () => {} };
  let frames = [];
  await p.screencast.start({ onFrame: ({ data, timestamp }) => void frames.push({ at: timestamp, data }), size: view, quality: 75, fps: 60 });
  return { cut: () => (frames = frames.slice(-1)), frames: () => frames, stop: () => p.screencast.stop().catch(() => {}) };
};
const userLog = (all) => all.filter((e) => e.author === "user").map((e) => `${e.kind}${e.text ? ` ${String(e.text).slice(0, 40)}` : ""}${e.emoji ? ` ${e.emoji}` : ""}`);

const acts = [];
/** Run each, `--at` at a time. */
async function pool(todo) {
  const out = [];
  todo = todo.map((job) => () => job().catch((e) => console.log("LOST", String(e.message).slice(0, 200))));
  const rest = todo.map((job, i) => [job, i]);
  await Promise.all(Array.from({ length: Number(option("at", 3)) }, async () => { for (let n = rest.shift(); n; n = rest.shift()) out[n[1]] = await n[0](); }));
  return out;
}
async function one({ state, key, name, gesture, agent }) {
  const began = Date.now();
  const x = await open(STATES[state].long);
  const { p } = x;
  const out = { state, name, key, gesture, agent, found: [] };
  let camera;
  try {
    const st = STATES[state];
    await st.go(p, x);
    const had = userLog(await x.s.readEvents());
    const call = (fn, ...a) => p.evaluate(([fn, a]) => window.faults[fn](...a), [fn, a]);
    camera = await film(p);
    const typing = gesture === "type";
    let spot = null;
    const h = await hand(x);
    if (!typing && gesture !== "watch") {
      const ctl = (await call("list", st.scope)).find((c) => c.kind === key);
      if (!ctl) throw new Error(`no control ${key}`);
      spot = ctl.at; out.control = { face: ctl.face, region: ctl.region, name: ctl.name };
      await call("aim", ctl.key);
      if (route === "keys") {
        const focused = async () => p.evaluate((k) => window.faults.aimFocus()?.key === k, ctl.key);
        let ok = await focused();
        // One Tab, then back through what stands before, then on: what holds the person's
        // place closes when they Tab out of it, so the shorter way is tried first.
        const tab = browser === "webkit" ? "Alt+Tab" : "Tab";
        for (const k of [tab, ...Array(14).fill(`Shift+${tab}`), ...Array(30).fill(tab)]) { if (ok) break; await p.keyboard.press(k); ok = await focused(); }
        if (!ok) { out.untabbable = true; await p.evaluate((k) => window.faults.find(k)?.focus(), ctl.key); }
        await call("aim", ctl.key);
      }
    } else if (gesture === "watch" && route === "mouse") await call("aimFocus");
    await call("begin"); await nap(60); camera.cut();
    await call("mark", "go");
    const act = async () => { await call("mark", "agent"); await AGENTS[agent](x, state); };
    if (typing) {
      // One letter at a time over the agent's act, as a person types.
      const more = " And what if it stops twice?";
      const was = await p.evaluate(() => document.activeElement?.value ?? "");
      out.was = was;
      let job = null;
      for (const [i, ch] of [...more].entries()) { if (i === 6 && AGENTS[agent]) job = act(); await p.keyboard.type(ch); await nap(70); }
      await job; await call("quiet", 500, 2500);
      out.typed = was + more;
    } else if (gesture === "watch") {
      if (AGENTS[agent]) await act();
      await nap(500); await call("quiet", 500, 2500);
    } else if (route === "keys") {
      const k = gesture === "enter" ? "Enter" : "Space";
      await p.keyboard.down(k); await call("mark", "down"); await nap(130);
      if (AGENTS[agent]) { await act(); await nap(700); } else if (gesture === "hold") await nap(HOLD - 130);
      await call("mark", "up"); await p.keyboard.up(k);
      await nap(80); await call("quiet", 400, 2000);
    } else {
      if (!touch) { await p.mouse.move(spot[0] - 3, spot[1]); await p.mouse.move(...spot); await nap(750); }
      if (gesture === "rest") { if (AGENTS[agent]) await act(); await nap(500); }
      await call("mark", "down"); await h.down(spot); await nap(gesture === "rest" ? 60 : 150);
      if (gesture === "rest") {} else if (AGENTS[agent]) { await act(); await nap(750); } else await nap(HOLD - 150);
      if (gesture === "off") { await h.move([spot[0] - 60, spot[1] - 70]); await nap(120); }
      await call("mark", "up"); await h.up();
      if (gesture === "twice") { await nap(90); await h.down(spot); await nap(40); await h.up(); }
      await nap(80); await call("quiet", 400, 2000);
      if (!touch) { await call("mark", "leave"); await p.mouse.move(view.width - 4, 4); await nap(250); await call("quiet", 200, 600); }
    }
    const rec = await call("end");
    await nap(60);
    out.found = judge(rec, { press: !typing && gesture !== "watch", off: gesture === "off", route, typing: typing ? out.typed : null });
    out.log = userLog(await x.s.readEvents()).slice(had.length);
    out.end = Object.fromEntries(Object.entries(rec.facts).map(([k, v]) => [k, v.at(-1)[1]]));
    out.start = Object.fromEntries(Object.entries(rec.facts).map(([k, v]) => [k, v[0][1]]));
    Object.assign(out, { marks: rec.marks, events: rec.events.filter((e) => /click|cancel|context/.test(e[1])), frames: rec.frames, worst: rec.worst, perFrame: Math.round((10 * rec.ms) / rec.frames) / 10, watched: rec.watched });
    if (option("film", "") !== "none" && (out.found.length || option("film", ""))) await strip(out, rec, camera.frames());
    // Undo right after, by its key, where the act wrote something.
    if (option("undo", "") && out.log.length && route !== "touch") {
      await call("begin"); await nap(60); await call("mark", "go");
      if (route === "mouse") await nap(50);
      await call("mark", "down"); await p.keyboard.press("Control+z"); await call("mark", "up");
      await nap(200); await call("quiet", 500, 2500);
      const u = await call("end");
      out.undo = { log: userLog(await x.s.readEvents()).slice(had.length + out.log.length), end: Object.fromEntries(Object.entries(u.facts).map(([k, v]) => [k, v.at(-1)[1]])), found: judge(u, { press: false, route }) };
    }
    // Where the next key finds the person: what Tab reaches, and how far the page goes for it.
    if (option("next", "") && !touch) {
      const look = () => p.evaluate(() => { const a = window.faults.aimFocus(); const e = a?.key ? window.faults.find(a.key) : null; const r = e?.getBoundingClientRect(); return { on: a ? `${a.region} «${a.name}»` : "body", tag: a?.tag, y: r ? Math.round(r.top) : null, h: innerHeight, scroll: Math.round(scrollY) }; });
      const from = await look();
      await p.keyboard.press(browser === "webkit" ? "Alt+Tab" : "Tab"); await nap(350);
      out.next = { from, tab: await look() };
    }
  } catch (error) { out.error = String(error.message ?? error).slice(0, 300); if (/window|closed/.test(out.error)) out.error += " !"; await p.screenshot({ path: path.join(OUT, `${tagOf(out)}.error.png`) }).catch(() => {}); }
  await camera?.stop();
  await x.close().catch(() => {});
  out.took = Date.now() - began;
  acts.push(out);
  const brief = out.found.map((f) => `${f.sure ? "●" : "○"}${f.kind}`).join(" ");
  console.log(`${Math.round(out.took / 100) / 10}s ${browser} ${route} ${state} «${(name ?? "").slice(0, 30)}» ${gesture}/${agent} → ${out.error ? `ERROR ${out.error}` : `${brief} [${out.log.join("; ")}]`}`);
}
const tagOf = (o) => [pageName, browser, route, o.state, (o.key ?? "").split(" ").slice(1).join("_").replace(/[^\w#-]+/g, "").slice(0, 36), o.gesture, o.agent].join(".").replace(/#/g, "N");
/** The film of an act with findings, a frame at each finding's turn. */
async function strip(out, rec, frames) {
  const at = (t) => frames.findLast((f) => f.at <= rec.epoch + t) ?? frames[0];
  const m = (n) => rec.marks.find(([, x]) => x === n)?.[0];
  const times = [["start", 0], ["down", (m("down") ?? 0) + 60], ["agent", m("agent")], ["before up", (m("up") ?? 0) - 10], ["after up", (m("up") ?? 0) + 200], ["end", rec.ended]];
  for (const f of out.found.slice(0, 6)) { times.push([`${f.kind} from`, f.from + 20]); if (/return/.test(f.kind)) times.push([`${f.kind} back`, f.until + 30]); }
  const picks = times.filter(([, t]) => t > -1 && Number.isFinite(t)).sort((a, b) => a[1] - b[1]);
  const dir = path.join(OUT, "film", tagOf(out));
  mkdirSync(dir, { recursive: true });
  const names = [];
  let lastData = null;
  for (const [says, t] of picks) { const f = at(t); if (!f || f.data === lastData) { if (names.length) names[names.length - 1].says += ` / ${says}`; continue; } lastData = f.data; const name = `${String(Math.round(t)).padStart(5, "0")}.jpg`; writeFileSync(path.join(dir, name), f.data); names.push({ name, says: `${says} ${Math.round(t)}` }); }
  if (option("film", "") === "all") for (const f of frames) writeFileSync(path.join(dir, `f${String(Math.round(f.at - rec.epoch)).padStart(5, "0")}.jpg`), f.data);
  out.film = names;
}

// ---------- a scene of one's own ----------
// --scene=FILE runs each function it exports as a scene, with the parts above: it puts the
// person somewhere, then calls x.rec(async (mark) => ...) for what the recorder should watch.
if (option("scene", "")) {
  const where = (p) => p.evaluate(() => { const a = window.faults.aimFocus(); const d = document.activeElement; return { focus: a ? `${a.region} «${a.name}»` : "body", value: d?.value, caret: d?.selectionStart, scroll: Math.round(scrollY), open: [...document.querySelectorAll(".lf-margin-preview,.lf-anchored-comment-box,.lf-floating-panel[data-lf-open],dialog[open]")].filter((e) => e.checkVisibility()).map((e) => `${e.className.split(" ")[0]}:${e.dataset.lfOpen ?? ""}`).join(" ") }; });
  const parts = { STATES, AGENTS, press, settle, nap, hand, panel, openCard, select, typeIn, reply, showPassage, revise, where, browser, route, touch, P, CARD, PANEL, BOX };
  const scenes = Object.entries(await import(path.resolve(option("scene", "")))).filter(([n]) => only.test(n));
  const run = (name, scene) => async () => {
    const x = await open(/^long/.test(name));
    const out = { state: name, name: "", key: "", gesture: "scene", agent: "", found: [] };
    const call = (fn, ...a) => (x.on ?? x.p).evaluate(([fn, a]) => window.faults[fn](...a), [fn, a]);
    const camera = await film(x.p);
    x.say = (...a) => { (out.says ??= []).push(a); };
    x.snap = (n) => x.p.screenshot({ path: path.join(OUT, `${name}-${n}.${browser}.${route}.png`) });
    x.install = () => (x.on ?? x.p).evaluate(install);
    x.log = async () => userLog(await x.s.readEvents());
    x.rec = async (fn, { press: presses = false, aim = null } = {}) => {
      if (aim) await call("aim", aim); camera.cut();
      await call("begin"); await call("mark", "go");
      await fn((n) => call("mark", n));
      await call("quiet", 500, 3000);
      const rec = await call("end");
      const found = judge(rec, { press: presses, route });
      const one = { ...out, state: out.state, found, start: Object.fromEntries(Object.entries(rec.facts).map(([k, v]) => [k, v[0][1]])), end: Object.fromEntries(Object.entries(rec.facts).map(([k, v]) => [k, v.at(-1)[1]])), facts: rec.facts, marks: rec.marks };
      const dir = path.join(OUT, "film", tagOf({ ...out, agent: String(x.nth = (x.nth ?? 0) + 1) })); mkdirSync(dir, { recursive: true });
      for (const f of camera.frames()) writeFileSync(path.join(dir, `f${String(Math.max(0, Math.round(f.at - rec.epoch))).padStart(5, "0")}.jpg`), f.data);
      (out.recs ??= []).push({ found, start: one.start, end: one.end, marks: rec.marks }); out.found.push(...found);
      return { ...rec, found, start: one.start, end: one.end };
    };
    try { await scene(x.p, x, parts); } catch (e) { out.error = String(e.message).slice(0, 300); await x.snap("error").catch(() => {}); }
    await camera.stop(); await x.close();
    acts.push(out);
    console.log(JSON.stringify({ scene: name, browser, error: out.error, says: out.says, found: out.found.filter((f) => !/paint|fade/.test(f.kind)).map((f) => [f.kind, f.from, f.until, f.by ?? f.became ?? f.of?.[0]?.key?.split(">").slice(-1)[0], f.was ?? f.of?.[0]?.was, f.of?.[0]?.became]) }));
  };
  await pool(scenes.map(([n, f]) => run(n, f)));
  writeFileSync(path.join(OUT, `${pageName}.${browser}.${route}.${option("name", "scenes")}.json`), `${JSON.stringify({ page: pageName, browser, route, size: view, acts }, null, 1)}\n`);
  await B.close(); await L.close(); process.exit(0);
}

// ---------- which acts ----------
const states = option("states", Object.keys(STATES).join()).split(",");
const agents = option("agents", "none").split(",");
const gestures = option("gestures", "hold").split(",");
const plans = await pool(states.map((state) => async () => {
  const jobs = [];
  const typed = gestures.filter((g) => g === "type" || g === "watch");
  for (const g of typed) if (g === "watch" || STATES[state].types) for (const agent of agents) jobs.push({ state, key: "", name: g, gesture: g, agent });
  const pressing = gestures.filter((g) => !typed.includes(g));
  if (!pressing.length) return jobs;
  const x = await open(STATES[state].long);
  try {
    await STATES[state].go(x.p, x);
    const all = (await x.p.evaluate((s) => window.faults.list(s), STATES[state].scope)).filter((c) => only.test(c.kind) && !(c.href && !c.href.startsWith("#")));
    for (const c of all) for (const gesture of pressing) for (const agent of agents) jobs.push({ state, key: c.kind, name: c.name, gesture, agent });
    if (option("list", "")) console.log(state, all.map((c) => c.kind));
  } catch (e) { console.log(`SETUP ${state}: ${String(e.message).slice(0, 200)}`); await x.p.screenshot({ path: path.join(OUT, `setup-${pageName}-${browser}-${route}-${state}.png`) }).catch(() => {}); }
  await x.close();
  return jobs;
}));
const jobs = plans.flat().filter(Boolean);
const tag = option("tag", [pageName, browser, route, option("name", "run")].join("."));
if (!option("list", "")) {
  console.log(`${jobs.length} acts`);
  await pool(jobs.map((j) => () => one(j)));
  writeFileSync(path.join(OUT, `${tag}.json`), `${JSON.stringify({ page: pageName, browser, route, size: view, acts }, null, 1)}\n`);
}
await B.close();
await L.close();
process.exit(0);
