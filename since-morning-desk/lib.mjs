// Runs one person's journey on two versions of Leaf in Firefox, and compares them after each act.
// WT is a folder that holds the worktrees `old` (9798e78019) and `new` (main), each set up, `out/`, and in
// `tpl/<old|new>/<example>` a copy of each example's folder from `.tmp/previews/` after `leaf-dev preview EXAMPLE`.
// A worktree of any other name is served the pages of `tpl/new`. BUN names a Bun 1.5 where `bun` isn't one.
import { createRequire } from "node:module";
import { fork, spawn } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
export const WT = process.env.WT;
const OUT = process.env.OUT || `${WT}/out`;
const require = createRequire(`${WT}/new/package.json`);
const { firefox } = require("playwright");
const store = `${WT}/new/node_modules/.pnpm`;
const sharp = createRequire(`${store}/${fs.readdirSync(store).find((d) => d.startsWith("sharp@"))}/node_modules/sharp/package.json`)("sharp");
const PERSON = fs.readFileSync(`${WT}/new/dev/leaf_dev/person.js`, "utf8");
export const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// The page's reading, taken without touching it.
export function look() {
  const deep = () => { let a = document.activeElement; while (a?.shadowRoot?.activeElement) a = a.shadowRoot.activeElement; return a; };
  const name = (e) => {
    if (!e) return "none";
    const near = e.closest("[id]");
    const word = (e.getAttribute("aria-label") || e.getAttribute("name") || e.textContent || "").trim().replace(/\s+/g, " ").replace(/unmodified lines/g, "more lines").slice(0, 32).replace(/^CommentDraft/, "Comment").replace(/( · unseen error|, Draft)$/, "").replace(/ · unseen error/, "");
    return `${/^(aside|section|header|footer|nav|article)$/.test(e.localName) ? "div" : e.localName}${e.id ? "#" + (/_1b_/.test(e.id) ? "own" : e.id) : ""}.${[...e.classList].filter((c) => !/active|hover/.test(c)).slice(0, 3).join(".")}[${word}]${near && near !== e ? " in #" + (/_1b_/.test(near.id) ? "own" : near.id) : ""}`;
  };
  const f = deep();
  const boxes = {};
  const seen = {};
  const walk = (root) => {
    for (const e of root.querySelectorAll("*")) {
      if (e.shadowRoot) walk(e.shadowRoot);
      const control = e.matches("button,a[href],input,textarea,select,summary,leaf-text,[role=button],[tabindex],[contenteditable]");
      if (!(control || e.id || e.matches("p,h1,h2,h3,li,td,.lf-floating-panel,.lf-preview,[popover],dialog,[class*=thread],[class*=margin],[class*=card]"))) continue;
      const r = e.getBoundingClientRect();
      if (r.width < 1 || r.height < 1 || r.bottom < 0 || r.top > innerHeight || r.right < 0 || r.left > innerWidth) continue;
      if (!e.checkVisibility({ opacityProperty: true, visibilityProperty: true, contentVisibilityAuto: true })) continue;
      let k = name(e).replace(/[0-9a-f]{8,}/g, "ID"); seen[k] = (seen[k] || 0) + 1; if (seen[k] > 1) k += "~" + seen[k];
      let covered = "";
      if (control) {
        const x = Math.min(Math.max(r.left + r.width / 2, 1), innerWidth - 1), y = Math.min(Math.max(r.top + r.height / 2, 1), innerHeight - 1);
        let h = document.elementFromPoint(x, y); while (h?.shadowRoot) { const i = h.shadowRoot.elementFromPoint(x, y); if (!i || i === h) break; h = i; }
        if (h && !e.contains(h) && !h.contains(e) && !(e.getRootNode().host && h === e.getRootNode().host)) covered = name(h);
      }
      boxes[k] = [Math.round(r.left), Math.round(r.top), Math.round(r.width), Math.round(r.height), covered];
    }
  };
  walk(document);
  const fields = [...document.querySelectorAll("leaf-text,textarea,input:not([type=checkbox]):not([type=radio]):not([type=range])")].filter((e) => e.checkVisibility()).map((e) => [e.getAttribute("name") || e.id || e.localName, e.value]).filter((x) => x[1]);
  return { focus: name(f).replace(/[0-9a-f]{8,}/g, "ID"), caret: f && "selectionStart" in f ? (() => { try { return [f.selectionStart, f.selectionEnd]; } catch { return null; } })() : null,
    selection: String(getSelection()).slice(0, 80), scroll: Math.round(scrollY), fields, boxes };
}
// Follows what the person holds and what stands over the page, frame by frame after an act.
function follow() {
  const deep = () => { let a = document.activeElement; while (a?.shadowRoot?.activeElement) a = a.shadowRoot.activeElement; return a; };
  const t = (window.__desk = { rows: {}, on: true });
  const put = (k, e) => { const r = e && e !== document.body && e.checkVisibility() ? e.getBoundingClientRect() : null; const row = r ? [r.left, r.top, r.width, r.height].map(Math.round).join(",") : "-"; const l = (t.rows[k] ??= []); if (l.at(-1) !== row) l.push(row); };
  const step = () => {
    if (!t.on) return;
    const a = deep(); put(`focus ${a?.localName}${a?.id ? "#" + a.id : ""}`, a);
    put("card", document.querySelector("#lf-margin-preview")); put("box", document.querySelector("#lf-anchored-comment-box-draft")); put("panel", document.querySelector(".lf-floating-panel")); put("reply", document.querySelector("#lf-margin-preview leaf-text[name=reply], #lf-margin-preview leaf-text"));
    const h = (t.at ??= document.elementFromPoint(400, 500)?.closest("p,li,td,h2,h3,lf-option,pre")); if (h?.isConnected) put("read", h);
    requestAnimationFrame(step);
  };
  requestAnimationFrame(step);
}
// The places one thing passed through that the other version's didn't, by more than 3 px.
const ends = (l) => { const p = l.filter((q) => q !== "-").map((q) => q.split(",").map(Number)); return p.length ? [Math.min(...p.map((q) => q[0])), Math.max(...p.map((q) => q[0])), Math.min(...p.map((q) => q[1])), Math.max(...p.map((q) => q[1])), Math.min(...p.map((q) => q[1] + q[3])), Math.max(...p.map((q) => q[1] + q[3]))] : null; };
const strayed = (a, b) => { const out = []; for (const k of new Set([...Object.keys(a), ...Object.keys(b)])) { const x = a[k] || [], y = b[k] || [], p = ends(x), q = ends(y); if (p && q ? p.some((n, i) => Math.abs(n - q[i]) > 3) : !!p !== !!q) out.push(`path of ${k}: old ${x.slice(0, 6).join(" ")}${x.length > 6 ? " … " + x.at(-1) : ""} | new ${y.slice(0, 6).join(" ")}${y.length > 6 ? " … " + y.at(-1) : ""}`); } return out; };
export const quiet = (row) => { const o = JSON.parse(row); const s = JSON.stringify(o, (k, v) => (/^(id|ts|seq|revision|at|time|tab|session|observed_at|visit|revision_id|digest|content_hash|attempt|client_id|gesture|.*_at)$/.test(k) ? undefined : v)); return s.replace(/,?"context":\{[^{}]*\}/g, "").replace(/[0-9a-f]{8,}(-[0-9a-f-]+)?/g, "ID"); };

