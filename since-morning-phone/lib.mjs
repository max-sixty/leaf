// Drives one example on one version of Leaf as a person with an iPhone would.
import { createRequire } from "node:module";
import { spawn } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
const ROOT = process.env.LEAFS ?? path.resolve(import.meta.dirname, "..");
const require = createRequire(`${ROOT}/new/package.json`);
const { webkit, devices } = require("playwright-core");
export const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// The keyboard: covers the foot of the window while a text field has focus.
const KEYBOARD = (tall) => `(() => {
  const P = VisualViewport.prototype, g = Object.getOwnPropertyDescriptor(P, "height").get;
  let covered = 0;
  Object.defineProperty(P, "height", { get() { return g.call(this) - covered; } });
  const cover = (h) => { if (h === covered) return; covered = h; visualViewport.dispatchEvent(new Event("resize")); };
  window.__covered = () => covered;
  const deep = () => { let a = document.activeElement; while (a?.shadowRoot?.activeElement) a = a.shadowRoot.activeElement; return a; };
  const types = (a) => !!a && (a.localName === "leaf-text" || a.localName === "textarea" || a.isContentEditable ||
    (a.localName === "input" && !/^(checkbox|radio|range|button|submit|color|file)$/.test(a.type)));
  let since = 0, was = 0; setInterval(() => { const want = types(deep()) ? (innerWidth > innerHeight ? 160 : 290) : 0; if (want !== was) { was = want; since = performance.now(); } if (want !== covered && performance.now() - since > 250) cover(want); }, 50);
})();`;

