// Serve my own page from any worktree under $TREES, answer as its agent, and drive it as a
// person would: a pointer that travels, keys one at a time, waits between acts.
import { createRequire } from "node:module";
import { execFile } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
export const TREES = process.env.TREES;
const require = createRequire(path.join(TREES, "main/package.json"));
export const pw = require("playwright"); // one Playwright, main's, for every tree
const PERSON = path.join(TREES, "main/dev/leaf_dev/person.js");
export const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const facts = [
  "The kiln takes nine hours to reach cone six, and most of that is the last two hundred degrees.",
  "Glazes are mixed on Mondays, so a test tile dipped on Tuesday is the freshest one we get.",
  "The west shelf holds the bisque ware and the east shelf holds whatever came out last night.",
  "Two of the wheels wobble above half speed, and nobody has found the shims that came with them.",
  "Visitors come through the yard door, which sticks when it has rained for more than a day.",
  "The slab roller was rebuilt in spring and still leaves a faint line down the middle.",
  "Clay arrives in twenty-kilo bags, and one person can move about thirty of them in an hour.",
  "Every shelf has a card with the maker's name, the clay body and the date it was made.",
];
export const PAGE = `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><title>Running the pottery</title><meta name="description" content="How the pottery runs."></head>
<body><main class="layout-column"><header id="top"><h1>Running the pottery</h1><p id="lede">What we do in a week, and what we would change.</p></header>
${["The kiln", "The glazes", "The shelves", "The yard", "The people"].map((h, s) => `<section id="s${s}"><h2>${h}</h2>
${[0, 1, 2, 3].map((k) => { const i = s * 4 + k; return `<p id="w${i}">Note ${i} stands here. ${[0, 1, 2].map((j) => facts[(i * 3 + j) % 8]).join(" ")}</p>`; }).join("\n")}
${s === 1 ? `<lf-diff view="patch" id="change"><pre>
diff --git a/kiln/ramp.py b/kiln/ramp.py
index b856171b57..cfa4f0448e 100644
--- a/kiln/ramp.py
+++ b/kiln/ramp.py
@@ -10,5 +10,6 @@ def ramp(target):
     now = read()
     check(now)
-    heat(target)
+    with hold(now):
+        heat(target)
     log(target)
     return now
</pre></lf-diff>` : ""}</section>`).join("\n")}
</main></body></html>
`;

let n = 0;
export class Leaf {
  constructor(tree) {
    this.tree = tree;
    this.dir = fs.mkdtempSync(path.join(process.env.RUNS ?? os.tmpdir(), `${tree}-`));
    this.page = path.join(this.dir, "page");
    const env = { ...process.env };
    for (const k of Object.keys(env)) if (/^(CLAUDE|CCR|AI_AGENT|CODEX|LEAF_)/.test(k)) delete env[k];
    for (const d of ["state", "config", "claude"]) fs.mkdirSync(path.join(this.dir, d));
    Object.assign(env, {
      XDG_STATE_HOME: `${this.dir}/state`, XDG_CONFIG_HOME: `${this.dir}/config`, CLAUDE_CONFIG_DIR: `${this.dir}/claude`,
      CLAUDE_CODE_SESSION_ID: `again-${path.basename(this.dir)}-${++n}`, CLAUDE_PID: String(process.pid), LEAF_DELIVERS: String(process.pid),
    });
    this.env = env;
  }
  run(...args) {
    return new Promise((ok, no) => {
      const c = execFile(path.join(TREES, this.tree, "bin/leaf"), args, { env: this.env, cwd: this.dir, maxBuffer: 1 << 26 },
        (e, out, err) => (e ? no(new Error(`${this.tree} leaf ${args.slice(0, 3).join(" ")}: ${err}${out}`.slice(0, 700))) : ok(out)));
      c.stdin.end("");
    });
  }
  async start(html = PAGE) {
    await this.run("page", "init", "--package", "reading", "--package", "diff", this.page);
    fs.writeFileSync(`${this.page}/index.html`, html);
    this.url = JSON.parse((await this.run("server", "start", this.page)).trim().split("\n").pop()).url;
    return this;
  }
  async create(quote, text, title = "A note") { return JSON.parse(await this.run("thread", "create", this.page, "--title", title, "--quote", quote, "--text", text)).id; }
  async reply(id, text, ...more) { return JSON.parse(await this.run("thread", "reply", this.page, id, "--text", text, ...more)).id; }
  async events() { return (await this.run("page", "events", this.page)).trim().split("\n").filter(Boolean).map((l) => JSON.parse(l)); }
  /** The id of the user's message holding `words`, once the log has it. */
  async said(words) { for (let i = 0; i < 40; i++) { const e = (await this.events()).findLast((e) => JSON.stringify(e).includes(words) && e.author === "user"); if (e) return e.id; await sleep(150); } throw new Error("never logged: " + words); }
  async stop() { await this.run("server", "stop", this.page).catch(() => {}); fs.rmSync(this.dir, { recursive: true, force: true }); }
}