export class Side {
  constructor(v) { this.v = v; }
  async open(example, tag) {
    this.dir = fs.mkdtempSync(`${OUT}/pages-${this.v}-${example}-`);
    fs.cpSync(`${WT}/tpl/${this.v.replace(/^b.*/, process.env.TPL || "new")}/${example}`, this.dir, { recursive: true, verbatimSymlinks: true });
    this.root = `${WT}/${this.v}`;
    // Leaf's own test host serves the page and speaks as the agent, in a home of its own.
    const home = fs.mkdtempSync(`${OUT}/home-`); for (const d of ["state", "config", "codex", "claude"]) fs.mkdirSync(`${home}/${d}`);
    this.env = { PATH: process.env.PATH, HOME: process.env.HOME, XDG_STATE_HOME: `${home}/state`, XDG_CONFIG_HOME: `${home}/config`, CODEX_HOME: `${home}/codex`, CLAUDE_CONFIG_DIR: `${home}/claude`, CLAUDE_CODE_SESSION_ID: `desk-${process.pid}`, CLAUDE_PID: String(process.pid), LEAF_DELIVERS: String(process.pid) };
    this.host = fork(`${this.root}/tests/e2e/leaf-host/main.ts`, { execPath: process.env.BUN || "bun", execArgv: ["--no-install", "--no-env-file", "--config=/dev/null"], cwd: this.root, env: this.env, stdio: ["ignore", "ignore", "inherit", "ipc"] });
    this.asked = new Map(); let n = 0; this.host.on("message", (m) => { const f = this.asked.get(m.id); this.asked.delete(m.id); f?.(m); });
    this.ask = (o) => new Promise((ok, no) => { const id = n++; this.asked.set(id, (m) => ("error" in m ? no(new Error(m.error)) : ok(m.value))); this.host.send({ ...o, id, env: this.env, pageDir: this.dir }); });
    // The inbox lists only the machine's other pages that a server keeps, so it gets one to list.
    if (example === "inbox") {
      this.kept = []; this.other = `${this.dir}-alerts`; fs.cpSync(`${WT}/tpl/${this.v.replace(/^b.*/, process.env.TPL || "new")}/alert-review`, this.other, { recursive: true });
      fs.rmSync(`${this.other}/preview@13.json`, { force: true });
      const keep = (d) => new Promise((ok, no) => { const c = spawn(`${this.root}/bin/leaf`, ["server", "run", "--lifetime", "persistent", d], { env: this.env, detached: true }); this.kept.push(c); let b = ""; const h = (x) => { b += x; const m = b.match(/"url":"([^"]+)"/); if (m) ok(m[1]); }; c.stdout.on("data", h); c.stderr.on("data", h); c.on("exit", () => no(new Error("server ended " + b))); });
      await keep(this.other); this.url = await keep(this.dir);
    } else this.url = await this.ask({ op: "serve" });
    if (!process.env.NOAGENT && example !== "inbox") await this.ask({ op: "claimCodex", url: this.url });
    this.browser = await firefox.launch();
    this.context = await this.browser.newContext({ viewport: { width: 1500, height: 950 }, deviceScaleFactor: Number(process.env.SCALE || 1), ...(this.options || {}) });
    await this.context.addInitScript(PERSON);
    this.page = await this.context.newPage();
    this.page.setDefaultTimeout(5000); this.page.setDefaultNavigationTimeout(60000); this.errors = [];
    this.page.on("pageerror", (e) => this.errors.push(String(e).slice(0, 300)));
    await this.page.goto(this.url); await this.page.waitForSelector(".lf-fp-icon, .lf-floating-panel", { state: "attached", timeout: 40000 }); await sleep(1200);
    this.logAt = this.log().length;
    this.html = fs.readFileSync(`${this.dir}/index.html`, "utf8");
  }
  log() { const f = `${this.dir}/events.jsonl`; return fs.existsSync(f) ? fs.readFileSync(f, "utf8").split("\n").filter(Boolean) : []; }
  events() { return this.log().map((l) => JSON.parse(l)); }
  // The agent saves a new version: `from` becomes `to` in the page's source.
  revise(from, to) { const next = this.html.replace(from, to); if (next === this.html) throw new Error("revision changes nothing: " + from); this.html = next; fs.writeFileSync(`${this.dir}/index.html`, next); }
  // The agent answers the latest comment or reply the user wrote.
  async answer(text, options = {}) { const u = this.events().filter((e) => e.author === "user" && ["comment", "reply"].includes(e.kind)).at(-1); return this.ask({ op: "postReply", address: { responds: u.id }, options: { identity: { agent: "Codex", session: "codex-thread" }, done: true, ...options, text } }); }
  async close() { await this.browser?.close().catch(() => {}); for (const c of this.kept || []) try { process.kill(-c.pid, "SIGTERM"); } catch {} this.host?.kill(); }
}

export function differ(a, b, shot) {
  const out = [];
  if (a.focus !== b.focus) out.push(`focus: old ${a.focus} | new ${b.focus}`);
  if (JSON.stringify(a.caret) !== JSON.stringify(b.caret)) out.push(`caret: old ${JSON.stringify(a.caret)} | new ${JSON.stringify(b.caret)}`);
  if (a.selection !== b.selection) out.push(`selection: old "${a.selection}" | new "${b.selection}"`);
  if (Math.abs(a.scroll - b.scroll) > 2) out.push(`scroll: old ${a.scroll} | new ${b.scroll}`);
  if (JSON.stringify(a.fields) !== JSON.stringify(b.fields)) out.push(`fields: old ${JSON.stringify(a.fields)} | new ${JSON.stringify(b.fields)}`);
  const moved = [], gone = [], come = [], cov = [];
  for (const k of new Set([...Object.keys(a.boxes), ...Object.keys(b.boxes)])) {
    const x = a.boxes[k], y = b.boxes[k];
    if (!y) gone.push(k); else if (!x) come.push(k);
    else { const d = [0, 1, 2, 3].map((i) => y[i] - x[i]); if (d.some((n) => Math.abs(n) > 2)) moved.push(`${k} ${x.slice(0, 4)}→${y.slice(0, 4)}`); if (x[4] !== y[4] && !!x[4] !== !!y[4]) cov.push(`${k}: old under "${x[4]}" | new under "${y[4]}"`); }
  }
  const few = (l, n = 7) => l.slice(0, n).join("\n      ") + (l.length > n ? `\n      … ${l.length - n} more` : "");
  if (moved.length) out.push(`moved (${moved.length}):\n      ${few(moved)}`);
  if (gone.length) out.push(`only old (${gone.length}):\n      ${few(gone)}`);
  if (come.length) out.push(`only new (${come.length}):\n      ${few(come)}`);
  if (cov.length) out.push(`cover (${cov.length}):\n      ${few(cov)}`);
  return out;
}
export async function pixels(a, b, file) {
  const [x, y] = await Promise.all([a, b].map((p) => sharp(p).removeAlpha().raw().toBuffer({ resolveWithObject: true })));
  let n = 0, l = 1e9, t = 1e9, r = 0, m = 0; const w = x.info.width;
  for (let i = 0; i < x.data.length; i += 3) if (Math.abs(x.data[i] - y.data[i]) + Math.abs(x.data[i + 1] - y.data[i + 1]) + Math.abs(x.data[i + 2] - y.data[i + 2]) > 60) { n++; const p = i / 3, c = p % w, q = (p / w) | 0; l = Math.min(l, c); r = Math.max(r, c); t = Math.min(t, q); m = Math.max(m, q); }
  return n ? `${n}@${l},${t}-${r},${m}` : 0;
}

// journey(name, example, acts): acts = [[label, async (side) => {}, {wait}] …], each done on both versions.
export async function journey(name, example, acts, { sides = ["old", "new"], verbose = !!process.env.VERBOSE, options } = {}) {
  const dir = `${OUT}/${name}`; fs.mkdirSync(dir, { recursive: true });
  const two = sides.map((v) => Object.assign(new Side(v), { options }));
  const lines = [`## ${name} (${example})`];
  try {
    await Promise.all(two.map((s) => s.open(example)));
    let n = 0;
    for (const [label, act, { wait = 900 } = {}] of [["open", async () => {}], ...acts]) {
      const res = await Promise.all(two.map(async (s) => {
        const from = s.log().length; let err = null;
        await s.page.evaluate(follow).catch(() => {});
        try { await act(s); } catch (e) { err = String(e.message).split("\n").slice(0, 3).join(" / ").slice(0, 300); }
        await sleep(wait);
        const frames = await s.page.evaluate(() => { const t = window.__desk; if (!t) return {}; t.on = false; return t.rows; }).catch(() => ({}));
        const view = await s.page.evaluate(look).catch((e) => ({ focus: "?" + e.message.slice(0, 80), boxes: {}, fields: [], scroll: 0 }));
        const png = await s.page.screenshot({ timeout: 40000 }); fs.writeFileSync(`${dir}/${String(n).padStart(2, "0")}-${s.v}.png`, png);
        return { err, frames, view, png, log: s.log().slice(from).map(quiet), errors: s.errors.splice(0) };
      }));
      const [a, b] = res; const d = [];
      if (a.err || b.err) d.push(`act failed: old ${a.err} | new ${b.err}`);
      if (b) {
        if (JSON.stringify(a.log) !== JSON.stringify(b.log)) d.push(`log:\n      old ${a.log.join("\n          ").slice(0, 900)}\n      new ${b.log.join("\n          ").slice(0, 900)}`);
        d.push(...differ(a.view, b.view));
        d.push(...strayed(a.frames, b.frames));
        if (a.errors.length || b.errors.length) d.push(`errors: old ${a.errors} | new ${b.errors}`);
      }
      const px = b ? await pixels(a.png, b.png) : null;
      lines.push(`${String(n).padStart(2, "0")} ${label} — log+${a.log.length}/${b?.log.length} focus=${a.view.focus.slice(0, 70)} scroll=${a.view.scroll} px=${px}${verbose ? "\n    LOG " + a.log.map((l) => l.slice(0, 220)).join("\n        ") : ""}${d.length ? "\n    " + d.join("\n    ") : ""}`);
      n++;
    }
  } catch (e) { lines.push("STOPPED " + e.stack.slice(0, 600)); }
  finally { await Promise.all(two.map((s) => s.close())); }
  const text = lines.join("\n"); fs.writeFileSync(`${dir}/report.txt`, text); console.log(text); return text;
}
// A press at an element's middle, as a mouse makes one.
export const at = async (s, sel, { dx = 0, dy = 0, nth = 0 } = {}) => { const l = typeof sel === "string" ? s.page.locator(sel).nth(nth) : sel; await l.scrollIntoViewIfNeeded(); await sleep(120); const b = await l.boundingBox(); return [b.x + b.width / 2 + dx, b.y + b.height / 2 + dy]; };
export const press = (sel, o) => async (s) => { const [x, y] = await at(s, sel, o); await s.page.mouse.move(x, y, { steps: 4 }); await s.page.mouse.down(); await s.page.mouse.up(); };
export const button = (name, o = {}) => async (s) => press(s.page.getByRole(o.role || "button", { name, exact: o.exact ?? false }).nth(o.nth ?? 0))(s);
export const keys = (...k) => async (s) => { for (const x of k) { await s.page.keyboard.press(x); await sleep(150); } };
export const type = (t, delay = 12) => async (s) => { await s.page.keyboard.type(t, { delay }); };
// Selects the words in the element by dragging the mouse over them.
export const drag = (sel, words) => async (s) => {
  const l = s.page.locator(sel).first(); await l.scrollIntoViewIfNeeded(); await sleep(150);
  const r = await l.evaluate((e, w) => { const it = document.createTreeWalker(e, 4); let n; while ((n = it.nextNode())) { const i = n.data.indexOf(w); if (i >= 0) { const g = document.createRange(); g.setStart(n, i); g.setEnd(n, i + w.length); const c = [...g.getClientRects()]; const a = c[0], z = c.at(-1); return [a.left + 1, a.top + a.height / 2, z.right - 1, z.top + z.height / 2]; } } return null; }, words);
  if (!r) throw new Error("no words " + words);
  await s.page.mouse.move(r[0], r[1]); await s.page.mouse.down(); await s.page.mouse.move((r[0] + r[2]) / 2, (r[1] + r[3]) / 2, { steps: 5 }); await s.page.mouse.move(r[2], r[3], { steps: 5 }); await s.page.mouse.up();
};
export const answer = (text, ...f) => (s) => s.answer(text, ...f);
export const revise = (a, b) => async (s) => s.revise(a, b);
export const reload = async (s) => { await s.page.reload(); await s.page.waitForSelector(".lf-fp-icon, .lf-floating-panel", { state: "attached", timeout: 40000 }); await sleep(1200); };
export const undo = keys("Control+z");