const PROBE = `(() => {
  const name = (e) => !e ? null : e.localName + (e.id ? "#" + e.id : "") +
    (e.getAttribute?.("aria-label") ? "[" + e.getAttribute("aria-label").replace(/\\d+[smhd]? ago|just now/g, "T").slice(0, 60) + "]" : "") +
    (e.getAttribute?.("name") ? "(" + e.getAttribute("name") + ")" : "") +
    (typeof e.className === "string" && e.className ? "." + e.className.trim().split(/\\s+/).filter(c => c.startsWith("lf-")).slice(0, 2).join(".") : "");
  const deep = () => { let a = document.activeElement; while (a?.shadowRoot?.activeElement) a = a.shadowRoot.activeElement; return a; };
  const box = (e) => { const r = e.getBoundingClientRect(); return [r.left, r.top, r.width, r.height].map(v => Math.round(v * 10) / 10); };
  window.__name = name;
  window.__probe = () => {
    const a = deep(), H = visualViewport.height, W = innerWidth, parts = [];
    const roots = [document];
    for (const root of roots) for (const e of root.querySelectorAll("*")) {
      if (e.shadowRoot) roots.push(e.shadowRoot);
      const words = [...e.childNodes].some(n => n.nodeType === 3 && n.data.trim());
      const act = e.matches("button,a[href],input,textarea,select,leaf-text,[role=button],[role=option],[role=tab],[role=radio],[role=checkbox],summary,[contenteditable=true]");
      const lf = /^lf-/.test(e.localName) || e.matches(".lf-floating-panel,.lf-fp-view,.lf-anchored-comment-box,[role=dialog],[popover]");
      if (!words && !act && !lf) continue;
      if (!e.checkVisibility({ opacityProperty: true, visibilityProperty: true })) continue;
      const b = box(e); if (b[2] < 2 || b[3] < 2) continue;
      if (b[1] > H + 0 || b[1] + b[3] < 0 || b[0] > W || b[0] + b[2] < 0) continue;
      let hid = null;
      if (act) {
        const x = b[0] + b[2] / 2, y = b[1] + b[3] / 2;
        if (y > 0 && y < H && x > 0 && x < W) {
          let hit = (e.getRootNode().elementFromPoint ? e.getRootNode() : document).elementFromPoint(x, y);
          if (hit && !e.contains(hit) && !hit.contains(e) && !(hit.shadowRoot?.contains(e)) && !hit.closest?.("label")) hid = name(hit);
        } else hid = "offscreen";
      }
      const t = (words ? [...e.childNodes].filter(n => n.nodeType === 3).map(n => n.data).join(" ") : "").replace(/\\s+/g, " ").trim().slice(0, 40);
      parts.push({ n: name(e) + (t ? " '" + t + "'" : ""), b, ...(hid ? { hid } : {}), ...(e.localName === "leaf-text" || e.localName === "textarea" || e.localName === "input" ? { v: e.value } : {}) });
    }
    return { focus: name(a), focusBox: a && a !== document.body ? box(a) : null, value: a?.value ?? null,
      y: Math.round(scrollY), h: H, wide: document.documentElement.scrollWidth, sel: String(getSelection()).slice(0, 80),
      panel: document.querySelector(".lf-floating-panel")?.dataset.lfOpen ?? null, parts };
  };
  // Every frame, where the watched things stand; only changes are kept.
  window.__watch = () => {
    const seen = new Map(); const log = []; const t0 = performance.now(); let on = true;
    const H = innerHeight; const mid = [];
    for (const f of [0.15, 0.3, 0.5, 0.7]) { const e = document.elementFromPoint(innerWidth / 2, H * f); if (e && e !== document.body && e !== document.documentElement) mid.push(["at" + f, e]); }
    const f0 = deep(); if (f0 && f0 !== document.body) mid.push(["focus", f0]);
    const panel = document.querySelector(".lf-floating-panel"); if (panel) mid.push(["panel", panel]);
    const tick = () => { if (!on) return; const t = Math.round(performance.now() - t0);
      const all = [...mid]; const f = document.querySelector(".lf-fp-field leaf-text"); if (f) all.push(["field", f]);
      const c = document.querySelector(".lf-anchored-comment-box"); if (c) all.push(["cbox", c]);
      const m = document.querySelector("#lf-margin-preview"); if (m) all.push(["card", m]);
      for (const [k, e] of all) { const v = e.isConnected ? box(e).map(Math.round).join(",") : "gone"; if (seen.get(k) !== v) { seen.set(k, v); log.push([t, k, v, k.startsWith("at") ? name(e) : ""]); } }
      requestAnimationFrame(tick); };
    tick(); return () => { on = false; return log; };
  };
})();`;

export async function preview(version, example, slot) {
  const dir = `${ROOT}/${version}`, root = `${ROOT}/pv/${slot}`;
  fs.mkdirSync(root, { recursive: true });
  const p = spawn("uv", ["run", "--frozen", "leaf-dev", "preview", ...(example.includes("/") ? ["--source", example] : [example])], {
    cwd: dir, env: { ...process.env, LEAF_PREVIEWS_ROOT: root, PATH: `${ROOT}/bun/node_modules/.bin:${process.env.PATH}` }, stdio: ["ignore", "pipe", "pipe"] });
  let out = "";
  const url = await new Promise((ok, no) => {
    const hear = (d) => { out += d; const m = /http:\/\/\S+/.exec(out); if (m) ok(m[0]); };
    p.stdout.on("data", hear); p.stderr.on("data", hear);
    p.on("exit", (c) => no(new Error(`preview ended ${c}: ${out.slice(-600)}`)));
    setTimeout(() => no(new Error("no preview: " + out.slice(-600))), 60000);
  });
  const name = path.basename(example, ".html");
  const find = () => { for (const d of fs.readdirSync(root)) if (fs.existsSync(`${root}/${d}/index.html`)) return `${root}/${d}`; };
  return { url, dir: find(), stop: () => new Promise((r) => { p.removeAllListeners("exit"); p.on("exit", r); p.kill("SIGTERM"); }) };
}