let browsers = {};
export async function open(leaf, engine, { width = 1500, height = 950, device, init } = {}) {
  const b = await (browsers[engine] ??= pw[engine].launch());
  const { defaultBrowserType: _, ...phone } = device ? pw.devices[device] : {};
  const context = await b.newContext(device ? phone : { viewport: { width, height } });
  await context.addInitScript({ path: PERSON });
  if (init) await context.addInitScript(init);
  const page = await context.newPage();
  page.errors = [];
  page.on("pageerror", (e) => page.errors.push(String(e).slice(0, 200)));
  await page.goto(leaf.url);
  await ready(page);
  return page;
}
export async function ready(page) {
  await page.waitForSelector(".lf-fp-icon, .lf-fp-leaf", { state: "attached", timeout: 40000 });
  await settle(page, 700);
}
export async function closeAll() { for (const b of Object.values(browsers)) await (await b).close(); browsers = {}; }
/** Wait until nothing on the page has changed for `ms`. */
export const settle = (page, ms = 400, cap = 7000) => page.evaluate(([ms, cap]) => new Promise((done) => {
  const t0 = performance.now(); let last = t0;
  const o = new MutationObserver(() => (last = performance.now()));
  o.observe(document, { subtree: true, childList: true, attributes: true, characterData: true });
  const tick = () => { const now = performance.now(); if (now - last > ms || now - t0 > cap) { o.disconnect(); done(); } else setTimeout(tick, 25); };
  tick();
}), [ms, cap]);
/** Move the pointer there in steps, rest, press. */
export async function press(page, x, y) { await page.mouse.move(x, y, { steps: 8 }); await sleep(120); await page.mouse.down(); await sleep(50); await page.mouse.up(); }
export async function pressOn(page, loc) { const b = await loc.boundingBox(); if (!b) throw new Error("no box: " + loc); await press(page, b.x + b.width / 2, b.y + b.height / 2); }
export const type = (page, words) => page.keyboard.type(words, { delay: 30 });
export const key = async (page, k) => { await page.keyboard.press(k, { delay: 30 }); await sleep(180); };
/** Where the words `words` of the page stand. */
export const at = (page, words) => page.evaluate((words) => {
  const w = document.createTreeWalker(document.querySelector("main"), 4); let t;
  while ((t = w.nextNode())) { const i = t.data.indexOf(words); if (i < 0) continue; const r = document.createRange(); r.setStart(t, i); r.setEnd(t, i + words.length); const b = r.getBoundingClientRect(); return { x: b.x, y: b.y + b.height / 2, right: b.right, top: b.top, bottom: b.bottom }; }
  return null;
}, words);
/** Every element through shadow roots, and where the smallest one holding `words` stands. */
export const DEEP = `window.deep = () => { const all = []; const walk = (n) => { for (const c of n.children ?? []) { all.push(c); if (c.shadowRoot) walk(c.shadowRoot); walk(c); } }; walk(document.documentElement); return all; };
window.active = () => { let a = document.activeElement; while (a?.shadowRoot?.activeElement) a = a.shadowRoot.activeElement; return a; };
window.nameOf = (e) => !e ? "none" : e.localName + (e.id ? "#" + e.id : "") + "." + [...e.classList].filter((c) => !/^lf-ui/.test(c)).join(".") + "[" + (e.getAttribute("aria-label") ?? "").slice(0, 40) + "]";
window.shows = (e) => e.checkVisibility({ visibilityProperty: true, opacityProperty: true }) && e.getBoundingClientRect().height > 1;
window.msg = (words) => deep().filter((e) => e.matches(".lf-msg") && shows(e) && e.textContent.includes(words)).at(-1);
window.topOf = (words) => { const m = msg(words); const b = m?.querySelector(".lf-msg-text, .lf-msg-body") ?? m; return b ? Math.round(b.getBoundingClientRect().top) : null; };`;