export class Phone {
  steps = []; errors = [];
  constructor(o) { Object.assign(this, o); }
  static async open(version, example, side, out, { keyboard = true, hash = "" } = {}) {
    const slot = `${path.basename(out)}-${process.pid}-${Math.random().toString(36).slice(2, 7)}`;
    const served = await preview(version, example, `${version}-${slot}`);
    const browser = await webkit.launch({ env: { ...process.env, ...(fs.existsSync(`${ROOT}/fonts.conf`) ? { FONTCONFIG_FILE: `${ROOT}/fonts.conf` } : {}) } });
    const ctx = await browser.newContext({ ...devices[side === "side" ? "iPhone 14 landscape" : "iPhone 14"], deviceScaleFactor: Number(process.env.DSF ?? 1) });
    if (keyboard) await ctx.addInitScript(KEYBOARD(side === "side" ? 160 : 290));
    await ctx.addInitScript(PROBE);
    const page = await ctx.newPage(); page.setDefaultTimeout(5000);
    fs.mkdirSync(out, { recursive: true });
    const me = new Phone({ served, browser, ctx, page, out, version, side });
    page.on("pageerror", (e) => me.errors.push("pageerror " + e.message));
    page.on("console", (m) => m.type() === "error" && me.errors.push("console " + m.text().slice(0, 300)));
    page.on("dialog", (d) => { me.errors.push("dialog " + d.message()); d.accept(); });
    await page.goto(served.url.replace(/#.*/, "") + hash, { waitUntil: "load", timeout: 30000 });
    await me.rest();
    await me.look("open");
    return me;
  }
  events() { const f = `${this.served.dir}/events.jsonl`; return fs.existsSync(f) ? fs.readFileSync(f, "utf8").trim().split("\n").filter(Boolean).map((l) => JSON.parse(l)) : []; }
  async look(label, extra = {}) {
    const s = await this.page.evaluate(() => window.__probe()).catch((e) => ({ fail: e.message, parts: [] }));
    const n = String(this.steps.length).padStart(2, "0");
    await this.page.screenshot({ path: `${this.out}/${n}.png` }).catch(() => {});
    const events = this.events(); const fresh = events.slice(this.seen ?? 0); this.seen = events.length;
    this.steps.push({ label, ...extra, ...s, events: fresh, errors: this.errors.splice(0) });
    return s;
  }
  /** Do something and record what each frame showed for `ms` after it. */
  async act(label, does, ms = 900) {
    const w = await this.page.evaluateHandle(() => window.__watch()).catch(() => null);
    let fail = null;
    try { await does(this.page); } catch (e) { fail = e.message.split("\n")[0].slice(0, 200) + " " + [...new Set(e.message.split("\n").slice(2).map((l) => l.replace(/^[\s\d×-]*/, "").slice(0, 160)).filter((l) => /intercepts|not visible|outside|stable|resolved|enabled|detached/.test(l)))].slice(0, 3).join(" / "); }
    await sleep(ms);
    const moves = w ? await w.evaluate((stop) => stop()).catch(() => null) : null;
    return this.look(label, { fail, moves });
  }
  loc(s) { return typeof s === "string" ? this.page.locator(s).first() : s; }
  tap(s, label = `tap ${s}`, ms) { return this.act(label, () => this.loc(s).tap({ timeout: 4000 }), ms); }
  tapAt(x, y, label = `tap ${x},${y}`, ms) { return this.act(label, () => this.page.touchscreen.tap(x, y), ms); }
  type(words, label = `type ${words.slice(0, 20)}`, ms = 500) { return this.act(label, () => this.page.keyboard.type(words, { delay: 12 }), ms); }
  key(k, ms) { return this.act(`key ${k}`, () => this.page.keyboard.press(k), ms); }
  /** Hold a finger on words until the phone selects them. WebKit's driver has no long press, so the selection is made as the phone's own would be. */
  hold(sel, from = 0, to = 12) {
    return this.act(`hold ${sel}`, async (p) => { await this.loc(sel).scrollIntoViewIfNeeded(); await this.loc(sel).evaluate((el, [a, b]) => { document.activeElement?.blur?.(); // the phone drops the keyboard as a finger holds words outside the field
     
      const w = document.createTreeWalker(el, 4, (n) => n.data.trim().length > b - a ? 1 : 3); const n = w.nextNode() ?? el.firstChild;
      const s = n.data.length - n.data.trimStart().length; getSelection().setBaseAndExtent(n, s + a, n, Math.min(n.data.length, s + b)); }, [from, to]); });
  }
  /** A new version of the page arrives. */
  revise(change, label = "a new version arrives", ms = 2500) {
    return this.act(label, async () => { const f = `${this.served.dir}/index.html`; const was = fs.readFileSync(f, "utf8"); const next = change(was);
      if (next === was) throw new Error("revision changed nothing"); fs.writeFileSync(f, next);
      const u = new URL(this.served.url); u.hash = ""; const st = new URL("api/state", u); st.searchParams.set("t", u.searchParams.get("t")); const r = await (await fetch(st)).json(); if (r.source_error) throw new Error(r.source_error); }, ms);
  }
  leaf(...args) { return new Promise((ok, no) => { const p = spawn(`${ROOT}/${this.version}/bin/leaf`, args, { env: { ...process.env, PATH: `${ROOT}/bun/node_modules/.bin:${process.env.PATH}` } }); let o = ""; p.stdout.on("data", (d) => (o += d)); p.stderr.on("data", (d) => (o += d)); p.on("exit", (c) => (c ? no(new Error(o.slice(-500))) : ok(o))); }); }
  agent(id, words, label = "the agent replies") { return this.act(label, () => this.leaf("thread", "reply", this.served.dir, id ?? this.events().findLast((e) => e.kind === "comment" || e.kind === "reply").id, "--text", words), 1500); }
  reload(label = "reload") { return this.act(label, async (p) => { await p.reload({ waitUntil: "load", timeout: 30000 }); await this.rest(); }, 300); }
  /** Until focus, the panel and the scroll have stood still for 1.2 s, as someone waits for a page to come back. */
  async rest() { let last = "", since = Date.now(); const from = since; await sleep(1500); while (Date.now() - from < 12000) { const now = await this.page.evaluate(() => [document.activeElement?.localName, document.querySelector(".lf-floating-panel")?.dataset.lfOpen, Math.round(scrollY), window.__covered?.()].join()).catch(() => ""); if (now !== last) { last = now; since = Date.now(); } else if (Date.now() - since > 1200) return; await sleep(150); } }
  turn(side) { return this.act(`turn the phone ${side}`, (p) => p.setViewportSize(side === "side" ? { width: 750, height: 340 } : { width: 390, height: 664 }), 1500); }
  wait(ms, label = `wait ${ms / 1000} s`) { return this.act(label, async () => {}, ms); }
  /** Through the Leaf menu, as someone with no keyboard does. */
  async menu(...rows) { await this.act("leaf icon", async (q) => { if (!(await q.locator(".lf-floating-panel").getAttribute("data-lf-open"))) await q.locator(".lf-fp-icon").filter({ visible: true }).first().tap(); }, 900);
    await this.act("Menu", async (q) => { await q.locator(".lf-fp-controls button", { hasText: "Menu" }).filter({ visible: true }).first().tap({ timeout: 3000 }); }, 900);
    for (const n of rows) await this.act(`menu: ${n}`, async (q) => { await q.locator(".lf-floating-panel button, .lf-floating-panel [role=menuitem], .lf-floating-panel a").filter({ hasText: n, visible: true }).first().tap({ timeout: 3000 }); }, 1200); }
  async done() { fs.writeFileSync(`${this.out}/steps.json`, JSON.stringify(this.steps)); await this.browser.close().catch(() => {}); await this.served.stop(); }
}
